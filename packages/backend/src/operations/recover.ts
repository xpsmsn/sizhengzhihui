// AI生成
// In-doubt work. A stopped process leaves "pending" receipts and deliveries: they become
// "unknown" and are never re-sent on their own. An unknown receipt is released once automatically after
// half an hour without checking the provider's bill, so a lost answer costs at most one repeat; one that
// turns unknown again waits for the admin, who checks the bill and releases it with a note. A released
// receipt lets its request call again, and an article that stopped on it goes back to processing.
const AUTO_RELEASE_AFTER_MS = 30 * 60_000;
export const AUTO_RELEASE_NOTE = "自动放行：结果未知超过 30 分钟，未核对是否计费";
async function release(id: number, error: string, actor: string, note: string, billed: boolean | null) {
  return sql.begin(async (tx) => {
    const receipt = await releaseUnknownReceipt(tx, id, error);
    if (!receipt) return null;
    const requeued = await resumeAfterRelease(receipt, tx);
    await audit(actor, "receipt.release", `receipt:${id}`, note, { status: "unknown" }, { status: "failed", billed, requeued }, { db: tx });
    return { id, status: "failed", subject: receipt.subject, purpose: receipt.purpose, requeued };
  });
}
export async function releaseReceipt(id: number, input: { billed: boolean; note: string }, actor: string) {
  if (!input.note?.trim()) throw new Error("note is required");
  const [row] = await sql<{ status: string }[]>`SELECT status FROM receipts WHERE id = ${id}`;
  if (!row) return null;
  if (row.status !== "unknown") throw new Conflict("只有结果未知的回执需要人工核对");
  const error = `人工核对：${input.billed ? "供应商已计费但结果未取回" : "供应商未计费"}。${input.note}`;
  return release(id, error, actor, input.note, input.billed);
}
export async function autoReleaseUnknownReceipts(now = Date.now()) {
  const rows = await sql<{ id: number }[]>`
    SELECT r.id FROM receipts r
    WHERE r.status = 'unknown' AND r.updated_at < ${new Date(now - AUTO_RELEASE_AFTER_MS)}
      AND NOT EXISTS (SELECT 1 FROM receipt_attempts a WHERE a.receipt_id = r.id AND a.error LIKE ${AUTO_RELEASE_NOTE + "%"})
    ORDER BY r.id LIMIT 200`;
  let released = 0;
  let requeued = 0;
  for (const r of rows) {
    const done = await release(r.id, AUTO_RELEASE_NOTE, "ops.recover", "结果未知，自动放行一次", null);
    if (done) released += 1;
    if (done?.requeued) requeued += 1;
  }
  return { released, requeued };
}
export async function recoverStaleWork() {
  return { receipts: await markStalePendingReceipts(), released: await autoReleaseUnknownReceipts(), jobs: await retryReleasedReceiptJobs(), grouping: await sweepUngrouped(), deliveries: await markStaleDeliveries() };
}
// AI生成
// Selected candidates waiting for a news identity: one reader-impact view for alerts and the admin.
export const GROUPING_WARN_AFTER_MS = 10 * 60_000;
type WaitingNews = Omit<BeforeJson<AdminRuns>["grouping"]["items"][number], "since"> & { since: Date };
export async function waitingSelectedNews(): Promise<WaitingNews[]> {
  const rows = await sql<Array<Omit<WaitingNews, "recovery"> & { running: boolean; receipt_status: string | null; released: boolean }>>`
    SELECT p.article_id AS "articleId", p.title,
           -- Waiting since it became a candidate, its last revision or an admin's regroup request (requestRegroup's job).
           greatest(coalesce(p.selected_ready_at, p.discovered_at), revision.created_at,
                    (SELECT max(j.created_on) FROM pgboss.job j WHERE j.name = 'events.group' AND j.data->>'articleId' = a.id
                       AND j.singleton_key LIKE 'manual:group:%')) AS since,
           a.grouping_status = 'failed' AS failed, a.grouping_receipt_id AS "receiptId", a.grouping_error AS error,
           r.status AS receipt_status,
           EXISTS (SELECT 1 FROM pgboss.job j WHERE j.name = 'events.group' AND j.state IN ('created', 'retry', 'active')
                   AND j.data->>'articleId' = a.id) AS running,
           EXISTS (SELECT 1 FROM receipt_attempts attempt WHERE attempt.receipt_id = r.id
                   AND attempt.error LIKE ${AUTO_RELEASE_NOTE + "%"}) AS released
    FROM publications p JOIN articles a ON a.id = p.article_id LEFT JOIN receipts r ON r.id = a.grouping_receipt_id
    LEFT JOIN article_revisions revision ON revision.article_id = a.id AND revision.revision = a.revision
    WHERE p.selection_candidate AND p.eligible AND p.visibility = 'public' AND a.grouping_status <> 'complete'
    ORDER BY since, p.article_id`;
  return rows.map(({ running, receipt_status, released, ...row }) => ({
    ...row,
    recovery: receipt_status === "unknown" ? (released ? "manual" : "receipt")
      : !row.failed || running || receipt_status === "pending" ? "automatic" : "manual",
  }));
}
export function groupingOverview(items: WaitingNews[], now = Date.now()): BeforeJson<AdminRuns>["grouping"] {
  return { waiting: items.length, needsAttention: items.filter((item) => now - item.since.getTime() >= GROUPING_WARN_AFTER_MS).length, items: items.slice(0, 30), };
}
// AI生成
// Process heartbeats for the runs view and the watchdog: one settings row per process role.
const startedAt = new Date().toISOString();
export type Heartbeat = { pid: number; host: string; release: string; startedAt: string; at: string; };
async function beat(role: string) {
  const value: Heartbeat = { pid: process.pid, host: hostname(), release: process.env.AIHOT_RELEASE ?? "dev", startedAt, at: new Date().toISOString() };
  await sql`INSERT INTO settings (key, value, updated_by) VALUES (${`heartbeat.${role}`}, ${sql.json(value)}, ${role})
            ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`;
}
export function startHeartbeat(role: string): NodeJS.Timeout {
  void beat(role).catch(() => {});
  const timer = setInterval(() => void beat(role).catch(() => {}), 60_000);
  timer.unref();
  return timer;
}
import { Conflict, audit } from "../audit.ts";
import { sql } from "../db.ts";
import { resumeAfterRelease } from "../jobs/content.ts";
import { sweepUngrouped } from "../jobs/register.ts";
import { retryReleasedReceiptJobs } from "../jobs/queue.ts";
import { markStaleDeliveries } from "../notify/deliver.ts";
import { markStalePendingReceipts, releaseUnknownReceipt } from "../providers/receipts.ts";
import type { AdminRuns, BeforeJson } from "@aihot/contracts/admin";
import { hostname } from "node:os";
