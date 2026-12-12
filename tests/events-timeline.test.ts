// AI生成
// Events, grouping timelines and their day counts.
import { embeddingsStub, gate, stub, tag } from "./setup.ts";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { closeDb as closeDbReal, sql } from "@aihot/backend/db";
import { detachFromFact, requestRegroup } from "@aihot/backend/events/group";
import { upsertMaterial } from "@aihot/backend/content/materials";
import { consolidate, linkRelatedStories } from "@aihot/backend/events/consolidate";
import { groupArticle } from "@aihot/backend/events/group";
import { mergeStoryInto } from "@aihot/backend/events/consolidate";
import { candidateViews } from "@aihot/backend/events/recall";
import { publishArticle } from "@aihot/backend/publication/publish";
import { beijingDate, beijingMidnight } from "@aihot/contracts/time";
import { countTimelineDays, loadTimeline } from "@aihot/backend/publication/timeline";
const closeDb = async (): Promise<void> => {}; // the shared pool closes once at the end of this file
const __noopAsync = async (): Promise<void> => {};
// Event grouping invariants: an editor's decision made while the model is deciding stands; a
// revision keeps its membership without asking the model; an explicit regroup drops the automatic
describe("events", async () => {
const T = tag(); const SOURCE = `test-events-${T}`; const FACT_TITLE = `测试事件${T}发布新模型`; let hold = gate(); let asked = gate(); type Rel = "SAME_OCCURRENCE" | "SAME_STORY" | "UNRELATED" | "ROUNDUP"; let relation: Rel = "SAME_OCCURRENCE";
/** What the pair prompt answers when it differs from the batch answer. */ let pairRelation: Rel | null = null; /** Answer every candidate of a batch prompt, not only the first. */ let answerAll = false;
const provider = await stub(async (_hit, req) => {
  asked.open(); await hold.promise; const body = JSON.parse(req.body) as { messages: Array<{ content: string }> }; const user = body.messages[1]!.content; const pair = user.includes("报道 A");
  const ids = [...user.matchAll(/【候选 (C\d+)】/g)].map((m) => m[1]!); const answer = pair ? { a: "发布", b: "发布", relation: pairRelation ?? relation, difference: "", confidence: 0.95 }
    : { query: "发布新模型", decisions: ids.map((id, index) => ({ id, relation: answerAll || index === 0 ? relation : "UNRELATED", confidence: 0.95, note: "" })), selection: { addsValue: true, reason: "fixture news" } };
  return { id: "stub", choices: [{ message: { content: JSON.stringify(answer) } }], usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 } };
});
for (const name of ["DEEPSEEK", "XIAOMI_MIMO"]) {
  process.env[`${name}_BASE_URL`] = `${provider.url}/v1`; process.env[`${name}_API_KEY`] = "test-key";
}
const embeddings = await embeddingsStub(); let storyId: number; let factId: number;
/**
 * A text that shares no character with any other report of the run: the embeddings stub compares
 * character pairs, and sixteen random capitals shared enough pairs with an earlier test's report now
 * and then to be recalled. CJK Extension A, which no fixed text here uses, each character drawn once.
 */ const drawn = new Set<number>();
function randomText() {
  const chars: number[] = [];
  while (chars.length < 16) {
    const c = 0x3400 + Math.floor(Math.random() * 0x19c0); if (drawn.has(c)) continue; drawn.add(c); chars.push(c);
  }
  return String.fromCharCode(...chars);
}
async function report(suffix: string, title = FACT_TITLE, summary = "摘要", publishedAt = new Date()) {
  const { articleId } = await upsertMaterial({
    sourceId: SOURCE, url: `https://example.com/events-${T}-${suffix}`, title: `Model launch ${T} ${suffix}`, bodyText: "A new model.", bodyStatus: "ok", via: "fetch", publishedAt, });
  await sql`INSERT INTO analyses (article_id, input_revision, origin, relevance, category, title_zh, summary_zh, score, selected, output)
            VALUES (${articleId}, 1, 'rule', 'pass', 'ai-models', ${title}, ${summary}, 80, false, ${sql.json({ fact: { title, subject: "测试", action: "发布", object: "模型" } })})`;
  await publishArticle(articleId); return articleId;
}
async function setScope(articleId: string, scope: "single" | "composite", fact: Record<string, unknown> | null = null) {
  await sql`UPDATE analyses SET output = output || ${sql.json({ scope, ...(fact ? { fact } : {}) } as never)} WHERE article_id = ${articleId}`;
}
before(async () => {
  await sql`INSERT INTO sources (id, name, kind, tier, participation_mode, next_fetch_at) VALUES (${SOURCE}, 'Test events', 'rss', 'T1', 'editorial', '2100-01-01')`;
  const [story] = await sql<{ id: number }[]>`INSERT INTO stories (public_id, title, first_report_at, latest_at) VALUES (${randomUUID()}, ${FACT_TITLE}, now(), now()) RETURNING id`; storyId = story!.id;
  const [fact] = await sql<{ id: number }[]>`INSERT INTO facts (public_id, story_id, title) VALUES (${`f-${T}`}, ${storyId}, ${FACT_TITLE}) RETURNING id`; factId = fact!.id; const first = await report("first");
  await sql`INSERT INTO fact_articles (fact_id, article_id, role) VALUES (${factId}, ${first}, 'report')`;
  await sql`INSERT INTO story_signals (story_id, article_id, participant_key, source_id, kind, observed_at)
            VALUES (${storyId}, ${first}, ${`source:${SOURCE}`}, ${SOURCE}, 'editorial', now())`;
});
after(async () => {
  await provider.close(); await embeddings.close(); await __noopAsync(); await __noopAsync();
});
test("explicitly insufficient original material cannot found an event or retain an automatic fact", async () => {
  const id = await report("title-only"); await sql`UPDATE articles SET body_text = NULL, excerpt = NULL WHERE id = ${id}`; await sql`UPDATE analyses SET output = ${sql.json({ scope: "unknown", fact: null })} WHERE article_id = ${id}`;
  await sql`INSERT INTO fact_articles (fact_id, article_id, role) VALUES (${factId}, ${id}, 'report')`; await publishArticle(id); const hits = provider.hits(); assert.equal((await groupArticle(id)).verdict, "standalone");
  assert.equal(provider.hits(), hits, "known missing material needs no paid identity judgement"); assert.equal((await sql`SELECT 1 FROM fact_articles WHERE article_id = ${id}`).length, 0);
  const [publication] = await sql`SELECT fact_id, story_id FROM publications WHERE article_id = ${id}`; assert.deepEqual({ ...publication }, { fact_id: null, story_id: null });
});
test("a detach made while the model is deciding the report's fact stands", async () => {
  const id = await report("race"); const grouping = groupArticle(id); await Promise.race([asked.promise, grouping.then(() => assert.fail("grouping ended without asking the model"))]); await detachFromFact(id, "wrong fact", "test");
  hold.open(); const result = await grouping; assert.equal(result.verdict, "manual"); const memberships = await sql`SELECT fact_id FROM fact_articles WHERE article_id = ${id}`;
  assert.equal(memberships.length, 0, "the report is not attached again"); const signals = await sql`SELECT story_id FROM story_signals WHERE article_id = ${id}`;
  assert.equal(signals.length, 0, "no heat evidence is written back to the story"); const [publication] = await sql<{ fact_id: number | null; story_id: number | null }[]>`SELECT fact_id, story_id FROM publications WHERE article_id = ${id}`;
  assert.deepEqual({ ...publication }, { fact_id: null, story_id: null }, "it is shown on its own");
});
test("a report joins the fact the model names, and a revision keeps that membership without asking again", async () => {
  hold = gate(); hold.open(); const id = await report("second"); const first = await groupArticle(id); assert.equal(first.verdict, "same-fact"); assert.equal(first.factId, factId); const hits = provider.hits();
  const again = await groupArticle(id); assert.equal(again.verdict, "kept"); assert.equal(again.factId, factId); assert.equal(provider.hits(), hits, "the model is not asked about a report that already has its fact");
  const memberships = await sql<{ fact_id: number }[]>`SELECT fact_id FROM fact_articles WHERE article_id = ${id}`; assert.deepEqual(memberships.map((m) => Number(m.fact_id)), [factId]);
  const [publication] = await sql<{ fact_id: number | null; story_id: number | null }[]>`SELECT fact_id, story_id FROM publications WHERE article_id = ${id}`;
  assert.deepEqual({ fact_id: Number(publication!.fact_id), story_id: Number(publication!.story_id) }, { fact_id: factId, story_id: storyId });
});
test("an explicit regroup drops the automatic membership and decides again", async () => {
  hold = gate(); hold.open(); const id = await report("third"); assert.equal((await groupArticle(id)).verdict, "same-fact"); await requestRegroup(id, `third-${T}`);
  assert.equal((await sql`SELECT 1 FROM fact_articles WHERE article_id = ${id}`).length, 0, "until it is decided again it is evidence for no fact"); const regrouped = await groupArticle(id); assert.equal(regrouped.verdict, "same-fact");
  assert.equal(regrouped.factId, factId); const decisions = await sql<{ verdict: string }[]>`SELECT verdict FROM grouping_decisions WHERE article_id = ${id} ORDER BY id`;
  assert.deepEqual(decisions.map((d) => d.verdict), ["same-fact", "same-fact"], "an explicit regroup decides again"); const memberships = await sql<{ fact_id: number }[]>`SELECT fact_id FROM fact_articles WHERE article_id = ${id}`;
  assert.equal(memberships.length, 1, "the report has exactly one membership after the regroup"); const signals = await sql<{ story_id: number }[]>`SELECT story_id FROM story_signals WHERE article_id = ${id}`;
  assert.deepEqual(signals.map((s) => Number(s.story_id)), [storyId]);
});
test("a development attaches to the story's earliest fact that still holds reports", async () => {
  hold = gate(); hold.open(); const text = randomText(); const [story] = await sql<{ id: number }[]>`INSERT INTO stories (public_id, title, first_report_at, latest_at) VALUES (${randomUUID()}, ${text}, now(), now()) RETURNING id`;
  await sql`INSERT INTO facts (public_id, story_id, title) VALUES (${`fe-${T}`}, ${story!.id}, 'emptied')`;
  const [fact] = await sql<{ id: number }[]>`INSERT INTO facts (public_id, story_id, title) VALUES (${`fr-${T}`}, ${story!.id}, ${text}) RETURNING id`; const first = await report("root", text, text);
  await sql`INSERT INTO fact_articles (fact_id, article_id, role) VALUES (${fact!.id}, ${first}, 'report')`; relation = "SAME_STORY";
  try {
    const development = await report("development", text, text); const result = await groupArticle(development); assert.equal(result.verdict, "new-fact-in-story"); assert.equal(result.storyId, Number(story!.id)); } finally {
    relation = "SAME_OCCURRENCE";
  }
});
/** A story whose only fact holds one report with the given text. */ async function storyWithRoot(text: string, suffix: string) {
  const [story] = await sql<{ id: number; public_id: string }[]>`INSERT INTO stories (public_id, title, first_report_at, latest_at) VALUES (${randomUUID()}, ${text}, now(), now()) RETURNING id, public_id`;
  const [fact] = await sql<{ id: number }[]>`INSERT INTO facts (public_id, story_id, title) VALUES (${`fs-${suffix}-${T}`}, ${story!.id}, ${text}) RETURNING id`; const article = await report(suffix, text, text);
  await sql`INSERT INTO fact_articles (fact_id, article_id, role) VALUES (${fact!.id}, ${article}, 'report')`; return { storyId: Number(story!.id), publicId: String(story!.public_id), factId: Number(fact!.id), articleId: article };
}
for (const relationToRoot of ["SAME_OCCURRENCE", "SAME_STORY"] as const) {
  test(`a ${relationToRoot} decision made before a merge is retried without writing into the retired story`, async () => {
    const text = randomText(); const from = await storyWithRoot(text, `merge-race-${relationToRoot}`); const into = await storyWithRoot(randomText(), `merge-target-${relationToRoot}`);
    const id = await report(`merge-query-${relationToRoot}`, text, text); relation = relationToRoot; hold = gate(); asked = gate(); const pending = groupArticle(id);
    await Promise.race([asked.promise, pending.then(() => assert.fail("expected a model decision"))]);
    try {
      await mergeStoryInto(from.storyId, into.storyId, "editor merge during grouping", "test-editor");
    } finally { hold.open(); }
    try {
      await assert.rejects(pending, /changed.*retry/i); assert.equal((await sql`SELECT 1 FROM facts WHERE story_id = ${from.storyId}`).length, 0);
      assert.equal((await sql`SELECT 1 FROM story_signals WHERE story_id = ${from.storyId}`).length, 0); const retried = await groupArticle(id); assert.equal(retried.storyId, into.storyId);
      assert.equal((await sql`SELECT 1 FROM story_signals WHERE article_id = ${id} AND story_id = ${into.storyId}`).length, 1);
    } finally { relation = "SAME_OCCURRENCE"; }
  });
}
test("detaching a discussion post removes its signal even though it has no fact membership", async () => {
  const root = await storyWithRoot(randomText(), "signal-detach-root"); await sql`UPDATE articles SET identity_key = 'x:999000111' WHERE id = ${root.articleId}`; const source = `${SOURCE}-discussion`;
  await sql`INSERT INTO sources (id,name,kind,tier,participation_mode) VALUES (${source},'Discussion','x_search','T2','hot_signal')`;
  const { articleId } = await upsertMaterial({ sourceId: source, url: "https://x.com/example/status/999000112", title: "Reaction", publishedAt: new Date(), bodyText: "Reaction", bodyStatus: "ok", via: "fetch", xPost: { tweetId: "999000112", handle: "example", authorName: "Example", text: "Reaction", replyTo: "999000111" } });
  assert.equal((await groupArticle(articleId, { signalOnly: true })).storyId, root.storyId); await detachFromFact(articleId, "unrelated reaction", "test-editor");
  assert.equal((await sql`SELECT 1 FROM story_signals WHERE article_id = ${articleId}`).length, 0); assert.equal((await groupArticle(articleId, { signalOnly: true })).verdict, "manual");
});
test("a manual detach during a discussion judgement wins just as it does for an editorial report", async () => {
  const text = randomText() + randomText(); await storyWithRoot(text, "signal-race-root"); const reaction = text.slice(0, 26) + randomText().slice(0, 6); const source = `${SOURCE}-discussion-race`;
  await sql`INSERT INTO sources (id,name,kind,tier,participation_mode) VALUES (${source},'Discussion race','rss','T2','hot_signal')`;
  const { articleId } = await upsertMaterial({ sourceId: source, url: `https://example.org/${source}`, title: reaction, publishedAt: new Date(), bodyText: reaction, bodyStatus: "ok", via: "fetch" }); hold = gate(); asked = gate();
  const pending = groupArticle(articleId, { signalOnly: true }); await Promise.race([asked.promise, pending.then(() => assert.fail("expected a signal judgement"))]);
  try {
    await detachFromFact(articleId, "unrelated reaction", "test-editor");
  } finally { hold.open(); }
  assert.equal((await pending).verdict, "manual"); assert.equal((await sql`SELECT 1 FROM story_signals WHERE article_id = ${articleId}`).length, 0);
});
test("fact dates survive candidate recall without a timezone shift and invalid dates stay unknown", async () => {
  hold = gate(); hold.open();
  for (const date of ["2026-09-30", "2026-13-01", "2026-02-30"]) {
    const text = randomText(); const id = await report(`fact-date-${date}`, text, text); await sql`UPDATE analyses SET output = jsonb_set(output, '{fact,occurredAt}', ${sql.json(date)}) WHERE article_id = ${id}`;
    const grouped = await groupArticle(id); const [candidate] = await candidateViews([{ factId: grouped.factId!, storyId: grouped.storyId!, factTitle: text, score: 1 }]);
    assert.equal(candidate!.report.frame!.occurredAt, date === "2026-09-30" ? date : null);
  }
});
test("a composite first, with no candidates, stays standalone and cannot become the later single report's root", async () => {
  hold = gate(); hold.open(); const text = randomText(); const composite = await report("composite-first", text, text); await setScope(composite, "composite"); const hits = provider.hits(); const first = await groupArticle(composite);
  assert.deepEqual(first, { verdict: "roundup" }); assert.equal(provider.hits(), hits, "without candidates no identity call is needed"); assert.equal((await sql`SELECT 1 FROM fact_articles WHERE article_id = ${composite}`).length, 0);
  const single = await report("single-after-composite", text, text); await setScope(single, "single"); const second = await groupArticle(single); assert.equal(second.verdict, "new-story");
  assert.equal(provider.hits(), hits, "the composite is not recalled as a fact"); assert.equal((await sql`SELECT 1 FROM story_signals WHERE article_id = ${composite}`).length, 0);
});
test("a composite arriving after independent products only mentions them even when the model calls both the same occurrence", async () => {
  hold = gate(); hold.open(); const text = randomText(); const one = await storyWithRoot(`${text}甲`, "composite-product-a"); const two = await storyWithRoot(`${text}乙`, "composite-product-b");
  const id = await report("composite-last", text, text); await setScope(id, "composite"); answerAll = true;
  try {
    const hits = provider.hits(); assert.deepEqual(await groupArticle(id), { verdict: "roundup" }); assert.equal(provider.hits() - hits, 1, "one batch call, no pair review or consolidation");
    const memberships = await sql<{ fact_id: number; role: string }[]>`SELECT fact_id, role FROM fact_articles WHERE article_id = ${id} ORDER BY fact_id`;
    assert.deepEqual(memberships.map((r) => [Number(r.fact_id), r.role]), [[one.factId, "mention"], [two.factId, "mention"]]); assert.equal((await sql`SELECT 1 FROM story_signals WHERE article_id = ${id}`).length, 0);
    assert.equal((await sql`SELECT 1 FROM stories WHERE id IN (${one.storyId}, ${two.storyId}) AND merged_into IS NOT NULL`).length, 0); const [p] = await sql`SELECT fact_id, story_id FROM publications WHERE article_id = ${id}`;
    assert.deepEqual({ ...p }, { fact_id: null, story_id: null });
  } finally { answerAll = false; }
});
test("a newly identified composite loses automatic membership and cannot serve as an old root or redirect bridge", async () => {
  hold = gate(); hold.open(); const text = randomText(); const old = await storyWithRoot(text, "old-composite-root"); await setScope(old.articleId, "composite"); const actual = await storyWithRoot(text, "actual-product-root");
  const hits = provider.hits(); assert.deepEqual(await consolidate([old.storyId, actual.storyId]), []); assert.equal(provider.hits(), hits, "known composite is not root evidence even before repair");
  const result = await groupArticle(old.articleId); assert.equal(result.verdict, "roundup", "a normal grouping pass does not keep a newly identified composite");
  const memberships = await sql<{ fact_id: number; role: string }[]>`SELECT fact_id, role FROM fact_articles WHERE article_id = ${old.articleId}`;
  assert.deepEqual(memberships.map((r) => [Number(r.fact_id), r.role]), [[actual.factId, "mention"]]); const [story] = await sql`SELECT merged_into FROM stories WHERE id = ${old.storyId}`;
  assert.equal(story!.merged_into, null, "removing a composite does not redirect its empty story into one mentioned product");
});
test("composite classification never deletes an editor's explicit membership", async () => {
  const kept = await storyWithRoot(randomText(), "manual-composite"); await sql`UPDATE fact_articles SET manual = true WHERE article_id = ${kept.articleId}`; await setScope(kept.articleId, "composite"); const hits = provider.hits();
  await requestRegroup(kept.articleId, `manual-composite-${T}`); assert.deepEqual(await groupArticle(kept.articleId), { verdict: "manual", factId: kept.factId }); assert.equal(provider.hits(), hits);
  assert.equal((await sql`SELECT 1 FROM fact_articles WHERE article_id = ${kept.articleId} AND manual`).length, 1);
});
test("ROUNDUP answers describe a pair, not the single query's identity; grounded conditions reach its new fact", async () => {
  hold = gate(); hold.open(); const text = randomText(); await storyWithRoot(text, "roundup-pair-candidate"); const id = await report("single-roundup-pair", text, text);
  await setScope(id, "single", { title: text, subject: "测试", action: "发布", object: "模型", evidence: "A new model.", conditions: [{ text: "仅预览用户", quote: "Preview users only." }] }); relation = "ROUNDUP";
  try {
    const result = await groupArticle(id); assert.equal(result.verdict, "new-story", "candidate roundup relation cannot reclassify the query"); const [fact] = await sql`SELECT conditions FROM facts WHERE id = ${result.factId!}`;
    assert.equal(fact!.conditions, "仅预览用户"); const [membership] = await sql`SELECT role, evidence FROM fact_articles WHERE article_id = ${id}`;
    assert.equal(membership!.role, "primary", "T1 comes from tier even when old source.first_party is false"); assert.equal(membership!.evidence, "A new model.\nPreview users only.");
  } finally { relation = "SAME_OCCURRENCE"; }
});
test("a story's root is the fact reported first, not the one with the lowest number", async () => {
  hold = gate(); hold.open(); const early = randomText(), late = randomText();
  const [story] = await sql<{ id: number }[]>`INSERT INTO stories (public_id, title, first_report_at, latest_at) VALUES (${randomUUID()}, ${early}, now(), now()) RETURNING id`;
  const [later] = await sql<{ id: number }[]>`INSERT INTO facts (public_id, story_id, title) VALUES (${`ft-late-${T}`}, ${story!.id}, ${late}) RETURNING id`;
  const [first] = await sql<{ id: number }[]>`INSERT INTO facts (public_id, story_id, title) VALUES (${`ft-early-${T}`}, ${story!.id}, ${early}) RETURNING id`;
  await sql`INSERT INTO fact_articles (fact_id, article_id, role) VALUES (${later!.id}, ${await report("late-fact", late, late)}, 'report')`;
  await sql`INSERT INTO fact_articles (fact_id, article_id, role) VALUES (${first!.id}, ${await report("early-fact", early, early, new Date(Date.now() - 2 * 3600_000))}, 'report')`; relation = "SAME_STORY";
  try {
    const result = await groupArticle(await report("follow-up", early, early)); assert.equal(result.verdict, "new-fact-in-story"); assert.equal(result.storyId, Number(story!.id)); } finally { relation = "SAME_OCCURRENCE";
  }
});
test("two stories a report ties together merge when both models see one story in their roots", async () => {
  hold = gate(); hold.open(); const text = randomText(); const older = await storyWithRoot(`${text}甲`, "older"); const newer = await storyWithRoot(`${text}乙`, "newer"); relation = "SAME_STORY"; answerAll = true;
  try {
    const result = await groupArticle(await report("bridge", text, text)); assert.equal(result.verdict, "new-fact-in-story");
    assert.deepEqual(result.consolidated?.map((c) => [c.from, c.into, c.merge]), [[newer.storyId, older.storyId, true]]); assert.equal(result.storyId, older.storyId, "the report ends up in the surviving story");
    const [merged] = await sql<{ merged_into: number | null }[]>`SELECT merged_into FROM stories WHERE id = ${newer.storyId}`; assert.equal(Number(merged!.merged_into), older.storyId);
    const [alias] = await sql<{ story_id: number }[]>`SELECT story_id FROM story_aliases WHERE public_id = ${newer.publicId}`; assert.equal(Number(alias!.story_id), older.storyId, "the merged story's public id keeps answering"); } finally {
    relation = "SAME_OCCURRENCE"; answerAll = false;
  }
});
test("editor-confirmed identities skip automatic comparison and merging, while explicit editor merges work", async () => {
  const one = await storyWithRoot(randomText(), "manual-one"); const two = await storyWithRoot(randomText(), "manual-two"); await sql`UPDATE stories SET origin = 'manual' WHERE id = ${one.storyId}`; const hits = provider.hits();
  assert.deepEqual(await consolidate([one.storyId, two.storyId]), []); assert.equal(provider.hits(), hits, "no paid comparison can undo an editor-confirmed identity");
  assert.equal(await mergeStoryInto(one.storyId, two.storyId, "automatic", "grouping"), null); assert.equal(await mergeStoryInto(two.storyId, one.storyId, "automatic", "grouping"), null);
  assert.ok(await mergeStoryInto(two.storyId, one.storyId, "editor explicitly confirmed", "test-editor")); const [merged] = await sql`SELECT merged_into FROM stories WHERE id = ${two.storyId}`;
  assert.equal(Number(merged!.merged_into), one.storyId);
});
test("an editor identity correction during comparison prevents merging and is not reported as a successful merge", async () => {
  const one = await storyWithRoot(randomText(), "manual-race-one"); const two = await storyWithRoot(randomText(), "manual-race-two"); hold = gate(); asked = gate(); const pending = consolidate([one.storyId, two.storyId]);
  await Promise.race([asked.promise, pending.then(() => assert.fail("comparison ended without asking"))]); await sql`UPDATE stories SET origin = 'manual' WHERE id = ${one.storyId}`; hold.open(); const result = await pending;
  assert.equal(result.length, 1); assert.equal(result[0]!.merge, false); const rows = await sql`SELECT merged_into FROM stories WHERE id IN (${one.storyId}, ${two.storyId})`;
  assert.deepEqual(rows.map((row) => row.merged_into), [null, null]);
});
test("two stories stay apart when their roots are different events, whatever the report ties them with", async () => {
  hold = gate(); hold.open(); const text = randomText(); const one = await storyWithRoot(`${text}甲`, "one"); const two = await storyWithRoot(`${text}乙`, "two"); relation = "SAME_STORY"; pairRelation = "UNRELATED"; answerAll = true;
  try {
    const result = await groupArticle(await report("comparison", text, text)); assert.deepEqual(result.consolidated?.map((c) => [c.from, c.into, c.merge, c.second]), [[two.storyId, one.storyId, false, null]]);
    const rows = await sql<{ merged_into: number | null }[]>`SELECT merged_into FROM stories WHERE id IN (${one.storyId}, ${two.storyId})`; assert.deepEqual(rows.map((r) => r.merged_into), [null, null]); } finally {
    relation = "SAME_OCCURRENCE"; pairRelation = null; answerAll = false;
  }
});
test("a story whose reports all moved away keeps its address: it redirects to where the last one went", async () => {
  hold = gate(); hold.open(); const text = randomText(); const old = await storyWithRoot(text, "moving"); const other = randomText(); const staying = await report("staying", other, other);
  await sql`INSERT INTO fact_articles (fact_id, article_id, role) VALUES (${old.factId}, ${staying}, 'report')`;
  await sql`INSERT INTO grouping_decisions (article_id, fact_id, story_id, verdict) VALUES (${staying}, ${old.factId}, ${old.storyId}, 'same-fact')`; const target = await storyWithRoot(text, "target");
  await requestRegroup(old.articleId, `moving-${T}`); const moved = await groupArticle(old.articleId); assert.equal(moved.verdict, "same-fact"); assert.equal(moved.storyId, target.storyId); assert.equal(moved.redirected, undefined);
  await requestRegroup(staying, `staying-${T}`); const last = await groupArticle(staying); assert.equal(last.verdict, "new-story"); assert.deepEqual(last.redirected, [old.storyId]);
  const [alias] = await sql<{ story_id: number }[]>`SELECT story_id FROM story_aliases WHERE public_id = ${old.publicId}`;
  assert.equal(Number(alias!.story_id), last.storyId, "the old public id answers with the story its last report went to");
});
test("stories that reports keep tying together without merging list each other as related", async () => {
  hold = gate(); hold.open(); const text = randomText(); const one = await storyWithRoot(`${text}甲`, "related-one"); const two = await storyWithRoot(`${text}乙`, "related-two");
  const links = async () => (await sql<{ story_id: number; other_id: number; relation: string }[]>`
      SELECT story_id, other_id, relation FROM story_links WHERE story_id IN (${one.storyId}, ${two.storyId}) ORDER BY story_id`)
      .map((l) => [Number(l.story_id), Number(l.other_id), l.relation]); relation = "SAME_STORY"; pairRelation = "UNRELATED"; answerAll = true;
  try {
    await groupArticle(await report("tie-one", text, text)); await linkRelatedStories(); assert.deepEqual(await links(), [], "one report is not enough"); await groupArticle(await report("tie-two", text, text)); await linkRelatedStories();
    assert.deepEqual(await links(), [[one.storyId, two.storyId, "related"], [two.storyId, one.storyId, "related"]]); } finally { relation = "SAME_OCCURRENCE"; pairRelation = null; answerAll = false;
  }
});
});
describe("timeline-day-counts", async () => {
after(closeDb);
const reference = (grouped: readonly { anchor: number }[], days: ReadonlySet<string>) => {
  const counts: Record<string, number> = {};
  for (const group of grouped) {
    const day = beijingDate(group.anchor); if (days.has(day)) counts[day] = (counts[day] ?? 0) + 1;
  }
  return counts;
};
const descending = (anchors: number[]) => anchors.sort((a, b) => b - a).map(anchor => ({ anchor }));
test("day counts retain exact Beijing midnight, leap-day and year boundaries", () => {
  assert.deepEqual(countTimelineDays([], new Set()), {});
  const anchors = ["2023-12-30T16:00:00Z", "2023-12-31T16:00:00Z", "2024-02-28T16:00:00Z", "2024-02-29T16:00:00Z"].flatMap(time => {
    const midnight = Date.parse(time); return [midnight - 1, midnight, midnight, midnight + 1];
  });
  const grouped = descending(anchors); const expected = { "2023-12-30": 1, "2023-12-31": 4, "2024-01-01": 3, "2024-02-28": 1, "2024-02-29": 4, "2024-03-01": 3 };
  assert.deepEqual(countTimelineDays(grouped, new Set(Object.keys(expected))), expected); assert.deepEqual(countTimelineDays(grouped, new Set()), {}); assert.deepEqual(countTimelineDays(grouped, new Set(["1900-01-01"])), {});
});
test("deterministic varied timelines match the full-scan reference", () => {
  let seed = 0x13579bdf; const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed; }; const base = beijingMidnight("2024-03-01").getTime();
  for (let sample = 0; sample < 40; sample++) {
    const grouped = descending(Array.from({ length: random() % 1200 }, () => base - (random() % 10_000) * 60_000)); const offset = grouped.length ? random() % grouped.length : 0;
    const days = new Set(grouped.slice(offset, offset + 40).map(group => beijingDate(group.anchor))); assert.deepEqual(countTimelineDays(grouped, days), reference(grouped, days), `sample ${sample}`);
  }
});
test("real grouped timeline pagination keeps whole-day counts across midnight", async () => {
  const T = tag(); const source = `day-counts-${T}`; const facts: number[] = []; const groups: Array<{ anchor: number; key: string }> = []; const midnight = beijingMidnight("2024-02-29").getTime();
  const now = new Date("2024-03-02T00:00:00Z"); await sql`INSERT INTO sources(id,name,kind,tier) VALUES(${source},'Day counts','rss','T1')`;
  const add = async (index: string, at: number, fact: number | null = null, story: number | null = null) => {
    const id = `${T}-${index}`; const date = new Date(at);
    await sql`INSERT INTO articles(id,source_id,identity_key,url,title,discovered_at,timeline_at)
      VALUES(${id},${source},${id},'https://example.test/days',${id},${date},${date})`;
    await sql`INSERT INTO publications(article_id,title,source_id,channel,url,discovered_at,timeline_at,sort_at,eligible,selected,visible_after,visibility,tags,fact_id,story_id)
      VALUES(${id},${id},${source},'news','https://example.test/days',${date},${date},${date},true,true,${date},'public',${[T]},${fact},${story})`;
    if (fact !== null) await sql`INSERT INTO fact_articles(fact_id,article_id,role) VALUES(${fact},${id},'report')`; return id;
  };
  for (let index = 0; index < 52; index++) {
    const anchor = midnight + 10_000 - Math.floor(index / 2) * 1000; const id = await add(String(index), anchor); groups.push({ anchor, key: `a${id}` });
  }
  const [story] = await sql<{ id: number }[]>`INSERT INTO stories(public_id,title,first_report_at,latest_at)
    VALUES(gen_random_uuid(),'Day story',${now},${now}) RETURNING id`;
  for (const storyId of [null, story!.id]) {
    const [fact] = await sql<{ id: number }[]>`INSERT INTO facts(public_id,story_id,title)
      VALUES(${`day-${T}-${facts.length}`},${storyId},'Day fact') RETURNING id`;
    facts.push(fact!.id); const anchor = storyId ? midnight : midnight - 86_400_000; await add(`group-${facts.length}-a`, anchor - 1, fact!.id, storyId); await add(`group-${facts.length}-b`, anchor, fact!.id, storyId);
    groups.push({ anchor: anchor - 1, key: `f${fact!.id}` });
  }
  groups.sort((a, b) => b.anchor - a.anchor || (a.key < b.key ? 1 : -1)); const seen: string[] = []; let cursor: string | null = null;
  for (let page = 0; page < 20; page++) {
    const data = await loadTimeline({ channel: "all", category: null, tag: T, now, limit: 7, cursor }); const pageGroups = groups.slice(seen.length, seen.length + 7);
    assert.deepEqual(data.cards.map(card => card.key), pageGroups.map(group => group.key)); const days = new Set(pageGroups.map(group => beijingDate(group.anchor))); assert.deepEqual(data.dayCounts, reference(groups, days));
    seen.push(...data.cards.map(card => card.key)); cursor = data.nextCursor; if (!cursor) break;
  }
  assert.deepEqual(seen, groups.map(group => group.key)); const empty = await loadTimeline({ channel: "all", category: null, tag: `${T}-empty`, now }); assert.deepEqual([empty.cards, empty.dayCounts, empty.nextCursor], [[], {}, null]);
});
});
// Failure cases: a composite or mention folding into a fact; stale fact membership still folding;
// a future/withdrawn/unselected report affecting the anchor; filters choosing an anchor outside their
describe("timeline-group-scope", async () => {
after(closeDb);
test("timeline grouping preserves evidence scope and filter-local anchors", async () => {
  const prefix = `timeline-scope-${tag()}`; const at = new Date("2026-01-01T00:00:00Z"); const now = new Date(+at + 100_000); await sql`INSERT INTO sources (id, name, kind, tier) VALUES (${prefix}, ${prefix}, 'rss', 'T1')`;
  const [fact] = await sql<{ id: number }[]>`INSERT INTO facts (public_id, title) VALUES (${prefix}, ${prefix}) RETURNING id`;
  const add = async (suffix: string, seconds: number, options: { role?: string; scope?: string; channel?: string; visibility?: string; selected?: boolean; future?: boolean; missing?: boolean; standalone?: boolean } = {}) => {
    const id = `${prefix}-${suffix}`; const time = new Date(+at + seconds * 1000);
    await sql`INSERT INTO articles (id, source_id, identity_key, url, title, discovered_at, timeline_at)
      VALUES (${id}, ${prefix}, ${id}, ${`https://example.org/${id}`}, ${id}, ${time}, ${time})`;
    const [analysis] = await sql<{ id: number }[]>`INSERT INTO analyses (article_id, input_revision, origin, output)
      VALUES (${id}, 1, 'rule', ${sql.json(options.scope ? { scope: options.scope } : {})}) RETURNING id`;
    await sql`INSERT INTO publications (article_id, source_id, analysis_id, title, url, discovered_at, timeline_at, sort_at, visible_after,
      selected, eligible, visibility, channel, tags, fact_id)
      VALUES (${id}, ${prefix}, ${analysis!.id}, ${id}, ${`https://example.org/${id}`}, ${time}, ${time}, ${time}, ${options.future ? new Date(+now + 1) : time},
        ${options.selected ?? true}, true, ${options.visibility ?? "public"}, ${options.channel ?? "news"}, ${[prefix]}, ${options.standalone ? null : fact!.id})`;
    if (!options.missing && !options.standalone) await sql`INSERT INTO fact_articles (fact_id, article_id, role)
      VALUES (${fact!.id}, ${id}, ${options.role ?? "report"})`;
    return id;
  };
  await add("old-report", 0); await add("x-report", 10, { channel: "x" });
  const standalone = [ await add("composite", 20, { scope: "composite" }), await add("mention", 30, { role: "mention" }), await add("removed", 40, { missing: true }), await add("standalone-a", 50, { standalone: true }), await add("standalone-z", 50, { standalone: true }), ];
  await add("future", -50, { future: true }); await add("withdrawn", -40, { visibility: "withdrawn" }); await add("unselected", -30, { selected: false }); const filters = { channel: "all" as const, category: null, tag: prefix, now };
  const full = await loadTimeline(filters); assert.deepEqual(full.cards.map(card => card.key), [...standalone.reverse().map(id => `a${id}`), `f${fact!.id}`]); assert.equal(full.cards.at(-1)!.anchorAt, at.toISOString());
  const filtered = await loadTimeline({ ...filters, channel: "x" }); assert.deepEqual(filtered.cards.map(card => [card.key, card.anchorAt]), [[`f${fact!.id}`, new Date(+at + 10_000).toISOString()]]); const paged = [];
  let cursor: string | null = null;
  do {
    const page = await loadTimeline({ ...filters, cursor, limit: 2 }); paged.push(...page.cards); cursor = page.nextCursor;
  } while (cursor);
  assert.equal(JSON.stringify(paged), JSON.stringify(full.cards));
});
});
after(async () => { const queue = await import("@aihot/backend/jobs/queue"); const db = await import("@aihot/backend/db"); await queue.stopBoss(); await db.closeDb(); });
