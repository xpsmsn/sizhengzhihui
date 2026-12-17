import { useLoaderData } from "react-router";
import { EmptyState, IntentLink } from "../components/ui";
import { Kicker } from "../components/ui";
import { IconChevronDown, IconChevronRight, IconInfo } from "../components/icons";
import type { HotEntryView, HotResponse, TopicsResponse } from "@aihot/contracts/site";
import { subjectAfter, withSubject } from "@aihot/site";
import { apiGet, cachedPage, loadOr404 } from "../lib/api.server";
import { pageReuse } from "../lib/page-state";
import { pageMeta } from "../lib/seo";
import { monthDayTime } from "../lib/format";
import { PhoneBar } from "../components/shell";
import type { Screen } from "../components/shell";
import { groupHot, type HotLayout, type HotSection } from "../features/hot";

export const handle: Screen = { tab: "hot", name: "近期关注" };
export { pageHeaders as headers } from "../lib/api.server";
export const { clientLoader, shouldRevalidate } = pageReuse<typeof loader>();

export async function loader({ request }: { request: Request }) {
  const [hot, topics] = await Promise.all([
    loadOr404<HotResponse>("/api/site/hot", { signal: request.signal }),
    apiGet<TopicsResponse>("/api/site/topics", { signal: request.signal }).catch(() => null),
  ]);
  const definitions = Object.fromEntries((topics?.topics ?? []).map((t) => [t.slug, t.definition] as const));
  return cachedPage(120, { hot, definitions });
}

export function meta() {
  return pageMeta({
    title: withSubject("近期关注"),
    description: subjectAfter("过去 14 天", "圈") + "精选文章：按重要度排序，同一事件只计一席，并按站内主题分组。",
    path: "/hot",
    image: "/og/pages/hot.png",
  });
}

const CN_NUM = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九", "十"] as const;
const countWords = (n: number) => (n >= 1 && n <= 10 ? CN_NUM[n]! : String(n));
const pad = (n: number) => String(n).padStart(2, "0");
const OTHER_LABEL = "其他要闻";
const OTHER_NOTE = "暂未归入站内主题";

/** 标题链到条目页；after 覆盖层让整块可点，块内独立链接用 z-10 盖住它。 */
function StoryLink({ e, className = "" }: { e: HotEntryView; className?: string }) {
  const to = e.itemId ? "/items/" + e.itemId : "/story/" + e.story.publicId;
  return <IntentLink viewTransition to={to} className={"transition-colors after:absolute after:inset-0 after:content-[''] " + className}>{e.story.title}</IntentLink>;
}

const countLine = (e: HotEntryView) => e.sourceCount + " 个来源 · " + (e.reportCount ?? 1) + " 篇报道";
function sourceLine(e: HotEntryView): string {
  const names = e.sourceNames.slice(0, 3).join("、");
  const more = !names ? e.sourceCount + " 个来源" : e.sourceCount > 3 ? " 等 " + e.sourceCount + " 个来源" : "";
  return names + more + " · " + (e.reportCount ?? 1) + " 篇报道";
}

/** 头条右侧的版面牌：期号与报道量，不再把内部评分摆给读者。 */
function LeadPlate({ e, no }: { e: HotEntryView; no: number }) {
  return (
    <aside className="well flex items-end justify-between gap-6 rounded-panel px-6 py-5 lg:flex-col lg:items-stretch lg:gap-0">
      <div>
        <div className="text-[12px] tracking-[0.12em] text-ink-4">本期头条</div>
        <div className="num mt-1 text-[52px] font-black leading-none tracking-[-0.03em] text-accent lg:text-[64px]">{pad(no)}</div>
      </div>
      <div className="flex gap-5 text-[13px] text-ink-3 lg:mt-5 lg:flex-col lg:gap-2 lg:border-t lg:border-line lg:pt-4">
        <span className="whitespace-nowrap">来源 <b className="num text-ink">{e.sourceCount}</b> 个</span>
        <span className="whitespace-nowrap">报道 <b className="num text-ink">{e.reportCount ?? 1}</b> 篇</span>
      </div>
    </aside>
  );
}

function Masthead({ hot, topicCount, reports }: { hot: HotResponse; topicCount: number; reports: number }) {
  const days = Math.round(hot.windowHours / 24);
  return (
    <header className="border-b-2 border-ink pb-6">
      <div className="flex items-baseline justify-between gap-4 text-[12px] text-ink-4">
        <span className="num">{hot.computedAt ? monthDayTime(hot.computedAt) : ""}</span>
        <span>每 {days} 天更新</span>
      </div>
      <div className="flex flex-col items-start gap-4 pt-4 sm:flex-row sm:items-end sm:justify-between sm:gap-8">
        <div className="min-w-0">
          <h1 data-page-title="" className="font-display text-[34px] font-bold leading-none tracking-[0.04em] text-ink sm:text-[56px] lg:text-[72px]">近期关注</h1>
          <p className="mt-2 text-[12px] text-ink-4 sm:hidden">过去 <span className="num">{days}</span> 天 · <span className="num">{hot.entries.length}</span> 条精选 · <span className="num">{topicCount}</span> 个议题 · <span className="num">{reports}</span> 篇报道</p>
        </div>
        <div className="hidden sm:flex items-stretch overflow-hidden rounded-panel bg-bg-sunk">
          <div className="flex min-w-[112px] flex-col items-center justify-center px-4 py-4">
            <div className="num text-[46px] font-black leading-none tracking-[-0.04em] text-ink lg:text-[60px]">{hot.entries.length}</div>
            <div className="mt-1.5 text-[12px] text-ink-3">条精选</div>
          </div>
          <div className="flex flex-col justify-center gap-1.5 border-l border-line px-4 py-4 text-[12px] text-ink-4">
            <div>过去 <b className="num text-ink-2">{days}</b> 天</div>
            <div><b className="num text-ink-2">{topicCount}</b> 个议题</div>
            <div><b className="num text-ink-2">{reports}</b> 篇报道</div>
          </div>
        </div>
      </div>
    </header>
  );
}

function LeadLine({ layout, days, total }: { layout: HotLayout; days: number; total: number }) {
  if (total === 1) {
    return <p className="border-b border-line py-3.5 text-[15px] text-ink-2">这 {days} 天，只有 1 条值得看</p>;
  }
  if (layout.topicCount <= 1) {
    return <p className="border-b border-line py-3.5 text-[15px] text-ink-2">这 {days} 天，思政圈在聊同一件事</p>;
  }
  return (
    <div className="flex flex-wrap items-baseline gap-x-8 gap-y-2 border-b border-line py-3.5">
      <p className="text-[18px] font-bold text-ink">这 {days} 天，思政圈在聊 <span className="text-accent">{countWords(layout.topicCount) + "件事"}</span></p>
      <ol className="grid grid-cols-2 gap-x-5 gap-y-2 text-[12.5px] text-ink-3 lg:ml-auto lg:flex lg:flex-wrap lg:items-baseline lg:gap-x-5 lg:gap-y-1">
        {layout.sections.map((s) => (
          <li key={s.no} className="flex min-w-0 items-baseline gap-1.5">
            <span className="num shrink-0 font-semibold text-accent">{pad(s.no)}</span>
            <span className="truncate">{s.topic?.name ?? OTHER_LABEL}</span>
            {s.lead && <span className="hidden shrink-0 text-accent sm:inline">· 头条</span>}
            <span className="num ml-auto shrink-0 text-ink-4 lg:ml-0">{s.count}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function Lead({ e, no }: { e: HotEntryView; no: number }) {
  return (
    <article className="relative grid gap-x-12 border-b-2 border-ink py-8 lg:grid-cols-[minmax(0,1fr)_300px]">
      <div className="min-w-0">
        <Kicker>头条</Kicker>
        <h2 className="mt-4 text-[26px] font-extrabold leading-[1.3] tracking-[-0.015em] text-ink [text-wrap:balance] sm:text-[36px] lg:text-[42px]">
          <StoryLink e={e} className="hover:text-accent" />
        </h2>
        {e.summary && <p className="mt-5 text-[15.5px] leading-[1.9] text-ink-2 lg:text-[16.5px]">{e.summary}</p>}
        <p className="mt-5 text-[12.5px] text-ink-4">来源：{e.sourceNames.join("、") || countLine(e)}</p>
        <p className="mt-2 text-[12px] text-ink-4 lg:hidden">{countLine(e)}</p>
        {e.topic && (
          <p className="mt-2 text-[12.5px]">
            <IntentLink viewTransition to={"/topics/" + e.topic.slug} className="relative z-10 inline-flex items-center gap-0.5 font-medium text-accent hover:underline">
              议题：{e.topic.name} <IconChevronRight size={12} />
            </IntentLink>
          </p>
        )}
      </div>
      <div className="hidden lg:mt-0 lg:block"><LeadPlate e={e} no={no} /></div>
    </article>
  );
}

function MiniLead({ e, no }: { e: HotEntryView; no: number }) {
  return (
    <article className="relative pb-5">
      <div className="flex items-start gap-4">
        <span className="num pt-1.5 text-[13px] font-semibold text-ink-4">{pad(no)}</span>
        <h3 className="min-w-0 flex-1 text-[19px] font-bold leading-[1.42] tracking-[-0.01em] text-ink lg:text-[23px]">
          <StoryLink e={e} className="hover:text-accent" />
        </h3>
      </div>
      {e.summary && <p className="mt-2 line-clamp-2 pl-[31px] text-[13.5px] leading-[1.8] text-ink-2">{e.summary}</p>}
      <p className="mt-2.5 pl-[31px] text-[12px] text-ink-4">{sourceLine(e)}</p>
    </article>
  );
}

function Rows({ entries, seq }: { entries: HotEntryView[]; seq: Map<number, number> }) {
  return (
    <div className="grid border-t border-line lg:grid-cols-2">
      {entries.map((e, i) => (
        <article key={e.rank} className={"relative py-4 lg:pr-9 " + (i % 2 ? "lg:border-l lg:border-line lg:pl-9" : "") + (i >= 2 ? " border-t border-line-soft" : "")}>
          <div className="flex items-start gap-3">
            <span className="num pt-1 text-[13px] font-semibold text-ink-4">{pad(seq.get(e.rank) ?? 0)}</span>
            <h4 className="min-w-0 flex-1 text-[15.5px] font-bold leading-[1.5] text-ink">
              <StoryLink e={e} className="hover:text-accent" />
            </h4>
          </div>
          {e.summary && <p className="mt-1.5 line-clamp-2 pl-[30px] text-[13px] leading-[1.7] text-ink-3">{e.summary}</p>}
          <p className="mt-2 pl-[30px] text-[12px] text-ink-4">{countLine(e)}</p>
        </article>
      ))}
    </div>
  );
}

function Block({ s, definitions, seq }: { s: HotSection; definitions: Record<string, string>; seq: Map<number, number> }) {
  const [top, ...others] = s.entries;
  if (!top) return null;
  return (
    <section className="grid gap-x-11 border-t border-line-strong pt-7 lg:grid-cols-[230px_minmax(0,1fr)]">
      <div className="min-w-0">
        <div className="num text-[13px] font-black tracking-[0.12em] text-accent">{pad(s.no)}</div>
        <h2 id={"topic-" + (s.topic?.slug ?? "other")} className="mt-1.5 text-[26px] font-black leading-[1.25] tracking-[-0.02em] text-ink lg:text-[28px]">{s.topic?.name ?? OTHER_LABEL}</h2>
        <p className="mt-2.5 text-[12.5px] leading-[1.7] text-ink-4">{s.topic ? definitions[s.topic.slug] ?? "" : OTHER_NOTE}</p>
        <p className="mt-3 text-[12px] text-ink-4"><b className="num text-ink-2">{s.entries.length}</b> 条精选 · <b className="num text-ink-2">{s.entries.reduce((n, e) => n + (e.reportCount ?? 1), 0)}</b> 篇报道</p>
        {s.topic && (
          <IntentLink viewTransition to={"/topics/" + s.topic.slug} className="relative z-10 mt-2 inline-flex items-center gap-0.5 text-[12.5px] font-medium text-accent hover:underline">
            进入主题 <IconChevronRight size={12} />
          </IntentLink>
        )}
      </div>
      <div className="min-w-0">
        <MiniLead e={top} no={seq.get(top.rank) ?? 0} />
        {others.length > 0 && <Rows entries={others} seq={seq} />}
      </div>
    </section>
  );
}

function showMethod() {
  const method = document.getElementById("hot-method") as HTMLDetailsElement | null;
  if (!method) return;
  method.open = true;
  method.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "center" });
}

export default function HotPage() {
  const { hot, definitions } = useLoaderData<typeof loader>();
  const layout = groupHot(hot.entries);
  const days = Math.round(hot.windowHours / 24);
  const reports = hot.entries.reduce((sum, e) => sum + (e.reportCount ?? 1), 0);
  // 全页一条编号线：头条 01，其后按阅读顺序 02、03……不再显示跳号的热度名次。
  const seq = new Map<number, number>();
  if (layout.lead) seq.set(layout.lead.rank, 1);
  for (const s of layout.sections) for (const e of s.entries) if (!seq.has(e.rank)) seq.set(e.rank, seq.size + 1);
  return (
    <div className="mx-auto max-w-[1120px] pb-12">
      <PhoneBar title="近期关注" actions={
        <button type="button" onClick={showMethod} className="flex h-11 items-center gap-1 px-3 text-[14px] text-accent active:opacity-50">
          <IconInfo size={17} /> 说明
        </button>
      } />
      {!layout.lead ? (
        <div className="card rounded-sheet"><EmptyState title="暂时没有精选内容">近 14 天还没有精选文章，请稍后再来查看。</EmptyState></div>
      ) : (
        <>
          <Masthead hot={hot} topicCount={layout.topicCount} reports={reports} />
          <LeadLine layout={layout} days={days} total={hot.entries.length} />
          <Lead e={layout.lead} no={seq.get(layout.lead.rank) ?? 1} />
          {layout.sections.map((s) => <Block key={s.no} s={s} definitions={definitions} seq={seq} />)}
          <footer className="mt-8 border-t border-line pt-4 text-[12px] text-ink-4">
            {hot.computedAt && <><span className="num">{monthDayTime(hot.computedAt)}</span> 更新 · </>}按重要度排序 · 同一事件只计一席 · 议题取自站内主题
          </footer>
        </>
      )}
      <details id="hot-method" className="disclosure group/method mt-8 scroll-mt-[calc(var(--bar-h)+16px)] text-[12px] text-ink-4">
        <summary className="flex items-center gap-1.5 py-1 transition-colors hover:text-ink-2"><IconInfo size={15} />近期关注是什么？<span className="ml-auto inline-flex items-center gap-0.5"><span className="group-open/method:hidden">了解说明</span><span className="hidden group-open/method:inline">收起</span><IconChevronDown size={13} className="transition-transform duration-200 group-open/method:rotate-180" /></span></summary>
        <div className="max-w-[760px] space-y-2 pb-2 pl-[21px] pt-2 leading-[1.75] text-ink-3">
          <p>近期关注展示过去 14 天内经编辑精选的文章，按重要程度排列。它反映文章的阅读价值与信息质量，不代表全网讨论热度。</p>
          <p>页面按站内主题把同一件事的多篇文章归到一个议题下；议题取自站内主题标签，一条内容没有标签时归入「其他要闻」。</p>
          <p>点击标题可进入文章详情页查看完整内容。每篇文章标注了来源与分类，便于按需追踪。</p>
        </div>
      </details>
    </div>
  );
}
