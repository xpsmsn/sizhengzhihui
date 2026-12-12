// AI生成
// Job registration: one handler per queue. Wired by the worker at startup.
// AI生成
// Event jobs: serial grouping, debounced digests.
export async function registerEventJobs(boss: PgBoss) {
  await work(boss, QUEUES.group, { localConcurrency: 1, pollingIntervalSeconds: 0.5 }, async ({ articleId, signalOnly }) => {
    if (signalOnly && !(await settleNonEditorial(articleId)).group) return { verdict: "skipped" };
    const result = await groupArticle(articleId, { signalOnly });
    if (result.storyId && !result.verdict.startsWith("signal")) {
      await enqueue(QUEUES.digest, { storyId: result.storyId }, { singletonKey: `story:${result.storyId}`, startAfter: 60 });
    }
    return result;
  });
  await work(boss, QUEUES.digest, { localConcurrency: 3, pollingIntervalSeconds: 5 }, ({ storyId }) => composeStoryDigest(storyId));
}
export async function sweepUngrouped(): Promise<{ enqueued: number }> {
  await ensureQueue(QUEUES.group);
  return sql.begin(async (tx) => {
    const rows = await tx<{ id: string }[]>`
      SELECT a.id FROM articles a JOIN sources s ON s.id = a.source_id
      WHERE a.grouping_status = 'pending' AND a.created_at < now() - interval '3 minutes'
        AND s.participation_mode = 'editorial' AND a.processing_state = 'analyzed' AND EXISTS (
          SELECT 1 FROM analyses an WHERE an.article_id = a.id AND an.input_revision = a.revision AND an.relevance = 'pass')
        AND NOT EXISTS (SELECT 1 FROM pgboss.job j WHERE j.name = ${QUEUES.group}
          AND j.data->>'articleId' = a.id AND j.state IN ('created', 'active', 'retry'))
      ORDER BY a.created_at LIMIT 100 FOR UPDATE OF a SKIP LOCKED`;
    let enqueued = 0;
    for (const row of rows) {
      if (await enqueue(QUEUES.group, { articleId: row.id }, { singletonKey: row.id }, tx)) enqueued += 1;
    }
    return { enqueued };
  });
}
// AI生成
// Content pushes: newly selected items, and the images they need prepared first.
const MAX_RETRIES = 6;
export async function registerNotifyJobs(boss: PgBoss) {
  await work(boss, QUEUES.notifySelected, { localConcurrency: 1, pollingIntervalSeconds: 5 }, async ({ articleId, attempt = 0 }) => {
    if (!attempt) await warmShareImage(articleId);
    const outcome = await pushSelected(articleId);
    if (outcome.status === "retry" && attempt < MAX_RETRIES) {
      await enqueue(QUEUES.notifySelected, { articleId, attempt: attempt + 1 }, { startAfter: outcome.after });
    }
    return outcome;
  });
  await work(boss, QUEUES.prepareMedia, { localConcurrency: 1, pollingIntervalSeconds: 5 }, async (data) =>
    "articleId" in data ? prepareArticleMedia(data.articleId) : { animatedSaved: await convertAnimated(data.url, data.mode) });
}
// AI生成
// Publication jobs: re-deriving a whole source after an admin change.
export const republishKey = (sourceId: string) => `republish.source:${sourceId}`;
async function progress(sourceId: string, value: Record<string, unknown>) {
  await sql`INSERT INTO settings (key, value, updated_by) VALUES (${republishKey(sourceId)}, ${sql.json(value as never)}, 'worker')
            ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`;
}
export async function registerPublicationJobs(boss: PgBoss) {
  await work(boss, QUEUES.republishSource, { localConcurrency: 1, pollingIntervalSeconds: 2 }, async ({ sourceId }) => {
    const startedAt = new Date().toISOString();
    await progress(sourceId, { status: "running", done: 0, total: null, startedAt });
    const result = await republishSource(sourceId, (done, total) => progress(sourceId, { status: "running", done, total, startedAt }));
    if (result.reduced > 0) {
      await computeHotRanking();
    }
    if (result.total > 0) await emit("sourceRepublished", { sourceId });
    await progress(sourceId, { status: "done", ...result, startedAt, finishedAt: new Date().toISOString() });
    return result;
  });
}
// AI生成
// Collection jobs: per-source fetch runs and body extraction before analysis.
export async function registerSourceJobs(boss: PgBoss) {
  await work(boss, QUEUES.fetchSource, { localConcurrency: 8, pollingIntervalSeconds: 2 }, ({ sourceId, force }) => collectSource(sourceId, { force }));
  await registerExtractionJobs(boss);
}
import { PgBoss } from "pg-boss";
import { groupArticle } from "../events/group.ts";
import { composeStoryDigest } from "../events/consolidate.ts";
import { registerExtractionJobs, settleNonEditorial } from "./content.ts";
import { QUEUES, enqueue, ensureQueue, work } from "./queue.ts";
import { sql } from "../db.ts";
import { pushSelected } from "../notify/deliver.ts";
import { convertAnimated, prepareArticleMedia, warmShareImage } from "../media/images.ts";
import { republishSource } from "../publication/publish.ts";
import { computeHotRanking } from "../events/hot.ts";
import { emit } from "../modules.ts";
import { collectSource } from "../sources/collect.ts";
