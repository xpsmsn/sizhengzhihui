// AI生成
// Report outlet attribution and written weekly headlines.
import { tag } from "./setup.ts";
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { closeDb as closeDbReal, sql } from "@aihot/backend/db";
import { upsertMaterial } from "@aihot/backend/content/materials";
import { publishArticle } from "@aihot/backend/publication/publish";
import { feedIssues, loadReport, v1Period, v1Periods } from "@aihot/backend/publication/reports";
import { llmsTxt } from "@aihot/backend/publication/feeds";
import { buildApp } from "../apps/api/src/app.ts";
import { type ReportKind } from "@aihot/contracts/site";
const closeDb = async (): Promise<void> => {}; // the shared pool closes once at the end of this file
const __noopAsync = async (): Promise<void> => {};
// The same issue through the website, JSON, Agent answer and RSS. Failure cases: withdrawal
// changes a headline but drops its paragraph in projected indexes/feeds; written historical leads
describe("report-outlets", async () => {
const T = tag(); const source = `report-outlets-${T}`; const app = await buildApp(); const generatedAt = new Date('2026-09-30T00:00:00Z'); let sequence = 0;
before(async () => {
  await sql`INSERT INTO sources (id, name, kind, tier, participation_mode, next_fetch_at)
    VALUES (${source}, 'Issue source', 'rss', 'T1', 'editorial', '2100-01-01')`;
});
after(async () => { await app.close(); await __noopAsync(); await __noopAsync(); });
async function citation(title: string) {
  const { articleId } = await upsertMaterial({ sourceId: source, url: `https://example.com/${T}/${++sequence}`, title, bodyText: 'Licensed report fixture', bodyHtml: '<p>Licensed report fixture</p>', bodyStatus: 'ok', via: 'fetch', publishedAt: generatedAt });
  await sql`UPDATE articles SET grouping_status = 'complete' WHERE id = ${articleId}`;
  await sql`INSERT INTO analyses (article_id, input_revision, origin, relevance, category, title_zh, summary_zh, score, selected)
    VALUES (${articleId}, 1, 'rule', 'pass', 'industry', ${title}, ${`${title} current summary`}, 90, true)`;
  await publishArticle(articleId, { releasedAt: generatedAt }); return { itemId: articleId, title, summary: `${title} frozen summary`, sourceUrl: `https://example.com/${T}/${sequence}`, sourceName: 'Issue source' };
}
async function issue(kind: ReportKind, key: string, content: Record<string, unknown>) {
  await sql`INSERT INTO reports (kind, key, window_start, window_end, content, generated_at, origin)
    VALUES (${kind}, ${key}, ${generatedAt}, ${generatedAt}, ${sql.json(content as never)}, ${generatedAt}, 'manual')`;
}
async function outlets(kind: ReportKind, key: string) {
  return {
    site: await loadReport(kind, key), v1: (await v1Period(kind, key))!.report, index: (await v1Periods(kind, 50)).items.find((r) => ('week' in r ? r.week : r.month) === key)!, feed: (await feedIssues(kind, 30)).find((r) => r.key === key)!, agent: (await app.inject({ method: 'GET', url: `/api/v1/agent/${kind}/${key}` })).body, };
}
test('weekly and monthly citations share the public list release boundary', async (t) => {
  for (const [kind, key] of [['weekly', '2096-W02'], ['monthly', '2096-01']] as const) {
    await t.test(kind, async () => {
      const pending = await citation(`Not released ${kind}`); const visible = await citation(`Released ${kind}`); await sql`UPDATE publications SET visible_after = '2100-01-01' WHERE article_id = ${pending.itemId}`;
      await issue(kind, key, { leadItemId: pending.itemId, highlights: [visible.itemId], themes: [{ heading: 'News', storyRefs: [pending, visible] }] }); const site = (await loadReport(kind, key))!;
      assert.equal(site.sections[0]!.items[0]!.available, false, 'website marks the unavailable citation'); const detail = (await v1Period(kind, key))!.report;
      assert.ok(!JSON.stringify(detail).includes(pending.title), 'v1 omits unreleased citations and replaces the headline'); const feed = (await feedIssues(kind, 30)).find((r) => r.key === key)!;
      assert.ok(!JSON.stringify(feed).includes(pending.title), 'RSS omits unreleased citations and replaces the headline'); const agent = await app.inject({ method: 'GET', url: `/api/v1/agent/${kind}/${key}` });
      assert.equal(agent.statusCode, 200); assert.ok(!agent.body.includes(pending.title), 'Agent follows the same scope');
    });
  }
});
test('discovery counts exactly the publicly indexed topics it lists', () => {
  const text = llmsTxt({ hasWeekly: false, hasMonthly: false, topics: [{ slug: 'sample', name: 'Example', definition: 'Example topic' }], tools: [], modules: { api: [], pace: [], pages: [], topics: [], access: [], usage: [], guideClients: [], ways: [] } });
  assert.match(text, /（1 个主题，下一节逐个列出）/);
});
for (const kind of ['weekly', 'monthly'] as const) {
  for (const reduction of kind === 'weekly' ? ['withdrawn', 'summary-only'] as const : ['withdrawn'] as const) {
    test(`${kind} prose drops unavailable evidence after ${reduction}`, async () => {
      const removed = await citation(`Removed ${kind} ${reduction}`); const visible = await citation(`Remaining ${kind} ${reduction}`); const n = ['withdrawn', 'summary-only', 'ineligible'].indexOf(reduction) + 10;
      const key = kind === 'weekly' ? `2096-W${n}` : `2095-${String(n - 8).padStart(2, '0')}`; const overview = `Overview about ${removed.title}`; const introduction = `Introduction about ${removed.title}`;
      await issue(kind, key, { leadItemId: removed.itemId, highlights: [visible.itemId], overview, themes: [{ heading: 'Changed section', summary: introduction, storyRefs: [removed, visible] }, { heading: 'Intact section', summary: 'Intact introduction', storyRefs: [visible] }] });
      assert.equal((await loadReport(kind, key))!.overview, overview, 'unchanged issues retain their own prose'); await sql`UPDATE publications SET visibility = ${reduction} WHERE article_id = ${removed.itemId}`;
      const site = (await loadReport(kind, key))!; const v1 = (await v1Period(kind, key))!.report; const rss = (await feedIssues(kind, 30)).find((r) => r.key === key)!; assert.equal(site.overview, v1.overview);
      assert.equal(rss.leadParagraph, v1.overview); assert.ok(!v1.overview?.includes(removed.title), 'withdrawn evidence no longer appears in the overview');
      assert.ok(v1.overview?.includes(visible.title), 'the existing template names the still-public evidence'); assert.equal(site.sections[0]!.summary, null); assert.equal(v1.sections[0]!.summary, null);
      assert.equal(site.sections[1]!.summary, 'Intact introduction'); assert.equal(v1.sections[1]!.summary, 'Intact introduction'); const agent = await app.inject({ method: 'GET', url: `/api/v1/agent/${kind}/${key}` });
      assert.ok(!agent.body.includes(removed.title), 'Agent never repeats unavailable evidence through its prose');
    });
  }
}
test('a re-evaluated report keeps citing what was public when it was published', async () => {
  const removed = await citation('Re-evaluated citation'); const visible = await citation('Remaining after re-evaluation'); const key = '2096-W12';
  await issue('weekly', key, { leadItemId: removed.itemId, highlights: [visible.itemId], overview: `Overview about ${removed.title}`, themes: [{ heading: 'Changed section', summary: `Introduction about ${removed.title}`, storyRefs: [removed, visible] }] });
  await sql`UPDATE publications SET eligible = false WHERE article_id = ${removed.itemId}`; const site = (await loadReport('weekly', key))!; const v1 = (await v1Period('weekly', key))!.report;
  assert.equal(site.sections[0]!.items[0]!.available, true, 'the re-evaluated item is still cited'); assert.equal(v1.overview, site.overview, 'its prose stays as it was written');
});
for (const [kind, key] of [['weekly', '2096-W30'], ['monthly', '2096-10']] as const) {
  test(`${kind} imported citations retain the same original link, source and date as the website`, async () => {
    const original = `https://example.com/historical/${kind}/${T}`;
    const old = { itemId: `absent-${kind}-${T}`, title: 'Historical citation', source: { name: 'Historical source' }, links: { original }, publishedAt: '2020-01-01T00:00:00Z' };
    await issue(kind, key, { themes: [{ heading: 'News', storyRefs: [old] }] }); const site = (await loadReport(kind, key))!.sections[0]!.items[0]!; const v1 = (await v1Period(kind, key))!.report.sections[0]!.items[0]!;
    assert.equal(site.sourceUrl, original); assert.equal(site.sourceName, 'Historical source'); assert.equal(v1.links.original, site.sourceUrl); assert.equal(v1.source.name, site.sourceName);
    if ('publishedAt' in v1) assert.equal(v1.publishedAt, site.publishedAt);
  });
}
for (const [kind, key] of [['weekly', '2096-W40'], ['monthly', '2096-11']] as const) {
  test(`a historical written ${kind} headline follows withdrawal of its matched citation`, async () => {
    const removed = await citation(`旧版${kind}模型正式发布`); const replacement = await citation(`替补${kind}安全系统更新`);
    await issue(kind, key, { ...(kind === 'monthly' ? { title: removed.title } : { headline: removed.title }), overview: `总述：${removed.title}`, highlights: [replacement.itemId], themes: [{ heading: 'News', storyRefs: [removed, replacement] }] });
    assert.equal((await v1Period(kind, key))!.report.headline, removed.title); await sql`UPDATE publications SET visibility = 'withdrawn' WHERE article_id = ${removed.itemId}`; const site = (await loadReport(kind, key))!;
    const v1 = (await v1Period(kind, key))!.report; const feed = (await feedIssues(kind, 30)).find((r) => r.key === key)!; const index = (await v1Periods(kind, 50)).items.find((r) => ('week' in r ? r.week : r.month) === key)!;
    for (const title of [site.lead?.title, v1.headline, feed.headline, index.headline]) assert.equal(title, replacement.title); assert.equal(site.lead?.leadParagraph, v1.overview);
    if (kind === 'monthly') assert.equal(site.title, replacement.title, 'the page metadata cannot retain the withdrawn headline'); assert.ok(!JSON.stringify(v1).includes(removed.title));
  });
}
for (const [kind, key] of [['weekly', '2096-W41'], ['monthly', '2096-12']] as const) {
  test(`an unmatched written ${kind} headline cannot restore an unavailable overview`, async () => {
    const removed = await citation('应当撤回的单条证据'); const title = '本期技术行业综述'; await issue(kind, key, { headline: title, overview: `不该复述：${removed.title}`, themes: [{ heading: 'News', storyRefs: [removed] }] });
    await sql`UPDATE publications SET visibility='withdrawn' WHERE article_id=${removed.itemId}`; const site = (await loadReport(kind,key))!; const v1 = (await v1Period(kind,key))!.report; assert.equal(site.overview,v1.overview);
    assert.ok(!site.overview?.includes(removed.title), 'the written overview repeating withdrawn evidence is not shown'); assert.ok(!site.lead?.leadParagraph.includes(removed.title));
  });
}
test('an expired report index waits for the current withdrawal result',async(t)=>{
  t.mock.timers.enable({apis:['Date'],now:Date.now()+86_400_000}); const removed=await citation('索引旧头条'); const replacement=await citation('索引新头条'); const key='2099-W01';
  await issue('weekly',key,{leadItemId:removed.itemId,headline:removed.title,highlights:[replacement.itemId],themes:[{heading:'News',storyRefs:[removed,replacement]}]});
  assert.equal((await v1Periods('weekly',50)).items.find(r=>'week' in r&&r.week===key)!.headline,removed.title); await sql`UPDATE publications SET visibility='withdrawn' WHERE article_id=${removed.itemId}`; t.mock.timers.tick(60_001);
  assert.equal((await v1Periods('weekly',50)).items.find(r=>'week' in r&&r.week===key)!.headline,replacement.title);
});
});
after(async () => { const queue = await import("@aihot/backend/jobs/queue"); const db = await import("@aihot/backend/db"); await queue.stopBoss(); await db.closeDb(); });
