// AI生成
// Extraction consistency and invalid date handling.
import { gate, Reply, stub, tag } from "./setup.ts";
import assert from "node:assert/strict";
import http from "node:http";
import { after, before, describe, test } from "node:test";
import { config } from "@aihot/backend/config";
import { closeDb as closeDbReal, sql } from "@aihot/backend/db";
import { extractArticleBody } from "@aihot/backend/content/extract";
import { upsertMaterial, FUTURE_TOLERANCE_MS, STALE_ON_DISCOVERY_MS } from "@aihot/backend/content/materials";
import { QUEUES } from "@aihot/backend/jobs/queue";
import { collectSource } from "@aihot/backend/sources/collect";
import { type SourceRow } from "@aihot/backend/sources/types";
const closeDb = async (): Promise<void> => {}; // the shared pool closes once at the end of this file
const __noopAsync = async (): Promise<void> => {};
// Failure cases: two workers finish the same extraction; a report revises the article while a page
// is in flight; an obsolete empty response marks new input unconfirmed.
describe("extraction-consistency", async () => {
const sourceId = `extract-consistency-${tag()}`; const body = "This is the original article, with enough substantive text to extract its paragraphs. ".repeat(12);
let hold: { entered: ReturnType<typeof gate<void>>; release: ReturnType<typeof gate<void>>; count: number; empty: boolean; failed?: boolean };
const page = http.createServer(async (_req, res) => {
  if (--hold.count === 0) hold.entered.open(); await hold.release.promise; res.writeHead(200, { "content-type": "text/html" });
  res.end(hold.empty ? "<html><body>Empty</body></html>" : `<html><head><title>Original</title></head><body><article><h1>Original</h1><p>${body}</p></article></body></html>`);
});
await new Promise<void>(resolve => page.listen(0, "127.0.0.1", resolve)); const base = `http://127.0.0.1:${(page.address() as { port: number }).port}`;
process.env.JINA_API_KEY = "test-key"; config.allowPrivateNetworkFetch = true;
before(async () => {
  await sql`INSERT INTO sources(id,name,kind) VALUES (${sourceId},'Extraction consistency','rss')`;
  await sql`UPDATE budgets SET per_minute=0,per_hour=0,per_day=0 WHERE service='jina'`;
});
after(async () => { page.close(); await __noopAsync(); await __noopAsync(); }); const reset = (count = 1, empty = false) => { hold = { entered: gate(), release: gate(), count, empty }; };
const state = async (id: string) => ({ ...(await sql`SELECT title,body_text,body_status,revision,content_hash FROM articles WHERE id=${id}`)[0] });
for (const empty of [false, true]) {
  test(`a stale page ${empty ? "empty" : "successful"} response cannot change newer material`, async () => {
    reset(1, empty);
    const material = { sourceId, url: `${base}/${tag()}`, title: "Original", via: "fetch" as const };
    const { articleId } = await upsertMaterial(material); const pending = extractArticleBody(articleId); await hold.entered.promise; let expected;
    try {
      await upsertMaterial({ ...material, title: "Corrected report", ...(empty ? {} : { bodyText: "The corrected body supplied by the publisher." }) }); expected = await state(articleId);
    } finally { hold.release.open(); }
    const result = await pending; assert.deepEqual(await state(articleId), expected, "old network results must not touch the new revision or its pending status"); assert.equal(result, "skipped");
  });
}
test("overlapping page extractions and an unchanged admin retry create only one body revision", async () => {
  reset(2); const { articleId } = await upsertMaterial({ sourceId, url: `${base}/${tag()}`, title: "Original", via: "fetch" }); const pending = [extractArticleBody(articleId), extractArticleBody(articleId)]; await hold.entered.promise;
  hold.release.open(); await Promise.all(pending); const saved = await state(articleId); assert.equal(saved.revision, 2, "concurrent workers must not revise identical content twice"); reset(); hold.release.open();
  await sql`UPDATE articles SET body_status='pending' WHERE id=${articleId}`; assert.equal(await extractArticleBody(articleId), "ok"); assert.deepEqual(await state(articleId), saved);
  assert.equal((await sql`SELECT 1 FROM article_revisions WHERE article_id=${articleId}`).length, 2);
});
});
describe("invalid-dates", async () => {
const T = tag(); const listings = new Map<string, unknown[]>(); const provider = await stub((_hit, req) => listings.get(req.url) ?? []); config.allowPrivateNetworkFetch = true;
after(async () => { await provider.close(); await __noopAsync(); await __noopAsync(); }); type DateUnit = "epoch_s" | "epoch_ms" | undefined;
function source(id: string, unit: DateUnit, values: unknown[], initialized = true): SourceRow {
  const path = `/${id}`; listings.set(path, values.map((published, i) => ({ title: `Article ${i}`, url: `https://example.org/${id}/${i}`, published, body: `Article body ${i}` })));
  return {
    id, name: id, kind: "json_list", tier: "T1", participation_mode: "editorial", first_party: false, interval_minutes: 60, enabled: true, cursor: initialized ? { initializedAt: new Date().toISOString() } : null, fail_count: 0, config: { url: provider.url + path, titlePaths: ["title"], urlTemplate: "{raw:url}", publishedAtPath: "published", publishedAtUnit: unit, summaryPaths: ["body"], summaryIsBody: true }, };
}
async function saveSource(s: SourceRow) {
  await sql`INSERT INTO sources (id,name,kind,config,tier,participation_mode,cursor,next_fetch_at)
    VALUES (${s.id},${s.name},${s.kind},${sql.json(s.config)},${s.tier},${s.participation_mode},${s.cursor ? sql.json(s.cursor) : null},'2100-01-01')`;
}
const timeline = async (id: string) => (await sql<{
  published_at: Date | null; published_at_claim: Date | null; discovered_at: Date; timeline_at: Date; backfill: boolean; backfill_reason: string | null; revision: number;
}[]>`SELECT published_at,published_at_claim,discovered_at,timeline_at,backfill,backfill_reason,revision FROM articles WHERE id=${id}`)[0]!;
const written = { epoch_s: (ms: number) => ms / 1000, epoch_ms: (ms: number) => ms, text: (ms: number) => new Date(ms).toISOString() };
for (const unit of ["epoch_s", "epoch_ms", "text"] as const) {
  test(`${unit} collection keeps invalid middle claims and later articles, then repeats cleanly`, async () => {
    const now = Math.floor(Date.now() / 1000) * 1000; const write = written[unit];
    const s = source(`date-collect-${unit}-${T}`, unit === "text" ? undefined : unit, [write(now), "unknown", { toString: null }, [{ toString: null }], write(now - 1000)]); await saveSource(s); const first = await collectSource(s.id);
    assert.deepEqual([first.status, first.found, first.created, first.revised], ["ok", 5, 5, 0]);
    const articles = await sql<{ id: string; url: string; processing_queued_at: Date | null }[]>`
      SELECT id,url,processing_queued_at FROM articles WHERE source_id=${s.id} ORDER BY url`;
    assert.equal(articles.length, 5);
    for (const article of articles.slice(1, 4)) {
      const middle = await timeline(article.id); assert.deepEqual([middle.published_at, middle.published_at_claim, middle.backfill, middle.backfill_reason], [null, null, true, 'unknown-publication-time']);
      assert.equal(middle.timeline_at.getTime(), middle.discovered_at.getTime());
    }
    assert.equal((await timeline(articles[4]!.id)).published_at?.getTime(), now - 1000); assert.ok(articles.every((article) => article.processing_queued_at !== null));
    const queued = await sql`SELECT id FROM pgboss.job WHERE name=${QUEUES.analyze} AND data->>'articleId'=${articles[4]!.id}`; assert.equal(queued.length, 1, "最后一条资料仍进入分析队列"); const second = await collectSource(s.id);
    assert.deepEqual([second.status, second.found, second.created, second.revised], ["ok", 5, 0, 0]);
  });
}
test("first-import sorting keeps unknown epoch dates and the normal backfill fallback", async () => {
  const now = Math.floor(Date.now() / 1000); const s = source(`epoch-backfill-${T}`, "epoch_s", [now, "unknown", now - 1], false); s.config.sortByPublishedAt = true; await saveSource(s); const result = await collectSource(s.id);
  assert.deepEqual([result.status, result.created], ["ok", 3]); const [article] = await sql`SELECT id FROM articles WHERE source_id=${s.id} AND url=${`https://example.org/${s.id}/1`}`; const row = await timeline(article!.id);
  assert.deepEqual([row.published_at_claim, row.published_at, row.backfill, row.backfill_reason], [null, null, true, "first-import"]); assert.equal(row.timeline_at.getTime(), row.discovered_at.getTime());
});
for (const revised of [false, true]) {
  test(`invalid claim does not break an existing identity's ${revised ? "revised" : "unchanged"} write`, async () => {
    const s = source(`epoch-existing-${revised}-${T}`, "epoch_ms", []); await saveSource(s); const publishedAt = new Date("2026-09-30T11:00:00Z");
    const input = { sourceId: s.id, url: `https://example.org/${s.id}/item`, title: "Original title", publishedAt, discoveredAt: new Date("2026-09-30T12:00:00Z"), via: "fetch" as const }; const first = await upsertMaterial(input);
    const again = await upsertMaterial({ ...input, title: revised ? "Updated title" : input.title, publishedAt: new Date(NaN) }); assert.deepEqual([again.articleId, again.created, again.revised], [first.articleId, false, revised]);
    const row = await timeline(first.articleId); assert.equal(row.revision, revised ? 2 : 1); assert.equal(row.published_at_claim?.getTime(), publishedAt.getTime()); assert.equal(row.published_at?.getTime(), publishedAt.getTime());
    const revisions = await sql`SELECT revision FROM article_revisions WHERE article_id=${first.articleId} ORDER BY revision`; assert.deepEqual(revisions.map((item) => item.revision), revised ? [1, 2] : [1]);
  });
}
test("storage preserves finite future claims and existing timeline boundaries", async () => {
  const s = source(`epoch-timeline-${T}`, "epoch_ms", []); await saveSource(s); const discoveredAt = new Date("2026-09-30T12:00:00Z");
  const cases = [ { name: "future", claim: new Date(discoveredAt.getTime() + FUTURE_TOLERANCE_MS + 1), trusted: false, backfill: 'unknown-publication-time' }, { name: "old", claim: new Date(discoveredAt.getTime() - STALE_ON_DISCOVERY_MS - 1), trusted: true, backfill: "stale-on-discovery" }, { name: "explicit", claim: new Date(NaN), trusted: false, backfill: "manual-backfill" }, ];
  for (const c of cases) {
    const result = await upsertMaterial({ sourceId: s.id, url: `https://example.org/${s.id}/${c.name}`, title: c.name, publishedAt: c.claim, discoveredAt, via: "import", backfill: c.name === "explicit" ? c.backfill : null });
    const row = await timeline(result.articleId); assert.equal(row.published_at_claim?.getTime() ?? null, Number.isFinite(c.claim.getTime()) ? c.claim.getTime() : null, c.name);
    assert.equal(row.published_at?.getTime() ?? null, c.trusted ? c.claim.getTime() : null, c.name); assert.equal(row.backfill, c.backfill !== null, c.name); assert.equal(row.backfill_reason, c.backfill, c.name);
    assert.equal(row.timeline_at.getTime(), c.backfill && c.trusted ? c.claim.getTime() : discoveredAt.getTime(), c.name);
  }
});
test("a dated story in the fresh window sits at its publication time, not its discovery time", async () => {
  const s = source(`epoch-anchor-${T}`, "epoch_ms", []); await saveSource(s); const discoveredAt = new Date("2026-10-17T00:30:00.000Z"); const publishedAt = new Date("2026-10-16T15:30:00.000Z");
  const result = await upsertMaterial({ sourceId: s.id, url: `https://example.org/${s.id}/dated`, title: "Dated story", publishedAt, discoveredAt, via: "fetch" }); const row = await timeline(result.articleId);
  assert.equal(row.backfill, false); assert.equal(row.published_at?.getTime(), publishedAt.getTime()); assert.equal(row.timeline_at.getTime(), publishedAt.getTime());
});
test("unrelated storage failures still fail collection visibly", async () => {
  const s = source(`epoch-db-error-${T}`, "epoch_s", [Math.floor(Date.now() / 1000)]); await saveSource(s); const constraint = `epoch_test_reject_${T}`;
  await sql.unsafe(`ALTER TABLE articles ADD CONSTRAINT "${constraint}" CHECK (source_id <> '${s.id}') NOT VALID`);
  try {
    const result = await collectSource(s.id); assert.equal(result.status, "failed"); assert.ok(result.error?.includes(constraint)); const [health] = await sql`SELECT health,fail_count,last_error,cursor FROM sources WHERE id=${s.id}`;
    assert.equal(health!.health, "degraded"); assert.equal(health!.fail_count, 1); assert.ok(health!.last_error.includes(constraint)); assert.deepEqual(health!.cursor, s.cursor);
    const [run] = await sql`SELECT status,error FROM fetch_runs WHERE source_id=${s.id}`; assert.equal(run!.status, "failed"); assert.ok(run!.error.includes(constraint)); } finally {
    await sql`ALTER TABLE articles DROP CONSTRAINT ${sql(constraint)}`;
  }
});
});
after(async () => { const queue = await import("@aihot/backend/jobs/queue"); const db = await import("@aihot/backend/db"); await queue.stopBoss(); await db.closeDb(); });
