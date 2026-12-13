// 五育并举专题：德智体美劳分开看，每条线一份清单。
// 五育是校长层面的工作框架，横跨多个主题，所以单列成页，不并入主题导航。
import { Link, useLoaderData } from "react-router";
import type { Route } from "./+types/five-education";
import type { FiveEducationItem, FiveEducationResponse } from "@aihot/contracts/site";
import { SITE } from "@aihot/site";
import { cachedPage, loadOr404 } from "../lib/api.server";
import { pageReuse } from "../lib/page-reuse";
import { pageMeta } from "../lib/seo";
import { AsideCard, EmptyState, ReadingLayout } from "../components/ui/Page";
import { Kicker } from "../components/ui/labels";
import { IconArrowRight, IconChevronRight } from "../components/icons";
import { monthDay } from "../lib/format";
import type { Screen } from "../components/shell/nav";

export const handle: Screen = { tab: "topics", name: "五育并举" };
export { pageHeaders as headers } from "../lib/api.server";
export const { clientLoader, shouldRevalidate } = pageReuse<typeof loader>();

export async function loader({ request }: Route.LoaderArgs) {
  const data = await loadOr404<FiveEducationResponse>("/api/site/five-education", { signal: request.signal });
  return cachedPage(300, { data });
}

export function meta({ location }: Route.MetaArgs) {
  return pageMeta({
    title: "五育并举",
    description: `${SITE.name} 按德育、智育、体育、美育、劳动教育五条线整理的育人动态。`,
    path: location.pathname,
  });
}

export default function FiveEducation() {
  const { data } = useLoaderData<typeof loader>();
  const total = data.lanes.reduce((n, l) => n + l.total, 0) + data.policy.length;
  const aside = (
    <AsideCard title="怎么读">
      <p className="text-[12.5px] leading-[1.75] text-ink-3">五育并举指德智体美劳全面培养。页内按五条线分开整理，每条线只收以这一育为工作对象的稿件。</p>
      <p className="mt-3 border-t border-line-soft pt-3 text-[12.5px] leading-[1.75] text-ink-3">德育覆盖站内主体内容，这里不重复罗列，直接指向思政课与日常思政主题。</p>
      <p className="mt-3 border-t border-line-soft pt-3 text-[12px] leading-relaxed text-ink-4">体育、美育、劳动教育的专项信源正在补充，内容会持续增加。</p>
    </AsideCard>
  );
  return (
    <ReadingLayout aside={aside}>
      <header className="mb-5">
        <Kicker>育人框架</Kicker>
        <h1 className="mt-2 text-[26px] font-semibold leading-[1.28] text-ink lg:text-[30px]">五育并举</h1>
        <p className="mt-2 text-[13.5px] leading-[1.8] text-ink-3">德育、智育、体育、美育、劳动教育，分开看每条线在做什么。共 <span className="num font-semibold text-ink-2">{total}</span> 篇相关动态。</p>
      </header>

      <nav aria-label="五育" className="-mx-4 mb-6 flex gap-1.5 overflow-x-auto px-4 pb-1 [scrollbar-width:none] sm:mx-0 sm:mb-6 sm:grid sm:grid-cols-5 sm:gap-2 sm:overflow-visible sm:px-0 sm:pb-0">
        {data.lanes.map((lane) => (
          <a key={lane.key} href={`#${lane.key}`} className="card group flex shrink-0 items-baseline gap-1.5 whitespace-nowrap px-2.5 py-2 transition-colors hover:bg-bg-sunk/60 sm:justify-between sm:gap-2 sm:px-3 sm:py-2.5">
            <span className="text-[13px] font-semibold text-ink group-hover:text-accent sm:text-[13.5px]">{lane.name}</span>
            <span className="num hidden text-[11.5px] text-ink-4 sm:inline">{lane.topicHref ? "见主题" : lane.total}</span>
          </a>
        ))}
      </nav>

      {data.policy.length > 0 && (
        <section aria-labelledby="five-policy" className="mb-7">
          <h2 id="five-policy" className="text-[13px] font-semibold tracking-[0.06em] text-accent">国家层面的部署</h2>
          <ul className="mt-2.5 divide-y divide-line-soft border-y border-line-soft">
            {data.policy.map((it) => (
              <li key={it.id}><Link viewTransition to={`/items/${it.id}`} className="group flex items-start gap-3 py-2.5"><span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-accent" aria-hidden="true" /><span className="min-w-0 flex-1"><span className="block text-[14px] font-medium leading-[1.6] text-ink-2 group-hover:text-accent">{it.title}</span><span className="mt-0.5 block text-[12px] text-ink-4">{it.sourceName} · {monthDay(it.at)}</span></span></Link></li>
            ))}
          </ul>
        </section>
      )}

      {data.lanes.map((lane) => (
        <section key={lane.key} id={lane.key} aria-labelledby={`lane-${lane.key}`} className="mb-8 scroll-mt-[calc(var(--bar-h)+16px)]">
          <div className="flex items-baseline justify-between gap-3 border-b border-line pb-2.5">
            <h2 id={`lane-${lane.key}`} className="text-[19px] font-semibold leading-[1.4] text-ink">{lane.name}</h2>
            {lane.topicHref ? (
              <Link viewTransition to={lane.topicHref} className="group inline-flex shrink-0 items-center gap-0.5 text-[12.5px] font-medium text-accent hover:text-accent-ink">看相关主题 <IconChevronRight size={12} className="transition-transform group-hover:translate-x-0.5" /></Link>
            ) : (
              <span className="num shrink-0 text-[12.5px] text-ink-4">{lane.total} 篇</span>
            )}
          </div>
          <p className="mt-2.5 text-[12.5px] leading-[1.7] text-ink-4">{lane.note}</p>
          {lane.items.length === 0 ? (
            lane.topicHref ? (
              <Link viewTransition to={lane.topicHref} className="group mt-3.5 flex items-center justify-between gap-3 rounded-control border border-line px-4 py-3 transition-colors hover:border-accent/40 hover:bg-bg-sunk/60">
                <span className="text-[13px] leading-[1.7] text-ink-3">全部公开动态都在德育这一育里，按主题分开看。</span>
                <span className="inline-flex shrink-0 items-center gap-0.5 text-[12.5px] font-medium text-accent">进入主题 <IconChevronRight size={12} className="transition-transform group-hover:translate-x-0.5" /></span>
              </Link>
            ) : (
              <p className="mt-4 rounded-control border border-dashed border-line-strong px-4 py-5 text-center text-[13px] text-ink-4">这一条线的专项信源还在补充，暂时没有内容。</p>
            )
          ) : (
            <ul className="mt-3.5 space-y-0.5">
              {lane.items.map((it) => <LaneRow key={it.id} item={it} />)}
            </ul>
          )}
          {lane.total > lane.items.length && (
            <p className="mt-2 text-[12px] text-ink-4">还有 <span className="num">{lane.total - lane.items.length}</span> 篇较早的内容，可在全部动态里按关键词查找。</p>
          )}
        </section>
      ))}

      <footer className="mt-4 border-t border-line pt-4 text-[12px] leading-[1.75] text-ink-4">
        这一页跟着采集持续补充。体育、美育、劳动教育的专项信源正在增加，内容会逐步变厚。
      </footer>
    </ReadingLayout>
  );
}

function LaneRow({ item }: { item: FiveEducationItem }) {
  return (
    <li>
      <Link viewTransition to={`/items/${item.id}`} className="group -mx-2 flex items-start gap-3 rounded-tile px-2 py-2.5 transition-colors hover:bg-bg-sunk/60">
        <span className="num mt-0.5 w-[62px] shrink-0 whitespace-nowrap text-[12px] text-ink-4">{monthDay(item.at)}</span>
        <span className="min-w-0 flex-1">
          <span className="block text-[14.5px] font-medium leading-[1.6] text-ink-2 group-hover:text-accent">{item.title}</span>
          <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] text-ink-4">
            <span className="truncate">{item.sourceName}</span>
            {item.topic && <><span aria-hidden="true">·</span><span className="text-ink-3">{item.topic.name}</span></>}
          </span>
        </span>
        {item.score !== null && <span className="num mt-0.5 shrink-0 text-[12.5px] font-semibold text-ink-3">{Math.round(item.score)}</span>}
        <IconArrowRight size={13} className="mt-1 shrink-0 text-ink-4 opacity-0 transition-opacity group-hover:opacity-100" />
      </Link>
    </li>
  );
}
