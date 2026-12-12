// AI生成
// Report rendering: ordinals.
import { tag } from "./setup.ts";
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { type ReportKind } from "@aihot/contracts/site";
import { isoWeekLabel } from "@aihot/contracts/time";
import { closeDb as closeDbReal, sql } from "@aihot/backend/db";
import { listReports, loadReport, loadReportNavigation, reportIndexRows, v1Period } from "@aihot/backend/publication/reports";
import { buildApp } from "../apps/api/src/app.ts";
const closeDb = async (): Promise<void> => {}; // the shared pool closes once at the end of this file
const __noopAsync = async (): Promise<void> => {};
// Issue numbers ("第 N 期") count every existing issue of a kind; the navigation keeps only the newest
// 400. Failure cases: the 401st issue numbered from the truncated index (the newest shows 400, older
describe("report-ordinals", async () => {
const T = tag(); const app = await buildApp(); const baseline = { weekly: 0, monthly: 0 }; let year: number; let weekly: string[]; let monthly: string[];
const day = (offset: number) => new Date(Date.UTC(year, 0, 4 + offset)).toISOString().slice(0, 10);
async function insert(kind: ReportKind, keys: string[]) {
  const citation = { title: `测试条目 ${T}`, summary: `DETAIL_ONLY_${T}` }; const content = { fixtureTag: T, overview: `DETAIL_ONLY_${T}`, themes: [{ heading: "测试", storyRefs: [citation] }] };
  await sql`INSERT INTO reports ${sql(keys.map((key) => ({
    kind, key, window_start: new Date("2026-01-01T00:00:00Z"), window_end: new Date("2026-01-02T00:00:00Z"), generated_at: new Date("2026-01-02T00:00:00Z"), origin: "manual", content: sql.json(content), })))}`;
}
async function get(path: string) {
  const result = await app.inject({ method: "GET", url: path }); return { status: result.statusCode, body: result.json() };
}
before(async () => {
  const rows = await sql<{ kind: ReportKind; n: number; max_year: number }[]>`
    SELECT kind, count(*)::int AS n, max(left(key, 4)::int) AS max_year FROM reports GROUP BY kind`;
  year = Math.max(2030, ...rows.map((r) => r.max_year + 2)); for (const row of rows) if (row.kind in baseline) baseline[row.kind as keyof typeof baseline] = row.n; weekly = Array.from({ length: 407 }, (_, i) => isoWeekLabel(day(i * 7)));
  monthly = [`${year}-01`, `${year}-03`, `${year + 1}-01`];
});
after(async () => {
  await app.close(); await __noopAsync();
});
test("issue numbers count the whole series across the navigation's 400-issue limit", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() }); const refresh = () => t.mock.timers.tick(600_001); await insert("weekly", weekly.slice(0, 405)); refresh();
  await t.test("405 weeklies are numbered up to 405 while the navigation keeps 400", async () => {
    const index = await listReports("weekly"); assert.equal(index.length, 400); assert.equal(index[0]!.key, weekly[404]);
    assert.equal(index[0]!.issueNumber, baseline.weekly + 405, "the 405th issue must not be numbered from the 400-entry index");
    for (const n of [1, 100, 399, 405]) assert.equal((await loadReport("weekly", weekly[n - 1]!))!.issueNumber, baseline.weekly + n);
    assert.ok(!index.some((entry) => entry.key === weekly[0]), "the first issue really is outside the navigation");
    assert.doesNotMatch(JSON.stringify(await reportIndexRows("weekly", 400)), /DETAIL_ONLY_/, "the index stays without report prose");
  });
  await t.test("the index, detail, navigation and latest page give the same number", async () => {
    const key = weekly[404]!; const expected = baseline.weekly + 405; const index = await get("/api/site/reports/weekly"); const detail = await get(`/api/site/reports/weekly/${key}`);
    const navigation = await get(`/api/site/reports/weekly/navigation/${key}`); const latest = await get("/api/site/reports/weekly/latest-page"); for (const result of [index, detail, navigation, latest]) assert.equal(result.status, 200);
    for (const entry of [index.body.items[0], detail.body, navigation.body.items[0], latest.body.report, latest.body.index[0]]) {
      assert.equal(entry.key, key); assert.equal(entry.issueNumber, expected);
    }
    assert.equal(navigation.body.items.length, 400); assert.equal((await loadReportNavigation("weekly", key))[0]!.issueNumber, expected);
    assert.ok(!("issueNumber" in (await v1Period("weekly", key))!.report), "the v1 report keeps its fields");
  });
  await t.test("new issues and revisions leave older numbers alone", async () => {
    const older = async () => Promise.all([1, 100, 399].map(async (n) => (await loadReport("weekly", weekly[n - 1]!))!.issueNumber)); const numbers = await older(); const warm = await listReports("weekly");
    await insert("weekly", weekly.slice(405)); assert.deepEqual(await listReports("weekly"), warm, "the kept index is served until it is reloaded");
    assert.equal((await loadReport("weekly", weekly[406]!))!.issueNumber, baseline.weekly + 407); refresh(); const updated = await listReports("weekly"); assert.equal(updated.length, 400);
    assert.equal(updated[0]!.issueNumber, baseline.weekly + 407); assert.deepEqual(await older(), numbers); const key = weekly[99]!; await sql`UPDATE reports SET revision = revision + 1 WHERE kind = 'weekly' AND key = ${key}`;
    assert.equal((await loadReport("weekly", key))!.issueNumber, baseline.weekly + 100, "a revision is the same issue");
  });
  await t.test("monthlies are numbered on their own", async () => {
    await insert("monthly", monthly.slice(0, 1)); refresh(); assert.equal((await loadReport("monthly", monthly[0]!))!.issueNumber, baseline.monthly + 1); await insert("monthly", monthly.slice(1)); refresh();
    for (let i = 0; i < monthly.length; i += 1) assert.equal((await loadReport("monthly", monthly[i]!))!.issueNumber, baseline.monthly + i + 1);
    const crossing = weekly.findIndex((key, i) => i > 0 && key.slice(0, 4) !== weekly[i - 1]!.slice(0, 4)); assert.ok(crossing > 0);
    assert.equal((await loadReport("weekly", weekly[crossing]!))!.issueNumber, baseline.weekly + crossing + 1, "a new year goes on counting");
  });
  await t.test("an issue added or deleted before another moves its number", async () => {
    const earlier = isoWeekLabel(day(-14)); const key = weekly[99]!; const number = (await loadReport("weekly", key))!.issueNumber; await insert("weekly", [earlier]); assert.equal((await loadReport("weekly", key))!.issueNumber, number + 1);
    refresh(); assert.equal((await listReports("weekly")).find((entry) => entry.key === key)!.issueNumber, number + 1); await sql`DELETE FROM reports WHERE kind = 'weekly' AND key = ${earlier} AND content->>'fixtureTag' = ${T}`;
    assert.equal((await loadReport("weekly", key))!.issueNumber, number); refresh(); assert.equal((await listReports("weekly")).find((entry) => entry.key === key)!.issueNumber, number);
  });
});
});
after(async () => { const queue = await import("@aihot/backend/jobs/queue"); const db = await import("@aihot/backend/db"); await queue.stopBoss(); await db.closeDb(); });
