// AI生成
// Admin operations: ops journal, session migration and seats.
import { tag } from "./setup.ts";
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { closeDb as closeDbReal, sql } from "@aihot/backend/db";
import { releaseReceipt } from "@aihot/backend/operations/recover";
import { upsertMaterial } from "@aihot/backend/content/materials";
import { pushSelected } from "@aihot/backend/notify/deliver";
import { publishArticle } from "@aihot/backend/publication/publish";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { REPO_ROOT } from "@aihot/backend/config";
import { randomUUID } from "node:crypto";
import { ITEM_COPY } from "@aihot/site";
import { encodeCursor, decodeCursor, queryBinding } from "@aihot/backend/lib/text";
import { loadTimeline } from "@aihot/backend/publication/timeline";
import { buildApp } from "../apps/api/src/app.ts";
const closeDb = async (): Promise<void> => {}; // the shared pool closes once at the end of this file
const __noopAsync = async (): Promise<void> => {};
// Operations that must act on what they were meant for: releasing an unknown receipt of any analysis
// step puts its article back into processing; a selected card is not sent again to a group that
describe("admin-ops", async () => {
const T = tag(); const SOURCE = `test-ops-${T}`;
after(async () => {
  await __noopAsync(); await __noopAsync();
});
let n = 0;
async function article(selected = false) {
  n += 1; if (n === 1) await sql`INSERT INTO sources (id, name, kind, tier, participation_mode, next_fetch_at) VALUES (${SOURCE}, 'Ops', 'rss', 'T1', 'editorial', '2100-01-01')`;
  const { articleId } = await upsertMaterial({ sourceId: SOURCE, url: `https://example.com/ops-${T}-${n}`, title: `Ops ${n} ${T}`, bodyText: "b", bodyHtml: "<p>b</p>", bodyStatus: "ok", via: "fetch", publishedAt: new Date() });
  if (selected) {
    await sql`INSERT INTO analyses (article_id, input_revision, origin, relevance, category, title_zh, summary_zh, score, selected)
              VALUES (${articleId}, 1, 'rule', 'pass', 'industry', ${`标题${n}-${T}`}, ${`摘要${n}-${T}`}, 90, true)`;
  }
  return articleId;
}
test("releasing an unknown receipt of an analysis step puts the article back", async () => {
  const id = await article(); await sql`UPDATE articles SET processing_state = 'failed', processing_error = 'receipt outcome unknown' WHERE id = ${id}`;
  const [r] = await sql<{ id: number }[]>`
    INSERT INTO receipts (logical_key, service, purpose, subject, status) VALUES (${`test-${T}`}, 'glm', 'score_article', ${`article:${id}@1`}, 'unknown') RETURNING id`;
  const out = await releaseReceipt(r!.id, { billed: false, note: "checked" }, "test"); assert.equal(out?.requeued, true); const [a] = await sql<{ processing_state: string }[]>`SELECT processing_state FROM articles WHERE id = ${id}`;
  assert.notEqual(a!.processing_state, "failed");
});
test("a report grouped into a fact already sent to a group is not sent there again", async () => {
  await sql`INSERT INTO notify_targets (key, purpose, kind, enabled, enabled_at, note) VALUES (${`test-target-${T}`}, 'content', 'log', true, now() - interval '1 day', 'test')`;
  const [fact] = await sql<{ id: number }[]>`INSERT INTO facts (public_id, title) VALUES (${`ops-${T}`}, 'fact') RETURNING id`; const sent = await article(true); const later = await article(true);
  for (const id of [sent, later]) {
    await sql`INSERT INTO fact_articles (fact_id, article_id, role) VALUES (${fact!.id}, ${id}, 'report')`; await sql`UPDATE articles SET grouping_status = 'complete', grouped_at = now() WHERE id = ${id}`; await publishArticle(id);
  }
  await sql`INSERT INTO deliveries (target_key, subject_kind, subject_id, dedupe_key, status) VALUES (${`test-target-${T}`}, 'selected', ${sent}, ${`selected:fact:old-${T}`}, 'sent')`; await pushSelected(later);
  const rows = await sql`SELECT 1 FROM deliveries WHERE target_key = ${`test-target-${T}`} AND subject_id = ${later}`; assert.equal(rows.length, 0);
});
test("the content group gets first-party and near-first-party sources only", async () => {
  const media = `${SOURCE}-t2`; await sql`INSERT INTO sources (id, name, kind, tier, participation_mode, next_fetch_at) VALUES (${media}, 'Media', 'rss', 'T2', 'editorial', '2100-01-01')`;
  const { articleId } = await upsertMaterial({ sourceId: media, url: `https://example.com/ops-t2-${T}`, title: `Ops T2 ${T}`, bodyText: "b", bodyHtml: "<p>b</p>", bodyStatus: "ok", via: "fetch", publishedAt: new Date() });
  await sql`INSERT INTO analyses (article_id, input_revision, origin, relevance, category, title_zh, summary_zh, score, selected)
            VALUES (${articleId}, 1, 'rule', 'pass', 'industry', ${`标题T2-${T}`}, ${`摘要T2-${T}`}, 90, true)`;
  await sql`UPDATE articles SET grouping_status = 'complete', grouped_at = now() WHERE id = ${articleId}`; await publishArticle(articleId);
  assert.deepEqual(await pushSelected(articleId), { status: "skipped", reason: "not a first-party source" });
});
});
// Session binding keeps its established migration filename and can run again over an install that
// already has its columns without touching their data. Shared migrations use full filenames as ids.
describe("admin-session-migration", async () => {
const dir = path.join(REPO_ROOT, "database/migrations"); const files = readdirSync(dir).filter((file) => file.endsWith(".sql")).sort(); const binding = files.find((file) => file.endsWith("_admin_session_binding.sql"))!;
const migration = readFileSync(path.join(dir, binding), "utf8"); after(closeDb);
test("session binding migration keeps its established unique filename", () => { assert.equal(files.filter((file) => file.endsWith("_admin_session_binding.sql")).length, 1); assert.equal(binding, "0041_admin_session_binding.sql"); });
test("session binding migration preserves an already-installed binding and legacy rows", async () => {
  await sql.begin(async (tx) => {
    await tx`CREATE TEMP TABLE admin_sessions (id_hash text PRIMARY KEY) ON COMMIT DROP`; await tx`INSERT INTO admin_sessions VALUES ('legacy')`; await tx.unsafe(migration);
    await tx`INSERT INTO admin_sessions VALUES ('bound', 'password', 'original-binding', NULL)`; await tx.unsafe(migration); const rows = await tx`SELECT * FROM admin_sessions ORDER BY id_hash`;
    assert.deepEqual([...rows], [ { id_hash: "bound", auth_method: "password", auth_binding: "original-binding", auth_claims: null }, { id_hash: "legacy", auth_method: null, auth_binding: null, auth_claims: null }, ]);
    await assert.rejects(tx.savepoint(async (sp) => {
      await sp`INSERT INTO admin_sessions (id_hash, auth_method) VALUES ('invalid', 'unknown')`;
    }), { code: "23514" });
  });
});
});
// Machines receive one selected seat per fact: several selected reports of one fact give v1, RSS and the
// sync ledger only the representative, a better report taking over removes the old one; a broken
describe("seats", async () => {
const T = tag(); const MEDIA = `test-seats-media-${T}`; const OFFICIAL = `test-seats-official-${T}`; const app = await buildApp();
before(async () => {
  await sql`INSERT INTO sources (id, name, kind, tier, participation_mode, first_party, next_fetch_at) VALUES
    (${MEDIA}, 'Media', 'rss', 'T2', 'editorial', false, '2100-01-01'),
    (${OFFICIAL}, 'Official', 'rss', 'T1', 'editorial', true, '2100-01-01')`;
});
after(async () => {
  await app.close(); await __noopAsync(); await __noopAsync();
});
let n = 0;
async function report(source: string, fact: number) {
  n += 1;
  const { articleId } = await upsertMaterial({
    sourceId: source, url: `https://example.com/seats-${T}-${n}`, title: `Seat ${n} ${T}`, bodyText: "body", bodyHtml: "<p>body</p>", bodyStatus: "ok", via: "fetch", publishedAt: new Date(), });
  await sql`INSERT INTO analyses (article_id, input_revision, origin, relevance, category, title_zh, summary_zh, reason_zh, score, selected, tags)
            VALUES (${articleId}, 1, 'rule', 'pass', 'industry', ${`标题${n}-${T}`}, ${`摘要${n}-${T}`}, ${`理由${n}`}, 80, true, ${[`t-${T}`]})`;
  await sql`INSERT INTO fact_articles (fact_id, article_id, role) VALUES (${fact}, ${articleId}, 'report')`; await sql`UPDATE articles SET grouping_status = 'complete', grouped_at = now() WHERE id = ${articleId}`;
  await publishArticle(articleId, { releasedAt: new Date(Date.now() - 60_000) }); return articleId;
}
const get = async (url: string) => {
  const res = await app.inject({ method: "GET", url }); const json = /json/.test(String(res.headers["content-type"] ?? "")) ? JSON.parse(res.body) : null; return { status: res.statusCode, json, body: res.body };
};
test("one fact holds one selected seat on v1, RSS and the sync ledger", async () => {
  const [story] = await sql<{ id: number }[]>`INSERT INTO stories (public_id, title, first_report_at, latest_at) VALUES (${randomUUID()}, ${`S-${T}`}, now(), now()) RETURNING id`;
  const [fact] = await sql<{ id: number }[]>`INSERT INTO facts (public_id, story_id, title) VALUES (${`seat-${T}`}, ${story!.id}, 'Acquisition') RETURNING id`;
  const snapshot = (await get("/api/v1/selected/snapshot?fields=minimal&limit=1000")).json as { cursor: string }; const first = await report(MEDIA, fact!.id); const second = await report(MEDIA, fact!.id);
  const official = await report(OFFICIAL, fact!.id); const items = (await get(`/api/v1/items?mode=selected&window=24h&limit=100&q=${T}`)).json.items as Array<{ id: string }>;
  const ours = items.map((i) => i.id).filter((id) => [first, second, official].includes(id)); assert.deepEqual(ours, [official], "only the first-party representative");
  const all = (await get(`/api/v1/items?mode=all&window=24h&limit=100&q=${T}`)).json.items as Array<{ id: string; selected: boolean }>;
  assert.deepEqual(all.filter((i) => [first, second].includes(i.id)).map((i) => i.selected), [false, false], "the others are public but not in the seat"); const rss = (await get("/feed.xml")).body;
  assert.ok(rss.includes(official) && !rss.includes(first) && !rss.includes(second)); const snap = (await get("/api/v1/selected/snapshot?fields=minimal&limit=1000")).body;
  assert.ok(snap.includes(official) && !snap.includes(first) && !snap.includes(second));
  const changes = (await get(`/api/v1/selected/changes?cursor=${encodeURIComponent(snapshot.cursor)}&limit=100`)).json.changes as Array<{ op: string; id?: string; item?: { id: string } }>; const net = new Map<string, string>();
  for (const c of changes) net.set(c.id ?? c.item!.id, c.op); assert.equal(net.get(official), "upsert"); assert.equal(net.get(first), "remove"); assert.ok(!net.has(second) || net.get(second) === "remove");
  const pool = (await get(`/api/site/pool?q=${T}`)).json.items as Array<{ id: string; reason: string | null; sameEvent?: { id: string } | null }>; assert.equal(pool.find((i) => i.id === first)?.sameEvent?.id, official);
  assert.equal(pool.find((i) => i.id === first)?.reason, null); assert.equal(pool.find((i) => i.id === official)?.sameEvent ?? null, null);
  const detail = (await get(`/api/site/items/${first}`)).json as { reason: string | null; sameEvent?: { id: string } | null }; assert.equal(detail.sameEvent?.id, official); assert.equal(detail.reason, null);
  assert.ok(!(await get(`/items/${first}/markdown`)).body.includes(ITEM_COPY.reasonLabel)); assert.ok((await get(`/items/${official}/markdown`)).body.includes(ITEM_COPY.reasonLabel));
  const home = (await get(`/api/site/timeline?limit=40&tag=${encodeURIComponent(`t-${T}`)}`)).json.cards as Array<{ item: { id: string }; group: { reportCount: number } | null }>; const card = home.find((c) => c.item.id === official);
  assert.equal(card?.group?.reportCount, 3); const timelineQuery = { channel: "all" as const, category: null, tag: `t-${T}`, now: new Date() }; const before = await loadTimeline(timelineQuery);
  const [evaluation] = await sql<{ id: number }[]>`INSERT INTO facts (public_id, story_id, title)
    VALUES (${`evaluation-${T}`}, ${story!.id}, 'New evaluation') RETURNING id`;
  const evaluated = await report(MEDIA, evaluation!.id); const after = await loadTimeline({ ...timelineQuery, now: new Date() }); assert.deepEqual(after.cards.map(c => c.item.id), [evaluated, official]);
  assert.equal(after.cards.find(c => c.item.id === official)!.anchorAt, before.cards[0]!.anchorAt); assert.equal(after.cards[0]!.item.source.name, 'Media');
  assert.equal(after.cards[0]!.group, null, 'one report needs no duplicate-report expansion'); const selected = (await get(`/api/v1/items?mode=selected&window=24h&limit=100&q=${T}`)).json.items as Array<{ id: string }>;
  assert.deepEqual(selected.map(i => i.id), [evaluated, official]); const feed = (await get('/feed.xml')).body; assert.ok(feed.includes(evaluated) && feed.includes(official) && !feed.includes(first));
  const agent = (await get('/api/v1/agent/latest?limit=30')).body; assert.ok(agent.includes(evaluated) && agent.includes(official) && !agent.includes(first));
});
test("a broken or empty snapshot page asks for a new snapshot", async () => {
  for (const page of ["", "not-a-page", "ax1.eyJrIjoicGFnZSJ9"]) {
    const res = await get(`/api/v1/selected/snapshot?page=${encodeURIComponent(page)}`); assert.equal(res.status, 409, `page=${page}`); assert.equal(res.json.code, "snapshot_required");
  }
});
test('malformed cursor fields are client errors, never database errors or usable sync state', async () => {
  const snapshot = (await get('/api/v1/selected/snapshot?limit=1')).json; const sync = decodeCursor('ax1', snapshot.cursor); const page = { ...sync, k: 'page', a: 'anchor', t: new Date().toISOString() };
  for (const patch of [{ w: -1 }, { w: 0.5 }, { w: 1e100 }, { a: null }, { a: 3 }, { t: null }, { t: 'invalid' }, { w: Number(sync.w) + 1 }]) {
    const res = await get(`/api/v1/selected/snapshot?page=${encodeCursor('ax1', { ...page, ...patch })}`); assert.deepEqual([res.status, res.json.code], [409, 'snapshot_required'], JSON.stringify(patch));
  }
  for (const w of [-1, 0.5, 1e100]) {
    const res = await get(`/api/v1/selected/changes?cursor=${encodeCursor('ax1', { ...sync, w })}`); assert.deepEqual([res.status, res.json.code], [409, 'snapshot_required'], String(w));
  }
  const c = queryBinding({ m: 'all', w: '7d', b: 'timeline', c: null, q: null }); const res = await get(`/api/v1/items?mode=all&cursor=${encodeCursor('it3', { a: 1e100, i: 'anchor', c })}`);
  assert.deepEqual([res.status, res.json.code], [400, 'invalid_cursor']);
});
test('a sync database failure is retryable without replacing the client snapshot', async () => {
  const cursor = (await get('/api/v1/selected/snapshot')).json.cursor; await sql`ALTER TABLE selected_ledger RENAME TO selected_ledger_unavailable`;
  try {
    const res = await app.inject({ method: 'GET', url: `/api/v1/selected/changes?cursor=${encodeURIComponent(cursor)}` }); assert.deepEqual([res.statusCode, res.json().code], [503, 'temporarily_unavailable']);
    assert.equal(res.headers['retry-after'], '30'); assert.equal(res.headers['cache-control'], 'no-store'); } finally { await sql`ALTER TABLE selected_ledger_unavailable RENAME TO selected_ledger`;
  }
});
});
after(async () => { const queue = await import("@aihot/backend/jobs/queue"); const db = await import("@aihot/backend/db"); await queue.stopBoss(); await db.closeDb(); });
