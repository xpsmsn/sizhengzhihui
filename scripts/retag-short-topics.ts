// AI生成
// 一次性脚本：补齐 listed 范围内缺新主题、但正文不足 100 字的短讯。没有正文可依，改用标题
// （加旧标签作辅助）让模型选唯一主主题。默认试算，加 --apply 写库。
//
// 用法：
//   node --env-file-if-exists=.env scripts/retag-short-topics.ts
//   node --env-file-if-exists=.env scripts/retag-short-topics.ts --apply
import { z } from "zod";
import { closeDb, sql } from "@aihot/backend/db";
import { chatJson } from "@aihot/backend/providers/llm";
import { modelFor } from "@aihot/backend/editorial/models";
import { TOPICS } from "@aihot/backend/publication/topics";
import { CATEGORY_TAGS, ENTITY_TAGS, TOPIC_TAGS } from "@aihot/industry/taxonomy";

const apply = process.argv.includes("--apply");
const PROMPT_VERSION = "retag-short-topics-2026-12-13";

const categorySet = new Set<string>(CATEGORY_TAGS);
const entitySet = new Set<string>(ENTITY_TAGS);
const topicSet = new Set<string>(TOPIC_TAGS);

const TopicResultSchema = z.object({
  primaryTopic: z.string().refine((v) => topicSet.has(v.trim()), { message: "必须是给定主题之一" }),
});

const systemPrompt = [
  "你是思政资讯网站的主题分类编辑。这些是没有正文的短讯，请根据标题（和已有标签线索）从下面 10 个主题里选出唯一一个最贴切的主主题。",
  "人事任免、党委书记任命归党建与从严治党；习近平讲话、致信、重要文章归重要讲话精神；助学贷款资助归就业与生涯。",
  "主题清单：",
  ...TOPICS.map((t, i) => `${i + 1}. ${t.name}：${t.definition}`),
  "只输出 JSON，字段为 primaryTopic，值必须是上面某个主题的完整名称。",
].join("\n");

interface Row {
  article_id: string;
  title: string;
  tags: string[];
}

const rows = await sql<Row[]>`
  SELECT p.article_id, a.title, p.tags
  FROM publications p JOIN articles a ON a.id = p.article_id
  WHERE p.visibility = 'public' AND p.eligible
    AND NOT (p.tags && ${TOPIC_TAGS}::text[])`;

console.log(`待补齐短讯 ${rows.length} 篇，使用模型 ${await modelFor("structure")}`);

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
for (const row of rows) {
  const user = "【标题】" + row.title + "\n【已有标签】" + row.tags.join("、");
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
  console.log("  " + (primary ?? "（失败）") + "  <= " + row.title);
  if (apply && primary) {
    const base = keepBaseTags(row.tags);
    const nextTags = [...base.categories, primary, ...base.entities];
    await sql`UPDATE publications SET tags = ${nextTags}, updated_at = now() WHERE article_id = ${row.article_id}`;
    written += 1;
  }
}

console.log(apply ? `\n写库完成，更新 ${written} 篇。` : "\n试算结束（未写库）。");
await closeDb();
