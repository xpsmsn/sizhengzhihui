// AI生成
// 一次性脚本：按 publication/licence.ts 的规则给官方文件标注条目级授权（articles.body_licence），
// 并把改动过的条目重新发布（body_mode 才会变）。
//
// 规则（licence.ts）：官方信源（T1 + editorial）+ 文件栏目 + 标题是文件而不是对文件的说明 +
// （有发文字号 或 标题是文件体裁）；转载栏目还要有发文字号。判不准的一律不开。
//
// 用法：
//   node --env-file-if-exists=.env scripts/mark-official-documents.ts          # 试算：只打印清单，不写库
//   node --env-file-if-exists=.env scripts/mark-official-documents.ts --apply  # 写库并重新发布
//   node --env-file-if-exists=.env scripts/mark-official-documents.ts --apply --only <article_id>
import { closeDb, sql } from "@aihot/backend/db";
import { publishArticle } from "@aihot/backend/publication/publish";
import { docNumberOf } from "@aihot/backend/publication/detail";
import { officialDocumentLicence } from "@aihot/backend/publication/scope";
const apply = process.argv.includes("--apply");
const onlyIndex = process.argv.indexOf("--only");
const only = onlyIndex >= 0 ? process.argv[onlyIndex + 1] : null;
interface Row {
  id: string;
  url: string;
  title: string | null;
  body_text: string | null;
  body_status: string;
  body_licence: string | null;
  body_licence_override: string | null;
  source_id: string;
  tier: string;
  participation_mode: string;
  source_name: string;
}
const [column] = await sql<{ present: boolean }[]>`
  SELECT count(*)::int > 0 AS present FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = 'articles' AND column_name = 'body_licence_override'`;
const hasOverride = !!column?.present;
const rows = await sql<Row[]>`
  SELECT a.id, a.url, a.title, a.body_text, a.body_status, a.body_licence,
         ${hasOverride ? sql`a.body_licence_override` : sql`NULL::text AS body_licence_override`},
         a.source_id, s.tier, s.participation_mode, s.name AS source_name
  FROM articles a JOIN sources s ON s.id = a.source_id
  WHERE s.tier = 'T1' AND s.participation_mode = 'editorial'
    AND a.body_status = 'ok' AND a.body_text IS NOT NULL AND length(a.body_text) > 200
    ${only ? sql`AND a.id = ${only}` : sql``}
  ORDER BY a.discovered_at DESC`;
const marked: Array<{ row: Row; licence: string; docNumber: string | null }> = [];
const candidates: Array<{ row: Row; reason: string }> = [];
for (const row of rows) {
  const docNumber = docNumberOf(row.body_text);
  const licence = officialDocumentLicence({ tier: row.tier, participationMode: row.participation_mode, url: row.url, title: row.title, docNumber, bodyText: row.body_text, });
  if (licence === "official-document") {
    if (row.body_licence !== licence) marked.push({ row, licence, docNumber });
  } else if (row.body_licence === "official-document") {
    candidates.push({ row, reason: "已标注但规则不再命中，需人工确认" });
  } else if (docNumber && /\/zcwj_|\/zhengce\/|\/srcsite\//.test(row.url)) {
    candidates.push({ row, reason: "有发文字号但规则未命中，请人工确认" });
  }
}
console.log(`扫描官方信源文章 ${rows.length} 条；按规则应标注 ${marked.length} 条；待人工确认 ${candidates.length} 条\n`);
for (const { row, docNumber } of marked) {
  console.log(`[标注] ${row.title ?? "(无标题)"}\n       文号：${docNumber ?? "无"}\n       来源：${row.source_name}\n       ${row.url}`);
}
if (marked.length) console.log("");
for (const { row, reason } of candidates) {
  console.log(`[复核] ${reason}\n       ${row.title ?? "(无标题)"}\n       ${row.url}`);
}
if (!apply) {
  console.log(`\n试算结束（未写库）。加 --apply 执行标注与重新发布。`);
  await closeDb();
  process.exit(0);
}
let published = 0;
for (const { row, licence } of marked) {
  await sql`UPDATE articles SET body_licence = ${licence} WHERE id = ${row.id}`;
  const result = await publishArticle(row.id);
  if (result?.changed) published += 1;
}
console.log(`\n已标注 ${marked.length} 条，重新发布 ${published} 条。`);
await closeDb();
