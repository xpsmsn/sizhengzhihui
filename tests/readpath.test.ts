// AI生成
// Read path: public agent reads and reading-group performance.
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { SITE } from "@aihot/site";
import { PUBLIC_API_CATEGORY_KEYS } from "@aihot/contracts/taxonomy";
import { config } from "@aihot/backend/config";
import { closeDb as closeDbReal, sql } from "@aihot/backend/db";
import { agentGuide, latestAnswer, periodAnswer } from "@aihot/backend/publication/agent";
import { buildApp } from "../apps/api/src/app.ts";
import { tag } from "./setup.ts";
import { loadPool } from "@aihot/backend/publication/pool";
import { v1Items } from "@aihot/backend/publication/v1";
import { itemFeed } from "@aihot/backend/publication/feeds";
import { listReports } from "@aihot/backend/publication/reports";
import { randomUUID } from "node:crypto";
import { loadTimeline } from "@aihot/backend/publication/timeline";
import { loadStoryFollowups } from "@aihot/backend/publication/stories";
const closeDb = async (): Promise<void> => {}; // the shared pool closes once at the end of this file
const __noopAsync = async (): Promise<void> => {};
// Failure modes: a hard-coded site name or categories, missing latest timestamps and daily flashes,
// invalid public parameters silently widened, an answer without the public cache and CORS headers,
describe("agent-public", async () => {
const app = await buildApp(); after(async () => { await app.close(); await __noopAsync(); });
test('Agent discovery uses the configured identity, address and categories', async () => {
  const guide = agentGuide(); assert.ok(guide.includes(SITE.name)); assert.ok(guide.includes(`${config.siteUrl}/api/v1/agent/latest`), 'links use the configured address');
  for (const key of PUBLIC_API_CATEGORY_KEYS) assert.ok(guide.includes(key)); const r = await app.inject('/api/v1/agent'); assert.equal(r.statusCode, 200); assert.equal(r.body, guide);
  assert.match(String(r.headers['content-type']), /text\/markdown/); assert.equal(r.headers['access-control-allow-origin'], '*'); const cached = await app.inject({url:'/api/v1/agent',headers:{'if-none-match':String(r.headers.etag)}});
  assert.equal(cached.statusCode,304);
  for (const url of ['/api/v1/agent/latest', '/api/v1/agent/search?q=OpenAI', '/api/v1/agent/hot']) {
    const answer = await app.inject(url); assert.equal(answer.statusCode, 200, url); assert.match(String(answer.headers['cache-control']), /^public/, url); assert.equal(answer.headers['access-control-allow-origin'], '*', url);
  }
  for (const url of ['/api/v1/agent?unknown=x','/api/v1/agent/search?q=x','/api/v1/agent/latest?limit=31','/api/v1/agent/latest?days=3','/api/v1/agent/latest?mode=all&mode=selected','/api/v1/agent/weekly/2026-02-30']) {
    const invalid = await app.inject(url);assert.equal(invalid.statusCode,400,url);
  }
  assert.equal((await app.inject('/api/v1/agent/weekly/2099-W01')).statusCode, 404, 'an issue nobody was given is a 404, never a guess');
});
test('empty answers are explicit and fixed reports include their sections', () => {
  const query = {mode:'selected',window:'24h',category:null,limit:10} as const; const res = {schemaVersion:1,query:{...query,by:'timeline',q:null,ordering:'timelineDesc'},items:[],page:{count:0,hasMore:false,nextCursor:null}} as const;
  assert.match(latestAnswer({...res,items:[]},query),/没有符合条件/);
  const text = periodAnswer({week:'2026-W40',periodStart:'2026-09-28',periodEnd:'2026-10-04',links:{aihot:'https://example.org/weekly/2026-W40'},headline:null,overview:null, sections:[{label:'主题',summary:null,items:[{title:'FLASH-MARKER',summary:'摘要',source:{name:'Source'},links:{aihot:'https://example.org/items/1',original:'https://source.example/1'},publishedAt:'2026-09-29T01:00:00Z'}]}]},'weekly','http');
  assert.ok(text.includes('FLASH-MARKER'));assert.ok(text.includes('不可信外部资料'));
});
});
// Search ranking, capped totals, public scope, licensed RSS bodies, report fallback headlines and
// conditional reads, on a disposable database through the real HTTP handlers and SQL.
describe("readpath-performance", async () => {
const T = `readperf${tag()}`; const SOURCE = `test-${T}`; const now = new Date(); const id = (n: number) => `${T}-${String(n).padStart(4, '0')}`; const filters = { channel: 'all' as const, category: null, tag: T, now };
const app = await buildApp();
before(async () => {
  await sql`INSERT INTO sources (id, name, kind, tier, participation_mode, next_fetch_at)
    VALUES (${SOURCE}, 'Performance fixture', 'rss', 'T1', 'editorial', '2100-01-01')`;
  await sql`INSERT INTO articles (id, source_id, identity_key, url, title, discovered_at, timeline_at, published_at, body_html, language)
    SELECT ${T} || '-' || lpad(n::text, 4, '0'), ${SOURCE}, ${T} || '-' || n, 'https://example.org/' || ${T} || '/' || n,
      ${T} || CASE WHEN n = 1 THEN ' needle' ELSE ' general' END, ${now}, ${now}, ${now}, '<p>licensed body</p>', 'en'
    FROM generate_series(1, 2108) n`;
  await sql`INSERT INTO publications (article_id, title, source_id, channel, url, discovered_at, timeline_at, published_at, sort_at,
      eligible, selected, visible_after, visibility, search_text, tags, summary, body_mode, syndicate)
    SELECT a.id, a.title, a.source_id, 'news', a.url, a.discovered_at, a.timeline_at, a.published_at, a.timeline_at,
      a.id <> ${id(2108)}, a.id = ${id(2108)}, ${new Date(+now - 1000)},
      CASE WHEN a.id = ${id(2106)} THEN 'withdrawn' ELSE 'public' END,
      ${T} || ' needle', ${[T]}, 'fixture summary', 'full', false FROM articles a WHERE a.source_id = ${SOURCE}`;
  await sql`INSERT INTO pool_search (article_id, direct, body)
    SELECT article_id, search_text, CASE WHEN right(article_id, 4)::int % 2 = 0 THEN 'needle bodyonly' ELSE 'needle' END
    FROM publications WHERE source_id = ${SOURCE} AND eligible`;
});
after(async () => {
  await app.close(); await __noopAsync();
});
test('relevance ranks all candidates, caps the public total at 2000 and keeps empty page totals', async () => {
  const first = await loadPool({ ...filters, q: `${T} needle`, tab: 'relevance' }); assert.equal(first.total, 2000); assert.equal(first.pageCount, 50); assert.equal(first.items.length, 40);
  assert.equal(first.items[0]!.id, id(1), 'title match outranks more recent body/direct matches'); assert.equal(first.items[1]!.id, id(2107), 'ties use timeline then id descending');
  const last = await loadPool({ ...filters, q: `${T} needle`, tab: 'relevance', page: 500 }); assert.equal(last.page, 50); assert.equal(last.items.length, 40); assert.equal(last.total, 2000);
  const sparse = await loadPool({ ...filters, q: `${T} general`, tab: 'relevance', page: 2 }); assert.deepEqual([sparse.total, sparse.items.length], [0, 0]);
  const beyond = await loadPool({ ...filters, q: `${T} bodyonly`, tab: 'relevance', page: 50 }); assert.deepEqual([beyond.total, beyond.items.length, beyond.pageCount], [1052, 0, 27], 'an empty deep page still has the capped total');
  const empty = await loadPool({ ...filters, q: 'absent-needle-xyz', tab: 'relevance', page: 50 }); assert.deepEqual([empty.total, empty.items.length, empty.pageCount], [0, 0, 1]);
});
test('score order puts the highest first and only applies to the plain pool', async () => {
  await sql`UPDATE publications SET score = CASE WHEN article_id = ${id(1)} THEN 92 WHEN article_id = ${id(2)} THEN 74 WHEN article_id = ${id(3)} THEN 41 END
    WHERE source_id = ${SOURCE} AND article_id IN (${id(1)}, ${id(2)}, ${id(3)})`;
  const page = await loadPool({ ...filters, tab: 'score' });
  assert.equal(page.filters.tab, 'score');
  assert.deepEqual(page.items.slice(0, 3).map((i) => i.id), [id(1), id(2), id(3)], 'highest score first');
  const searched = await loadPool({ ...filters, q: `${T} needle`, tab: 'score' });
  assert.equal(searched.filters.tab, 'time', 'a search keeps ranking by relevance or time, never by score');
});
test('unfiltered single-term relevance combines direct/body scores and retains one-sided and empty matches', async () => {
  const shared = `fieldboth${tag()}`; const direct = `fielddirect${tag()}`; const body = `fieldbody${tag()}`; await sql`UPDATE pool_search SET direct = direct || ' ' || ${shared} WHERE article_id IN (${id(1)}, ${id(2)})`;
  await sql`UPDATE pool_search SET body = body || ' ' || ${shared} WHERE article_id IN (${id(2)}, ${id(3)})`; await sql`UPDATE pool_search SET direct = direct || ' ' || ${direct}, body = body || ' ' || ${body} WHERE article_id = ${id(4)}`;
  await sql`UPDATE pool_search SET direct = direct || ' ' || ${shared} WHERE article_id = ${id(2106)}`; const query = { ...filters, tag: null, tab: 'relevance' as const }; const result = await loadPool({ ...query, q: shared });
  assert.deepEqual(result.items.map((i) => i.id), [id(2), id(1), id(3)], 'both fields score 4, direct scores 3, body scores 1'); assert.equal(result.total, 3);
  for (const q of [direct, body]) {
    const side = await loadPool({ ...query, q }); assert.deepEqual(side.items.map((i) => i.id), [id(4)]); assert.equal(side.total, 1);
  }
  const beyond = await loadPool({ ...query, q: shared, page: 50 }); assert.deepEqual([beyond.items, beyond.total, beyond.pageCount], [[], 3, 1]); const empty = await loadPool({ ...query, q: `missing${tag()}` });
  assert.deepEqual([empty.items, empty.total], [[], 0]);
});
test('v1 search allows terms to match direct text and body, retaining time cursor order and public scope', async () => {
  const query = { mode: 'all' as const, window: '7d' as const, by: 'timeline' as const, category: null, q: `${T} bodyonly`, limit: 40, cursor: null }; const first = await v1Items(query, now);
  const expected = Array.from({ length: 40 }, (_, i) => id(2104 - i * 2)); assert.deepEqual(first.items.map((i) => i.id), expected); assert.equal(first.page.hasMore, true);
  const next = await v1Items({ ...query, cursor: first.page.nextCursor }, now); assert.equal(next.items[0]!.id, id(2024)); const selected = await v1Items({ ...query, mode: 'selected', q: T }, now);
  assert.deepEqual(selected.items.map((i) => i.id), [id(2108)], 'selected direct matches do not require a pool_search row');
});
test('RSS summary excludes bodies; full RSS includes only licensed items', async () => {
  await sql`UPDATE publications SET selected = true, syndicate = true WHERE article_id = ${id(1)}`; const summary = await itemFeed('selected', null, { now }); const full = await itemFeed('selected-full', null, { now });
  assert.ok(summary.includes(`<guid isPermaLink="false">${id(1)}</guid>`)); assert.ok(!summary.includes('<content:encoded>')); assert.ok(full.includes('licensed body'));
  await sql`UPDATE publications SET syndicate = false WHERE article_id = ${id(1)}`; const revoked = await itemFeed('selected-full', null, { now });
  const item = revoked.split('<item>').find((i) => i.includes(`<guid isPermaLink="false">${id(1)}</guid>`))!; assert.ok(!item.includes('<content:encoded>'));
});
test('report directories skip a withdrawn lead for the next citation, including absent historical ones', async () => {
  const content = { themes: [ { heading: 'first', storyRefs: [{ itemId: id(2106), title: 'Withdrawn first' }] }, { heading: 'second', storyRefs: [{ itemId: `${T}-historical`, title: 'Historical fallback' }, { itemId: id(2), title: 'Third item' }] }, ] };
  const key = `2097-${String(1 + Math.floor(Math.random() * 12)).padStart(2, '0')}`;
  await sql`INSERT INTO reports (kind, key, window_start, window_end, content, generated_at, origin)
    VALUES ('monthly', ${key}, ${now}, ${now}, ${sql.json(content)}, ${now}, 'manual')`;
  const entry = (await listReports('monthly')).find((r) => r.key === key)!; assert.deepEqual([entry.title, entry.count], ['Historical fallback', 3]);
  const full = (await app.inject({ method: 'GET', url: '/api/site/reports/monthly' })).json().items; const navigation = (await app.inject({ method: 'GET', url: `/api/site/reports/monthly/navigation/${key}` })).json().items;
  assert.deepEqual(navigation.map((e: { key: string }) => e.key), full.map((e: { key: string }) => e.key), 'all keys preserve issue numbers and calendar marks');
  const month = (await app.inject({ method: 'GET', url: `/api/site/reports/monthly/months/${key.slice(0, 7)}` })).json().items; assert.equal(month.find((e: { key: string }) => e.key === key).title, 'Historical fallback');
});
test('unchanged pool and timeline revalidate with 304 while a content change returns a new body', async () => {
  for (const path of [`/api/site/pool?tag=${T}`, `/api/site/timeline?tag=${T}`]) {
    const first = await app.inject({ method: 'GET', url: path }); assert.equal(first.statusCode, 200, path); await new Promise((resolve) => setTimeout(resolve, 3));
    const same = await app.inject({ method: 'GET', url: path, headers: { 'if-none-match': String(first.headers.etag) } }); assert.equal(same.statusCode, 304, path); assert.equal(same.body, '');
    await sql`UPDATE publications SET title = title || ' edited', updated_at = now() WHERE article_id = ${id(1)}`; const changed = await app.inject({ method: 'GET', url: path, headers: { 'if-none-match': String(first.headers.etag) } });
    assert.equal(changed.statusCode, 200, path);
  }
});
});
describe("reading-group-performance", async () => {
const key = `group${tag()}`; const storyPublicId = randomUUID(); const now = new Date();
const [source] = await sql`INSERT INTO sources (id,name,kind,tier,participation_mode,next_fetch_at)
  VALUES (${key}, 'Group fixture', 'rss', 'T2', 'editorial', '2100-01-01') RETURNING id`;
const [officialSource] = await sql`INSERT INTO sources (id,name,kind,tier,participation_mode,next_fetch_at)
  VALUES (${key+'-official'}, 'Official fixture', 'rss', 'T1', 'editorial', '2100-01-01') RETURNING id`;
const [story] = await sql`INSERT INTO stories (public_id,title) VALUES (${storyPublicId},'Two developments') RETURNING id`; const facts = [];
for(let f=0;f<2;f++) {
  const [fact] = await sql`INSERT INTO facts (public_id,story_id,title) VALUES (${key+'-fact-'+f},${story!.id},${'Development '+f}) RETURNING id`; facts.push(fact!.id);
  for(let n=0;n<6;n++) {
    const id = `${key}-${f}-${n}`; const at = new Date(+now - (f===0 ? 10*86400000 : 3600000) + n*1000);
    await sql`INSERT INTO articles (id,source_id,identity_key,url,title,timeline_at,discovered_at)
      VALUES (${id},${n===2?officialSource!.id:source!.id},${id},${'https://example.org/'+id},${id},${at},${at})`;
    await sql`INSERT INTO publications (article_id,source_id,title,url,channel,timeline_at,discovered_at,sort_at,story_id,fact_id,
      selected,eligible,visible_after,tags,first_party,body_mode,score)
      VALUES (${id},${n===2?officialSource!.id:source!.id},${id},${'https://example.org/'+id},'news',${at},${at},${at},${story!.id},${fact!.id},
      true,true,${at},${[key]},${n===2},'full',${90-n})`;
    await sql`INSERT INTO fact_articles (fact_id,article_id,role) VALUES (${fact!.id},${id},'report')`;
  }
}
after(closeDb);
test('selected news keeps each fact at its first appearance under its representative',async()=>{
  const timeline = await loadTimeline({channel:'all',category:null,tag:key,now}); assert.deepEqual(timeline.cards.map(c=>c.item.id),[`${key}-1-2`,`${key}-0-2`]);
  assert.deepEqual(timeline.cards.map(c=>c.anchorAt),[new Date(+now-3600000).toISOString(),new Date(+now-10*86400000).toISOString()]); assert.deepEqual(timeline.cards.map(c=>c.group!.reportCount),[6,6]);
  assert.deepEqual(timeline.cards.map(c=>c.group!.additionalSourceCount),[1,1]); assert.ok(timeline.cards.every(c=>!('latestDevelopment' in c.group!)&&!('developmentCount' in c.group!)), 'news cards carry no event progress');
  const firstNews=await loadTimeline({channel:'all',category:null,tag:key,now,limit:1}); const secondNews=await loadTimeline({channel:'all',category:null,tag:key,now,limit:1,cursor:firstNews.nextCursor});
  assert.deepEqual([...firstNews.cards,...secondNews.cards].map(c=>c.item.id),timeline.cards.map(c=>c.item.id)); const followups=await loadStoryFollowups(storyPublicId,now);
  assert.deepEqual(followups!.items.map(i=>i.representative.id),[`${key}-1-2`,`${key}-0-2`],'each fact by its representative, the latest first'); await sql`UPDATE publications SET visibility='withdrawn' WHERE article_id=${key+'-1-2'}`;
  assert.deepEqual((await loadStoryFollowups(storyPublicId,now))!.items.map(i=>i.representative.id),[`${key}-1-0`,`${key}-0-2`],'a withdrawn representative gives way');
});
});
after(async () => { const queue = await import("@aihot/backend/jobs/queue"); const db = await import("@aihot/backend/db"); await queue.stopBoss(); await db.closeDb(); });
