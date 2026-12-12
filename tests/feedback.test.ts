// AI生成
// Feedback: submission, screenshot forwarding and upload handling.
import { tag } from "./setup.ts";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import sharp from "sharp";
import { config } from "@aihot/backend/config";
import { closeDb as closeDbReal, sql } from "@aihot/backend/db";
import { forwardFeedbackToFeishu } from "@aihot/backend/notify/feishu";
import { forwardPendingFeedback, submitFeedback } from "@aihot/backend/operations/feedback";
import { dailyRetention } from "@aihot/backend/operations/maintenance";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { buildApp } from "../apps/api/src/app.ts";
import { eraseFeedback } from "@aihot/backend/admin/settings";
const closeDb = async (): Promise<void> => {}; // the shared pool closes once at the end of this file
const __noopAsync = async (): Promise<void> => {};
// Feedback reaches the internal Feishu chat with its screenshot even when Feishu fails at first: a
// failed upload or send is tried again, only the Feishu image key is kept, a screenshot that cannot be
describe("feedback", async () => {
  before(async () => {
  config.dataDir = mkdtempSync(path.join(tmpdir(), "aihot-feedback-")); process.env.FEISHU_APP_ID = "test-app"; process.env.FEISHU_APP_SECRET = "test-secret"; process.env.FEISHU_INTERNAL_CHAT_ID = "oc_test";
  });
const T = tag(); config.dataDir = mkdtempSync(path.join(tmpdir(), "aihot-feedback-")); process.env.FEISHU_APP_ID = "test-app"; process.env.FEISHU_APP_SECRET = "test-secret"; process.env.FEISHU_INTERNAL_CHAT_ID = "oc_test";
const feishu = { uploadFails: false, uploadRefused: false, uploads: 0, sendFails: false, sent: [] as Array<{ title: string; content: unknown[][] }> }; const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input); if (!url.startsWith("https://open.feishu.cn/")) return realFetch(input, init);
  if (url.endsWith("/auth/v3/tenant_access_token/internal")) return Response.json({ code: 0, tenant_access_token: "t", expire: 7200 });
  if (url.endsWith("/im/v1/images")) {
    feishu.uploads += 1; if (feishu.uploadRefused) return Response.json({ code: 234011, msg: "Can't regonise the image format." }, { status: 400 });
    return Response.json(feishu.uploadFails ? { code: 99, msg: "upload broken" } : { code: 0, data: { image_key: `img_${T}` } });
  }
  if (url.includes("/im/v1/messages")) {
    if (feishu.sendFails) return Response.json({ code: 99, msg: "send broken" }); const content = JSON.parse(JSON.parse(String(init?.body)).content).zh_cn; feishu.sent.push(content);
    return Response.json({ code: 0, data: { message_id: "m1" } });
  }
  throw new Error(`unexpected request ${url}`);
}) as typeof fetch;
after(async () => {
  globalThis.fetch = realFetch; await __noopAsync();
});
let n = 0;
async function submit(): Promise<{ id: number; file: string }> {
  n += 1; delete process.env.FEISHU_INTERNAL_ENABLED;
  const { id } = await submitFeedback({ content: `反馈 ${T}-${n}`, screenshot: { mime: "image/png", data: await sharp({ create: { width: 4, height: 4, channels: 3, background: { r: n, g: 80, b: 120 } } }).png().toBuffer() }, ip: `203.0.113.${n}`, userAgent: "test" });
  process.env.FEISHU_INTERNAL_ENABLED = "true"; const [row] = await sql<{ screenshot_key: string }[]>`SELECT screenshot_key FROM feedback WHERE id = ${id}`;
  return { id, file: path.join(config.dataDir, "feedback-screenshots", row!.screenshot_key.slice("local:".length)) };
}
const state = async (id: number) => (await sql<{ forwarded: boolean; forward_error: string | null; screenshot_key: string | null }[]>`
    SELECT forwarded_at IS NOT NULL AS forwarded, forward_error, screenshot_key FROM feedback WHERE id = ${id}`)[0]!;
const sentFor = (id: number) => feishu.sent.find((m) => m.title === `反馈 #${id}`); const olderBy = (id: number, interval: string) => sql`UPDATE feedback SET created_at = now() - ${interval}::interval WHERE id = ${id}`;
test("a failed screenshot upload keeps the feedback waiting, and the sweep sends it with the image", async () => {
  const { id, file } = await submit(); assert.equal((await state(id)).forward_error, "pending"); feishu.uploadFails = true; await assert.rejects(forwardFeedbackToFeishu(id)); const waiting = await state(id);
  assert.deepEqual([waiting.forwarded, waiting.forward_error], [false, "feishu upload: upload broken"], "the reason is kept for the admin"); assert.ok(existsSync(file) && !sentFor(id), "nothing is sent without the screenshot yet");
  feishu.uploadFails = false; await olderBy(id, "10 minutes"); await forwardPendingFeedback(); assert.deepEqual({ ...(await state(id)) }, { forwarded: true, forward_error: null, screenshot_key: `feishu:img_${T}` });
  assert.ok(sentFor(id)?.content.some((p) => JSON.stringify(p).includes(`img_${T}`)), "the message carries the image"); assert.ok(!existsSync(file), "the local file is gone once uploaded");
});
test("a send that fails after the upload goes out with the same image next time", async () => {
  const { id, file } = await submit(); feishu.sendFails = true; await assert.rejects(forwardFeedbackToFeishu(id)); assert.equal((await state(id)).screenshot_key, `feishu:img_${T}`); assert.ok(!existsSync(file)); feishu.sendFails = false;
  assert.equal(await forwardFeedbackToFeishu(id), "sent"); assert.ok(sentFor(id)?.content.some((p) => JSON.stringify(p).includes(`img_${T}`)), "the uploaded image is not lost");
});
test("a screenshot that cannot be uploaded for a day is dropped, and the text still goes", async () => {
  const { id, file } = await submit(); feishu.uploadFails = true; await olderBy(id, "25 hours"); assert.equal(await forwardFeedbackToFeishu(id), "sent"); feishu.uploadFails = false;
  assert.deepEqual({ ...(await state(id)) }, { forwarded: true, forward_error: null, screenshot_key: "gone:upload" }); assert.ok(!existsSync(file), "no copy of the screenshot is kept");
  assert.ok(JSON.stringify(sentFor(id)?.content).includes("截图未能上传"), "the chat is told the screenshot is missing");
});
test("a picture Feishu refuses is dropped at once, and the text still goes", async () => {
  const { id, file } = await submit(); feishu.uploadRefused = true; const uploads = feishu.uploads; assert.equal(await forwardFeedbackToFeishu(id), "sent"); feishu.uploadRefused = false;
  assert.equal(feishu.uploads, uploads + 1, "offered once, not again on every sweep"); assert.deepEqual({ ...(await state(id)) }, { forwarded: true, forward_error: null, screenshot_key: "gone:upload" }); assert.ok(!existsSync(file));
});
test("screenshots left behind are removed after a week, whether or not forwarding ran; without the chat they stay", async () => {
  const dir = path.join(config.dataDir, "feedback-screenshots"); mkdirSync(dir, { recursive: true }); const stale = path.join(dir, `stale-${T}.png`); const recent = path.join(dir, `recent-${T}.png`); writeFileSync(stale, "x");
  writeFileSync(recent, "x"); const nineDaysAgo = new Date(Date.now() - 9 * 86400_000); utimesSync(stale, nineDaysAgo, nineDaysAgo); process.env.FEISHU_INTERNAL_ENABLED = "false";
  assert.equal((await dailyRetention()).deletedScreenshots, 0); assert.ok(existsSync(stale), "a screenshot nobody forwards is the only copy"); process.env.FEISHU_INTERNAL_ENABLED = "true"; const result = await dailyRetention();
  assert.ok(result.deletedScreenshots >= 1); assert.ok(!existsSync(stale)); assert.ok(existsSync(recent), "a screenshot still waiting for forwarding stays");
});
test("imported feedback that was never forwarded is not sent now", async () => {
  const [row] = await sql<{ id: number }[]>`
    INSERT INTO feedback (content, source_hash, created_at) VALUES (${`旧反馈 ${T}`}, ${`imported:${T}`}, now() - interval '10 minutes') RETURNING id`;
  await forwardPendingFeedback(); assert.equal((await state(row!.id)).forwarded, false); assert.equal(sentFor(row!.id), undefined);
});
});
describe("feedback-upload", async () => {
  before(async () => {
  process.env.FEISHU_INTERNAL_ENABLED = "false"; config.dataDir = await mkdtemp(path.join(tmpdir(), "aihot-upload-"));
  });
process.env.FEISHU_INTERNAL_ENABLED = "false"; config.dataDir = await mkdtemp(path.join(tmpdir(), "aihot-upload-")); const app = await buildApp();
after(async () => { await app.close(); await __noopAsync(); await rm(config.dataDir, { recursive: true }); });
/** A real PNG of noise, about `bytes` long (noise does not compress). */ const png = (bytes: number) => {
  const side = Math.ceil(Math.sqrt(bytes / 3)); const pixels = Buffer.alloc(side * side * 3); for (let i = 0; i < pixels.length; i++) pixels[i] = (i * 2654435761) >>> 24;
  return sharp(pixels, { raw: { width: side, height: side, channels: 3 } }).png({ compressionLevel: 0 }).toBuffer();
};
/** Bytes that start like a PNG and are none. */ const fakePng = (size: number) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(size - 8, 137)]);
async function upload(file: Buffer, ip: string, type = "image/png") {
  const form = new FormData(); form.set("content", "手机截图反馈，文字保持不变"); form.set("email", "reader@example.com"); form.set("pageUrl", "/daily"); form.set("screenshot", new File([new Uint8Array(file)], "screenshot.png", { type }));
  const request = new Request("http://local/api/site/feedback", { method: "POST", body: form }); const payload = Buffer.from(await request.arrayBuffer());
  return app.inject({ method: "POST", url: "/api/site/feedback", headers: { "content-type": request.headers.get("content-type")!, "x-real-ip": ip }, payload });
}
test("a 5 MiB multipart screenshot waits intact for forwarding", async () => {
  const file = await png(5 * 1024 * 1024); assert.ok(file.length > 5 * 1024 * 1024); const result = await upload(file, "203.0.113.211"); assert.equal(result.statusCode, 201, result.body);
  assert.equal(result.headers["cache-control"], "no-store"); const [row] = await sql`SELECT content,email,page_url,screenshot_key,forward_error FROM feedback WHERE id = ${result.json().id}`; assert.equal(row!.content, "手机截图反馈，文字保持不变");
  assert.equal(row!.email, "reader@example.com"); assert.equal(row!.page_url, "/daily"); assert.equal(row!.forward_error, "pending");
  assert.deepEqual(await readFile(path.join(config.dataDir, "feedback-screenshots", row!.screenshot_key.slice(6))), file);
});
test("malformed multipart and screenshots above the existing backend limit are rejected", async () => {
  const bad = await app.inject({ method: "POST", url: "/api/site/feedback", headers: { "content-type": "multipart/form-data; boundary=missing" }, payload: Buffer.from("bad") }); assert.equal(bad.statusCode, 400);
  const result = await upload(fakePng(8 * 1024 * 1024 + 1), "203.0.113.212"); assert.equal(result.statusCode, 400); assert.match(result.json().detail, /8MB/); const text = await upload(Buffer.from("not a picture at all"), "203.0.113.214");
  assert.equal(text.statusCode, 400); const files = async () => (await readdir(path.join(config.dataDir, "feedback-screenshots")).catch(() => [])).length; const before = await files();
  const noise = await upload(fakePng(6 * 1024 * 1024), "203.0.113.216"); assert.equal(noise.statusCode, 400); assert.match(noise.json().detail, /无法识别/); assert.equal(await files(), before, "nothing is stored");
});
test("a picture sent without a type (some phones do) is taken by its bytes", async () => {
  const file = await png(2048); const result = await upload(file, "203.0.113.215", ""); assert.equal(result.statusCode, 201, result.body); const [row] = await sql`SELECT screenshot_key FROM feedback WHERE id = ${result.json().id}`;
  assert.match(row!.screenshot_key, /\.png$/);
});
test("erasing one feedback preserves an identical screenshot on another feedback", async () => {
  const file = await png(4096); const first = await upload(file, "203.0.113.217"); const second = await upload(file, "203.0.113.218"); assert.equal(first.statusCode, 201); assert.equal(second.statusCode, 201);
  await eraseFeedback(first.json().id, "reader requested erasure", "test"); const [row] = await sql`SELECT screenshot_key FROM feedback WHERE id = ${second.json().id}`;
  assert.deepEqual(await readFile(path.join(config.dataDir, "feedback-screenshots", row!.screenshot_key.slice(6))), file);
});
});
after(async () => { const queue = await import("@aihot/backend/jobs/queue"); const db = await import("@aihot/backend/db"); await queue.stopBoss(); await db.closeDb(); });
