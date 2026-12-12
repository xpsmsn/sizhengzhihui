// AI生成
// Public exits: cache headers, category pages and the original preview.
import { tag } from "./setup.ts";
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { sql, closeDb as closeDbReal } from "@aihot/backend/db";
import { publishArticle } from "@aihot/backend/publication/publish";
import { upsertMaterial } from "@aihot/backend/content/materials";
import { buildApp } from "../apps/api/src/app.ts";
import { itemFeed } from "@aihot/backend/publication/feeds";
import { loadTimeline } from "@aihot/backend/publication/timeline";
import { v1Items } from "@aihot/backend/publication/v1";
import { CATEGORY_KEYS, PUBLIC_API_CATEGORY_KEYS, toPublicApiCategory } from "@aihot/contracts/taxonomy";
import { excerptOf } from "@aihot/backend/publication/detail";
const closeDb = async (): Promise<void> => {}; // the shared pool closes once at the end of this file
const __noopAsync = async (): Promise<void> => {};
// Failure modes: a reader can reuse withdrawn text for more than six minutes; stale-while-revalidate
// extends that window; report images use the static brand lifetime; conditional reads restore it.
describe("public-cache", async () => {
const app = await buildApp(); const T = tag(); let id: string;
before(async () => {
  await sql`INSERT INTO sources(id,name,kind,tier,participation_mode,site_fulltext,syndicate_fulltext)
    VALUES(${T},'Cache example','rss','T1','editorial',true,true)`;
  id = (await upsertMaterial({ sourceId:T, url:`https://example.com/${T}`,title:'公开缓存示例', bodyText:'允许公开的正文。'.repeat(50),bodyStatus:'ok',via:'fetch',publishedAt:new Date() })).articleId;
  await sql`INSERT INTO analyses(article_id,input_revision,origin,relevance,category,title_zh,summary_zh,score,selected)
    VALUES(${id},1,'rule','pass','policy','公开缓存示例','公开缓存摘要',90,true)`;
  await publishArticle(id,{releasedAt:new Date(Date.now()-60000)});
  for (const [kind,key] of [['weekly','2099-W40'],['monthly','2099-10']]) {
    const entry = {itemId:id,title:'公开缓存示例',summary:'公开缓存摘要'}; const content = {headline:'公开缓存示例',themes:[{heading:'模型',storyRefs:[entry]}]};
    await sql`INSERT INTO reports(kind,key,window_start,window_end,content,origin,generated_at)
      VALUES(${kind!},${key!},now()-interval '1 day',now(),${sql.json(content)},'manual',now())`;
  }
});
after(async()=>{await app.close();await __noopAsync();await __noopAsync();});
test('mutable content never authorizes a reader to reuse stale data beyond the withdrawal window',async()=>{
  const paths = ['/api/v1/agent','/openapi-v1.json','/api/v1/items', '/api/v1/weeklies/2099-W40','/api/v1/monthlies/2099-10','/api/v1/selected/snapshot', '/api/v1/agent/weekly/2099-W40', '/feed.xml','/feed/full.xml','/feed/all.xml','/feed/weekly.xml','/feed/monthly.xml', `/items/${id}/markdown`, `/og/items/${id}.png`, `/og/posters/${id}.png`, '/og/reports/weekly/2099-W40.png','/og/reports/monthly/2099-10.png'];
  const failures:string[]=[];
  for (const url of paths) {
    const response=await app.inject({method:'GET',url}); assert.equal(response.statusCode,200,url); const responses=[response];
    if(response.headers.etag){
      const conditional=await app.inject({method:'GET',url,headers:{'if-none-match':String(response.headers.etag)}}); assert.equal(conditional.statusCode,304,url); responses.push(conditional);
    }
    for(const r of responses){
      const cc=String(r.headers['cache-control']); const ttl=Number(cc.match(/(?:^|,)\s*max-age=(\d+)/)?.[1]??Infinity); const stale=Number(cc.match(/stale-while-revalidate=(\d+)/)?.[1]??0);
      if(ttl+stale>360) failures.push(`${url} ${r.statusCode}: ${cc}`);
    }
  }
  assert.deepEqual(failures,[], 'a cache purge cannot evict a reader\'s private HTTP cache');
});
});
// A category filter on the public API, RSS and MCP takes in exactly the categories the site publishes as
// it (site/site.ts PUBLIC_CATEGORIES), whatever the industry's categories are; the website filters by each
describe("public-categories", async () => {
const T = tag(); const SOURCE = `categories-${T}`; const now = new Date(); const at = new Date(now.getTime() - 3600_000); const title = (category: string) => `${T} ${category}`;
before(async () => {
  await sql`INSERT INTO sources (id, name, kind, tier) VALUES (${SOURCE}, 'Category fixture', 'rss', 'T1')`;
  for (const category of CATEGORY_KEYS) {
    const id = `${T}-${category}`;
    await sql`INSERT INTO articles (id, source_id, identity_key, url, title, discovered_at, timeline_at, published_at)
      VALUES (${id}, ${SOURCE}, ${id}, ${`https://example.org/${id}`}, ${title(category)}, ${at}, ${at}, ${at})`;
    await sql`INSERT INTO publications (article_id, title, source_id, channel, url, discovered_at, timeline_at, published_at, sort_at,
        eligible, selected, visible_after, visibility, tags, category)
      VALUES (${id}, ${title(category)}, ${SOURCE}, 'news', ${`https://example.org/${id}`}, ${at}, ${at}, ${at}, ${at},
        true, true, ${at}, 'public', ${[T]}, ${category})`;
  }
});
after(closeDb); const ours = (titles: string[]) => titles.filter((t) => t.startsWith(`${T} `)).sort();
test("a public category takes in the categories the site publishes as it, and only those", async () => {
  for (const key of PUBLIC_API_CATEGORY_KEYS) {
    const want = CATEGORY_KEYS.filter((k) => toPublicApiCategory(k) === key).map(title).sort(); const v1 = await v1Items({ mode: "selected", window: "24h", by: "timeline", category: key, q: null, limit: 100, cursor: null }, now);
    assert.deepEqual(ours(v1.items.map((i) => i.title)), want, `v1 and MCP, ${key}`); const rss = await itemFeed("selected", key, { now });
    assert.deepEqual(ours([...rss.matchAll(/<title><!\[CDATA\[(.*?)\]\]><\/title>/g)].map((m) => m[1]!)), want, `RSS, ${key}`);
  }
});
test("the website filters by each of its own categories", async () => {
  for (const key of CATEGORY_KEYS) {
    const timeline = await loadTimeline({ channel: "all", category: key, tag: T, limit: 40, now }); assert.deepEqual(ours(timeline.cards.map((c) => c.item.title)), [title(key)], key);
  }
});
});
// An original the page does not carry in full still has to be recognisable: the detail page says what
// it is (number, length, headings) and quotes its opening (publication/excerpt.ts). The quote is a
describe("original-preview", async () => {
const T = `original-preview-${tag()}`; const app = await buildApp(); let n = 0;
after(async () => {
  await app.close(); await __noopAsync(); await __noopAsync();
});
async function fixture(options: { full?: boolean; kind?: "web_list" | "mp_account"; licence?: string | null } = {}) {
  n += 1; const key = `${T}-${n}`; const source = key; const url = `https://example.org/${key}`; const marker = `标记句${key}。`; const bodyText = `${marker}各地区各高校要提高政治站位，把队伍建设摆在突出位置。`
    + "意见提出，要配齐配强专职辅导员队伍，落实专职辅导员队伍配备比例要求，完善辅导员职务职级双线晋升通道。".repeat(14); const bodyHtml = `<h2>一、总体要求</h2><p>${bodyText}</p><h3>（一）指导思想</h3><p>坚持正确方向。</p>`;
  await sql`INSERT INTO sources (id, name, kind, tier, participation_mode, site_fulltext, syndicate_fulltext, next_fetch_at)
    VALUES (${source}, '原文线索测试来源', ${options.kind ?? "web_list"}, 'T1', 'editorial', ${options.full ?? false}, true, '2100-01-01')`;
  const { articleId: id } = await upsertMaterial({ sourceId: source, url, title: `原标题 ${key}`, language: "zh", bodyText, bodyHtml, bodyStatus: "ok", via: "fetch", publishedAt: new Date() });
  if (options.licence !== undefined) await sql`UPDATE articles SET body_licence = ${options.licence} WHERE id = ${id}`;
  await sql`INSERT INTO analyses (article_id, input_revision, origin, relevance, category, title_zh, summary_zh, reason_zh, tags, score, selected)
    VALUES (${id}, 1, 'rule', 'pass', 'policy', ${`标题-${key}`}, ${`摘要-${key}`}, '推荐理由', ${[T, key]}, 90, true)`;
  await publishArticle(id, { releasedAt: new Date(Date.now() - 60_000) }); const [publication] = await sql<{ body_mode: string }[]>`SELECT body_mode FROM publications WHERE article_id = ${id}`;
  return { id, key, url, marker, bodyText, bodyMode: publication!.body_mode };
}
async function get(url: string, status = 200) {
  const response = await app.inject({ method: "GET", url }); assert.equal(response.statusCode, status, `${url}: ${response.body}`); return response;
}
test("a page without the full text says what the original is, and quotes its opening", async () => {
  const f = await fixture(); assert.equal(f.bodyMode, "summary");
  for (const suffix of ["", "/original"]) {
    const detail = (await get(`/api/site/items/${f.id}${suffix}`)).json(); assert.equal(detail.body, null); assert.equal(detail.readingMode, "full"); assert.equal(detail.original.excerpt, excerptOf(f.bodyText));
    assert.ok(detail.original.excerpt.includes(f.marker), "节选是原文开头"); assert.deepEqual(detail.original.headings, ["一、总体要求", "（一）指导思想"]); assert.equal(detail.original.chars, [...f.bodyText].length);
    assert.equal(detail.original.docNumber, null);
  }
});
test("the quote stays on the page: no machine exit carries it", async () => {
  const f = await fixture(); const exits = [ `/items/${f.id}/markdown`, "/feed.xml", "/feed/all.xml", "/feed/full.xml", `/api/v1/items?mode=selected&q=${f.key}`, "/api/v1/agent/latest", "/llms.txt", ];
  for (const path of exits) {
    const response = await get(path); assert.ok(!response.body.includes(f.marker), `节选外泄：${path}`);
  }
});
test("a WeChat account's original gives its facts but no quote", async () => {
  const f = await fixture({ kind: "mp_account" }); const detail = (await get(`/api/site/items/${f.id}`)).json(); assert.equal(detail.original.excerpt, null); assert.deepEqual(detail.original.headings, ["一、总体要求", "（一）指导思想"]);
  assert.ok(detail.original.chars > 0);
});
test("an article's own licence decides: an official document is shown in full", async () => {
  const f = await fixture({ licence: "official-document" }); assert.equal(f.bodyMode, "full"); const detail = (await get(`/api/site/items/${f.id}`)).json(); assert.equal(detail.original, null, "全文展示时不再需要线索卡");
  assert.ok(detail.body.zh.includes(f.marker));
});
test("an article's own licence decides: quote-only holds even where the source allows full text", async () => {
  const f = await fixture({ full: true, licence: "quote-only" }); assert.equal(f.bodyMode, "summary"); const detail = (await get(`/api/site/items/${f.id}`)).json(); assert.equal(detail.body, null);
  assert.ok(detail.original.excerpt.includes(f.marker)); const response = await get(`/items/${f.id}/markdown`); assert.ok(!response.body.includes(f.marker), "导出仍不含节选");
});
test("the page says what it gives the reader, and how long the original is", async () => {
  const f = await fixture(); const detail = (await get(`/api/site/items/${f.id}`)).json(); assert.equal(detail.reading.mode, "excerpt", "可引用开头节选"); assert.equal(detail.reading.chars, [...f.bodyText].length);
  assert.equal(detail.reading.minutes, Math.max(1, Math.round([...f.bodyText].length / 400))); assert.equal(detail.reading.docNumber, null); assert.equal(detail.insight, null, "没有解读就没有要点速览");
});
test("a page that shows the whole original says so", async () => {
  const f = await fixture({ licence: "official-document" }); const detail = (await get(`/api/site/items/${f.id}`)).json(); assert.equal(detail.reading.mode, "full-text"); assert.ok(detail.reading.chars > 0);
  assert.equal(detail.insight, null, "全文在站内时不再给要点速览");
});
test("an article with a reading gets its key points and its quoted line", async () => {
  const f = await fixture();
  await sql`INSERT INTO insights (article_id, score, title, source_name, background, key_points, implications, tldr, significance, quote, questions, tags)
    VALUES (${f.id}, 90, ${`解读-${f.key}`}, '解读测试来源', '背景', ${sql.json(["要点一", "要点二"])}, '意义', '一句话速览', '影响', '原文里的一句关键表述', ${sql.json(["问题一"])}, ${sql.json(["教育部"])})`;
  const detail = (await get(`/api/site/items/${f.id}`)).json(); assert.ok(detail.insight, "有解读就有要点速览"); assert.deepEqual(detail.insight.keyPoints, ["要点一", "要点二"]); assert.equal(detail.insight.quote, "原文里的一句关键表述");
  assert.deepEqual(detail.insight.questions, ["问题一"]); assert.equal(detail.reading.mode, "excerpt", "解读不改变页面能给出什么");
});
test("a manual override decides over the stored mark", async () => {
  const f = await fixture({ licence: "official-document" }); await sql`UPDATE articles SET body_licence_override = 'quote-only' WHERE id = ${f.id}`; await publishArticle(f.id);
  const [publication] = await sql<{ body_mode: string }[]>`SELECT body_mode FROM publications WHERE article_id = ${f.id}`; assert.equal(publication!.body_mode, "summary", "人工覆盖把全文收回");
  const detail = (await get(`/api/site/items/${f.id}`)).json(); assert.equal(detail.reading.mode, "excerpt");
});
test("a document that repeats its own title at the top shows the title once", async () => {
  n += 1; const key = `${T}-${n}`; const source = key; const url = `https://example.org/${key}`; const title = "教育部办公厅关于开展职业教育教师队伍能力提升行动的通知";
  const bodyHtml = `<h3>${title}</h3><p>教师厅函〔2022〕8号</p><p>各省、自治区、直辖市教育厅：</p><p>为深入学习贯彻全国职业教育工作会议精神，现就相关工作通知如下。</p>`; const bodyText = "为深入学习贯彻全国职业教育工作会议精神，现就相关工作通知如下。";
  await sql`INSERT INTO sources (id, name, kind, tier, participation_mode, site_fulltext, syndicate_fulltext, next_fetch_at)
    VALUES (${source}, '版头测试来源', 'web_list', 'T1', 'editorial', true, false, '2100-01-01')`;
  const { articleId: id } = await upsertMaterial({ sourceId: source, url, title, language: "zh", bodyText, bodyHtml, bodyStatus: "ok", via: "fetch", publishedAt: new Date() });
  await sql`UPDATE articles SET body_licence = 'official-document' WHERE id = ${id}`;
  await sql`INSERT INTO analyses (article_id, input_revision, origin, relevance, category, title_zh, summary_zh, reason_zh, tags, score, selected)
    VALUES (${id}, 1, 'rule', 'pass', 'policy', ${title}, '摘要', '推荐理由', ${[T, key]}, 90, true)`;
  await publishArticle(id, { releasedAt: new Date(Date.now() - 60_000) }); const detail = (await get(`/api/site/items/${id}`)).json(); assert.equal(detail.reading.mode, "full-text");
  assert.ok(!detail.body.zh.includes("教育部办公厅关于开展职业教育教师队伍能力提升行动的通知"), "正文开头不再重复标题"); assert.ok(detail.body.zh.includes("教师厅函〔2022〕8号"), "发文字号保留"); assert.ok(detail.body.zh.includes("各省、自治区、直辖市教育厅"), "正文保留");
  const exported = await get(`/items/${id}/markdown`); const bodyPart = exported.body.slice(exported.body.lastIndexOf("## 正文")); assert.ok(!bodyPart.includes(title), "导出的正文段里不再重复标题");
  assert.ok(bodyPart.includes("教师厅函〔2022〕8号"), "导出保留发文字号"); assert.ok(bodyPart.includes("各省、自治区、直辖市教育厅"), "导出保留正文");
});
});
after(async () => { const queue = await import("@aihot/backend/jobs/queue"); const db = await import("@aihot/backend/db"); await queue.stopBoss(); await db.closeDb(); });
