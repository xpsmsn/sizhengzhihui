import { useEffect } from "react";
import { useFetcher } from "react-router";
import type { Route } from "./+types/health";
import { SITE } from "@aihot/site";
import type { AdminCollectionHealth, AdminOverdueSource, AdminSourceHealthRow } from "@aihot/contracts/admin";
import { adminGet } from "../../lib/api.server";
import { num } from "../../features/admin/ui";
import { AdminPage, Badge, Card, DataTable, Stat, Time, type Column } from "../../features/admin/ui";

export async function loader({ request }: Route.LoaderArgs) {
  return adminGet<AdminCollectionHealth>(request, "/api/admin/collection-health");
}

export const meta: Route.MetaFunction = () => [{ title: `采集健康 · ${SITE.name} 后台` }];

const MODE_NAMES: Record<string, string> = { editorial: "编辑内容", hot_signal: "热度信号" };

const OVERDUE_COLUMNS: Column<AdminOverdueSource>[] = [
  { key: "name", label: "信源", render: (s) => <span className="font-medium text-ink">{s.name}</span> },
  { key: "mode", label: "用途", render: (s) => MODE_NAMES[s.mode] ?? s.mode },
  { key: "late", label: "晚了", render: (s) => <Badge tone="bad">{Math.round(s.lateMs / 60_000)} 分钟</Badge> },
  { key: "next", label: "计划采集", render: (s) => <Time at={String(s.nextFetchAt ?? "") || null} /> },
  { key: "ok", label: "最近成功", render: (s) => <Time at={String(s.lastOkAt ?? "") || null} /> },
  { key: "err", label: "情况", render: (s) => <span className="text-ink-3">{s.failCount ? `${s.failCount} 连败：${s.lastError ?? ""}` : "到点后一直没有采集记录"}</span> },
];

const SOURCE_COLUMNS: Column<AdminSourceHealthRow>[] = [
  { key: "name", label: "信源", render: (s) => <span className="font-medium text-ink">{s.name}</span> },
  {
    key: "health",
    label: "状态",
    render: (s) => <Badge tone={s.health === "failing" ? "bad" : s.failed >= 5 && s.failed / Math.max(s.runs, 1) >= 0.1 ? "warn" : "ok"}>{s.health === "failing" ? "连续失败" : s.failed ? `7 天失败 ${s.failed}` : "正常"}</Badge>,
  },
  { key: "runs", label: "抓取/失败", align: "right", render: (s) => `${num(s.runs)} / ${num(s.failed)}` },
  { key: "found", label: "新发现", align: "right", render: (s) => num(s.discoveries) },
  { key: "ok", label: "最近成功", render: (s) => <Time at={String(s.last_ok_at ?? "") || null} /> },
  { key: "err", label: "最近错误", render: (s) => <span className="block max-w-[300px] truncate text-ink-3" title={s.last_error ?? undefined}>{s.last_error ?? "—"}</span> },
];

export default function CollectionHealthAdmin({ loaderData }: Route.ComponentProps) {
  const refresh = useFetcher<typeof loader>();
  const h = refresh.data ?? loaderData;
  useEffect(() => {
    const t = setInterval(() => document.visibilityState === "visible" && refresh.state === "idle" && refresh.load("/admin/health"), 30_000);
    return () => clearInterval(t);
  }, [refresh]);
  return (
    <AdminPage title="采集健康" subtitle="漏采、来源七日健康与收录流量。漏采 = 计划采集时间过了 30 分钟还没有采集完成；失败退避中的信源不算漏采，由失败告警覆盖。"><div className="grid grid-cols-2 gap-3 lg:grid-cols-5"><Stat label="漏采信源" value={num(h.overdue.length)} tone={h.overdue.length ? "bad" : "ok"} hint={h.overdue.length ? "需要处理" : "调度正常"} /><Stat label="最近收录" value={<Time at={String(h.overview.lastDiscoveredAt ?? "") || null} />} hint="读者看到的最新内容" /><Stat label="24 小时新收" value={num(h.overview.discovered24h)} /><Stat label="处理中/失败" value={`${num(h.overview.processingNew)} / ${num(h.overview.processingFailed)}`} tone={h.overview.processingFailed ? "warn" : undefined} /><Stat label="排队任务" value={num(h.overview.queueWaiting)} hint={<span className="inline-flex items-center gap-1">worker 心跳 <Time at={String(h.overview.heartbeatWorkerAt ?? "") || null} /></span>} /></div><Card title={`漏采信源（${h.overdue.length}）`}><DataTable rows={h.overdue} rowKey={(s) => s.id} empty="没有漏采，调度正常" dense columns={OVERDUE_COLUMNS} /></Card>{h.groups.map((g) => (
        <Card key={g.mode} title={`${g.name} · 七日健康`} right={<span>{g.sources.length} 个信源</span>}><div className="flex flex-wrap gap-2 px-4 pb-3"><Badge tone={g.failing.length ? "bad" : "muted"}>连续失败 {g.failing.length}</Badge><Badge tone={g.unstable.length ? "warn" : "muted"}>反复失败 {g.unstable.length}</Badge><Badge tone={g.silent.length ? "warn" : "muted"}>7 天无新发现 {g.silent.length}</Badge><Badge tone={g.quality.length ? "warn" : "muted"}>质量待核实 {g.quality.length}</Badge><Badge tone={g.detailFailures.length ? "warn" : "muted"}>详情补全失败 {g.detailFailures.length}</Badge></div><DataTable rows={g.sources} rowKey={(s) => s.id} dense columns={SOURCE_COLUMNS} /></Card>
      ))}</AdminPage>
  );
}
