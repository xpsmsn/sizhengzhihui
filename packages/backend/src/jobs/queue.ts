// AI生成
// Job queue on PostgreSQL (pg-boss). Every queue is declared here with the data its jobs carry and its
// retry policy: business code enqueues by name, the worker registers one handler per queue (jobs/*.ts),
// and both sides are checked against JobData, so a payload cannot drift between producer and consumer.
// A module declares its own queues (modules.ts ModuleQueue), typed by the queue in the same way.
import { PgBoss, type SendOptions, type WorkOptions } from "pg-boss";
import { config } from "../config.ts";
import { sql, type Db } from "../db.ts";
import { shutdownSignal } from "../lib/ids.ts";
import { logError } from "../lib/log-error.ts";
import { serverModules, type ModuleQueue } from "../modules.ts";
export { shutdownSignal } from "../lib/ids.ts";
let boss: PgBoss | null = null;
let starting: Promise<PgBoss> | null = null;
export interface JobData {
  "content.analyze": { articleId: string; attemptTag?: string };
  "content.extract-body": { articleId: string };
  "events.group": { articleId: string; signalOnly?: boolean };
  "events.digest": { storyId: number };
  "sources.fetch": { sourceId: string; force?: boolean };
  "notify.selected": { articleId: string; attempt?: number };
  "publication.republish-source": { sourceId: string };
  "media.prepare": { articleId: string } | { url: string; mode: string };
}
export type QueueName = keyof JobData;
export const QUEUES = {
  analyze: "content.analyze",
  extractBody: "content.extract-body",
  group: "events.group",
  digest: "events.digest",
  fetchSource: "sources.fetch",
  notifySelected: "notify.selected",
  republishSource: "publication.republish-source",
  prepareMedia: "media.prepare",
} as const satisfies Record<string, QueueName>;
export type QueueOptions = NonNullable<Parameters<PgBoss["createQueue"]>[1]>;
const QUEUE_OPTIONS: Record<QueueName, QueueOptions> = {
  [QUEUES.analyze]: { policy: "short", retryLimit: 4, retryDelay: 30, retryBackoff: true, expireInSeconds: 600 },
  [QUEUES.extractBody]: { policy: "short", retryLimit: 2, retryDelay: 120, expireInSeconds: 300 },
  [QUEUES.group]: { policy: "short", retryLimit: 4, retryDelay: 20, retryBackoff: true, expireInSeconds: 600 },
  [QUEUES.digest]: { policy: "short", retryLimit: 3, retryDelay: 60, retryBackoff: true, expireInSeconds: 900 },
  [QUEUES.fetchSource]: { policy: "short", retryLimit: 0, expireInSeconds: 600 },
  [QUEUES.notifySelected]: { policy: "short", retryLimit: 0, expireInSeconds: 300 },
  [QUEUES.republishSource]: { policy: "short", retryLimit: 2, retryDelay: 60, expireInSeconds: 3600 },
  [QUEUES.prepareMedia]: { policy: "short", retryLimit: 1, retryDelay: 120, expireInSeconds: 600 },
};
const ensured = new Set<string>();
export async function getBoss(): Promise<PgBoss> {
  if (boss) return boss;
  starting ??= (async () => {
    const b = new PgBoss({ connectionString: config.databaseUrl, max: 4, schema: "pgboss", application_name: "aihot-jobs" });
    b.on("error", (err) => console.error("[pg-boss]", logError(err)));
    try {
      await b.start();
      boss = b;
      return b;
    } catch (error) {
      await b.stop({ graceful: false }).catch((cleanup) => console.error("[pg-boss] startup cleanup", logError(cleanup)));
      throw error;
    } finally {
      starting = null;
    }
  })();
  return starting;
}
export const STOP_TIMEOUT_MS = 195_000;
export async function stopBoss(): Promise<void> {
  shutdownSignal.abort();
  if (boss) {
    const draining = boss;
    const started = performance.now();
    const report = (phase: "start" | "waiting" | "complete") => {
      const queues = new Map<string, { queue: string; count: number; oldestMs: number }>();
      const now = Date.now();
      for (const work of draining.getWipData({ includeInternal: true })) {
        if (!work.count) continue;
        const item = queues.get(work.name) ?? { queue: work.name, count: 0, oldestMs: 0 };
        item.count += work.count;
        item.oldestMs = Math.max(item.oldestMs, work.lastJobStartedOn === null ? 0 : Math.max(0, now - work.lastJobStartedOn));
        queues.set(work.name, item);
      }
      const jobs = [...queues.values()].sort((a, b) => a.queue.localeCompare(b.queue));
      console.log(JSON.stringify({ level: "info", msg: "queue drain", phase,
        elapsedMs: Math.round(performance.now() - started), count: jobs.reduce((sum, job) => sum + job.count, 0), jobs }));
    };
    report("start");
    const progress = setInterval(() => report("waiting"), 10_000);
    progress.unref();
    try {
      await draining.stop({ graceful: true, timeout: STOP_TIMEOUT_MS });
      report("complete");
    } finally {
      clearInterval(progress);
    }
  }
  boss = null;
  starting = null;
}
export async function ensureQueue(name: string, options: QueueOptions = QUEUE_OPTIONS[name as QueueName] ?? {}): Promise<void> {
  if (ensured.has(name)) return;
  const b = await getBoss();
  const existing = await b.getQueue(name);
  if (!existing) await b.createQueue(name, options);
  ensured.add(name);
}
function queueDb(tx: Db) {
  return { executeSql: async (text: string, values?: unknown[]) => ({ rows: await tx.unsafe(text, (values ?? []) as never[]) }) };
}
export async function enqueue<Q extends QueueName>(name: Q, data: JobData[Q], options: SendOptions = {}, tx?: Db): Promise<string | null> {
  await ensureQueue(name);
  const b = await getBoss();
  return b.send(name, data, tx ? { ...options, db: queueDb(tx) } : options);
}
export async function enqueueOn<T extends object>(queue: ModuleQueue<T>, data: T, options: SendOptions = {}, tx?: Db): Promise<string | null> {
  await ensureQueue(queue.name, queue.options);
  const b = await getBoss();
  return b.send(queue.name, data, tx ? { ...options, db: queueDb(tx) } : options);
}
export async function retryReleasedReceiptJobs(): Promise<number> {
  const b = await getBoss();
  return sql.begin(async (tx) => {
    const jobs = await tx<{ id: string; name: string }[]>`
      SELECT j.id, j.name FROM pgboss.job j
      WHERE j.state = 'failed'
        AND EXISTS (SELECT 1 FROM audit_log a WHERE a.action = 'receipt.release'
                    AND a.subject = 'receipt:' || (j.output->>'receiptId') AND a.created_at > j.started_on)
      ORDER BY j.completed_on LIMIT 200 FOR UPDATE OF j SKIP LOCKED`;
    for (const job of jobs) await b.retry(job.name, job.id, { db: queueDb(tx) });
    return jobs.length;
  });
}
export async function work<Q extends QueueName>(boss: PgBoss, name: Q, options: WorkOptions, handler: (data: JobData[Q]) => Promise<unknown>): Promise<void> {
  await ensureQueue(name);
  await boss.work<JobData[Q]>(name, options, async ([job]) => (job ? handler(job.data) : undefined));
}
export async function workModuleQueues(boss: PgBoss): Promise<void> {
  for (const queue of serverModules().flatMap((m) => m.queues ?? [])) {
    await ensureQueue(queue.name, queue.options);
    await boss.work(queue.name, { ...queue.worker, perJobResults: true }, async (jobs) => { const output = await queue.run(jobs.map(job => job.data) as never[]); return jobs.map(job => ({ id: job.id, status: "completed" as const, output })); });
  }
}
export async function recordRun<T>(job: string, fn: () => Promise<T>): Promise<T> {
  const [row] = await sql<{ id: number }[]>`INSERT INTO job_runs (job) VALUES (${job}) RETURNING id`;
  try {
    const result = await fn();
    const detail = result && typeof result === "object" ? result : { result };
    await sql`UPDATE job_runs SET status = 'ok', finished_at = now(), detail = ${sql.json(detail as never)} WHERE id = ${row!.id}`;
    return result;
  } catch (error) {
    await sql`UPDATE job_runs SET status = 'failed', finished_at = now(), error = ${String(error).slice(0, 4000)} WHERE id = ${row!.id}`;
    throw error;
  }
}
