// AI生成
// Publication window and date correction: verified historical dates and the collection publication window.
import { tag } from "./setup.ts";
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { closeDb as closeDbReal, sql } from "@aihot/backend/db";
import { upsertMaterial } from "@aihot/backend/content/materials";
import { correctPublicationDate, previewPublicationDateCorrection } from "@aihot/backend/admin/content";
import { publishArticle } from "@aihot/backend/publication/publish";
import { getBoss } from "@aihot/backend/jobs/queue";
import { installModules } from "@aihot/backend/modules";
import http from "node:http";
import { config } from "@aihot/backend/config";
import { collectSource } from "@aihot/backend/sources/collect";
import { previewSource, previewStoredSource } from "@aihot/backend/admin/sources";
const closeDb = async (): Promise<void> => {}; // the shared pool closes once at the end of this file
const __noopAsync = async (): Promise<void> => {};
// Failure cases: a verified historical date is rejected because imported discovery time is guessed;
// correction changes content revisions, paid decisions or selection; an independent discovery sort is
describe("publication-date-correction", async () => {
const T=tag(); const source=`date-correction-${T}`; const old='2020-02-15T00:00:00.000Z'; const corrected='2020-10-29T00:00:00.000Z';
before(async()=>{
  await getBoss(); await sql`INSERT INTO sources(id,name,kind,tier,participation_mode,site_fulltext) VALUES(${source},'Verified date','rss','T1','editorial',true)`;
  installModules([{name:'date-check',on:{articleChanged:async(change,tx)=>{
    await tx`INSERT INTO settings(key,value) VALUES(${`date-hook:${change.id}`},${tx.json(change)})`;
  }}}]);
});
after(async()=>{installModules([]);await __noopAsync();await __noopAsync();});
async function fixture(independent=false){
  const {articleId:id}=await upsertMaterial({sourceId:source,url:`https://example.test/${tag()}`,title:'保留原文',bodyText:'A verified body',bodyStatus:'ok',via:'import',publishedAt:new Date(old),discoveredAt:new Date(old)});
  await sql`UPDATE articles SET backfill=false,backfill_reason=NULL,processing_state='analyzed',grouping_status='complete',grouped_at=now(),
    timeline_at=${new Date(independent?'2020-11-01T00:00:00.000Z':old)} WHERE id=${id}`;
  await sql`INSERT INTO analyses(article_id,input_revision,origin,relevance,title_zh,summary_zh,selected) VALUES(${id},1,'rule','pass','保留标题','保留既有判断',true)`;
  await sql`INSERT INTO editorial_overrides(article_id,fields,version,reason) VALUES(${id},'{"title":"人工标题","selected":true}'::jsonb,3,'Keep editorial judgement')`;
  await sql`INSERT INTO grouping_overrides(article_id,reason,actor) VALUES(${id},'Keep manual grouping','test')`;
  await sql`INSERT INTO receipts(logical_key,service,purpose,subject,status,response) VALUES(${`date-${id}`},'test','score_article',${`article:${id}`},'completed','{"recorded":true}')`; await publishArticle(id); return id;
}
async function retained(id:string){
  const [a]=await sql`SELECT revision,content_hash,title,body_text,discovered_at,backfill,backfill_reason,processing_state,processing_attempts,processing_retry_at,
    processing_queued_at,grouping_status,grouped_at,selection_adds_value FROM articles WHERE id=${id}`;
  const [p]=await sql`SELECT to_jsonb(p)-ARRAY['published_at','timeline_at','sort_at','revision','updated_at'] AS decision FROM publications p WHERE article_id=${id}`;
  return {a,publication:p!.decision,analyses:await sql`SELECT * FROM analyses WHERE article_id=${id}`, revisions:await sql`SELECT * FROM article_revisions WHERE article_id=${id}`,overrides:await sql`SELECT * FROM editorial_overrides WHERE article_id=${id}`, grouping:await sql`SELECT * FROM grouping_overrides WHERE article_id=${id}`,receipts:await sql`SELECT * FROM receipts WHERE subject=${`article:${id}`}`, jobs:await sql`SELECT id,name,data FROM pgboss.job ORDER BY id`};
}
test('verified old dates correct publication and its existing date-based sort without rejudging imported history',async()=>{
  const id=await fixture(); const before=await retained(id); const plan=(await previewPublicationDateCorrection(id,corrected))!; assert.equal(plan.timelineFollowsPublication,true); assert.equal(plan.after.publishedAt,corrected);
  assert.equal(plan.after.timelineAt,corrected); const result=await correctPublicationDate(id,{version:plan.version,hash:plan.hash,publishedAt:corrected,requestId:`date-${id}`,reason:'Explicit published byline verified'},'test');
  assert.equal(result.status,'corrected'); assert.deepEqual(await retained(id),before); const [a]=await sql`SELECT published_at,published_at_claim,timeline_at FROM articles WHERE id=${id}`;
  for(const date of Object.values(a!))assert.equal(date.toISOString(),corrected); const [p]=await sql`SELECT published_at,timeline_at,sort_at FROM publications WHERE article_id=${id}`;
  for(const date of Object.values(p!))assert.equal(date.toISOString(),corrected); const [ledger]=await sql`SELECT payload FROM selected_ledger WHERE article_id=${id} ORDER BY seq DESC LIMIT 1`;
  assert.equal(ledger!.payload.publishedAt,corrected); assert.equal((await sql`SELECT 1 FROM settings WHERE key=${`date-hook:${id}`}`).length,1);
});
test('an independently recorded discovery sort remains unchanged',async()=>{
  const id=await fixture(true);const plan=(await previewPublicationDateCorrection(id,corrected))!; assert.equal(plan.timelineFollowsPublication,false); assert.equal(plan.after.timelineAt,'2020-11-01T00:00:00.000Z');
  await correctPublicationDate(id,{version:plan.version,hash:plan.hash,publishedAt:corrected,requestId:`date-${id}`,reason:'Verified original date'},'test'); const [a]=await sql`SELECT timeline_at FROM articles WHERE id=${id}`;
  assert.equal(a!.timeline_at.toISOString(),'2020-11-01T00:00:00.000Z');
});
test('the request is idempotent and a reused request identity cannot approve a different date',async()=>{
  const id=await fixture();const plan=(await previewPublicationDateCorrection(id,corrected))!; const input={version:plan.version,hash:plan.hash,publishedAt:corrected,requestId:`date-${id}`,reason:'Verified original date'};
  const first=await correctPublicationDate(id,input,'test'); assert.deepEqual(await correctPublicationDate(id,input,'test'),first);
  await assert.rejects(correctPublicationDate(id,{...input,publishedAt:'2020-11-02T00:00:00.000Z'},'test'),/request|请求|日期/);
  assert.equal((await sql`SELECT 1 FROM audit_log WHERE subject=${`content:${id}`} AND action='content.correct-publication-date'`).length,1);
});
test('malformed, recent or future dates and stale material metadata are refused',async()=>{
  const id=await fixture(); for(const value of ['2020-10-29','2020-02-30T00:00:00.000Z',new Date(Date.now()-86400000).toISOString(),new Date(Date.now()+86400000).toISOString()])
    await assert.rejects(previewPublicationDateCorrection(id,value),/ISO|日期|历史|future|recent|historical/); const plan=(await previewPublicationDateCorrection(id,corrected))!;
  const input={version:plan.version,hash:plan.hash,publishedAt:corrected,requestId:`stale-${id}`,reason:'Verified original date'}; await assert.rejects(correctPublicationDate(id,{...input,version:plan.version+1},'test'),/修改|版本|changed/);
  await sql`UPDATE articles SET updated_at=updated_at+interval '1 second' WHERE id=${id}`; await assert.rejects(correctPublicationDate(id,input,'test'),/修改|版本|changed/);
  const refreshed=(await previewPublicationDateCorrection(id,corrected))!; await sql`UPDATE articles SET url=url||'-changed' WHERE id=${id}`;
  await assert.rejects(correctPublicationDate(id,{...input,hash:refreshed.hash},'test'),/修改|版本|changed/);
  assert.equal((await sql`SELECT 1 FROM audit_log WHERE subject=${`content:${id}`} AND action='content.correct-publication-date'`).length,0);
});
test('a failed audit or a changed publication decision rolls back the entire correction',async()=>{
  const id=await fixture();const plan=(await previewPublicationDateCorrection(id,corrected))!;
  const snapshot=async()=>({a:await sql`SELECT * FROM articles WHERE id=${id}`,p:await sql`SELECT * FROM publications WHERE article_id=${id}`,ledger:await sql`SELECT * FROM selected_ledger WHERE article_id=${id}`});
  const before=await snapshot(); await sql.unsafe(`CREATE FUNCTION refuse_date_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.actor='refuse-date' THEN RAISE EXCEPTION 'audit unavailable'; END IF; RETURN NEW; END $$`);
  await sql.unsafe('CREATE TRIGGER refuse_date_audit BEFORE INSERT ON audit_log FOR EACH ROW EXECUTE FUNCTION refuse_date_audit()');
  try{await assert.rejects(correctPublicationDate(id,{version:plan.version,hash:plan.hash,publishedAt:corrected,requestId:`date-${id}`,reason:'Verified byline'},'refuse-date'),/audit unavailable/);
    assert.deepEqual(await snapshot(),before);assert.equal((await sql`SELECT 1 FROM settings WHERE key=${`date-hook:${id}`}`).length,0);
  }finally{await sql.unsafe('DROP TRIGGER refuse_date_audit ON audit_log');await sql.unsafe('DROP FUNCTION refuse_date_audit()');}
  await sql`UPDATE editorial_overrides SET fields='{"selected":false}'::jsonb WHERE article_id=${id}`;
  await assert.rejects(correctPublicationDate(id,{version:plan.version,hash:plan.hash,publishedAt:corrected,requestId:`decision-${id}`,reason:'Verified byline'},'test'),/公开|选稿|decision/); assert.deepEqual(await snapshot(),before);
});
});
// Failure cases: a first-import cap only postpones paid history processing until the next run;
// boundary-day, undated or future-dated entries bypass a fixed source publication window;
describe("collection-publication-window", async () => {
type Item = { id: string; date: string | null; link?: string; category?: string }; const lists = new Map<string, Item[]>(); const T = tag(); const cutoff = new Date(Date.now() - 86400_000); cutoff.setMilliseconds(0);
const server = http.createServer((req, res) => {
  const path = req.url!; const rows = lists.get(path) ?? [];
  if (path.startsWith("/json")) {
    res.setHeader("content-type", "application/json"); res.end(JSON.stringify(rows)); } else if (path.startsWith("/rss")) { res.setHeader("content-type", "application/rss+xml");
    res.end(`<rss version="2.0"><channel><title>Publication window</title>${rows.map(row => `<item><title>${row.id}</title><link>${row.link ?? `${base}/article${path}/${row.id}`}</link>${row.category ? `<category>${row.category}</category>` : ""}${row.date ? `<pubDate>${new Date(row.date).toUTCString()}</pubDate>` : ""}</item>`).join("")}</channel></rss>`);
  } else { res.setHeader("content-type", "text/html"); res.end(rows.map(row => `<article><a href="${base}/article${path}/${row.id}">${row.id}</a>${row.date ? `<time datetime="${row.date}"></time>` : ""}</article>`).join(""));
  }
});
await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve)); const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`; config.allowPrivateNetworkFetch = true;
after(async () => { await new Promise<void>(resolve => server.close(() => resolve())); await __noopAsync(); await __noopAsync(); });
for (const kind of ["rss", "web_list", "json_list"] as const) test(`${kind} applies the fixed publication window in preview, on the first and all subsequent runs`, async () => {
  const id = `window-${T}-${kind}`; const path = `/${kind}/${id}`;
  const rows: Item[] = [ { id: "old", date: new Date(cutoff.getTime() - 86400_000).toISOString() }, { id: "boundary", date: cutoff.toISOString() }, { id: "undated", date: null }, { id: "future", date: new Date(Date.now() + 86400_000).toISOString() }, { id: "current", date: new Date(Date.now() - 60_000).toISOString() }, ];
  lists.set(path, rows); const mapping = kind === "rss" ? { feedUrl: base + path } : kind === "json_list" ? { url: base + path, titlePaths: ["id"], urlTemplate: `${base}/article${path}/{id}`, publishedAtPath: "date" }
    : { url: base + path, itemSelector: "article", linkSelector: "a", publishedAtSelector: "time" }; const sourceConfig = { ...mapping, publishedAfter: cutoff.toISOString() };
  await sql`INSERT INTO sources(id,name,kind,participation_mode,config,next_fetch_at)
    VALUES(${id},${id},${kind},'editorial',${sql.json(sourceConfig)},'2100-01-01')`;
  for (const preview of [await previewSource({ id, kind, config: sourceConfig }), await previewStoredSource(id)]) {
    assert.equal(preview!.count, 1, "preview applies the same publication boundary before reporting its count"); assert.deepEqual(preview!.items.map(item => item.title), ["current"]);
  }
  assert.equal((await sql`SELECT count(*)::int AS n FROM articles WHERE source_id=${id}`)[0]!.n, 0, "preview remains read-only"); assert.equal((await collectSource(id)).created, 1);
  assert.equal((await collectSource(id)).created, 0, "a regular fetch must not start ingesting the old entries"); rows.push({ id: "latest", date: new Date(Date.now() - 30_000).toISOString() });
  assert.equal((await collectSource(id)).created, 1); const saved = await sql`SELECT title FROM articles WHERE source_id=${id} ORDER BY title`; assert.deepEqual(saved.map(row => row.title), ["current", "latest"]);
  const [queued] = await sql`SELECT count(*)::int AS n FROM pgboss.job j JOIN articles a ON a.id=j.data->>'articleId' WHERE a.source_id=${id}`; assert.equal(queued!.n, 2, "excluded history never queues extraction or paid analysis");
});
test("previews keep exactly what collection stores, under the source's URL, category and noise rules", async () => {
  const id = `rules-${T}`; const path = `/rss/${id}`; const at = new Date(Date.now() - 60_000).toISOString(); const kept = `${base}/article${path}/kept/`;
  lists.set(path, [ { id: "kept", date: at, link: `${kept}1`, category: "AI" }, { id: "denied-prefix", date: at, link: `${kept}private/2` }, { id: "outside-allowed", date: at, link: `${base}/elsewhere/3` }, { id: "denied-category", date: at, link: `${kept}4`, category: "Sports" }, { id: "sponsored", date: at, link: `${kept}5` }, ]);
  const sourceConfig = {
    feedUrl: base + path, allowUrlPrefixes: [kept], denyUrlPrefixes: [`${kept}private/`], denyCategories: ["Sports"], ingestNoiseFilter: { dropMarkers: ["sponsored"] }, itemUrlPrefixRewrite: { from: kept, to: "https://example.org/kept/" }, };
  await sql`INSERT INTO sources(id,name,kind,participation_mode,config,next_fetch_at)
    VALUES(${id},${id},'rss','editorial',${sql.json(sourceConfig)},'2100-01-01')`;
  const expected = [{ title: "kept", url: "https://example.org/kept/1" }];
  for (const preview of [await previewSource({ id, kind: "rss", config: sourceConfig }), await previewStoredSource(id)]) {
    assert.equal(preview!.count, 1); assert.deepEqual(preview!.items.map(({ title, url }) => ({ title, url })), expected);
  }
  assert.equal((await collectSource(id)).created, 1); assert.deepEqual((await sql`SELECT title, url FROM articles WHERE source_id=${id}`).map(({ title, url }) => ({ title, url })), expected);
});
});
after(async () => { const queue = await import("@aihot/backend/jobs/queue"); const db = await import("@aihot/backend/db"); await queue.stopBoss(); await db.closeDb(); });
