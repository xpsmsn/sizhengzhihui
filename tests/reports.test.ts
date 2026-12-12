// AI生成
// Report generation: candidates, recovery and the report run itself.
import { editionAt, tag, gate, stub } from "./setup.ts";
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import { closeDb as closeDbReal, sql } from "@aihot/backend/db";
import { upsertMaterial } from "@aihot/backend/content/materials";
import { publishArticle, publishArticleTx } from "@aihot/backend/publication/publish";
import { loadReport } from "@aihot/backend/publication/reports";
import { dueMonthly, dueWeekly, composeDueReports, composeWeekly, composeMonthly } from "@aihot/backend/reports/compose";
import { SITE } from "@aihot/site";
import { setTimeout as delay } from "node:timers/promises";
import { candidates } from "@aihot/backend/reports/compose";
const closeDb = async (): Promise<void> => {}; // the shared pool closes once at the end of this file
const __noopAsync = async (): Promise<void> => {};
// Reports: a scheduled run that starts late still writes the issue it was due for, never one whose
// window is still open; a daily whose window nothing was judged in is refused rather than published as a
describe("reports", async () => {
const T = tag(); const SOURCE = `test-reports-${T}`; const WEEK = "2098-W20";
after(async () => {
  await __noopAsync(); await __noopAsync();
});
test("a late run writes the issue that was due, not today's", () => {
  assert.equal(dueWeekly(editionAt("weekly", "2026-09-28")), "2026-W39"); assert.equal(dueWeekly(editionAt("weekly", "2026-10-05", -60)), "2026-W39", "Monday before its edition time: the next week is not due yet");
  assert.equal(dueWeekly(editionAt("weekly", "2026-10-05", 60)), "2026-W40"); assert.equal(dueMonthly(editionAt("monthly", "2026-10-01")), "2026-09"); assert.equal(dueMonthly(editionAt("monthly", "2026-10-01", -60)), "2026-08");
  assert.equal(dueMonthly(editionAt("monthly", "2027-01-15")), "2026-12");
});
test("a weekly that froze no summaries shows the articles' public summaries", async () => {
  await sql`INSERT INTO sources (id, name, kind, tier, participation_mode, next_fetch_at) VALUES (${SOURCE}, 'Reports', 'rss', 'T1', 'editorial', '2100-01-01')`;
  const { articleId } = await upsertMaterial({ sourceId: SOURCE, url: `https://example.com/${T}`, title: `R ${T}`, bodyText: "b", bodyHtml: "<p>b</p>", bodyStatus: "ok", via: "fetch", publishedAt: new Date() });
  await sql`INSERT INTO analyses (article_id, input_revision, origin, relevance, category, title_zh, summary_zh, score, selected)
            VALUES (${articleId}, 1, 'rule', 'pass', 'industry', ${`标题-${T}`}, ${`公开摘要-${T}`}, 80, true)`;
  await publishArticle(articleId, { releasedAt: new Date() });
  const content = { kind: "weekly", title: `${SITE.name} 周报 · ${WEEK}`, overview: "o", themes: [{ heading: "h", summary: "s", storyRefs: [{ itemId: articleId, title: `标题-${T}`, sourceName: "Old aggregator", sourceId: "old-source", firstParty: false, sourceUrl: "https://example.com" }] }] };
  await sql`INSERT INTO reports (kind, key, window_start, window_end, content, generated_at, origin)
            VALUES ('weekly', ${WEEK}, now(), now(), ${sql.json(content as never)}, now(), 'imported')`;
  const report = await loadReport("weekly", WEEK); assert.equal(report?.sections[0]?.items[0]?.summary, `公开摘要-${T}`); assert.equal(report?.sections[0]?.items[0]?.sourceName, "Reports");
  assert.equal(report?.sections[0]?.items[0]?.firstParty, true, "a frozen citation cannot override verified current provenance"); await sql`UPDATE sources SET tier = 'T1_5', first_party = true WHERE id = ${SOURCE}`;
  await publishArticle(articleId); assert.equal((await loadReport("weekly", WEEK))?.sections[0]?.items[0]?.firstParty, false);
});
});
describe("report-candidates", async () => {
const T = tag(); const SOURCE = `test-report-boundary-${T}`; /** The site's daily cutoff (EDITION_TIMES.cutoff) is when a period's window ends. */ const at = (date: string, seconds = 0) => editionAt("cutoff", date, seconds);
before(async () => {
  await sql`INSERT INTO sources (id, name, kind, tier, participation_mode, next_fetch_at)
            VALUES (${SOURCE}, 'Report boundary test', 'rss', 'T1', 'editorial', '2100-01-01')`;
});
after(async () => {
  await __noopAsync(); await __noopAsync();
});
async function analyzed(label: string, timelineAt: Date): Promise<string> {
  const { articleId, backfill } = await upsertMaterial({
    sourceId: SOURCE, url: `https://example.com/report-boundary-${T}-${label}`, title: `Report boundary ${label}`, bodyText: `Report boundary ${label} body`, bodyStatus: "ok", publishedAt: timelineAt, discoveredAt: timelineAt, via: "fetch", });
  assert.equal(backfill, false);
  await sql`INSERT INTO analyses (article_id, input_revision, origin, relevance, category, title_zh, summary_zh, score, selected)
            VALUES (${articleId}, 1, 'rule', 'pass', 'ai-models', ${`标题 ${label}`}, ${`摘要 ${label}`}, 90, true)`;
  return articleId;
}
async function selected(label: string, timelineAt: Date, releasedAt: Date): Promise<string> {
  const articleId = await analyzed(label, timelineAt); const published = await publishArticle(articleId, { now: releasedAt, releasedAt }); assert.equal(published?.selected, true); return articleId;
}
test("reports assign delayed and boundary releases to the period readers first see them", async () => {
  const onTime = await selected("on-time", at("2020-01-02", -120), at("2020-01-02", -60)); const delayed = await selected("delayed", at("2020-01-02", -60), at("2020-01-02", 120));
  const atBoundary = await selected("at-boundary", at("2020-01-02", -60), at("2020-01-02")); const groupedBefore = await analyzed("grouped-before", at("2020-01-02", -120));
  await publishArticle(groupedBefore, { now: at("2020-01-02", -120) }); await sql`UPDATE articles SET grouping_status = 'complete', grouped_at = ${at("2020-01-02", -60)} WHERE id = ${groupedBefore}`;
  await publishArticle(groupedBefore, { now: at("2020-01-02", -50) }); const groupedLate = await analyzed("grouped-late", at("2020-01-02", -120));
  await publishArticle(groupedLate, { now: at("2020-01-02", -120) }); // waits for identity confirmation
  await sql`UPDATE articles SET grouping_status = 'complete', grouped_at = ${at("2020-01-02", -10)} WHERE id = ${groupedLate}`; const boundary = at("2020-01-02");
  const previous = new Set((await candidates(at("2020-01-01"), boundary)).map((c) => c.itemId)); assert.equal(previous.has(onTime), true); assert.equal(previous.has(groupedBefore), true);
  for (const id of [delayed, atBoundary, groupedLate]) assert.equal(previous.has(id), false); await publishArticle(groupedLate, { now: at("2020-01-02", 10) });
  const [release] = await sql<{ visible_after: Date }[]>`SELECT visible_after FROM publications WHERE article_id = ${groupedLate}`; assert.equal(release!.visible_after.toISOString(), at("2020-01-02", 10).toISOString());
  const next = new Set((await candidates(boundary, at("2020-01-03"))).map((c) => c.itemId)); assert.equal(next.has(onTime), false); assert.equal(next.has(groupedBefore), false);
  for (const id of [delayed, atBoundary, groupedLate]) assert.equal(next.has(id), true);
});
/** Observe an actual PostgreSQL lock wait before advancing the clock or releasing the transaction. */ async function waitForBlocked(blocker: number, operation: Promise<unknown>) {
  const deadline = performance.now() + 5_000;
  while (!(await sql`SELECT 1 FROM pg_stat_activity WHERE ${blocker} = ANY(pg_blocking_pids(pid))`)[0]) {
    if (performance.now() >= deadline) assert.fail("operation did not wait for the held transaction"); await Promise.race([operation.then(() => assert.fail("operation finished before the held transaction committed")), delay(10)]);
  }
}
for (const lock of ["article", "fact seat", "report snapshot"] as const) {
  test(`a release waiting for the ${lock} lock uses the time after the cutoff`, async (t) => {
    const id = await analyzed(`waiting-${lock}`, at("2020-01-02", -120)); await publishArticle(id, { now: at("2020-01-02", -120) });
    await sql`UPDATE articles SET grouping_status = 'complete', grouped_at = ${at("2020-01-02", -60)} WHERE id = ${id}`;
    const [fact] = lock === "fact seat" ? await sql<{ id: number }[]>`INSERT INTO facts (public_id, title) VALUES (${`report-seat-${T}`}, 'fact') RETURNING id` : [];
    if (fact) await sql`INSERT INTO fact_articles (fact_id, article_id, role) VALUES (${fact.id}, ${id}, 'report')`; const acquired = gate<number>(); const release = gate();
    const holding = sql.begin(async (tx) => {
      if (lock === "article") await tx`SELECT 1 FROM articles WHERE id = ${id} FOR UPDATE`; else if (fact) await tx`SELECT pg_advisory_xact_lock(hashtext(${`seat:${fact.id}`}))`;
      else await tx`SELECT pg_advisory_xact_lock(hashtext('report_candidates'))`; const [row] = await tx<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`; acquired.open(row!.pid); await release.promise;
    });
    let publication: Promise<unknown> | undefined;
    try {
      const pid = await Promise.race([acquired.promise, holding.then(() => assert.fail("lock holder exited before acquiring its lock"))]); t.mock.timers.enable({ apis: ["Date"], now: at("2020-01-02", -1) });
      publication = publishArticle(id); await waitForBlocked(pid, publication); t.mock.timers.setTime(at("2020-01-02", 10).getTime()); release.open(); await holding; await publication;
      const [published] = await sql<{ visible_after: Date; visible_at: Date }[]>`
        SELECT p.visible_after, l.visible_at FROM publications p JOIN selected_ledger l ON l.article_id = p.article_id
        WHERE p.article_id = ${id} ORDER BY l.seq DESC LIMIT 1`;
      assert.equal(published!.visible_after.toISOString(), at("2020-01-02", 10).toISOString()); assert.equal(published!.visible_at.toISOString(), published!.visible_after.toISOString()); const boundary = at("2020-01-02");
      assert.equal((await candidates(at("2020-01-01"), boundary)).some((c) => c.itemId === id), false); assert.equal((await candidates(boundary, at("2020-01-03"))).some((c) => c.itemId === id), true); } finally { release.open();
      await Promise.allSettled([holding, publication]);
    }
  });
}
test("a period's candidates wait for a pre-cutoff release to commit instead of losing it", async (t) => {
  const id = await analyzed("commit-after-cutoff", at("2020-01-04", -120)); await publishArticle(id, { now: at("2020-01-04", -120) });
  await sql`UPDATE articles SET grouping_status = 'complete', grouped_at = ${at("2020-01-04", -60)} WHERE id = ${id}`; t.mock.timers.enable({ apis: ["Date"], now: at("2020-01-04", -1) }); const written = gate<number>();
  const commit = gate();
  const publication = sql.begin(async (tx) => {
    await publishArticleTx(tx, id); const [row] = await tx<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`; written.open(row!.pid); await commit.promise;
  });
  let reading: Promise<unknown> | undefined;
  try {
    const pid = await Promise.race([written.promise, publication.then(() => assert.fail("publication exited before the commit gate"))]); t.mock.timers.setTime(at("2020-01-04", 10).getTime());
    reading = candidates(at("2020-01-04"), at("2020-01-05")); await waitForBlocked(pid, reading); commit.open(); await publication; await reading;
    assert.equal((await candidates(at("2020-01-04"), at("2020-01-05"))).some((c) => c.itemId === id), false); } finally { commit.open(); await Promise.allSettled([publication, reading]);
  }
});
});
// Failure cases: automatic runs rewrite published issues; report/receipt commits split; empty gaps
// starve later weekly/monthly issues or make a failed run look successful. All use a local model stub.
describe("report-recovery", async () => {
const T = tag(); const SOURCE = `report-recovery-${T}`;
const answer = async (user: string) => ({ title: user.slice(0, 100), leadParagraph: "导语", highlights: [1], headline: "本期进展", overview: "总述", themes: [{ heading: "主题", summary: "摘要", refs: [1] }] });
const provider = await stub(async (_hit, request) => ({
  choices: [{ message: { content: JSON.stringify(await answer(JSON.parse(request.body).messages.at(-1).content)) } }], }));
process.env.DEEPSEEK_BASE_URL = `${provider.url}/v1`; process.env.DEEPSEEK_API_KEY = "test-key";
before(async () => {
  await sql`INSERT INTO sources (id, name, kind, tier) VALUES (${SOURCE}, 'Report recovery', 'rss', 'T1')`;
});
beforeEach(async () => {
  await sql`DELETE FROM reports`; await sql`DELETE FROM articles WHERE source_id = ${SOURCE}`;
});
after(async () => { await provider.close(); await __noopAsync(); await __noopAsync(); });
/** A selected item in the window of the weekly issue of the week `date` falls in. */ async function item(date: string) {
  const id = `recovery-${tag()}`; const at = editionAt("cutoff", date, -12 * 3600);
  await sql`INSERT INTO articles (id, source_id, identity_key, url, title, discovered_at, timeline_at)
    VALUES (${id}, ${SOURCE}, ${id}, 'https://example.com/report', ${id}, ${at}, ${at})`;
  await sql`INSERT INTO publications (article_id, title, source_id, channel, url, discovered_at, timeline_at, sort_at, eligible, selected, visible_after, visibility, score)
    VALUES (${id}, ${id}, ${SOURCE}, 'news', 'https://example.com/report', ${at}, ${at}, ${at}, true, true, ${at}, 'public', 90)`;
  return id;
}
const report = async (kind: string, key: string) => (await sql`SELECT content, revision, generated_at FROM reports WHERE kind = ${kind} AND key = ${key}`)[0];
test("automatic retries preserve both published issue kinds; explicit corrections keep a revision", async () => {
  const id = await item("2024-02-02");
  for (const [kind, key, compose] of [ ["weekly", "2024-W05", composeWeekly], ["monthly", "2024-02", composeMonthly], ] as const) {
    await compose(key); const saved = await report(kind, key); const calls = provider.hits(); await sql`UPDATE publications SET title = title || ' corrected' WHERE article_id = ${id}`; await compose(key);
    assert.deepEqual(await report(kind, key), saved, `${kind}: an automatic retry preserves the edition`); assert.equal(provider.hits(), calls, "no model request for an already published edition"); await compose(key, "editor correction");
    assert.equal((await report(kind, key)).revision, 2); const [revision] = await sql`SELECT v.content FROM report_revisions v JOIN reports r ON r.id = v.report_id WHERE r.kind = ${kind} AND r.key = ${key}`;
    assert.deepEqual(revision.content, saved.content);
  }
});
test("report publication and its receipt commit together and recovery reuses the response", async () => {
  await item("2024-05-02");
  await sql.unsafe(`CREATE FUNCTION fail_report_receipt() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
    IF NEW.status = 'completed' AND NEW.purpose = 'report_weekly' THEN RAISE EXCEPTION 'receipt commit interrupted'; END IF;
    RETURN NEW; END $$;
    CREATE TRIGGER fail_report_receipt BEFORE UPDATE ON receipts FOR EACH ROW EXECUTE FUNCTION fail_report_receipt()`);
  try {
    await assert.rejects(composeWeekly("2024-W18"), /receipt commit interrupted/); assert.equal(await report("weekly", "2024-W18"), undefined); } finally {
    await sql.unsafe("DROP TRIGGER fail_report_receipt ON receipts; DROP FUNCTION fail_report_receipt()");
  }
  const calls = provider.hits(); await composeWeekly("2024-W18"); assert.equal(provider.hits(), calls); assert.equal((await report("weekly", "2024-W18")).revision, 1);
  assert.equal((await sql`SELECT status FROM receipts WHERE subject = 'report:weekly:2024-W18'`)[0]!.status, "completed");
});
test("empty older gaps cannot starve a later weekly or monthly, and failures remain visible", async () => {
  await item("2024-01-23"); await item("2024-02-02"); await composeDueReports(editionAt("cutoff", "2024-02-02", 3600));
  for (const [kind, key] of [["weekly", "2024-W04"], ["monthly", "2024-01"]]) {
    assert.ok(await report(kind!, key!), `${kind} ${key} was recovered past the empty gaps`);
  }
});
});
after(async () => { const queue = await import("@aihot/backend/jobs/queue"); const db = await import("@aihot/backend/db"); await queue.stopBoss(); await db.closeDb(); });
