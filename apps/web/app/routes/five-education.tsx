// 五育并举：主题体系里的一个主题，页面内部按德智体美劳五条线分开看。
// 主题身份（名称、定义、所属分组）由后端从 topics.json 带过来，与其他主题页保持一致。
import { Link, useLoaderData } from "react-router";
import type { Route } from "./+types/five-education";
import type { FiveEducationItem, FiveEducationResponse } from "@aihot/contracts/site";
import { SITE } from "@aihot/site";
import { cachedPage, loadOr404 } from "../lib/api.server";
import { pageReuse } from "../lib/page-state";
import { breadcrumbLd, pageMeta } from "../lib/seo";
import { AsideCard, Kicker, ReadingLayout } from "../components/ui";
import { IconArrowLeft, IconChevronRight } from "../components/icons";
import { monthDay } from "../lib/format";
import { PhoneBar } from "../components/shell";
import type { Screen } from "../components/shell";

export const handle: Screen = { tab: "topics", home: "topics", name: "五育并举" };
export { pageHeaders as headers } from "../lib/api.server";
export const { clientLoader, shouldRevalidate } = pageReuse<typeof loader>();

export async function loader({ request }: Route.LoaderArgs) {
  const data = await loadOr404<FiveEducationResponse>("/api/site/five-education", { signal: request.signal });
  return cachedPage(300, { data });
}

export function meta({ location, loaderData }: Route.MetaArgs) {
  const topic = loaderData?.data.topic;
  return pageMeta({
    title: `${topic?.name ?? "五育并举"} 最新动态与做法`,
    description: topic?.definition || `${SITE.name} 按德育、智育、体育、美育、劳动教育五条线整理的育人动态。`,
    path: location.pathname,
    image: `/og/topics/five-education.png`,
    jsonLd: breadcrumbLd([
      { name: SITE.name, path: "/" },
      { name: "主题", path: "/topics" },
      { name: topic?.name ?? "五育并举", path: "/topics/five-education" },
    ]),
  });
}

export default function FiveEducation() {
  const { data } = useLoaderData<typeof loader>();
  const { topic } = data;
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
      <PhoneBar back={{ to: "/topics", label: "全部主题" }} title={topic.name} />
      <Link to="/topics" className="hidden items-center gap-1.5 py-2 text-[13px] text-ink-3 transition-colors hover:text-accent lg:inline-flex"><IconArrowLeft size={14} /> 返回全部主题</Link>
      <header className="mb-6 pt-3 lg:pt-1">
        <Kicker>{topic.groupName}</Kicker>
        <h1 data-page-title="" className="mt-2 page-title-sm">{topic.name}</h1>
        <p className="page-deck max-w-[760px] text-pretty">{topic.definition}</p>
        <p className="page-meta">共 <span className="num font-semibold text-ink-2">{total}</span> 篇相关动态，按五条线分开看。</p>
      </header>

      <nav aria-label="五育总览" className="mb-7">
        <div className="flex items-baseline justify-between gap-3 border-b border-line-strong pb-2">
          <h2 className="section-title">五育总览</h2>
          <span className="text-[12px] text-ink-4">按五条线阅读</span>
        </div>
        <div className="grid grid-cols-1 divide-y divide-line-soft border-b border-line-strong sm:grid-cols-5 sm:divide-x sm:divide-y-0">
          {data.lanes.map((lane, index) => (
            <a
              key={lane.key}
              href={`#${lane.key}`}
              className="group flex items-center gap-3 py-3.5 transition-colors sm:flex-col sm:items-start sm:gap-2 sm:px-4 sm:py-4"
            >
              <span className="num w-6 shrink-0 text-[12px] text-ink-4">{String(index + 1).padStart(2, "0")}</span>
              <span className="min-w-0 flex-1 whitespace-nowrap text-[16px] font-semibold leading-[1.5] text-ink transition-colors group-hover:text-accent">{lane.name}</span>
              <span className={`num shrink-0 whitespace-nowrap text-[12.5px] ${lane.topicHref ? "font-medium text-accent" : "text-ink-3"}`}>
                {lane.topicHref ? <>进入主题 <IconChevronRight size={12} className="inline transition-transform group-hover:translate-x-0.5" /></> : <>{lane.total} 篇</>}
              </span>
            </a>
          ))}
        </div>
      </nav>

      {data.policy.length > 0 && (
        <section aria-labelledby="five-policy" className="mb-7">
          <div className="border-b border-line-soft pb-2">
            <h2 id="five-policy" className="section-title">国家层面的部署</h2>
          </div>
          <ul className="border-b border-line-soft">
            {data.policy.map((it) => <LaneRow key={it.id} item={it} />)}
          </ul>
        </section>
      )}

      {data.lanes.map((lane) => (
        <section key={lane.key} id={lane.key} aria-labelledby={`lane-${lane.key}`} className="mb-7 scroll-mt-[calc(var(--bar-h)+16px)]">
          <div className="flex items-baseline justify-between gap-3 border-b border-line-soft pb-2.5">
            <h2 id={`lane-${lane.key}`} className="section-title">{lane.name}</h2>
            {lane.topicHref ? (
              <Link viewTransition to={lane.topicHref} className="group inline-flex shrink-0 items-center gap-0.5 text-[12.5px] font-medium text-accent hover:text-accent-ink">看相关主题 <IconChevronRight size={12} className="transition-transform group-hover:translate-x-0.5" /></Link>
            ) : (
              <span className="num shrink-0 text-[12.5px] text-ink-4">{lane.total} 篇</span>
            )}
          </div>
          <p className="mt-2.5 text-[12.5px] leading-[1.7] text-ink-4">{lane.note}</p>
          {lane.items.length === 0 ? (
            lane.topicHref ? (
              <div className="mt-3 flex items-center justify-between gap-3 border-b border-line-soft py-4">
                <span className="text-[13px] leading-[1.7] text-ink-3">全部公开动态都在德育这一育里，按主题分开看。</span>
                <Link viewTransition to={lane.topicHref} className="inline-flex shrink-0 items-center gap-0.5 text-[12.5px] font-medium text-accent">进入主题 <IconChevronRight size={12} /></Link>
              </div>
            ) : (
              <p className="mt-3 border-b border-line-soft py-4 text-[13px] text-ink-4">这一条线的专项信源还在补充，暂时没有内容。</p>
            )
          ) : (
            <ul className="border-b border-line-soft">
              {lane.items.map((it) => <LaneRow key={it.id} item={it} />)}
            </ul>
          )}
          {lane.total > lane.items.length && (
            <p className="mt-2 text-[12px] text-ink-4">还有 <span className="num">{lane.total - lane.items.length}</span> 篇较早的内容，可在全部动态里按关键词查找。</p>
          )}
        </section>
      ))}
    </ReadingLayout>
  );
}

function LaneRow({ item }: { item: FiveEducationItem }) {
  return (
    <li className="border-t border-line-soft">
      <Link viewTransition to={`/items/${item.id}`} className="group grid grid-cols-[64px_minmax(0,1fr)] gap-3 py-3">
        <span className="num text-[12px] leading-[1.7] text-ink-4">{monthDay(item.at)}</span>
        <span className="min-w-0">
          <span className="block text-[14px] font-semibold leading-[1.6] text-ink transition-colors group-hover:text-accent">{item.title}</span>
          <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] text-ink-4">
            <span className="truncate">{item.sourceName}</span>
            {item.topic && <><span aria-hidden="true">·</span><span className="text-ink-3">{item.topic.name}</span></>}
          </span>
        </span>
      </Link>
    </li>
  );
}
