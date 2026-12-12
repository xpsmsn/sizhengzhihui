// AI生成
// 一次性脚本：给全部文章回填正文指纹（body_fingerprint / body_minhash / fingerprint_kind）。
// 纯本地计算，不调用模型；默认试算只做统计，加 --apply 才写库。
//
// 用法：
//   node --env-file-if-exists=.env scripts/backfill-fingerprints.ts          # 试算
//   node --env-file-if-exists=.env scripts/backfill-fingerprints.ts --apply  # 写库
import { closeDb, sql } from "@aihot/backend/db";
import { computeFingerprint, type ArticleFingerprint } from "@aihot/backend/lib/fingerprint";

const apply = process.argv.includes("--apply");
const BATCH = 100;

interface Row {
  id: string;
  title: string | null;
  body_text: string | null;
  summary: string | null;
}
const rows: Row[] = await sql<Row[]>`
  SELECT a.id, a.title, a.body_text, p.summary
  FROM articles a LEFT JOIN publications p ON p.article_id = a.id
  ORDER BY a.id`;

const results: Array<{ id: string; fp: ArticleFingerprint }> = [];
const kindCount = { body: 0, "title-summary": 0 };
const started = Date.now();
for (const row of rows) {
  const fp = computeFingerprint({ bodyText: row.body_text, title: row.title, summary: row.summary });
  kindCount[fp.fingerprintKind] += 1;
  results.push({ id: row.id, fp });
}

console.log(`扫描文章 ${rows.length} 篇，指纹计算耗时 ${Date.now() - started}ms`);
console.log(`正文指纹 ${kindCount.body} 篇，标题摘要弱证据 ${kindCount["title-summary"]} 篇`);
for (const { id, fp } of results.slice(0, 5)) {
  console.log(`  样例 ${id}：${fp.fingerprintKind}，指纹 ${fp.bodyFingerprint.slice(0, 16)}…，MinHash ${fp.bodyMinhash.length} 位`);
}

if (!apply) {
  console.log("\n试算结束（未写库）。加 --apply 执行回填。");
  await closeDb();
  process.exit(0);
}

let updated = 0;
for (const { id, fp } of results) {
  await sql`UPDATE articles SET
    body_fingerprint = ${fp.bodyFingerprint},
    body_minhash = ${fp.bodyMinhash}::int[],
    fingerprint_kind = ${fp.fingerprintKind}
  WHERE id = ${id}`;
  updated += 1;
  if (updated % 200 === 0) console.log(`已回填 ${updated}/${results.length}`);
}
console.log(`\n回填完成，共更新 ${updated} 篇。`);
await closeDb();
