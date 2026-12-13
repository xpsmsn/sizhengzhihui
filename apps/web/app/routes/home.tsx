import { Link, redirect, useLoaderData } from "react-router";
import type { Route } from "./+types/home";
import { type HotStripEntry, type TimelineResponse } from "@aihot/contracts/site";
import { cachedPage, loadOr404 } from "../lib/api.server";
import { pageReuse } from "../lib/page-reuse";
import { filterParams, itemListLd, listPath, pageMeta, readFilters, siteLd } from "../lib/seo";
import { type Screen } from "../components/shell/nav";
import { Timeline } from "../features/feed/Timeline";
import { ActiveFilters, CategoryTabs, FeedBar, SearchField, categoryParam } from "../features/feed/Filters";
import { IconArrowRight, IconChart, IconDoc, IconMinus, IconTrendDown, IconTrendUp, IconUser, IconUsers } from "../components/icons";
import { Faces } from "../features/hot/Heat";

export const handle: Screen = { tab: "featured", name: "精选" };
export { pageHeaders as headers } from "../lib/api.server";
export const { clientLoader, shouldRevalidate } = pageReuse<typeof loader>();

export async function loader({ request }: Route.LoaderArgs) {
  const url = new URL(request.url);
  const q = url.searchParams.get("q");
  if (q && q.trim()) throw redirect(`/all${url.search}`);
  const filters = readFilters(url.searchParams);
  const upstream = new Headers();
  const data = await loadOr404<TimelineResponse>(listPath("/api/site/timeline", filterParams(filters)), { responseHeaders: upstream, signal: request.signal });
  return cachedPage(60, { data, filters }, upstream);
}

export function meta({ loaderData }: Route.MetaArgs) {
  const path = listPath("/", loaderData ? filterParams(loaderData.filters) : {});
  const titles = loaderData?.data.cards.map((c) => c.item.title) ?? [];
  return pageMeta({ path, jsonLd: path === "/" ? [...siteLd(), itemListLd("/", "精选", titles)] : undefined });
}

export default function Home() {
  const { data, filters } = useLoaderData<typeof loader>();
  const title = filters.tag ? `#${filters.tag}` : "精选";
  return <div className="pb-6">{/* Phones: the bar (精选 | 全部, filter, search), the filter in use, today's hot topics, the feed. */}<FeedBar base="/" category={filters.category} channel={filters.channel} /><ActiveFilters base="/" category={filters.category} channel={filters.channel} tag={filters.tag} />{/* One h1 per viewport: a screen-reader heading on phones, the visible title on desktop. */}<h1 className="sr-only lg:not-sr-only lg:text-[24px] lg:font-semibold lg:leading-[1.3] lg:text-ink">{title}</h1><div className="hidden lg:block"><div className="mb-5 mt-4 flex items-center justify-between gap-4"><CategoryTabs base="/" category={filters.category} channel={filters.channel} layoutId="home-cat-desk" className="min-w-0" /><SearchField keep={{ category: categoryParam(filters.category) }} /></div></div>{data.hot && <HotTopics entries={data.hot} />}<RoleEntries /><Timeline initial={data} filters={data.filters} /></div>;
}

const RANK_COLOR = ["text-[15px] font-black text-rank-1", "text-[15px] font-black text-rank-2", "text-[15px] font-black text-rank-3"];

function hrefOf(e: HotStripEntry): string {
  return e.storyPublicId ? `/story/${e.storyPublicId}` : e.itemId ? `/items/${e.itemId}` : "/hot";
}

function TrendMark({ trend }: { trend: HotStripEntry["trend"] }) {
  if (trend === "up")
    return <><IconTrendUp size={14} strokeWidth={2.2} className="text-hot" /><span className="sr-only">热度上升</span></>;
  if (trend === "down")
    return <><IconTrendDown size={14} strokeWidth={2.2} className="text-ink-4" /><span className="sr-only">热度回落</span></>;
  if (trend === "new") return <span className="rounded-full bg-accent-soft px-1.5 text-[12px] font-semibold leading-4 text-accent">新</span>;
  if (trend === "unknown") return null; // sources behind on collection: no comparison to show
  return <><IconMinus size={14} strokeWidth={2.2} className="text-ink-4" /><span className="sr-only">热度持平</span></>;
}

/**
 * The top of the hot ranking on the home page, kept quiet: a live dot, coloured ranks and titles, then
 * columns of fixed width so every row lines up — who is talking (精选组 faces, from sm), "N 热度" and an arrow for
 * where it is heading. The whole row lights up on hover. Phones show the top three in one line each, so
 * the feed starts on the first screen.
 */
export function HotTopics({ entries }: { entries: HotStripEntry[] }) {
  if (entries.length === 0) return null;
  return (
    <section
      aria-labelledby="hot-topics"
      className="card relative mb-4 overflow-hidden px-3.5 pb-1 pt-2.5 lg:mb-6 lg:px-5 lg:pb-2 lg:pt-3.5"
    ><div className="flex items-center justify-between lg:mb-1"><h2 id="hot-topics" className="flex items-center gap-2 text-[14px] font-semibold text-ink"><span className="relative flex size-2" aria-hidden="true"><span className="relative inline-flex size-2 rounded-full bg-accent" /></span>近期关注</h2><Link to="/hot" className="group -my-2 -mr-1.5 inline-flex h-11 items-center gap-1 px-1.5 text-[12.5px] text-ink-3 transition-colors hover:text-accent lg:my-0 lg:mr-0 lg:h-auto lg:px-0">查看全部 <IconArrowRight size={13} className="transition-transform duration-200 group-hover:translate-x-0.5" /></Link></div><ol>{entries.slice(0, 3).map((e, i) => (
          <li key={e.rank}><Link viewTransition
              to={hrefOf(e)}
              className="group -mx-2 grid min-h-11 sm:min-h-0 grid-cols-[20px_minmax(0,1fr)_auto] items-center gap-x-3 rounded-tile px-2 py-1.5 transition-colors hover:bg-bg-sunk/70 active:bg-bg-sunk sm:grid-cols-[20px_minmax(0,1fr)_120px_64px_20px] sm:gap-x-4 sm:py-2 dark:hover:bg-bg-muted/40"
            ><span className={`num text-center leading-none ${RANK_COLOR[i] ?? "text-[14px] font-bold text-rank-rest"}`}>{e.rank}</span><span className="line-clamp-2 min-w-0 text-[14.5px] font-semibold leading-[1.5] text-ink transition-colors group-hover:text-accent lg:text-[14px]">{e.title}</span><span className="hidden justify-end sm:flex">{e.participants.length > 0 ? (
                  <Faces participants={e.participants} total={e.participantCount} size={20} interactive={false} />
                ) : (
                  <span className="text-[12.5px] text-ink-4">{e.sourceName}</span>
                )}</span><span className="flex items-center justify-end gap-2.5 sm:contents"><span className="whitespace-nowrap text-right text-[12.5px] text-ink-4" title="AI 评分"><span className="num text-[13.5px] font-semibold text-ink-2">{Math.round(e.heat)}</span> 分</span><span className="flex w-5 justify-center"><TrendMark trend={e.trend} /></span></span></Link></li>
        ))}</ol></section>
  );
}

const ROLES = [
  { icon: IconUsers, name: "辅导员", desc: "三全育人、一站式社区与学生成长", to: "/topics/sanquan-education" },
  { icon: IconChart, name: "领导", desc: "重要讲话、党建与教育规划", to: "/topics/key-speech" },
  { icon: IconDoc, name: "教职工", desc: "思政课、教学改革与教育数字化", to: "/topics/sizheng-course" },
  { icon: IconUser, name: "学生", desc: "就业生涯、网络文明与社区服务", to: "/topics/career-employment" },
];

/**
 * 按身份浏览：四类读者各有一个入口，先落到最相关的主题页，不做完整个性化。身份与主题的映射是
 * 建议方案，可在验收时调整，后续再扩展为多主题聚合。
 */
export function RoleEntries() {
  return (
    <section aria-labelledby="role-entries" className="mb-4 lg:mb-6">
      <h2 id="role-entries" className="mb-2.5 text-[13.5px] font-semibold text-ink-2 lg:mb-3">按身份浏览</h2>
      <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4 lg:gap-3">
        {ROLES.map((r) => (
          <Link key={r.name} viewTransition to={r.to} className="card group flex items-start gap-2.5 p-3.5 transition-colors hover:bg-bg-sunk/60 lg:p-4">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-control bg-accent-soft text-accent transition-colors group-hover:bg-accent group-hover:text-white">
              <r.icon size={18} />
            </span>
            <span className="min-w-0">
              <span className="block text-[14px] font-semibold text-ink">{r.name}</span>
              <span className="mt-0.5 block text-[12px] leading-snug text-ink-4">{r.desc}</span>
            </span>
          </Link>
        ))}
      </div>
    </section>
  );
}
