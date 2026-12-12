// AI生成
// 一次性脚本：修复 listed 范围内残留多个新主题标签的历史文章。这些文章在旧提示词允许多主题时
// 被写入多个主题，导致同一篇在多个主题下重复。基于正文（不足则标题）重判唯一主主题，
// 写库时只保留 category / entity 与新判主题，所有旧主题词丢弃。默认试算，加 --apply 写库。
//
// 用法：
//   node --env-file-if-exists=.env scripts/retag-multi-topics.ts
//   node --env-file-if-exists=.env scripts/retag-multi-topics.ts --apply
import { z } from "zod";
import { closeDb, sql } from "@aihot/backend/db";
import { chatJson } from "@aihot/backend/providers/llm";
import { modelFor } from "@aihot/backend/editorial/models";
import { TOPICS } from "@aihot/backend/publication/topics";
import { CATEGORY_TAGS, ENTITY_TAGS, TOPIC_TAGS } from "@aihot/industry/taxonomy";

const apply = process.argv.includes("--apply");
const MAX_INPUT_CHARS = 8000;
const PROMPT_VERSION = "retag-multi-topics-2026-12-13";

const categorySet = new Set<string>(CATEGORY_TAGS);
const entitySet = new Set<string>(ENTITY_TAGS);
const topicSet = new Set<string>(TOPIC_TAGS);

const TopicResultSchema = z.object({
  primaryTopic: z.string().refine((v) => topicSet.has(v.trim()), { message: "必须是给定主题之一" }),
});

const systemPrompt = [
  "你是思政资讯网站的主题分类编辑。这篇材料当前挂了多个主题，请根据正文重心，从下面 10 个主题里选出唯一一个最贴切的主主题。",
  "只看材料核心在讲哪件事，不要因为顺带提及就选别的；一篇材料只能属于一个主题。",
  "主题清单：",
  ...TOPICS.map((t, i) => `${i + 1}. ${t.name}：${t.definition}`),
  "只输出 JSON，字段为 primaryTopic，值必须是上面某个主题的完整名称。",
].join("\n");

interface Row {
  article_id: string;
  title: string;
  body_text: string | null;
  summary: string | null;
  tags: string[];
}

// 先取所有 listed 且带主题的，在 JS 端筛出多主题的（SQL 里数数组交集较绕）。
const all = await sql<Row[]>`
  SELECT p.article_id, a.title, a.body_text, p.summary, p.tags
  FROM publications p JOIN articles a ON a.id = p.article_id
  WHERE p.visibility = 'public' AND p.eligible
    AND (p.tags && ${TOPIC_TAGS}::text[])`;

const rows = all.filter((r) => r.tags.filter((t) => topicSet.has(t)).length > 1);
console.log(`待修复多主题文章 ${rows.length} 篇，使用模型 ${await modelFor("structure")}`);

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

let written = 0;
const perTopic = new Map<string, number>();
let processed = 0;
for (const row of rows) {
  const body = (row.body_text ?? "").trim() || (row.summary ?? "").trim() || row.title;
  const user = [
    "【标题】" + row.title,
    "【正文】" + (body.length > MAX_INPUT_CHARS ? body.slice(0, MAX_INPUT_CHARS) : body),
  ].join("\n\n");

  let primary: string | null = null;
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
    console.log("  失败 " + row.article_id + "：" + (e instanceof Error ? e.message : String(e)));
  }

  if (primary) {
    perTopic.set(primary, (perTopic.get(primary) ?? 0) + 1);
    console.log("  " + primary + "  <= " + row.title);
  }
  if (apply && primary) {
    const base = keepBaseTags(row.tags);
    const nextTags = [...base.categories, primary, ...base.entities];
    await sql`UPDATE publications SET tags = ${nextTags}, updated_at = now() WHERE article_id = ${row.article_id}`;
    written += 1;
  }
  processed += 1;
}

console.log("\n本次重判主题分布:");
for (const t of TOPIC_TAGS) if (perTopic.has(t)) console.log("  " + perTopic.get(t) + "  " + t);
console.log(apply ? `\n写库完成，更新 ${written} / ${processed} 篇。` : `\n试算结束（未写库），共 ${processed} 篇。`);
await closeDb();
