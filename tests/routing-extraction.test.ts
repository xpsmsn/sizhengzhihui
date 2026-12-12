// AI生成
// Routing decisions: model vision routing and video extraction routing.
import assert from "node:assert/strict";
import { after, describe, test } from "node:test";
import { closeDb as closeDbReal, sql } from "@aihot/backend/db";
import { modelsOverview, switchModel } from "@aihot/backend/admin/models";
import { CAPABILITIES, capabilityAcceptsModel, invalidateModelCache, modelFor, modelSupportsVision } from "@aihot/backend/editorial/models";
import { MODELS } from "@aihot/backend/providers/llm";
import { tag } from "./setup.ts";
import { upsertMaterial } from "@aihot/backend/content/materials";
import { queueProcessing } from "@aihot/backend/jobs/content";
import { QUEUES } from "@aihot/backend/jobs/queue";
const closeDb = async (): Promise<void> => {}; // the shared pool closes once at the end of this file
const __noopAsync = async (): Promise<void> => {};
// Which models a step may use (admin) and whether it is sent an image (runtime) read the same flag.
describe("model-vision-routing", async () => {
after(async () => {
  await sql`DELETE FROM settings WHERE key = 'models.understand'`; invalidateModelCache(); await __noopAsync();
});
test("every step takes a model that reads images; only a step that needs images refuses a text model", async () => {
  const understand = CAPABILITIES.understand; assert.equal(capabilityAcceptsModel(understand, MODELS["glm-5.3-flash"]!), true); assert.equal(capabilityAcceptsModel(understand, MODELS["qwen3-vl-flash"]!), true);
  assert.equal(capabilityAcceptsModel(understand, MODELS["deepseek-flash"]!), true); assert.equal(capabilityAcceptsModel(CAPABILITIES.score, MODELS["qwen3-vl-flash"]!), true);
  assert.equal(capabilityAcceptsModel({ ...understand, vision: true }, MODELS["deepseek-flash"]!), false); await switchModel("understand", "qwen3-vl-flash", "vision routing test", "test");
  assert.equal(await modelFor("understand"), "qwen3-vl-flash"); await switchModel("understand", "deepseek-flash", "text routing test", "test"); assert.equal(await modelFor("understand"), "deepseek-flash");
  const overview = await modelsOverview(1); assert.equal(overview.capabilities.find((capability) => capability.key === "understand")?.vision, false);
});
test("runtime image attachment is explicit rather than probing presets with unspecified vision support", () => {
  assert.equal(modelSupportsVision("qwen3-vl-flash"), true); assert.equal(modelSupportsVision("glm-5.3-flash"), true); assert.equal(modelSupportsVision("qwen3.8-flash"), false);
  assert.equal(modelSupportsVision("default"), process.env.LLM_VISION === "true");
});
});
// An explicit full-text preference or the web-list kind must not bypass the video-page exclusion.
describe("video-extraction-routing", async () => {
const T = tag(); after(async () => { await __noopAsync(); await __noopAsync(); });
test("RSS and web entries that point to videos skip body extraction even when full text was requested", async () => {
  for (const [kind, requested] of [["rss", false], ["rss", true], ["web_list", false]] as const) {
    const sourceId = `video-routing-${kind}-${requested}-${T}`;
    await sql`INSERT INTO sources(id,name,kind,config,tier,participation_mode) VALUES (${sourceId},'Video routing',${kind},${sql.json({ fetchPublicContent: requested })},'T1','editorial')`;
    const url = `https://www.youtube.com/watch?v=${kind}${requested}${T}`;
    const { articleId } = await upsertMaterial({ sourceId, url, title: "A video announcement", excerpt: "A publisher-supplied description.", bodyStatus: "pending", via: "fetch" }); const jobId = await queueProcessing(articleId);
    const [job] = await sql<{ name: string }[]>`SELECT name FROM pgboss.job WHERE id=${jobId!}`; assert.equal(job!.name, QUEUES.analyze, `${kind} ${requested}`);
  }
});
});
after(async () => { const queue = await import("@aihot/backend/jobs/queue"); const db = await import("@aihot/backend/db"); await queue.stopBoss(); await db.closeDb(); });
