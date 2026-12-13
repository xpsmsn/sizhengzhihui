import { useState } from "react";
import { Link, useLoaderData } from "react-router";
import type { Route } from "./+types/insights";
import type { InsightView, InsightsResponse, ReportLatestPage } from "@aihot/contracts/site";
import { SITE } from "@aihot/site";
import { cachedPage, loadOr404 } from "../lib/api.server";
import { pageReuse } from "../lib/page-reuse";
import { pageMeta } from "../lib/seo";
import { AsideCard, EmptyState, ReadingLayout } from "../components/ui/Page";
import { ReportShelf } from "../features/report/ReportLayout";
import { IconChevronDown } from "../components/icons";
import { clusterInsights, insightAngle, type InsightAngle, type InsightCluster } from "../lib/insight-clusters";
import type { Screen } from "../components/shell/nav";

export const handle: Screen = { tab: "insights", name: "解读" };
export { pageHeaders as headers } from "../lib/api.server";
export const { clientLoader, shouldRevalidate } = pageReuse<typeof loader>();

export async function loader({ request }: Route.LoaderArgs) {
  const [data, weekly, monthly] = await Promise.all([
    loadOr404<InsightsResponse>("/api/site/insights", { signal: request.signal }),
    loadOr404<ReportLatestPage>("/api/site/reports/weekly/latest-page", { signal: request.signal }).catch(() => null),
    loadOr404<ReportLatestPage>("/api/site/reports/monthly/latest-page", { signal: request.signal }).catch(() => null),
  ]);
  return cachedPage(60, { data, weekly, monthly });
}

export function meta({ location }: Route.MetaArgs) {
  return pageMeta({ title: "政策解读", description: `${SITE.name} 针对重要政策与讲话的原创解读。`, path: location.pathname });
}

export default function Insights() {
  const { data, weekly, monthly } = useLoaderData<typeof loader>();
  const clusters = clusterInsights(data.items);
  const merged = data.items.length - clusters.length;
  const aside = (
    <AsideCard title="怎么读">
      <p className="text-[12.5px] leading-[1.75] text-ink-3">每篇解读都由 AI 依据公开来源生成，只挑评分 <span className="num font-semibold text-ink">82</span> 分以上的重要讲话与政策文件，帮你在几分钟内读懂要点与含义。</p>
      <p className="mt-3 border-t border-line-soft pt-3 text-[12.5px] leading-[1.75] text-ink-3">同一份文件的多篇报道合并为一件事。展开「换个角度看」，可以看到原文、官方解读、评论等不同来源。</p>
      <p className="mt-3 border-t border-line-soft pt-3 text-[12px] leading-relaxed text-ink-4">解读仅供参考，事实以原文为准。</p>
    </AsideCard>
  );
  return (
    <ReadingLayout aside={aside}>
      <header className="mb-5">
        <h1 className="text-[24px] font-semibold leading-[1.3] text-ink lg:text-[28px]">政策解读</h1>
        <p className="mt-1.5 text-[13px] leading-relaxed text-ink-3">针对重要政策与讲话的原创解读，帮你在几分钟内读懂要点与含义。</p>
        {merged > 0 && (
          <p className="mt-2 text-[12.5px] text-ink-4">
            <span className="num">{data.items.length}</span> 篇解读，按事件合并为 <span className="num font-semibold text-ink-3">{clusters.length}</span> 件事
          </p>
        )}
      </header>
      <ReportShelf weekly={weekly} monthly={monthly} />
      {data.items.length === 0 ? (
        <EmptyState title="暂无解读">出现高分重要讲话或政策文件时，会在这里自动生成解读。</EmptyState>
      ) : (
        <ol className="space-y-3">
          {clusters.map((c) => <ClusterCard key={c.key} cluster={c} />)}
        </ol>
      )}
    </ReadingLayout>
  );
}

const ANGLE_STYLE: Record<InsightAngle, string> = {
  原文: "bg-accent-soft text-accent",
  官方解读: "bg-amber-soft text-amber-ink",
  评论: "bg-ok-soft text-ok-ink",
  学习动态: "bg-bg-sunk text-ink-4",
  报道: "bg-bg-sunk text-ink-4",
};

function AngleTag({ angle, muted = false }: { angle: InsightAngle; muted?: boolean }) {
  return (
    <span className={`inline-flex shrink-0 items-center rounded-mark px-1.5 py-0.5 text-[11.5px] font-medium leading-4 ${muted ? "bg-bg-sunk text-ink-4" : ANGLE_STYLE[angle]}`}>
      {angle}
    </span>
  );
}

/**
 * 一件事一张卡。代表篇给出标题、摘要与评分，其余同事件的解读收在「换个角度看」里，
 * 由读者主动展开——既不在一屏里重复同一件事，也不隐藏其他来源的说法。
 */
function ClusterCard({ cluster }: { cluster: InsightCluster }) {
  const [open, setOpen] = useState(false);
  const total = cluster.others.length + 1;
  const ordered = [...cluster.others].sort((a, b) => angleRank(a) - angleRank(b) || b.score - a.score);
  return (
    <li className="card overflow-hidden">
      <Link viewTransition to={`/insights/${cluster.lead.articleId}`} className="block p-4 transition-colors hover:bg-bg-sunk/50 lg:p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <AngleTag angle={cluster.angle} />
              {total > 1 && <span className="text-[12px] text-ink-4"><span className="num font-semibold text-ink-3">{total}</span> 篇解读 · <span className="num font-semibold text-ink-3">{cluster.sourceCount}</span> 个来源</span>}
            </div>
            <h2 className="mt-2 text-[16.5px] font-semibold leading-[1.5] text-ink lg:text-[17.5px]">{cluster.title}</h2>
            <p className="mt-1.5 line-clamp-2 text-[13.5px] leading-[1.75] text-ink-3 lg:text-[14px]">{cluster.lead.tldr || cluster.lead.background}</p>
          </div>
          <span className="shrink-0 whitespace-nowrap rounded-full bg-accent-soft px-2 py-0.5 text-[12px] font-semibold text-accent">AI 评分 <span className="num">{cluster.lead.score}</span></span>
        </div>
      </Link>
      {total > 1 && (
        <>
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            className="flex w-full items-center justify-between gap-2 border-t border-line-soft px-4 py-2.5 text-[12.5px] text-ink-3 transition-colors hover:bg-bg-sunk/60 hover:text-accent lg:px-5"
          >
            <span>
              {open ? "收起其他角度" : "换个角度看"}
              {!open && <>：另有 <span className="num font-semibold">{cluster.others.length}</span> 篇不同来源的解读</>}
            </span>
            <IconChevronDown size={14} className={`shrink-0 transition-transform duration-200 ${open ? "rotate-180" : ""}`} />
          </button>
          {open && (
            <ul className="divide-y divide-line-soft border-t border-line-soft bg-surface-2/60">
              <MemberRow item={cluster.lead} primary />
              {ordered.map((it) => <MemberRow key={it.articleId} item={it} />)}
            </ul>
          )}
        </>
      )}
    </li>
  );
}

const ANGLE_RANK: Record<InsightAngle, number> = { 原文: 0, 官方解读: 1, 报道: 2, 评论: 3, 学习动态: 4 };
const angleRank = (it: InsightView) => ANGLE_RANK[insightAngle(it)];

function MemberRow({ item, primary = false }: { item: InsightView; primary?: boolean }) {
  return (
    <li>
      <Link viewTransition to={`/insights/${item.articleId}`} className="group flex items-start gap-2.5 px-4 py-2.5 transition-colors hover:bg-bg-sunk/70 lg:px-5">
        <AngleTag angle={insightAngle(item)} muted={!primary} />
        <span className="min-w-0 flex-1">
          <span className="block text-[13.5px] leading-[1.6] text-ink-2 group-hover:text-accent">{item.title}</span>
          <span className="mt-0.5 block truncate text-[12px] text-ink-4">{primary ? "本篇 · " : ""}{item.sourceName} · 评分 <span className="num">{item.score}</span></span>
        </span>
      </Link>
    </li>
  );
}
