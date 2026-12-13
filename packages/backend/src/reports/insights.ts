// AI生成
// 政策解读：为高分条目（score ≥ 82）生成一份结构化原创解读，供高校辅导员参考。
// 每个事件一篇：同事件取评分最高的条目；解读为再表达，原文只作输入，正文不搬运（避免版权问题）。
// 由定时任务 reports.insights 驱动，扫描“已精选、达到评分线、其事件还没有本版解读”的条目；版本升级时重建。
import { z } from "zod";
import type { InsightCover, InsightDetail, InsightRelated, InsightView } from "@aihot/contracts/site";
import { shareFile, sameVoice, titleSimilar } from "@aihot/industry/merge";
import { TOPIC_TAGS } from "@aihot/industry/taxonomy";
import { sql } from "../db.ts";
import { promptText, promptVersion } from "../editorial/writing.ts";
import { modelFor } from "../editorial/models.ts";
import { chatJson } from "../providers/llm.ts";
import { completeReceipt, rejectReceivedResponse } from "../providers/receipts.ts";
import { shutdownSignal } from "../jobs/queue.ts";
import { logError } from "../lib/log-error.ts";
import { proxiedImage, proxiedImageSet } from "../media/imgproxy.ts";
export const INSIGHT_VERSION = promptVersion("insight");
export const INSIGHT_MIN_SCORE = 82;
const MAX_BODY_CHARS = 6000;
const MAX_OUTPUT_TOKENS = 3600;
const MAX_ATTEMPTS = 3;
const InsightSchema = z.object({ tldr: z.string().max(120).catch(""), background: z.string().max(400).catch(""), keyPoints: z.array(z.string().max(200)).max(6).catch([]), significance: z.string().max(800).catch(""), quote: z.string().max(300).catch(""), implications: z.string().max(600).catch(""), questions: z.array(z.string().max(200)).max(5).catch([]), tags: z.array(z.string().max(24)).max(8).catch([]), });
const SIBLING_MAX = 3;
const SIBLING_BODY_CHARS = 2000;
const MAX_RELATED_CHARS = 6000;
interface PendingRow {
  article_id: string;
  fact_id: number | null;
  score: number;
  title: string;
  summary: string | null;
  body_text: string | null;
  source_name: string;
  related_text: string | null;
}
async function pendingInsights(limit: number): Promise<PendingRow[]> {
  return sql<PendingRow[]>`
    SELECT * FROM (
      SELECT DISTINCT ON (coalesce(p.fact_id::text, p.article_id))
        p.article_id, p.fact_id, p.score, p.title, p.summary, a.body_text, s.name AS source_name,
        rel.text AS related_text
      FROM publications p
      JOIN sources s ON s.id = p.source_id
      JOIN articles a ON a.id = p.article_id
      -- 同事件的其他报道：通稿常常只有几百字，把同一事件的多篇报道并进来，模型手里才有足够
      -- 的可核验材料——解读的"丰富"应来自事实本身，而不是靠推测补空。
      LEFT JOIN LATERAL (
        SELECT string_agg(
                 '【' || sib.source_name || '】' || sib.title || E'\n' || left(coalesce(sib.body_text, ''), ${SIBLING_BODY_CHARS}),
                 E'\n\n' ORDER BY sib.first_party DESC, coalesce(sib.score, 0) DESC, sib.article_id
               ) AS text
        FROM (
          SELECT p2.article_id, p2.score, p2.first_party, p2.title, a2.body_text, s2.name AS source_name
          FROM publications p2
          JOIN sources s2 ON s2.id = p2.source_id
          JOIN articles a2 ON a2.id = p2.article_id
          WHERE p.fact_id IS NOT NULL AND p2.fact_id = p.fact_id
            AND p2.article_id <> p.article_id AND p2.visibility = 'public'
          ORDER BY p2.first_party DESC, coalesce(p2.score, 0) DESC, p2.article_id
          LIMIT ${SIBLING_MAX}
        ) sib
      ) rel ON true
      LEFT JOIN LATERAL (
        SELECT i.version FROM insights i
        WHERE i.article_id = p.article_id OR (p.fact_id IS NOT NULL AND i.fact_id = p.fact_id)
        ORDER BY (i.article_id = p.article_id) DESC
        LIMIT 1
      ) cur ON true
      WHERE p.visibility = 'public' AND p.selected AND p.score IS NOT NULL AND p.score >= ${INSIGHT_MIN_SCORE}
        -- 时效窗口：只解读近 45 天发布的文章（无发布时间的按发现时间兜底）。思政站点的读者
        -- 关心的是新政策与讲话，旧文不再补写——也避免换模型后把多年前的存量全部翻出来生成。
        AND coalesce(a.published_at, a.discovered_at) >= now() - interval '45 days'
        AND (cur.version IS NULL OR cur.version IS DISTINCT FROM ${INSIGHT_VERSION})
        -- 同一版本试满 MAX_ATTEMPTS 次仍写不出来的，先放一放，别一直占着每轮的名额、一直花钱。
        -- 按 promptVersion 限定：换了提示词（版本变了）就重新给机会，不被旧版本留下的失败记录封死。
        AND NOT EXISTS (
          SELECT 1 FROM receipts rc
          WHERE rc.purpose = 'report_insight' AND rc.subject = 'insight:' || p.article_id
            AND rc.request->>'promptVersion' = ${INSIGHT_VERSION}
            AND rc.status = 'failed' AND rc.attempts >= ${MAX_ATTEMPTS}
        )
      ORDER BY coalesce(p.fact_id::text, p.article_id), p.score DESC
    ) sub
    ORDER BY score DESC
    LIMIT ${limit}`;
}
const SENTENCE_END = /[。！？…；：]["”』」）)】]*$/;
const DANGLING_TAIL = /(中|的|和|与|及|在|对|为|以|而|并|等|是|了|把|将|由|其|该|这|那)$/;
function tidyTail(text: string): string {
  const t = text.trim();
  if (!t || SENTENCE_END.test(t) || !DANGLING_TAIL.test(t)) return t;
  const cut = t.replace(/[。！？…；：]["”』」）)】]*[^。！？…；：]*$/, "").trim();
  return cut.length >= 12 ? cut : t;
}
function sparseFields(d: z.infer<typeof InsightSchema>): string[] {
  return [
    !d.tldr.trim() && "tldr",
    !d.background.trim() && "background",
    !d.significance.trim() && "significance",
    !d.implications.trim() && "implications",
    d.keyPoints.length === 0 && "keyPoints",
    d.questions.length === 0 && "questions",
  ].filter((v): v is string => typeof v === "string");
}
export async function generatePendingInsights(limit = 5): Promise<{ generated: number; failed: number }> {
  const rows = await pendingInsights(limit);
  let generated = 0;
  let failed = 0;
  for (const r of rows) {
    if (shutdownSignal.signal.aborted) break;
    try {
      const model = await modelFor("report");
      const user = [
        `【标题】\n${r.title}`,
        r.summary ? `【摘要】\n${r.summary}` : "",
        r.body_text ? `【原文正文】\n${r.body_text.slice(0, MAX_BODY_CHARS)}` : "",
        r.related_text ? `【同事件其他报道】\n${r.related_text.slice(0, MAX_RELATED_CHARS)}` : "",
      ].filter(Boolean).join("\n\n");
      const res = await chatJson({ model, purpose: "report_insight", subject: `insight:${r.article_id}`, promptVersion: INSIGHT_VERSION, system: promptText("insight"), user, schema: InsightSchema, temperature: 0.4, maxTokens: MAX_OUTPUT_TOKENS, });
      const raw = res.data;
      const d = {
        ...raw,
        tldr: tidyTail(raw.tldr),
        background: tidyTail(raw.background),
        significance: tidyTail(raw.significance),
        quote: tidyTail(raw.quote),
        implications: tidyTail(raw.implications),
      };
      const truncated = res.finishReason === "length";
      const unusable = !d.tldr.trim() || d.keyPoints.length === 0;
      if (truncated || unusable) {
        if (res.receiptId !== null) {
          await rejectReceivedResponse(res.receiptId, truncated ? "output truncated at MAX_OUTPUT_TOKENS (finish_reason=length)" : "insight output without tldr/keyPoints");
        }
        failed += 1;
        console.error(JSON.stringify({ level: "warn", msg: "insight unusable", article: r.article_id, truncated, unusable }));
        continue;
      }
      const sparse = sparseFields(d);
      if (sparse.length > 0) {
        console.log(JSON.stringify({ level: "info", msg: "insight sparse", article: r.article_id, finish: res.finishReason, sparse }));
      }
      await sql.begin(async (tx) => {
        if (r.fact_id !== null) {
          await tx`DELETE FROM insights WHERE fact_id = ${r.fact_id} AND article_id <> ${r.article_id}`;
        }
        await tx`
          INSERT INTO insights (article_id, fact_id, score, title, source_name, tldr, background, key_points, significance, quote, implications, questions, tags, model, version, generated_at)
          VALUES (${r.article_id}, ${r.fact_id}, ${r.score}, ${r.title}, ${r.source_name},
                  ${d.tldr}, ${d.background}, ${tx.json(d.keyPoints as never)}, ${d.significance}, ${d.quote},
                  ${d.implications}, ${tx.json(d.questions as never)}, ${tx.json(d.tags as never)}, ${model}, ${INSIGHT_VERSION}, now())
          ON CONFLICT (article_id) DO UPDATE SET
            fact_id = EXCLUDED.fact_id, score = EXCLUDED.score, title = EXCLUDED.title, source_name = EXCLUDED.source_name,
            tldr = EXCLUDED.tldr, background = EXCLUDED.background, key_points = EXCLUDED.key_points,
            significance = EXCLUDED.significance, quote = EXCLUDED.quote, implications = EXCLUDED.implications,
            questions = EXCLUDED.questions, tags = EXCLUDED.tags, model = EXCLUDED.model, version = EXCLUDED.version, generated_at = now()`;
        if (res.receiptId !== null) await completeReceipt(tx, res.receiptId);
      });
      generated += 1;
    } catch (error) {
      if (shutdownSignal.signal.aborted) throw error;
      failed += 1;
      console.error(JSON.stringify({ level: "error", msg: "insight failed", article: r.article_id, error: logError(error) }));
    }
  }
  return { generated, failed };
}
interface InsightRow {
  article_id: string;
  fact_id: number | null;
  title: string;
  source_name: string;
  score: number;
  tldr: string;
  background: string;
  key_points: string[] | null;
  significance: string;
  quote: string;
  implications: string;
  questions: string[] | null;
  tags: string[] | null;
  generated_at: Date;
  url: string | null;
  discovered_at: Date | null;
  published_at: Date | null;
  p_tags: string[] | null;
}
function toView(r: InsightRow): InsightView {
  // 归并键取原始文章上唯一的规范化主题标签，而不是解读自带的自由标签（后者随模型输出不稳定）。
  const topic = (r.p_tags ?? []).find((t) => (TOPIC_TAGS as readonly string[]).includes(t)) ?? null;
  return { articleId: r.article_id, title: r.title, sourceName: r.source_name, score: r.score, tldr: r.tldr, background: r.background, pointCount: (r.key_points ?? []).length, tags: r.tags ?? [], topic, generatedAt: r.generated_at.toISOString(), };
}
const ROW_COLUMNS = sql`i.article_id, i.fact_id, i.title, i.source_name, i.score, i.tldr, i.background, i.key_points, i.significance, i.quote, i.implications, i.questions, i.tags, i.generated_at, a.url, a.discovered_at, a.published_at, p.tags AS p_tags`;
export async function listInsights(limit = 30): Promise<InsightView[]> {
  const rows = await sql<InsightRow[]>`
    SELECT ${ROW_COLUMNS}
    FROM insights i LEFT JOIN articles a ON a.id = i.article_id
    LEFT JOIN publications p ON p.article_id = i.article_id
    ORDER BY coalesce(a.published_at, a.discovered_at) DESC NULLS LAST, i.generated_at DESC LIMIT ${limit}`;
  return rows.map(toView);
}
export async function listInsightTags(limit = 30): Promise<{ tag: string; count: number }[]> {
  return sql<{ tag: string; count: number }[]>`
    SELECT t.tag, count(*)::int AS count
    FROM insights i CROSS JOIN LATERAL jsonb_array_elements_text(i.tags) AS t(tag)
    GROUP BY t.tag ORDER BY count DESC, t.tag LIMIT ${limit}`;
}
export async function listInsightsByTag(tag: string, limit = 50): Promise<InsightView[]> {
  const rows = await sql<InsightRow[]>`
    SELECT ${ROW_COLUMNS}
    FROM insights i LEFT JOIN articles a ON a.id = i.article_id
    LEFT JOIN publications p ON p.article_id = i.article_id
    WHERE i.tags @> ${sql.json([tag])}
    ORDER BY coalesce(a.published_at, a.discovered_at) DESC NULLS LAST, i.generated_at DESC LIMIT ${limit}`;
  return rows.map(toView);
}
async function insightCover(articleId: string, factId: number | null): Promise<InsightCover | null> {
  const scope = factId === null
    ? sql`p.article_id = ${articleId}`
    : sql`(p.article_id = ${articleId} OR p.fact_id = ${factId})`;
  const [row] = await sql<{ url: string; width: number | null; height: number | null }[]>`
    SELECT img.m->>'url' AS url, nullif(img.m->>'width', '')::int AS width, nullif(img.m->>'height', '')::int AS height
    FROM publications p JOIN articles a ON a.id = p.article_id
    CROSS JOIN LATERAL (
      SELECT m FROM jsonb_array_elements(coalesce(a.media, '[]'::jsonb)) m
      WHERE m->>'kind' = 'image' AND coalesce((m->>'width')::numeric, 800) >= 480 LIMIT 1
    ) img
    WHERE ${scope} AND p.visibility = 'public' AND p.body_mode <> 'summary'
    ORDER BY (p.article_id = ${articleId}) DESC, p.first_party DESC, coalesce(p.score, 0) DESC, p.article_id
    LIMIT 1`;
  const source = row?.url;
  if (!source) return null;
  const url = proxiedImage(source, "full");
  if (!url) return null;
  const srcSet = proxiedImageSet(source, "hero");
  return { url, ...(srcSet ? { srcSet } : {}), width: row.width ?? null, height: row.height ?? null };
}
/**
 * 读完一篇解读后还能看什么。
 *
 * 先给"同一件事的其他解读"——同一份文件、同一场会议、同一发声主体的其他稿件。它们来自不同
 * 渠道、口径各异，是读者理解一件事最好的补充。剩下的位置按标签重合补齐，避免只有一件事时
 * 侧栏空着。规则与列表页的聚合、近期关注的分席共用 industry/merge.ts。
 */
async function insightRelated(current: InsightRow): Promise<InsightRelated[]> {
  const rows = await sql<{ id: string; title: string; source_name: string; fact_id: number | null; tags: string[] | null }[]>`
    SELECT i.article_id AS id, i.title, i.source_name, i.fact_id, coalesce(i.tags, '[]'::jsonb) AS tags
    FROM insights i
    WHERE i.article_id <> ${current.article_id}`;
  const want = new Set(current.tags ?? []);
  const scored = rows.map((r) => {
    const overlap = (r.tags ?? []).filter((t) => want.has(t)).length;
    const sameEvent = (current.fact_id !== null && r.fact_id === current.fact_id)
      || shareFile(current.title, r.title)
      || titleSimilar(current.title, r.title)
      || sameVoice(current.title, r.title);
    return { r, overlap, sameEvent };
  });
  scored.sort((a, b) => Number(b.sameEvent) - Number(a.sameEvent) || b.overlap - a.overlap);
  return scored
    .filter((s) => s.sameEvent || s.overlap > 0)
    .slice(0, 6)
    .map(({ r, sameEvent }) => ({ id: r.id, title: r.title, sourceName: r.source_name, sameEvent }));
}
export async function insightDetail(articleId: string): Promise<InsightDetail | null> {
  const [r] = await sql<InsightRow[]>`
    SELECT ${ROW_COLUMNS}
    FROM insights i LEFT JOIN articles a ON a.id = i.article_id
    LEFT JOIN publications p ON p.article_id = i.article_id
    WHERE i.article_id = ${articleId}`;
  if (!r) return null;
  const [cover, related] = await Promise.all([
    insightCover(r.article_id, r.fact_id),
    insightRelated(r),
  ]);
  return {
    ...toView(r),
    keyPoints: r.key_points ?? [],
    significance: r.significance,
    quote: r.quote,
    implications: r.implications,
    questions: r.questions ?? [],
    cover,
    related,
    originalUrl: r.url ?? "",
  };
}
