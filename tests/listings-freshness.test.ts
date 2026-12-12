// AI生成
// Listings, conditional RSS and content freshness.
import { tag } from "./setup.ts";
import assert from "node:assert/strict";
import http from "node:http";
import { after, before, describe, test } from "node:test";
import { config } from "@aihot/backend/config";
import { closeDb as closeDbReal, sql } from "@aihot/backend/db";
import { collectSource } from "@aihot/backend/sources/collect";
import { previewSource } from "@aihot/backend/admin/sources";
import { upsertMaterial } from "@aihot/backend/content/materials";
import { extractArticleBody } from "@aihot/backend/content/extract";
import { buildScoreInput, loadAnalyzeInput } from "@aihot/backend/editorial/analyze";
import { groupArticle } from "@aihot/backend/events/group";
import { publishArticle } from "@aihot/backend/publication/publish";
import { selectedContent } from "@aihot/backend/notify/deliver";
import { candidates } from "@aihot/backend/reports/compose";
import { buildApp } from "../apps/api/src/app.ts";
const closeDb = async (): Promise<void> => {}; // the shared pool closes once at the end of this file
const __noopAsync = async (): Promise<void> => {};
// A listing that names one article more than once stores it once, a feed whose entries are sections
// of one page (release notes #september-24-2026 …) keeps one article per section when the source says
describe("listings", async () => {
  before(async () => {
  config.allowPrivateNetworkFetch = true;
  });
const T = tag(); const DUP_SOURCE = `test-rss-dup-${T}`; const NOTES_SOURCE = `test-rss-notes-${T}`; const GARBLED_SOURCE = `test-rss-garbled-${T}`; const CHANGELOG_SOURCE = `test-web-changelog-${T}`; const DAY = 86_400_000;
const item = (title: string, link: string, daysAgo: number) => `<item><title>${title}</title><link>${link}</link><guid>${link}</guid><pubDate>${new Date(Date.now() - daysAgo * DAY).toUTCString()}</pubDate><description>${title} summary</description></item>`;
const feeds: Record<string, string> = {
  "/dup.xml": [item(`DevDay — optimization breakout ${T}`, `https://example.org/watch-${T}`, 0.1), item(`Balance accuracy, latency, and cost ${T}`, `https://example.org/watch-${T}`, 0.1)].join(""), "/notes.xml": ["september-24", "september-23", "september-22"].map((d, i) => item(`Release notes — ${d} ${T}`, `https://example.org/notes-${T}/overview#${d}`, 0.1 + i)).join(""), };
const story = "9月25日，维多利亚的秘密上海淮海旗舰店开业，这是维密在中国市场运营十周年之际对线下门店的一次重新布局。".repeat(50); const lose = (s: string, at: number, n: number) => s.slice(0, at) + "\uFFFD".repeat(n) + s.slice(at + 1); const title = `维密重回上海淮海路，中国市场进入扩店阶段 ${T}`;
const garbledLoads = [[title, story], [title, lose(story, 120, 3)], [lose(title, 2, 2), lose(story, 700, 2)]]; let garbledLoad = 0;
const heading = (level: number, id: string, text: string) => `<h${level} class="anchor" id="${id}">${text}<a href="#${id}" class="hash-link" title="${text}的直接链接">\u200b</a></h${level}>`;
const changelog = `<!doctype html><html><body><article><div class="theme-doc-markdown markdown"><div class="row"><div class="col"><h1>更新日志</h1><hr>
${heading(2, "时间-2026-09-10", "时间: 2026-09-10")}
${heading(3, "deepseek-v41-flash-发布", `DeepSeek-V4.1-Flash 发布 ${T}`)}<p>今天，我们正式发布 DeepSeek-V4.1-Flash 模型。</p>
${heading(2, "时间-2025-12-01", "时间: 2025-12-01")}
${heading(3, "deepseek-v32", `DeepSeek-V3.2 ${T}`)}<p>DeepSeek-V3.2 正式版上线。</p>
${heading(3, "deepseek-v32-speciale", `DeepSeek-V3.2-Speciale ${T}`)}<p>DeepSeek-V3.2-Speciale 临时接口上线。</p>
${heading(2, "时间2024-05-17", "时间：2024-05-17")}
${heading(3, "deepseek-chat-4", `deepseek-chat ${T}`)}<p>deepseek-chat 模型升级为 DeepSeek-V2-0517。</p>
</div></div></div></article></body></html>`;
const server = http.createServer((req, res) => {
  if (req.url === "/updates/") {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" }); res.end(changelog); return;
  }
  let entries = feeds[req.url ?? ""] ?? "";
  if (req.url === "/garbled.xml") {
    const [t, description] = garbledLoads[garbledLoad++ % garbledLoads.length]!;
    entries = `<item><title>${t}</title><link>https://example.org/p/${T}?f=rss</link><pubDate>${new Date().toUTCString()}</pubDate><description><![CDATA[<p>${description}</p>]]></description></item>`;
  }
  res.writeHead(200, { "content-type": "application/rss+xml; charset=utf-8" }); res.end(`<?xml version="1.0"?><rss version="2.0"><channel><title>t</title>${entries}</channel></rss>`);
});
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve())); const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`; config.allowPrivateNetworkFetch = true;
before(async () => {
  const cursor = sql.json({ initializedAt: "2024-01-01T00:00:00.000Z" });
  await sql`INSERT INTO sources (id, name, kind, config, tier, participation_mode, cursor, next_fetch_at) VALUES
    (${DUP_SOURCE}, 'Test feed', 'rss', ${sql.json({ feedUrl: `${base}/dup.xml` })}, 'T1', 'editorial', ${cursor}, '2100-01-01'),
    (${NOTES_SOURCE}, 'Test release notes', 'rss', ${sql.json({ feedUrl: `${base}/notes.xml`, preserveUrlFragment: true })}, 'T1', 'editorial', ${cursor}, '2100-01-01'),
    (${GARBLED_SOURCE}, 'Test garbling feed', 'rss', ${sql.json({ feedUrl: `${base}/garbled.xml` })}, 'T1', 'hot_signal', ${cursor}, '2100-01-01'),
    (${CHANGELOG_SOURCE}, 'Test changelog', 'web_list', ${sql.json({ url: `${base}/updates/`, baseUrl: `${base}/updates/`, parseMode: "docusaurus_changelog", allowUrlPrefixes: [`${base}/updates/`], preserveUrlFragment: true })}, 'T1', 'editorial', ${cursor}, '2100-01-01')`;
});
after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve())); await __noopAsync(); await __noopAsync();
});
const articles = (sourceId: string) => sql<{ url: string; title: string; revision: number }[]>`SELECT url, title, revision FROM articles WHERE source_id = ${sourceId} ORDER BY url`;
test("an article a feed lists twice is stored once and stays put across fetches", async () => {
  for (let run = 0; run < 3; run++) assert.equal((await collectSource(DUP_SOURCE, { force: true })).status, "ok"); const rows = await articles(DUP_SOURCE); assert.equal(rows.length, 1);
  assert.deepEqual([rows[0]!.title, rows[0]!.revision], [`DevDay — optimization breakout ${T}`, 1], "the first entry, never revised");
});
test("sections of one page are separate articles when the source keeps fragments", async () => {
  for (let run = 0; run < 2; run++) assert.equal((await collectSource(NOTES_SOURCE, { force: true })).status, "ok"); const rows = await articles(NOTES_SOURCE);
  assert.deepEqual( rows.map((r) => [r.url.replace(/^.*#/, "#"), r.revision]), [["#september-22", 1], ["#september-23", 1], ["#september-24", 1]], );
});
test("a feed that garbles different characters on every load keeps one version", async () => {
  for (let run = 0; run < 3; run++) assert.equal((await collectSource(GARBLED_SOURCE, { force: true })).status, "ok"); const rows = await articles(GARBLED_SOURCE); assert.deepEqual(rows.map((r) => [r.title, r.revision]), [[title, 1]]);
});
test("a changelog's date headings date its updates and are no articles themselves", async () => {
  assert.equal((await collectSource(CHANGELOG_SOURCE, { force: true })).status, "ok");
  const rows = await sql<{ url: string; title: string; published_at: Date | null }[]>`
    SELECT url, title, published_at FROM articles WHERE source_id = ${CHANGELOG_SOURCE} ORDER BY published_at DESC, url`;
  assert.deepEqual( rows.map((r) => [decodeURIComponent(r.url.replace(/^.*#/, "#")), r.title.replace(` ${T}`, ""), r.published_at?.toISOString()]), [ ["#deepseek-v41-flash-发布", "DeepSeek-V4.1-Flash 发布", "2026-09-09T16:00:00.000Z"], ["#deepseek-v32", "DeepSeek-V3.2", "2025-11-30T16:00:00.000Z"], ["#deepseek-v32-speciale", "DeepSeek-V3.2-Speciale", "2025-11-30T16:00:00.000Z"], ["#deepseek-chat-4", "deepseek-chat", "2024-05-16T16:00:00.000Z"], ], );
});
});
describe("rss-conditional", async () => {
  before(async () => {
  config.allowPrivateNetworkFetch = true;
  });
const T = tag(); let version = 1; let broken = false; let redirectNew = false; const requests: Array<{ path: string; etag?: string; modified?: string }> = []; const modified = 'Mon, 28 Sep 2026 10:00:00 GMT';
const server = http.createServer((req, res) => {
  const path = req.url ?? '/'; requests.push({ path, etag: req.headers['if-none-match'], modified: req.headers['if-modified-since'] });
  if (path === '/redirect') { res.writeHead(302, { location: redirectNew ? '/new.xml' : '/old.xml' }); res.end(); return; } const etag = path === '/modified.xml' ? undefined : path === '/feed.xml' ? `"v${version}"` : '"shared"';
  if ((etag && req.headers['if-none-match'] === etag) || (!etag && req.headers['if-modified-since'] === modified)) {
    res.writeHead(304, { ...(etag ? { etag } : {}), 'last-modified': modified }); res.end(); return;
  }
  const entries = Array.from({ length: path === '/feed.xml' ? 40 : 1 }, (_, i) => `<item><title>Entry ${i} ${path === '/feed.xml' && i === 0 ? version : path} ${T}</title><link>https://example.org/rss-conditional-${T}/${path.replaceAll('/', '')}/${i}</link><pubDate>${new Date(Date.now() - 1000 * i).toUTCString()}</pubDate></item>`).join('');
  res.writeHead(200, { 'content-type': 'application/rss+xml', ...(etag ? { etag } : {}), 'last-modified': modified }); res.end(broken ? '<not-feed/>' : `<rss version="2.0"><channel><title>Feed</title>${entries}</channel></rss>`);
});
await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve)); const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`; config.allowPrivateNetworkFetch = true;
after(async () => { await new Promise<void>(resolve => server.close(() => resolve())); await __noopAsync(); await __noopAsync(); });
async function source(id: string, path: string, initialized = true) {
  await sql`INSERT INTO sources (id,name,kind,config,tier,participation_mode,cursor,next_fetch_at)
    VALUES (${id},'RSS conditional test','rss',${sql.json({ feedUrl: base + path })},'T1','editorial',${initialized ? sql.json({ initializedAt: new Date().toISOString() }) : null},'2100-01-01')`;
}
const cursor = async (id: string) => (await sql`SELECT cursor FROM sources WHERE id=${id}`)[0]!.cursor;
test('RSS first backfill, ordinary window, 304, revision and config edits preserve collection behavior', async () => {
  const id = `rss-conditional-${T}`; await source(id, '/feed.xml', false); assert.equal((await collectSource(id)).created, 30); assert.equal((await cursor(id)).rss, undefined, 'the first backfill cap must not freeze the ordinary window');
  assert.equal((await collectSource(id)).created, 10); assert.equal((await cursor(id)).rss.etag, '"v1"'); const third = await collectSource(id); assert.deepEqual([third.status, third.found, third.created, third.revised], ['ok', 0, 0, 0]);
  assert.equal(requests.at(-1)!.etag, '"v1"'); const [run] = await sql`SELECT detail FROM fetch_runs WHERE source_id=${id} ORDER BY id DESC LIMIT 1`; assert.deepEqual(run!.detail, { notModified: true, httpStatus: 304 });
  const [healthy] = await sql`SELECT health,fail_count FROM sources WHERE id=${id}`; assert.deepEqual({ ...healthy }, { health: 'ok', fail_count: 0 }); version = 2;
  assert.equal((await collectSource(id)).revised, 1, 'a changed feed is parsed and stored normally'); await sql`UPDATE sources SET config=config || '{"summaryIsBody":true}'::jsonb WHERE id=${id}`;
  assert.equal((await collectSource(id)).status, 'ok'); assert.equal(requests.at(-1)!.etag, undefined, 'config edits must reprocess unchanged bytes'); await collectSource(id, { force: true });
  assert.equal(requests.at(-1)!.etag, undefined, 'manual recollection bypasses validation'); const [saved] = await sql`SELECT id,kind,config,cursor FROM sources WHERE id=${id}`;
  assert.equal((await previewSource(saved as never)).count, 40, 'preview still returns items for an unchanged feed'); assert.equal(requests.at(-1)!.etag, undefined); const beforeFailure = await cursor(id); version = 3; broken = true;
  assert.equal((await collectSource(id)).status, 'failed'); assert.deepEqual(await cursor(id), beforeFailure, 'failed parsing never advances the success validator'); broken = false; assert.equal((await collectSource(id)).revised, 1);
  assert.equal(requests.at(-1)!.etag, '"v2"');
});
test('Last-Modified works without ETag and changing redirect targets cannot accept an unrelated 304', async () => {
  const lm = `rss-modified-${T}`; await source(lm, '/modified.xml'); assert.equal((await collectSource(lm)).created, 1); assert.equal((await collectSource(lm)).found, 0); assert.equal(requests.at(-1)!.modified, modified);
  const redirect = `rss-redirect-${T}`; await source(redirect, '/redirect'); assert.equal((await collectSource(redirect)).created, 1); redirectNew = true;
  assert.equal((await collectSource(redirect)).created, 1, 'new destination is fetched without old destination validators'); assert.equal(requests.at(-1)!.path, '/new.xml'); assert.equal(requests.at(-1)!.etag, undefined);
});
});
// Failure cases: a catalogue tail becomes today's news; no date is presented as a publication date;
// a high model score bypasses unknown freshness; an already queued card bypasses the new rule;
describe("content-freshness", async () => {
  before(async () => {
  config.allowPrivateNetworkFetch=true;
  });
const T=tag(), SOURCE=`freshness-${T}`; const body='This page describes an existing model released in 2025. Its benchmark scores and pricing are reference data, with no announcement of a new change. '.repeat(5);
let listing: Array<{title:string;url:string;date:string|null;summary:string}>=[]; let html='';
const server=http.createServer((req,res)=>{
  res.setHeader('content-type',req.url==='/list'?'application/json':'text/html'); res.end(req.url==='/list'?JSON.stringify(listing):html);
});
await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve)); const base=`http://127.0.0.1:${(server.address() as {port:number}).port}`; config.allowPrivateNetworkFetch=true; const app=await buildApp();
before(async()=>{
  await sql`INSERT INTO sources(id,name,kind,tier,participation_mode,config,cursor,next_fetch_at)
    VALUES(${SOURCE},'Research catalogue','json_list','T1','editorial',${sql.json({url:base+'/list',titlePaths:['title'],urlTemplate:'{raw:url}',publishedAtPath:'date',summaryPaths:['summary'],summaryIsBody:true})},${sql.json({initializedAt:new Date().toISOString()})},'2100-01-01')`;
});
after(async()=>{await app.close();await new Promise<void>(resolve=>server.close(()=>resolve()));await __noopAsync();await __noopAsync();}); const row=async(id:string)=>(await sql`SELECT * FROM articles WHERE id=${id}`)[0]!;
async function highScore(id:string){
  const a=await row(id);
  await sql`INSERT INTO analyses(article_id,input_revision,origin,relevance,category,title_zh,summary_zh,score,selected,output)
    VALUES(${id},${a.revision},'rule','pass','ai-models',${'模型资料 '+id},'这是一份模型资料，评分不能证明它刚发布。',99,true,${sql.json({scope:'single',fact:{title:'Model release',subject:'Maker',action:'release',object:'Model'}})})`;
  await sql`UPDATE articles SET grouping_status='complete',grouped_at=now(),selection_adds_value=true WHERE id=${id}`; await publishArticle(id);
}
test('a previously unseen, undated tail cannot become selected news, heat, a report or a queued push',async()=>{
  const now=new Date(); listing=Array.from({length:60},(_,i)=>({url:`${base}/known-${i}`,title:`Known ${i}`,date:now.toISOString(),summary:body})); await collectSource(SOURCE);
  listing.push({url:base+'/old-model',title:'Old model data',date:null,summary:body}); assert.equal((await collectSource(SOURCE)).created,1); const [a]=await sql`SELECT * FROM articles WHERE url=${base+'/old-model'}`;
  assert.equal(a!.published_at,null); assert.equal(a!.backfill,true,'unknown publication time does not establish recency'); const input=await loadAnalyzeInput(a!.id); const score=buildScoreInput(input!);
  assert.ok(!score.includes(now.toISOString().slice(0,10)),'discovery must not be labelled publication'); await highScore(a!.id); assert.equal((await groupArticle(a!.id)).verdict,'historical');
  assert.equal((await sql`SELECT selected FROM publications WHERE article_id=${a!.id}`)[0]!.selected,false);
  for(const url of ['/api/v1/items?mode=selected','/api/site/timeline','/feed.xml','/api/v1/agent/latest']){
    const res=await app.inject({method:'GET',url});assert.equal(res.statusCode,200,url);assert.ok(!res.body.includes(a!.id),url);
  }
  assert.equal((await app.inject({method:'GET',url:`/api/site/items/${a!.id}`})).statusCode,200,'the material remains readable'); const candidatesNow=await candidates(new Date(Date.now()-86400000),new Date(Date.now()+1000));
  assert.ok(!candidatesNow.some(e=>e.itemId===a!.id)); assert.equal((await selectedContent(a!.id)).status,'skipped'); await sql`UPDATE publications SET selected=true,backfill=false WHERE article_id=${a!.id}`;
  assert.equal((await selectedContent(a!.id)).status,'skipped','a card queued under the old rules is rechecked');
});
test('an original source can supply a missing date without changing the text; discovery and explicit backfill are preserved',async()=>{
  const discoveredAt=new Date();
  for(const mode of ['old','fresh','first-import'] as const){
    const material={sourceId:SOURCE,url:`${base}/later-${mode}`,title:'Unchanged material',bodyText:body,via:'fetch' as const,discoveredAt,backfill:mode==='first-import'?'first-import':null}; const created=await upsertMaterial(material);
    const publishedAt=new Date(discoveredAt.getTime()-(mode==='old'?180*86400000:3600000)); const updated=await upsertMaterial({...material,publishedAt});
    assert.equal(updated.revised,true,'a newly verified time changes the analysis input'); const a=await row(created.articleId); assert.equal(a.published_at.getTime(),publishedAt.getTime());
    assert.equal(a.discovered_at.getTime(),discoveredAt.getTime()); assert.equal(a.backfill,mode!=='fresh'); assert.equal(a.timeline_at.getTime(),publishedAt.getTime(),'归日按发布时间，不按收录时间');
    assert.equal((await upsertMaterial({...material,publishedAt})).revised,false); await highScore(created.articleId); assert.equal((await selectedContent(created.articleId)).status,mode==='fresh'?'ready':'skipped');
  }
});
test('body extraction uses page publication metadata, never its updated time or a model release in the prose',async()=>{
  const publishedAt=new Date(Date.now()-200*86400000).toISOString();
  for(const mode of ['published','modified-only'] as const){
    html=`<html><head><title>Model reference</title>${mode==='published'?`<meta property="article:published_time" content="${publishedAt}">`:''}<meta property="article:modified_time" content="${new Date().toISOString()}"></head><body><article><h1>Model reference</h1><p>${body}</p></article></body></html>`;
    const {articleId}=await upsertMaterial({sourceId:SOURCE,url:`${base}/extract-${mode}`,title:'Model reference',via:'fetch'}); assert.equal(await extractArticleBody(articleId),'ok'); const a=await row(articleId);
    assert.equal(a.published_at?.toISOString()??null,mode==='published'?publishedAt:null); assert.equal(a.backfill,true);
  }
});
test('the second fetch of an initial catalogue still archives its undated remainder',async()=>{
  const id=`first-${T}`; await sql`INSERT INTO sources(id,name,kind,config,next_fetch_at) SELECT ${id},name,kind,config||'{"_aihot":{"initialBackfillLimit":1}}'::jsonb,'2100-01-01' FROM sources WHERE id=${SOURCE}`;
  listing=[0,1,2].map(i=>({url:`${base}/initial-${i}`,title:`Reference ${i}`,date:null,summary:body})); assert.equal((await collectSource(id)).created,1); assert.equal((await collectSource(id)).created,2);
  const rows=await sql`SELECT backfill FROM articles WHERE source_id=${id}`; assert.equal(rows.length,3);assert.ok(rows.every(a=>a.backfill));
});
});
after(async () => { const queue = await import("@aihot/backend/jobs/queue"); const db = await import("@aihot/backend/db"); await queue.stopBoss(); await db.closeDb(); });
