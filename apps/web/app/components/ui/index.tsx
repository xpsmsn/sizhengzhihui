import { useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type SelectHTMLAttributes } from "react";
import { Link, UNSAFE_DataRouterContext, UNSAFE_FrameworkContext, useHref, useLocation, type LinkProps } from "react-router";
import { IconCheck, IconChevronDown, IconChevronRight } from "../icons";
import { hasFreshPage } from "../../lib/page-state";
import { useEntrance } from "../../lib/local-state";
import { tagKind, topicHref } from "../../lib/tags";
import { sourceInitial } from "../../lib/format";
import { Presence } from "./overlays";

/**
 * The reading template, one of the site's two page widths (the other is the full-width feeds and
 * boards): a main column and an aside (300px, 340px on wide screens) in a container that fills a 16:9
 * screen and centres on wider ones (--page-max-reading); long text keeps its own reading measure
 * inside the main column.
 * On phones the aside follows the main column.
 */
export function ReadingLayout({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return <div className="mx-auto grid max-w-[var(--page-max-reading)] gap-8 pb-14 pt-5 lg:grid-cols-[minmax(0,1fr)_300px] lg:gap-10 lg:pt-0 2xl:grid-cols-[minmax(0,1fr)_340px]"><div className="min-w-0">{children}</div>{aside && <aside className="min-w-0 space-y-4 lg:sticky lg:top-6 lg:self-start">{aside}</aside>}</div>;
}

/**
 * Long reads (articles, terms, privacy): no sheet, the text sits on the page in a column of at most
 * 760px, the width Chinese magazines and news sites use (680–730px at 16–17px, about 42 characters a
 * line). From 2xl a rail on each side (the piece's facts left, notes right) keeps the page filling a
 * 16:9 screen with the column in the middle; from lg only the right rail shows, beside the centred
 * column; phones read one column.
 */
export function ArticleLayout({ children, left, right }: { children: ReactNode; left?: ReactNode; right?: ReactNode }) {
  return <div className="mx-auto grid max-w-[var(--page-max-reading)] grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_240px] lg:gap-x-12 2xl:grid-cols-[minmax(200px,1fr)_minmax(0,760px)_minmax(200px,1fr)] 2xl:gap-x-12"><aside className="hidden 2xl:block"><div className="sticky top-6 max-w-[260px] space-y-8">{left}</div></aside><div className="min-w-0"><div className="mx-auto max-w-[760px]">{children}</div></div><aside className="hidden lg:block"><div className="sticky top-6 ml-auto max-w-[260px] space-y-8">{right}</div></aside></div>;
}

export function RailSection({ title, children }: { title?: ReactNode; children: ReactNode }) {
  return <section className="border-t border-line pt-3.5">{title && <h2 className="text-[12px] font-semibold text-ink-3">{title}</h2>}<div className={title ? "mt-2.5" : undefined}>{children}</div></section>;
}

export function AsideCard({ title, children, className = "" }: { title: ReactNode; children: ReactNode; className?: string }) {
  return <section className={`card p-5 ${className}`}><h2 className="text-[13px] font-semibold text-ink">{title}</h2><div className="mt-3">{children}</div></section>;
}

export function MoreLink({ to, children }: { to: string; children: ReactNode }) {
  return <Link viewTransition to={to} className="inline-flex items-center gap-0.5 whitespace-nowrap text-[12px] font-semibold text-accent hover:text-accent-ink">{children}<IconChevronRight size={13} /></Link>;
}

export function EmptyState({ title, children, action }: { title: ReactNode; children?: ReactNode; action?: ReactNode }) {
  return <div className="flex flex-col items-center px-6 py-14 text-center"><div className="text-[15px] font-semibold text-ink-2">{title}</div>{children && <p className="mt-1.5 max-w-sm text-[13px] leading-relaxed text-ink-4">{children}</p>}{action && <div className="mt-4">{action}</div>}</div>;
}

export function IntentLink({ onFocus, onBlur, onMouseEnter, onMouseLeave, onTouchStart, onTouchMove, onTouchEnd, onTouchCancel, ...props }: Omit<LinkProps, "prefetch">) {
  const [ready, setReady] = useState(false);
  const href = useHref(props.to);
  const location = useLocation();
  const context = useContext(UNSAFE_DataRouterContext);
  const framework = useContext(UNSAFE_FrameworkContext);
  const target = new URL(href, 'http://page.local');
  const differentPage = target.pathname + target.search !== location.pathname + location.search;
  const shouldPrefetch = ready && differentPage && !hasFreshPage(target);
  const clients = shouldPrefetch && href.startsWith('/') && !href.startsWith('//')
    ? context?.router.match(href)?.filter(m => framework?.manifest.routes[m.route.id]?.hasLoader && framework.manifest.routes[m.route.id]?.hasClientLoader).map(m => m.route.id) ?? []
    : [];
  target.hash = '';
  target.pathname += target.pathname.endsWith('/') ? '_.data' : '.data';
  target.searchParams.set('_routes', clients.join(','));
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clear = () => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  };
  const start = () => {
    clear();
    timer.current = setTimeout(() => { timer.current = null; setReady(true); }, 100);
  };
  const cancel = () => { clear(); setReady(false); };
  useEffect(() => { cancel(); return clear; }, [props.to]);
  return <><Link {...props} prefetch={shouldPrefetch ? "render" : "none"} onFocus={(e) => { onFocus?.(e); if (!e.defaultPrevented) start(); }} onBlur={(e) => { onBlur?.(e); cancel(); }} onMouseEnter={(e) => { onMouseEnter?.(e); if (!e.defaultPrevented) start(); }} onMouseLeave={(e) => { onMouseLeave?.(e); cancel(); }} onTouchStart={(e) => { onTouchStart?.(e); if (!e.defaultPrevented) start(); }} onTouchMove={(e) => { onTouchMove?.(e); cancel(); }} onTouchEnd={(e) => { onTouchEnd?.(e); cancel(); }} onTouchCancel={(e) => { onTouchCancel?.(e); cancel(); }} />{clients.length > 0 && <link rel="prefetch" as="fetch" href={target.pathname + target.search} />}</>;
}


/** 短书名号不在中间断行；长书名仍允许换行，避免撑破标题栏。 */
export function keepShortBookTitles(text: string): ReactNode {
  return text.split(/(《[^》]{0,6}》)/g).map((part, i) =>
    part.startsWith("《") && part.endsWith("》")
      ? <span key={i} className="whitespace-nowrap">{part}</span>
      : part,
  );
}

type Tone = "selected" | "accent" | "amber" | "hot" | "ok" | "neutral";const TONES: Record<Tone, string> = {
  selected: "bg-accent-soft text-accent",
  accent: "bg-accent-soft text-accent",
  amber: "bg-amber-soft text-amber-ink",
  hot: "bg-hot-soft text-hot",
  ok: "bg-ok-soft text-ok",
  neutral: "bg-bg-sunk text-ink-3 border border-line-soft",
};

export function Badge({ tone = "neutral", dot = false, children, className = "", title }: { tone?: Tone; dot?: boolean; children: ReactNode; className?: string; title?: string }) {
  return <span title={title} className={`inline-flex h-[18px] shrink-0 items-center gap-1 rounded-full px-2 text-[12px] font-medium leading-none ${TONES[tone]} ${className}`}>{dot && <span className="size-[5px] rounded-full bg-current" aria-hidden="true" />}{children}</span>;
}

export function SelectedBadge() {
  return <span className="inline-flex shrink-0 items-center gap-1 text-[12px] font-medium leading-none text-ink-3"><span className="size-[5px] rounded-full bg-accent" aria-hidden="true" />精选</span>;
}

export function SameEventBadge() {
  return <Badge title="同一新闻已有精选代表">同新闻</Badge>;
}

export function Kicker({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`flex items-center gap-2.5 text-[12px] font-semibold tracking-[0.3em] text-accent ${className}`}><span className="h-[2px] w-6 rounded-full bg-accent" aria-hidden="true" />{children}</div>;
}

export function SourceAvatar({ name, iconUrl, avatarUrl, iconSrcSet, avatarSrcSet, size = 18 }: { name: string; iconUrl?: string | null; avatarUrl?: string | null; iconSrcSet?: string; avatarSrcSet?: string; size?: number }) {
  const [failed, setFailed] = useState(false);
  const src = avatarUrl ?? iconUrl;
  if (src && !failed) {
    return <img src={src} srcSet={avatarUrl ? avatarSrcSet : iconSrcSet} sizes={`${size}px`} decoding="async" alt="" width={size} height={size} loading="lazy" onError={() => setFailed(true)} className="shrink-0 rounded-full bg-bg-sunk object-cover" style={{ width: size, height: size }} />;
  }
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return <span aria-hidden="true" className="inline-flex shrink-0 items-center justify-center rounded-full font-semibold text-white" style={{ width: size, height: size, fontSize: Math.max(9, Math.round(size * 0.5)), background: `oklch(0.6 0.07 ${h})` }} >{sourceInitial(name)}</span>;
}


// 全站统一的标签渲染：主题标签用主色浅底并进主题页，主体标签用中性描边，类别与其他词弱化，
// 都保留 # 前缀。尺寸、圆角、间距一致，只靠配色区分角色。
const STYLES: Record<string, string> = {
  topic: "bg-accent-soft text-accent font-medium hover:bg-accent/15",
  entity: "bg-bg-sunk text-ink-3 border border-line-soft hover:border-line-strong hover:text-accent",
  category: "bg-bg-sunk/50 text-ink-4 hover:text-accent",
  other: "bg-bg-sunk/50 text-ink-4 hover:text-accent",
};

export function TagLink({ tag, to, className = "" }: { tag: string; to?: string; className?: string }) {
  const kind = tagKind(tag);
  const href = to ?? topicHref(tag) ?? `/all?tag=${encodeURIComponent(tag)}`;
  return (
    <Link viewTransition to={href} className={`inline-flex items-center rounded-full px-2.5 py-1 text-[12.5px] leading-none transition-colors ${STYLES[kind]} ${className}`}>
      #{tag}
    </Link>
  );
}


type Variant = "primary" | "secondary";
const VARIANTS: Record<Variant, string> = {
  primary: "bg-accent text-accent-contrast hover:bg-accent-ink disabled:opacity-45",
  secondary: "border border-line-strong bg-surface text-ink-2 hover:border-ink-4 hover:text-ink disabled:opacity-50",
};

type Size = "md" | "lg";
const SIZES: Record<Size, string> = { md: "h-11 px-4 text-[13.5px] lg:h-9", lg: "h-11 px-5 text-[14.5px]" };

export function buttonClass(variant: Variant = "secondary", size: Size = "md"): string {
  return `inline-flex items-center justify-center gap-1.5 rounded-full font-medium transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.98] ${SIZES[size]} ${VARIANTS[variant]}`;
}

export function Select({ className = "", children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <span className={`relative inline-flex ${className}`}><select className="h-11 w-full cursor-pointer appearance-none rounded-full border border-line-strong bg-surface py-0 pl-3.5 pr-8 text-[16px] text-ink-2 outline-none lg:h-8 lg:text-[12.5px] transition-colors hover:border-ink-4 focus:border-accent" {...rest} >{children}</select><IconChevronDown size={14} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-ink-4" /></span>;
}

/**
 * A filter that combines with others: a pill with its own small check mark, so a row of them reads
 * as "pick any" rather than the one-of-many `PillTabs` switch.
 */
export function ToggleChip({ on, onToggle, children }: { on: boolean; onToggle: () => void; children: ReactNode }) {
  return <button type="button" aria-pressed={on} onClick={onToggle} className={`inline-flex h-11 shrink-0 lg:h-8 select-none items-center gap-1.5 whitespace-nowrap rounded-full border pl-2 pr-3.5 text-[13px] font-medium transition-colors duration-150 active:scale-[0.98] ${on ? "border-accent/35 bg-accent-soft text-accent" : "border-line-strong bg-surface text-ink-2 hover:border-ink-4 hover:text-ink"}`} ><span aria-hidden="true" className={`inline-flex size-4 items-center justify-center rounded-full border transition-colors duration-150 ${on ? "border-accent bg-accent text-accent-contrast" : "border-line-strong"}`}>{on && <IconCheck size={11} strokeWidth={3} />}</span>{children}</button>;
}

const thumbs = new Map<string, { left: number; width: number; at: number }>();

function placeOf(el: HTMLElement) {
  const tab = el.parentElement!.getBoundingClientRect();
  const track = el.closest("[data-pill-track]")?.getBoundingClientRect();
  return { left: tab.left - (track?.left ?? 0), width: tab.width, at: Date.now() };
}

/**
 * The white thumb inside the chosen option. It is rendered in place (so it is right without
 * JavaScript) and, when the choice moves, glides over from where the previous thumb was.
 */
function Thumb({ id }: { id: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const entrance = useEntrance();
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const now = placeOf(el);
    const prev = thumbs.get(id);
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (entrance && !reduce && prev && now.at - prev.at < 1000 && (prev.left !== now.left || prev.width !== now.width) && el.animate) {
      el.animate(
        [{ transform: `translateX(${prev.left - now.left}px)`, width: `${prev.width}px` }, { transform: "translateX(0)", width: `${now.width}px` }],
        { duration: 300, easing: "cubic-bezier(0.25, 1, 0.5, 1)" },
      );
    }
    return () => {
      thumbs.set(id, placeOf(el));
    };
  }, [id, entrance]);
  return <span ref={ref} className="absolute inset-0 rounded-full bg-surface shadow-[var(--shadow-thumb)] ring-1 ring-line dark:bg-raised" />;
}

export interface TabItem {
  key: string;
  label: ReactNode;
  to?: string;
  prefetch?: "intent";
  replace?: boolean;
  resetScroll?: boolean;
  count?: number | null;
}

const TAB_SIZES = {
  md: "h-11 px-4 text-[14px] lg:h-9",
  sm: "h-11 px-3.5 text-[13px] lg:h-8",
  xs: "h-11 px-3 text-[12.5px] lg:h-7",
} as const;

/**
 * The site's one switch control: a grey pill track with a white thumb that glides to the chosen
 * option. Boards, categories, sources, report kinds, page sections and language all use it, so every
 * switch looks and moves the same. Scrolls sideways when it runs out of room; `fill` spreads the
 * options evenly across the available width.
 */
export function PillTabs({
  items, active, onSelect, layoutId, size = "md", label, fill = false, className = "",
}: {
  items: TabItem[];
  active: string;
  onSelect?: (key: string) => void;
  layoutId: string;
  size?: keyof typeof TAB_SIZES;
  label?: string;
  fill?: boolean;
  className?: string;
}) {
  const links = items.some((t) => t.to);
  const Track = links ? "nav" : "div";
  return (
    <div className={`scrollbar-none max-w-full overflow-x-auto ${fill ? "w-full" : ""} ${className}`}><Track data-pill-track="" aria-label={label} role={links ? undefined : "tablist"} className={`${fill ? "grid w-full" : "inline-flex w-max"} gap-0.5 rounded-full bg-bg-sunk p-0.5 lg:p-[3px] ring-1 ring-inset ring-line-soft dark:bg-bg-muted/60`} style={fill ? { gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` } : undefined} >{items.map((t) => {
          const on = t.key === active;
          const inner = (
            <>{on && <Thumb id={layoutId} />}<span className="relative inline-flex items-center gap-1">{t.label}{t.count !== undefined && t.count !== null && <span className={`num text-[0.86em] font-normal ${on ? "text-ink-3" : "text-ink-4"}`}>{t.count}</span>}</span></>
          );
          const cls = `relative inline-flex shrink-0 select-none items-center justify-center whitespace-nowrap rounded-full font-medium outline-offset-1 transition-colors duration-150 active:scale-[0.98] ${TAB_SIZES[size]} ${on ? "text-ink" : "text-ink-3 hover:text-ink"}`;
          const TabLink = t.prefetch === "intent" ? IntentLink : Link;
          return t.to ? (
            <TabLink key={t.key} to={t.to} replace={t.replace} preventScrollReset={!t.resetScroll} aria-current={on ? "page" : undefined} className={cls}>{inner}</TabLink>
          ) : (
            <button key={t.key} type="button" role="tab" aria-selected={on} onClick={() => onSelect?.(t.key)} className={cls}>{inner}</button>
          );
        })}</Track></div>
  );
}

export function Menu({ trigger, label, triggerClassName, children }: { trigger: ReactNode; label: string; triggerClassName?: string; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return (
    <div ref={ref} className="relative"><button type="button" aria-label={label} title={label} aria-haspopup="true" aria-expanded={open} ref={triggerRef} onClick={() => setOpen(!open)} className={`inline-flex items-center justify-center rounded-control transition-colors ${triggerClassName ?? "size-11 lg:size-8"} ${open ? "bg-bg-sunk text-ink" : "text-ink-3 hover:bg-bg-sunk hover:text-ink"}`} >{trigger}</button><Presence show={open} enter="anim-drop-in" exit="anim-drop-out" duration={140}><div className="absolute top-10 z-50 min-w-[168px] overflow-hidden rounded-tile border border-line bg-raised py-1 shadow-[var(--shadow-pop)] right-0 origin-top-right" >{children(() => {
            setOpen(false);
            triggerRef.current?.focus();
          })}</div></Presence></div>
  );
}

export function MenuItem({ icon, children, onSelect, href, download }: { icon?: ReactNode; children: ReactNode; onSelect?: () => void; href?: string; download?: boolean }) {
  const cls = "flex w-full items-center gap-2.5 px-3 py-2 text-left text-[13px] text-ink-2 transition-colors hover:bg-bg-sunk hover:text-ink";
  const inner = (
    <>{icon && <span className="text-ink-4">{icon}</span>}{children}</>
  );
  if (href) {
    return <a href={href} download={download} onClick={onSelect} className={cls}>{inner}</a>;
  }
  return <button type="button" onClick={onSelect} className={cls}>{inner}</button>;
}
