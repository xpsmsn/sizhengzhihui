import { memo, useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router";
import { IntentLink } from "../../components/ui/Page";
import { type FeedItemSummary, type GroupInfo, type GroupReport, type GroupReportsResponse, type MediaView, type TimelineFilters } from "@aihot/contracts/site";
import { CATEGORY_LABELS } from "@aihot/contracts/taxonomy";
import { ITEM_COPY } from "@aihot/site";
import { SameEventBadge, ScoreLabel, SelectedBadge, SourceAvatar } from "../../components/ui/labels";
import { beijingTime } from "@aihot/contracts/time";
import { QuotedLine } from "../item/MediaGallery";
import { rememberPreview } from "../item/ArticleBody";
import { IconArrowUpRight, IconBookmark, IconChevronDown, IconChevronRight } from "../../components/icons";
import { Collapse, Lightbox, Sheet } from "../../components/ui/overlays";
import { isReload, toggleStar, useIsStarred } from "../../lib/local-state";
import { monthDayTime, slotClock } from "../../lib/format";
import { filterParams, listPath } from "../../lib/seo";
import { sessionCache } from "../../lib/session-cache";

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
  at?: string;
  anchorTime?: string | null;
}

export const FeedItem = memo(function FeedItem({ item, group, filters, read = false, onOpen, showTags = false, at, anchorTime }: FeedItemProps) {
  const isX = item.channel === "x" && !!item.x;
  const clock = at ? slotClock(at, anchorTime ?? item.publishedTime) : null;
  const multi = !!group && group.reportCount > 1;
  const clockMark = multi ? "首个报道" : "";
  const clockTitle = multi ? `事件首篇报道的时间${clock?.title ? `；${clock.title}` : ""}` : clock?.title;
  const open = () => {
    rememberPreview(item);
    onOpen?.(item.id);
  };
  const showSources = !!group && (group.additionalSourceCount > 0 || group.reportCount > 1);
  const tags = showTags ? item.tags.slice(0, 3) : [];
  return (
    <article className="relative min-w-0 lg:card lg:card-hover lg:px-[18px] lg:pb-[14px] lg:pt-[15px]" data-item-id={item.id}><header className="flex min-h-[22px] items-center gap-1.5 text-[12.5px] leading-[18px] text-ink-4 lg:min-h-[18px] lg:gap-2"><SourceLine item={item} className="text-ink-4" />{/* Read is never colour alone: the word "已读" marks it for everyone (决策 P0-6). */}{read && <span className="shrink-0 rounded-full bg-bg-sunk px-1.5 text-[12px] leading-4 text-read-mark">已读</span>}{at && (clock?.text || clockMark) && (
          <time dateTime={at} title={clockTitle} className="mono shrink-0 text-[12px] lg:hidden">· {clock?.text}{clockMark}</time>
        )}{item.selected && (
          <span className="hidden lg:inline-flex">{item.sameEvent ? <SameEventBadge /> : <SelectedBadge />}</span>
        )}<span className="ml-auto flex shrink-0 items-center gap-1 pl-2 lg:gap-1.5"><span className="hidden lg:inline-flex"><ScoreLabel score={item.score} /></span><span className="lg:hidden"><ScoreLabel score={item.score} compact /></span><span className="-my-[11px] -mr-3 inline-flex lg:-my-1 lg:mr-0"><StarButton item={item} className="size-11 lg:size-[26px]" /></span></span></header>{isX ? (
        item.summary ? <p className={`mt-1.5 whitespace-pre-line text-[15px] leading-[1.75] line-clamp-5 lg:mt-2 lg:line-clamp-4 ${read ? "text-ink-4" : "text-ink"}`}><IntentLink viewTransition to={`/items/${item.id}`} onClick={open} aria-label={`查看 ${item.x!.authorName} 的帖子${read ? "（已读）" : ""}`} className="after:absolute after:inset-0 after:content-['']">{item.summary}</IntentLink></p> : <IntentLink viewTransition to={`/items/${item.id}`} onClick={open} aria-label={`查看 ${item.x!.authorName} 的帖子${read ? "（已读）" : ""}`} className="absolute inset-0" />
      ) : (
        <><h3 className={`mt-1.5 line-clamp-2 text-[17px] font-[650] leading-[1.5] lg:mt-2 lg:line-clamp-none lg:leading-[1.55] ${read ? "text-ink-4" : "text-ink"}`}><IntentLink viewTransition to={`/items/${item.id}`} onClick={open} aria-label={read ? `${item.title}（已读）` : undefined} className="after:absolute after:inset-0 after:content-['']">{item.title}</IntentLink></h3>{item.summary && <p className={`mt-1 line-clamp-2 text-[14.5px] leading-[1.7] lg:mt-2 lg:line-clamp-3 lg:text-[15px] lg:leading-[1.75] ${read ? "text-ink-4" : "text-ink-3"}`}>{item.summary}</p>}</>
      )}{isX && item.x!.media.length > 0 && <MediaThumbs media={item.x!.media} className="mt-2.5" />}{isX && item.x!.quoted?.text && <QuotedLine quoted={item.x!.quoted} />}{(tags.length > 0 || (showTags && item.category)) && (
        <div className="relative z-10 mt-2 hidden flex-wrap gap-x-2.5 gap-y-1 text-[12px] text-ink-4 lg:flex">{showTags && item.category && (
            <Link to={`/all?category=${item.category}`} className="hover:text-accent">{CATEGORY_LABELS[item.category]}</Link>
          )}{tags.map((t) => (
            <Link key={t} to={`/all?tag=${encodeURIComponent(t)}`} className="hover:text-accent">#{t}</Link>
          ))}</div>
      )}{/* Phones: category and the first two tags on every feed (决策 P1-2), under the reason. */}{(item.category || item.tags.length > 0) && (
        <div className="relative z-10 mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12px] text-ink-4 lg:hidden">{item.category && (
            <Link to={`/all?category=${item.category}`} className="hover:text-accent">{CATEGORY_LABELS[item.category]}</Link>
          )}{item.tags.slice(0, 2).map((t) => (
            <Link key={t} to={`/all?tag=${encodeURIComponent(t)}`} className="hover:text-accent">#{t}</Link>
          ))}</div>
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

export function StarButton({ item, size, className = "size-[26px]" }: { item: Starrable; size?: number; className?: string }) {
  const { on, toggle, pulse } = useStar(item);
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
      style={size ? { width: size, height: size } : undefined}
      className={`relative z-10 inline-flex shrink-0 items-center justify-center rounded-control transition-colors duration-150 ${on ? "text-accent" : "text-ink-4 hover:bg-bg-sunk hover:text-ink-2"} ${className}`}
    ><span key={pulse} className={`flex ${pulse ? "anim-bump" : ""}`}><IconBookmark size={size ? Math.round(size * 0.6) : 16} filled={on} /></span></button>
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
