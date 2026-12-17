import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Form, Link, useLocation, useNavigation, useSearchParams } from "react-router";
import { type FeedItemSummary, type GroupInfo, type GroupReport, type GroupReportsResponse, type MediaView, type TimelineCard, type TimelineFilters, type TimelineResponse } from "@aihot/contracts/site";
import { CATEGORY_GROUPS, CATEGORY_KEYS, CATEGORY_LABELS, CHANNEL_LABELS, groupKeyOf, type CategoryKey, type ChannelKey } from "@aihot/contracts/taxonomy";
import { beijingDate, beijingWeekday } from "@aihot/contracts/time";
import { ITEM_COPY, SITE } from "@aihot/site";
import { RingMark, Wordmark } from "@aihot/site/brand/Logo.tsx";
import { IconArrowUpRight, IconBookmark, IconCheck, IconChevronDown, IconChevronRight, IconClose, IconFilter, IconSearch } from "../components/icons";
import { EmptyState, IntentLink, PillTabs, SameEventBadge, SelectedBadge, SourceAvatar, TagLink } from "../components/ui";
import { Collapse, Lightbox, Sheet, openSearch } from "../components/ui/overlays";
import { BarButton, PhoneBar } from "../components/shell";
import { QuotedLine } from "./item";
import { rememberPreview } from "./item";
import { isHydrated, isReload, markRead, readSnapshot, restoreAnchor, saveSnapshot, sessionCache, toggleStar, useIsStarred, useReadSet, useSaveOnLeave } from "../lib/local-state";
import { monthDay, monthDayTime, slotClock, weekdayShort } from "../lib/format";
import { filterParams, listPath } from "../lib/seo";

// One report in a feed. Desktop (≥ 961px): a white card beside the time rail. Phones: a compact row with
// the time in the source line, the bookmark at hand, the reason in one line and duplicate reports
// behind one button that opens a sheet. One markup, two presentations.

export interface FeedItemProps {
  item: FeedItemSummary;
  group?: GroupInfo | null;
  filters?: TimelineFilters;
  read?: boolean;
  onOpen?: (id: string) => void;
  showTags?: boolean;
  /** 全部动态才打开：精选页的条目已过门槛，分数不再提供信息。 */
  showScore?: boolean;
  at?: string;
  anchorTime?: string | null;
}

export const FeedItem = memo(function FeedItem({ item, group, filters, read = false, onOpen, showTags = false, showScore = false, at, anchorTime }: FeedItemProps) {
  const isX = item.channel === "x" && !!item.x;
  const clock = at ? slotClock(at, anchorTime ?? item.publishedTime) : null;
  const multi = !!group && group.reportCount > 1;
  const clockMark = multi ? "首报" : "";
  const clockTitle = multi ? `事件首篇报道的时间${clock?.title ? `；${clock.title}` : ""}` : clock?.title;
  const open = () => {
    rememberPreview(item);
    onOpen?.(item.id);
  };
  const showSources = !!group && (group.additionalSourceCount > 0 || group.reportCount > 1);
  // 分类和标签同词只留分类（它带筛选），"其他"是占位标签，都不进读者视野。
  const categoryLabel = item.category ? CATEGORY_LABELS[item.category] : null;
  const tagList = item.tags.filter((t) => t !== "其他" && t !== categoryLabel);
  const tags = showTags ? tagList.slice(0, 3) : [];
  return (
    <article className="group relative min-w-0 lg:border-t lg:border-line-soft lg:pb-4 lg:pt-4" data-item-id={item.id}><header className="flex min-h-[22px] items-center gap-1.5 text-[12.5px] leading-[18px] text-ink-4 lg:min-h-[18px] lg:gap-2"><SourceLine item={item} className="text-ink-4" />{/* Read is never colour alone: the word "已读" marks it for everyone (决策 P0-6). */}{read && <span className="shrink-0 rounded-full bg-bg-sunk px-1.5 text-[12px] leading-4 text-read-mark">已读</span>}{at && (clock?.text || clockMark) && (
          <time dateTime={at} title={clockTitle} className="mono shrink-0 text-[12px] lg:hidden">{clock?.text}{clockMark}</time>
        )}{showScore && item.score !== null && (
          // 未过门槛的稿子也在这一页，分数是唯一的质量信号；50 分以下再压一档，读起来一眼能跳过。
          <span className={`num shrink-0 text-[11.5px] leading-none ${item.score < 50 ? "text-ink-4/70" : "text-ink-4"}`} title={`模型推荐分 ${Math.round(item.score)}，仅供参考`}>{Math.round(item.score)}</span>
        )}{item.selected && (
          <span className="hidden lg:inline-flex">{item.sameEvent ? <SameEventBadge /> : <SelectedBadge />}</span>
        )}<span className="ml-auto flex shrink-0 items-center pl-2"><span className="-my-[11px] -mr-3 inline-flex lg:-my-1 lg:mr-0"><StarButton item={item} className="size-11 lg:size-[26px]" /></span></span></header>{isX ? (
        item.summary ? <p className={`mt-1.5 whitespace-pre-line text-[15px] leading-[1.75] line-clamp-5 lg:mt-2 lg:line-clamp-4 ${read ? "text-ink-4" : "text-ink"}`}><IntentLink viewTransition to={`/items/${item.id}`} onClick={open} aria-label={`查看 ${item.x!.authorName} 的帖子${read ? "（已读）" : ""}`} className="after:absolute after:inset-0 after:content-['']">{item.summary}</IntentLink></p> : <IntentLink viewTransition to={`/items/${item.id}`} onClick={open} aria-label={`查看 ${item.x!.authorName} 的帖子${read ? "（已读）" : ""}`} className="absolute inset-0" />
      ) : (
        <><h3 className={`mt-1.5 line-clamp-3 text-[16px] font-semibold leading-[1.55] transition-colors group-hover:text-accent lg:mt-2 lg:line-clamp-none lg:leading-[1.55] ${read ? "text-ink-4" : "text-ink"}`}><IntentLink viewTransition to={`/items/${item.id}`} onClick={open} aria-label={read ? `${item.title}（已读）` : undefined} className="block after:absolute after:inset-0 after:content-['']">{item.title}</IntentLink></h3>{item.summary && <p className={`mt-1 line-clamp-2 text-[14px] leading-[1.7] lg:mt-2 lg:line-clamp-3 lg:text-[15px] lg:leading-[1.75] ${read ? "text-ink-4" : "text-ink-3"}`}>{item.summary}</p>}</>
      )}{isX && item.x!.media.length > 0 && <MediaThumbs media={item.x!.media} className="mt-2.5" />}{isX && item.x!.quoted?.text && <QuotedLine quoted={item.x!.quoted} />}{(tags.length > 0 || (showTags && categoryLabel)) && (
        <div className="relative z-10 mt-2 hidden flex-wrap gap-1.5 lg:flex">{showTags && categoryLabel && (
            <Link to={`/all?category=${item.category}`} className="text-[12px] text-ink-4 hover:text-accent">{categoryLabel}</Link>
          )}{tags.map((t) => <TagLink key={t} tag={t} />)}</div>
      )}{/* Phones: category and the first two tags on every feed (决策 P1-2), under the reason. */}{(categoryLabel || tagList.length > 0) && (
        <div className="relative z-10 mt-2 flex flex-wrap gap-1.5 lg:hidden">{categoryLabel && (
            <Link to={`/all?category=${item.category}`} className="text-[12px] text-ink-4 hover:text-accent">{categoryLabel}</Link>
          )}{tagList.slice(0, 2).map((t) => <TagLink key={t} tag={t} />)}</div>
      )}{item.sameEvent && (
        <p className="relative z-10 mt-2 line-clamp-1 text-[12.5px] text-ink-4">同主题推荐<Link viewTransition to={`/items/${item.sameEvent.id}`} className="text-ink-3 transition-colors hover:text-accent">《{item.sameEvent.title}》</Link></p>
      )}{group && showSources && (
        <div className="mt-2 hidden lg:block"><GroupSources group={group} filters={filters} parentId={item.id} /></div>
      )}{item.reason && (
        <div className="mt-1 lg:mt-3 lg:border-t lg:border-line-soft lg:pt-3"><p className="line-clamp-2 text-[13px] leading-[1.65] text-note lg:line-clamp-none lg:leading-[1.75]">{`${ITEM_COPY.reasonLabel}：`}{item.reason}</p></div>
      )}{/* Phones: duplicate reports open in a sheet. */}{group && showSources && <GroupButton group={group} filters={filters} parentId={item.id} />}</article>
  );
});

export function SourceLine({ item, className = "" }: { item: Pick<FeedItemSummary, "source" | "x" | "channel">; className?: string }) {
  if (item.channel === "x" && item.x) {
    return <span className={`flex min-w-0 items-center gap-1.5 ${className}`}><SourceAvatar name={item.x.authorName} avatarUrl={item.x.avatarUrl} avatarSrcSet={item.x.avatarSrcSet} size={16} /><span className="truncate text-ink-3">{item.x.authorName}</span><span className="hidden shrink-0 text-ink-4 min-[400px]:inline">@{item.x.handle}</span></span>;
  }
  return <span className={`min-w-0 truncate ${className}`}>{item.source.name}</span>;
}

export function MediaThumbs({ media, className = "" }: { media: MediaView[]; className?: string }) {
  const [index, setIndex] = useState<number | null>(null);
  const images = media.filter((m) => m.kind === "image").map((m) => ({ src: m.fullUrl ?? m.url, alt: m.alt }));
  const shown = media.slice(0, 4);
  if (shown.length === 0) return null;
  return (
    <><div className={`flex gap-1.5 overflow-hidden ${className}`}>{shown.map((m) => {
        const Wrapper = m.kind === "image" ? "button" : "span";
        return (
        <Wrapper key={m.url} {...(m.kind === "image" ? { type: "button" as const, "aria-label": `查看图片${m.alt ? `：${m.alt}` : ""}`, onClick: (e: React.MouseEvent) => { e.preventDefault(); e.stopPropagation(); setIndex(images.findIndex((image) => image.src === (m.fullUrl ?? m.url))); } } : {})} className={`relative ${m.kind === "image" ? "z-10 cursor-zoom-in" : ""} shrink-0 overflow-hidden rounded-control border border-line-soft bg-bg-sunk ${shown.length === 1 ? "max-w-[240px]" : "w-[112px]"}`}><img src={m.poster ?? m.url} srcSet={m.srcSet} sizes={shown.length === 1 ? `${m.width && m.height ? Math.min(240, Math.ceil(112 * m.width / m.height)) : 240}px` : "112px"} width={m.width ?? undefined} height={m.height ?? undefined} alt={m.alt ?? ""} loading="lazy" decoding="async" className={`h-[112px] object-cover ${shown.length === 1 ? "w-auto max-w-[240px]" : "w-[112px]"}`} />{m.kind === "video" && (
            <span className="absolute inset-0 grid place-items-center" aria-hidden="true"><span className="grid size-8 place-items-center rounded-full bg-black/55 text-white"><svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" className="ml-px"><path d="M7 4.5v15a1 1 0 001.5.87l13-7.5a1 1 0 000-1.74l-13-7.5A1 1 0 007 4.5z" /></svg></span></span>
          )}</Wrapper>
      ); })}</div><Lightbox images={images} index={index} onIndex={setIndex} onClose={() => setIndex(null)} /></>
  );
}

type Starrable = Pick<FeedItemSummary, "id" | "title" | "summary" | "source" | "publishedAt" | "score" | "selected">;

export function useStar(item: Starrable) {
  const on = useIsStarred(item.id);
  const [pulse, setPulse] = useState(0);
  const toggle = () => {
    const added = toggleStar({
      id: item.id, title: item.title, summary: item.summary, sourceName: item.source.name,
      publishedAt: item.publishedAt, score: item.score, aiSelected: item.selected,
    });
    if (added) setPulse((p) => p + 1);
  };
  return { on, toggle, pulse };
}

export function StarButton({ item, size, className = "size-[26px]", label }: { item: Starrable; size?: number; className?: string; label?: boolean }) {
  const { on, toggle, pulse } = useStar(item);
  const box = label ? "h-8 gap-1.5 rounded-control border border-line px-2.5 text-[12.5px] font-medium" : className;
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label={on ? "取消收藏" : "收藏"}
      title={on ? "取消收藏" : "收藏"}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        toggle();
      }}
      style={size && !label ? { width: size, height: size } : undefined}
      className={`relative z-10 inline-flex shrink-0 items-center justify-center rounded-control transition-colors duration-150 ${on ? "text-accent" : "text-ink-4 hover:bg-bg-sunk hover:text-ink-2"} ${box}`}
    ><span key={pulse} className={`flex ${pulse ? "anim-bump" : ""}`}><IconBookmark size={label ? 14 : size ? Math.round(size * 0.6) : 16} filled={on} /></span>{label && <span>{on ? "已收藏" : "收藏"}</span>}</button>
  );
}

const reportsUrl = (factId: string, filters: TimelineFilters | undefined) =>
  listPath(`/api/site/groups/${encodeURIComponent(factId)}/reports`, filters ? filterParams(filters) : {});
const labelOf = (group: GroupInfo) => (group.additionalSourceCount > 0 ? `另有 ${group.additionalSourceCount} 家信源报道` : `${group.reportCount} 篇报道`);

// The groups left open in each history entry, with what they showed (null: still loading): back from an
// item finds them open again. In memory for back within the app; in session storage for a page the
// browser reloaded on back/forward.
const openGroups = sessionCache<{ savedAt: number; groups: Record<string, GroupReport[] | null> }>("aihot:open-groups:", 30 * 60 * 1000);

function remember(entry: string, key: string, reports: GroupReport[] | null | undefined) {
  const groups = openGroups.peek(entry)?.groups;
  if (reports === undefined && !(groups && key in groups)) return;
  const next = { ...(groups ?? openGroups.read(entry)?.groups) };
  if (reports === undefined) delete next[key];
  else next[key] = reports;
  openGroups.set(entry, { savedAt: Date.now(), groups: next });
}

/**
 * A fact's reports under the list's filters, read by `load`. Read `again` (on return), the rows shown stay
 * until the new ones arrive, and a group with no reports left shows none.
 */
function useReports(url: string, saved: GroupReport[] | null = null) {
  const [state, setState] = useState({ url, reports: saved, loading: false, error: false });
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), [url]);
  const current = state.url === url ? state : { url, reports: null, loading: false, error: false };
  const load = async (again = false) => {
    request.current?.abort();
    const controller = (request.current = new AbortController());
    setState((s) => ({ url, reports: s.url === url ? s.reports : null, loading: true, error: false }));
    try {
      const res = await fetch(url, { signal: controller.signal });
      if (!res.ok && !(again && res.status === 404)) throw new Error(String(res.status));
      const reports = res.ok ? ((await res.json()) as GroupReportsResponse).reports : [];
      if (!controller.signal.aborted) setState({ url, reports, loading: false, error: false });
    } catch {
      if (!controller.signal.aborted) setState((s) => ({ ...s, loading: false, error: !s.reports }));
    }
  };
  const restore = (reports: GroupReport[] | null) => setState({ url, reports, loading: false, error: false });
  return { ...current, load, restore };
}

function Toggle({ open, onToggle, children }: { open: boolean; onToggle: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-expanded={open}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onToggle();
      }}
      className="relative z-10 inline-flex items-center gap-0.5 text-ink-4 transition-colors hover:text-accent text-[12.5px]"
    >{children}<IconChevronDown size={13} className={`transition-transform duration-200 ${open ? "rotate-180" : ""}`} /></button>
  );
}

function Panel({ open, children }: { open: boolean; children: ReactNode }) {
  return <Collapse open={open} className="relative z-10"><div className="mt-2 rounded-control bg-bg-sunk px-3 py-2 dark:bg-bg-muted/60">{children}</div></Collapse>;
}

function LoadState({ loading, error, onRetry, empty }: { loading: boolean; error: boolean; onRetry: () => void; empty: boolean }) {
  if (loading && empty) return <div className="space-y-2 py-1">{[0, 1].map((i) => <div key={i} className="skeleton h-4" />)}</div>;
  if (error) return <button type="button" onClick={onRetry} className="min-h-11 py-1 text-[12.5px] text-hot lg:min-h-0">暂时无法加载，点此重试</button>;
  return null;
}

export function GroupSources({ group, filters, parentId }: { group: GroupInfo; filters?: TimelineFilters; parentId: string }) {
  const entry = useLocation().key;
  const key = `${group.factId}|${parentId}`;
  const saved = openGroups.peek(entry)?.groups[key];
  const [open, setOpen] = useState(saved !== undefined);
  const reports = useReports(reportsUrl(group.factId, filters), saved);
  useEffect(() => {
    const inMemory = openGroups.peek(entry)?.groups[key];
    const restored = inMemory !== undefined ? inMemory : isReload() ? undefined : openGroups.read(entry)?.groups[key];
    if (restored === undefined) return;
    if (inMemory === undefined) {
      setOpen(true);
      reports.restore(restored);
    }
    void reports.load(true);
  }, [entry, key]);
  useEffect(() => {
    remember(entry, key, open ? reports.reports : undefined);
  }, [entry, key, open, reports.reports]);
  const others = (reports.reports ?? []).filter((r) => r.id !== parentId);
  return (
    <div><Toggle
        open={open}
        onToggle={() => {
          setOpen(!open);
          if (!open && !reports.reports && !reports.loading) void reports.load();
        }}
      >{labelOf(group)}</Toggle><Panel open={open}><ul className="divide-y divide-line-soft">{others.map((r) => (
            <li key={r.id} className="flex items-baseline gap-2 py-1.5 text-[13px]"><span className="w-[108px] shrink-0 truncate text-ink-4">{r.source.name}</span><Link viewTransition to={`/items/${r.id}`} className="min-w-0 flex-1 truncate text-ink-2 hover:text-accent">{r.title}</Link><a href={r.originalUrl} target="_blank" rel="noopener noreferrer" aria-label="打开原文" className="shrink-0 text-ink-4 hover:text-accent"><IconArrowUpRight size={13} /></a></li>
          ))}</ul><LoadState loading={reports.loading} error={reports.error} empty={others.length === 0} onRetry={() => reports.load()} /></Panel></div>
  );
}

export function GroupButton({ group, filters, parentId }: { group: GroupInfo; filters?: TimelineFilters; parentId: string }) {
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  return (
    <><button
        type="button"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setMounted(true);
          setOpen(true);
        }}
        aria-expanded={open}
        aria-haspopup="dialog"
        className="relative z-10 mt-2 flex min-h-11 w-full items-center justify-between rounded-tile bg-bg-sunk px-3 py-2 text-left text-[12.5px] text-ink-4 transition-colors active:bg-bg-muted lg:hidden dark:bg-bg-muted/60 dark:active:bg-bg-muted"
      >{labelOf(group)}<IconChevronRight size={14} /></button>{mounted && <GroupSheet open={open} onClose={() => setOpen(false)} group={group} filters={filters} parentId={parentId} />}</>
  );
}

function GroupSheet({ open, onClose, group, filters, parentId }: {
  open: boolean;
  onClose: () => void;
  group: GroupInfo;
  filters?: TimelineFilters;
  parentId: string;
}) {
  const reports = useReports(reportsUrl(group.factId, filters));
  useEffect(() => {
    if (open && !reports.reports && !reports.loading && !reports.error) void reports.load();
  }, [open]);
  const others = (reports.reports ?? []).filter((r) => r.id !== parentId);
  return (
    <Sheet open={open} onClose={onClose} title="同一新闻的其他报道"><div className="px-5"><ul className="divide-y divide-line-soft">{others.map((r) => (
            <li key={r.id} className="flex items-start gap-2 py-3"><Link viewTransition to={`/items/${r.id}`} className="min-w-0 flex-1 active:opacity-60"><span className="block text-[12.5px] text-ink-4">{r.source.name} · <span className="num">{monthDayTime(r.timelineAt)}</span></span><span className="mt-0.5 line-clamp-2 text-[15px] leading-[1.5] text-ink-2">{r.title}</span></Link><a href={r.originalUrl} target="_blank" rel="noopener noreferrer" aria-label="打开原文" className="-mr-2 grid size-11 shrink-0 place-items-center rounded-full text-ink-4 active:bg-bg-sunk"><IconArrowUpRight size={16} /></a></li>
          ))}</ul><div className="py-2"><LoadState loading={reports.loading} error={reports.error} empty={others.length === 0} onRetry={() => reports.load()} /></div></div></Sheet>
  );
}

// Feed filters: the channel and category choice (a row of tabs on desktop, a sheet behind the bar's filter
// button on phones), the phone bar of 精选 and 全部, and search. The tab row is fixed: 全部 plus the four
// 岗位频道 (CATEGORY_GROUPS), identical on 精选 and 全部动态; exact single categories live in the sheet.

export type CategoryFilter = CategoryKey | readonly CategoryKey[] | null;

function hrefWith(base: string, params: URLSearchParams, patch: Record<string, string | null>) {
  const sp = new URLSearchParams(params);
  for (const [k, v] of Object.entries(patch)) {
    if (v === null || v === "") sp.delete(k);
    else sp.set(k, v);
  }
  sp.delete("page");
  sp.delete("cursor");
  const s = sp.toString();
  return s ? `${base}?${s}` : base;
}

function categoryList(category: CategoryFilter): readonly CategoryKey[] {
  if (category == null) return [];
  return typeof category === "string" ? [category] : category;
}

export function categoryParam(category: CategoryFilter): string | null {
  const keys = categoryList(category);
  return keys.length ? keys.join(",") : null;
}

function categoryLabel(category: CategoryFilter): string {
  const keys = categoryList(category);
  const g = groupKeyOf(keys);
  if (g) return CATEGORY_GROUPS.find((x) => x.key === g)!.label;
  return keys.map((k) => CATEGORY_LABELS[k]).join("、");
}

function filterKey(category: CategoryFilter, channel: ChannelKey): string {
  if (channel === "firstParty") return "firstParty";
  const keys = categoryList(category);
  if (keys.length === 0) return "all";
  const g = groupKeyOf(keys);
  return g ? `g:${g}` : `c:${keys[0]}`;
}

function groupOptions(base: string, params: URLSearchParams, noneLabel: string) {
  return [
    { key: "all", label: noneLabel, to: hrefWith(base, params, { category: null, channel: null }) },
    ...CATEGORY_GROUPS.map((g) => ({ key: `g:${g.key}`, label: g.label, to: hrefWith(base, params, { category: g.categories.join(","), channel: null }) })),
  ];
}

function exactOptions(base: string, params: URLSearchParams) {
  return CATEGORY_KEYS.map((k) => ({ key: `c:${k}`, label: CATEGORY_LABELS[k], to: hrefWith(base, params, { category: k, channel: null }) }));
}

export function CategoryTabs({ base, category, channel = "all", layoutId, className = "" }: { base: string; category: CategoryFilter; channel?: ChannelKey; layoutId: string; className?: string }) {
  const [params] = useSearchParams();
  const active = filterKey(category, channel);
  return <PillTabs items={groupOptions(base, params, "全部").map(o => ({ ...o, prefetch: 'intent' as const }))} active={active} layoutId={layoutId} label="筛选" className={className} />;
}

/**
 * The phone bar of 精选 and 全部: the brand, the 精选 | 全部 switch (a filter in use carries over), and
 * buttons for the filter sheet and search.
 */
export function FeedBar({ base, category, channel }: { base: "/" | "/all"; category: CategoryFilter; channel: ChannelKey }) {
  const [params] = useSearchParams();
  const [sheet, setSheet] = useState(false);
  const scope = (to: string) => hrefWith(to, params, { q: null, tab: null, search: null });
  const filtered = filterKey(category, channel) !== "all";
  return (
    <><PhoneBar leading={
          <Link to="/" aria-label={`${SITE.name} 首页`} className="flex h-11 items-center pl-2.5 pr-2 text-ink">
            <Wordmark size={17} />
          </Link>
        } center={
          <PillTabs
            size="sm"
            layoutId="feed-scope"
            label="看精选或全部"
            active={base === "/" ? "featured" : "all"}
            items={[
              { key: "featured", label: "精选", to: scope("/"), resetScroll: true, prefetch: 'intent' },
              { key: "all", label: "全部", to: scope("/all"), resetScroll: true, prefetch: 'intent' },
            ]}
          />
        } actions={
          <>
            <BarButton label={filtered ? "筛选（已选）" : "筛选"} on={filtered} onClick={() => setSheet(true)}>
              <IconFilter size={21} />
              {filtered && <span aria-hidden="true" className="absolute right-[9px] top-[9px] size-[7px] rounded-full bg-accent ring-2 ring-bg" />}
            </BarButton>
            <SearchButton />
          </>
        } /><FilterSheet open={sheet} onClose={() => setSheet(false)} base={base} active={filterKey(category, channel)} /></>
  );
}

function FilterSheet({ open, onClose, base, active }: { open: boolean; onClose: () => void; base: string; active: string }) {
  const [params] = useSearchParams();
  const row = (o: { key: string; label: string; to: string }) => {
    const on = o.key === active;
    return <li key={o.key}><Link to={o.to} onClick={onClose} aria-current={on ? "true" : undefined} className={`-mx-2 flex h-12 items-center justify-between rounded-tile px-2 text-[16px] transition-colors active:bg-bg-sunk ${on ? "font-semibold text-accent" : "text-ink"}`} >{o.label}{on && <IconCheck size={19} strokeWidth={2.2} />}</Link></li>;
  };
  return <Sheet open={open} onClose={onClose} title="筛选"><ul className="mx-4 divide-y divide-line-soft">{groupOptions(base, params, "不限").map(row)}</ul><p className="px-2 pb-1 pt-4 text-[12px] text-ink-4">按类目细分</p><ul className="mx-4 divide-y divide-line-soft">{exactOptions(base, params).map(row)}</ul></Sheet>;
}

export function ActiveFilters({ base, category, channel, tag }: { base: string; category: CategoryFilter; channel: ChannelKey; tag: string | null }) {
  const [params] = useSearchParams();
  const label = channel === "firstParty" ? CHANNEL_LABELS.firstParty : categoryList(category).length ? categoryLabel(category) : null;
  if (!label && !tag) return null;
  const chip = "inline-flex min-h-11 max-w-full items-center gap-1 rounded-full bg-accent-soft pl-3 pr-2 text-[13px] font-medium text-accent transition-opacity active:opacity-60";
  return (
    <div className="flex flex-wrap gap-2 pb-3 pt-1 lg:hidden">{label && (
        <Link to={hrefWith(base, params, { category: null, channel: null })} aria-label={`取消筛选：${label}`} className={chip}>只看{label}<IconClose size={14} strokeWidth={2} /></Link>
      )}{tag && (
        <Link to={hrefWith(base, params, { tag: null })} aria-label={`取消标签：${tag}`} className={chip}><span className="truncate">#{tag}</span><IconClose size={14} strokeWidth={2} className="shrink-0" /></Link>
      )}</div>
  );
}

function SearchButton() {
  return <BarButton label="搜索" onClick={(event) => openSearch("", event.currentTarget)}><IconSearch size={21} /></BarButton>;
}

function useSlashFocus(ref: React.RefObject<HTMLInputElement | null>) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "/" && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || (e.target as HTMLElement)?.isContentEditable)) {
        e.preventDefault();
        ref.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [ref]);
}

export function SearchField({ defaultValue = "", keep = {} }: { defaultValue?: string; keep?: Record<string, string | null> }) {
  const [value, setValue] = useState(defaultValue);
  const navigation = useNavigation();
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => setValue(defaultValue), [defaultValue]);
  useSlashFocus(inputRef);
  const searching = navigation.state === "loading" && navigation.location?.pathname === "/all" && !!new URLSearchParams(navigation.location.search).get("q");
  const hidden = Object.entries(keep).map(([k, v]) => (v ? <input key={k} type="hidden" name={k} value={v} /> : null));
  return (
    <Form method="get" action="/all" role="search" className="group relative w-full shrink-0 lg:w-60">{hidden}<label htmlFor="site-search" className="sr-only">搜索标题、摘要与正文</label><IconSearch size={16} className={`pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 transition-colors ${searching ? "text-accent" : "text-ink-4 group-focus-within:text-ink-3"}`} /><input ref={inputRef} id="site-search" name="q" value={value} onChange={(e) => setValue(e.target.value)} placeholder="搜索标题、摘要…" maxLength={200} autoComplete="off" className="h-[42px] w-full rounded-full bg-bg-sunk pl-10 pr-10 text-[14px] text-ink outline-none ring-1 ring-inset ring-line-soft transition-[background-color,box-shadow] placeholder:text-ink-4 hover:ring-line-strong focus:bg-surface focus:shadow-[0_0_0_3px_var(--accent-soft)] focus:ring-accent dark:bg-bg-muted/60 dark:focus:bg-surface" />{value ? (
        <button type="button" aria-label="清空" onClick={() => {
            setValue("");
            inputRef.current?.focus();
          }} className="absolute right-3 top-1/2 grid size-6 -translate-y-1/2 place-items-center rounded-full text-ink-4 after:absolute after:-inset-[10px] after:content-[''] transition-colors hover:bg-bg-sunk hover:text-ink" ><IconClose size={13} /></button>
      ) : (
        <kbd className="mono pointer-events-none absolute right-4 top-1/2 hidden -translate-y-1/2 rounded-mark border border-line-strong bg-surface px-1.5 text-[12px] leading-4 text-ink-4 lg:block">/</kbd>
      )}</Form>
  );
}


// The day-grouped feed (精选 home, topics): a time rail with cards on desktop, rows under grey day bars on
// phones. Keeps its place across back navigation and loads further pages. There is no "new items"
// prompt: readers refresh for the latest head — on phones also by tapping the tab again.

const AUTO_BATCHES = 3;

interface ListState {
  version: 2;
  cards: TimelineCard[];
  nextCursor: string | null;
  dayCounts: Record<string, number>;
  collapsed: string[];
  batches: number;
}

function fromResponse(r: TimelineResponse): ListState {
  return { version: 2, cards: r.cards, nextCursor: r.nextCursor, dayCounts: r.dayCounts, collapsed: [], batches: 1 };
}

export function DayHeader({ day, today, count, collapsed, onToggle, aside }: { day: string; today: string; count: number | null; collapsed?: boolean; onToggle?: () => void; aside?: React.ReactNode }) {
  const date = monthDay(day);
  const weekday = beijingWeekday(day);
  const short = weekdayShort(day);
  const phoneRow = (
    <><span className="text-[14px] font-bold text-ink">{day === today ? "今天" : date}</span>{day === today && <span className="text-[12.5px] text-ink-4">{date}</span>}<span className="text-[12.5px] text-ink-4">{short}</span><span className="ml-auto flex items-center gap-1 text-[12.5px] text-ink-4">{aside}{count !== null && (
          <span><span className="num">{count}</span> 条</span>
        )}{onToggle && <IconChevronDown size={15} className={`transition-transform duration-200 ${collapsed ? "-rotate-90" : ""}`} />}</span></>
  );
  return (
    <div className="bleed sticky top-[var(--bar-h)] z-20 bg-daybar lg:mx-0 lg:bg-bg lg:px-0">{/* Phones: a full-width day bar; on the timeline the whole bar folds the day. */}{onToggle ? (
        <button type="button" onClick={onToggle} aria-expanded={!collapsed} aria-label={`${collapsed ? "展开" : "收起"}${date}`} className="flex h-11 w-full items-center gap-2 text-left lg:hidden">{phoneRow}</button>
      ) : (
        <div className="flex h-9 items-center gap-2 lg:hidden">{phoneRow}</div>
      )}{/* Desktop: date text shares the page's left edge, regardless of how many digits it has. */}<div className="hidden h-11 items-center gap-3 lg:flex">{onToggle ? (
          <button type="button" onClick={onToggle} aria-expanded={!collapsed} className="whitespace-nowrap text-left text-[18px] font-semibold leading-6 text-ink">{date}</button>
        ) : (
          <time dateTime={day} className="whitespace-nowrap text-[18px] font-semibold leading-6 text-ink">{date}</time>
        )}{onToggle ? (
          <button
            type="button"
            onClick={onToggle}
            aria-expanded={!collapsed}
            aria-label={collapsed ? `展开${date}` : `收起${date}`}
            className="grid size-6 place-items-center justify-self-center rounded-full text-ink-4 transition-colors hover:bg-bg-sunk hover:text-ink"
          ><IconChevronDown size={14} className={`transition-transform duration-200 ${collapsed ? "-rotate-90" : ""}`} /></button>
        ) : null}<span className="text-[13px] text-ink-4">{weekday}{count !== null && (
            <>{" · "}<span className="num">{count}</span> 条</>
          )}</span>{aside && <span className="ml-auto text-[12px] text-ink-4">{aside}</span>}</div></div>
  );
}

/**
 * One dated slot: the time, the rail (desktop) and the item. As on the original timeline, the rail is a
 * 1px line from this node's centre to the next one's, so the day reads as one continuous thread.
 *
 * `anchorTime` is the source's own precision for that moment: a calendar day (the source printed no
 * clock) or an exact timestamp. A day-only source sits at midnight, so its time of day is unknown —
 * the slot then shows the day instead of a made-up 00:00.
 */
export function TimelineSlot({ at, anchorTime, multi = false, children, fresh = false, delay = 0, dataKey }: { at: string; anchorTime?: string | null; multi?: boolean; children: React.ReactNode; fresh?: boolean; delay?: number; dataKey?: string }) {
  const clock = slotClock(at, anchorTime);
  const clockMark = multi ? "首报" : "";
  const clockTitle = multi ? `事件首篇报道的时间${clock.title ? `；${clock.title}` : ""}` : clock.title;
  return (
    <li
      data-card-key={dataKey}
      className={`group/slot bleed touch:has-[a:active]:bg-bg-sunk/70 lg:mx-0 lg:px-0 lg:touch:has-[a:active]:bg-transparent ${fresh ? "animate-fade-up" : ""}`}
      style={fresh ? { animationDelay: `${delay}ms` } : undefined}
    >{/* Phones: the row without the rail (the item shows its time); a hairline between rows. */}<div className="grid grid-cols-[minmax(0,1fr)] border-b border-line-soft py-3.5 group-last/slot:border-b-0 lg:grid-cols-[64px_22px_minmax(0,1fr)] lg:border-b-0 lg:py-0"><time dateTime={at} title={clockTitle} className="mono hidden text-ink-3 lg:block lg:pt-[17px] lg:text-[12.5px] lg:font-semibold lg:leading-6">{clock.text ?? ""}{clockMark}</time><span aria-hidden="true" className="relative hidden lg:block"><span className="absolute -bottom-[25px] left-[10.5px] top-[29px] w-px bg-line-strong group-last/slot:hidden" /><span className="absolute left-[7.5px] top-[25.5px] size-[7px] rounded-full bg-accent shadow-[0_0_0_4px_var(--bg)] transition-transform duration-300 group-hover/slot:scale-[1.15]" /></span>{children}</div></li>
  );
}

export function Timeline({ initial, filters }: { initial: TimelineResponse; filters: TimelineFilters }) {
  const location = useLocation();
  const navigation = useNavigation();
  const readSet = useReadSet();
  const historyKey = location.key;
  const [state, setState] = useState<ListState>(() => {
    if (isHydrated()) {
      const snap = readSnapshot<ListState>(historyKey);
      if (snap?.data.version === 2 && snap.data.cards.length > 0) return snap.data;
    }
    return fromResponse(initial);
  });
  const restoredRef = useRef(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [freshKeys, setFreshKeys] = useState<Set<string>>(() => new Set());
  const stateRef = useRef(state);
  stateRef.current = state;
  // Filters (i.e. the loader data) changed. A page still loading for the old filters is cancelled, and a
  // response that arrives anyway is dropped (it belongs to another list and cursor). Back or forward to a
  // filter already visited restores what that history entry had loaded and folded; a new one starts over.
  const filterKey = listPath("/api/site/timeline", filterParams(filters));
  const lastFilterKey = useRef(filterKey);
  const pageRequest = useRef<AbortController | null>(null);
  useEffect(() => () => pageRequest.current?.abort(), []);
  useLayoutEffect(() => {
    if (lastFilterKey.current !== filterKey) {
      lastFilterKey.current = filterKey;
      pageRequest.current?.abort();
      pageRequest.current = null;
      setLoadingMore(false);
      setLoadError(false);
      const snap = readSnapshot<ListState>(historyKey);
      if (snap?.data.version === 2 && snap.data.cards.length > 0) {
        setState(snap.data);
        restoreAnchor(snap.anchor, snap.scrollY);
      } else {
        setState(fromResponse(initial));
      }
    }
  }, [filterKey, initial, historyKey]);
  const lastData = useRef({ initial, filterKey });
  useLayoutEffect(() => {
    const prev = lastData.current;
    lastData.current = { initial, filterKey };
    if (prev.initial === initial || prev.filterKey !== filterKey) return;
    pageRequest.current?.abort();
    pageRequest.current = null;
    setLoadingMore(false);
    setLoadError(false);
    setState(fromResponse(initial));
  }, [initial, filterKey]);
  useLayoutEffect(() => {
    if (restoredRef.current) return;
    restoredRef.current = true;
    const snap = readSnapshot<ListState>(historyKey);
    if (!isHydrated()) {
      if (snap?.data.version === 2 && snap.data.cards.length > 0 && !isReload()) {
        setState(snap.data);
        requestAnimationFrame(() => restoreAnchor(snap.anchor, snap.scrollY));
      }
      return;
    }
    if (snap?.data.version === 2 && snap.data.cards.length > 0) restoreAnchor(snap.anchor, snap.scrollY);
  }, [historyKey]);
  useEffect(() => {
    if (navigation.state === "loading" && navigation.location && navigation.location.key !== historyKey) {
      saveSnapshot(historyKey, stateRef.current);
    }
  }, [navigation.state, navigation.location, historyKey]);
  useSaveOnLeave(historyKey, () => stateRef.current);
  const loadMore = useCallback(async () => {
    const s = stateRef.current;
    if (!s.nextCursor || pageRequest.current) return;
    const key = listPath("/api/site/timeline", filterParams(filters));
    const controller = new AbortController();
    pageRequest.current = controller;
    const current = () => lastFilterKey.current === key && !controller.signal.aborted;
    setLoadingMore(true);
    setLoadError(false);
    try {
      const res = await fetch(listPath("/api/site/timeline", { ...filterParams(filters), cursor: s.nextCursor }), { signal: controller.signal });
      if (res.status === 400) {
        const head = await fetch(key, { signal: controller.signal });
        if (!head.ok) throw new Error(String(head.status));
        if (current()) setState(fromResponse((await head.json()) as TimelineResponse));
        return;
      }
      if (!res.ok) throw new Error(String(res.status));
      const page = (await res.json()) as TimelineResponse;
      if (!current()) return;
      setState((prev) => {
        const seen = new Set(prev.cards.map((c) => c.key));
        const added = page.cards.filter((c) => !seen.has(c.key));
        setFreshKeys(new Set(added.map((c) => c.key)));
        return {
          ...prev,
          cards: [...prev.cards, ...added],
          nextCursor: page.nextCursor,
          dayCounts: { ...prev.dayCounts, ...page.dayCounts },
          batches: prev.batches + 1,
        };
      });
    } catch {
      if (current()) setLoadError(true);
    } finally {
      if (pageRequest.current === controller) {
        pageRequest.current = null;
        setLoadingMore(false);
      }
    }
  }, [filters]);
  const sentinel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !state.nextCursor || state.batches >= AUTO_BATCHES) return;
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) void loadMore();
    }, { rootMargin: "900px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [state.nextCursor, state.batches, loadMore]);
  const today = beijingDate(Date.now());
  const days = useMemo(() => {
    const out: Array<{ day: string; cards: TimelineCard[] }> = [];
    for (const c of state.cards) {
      const d = beijingDate(c.anchorAt);
      const last = out[out.length - 1];
      if (last && last.day === d) last.cards.push(c);
      else out.push({ day: d, cards: [c] });
    }
    return out;
  }, [state.cards]);
  const toggleDay = (day: string) =>
    setState((s) => ({ ...s, collapsed: s.collapsed.includes(day) ? s.collapsed.filter((d) => d !== day) : [...s.collapsed, day] }));
  let order = 0;
  return (
    <div className="relative">{days.length === 0 && (
        <div className="lg:card"><EmptyState title="这个筛选下还没有精选内容">换个类别看看，或者去全部动态里找找。</EmptyState></div>
      )}{days.map(({ day, cards }) => {
        const collapsed = state.collapsed.includes(day);
        const count = state.dayCounts[day] ?? cards.length;
        return (
          <section key={day} aria-label={day} className="lg:mb-1"><DayHeader day={day} today={today} count={count} collapsed={collapsed} onToggle={() => toggleDay(day)} /><Collapse open={!collapsed}><ol className="lg:pt-1">{cards.map((c) => {
                    const fresh = freshKeys.has(c.key);
                    const delay = fresh ? Math.min(order++, 10) * 40 : 0;
                    return <TimelineSlot key={c.key} dataKey={c.key} at={c.anchorAt} anchorTime={c.anchorTime} multi={!!c.group && c.group.reportCount > 1} fresh={fresh} delay={delay}><FeedItem item={c.item} group={c.group} filters={filters} read={readSet.has(c.item.id)} onOpen={markRead} at={c.anchorAt} anchorTime={c.anchorTime} /></TimelineSlot>;
                  })}</ol></Collapse></section>
        );
      })}<div ref={sentinel} aria-hidden="true" /><FeedEnd loading={loadingMore} error={loadError} hasMore={!!state.nextCursor} manual={state.batches >= AUTO_BATCHES} empty={state.cards.length === 0} onMore={loadMore} /></div>
  );
}

function FeedEnd({ loading, error, hasMore, manual, empty, onMore }: { loading: boolean; error: boolean; hasMore: boolean; manual: boolean; empty: boolean; onMore: () => void }) {
  return (
    <div className="flex justify-center py-6">{loading ? (
        <span className="inline-flex items-center gap-2 text-[12.5px] text-ink-4"><RingMark className="size-4 text-accent" spinning /> 正在加载</span>
      ) : error ? (
        <button type="button" onClick={onMore} className="h-11 rounded-full border border-hot/30 px-4 text-[13px] text-hot hover:bg-hot-soft lg:h-9">加载失败，点此重试</button>
      ) : hasMore ? (
        manual && (
          <button type="button" onClick={onMore} className="h-11 rounded-full border border-line-strong bg-surface px-5 text-[13px] font-medium text-ink-2 transition-colors hover:border-ink-4 hover:text-ink lg:h-9">加载更多</button>
        )
      ) : (
        !empty && <span className="text-[12px] text-ink-4">已经到底了</span>
      )}</div>
  );
}

export function DayList({ items, todayCount = null, headerAside, showScore = false }: { items: FeedItemSummary[]; todayCount?: number | null; headerAside?: React.ReactNode; showScore?: boolean }) {
  const readSet = useReadSet();
  const today = beijingDate(Date.now());
  const days = useMemo(() => {
    const out: Array<{ day: string; items: FeedItemSummary[] }> = [];
    for (const it of items) {
      const d = beijingDate(it.timelineAt);
      const last = out[out.length - 1];
      if (last && last.day === d) last.items.push(it);
      else out.push({ day: d, items: [it] });
    }
    return out;
  }, [items]);
  return (
    <div>{days.map(({ day, items: list }, i) => (
        <section key={day} aria-label={day}><DayHeader day={day} today={today} count={day === today ? todayCount : null} aside={i === 0 ? headerAside : undefined} /><ol className="lg:pt-1">{list.map((it) => (
              <TimelineSlot key={it.id} at={it.timelineAt} anchorTime={it.publishedTime}><FeedItem item={it} read={readSet.has(it.id)} onOpen={markRead} showTags showScore={showScore} at={it.timelineAt} anchorTime={it.publishedTime} /></TimelineSlot>
            ))}</ol></section>
      ))}</div>
  );
}

/**
 * Numbered pages (the list stays crawlable), with previous / next at the ends. Phones show previous,
 * "2 / 50" and next as large buttons; the numbers stay in the page for crawlers.
 */
export function Pagination({ page, pageCount, href }: { page: number; pageCount: number; href: (p: number) => string }) {
  if (pageCount <= 1) return null;
  const pages = [...new Set([1, pageCount, page - 2, page - 1, page, page + 1, page + 2].filter((p) => p >= 1 && p <= pageCount))].sort((a, b) => a - b);
  const btn = "inline-flex h-9 min-w-9 items-center justify-center rounded-full px-2.5 text-[13px] transition-colors";
  return (
    <nav aria-label="分页" className="mt-6 flex flex-wrap items-center justify-center gap-3 lg:gap-1">{page > 1 && (
        <IntentLink to={href(page - 1)} className={`${btn} h-11 border border-line-strong bg-surface px-5 text-[14px] text-ink-2 active:bg-bg-sunk lg:h-9 lg:px-3 lg:text-[13px] lg:text-ink-3 lg:hover:border-ink-4 lg:hover:text-ink`}>上一页</IntentLink>
      )}<span className="num px-1 text-[13px] text-ink-4 lg:hidden">{page} / {pageCount}</span>{pages.map((p, i) => (
        <span key={p} className="hidden items-center gap-1 lg:flex">{i > 0 && p - pages[i - 1]! > 1 && <span className="px-0.5 text-ink-4">…</span>}<IntentLink
            to={href(p)}
            aria-current={p === page ? "page" : undefined}
            className={`num ${btn} ${p === page ? "bg-ink font-semibold text-bg" : "text-ink-3 hover:bg-bg-sunk hover:text-ink"}`}
          >{p}</IntentLink></span>
      ))}{page < pageCount && (
        <IntentLink to={href(page + 1)} className={`${btn} h-11 gap-0.5 border border-line-strong bg-surface px-5 text-[14px] text-ink-2 active:bg-bg-sunk lg:h-9 lg:px-3 lg:text-[13px] lg:text-ink-3 lg:hover:border-ink-4 lg:hover:text-ink`}>下一页 <IconChevronRight size={14} /></IntentLink>
      )}</nav>
  );
}
