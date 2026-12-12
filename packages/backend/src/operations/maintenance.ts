// AI生成
// Scheduled maintenance: data retention, IndexNow submission and the weekly source health report.
import path from "node:path";
// AI生成
// Daily housekeeping: expired leases, old run history, feedback screenshots left behind and derived caches,
// and the site's modules' own periods (their server.ts retention).
async function removeOlderThan(dir: string, maxAgeMs: number, now: number): Promise<number> {
  let removed = 0;
  const walk = async (d: string): Promise<void> => {
    const entries = await readdir(d, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) {
        await walk(p);
        continue;
      }
      const info = await stat(p).catch(() => null);
      if (info && now - info.mtimeMs > maxAgeMs) {
        await unlink(p).catch(() => {});
        removed += 1;
      }
    }
  };
  await walk(dir);
  return removed;
}
export async function dailyRetention(now = new Date()) {
  const modules: Record<string, unknown> = {};
  for (const m of serverModules()) if (m.retention) Object.assign(modules, await m.retention(now));
  const leases = await sql`DELETE FROM delivery_leases WHERE expires_at < ${now}`;
  const runs = await sql`DELETE FROM job_runs WHERE started_at < ${new Date(now.getTime() - 30 * 86400_000)} AND (status IS DISTINCT FROM 'failed' OR started_at < ${new Date(now.getTime() - 90 * 86400_000)})`;
  const monthMs = 30 * 86400_000;
  const deletedScreenshots = screenshotsForwarded() ? await removeOlderThan(path.join(config.dataDir, "feedback-screenshots"), 8 * 86400_000, now.getTime()) : 0;
  const prunedCache = (await removeOlderThan(path.join(config.dataDir, "imgcache"), monthMs, now.getTime())) + (await removeOlderThan(path.join(config.dataDir, "ogcache"), monthMs, now.getTime()));
  return {
    ...modules,
    deletedLeases: leases.count,
    deletedJobRuns: runs.count,
    deletedScreenshots,
    prunedCache,
  };
}
// AI生成
// Daily IndexNow submission of newly indexable URLs and topic pages with new reports.
// INDEXNOW_SUBMIT_ENABLED is the safety valve: off (the default) the list is computed and recorded but
// nothing is sent. Needs INDEXNOW_KEY.
const MAX_URLS = 10_000;
const MAX_STORIES = 3_000;
export async function submitIndexNow(now = new Date()) {
  const [state] = await sql<{ value: { since: string } }[]>`SELECT value FROM settings WHERE key = 'indexnow.watermark'`;
  const since = state ? new Date(state.value.since) : new Date(now.getTime() - 86400_000);
  const reports = await sql<{ kind: string; key: string }[]>`SELECT kind, key FROM reports WHERE generated_at > ${since} AND generated_at <= ${now}`;
  const storyRows = await sql<{ public_id: string; created_at: Date }[]>`
    SELECT public_id::text, created_at FROM stories WHERE merged_into IS NULL AND created_at > ${since} AND created_at <= ${now} AND EXISTS (
      SELECT 1 FROM facts f JOIN fact_articles fa ON fa.fact_id = f.id JOIN publications p ON p.article_id = fa.article_id
      WHERE f.story_id = stories.id AND ${evidenceCondition()} AND ${listedCondition(now)})
    ORDER BY created_at, id LIMIT ${MAX_STORIES + 1}`;
  const stories = storyRows.slice(0, MAX_STORIES);
  const topics = (await topicPageCounts()).filter((t) => t.indexable && t.changedAt && t.changedAt > since && t.changedAt <= now);
  const room = MAX_URLS - reports.length - stories.length - topics.length;
  const items = await sql<{ id: string; updated_at: Date }[]>`
    SELECT article_id AS id, updated_at FROM publications WHERE visibility = 'public' AND indexable AND updated_at > ${since} AND updated_at <= ${now}
    ORDER BY updated_at, article_id LIMIT ${room + 1}`;
  const sent = items.slice(0, room);
  const stops = [
    items.length > room && sent.length ? sent[sent.length - 1]!.updated_at.getTime() - 1 : null,
    storyRows.length > MAX_STORIES ? stories[stories.length - 1]!.created_at.getTime() - 1 : null,
  ].filter((t): t is number => t !== null);
  const watermark = stops.length ? new Date(Math.min(...stops)) : now;
  const urls = [
    ...sent.map((i) => siteUrl(`/items/${i.id}`)),
    ...reports.map((r) => siteUrl(`/${r.kind}/${r.key}`)),
    ...stories.map((s) => siteUrl(`/story/${s.public_id}`)),
    ...topics.map((t) => siteUrl(`/topics/${t.slug}`)),
  ];
  let status: "sent" | "disabled" | "empty" | "failed" = urls.length ? "disabled" : "empty";
  let httpStatus: number | null = null;
  const key = config.indexNowKey;
  if (urls.length && config.indexNowSubmitEnabled && key) {
    const res = await fetch("https://api.indexnow.org/indexnow", { method: "POST", headers: { "content-type": "application/json; charset=utf-8" }, body: JSON.stringify({ host: new URL(config.siteUrl).host, key, keyLocation: siteUrl(`/${key}.txt`), urlList: urls }), signal: AbortSignal.timeout(30_000), });
    httpStatus = res.status;
    status = res.ok ? "sent" : "failed";
  }
  if (status !== "failed") {
    await sql`INSERT INTO settings (key, value, updated_by) VALUES ('indexnow.watermark', ${sql.json({ since: watermark.toISOString() })}, 'worker')
              ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`;
  }
  return { status, httpStatus, urls: urls.length, more: stops.length > 0, sample: urls.slice(0, 3) };
}
// AI生成
// The Monday source-health report for the ops chat. It goes through the same gated channel as the
// alerts (off unless FEISHU_INTERNAL_ENABLED).
export const pct = (a: number, b: number) => (b ? `${a >= b ? "+" : ""}${(((a - b) / b) * 100).toFixed(0)}%` : "—");
export const n = (v: number) => v.toLocaleString("en-US");
export async function sourceHealthWeekly(now = Date.now()) {
  const since = new Date(now - 7 * 86400_000);
  const before = new Date(now - 14 * 86400_000);
  const [[counts], [items], groups] = await Promise.all([
    sql<{ enabled: number; failing: number; degraded: number; added: number }[]>`
      SELECT count(*) FILTER (WHERE enabled)::int AS enabled,
             count(*) FILTER (WHERE enabled AND health = 'failing')::int AS failing,
             count(*) FILTER (WHERE enabled AND health = 'degraded')::int AS degraded,
             count(*) FILTER (WHERE created_at >= ${since})::int AS added
      FROM sources`,
    sql<{ week: number; prev: number; selected: number }[]>`
      SELECT count(*) FILTER (WHERE discovered_at >= ${since})::int AS week,
             count(*) FILTER (WHERE discovered_at >= ${before} AND discovered_at < ${since})::int AS prev,
             (SELECT count(*)::int FROM publications p WHERE p.selected AND p.visibility <> 'withdrawn' AND p.discovered_at >= ${since}) AS selected
      FROM articles WHERE discovered_at >= ${before}`,
    sourceHealth(now),
  ]);
  const lines = [
    `本周收录 ${n(items!.week)} 条（上周 ${n(items!.prev)}，${pct(items!.week, items!.prev)}），其中精选 ${n(items!.selected)} 条`,
    `在用信源 ${counts!.enabled} 个，本周新增 ${counts!.added} 个；抓取失败 ${counts!.failing} 个，不太稳定 ${counts!.degraded} 个`,
  ];
  for (const m of serverModules()) if (m.sourceHealth) lines.push(...(await m.sourceHealth(now)));
  for (const group of groups) {
    lines.push("", `${group.name}：${group.sources.length} 个在用信源；本周归属条目 ${n(group.sources.reduce((sum, s) => sum + s.items, 0))} 条；连续失败 ${group.failing.length} 个、反复失败 ${group.unstable.length} 个、7 天无新发现 ${group.silent.length} 个`);
    if (group.failing.length) lines.push(`抓取失败：${sourceHealthList(group.failing, s => `连续失败 ${s.fail_count} 次${s.last_error ? `（${s.last_error}）` : ""}`, Infinity)}`);
    if (group.unstable.length) lines.push(`不稳定：${sourceHealthList(group.unstable, s => `失败 ${s.failed}/${s.runs} 次`, Infinity)}`);
    if (group.silent.length) lines.push(`7 天无新发现（需对照原站，可能只是低频更新）：${sourceHealthList(group.silent, s => `${s.runs} 次抓取`, Infinity)}`);
    if (group.quality.length) lines.push(`文章质量待核实：${sourceHealthList(group.quality, s => `缺发布时间 ${s.undated} 篇、反复修订 ${s.repeated} 篇`, Infinity)}`);
    if (group.detailFailures.length) lines.push(`详情补全失败：${sourceHealthList(group.detailFailures, s => `${s.detail_failures} 次`, Infinity)}`);
  }
  const failing = counts!.failing;
  const silent = groups.reduce((sum, g) => sum + g.silent.length, 0);
  const followUp = counts!.failing > 0 || groups.some(g => g.failing.length || g.unstable.length || g.silent.length || g.quality.length || g.detailFailures.length);
  lines.push("", followUp ? "需要处理的话，把这条转给 AI；详情在后台“信源”与“运行”页。" : "没有需要处理的信源。");
  await sendAlert("📊 信源周报", lines);
  return { failing, silent };
}
import { readdir, stat, unlink } from "node:fs/promises";
import { config } from "../config.ts";
import { sql } from "../db.ts";
import { screenshotsForwarded } from "./feedback.ts";
import { serverModules } from "../modules.ts";
import { siteUrl } from "../publication/scope.ts";
import { evidenceCondition, listedCondition } from "../publication/scope.ts";
import { topicPageCounts } from "../publication/topics.ts";
import { sendAlert } from "../notify/feishu.ts";
import { sourceHealth, sourceHealthList } from "../sources/health.ts";
