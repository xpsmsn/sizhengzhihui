// AI生成
// Grouping reliability and story digest evaluation.
import { embeddingsStub, gate, stub, tag, pointModels } from "./setup.ts";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { closeDb as closeDbReal, sql } from "@aihot/backend/db";
import { upsertMaterial } from "@aihot/backend/content/materials";
import { groupArticle } from "@aihot/backend/events/group";
import { BatchSchema, PairSchema, verdictsByFact, type CandidateView } from "@aihot/backend/events/relate";
import { detachFromFact, requestRegroup } from "@aihot/backend/events/group";
import { sweepUngrouped } from "@aihot/backend/jobs/register";
import { enqueue, getBoss, QUEUES } from "@aihot/backend/jobs/queue";
import { recoverStaleWork, releaseReceipt } from "@aihot/backend/operations/recover";
import { publishArticle } from "@aihot/backend/publication/publish";
import { execFile } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { REPO_ROOT } from "@aihot/backend/config";
import { composeStoryDigest } from "@aihot/backend/events/consolidate";
import { parseDigestEvalJsonl } from "../scripts/eval-story-digests.ts";
const closeDb = async (): Promise<void> => {}; // the shared pool closes once at the end of this file
const __noopAsync = async (): Promise<void> => {};
// Failure modes: unavailable identity requests must remain undecided, an incomplete model response
// must not become "unrelated", and releasing an unknown receipt must resume the exact grouping job
describe("grouping-reliability", async () => {
const T = tag(); const sourceId = `group-reliability-${T}`; let response: "complete" | "missing" = "complete";
const provider = await stub((_hit, request) => {
  const body = JSON.parse(request.body); const text = body.messages[1].content as string;
  if (text.includes("【报道 A】")) return { choices: [{ message: { content: JSON.stringify({ a: "发布", b: "发布", relation: "SAME_OCCURRENCE", difference: "", confidence: 1 }) } }] }; const ids = [...text.matchAll(/【候选 (C\d+)】/g)].map(m => m[1]);
  return { choices: [{ message: { content: JSON.stringify({ query: "新模型发布", decisions: (response === "missing" ? [] : ids).map(id => ({ id, relation: "SAME_OCCURRENCE", confidence: 1, note: "" })), selection: { addsValue: true, reason: "fixture news" } }) } }] };
});
for (const name of ["DEEPSEEK", "XIAOMI_MIMO"]) {
  process.env[`${name}_BASE_URL`] = `${provider.url}/v1`; process.env[`${name}_API_KEY`] = "test-key";
}
const embeddings = await embeddingsStub(); let factId: number;
async function report(suffix: string, composite = false) {
  const { articleId } = await upsertMaterial({ sourceId, url: `https://example.org/group-${T}/${suffix}`, title: `新模型发布${T}`, bodyText: "今日发布新模型和价格。", bodyStatus: "ok", via: "fetch", publishedAt: new Date() });
  await sql`INSERT INTO analyses (article_id,input_revision,origin,relevance,category,title_zh,summary_zh,score,selected,output)
    VALUES (${articleId},1,'rule','pass','ai-models',${`新模型发布${T} ${suffix}`},${`新模型发布和价格${T} ${suffix}`},80,true,${sql.json({ scope: composite ? "composite" : "single", fact: { title: "新模型发布", subject: "实验室", action: "发布", object: "模型" } })})`;
  await sql`UPDATE articles SET processing_state='analyzed' WHERE id=${articleId}`; await publishArticle(articleId); return articleId;
}
before(async () => {
  await sql`INSERT INTO sources (id,name,kind,tier,participation_mode,next_fetch_at) VALUES (${sourceId},'Group reliability','rss','T1','editorial','2100-01-01')`; const id = await report("root");
  const [story] = await sql`INSERT INTO stories (public_id,title) VALUES (${randomUUID()},'新模型发布') RETURNING id`; const [fact] = await sql`INSERT INTO facts (public_id,story_id,title) VALUES (${`f-${T}`},${story!.id},'新模型发布') RETURNING id`;
  factId = Number(fact!.id); await sql`INSERT INTO fact_articles (fact_id,article_id,role) VALUES (${factId},${id},'primary')`; await groupArticle(id);
});
after(async () => { await provider.close(); await embeddings.close(); await __noopAsync(); await __noopAsync(); });
test("missing and invalid identity answers cannot silently assert unrelated", () => {
  assert.equal(BatchSchema.safeParse({}).success, false); assert.equal(BatchSchema.safeParse({ decisions: [{ id: "C1", relation: "TYPO", confidence: 0.99 }] }).success, false);
  assert.equal(BatchSchema.safeParse({ decisions: [{ relation: "SAME_OCCURRENCE", confidence: 1 }] }).success, false); assert.equal(PairSchema.safeParse({}).success, false); const cands = [{ factId: 1 }, { factId: 2 }] as CandidateView[];
  assert.throws(() => verdictsByFact([{ id: "C1", relation: "UNRELATED", confidence: 1 }], cands), /candidate|候选/i);
  assert.throws(() => verdictsByFact([{ id: "C1", relation: "UNRELATED", confidence: 1 }, { id: "C1", relation: "UNRELATED", confidence: 1 }], cands), /candidate|候选/i);
});
for (const composite of [false, true]) test(`a ${composite ? "roundup" : "single report"} with an incomplete answer stays unresolved and can recover`, async () => {
  const id = await report(composite ? "roundup" : "incomplete", composite); response = "missing"; await assert.rejects(groupArticle(id), /unusable output/);
  const [failed] = await sql`SELECT grouped_at,grouping_status,grouping_receipt_id FROM articles WHERE id=${id}`; assert.equal(failed!.grouped_at, null); assert.equal(failed!.grouping_status, "failed");
  assert.ok(failed!.grouping_receipt_id); assert.equal((await sql`SELECT 1 FROM fact_articles WHERE article_id=${id}`).length, 0); response = "complete"; const result = await groupArticle(id);
  assert.equal(result.verdict, composite ? "roundup" : "same-fact"); const [done] = await sql`SELECT grouped_at,grouping_status,grouping_receipt_id,grouping_error FROM articles WHERE id=${id}`;
  assert.equal(done!.grouping_status, "complete"); assert.ok(done!.grouped_at); assert.equal(done!.grouping_receipt_id, null); assert.equal(done!.grouping_error, null);
});
test("a native timeout fails its job with the receipt id, and the release wakes that same job", async () => {
  const id = await report("timeout"); const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    if (String(input).startsWith(provider.url)) throw new DOMException("request timed out", "TimeoutError"); return originalFetch(input, init);
  };
  let error: unknown; try { await groupArticle(id); } catch (thrown) { error = thrown; } finally { globalThis.fetch = originalFetch; } assert.match(String(error), /timed out/);
  const [failed] = await sql`SELECT grouping_status,grouping_receipt_id FROM articles WHERE id=${id}`; assert.equal(failed!.grouping_status, "failed"); assert.ok(failed!.grouping_receipt_id); const boss = await getBoss();
  const data = { articleId: id }; const jobId = await enqueue(QUEUES.group, data, { retryLimit: 0, singletonKey: id }); await boss.fetch(QUEUES.group); await boss.fail(QUEUES.group, jobId!, error as Error);
  await releaseReceipt(Number(failed!.grouping_receipt_id), { billed: false, note: "local fixture verified" }, "test"); await recoverStaleWork(); const jobs = await boss.fetch(QUEUES.group);
  assert.deepEqual(jobs.map((job) => [job.id, job.data]), [[jobId, data]]); assert.equal((await groupArticle(id)).verdict, "same-fact"); await boss.complete(QUEUES.group, jobs[0]!.id); await sweepUngrouped();
  assert.equal((await boss.fetch(QUEUES.group)).length, 0, "successful work is not repeatedly queued");
});
test("a lost pending grouping job is repaired once, but a terminal failure waits for recovery", async () => {
  const pending = await report("lost"); const failed = await report("terminal"); await sql`UPDATE articles SET created_at=now()-interval '5 minutes' WHERE id IN (${pending},${failed})`;
  await sql`UPDATE articles SET grouping_status='failed',grouping_error='requires review' WHERE id=${failed}`; assert.equal((await sweepUngrouped()).enqueued, 1); assert.equal((await sweepUngrouped()).enqueued, 0);
  const boss = await getBoss(); const jobs = await boss.fetch(QUEUES.group); assert.equal(jobs.length, 1); assert.equal((jobs[0]!.data as { articleId: string }).articleId, pending); await groupArticle(pending);
  await boss.complete(QUEUES.group, jobs[0]!.id); await detachFromFact(failed, "verified independent", "test"); const [manual] = await sql`SELECT grouping_status,grouping_error FROM articles WHERE id=${failed}`;
  assert.deepEqual({ ...manual }, { grouping_status: "complete", grouping_error: null });
});
for (const lateFailure of [false, true]) test(`an old grouping ${lateFailure ? "failure" : "answer"} cannot settle a changed material`, async () => {
  const suffix = lateFailure ? "revision-failure" : "revision-answer"; const id = await report(suffix); const asked = gate(); const release = gate(); const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    if (String(input).startsWith(provider.url)) {
      asked.open(); await release.promise; if (lateFailure) throw new DOMException("old request timed out", "TimeoutError");
    }
    return originalFetch(input, init);
  };
  const grouping = groupArticle(id); const rejected = assert.rejects(grouping);
  try {
    await asked.promise;
    await upsertMaterial({ sourceId, url: `https://example.org/group-${T}/${suffix}`, title: `Corrected material ${T}`, bodyText: "A different product and corrected report.", bodyStatus: "ok", via: "fetch", publishedAt: new Date() });
    release.open(); await rejected;
  } finally { release.open(); globalThis.fetch = originalFetch; }
  const [current] = await sql`SELECT revision,grouping_status,grouping_error,grouping_receipt_id,selection_adds_value FROM articles WHERE id=${id}`;
  assert.deepEqual({ ...current }, { revision: 2, grouping_status: "pending", grouping_error: null, grouping_receipt_id: null, selection_adds_value: null });
  assert.equal((await sql`SELECT 1 FROM fact_articles WHERE article_id=${id}`).length, 0);
});
for (const change of ["revision", "regroup"] as const) test(`${change} withdraws the old selected projection in the same transaction`, async () => {
  const suffix = `withdraw-${change}`; const id = await report(suffix); await groupArticle(id); assert.equal((await sql`SELECT selected FROM publications WHERE article_id=${id}`)[0]!.selected, true);
  if (change === "revision") {
    await upsertMaterial({ sourceId, url: `https://example.org/group-${T}/${suffix}`, title: `Changed original ${T}`, bodyText: "New corrected material.", bodyStatus: "ok", via: "fetch", publishedAt: new Date() }); } else {
    await sql.begin(tx => requestRegroup(id, `request-${T}`, tx));
  }
  const [current] = await sql`SELECT a.grouping_status,p.selected FROM articles a JOIN publications p ON p.article_id=a.id WHERE a.id=${id}`; assert.deepEqual({ ...current }, { grouping_status: "pending", selected: false });
});
});
// The story-digest evaluation (scripts/eval-story-digests.ts) is the check before a prompt change reaches every
// event, so two things are held: a case exported from an event is what the site itself sends (other reports,
describe("story-digest-eval", async () => {
const exec = promisify(execFile); const key = `digest-eval-${tag()}`; const now = new Date(); const at = (hours: number) => new Date(+now - hours * 3600_000);
after(async () => {
  await __noopAsync();
});
/** Runs the script against a provider stub; a refusal comes back as its exit code and output. */ async function run(args: string[], providerUrl: string) {
  const env: NodeJS.ProcessEnv = { ...process.env, MODEL_CALLS_ENABLED: "true" }; pointModels(providerUrl, ["deepseek-flash"], env);
  try {
    const { stdout, stderr } = await exec(process.execPath, ["scripts/eval-story-digests.ts", ...args], { cwd: REPO_ROOT, env, timeout: 30_000 }); return { code: 0, stdout, stderr }; } catch (error) {
    const failed = error as { code?: number; stdout?: string; stderr?: string }; return { code: failed.code ?? 1, stdout: failed.stdout ?? "", stderr: failed.stderr ?? "" };
  }
}
const scratch = () => mkdtempSync(path.join(tmpdir(), "story-digest-eval-"));
const answer = (title: string, digest: string, tokens: [number, number]) => ({
  id: "local", choices: [{ message: { content: JSON.stringify({ title, digest }) } }], usage: { prompt_tokens: tokens[0], completion_tokens: tokens[1] }, });
async function source(suffix: string, tier: string) {
  const id = `${key}-${suffix}`;
  await sql`INSERT INTO sources (id,name,kind,tier,participation_mode,config,first_party,next_fetch_at)
    VALUES (${id},${`来源 ${suffix}`},'rss',${tier},'editorial',${sql.json({})},${tier === "T1"},'2100-01-01')`;
  return id;
}
async function story(title: string) {
  const [s] = await sql<{ id: number; public_id: string }[]>`
    INSERT INTO stories (public_id,title,first_report_at,latest_at) VALUES (${randomUUID()},${title},${at(100)},${at(0)}) RETURNING id, public_id::text`;
  const [f] = await sql<{ id: number }[]>`INSERT INTO facts (public_id,story_id,title,subject,action,object,conditions)
    VALUES (${`f-${randomUUID()}`},${s!.id},${title},'Acme','发布','Atlas','仅限首批客户') RETURNING id`;
  return { id: Number(s!.id), publicId: s!.public_id, factId: Number(f!.id) };
}
async function report(sourceId: string, group: Awaited<ReturnType<typeof story>>, opts: { suffix: string; title: string; hours: number; role?: string; visibility?: string }) {
  const id = `${key}-${opts.suffix}`; const date = at(opts.hours);
  await sql`INSERT INTO articles (id,source_id,identity_key,url,title,timeline_at,discovered_at,published_at)
    VALUES (${id},${sourceId},${id},${`https://example.org/${id}`},${opts.title},${date},${date},${date})`;
  const [a] = await sql<{ id: number }[]>`INSERT INTO analyses (article_id,input_revision,origin,relevance,title_zh,summary_zh,score,selected,output)
    VALUES (${id},1,'rule','pass',${opts.title},${opts.title},70,true,
      ${sql.json({ fact: { evidence: `${opts.title} 原文`, conditions: [{ text: "仅限首批客户", quote: "first customers only" }] } })}) RETURNING id`;
  await sql`INSERT INTO publications (article_id,analysis_id,source_id,title,summary,url,channel,first_party,timeline_at,discovered_at,published_at,sort_at,
    story_id,fact_id,selected,eligible,visible_after,tags,body_mode,score,visibility)
    VALUES (${id},${a!.id},${sourceId},${opts.title},${`${opts.title} 的摘要`},${`https://example.org/${id}`},'news',true,${date},${date},${date},${date},
    ${group.id},${group.factId},true,true,${date},${[key]},'full',70,${opts.visibility ?? "public"})`;
  await sql`INSERT INTO fact_articles (fact_id,article_id,role,evidence) VALUES (${group.factId},${id},${opts.role ?? "report"},${`${opts.title} 的证据`})`; return id;
}
async function storyState(storyId: number) {
  const [row] = await sql<{ digest: string | null; version: number; versions: number }[]>`
    SELECT digest, version, (SELECT count(*) FROM story_digests WHERE story_id = s.id) AS versions FROM stories s WHERE id = ${storyId}`;
  return { ...row! };
}
test("a case exported from an event reaches the model exactly as the site's own digest request", async (t) => {
  const bodies: string[] = [];
  const provider = await stub((_hit, req) => {
    bodies.push(req.body); return answer("", "Acme 已向首批客户开放 Atlas 有限测试。", [100, 20]);
  });
  pointModels(provider.url, ["deepseek-flash"]); const dir = scratch();
  t.after(async () => {
    await provider.close(); rmSync(dir, { recursive: true, force: true });
  });
  const official = await source("official", "T1"); const media = await source("media", "T2"); const g = await story("Acme 发布 Atlas"); const first = await report(official, g, { suffix: "first", title: "Acme 发布 Atlas", hours: 30 });
  await report(media, g, { suffix: "B", title: "同一时刻的报道 B", hours: 10 }); await report(media, g, { suffix: "a", title: "同一时刻的报道 a", hours: 10 });
  await report(media, g, { suffix: "mention", title: "MENTION ONLY", hours: 5, role: "mention" }); await report(media, g, { suffix: "withdrawn", title: "WITHDRAWN REPORT", hours: 4, visibility: "withdrawn" });
  for (const step of ["first digest", "rewrite after a correction"] as const) {
    if (step === "rewrite after a correction") await sql`UPDATE publications SET summary = '已经更正的摘要' WHERE article_id = ${first}`; const snapshot = path.join(dir, `${step.replace(/\W+/g, "-")}.jsonl`); const before = await storyState(g.id);
    const exported = await run(["--stories", g.publicId.toUpperCase(), "--out", snapshot], provider.url); assert.equal(exported.code, 0, exported.stderr);
    assert.equal(bodies.length, step === "first digest" ? 0 : 2, `${step}: exporting calls no model`); assert.deepEqual(await storyState(g.id), before, `${step}: exporting writes nothing`);
    const [row] = parseDigestEvalJsonl(readFileSync(snapshot, "utf8")); assert.equal(row!.caseId, g.publicId); assert.equal(row!.reports.length, 3, `${step}: mentions and withdrawn reports are not evidence`);
    assert.equal(row!.inputMode, step === "first digest" ? "incremental" : "corrected"); assert.equal((await composeStoryDigest(g.id)).updated, true); const site = bodies.at(-1)!;
    assert.ok(step === "first digest" ? site.includes("【新】") : site.includes("经过更正") && site.includes("已经更正的摘要"), step); const evaluated = await run(["--cases", snapshot, "--out-dir", dir], provider.url);
    assert.equal(evaluated.code, 0, evaluated.stderr); assert.equal(bodies.at(-1), site, `${step}: model, system prompt, input and sampling are the site's, byte for byte`);
  }
});
const evalCase = (caseId: string, title: string) => ({
  caseId, story: { title, previousDigest: null }, inputMode: "incremental", knownArticleIds: [], reports: [{
    id: `${caseId}-r1`, publishedAt: "2026-09-01T09:00:00+08:00", source: "Acme", firstParty: true, title: `${title}的报道`, summary: "Acme 向首批客户开放 Atlas 有限测试。", fact: { id: 1, subject: "Acme", action: "开放", object: "Atlas", conditions: "仅限首批客户", evidence: "首批客户本月开始试用", structured: null }, }], });
test("nothing is sent when the calls exceed the limit or the candidate cannot be compared", async (t) => {
  const provider = await stub(() => answer("", "不应调用的综述文字。", [1, 1])); const dir = scratch();
  t.after(async () => {
    await provider.close(); rmSync(dir, { recursive: true, force: true });
  });
  const marker = tag();
  const write = (name: string, text: string) => {
    const file = path.join(dir, name); writeFileSync(file, text); return file;
  };
  const two = write("two.jsonl", [1, 2].map((n) => JSON.stringify(evalCase(`${marker}-${n}`, `事件 ${n}`))).join("\n"));
  const ten = write("ten.jsonl", Array.from({ length: 10 }, (_, n) => JSON.stringify(evalCase(`${marker}-ten-${n}`, `事件 ${n}`))).join("\n"));
  const candidate = write("candidate.md", "你是 {{siteName}} 的事件编辑。只输出 JSON：{\"title\": \"...\", \"digest\": \"...\"}\n"); const unknownValue = write("unknown.md", "你是 {{siteName}} 的事件编辑，服务 {{audience}}。\n");
  const same = path.join(dir, "same.md"); copyFileSync(path.join(REPO_ROOT, "industry/prompts/story-digest.md"), same); const over = await run(["--cases", two, "--system", candidate, "--max-calls", "3", "--out-dir", dir], provider.url);
  assert.notEqual(over.code, 0); assert.match(over.stdout + over.stderr, /\b4\b.*--max-calls 3/s); const overDefault = await run(["--cases", ten, "--system", candidate, "--out-dir", dir], provider.url); assert.notEqual(overDefault.code, 0);
  assert.match(overDefault.stdout + overDefault.stderr, /\b20\b.*--max-calls 18/s, "the default limit is 18 calls"); const unrendered = await run(["--cases", two, "--system", unknownValue, "--out-dir", dir], provider.url);
  assert.notEqual(unrendered.code, 0); assert.match(unrendered.stderr, /\{\{audience\}\}/); const identical = await run(["--cases", two, "--system", same, "--out-dir", dir], provider.url); assert.notEqual(identical.code, 0);
  assert.match(identical.stderr, /same as the site's prompt/); assert.equal(provider.hits(), 0); assert.deepEqual(readdirSync(dir).filter((name) => name.startsWith("story-digests-")), [], "no report for a run that did not start");
});
});
after(async () => { const queue = await import("@aihot/backend/jobs/queue"); const db = await import("@aihot/backend/db"); await queue.stopBoss(); await db.closeDb(); });
