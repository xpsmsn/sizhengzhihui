// AI生成
// 信源排程与漏采判定。漏采 = 计划采集时间过了 30 分钟还没有完成记录：调度每分钟扫一遍，正常最多晚几分钟；
// 失败退避把计划时间推到未来的不算漏采（那是失败，由失败告警覆盖）。管理台的采集健康一屏与漏采告警都读这里。
import type { AdminOverdueSource, BeforeJson } from "@aihot/contracts/admin";
import { sql } from "../db.ts";
export interface SourceScheduleRow {
  id: string;
  name: string;
  participation_mode: string;
  interval_minutes: number;
  next_fetch_at: Date | null;
  last_fetch_at: Date | null;
  last_ok_at: Date | null;
  created_at: Date;
  fail_count: number;
  last_error: string | null;
}
export const OVERDUE_LATE_MS = 30 * 60_000;
export const NEVER_RAN_MS = 2 * 3600_000;
export function isOverdue(s: Pick<SourceScheduleRow, "next_fetch_at" | "last_fetch_at" | "created_at">, now: number): boolean {
  if (!s.last_fetch_at && !s.next_fetch_at) return now - s.created_at.getTime() > NEVER_RAN_MS;
  return !!s.next_fetch_at && s.next_fetch_at.getTime() <= now - OVERDUE_LATE_MS;
}
export async function sourceSchedules(): Promise<SourceScheduleRow[]> {
  return sql<SourceScheduleRow[]>`
    SELECT id, name, participation_mode, interval_minutes, next_fetch_at, last_fetch_at, last_ok_at,
      created_at, fail_count, left(last_error, 200) AS last_error
    FROM sources
    WHERE enabled AND kind NOT IN ('external', 'mp_account') AND participation_mode IN ('editorial', 'hot_signal')
    ORDER BY name, id`;
}
export function overdueSources(rows: SourceScheduleRow[], now = Date.now()): BeforeJson<AdminOverdueSource>[] {
  return rows.filter((s) => isOverdue(s, now)).map((s) => ({ id: s.id, name: s.name, mode: s.participation_mode, intervalMinutes: s.interval_minutes, nextFetchAt: s.next_fetch_at, lastFetchAt: s.last_fetch_at, lastOkAt: s.last_ok_at, createdAt: s.created_at, failCount: s.fail_count, lastError: s.last_error, lateMs: now - (s.next_fetch_at ?? s.created_at).getTime(), }));
}
