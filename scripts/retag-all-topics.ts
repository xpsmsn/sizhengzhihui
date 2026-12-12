// AI生成
// 一次性脚本：对"全部动态"（public + eligible）范围内缺新主题、且有正文的文章，基于正文
// 重新判定唯一主主题，重写 publications.tags。每篇调用一次模型（计费），走 structure 能力的模型；
// 默认试算只统计，加 --apply 才写库。
//
// 用法：
//   node --env-file-if-exists=.env scripts/retag-all-topics.ts            # 试算
//   node --env-file-if-exists=.env scripts/retag-all-topics.ts --apply    # 写库
import { z } from "zod";
import { closeDb, sql } from "@aihot/backend/db";
import { chatJson } from "@aihot/backend/providers/llm";
import { modelFor } from "@aihot/backend/editorial/models";
import { TOPICS } from "@aihot/backend/publication/topics";
import { CATEGORY_TAGS, ENTITY_TAGS, TOPIC_TAGS } from "@aihot/industry/taxonomy";

const apply = process.argv.includes("--apply");
const MAX_INPUT_CHARS = 8000;
const PROMPT_VERSION = "retag-all-topics-2026-12-13";

const categorySet = new Set<string>(CATEGORY_TAGS);
const entitySet = new Set<string>(ENTITY_TAGS);
const topicSet = new Set<string>(TOPIC_TAGS);

const TopicResultSchema = z.object({
  primaryTopic: z.string().refine((v) => topicSet.has(v.trim()), { message: "必须是给定主题之一" }),
});

const systemPrompt = [
  "你是思政资讯网站的主题分类编辑。根据给定材料的正文重心，从下面 10 个主题里选出唯一一个最贴切的主主题。",
  "只看材料核心在讲哪件事，不要因为顺带提及就选别的；一篇材料只能属于一个主题。",
  "主题清单：",
  ...TOPICS.map((t, i) => `${i + 1}. ${t.name}：${t.definition}`),
  "只输出 JSON，字段为 primaryTopic，值必须是上面某个主题的完整名称，不要输出其他内容。",
].join("\n");

interface Row {
  article_id: string;
  title: string;
  body_text: string | null;
  summary: string | null;
  tags: string[];
}

const rows = await sql<Row[]>`
  SELECT p.article_id, a.title, a.body_text, p.summary, p.tags
  FROM publications p JOIN articles a ON a.id = p.article_id
  WHERE p.visibility = 'public' AND p.eligible
    AND NOT (p.tags && ${TOPIC_TAGS}::text[])
    AND length(a.body_text) >= 100
  ORDER BY p.timeline_at DESC`;

console.log(`待处理文章 ${rows.length} 篇，使用模型 ${await modelFor("structure")}`);

// 把现有标签拆成 category / entity，旧主题标签一律丢弃。
function keepBaseTags(tags: string[]): { categories: string[]; entities: string[] } {
  const categories: string[] = [];
  const entities: string[] = [];
  for (const t of tags) {
    if (t.startsWith("entity:")) {
      if (!entities.includes(t)) entities.push(t);
    } else if (entitySet.has(t)) {
      if (!entities.includes(t)) entities.push(t);
    } else if (categorySet.has(t)) {
      if (!categories.includes(t)) categories.push(t);
    }
  }
  return { categories, entities };
}

const outcomes: Array<{ id: string; primary: string | null; error?: string }> = [];
const perTopic = new Map<string, number>();

let processed = 0;
for (const row of rows) {
  const body = (row.body_text ?? "").trim() || (row.summary ?? "").trim();
  const user = [
    "【标题】" + row.title,
    "【正文】" + (body.length > MAX_INPUT_CHARS ? body.slice(0, MAX_INPUT_CHARS) : body),
  ].join("\n\n");

  let primary: string | null = null;
  let error: string | undefined;
  try {
    const res = await chatJson({
      model: await modelFor("structure"),
      purpose: "retag_topic",
      subject: `article:${row.article_id}`,
      promptVersion: PROMPT_VERSION,
      system: systemPrompt,
      user,
      schema: TopicResultSchema,
      temperature: 0,
      maxTokens: 200,
      timeoutMs: 120_000,
    });
    primary = res.data.primaryTopic.trim();
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }

  outcomes.push({ id: row.article_id, primary, error });
  if (primary) perTopic.set(primary, (perTopic.get(primary) ?? 0) + 1);
  processed += 1;
  if (processed % 25 === 0 || processed === rows.length) {
    console.log(`进度 ${processed}/${rows.length}`);
  }
  if (error) console.log("  失败 " + row.article_id + "：" + error);
}

const failures = outcomes.filter((o) => !o.primary);
console.log("\n== 本次各新主题篇数 ==");
for (const t of TOPIC_TAGS) console.log("  " + String(perTopic.get(t) ?? 0).padStart(3) + "  " + t);
console.log("\n判定成功 " + (rows.length - failures.length) + " 篇，失败 " + failures.length + " 篇");

// 明细写文件，供人工核对（含标题与判定主题）。
const detail = outcomes.map((o, i) => ({
  article_id: o.id,
  title: rows[i]!.title,
  primary_topic: o.primary,
  error: o.error ?? null,
}));
const { writeFileSync } = await import("node:fs");
writeFileSync(".scratch/retag-all-detail.json", JSON.stringify(detail, null, 2), "utf8");
console.log("明细已写入 .scratch/retag-all-detail.json");

if (!apply) {
  console.log("\n试算结束（未写库）。确认结果后加 --apply 写库。");
  await closeDb();
  process.exit(0);
}

let written = 0;
for (let i = 0; i < rows.length; i++) {
  const o = outcomes[i]!;
  if (!o.primary) continue;
  const base = keepBaseTags(rows[i]!.tags);
  const nextTags = [...base.categories, o.primary, ...base.entities];
  await sql`UPDATE publications SET tags = ${nextTags}, updated_at = now() WHERE article_id = ${o.id}`;
  written += 1;
}
console.log(`\n写库完成，更新 ${written} 篇。失败的 ${failures.length} 篇保持原标签，可重跑脚本。`);
await closeDb();
