import { forwardRef, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ButtonHTMLAttributes, type ReactNode } from "react";
import { Link, useLocation, useMatches, useNavigate, useNavigationType, useRevalidator } from "react-router";
import { SITE } from "@aihot/site";
import { RingMark, Wordmark } from "@aihot/site/brand/Logo.tsx";
import { IconArrowUp, IconBolt, IconBookmark, IconChevronLeft, IconDoc, IconFlame, IconGithub, IconGrid, IconHeart, IconHistory, IconList, IconMessage, IconMonitor, IconMoon, IconPlug, IconSun, IconUser } from "./icons";
import { applyTheme, readJson, resolvedTheme, setThemePreference, useChangelogSeen, useThemePreference, writeRaw, type ThemePreference } from "../lib/local-state";
import { webModules } from "../modules";

export interface NavItem {
  to: string;
  label: string;
  icon: (p: { size?: number }) => ReactNode;
  end?: boolean;
  changelog?: boolean;
}

const SECTIONS: Array<{ title: string; items: NavItem[] }> = [
  {
    title: "内容",
    items: [
      { to: "/", label: "精选", icon: IconBolt, end: true },
      { to: "/all", label: "全部动态", icon: IconList },
      { to: "/hot", label: "近期关注", icon: IconFlame },
      { to: "/insights", label: "解读", icon: IconDoc },
      { to: "/topics", label: "主题", icon: IconGrid },
      { to: "/starred", label: "收藏", icon: IconBookmark },
    ],
  },
  {
    title: "更多",
    items: [
      { to: "/agent", label: "Agent 接入", icon: IconPlug },
      { to: "/about", label: "关于", icon: IconHeart },
      { to: "/changelog", label: "更新日志", icon: IconHistory, changelog: true },
      { to: "/feedback", label: "反馈", icon: IconMessage },
    ],
  },
];

/**
 * The sidebar: the engine's sections with the modules' between 内容 and 更多; a module naming a section
 * that is already there adds to it.
 */
export function sidebar(): Array<{ title: string; items: NavItem[] }> {
  const [content, ...rest] = SECTIONS;
  const more = rest.pop()!;
  const sections = [content!, ...rest].map((s) => ({ ...s, items: [...s.items] }));
  for (const m of webModules()) {
    if (!m.sidebar) continue;
    const section = sections.find((s) => s.title === m.sidebar!.section);
    if (section) section.items.push(...m.sidebar.items);
    else sections.push({ title: m.sidebar.section, items: [...m.sidebar.items] });
  }
  return [...sections, more];
}

export function sidebarIsActive(item: NavItem, pathname: string): boolean {
  if (item.end) return pathname === item.to;
  if (item.to === "/insights") return /^\/(insights|weekly|monthly)(\/|$)/.test(pathname);
  return pathname === item.to || pathname.startsWith(`${item.to}/`);
}

/**
 * The phone tab bar: 全部 lives beside 精选 as a switch, 关注 and 解读 are tabs, and "我的" at /more holds
 * 收藏, 外观, the tools and the site's own pages. Which tab a page sits under is declared by the page
 * itself (components/shell/screens.ts).
 */
export type TabKey =
  | "featured"
  | "hot"
  | "insights"
  | "topics"
  | "me"
  | (string & {});
export interface Tab {
  key: TabKey;
  to: string;
  label: string;
  icon: (p: { size?: number }) => ReactNode;
  changelog?: boolean;
}

const ENGINE_TABS: Tab[] = [
  { key: "featured", to: "/", label: "精选", icon: IconBolt },
  { key: "hot", to: "/hot", label: "关注", icon: IconFlame },
  { key: "insights", to: "/insights", label: "解读", icon: IconDoc },
  { key: "topics", to: "/topics", label: "主题", icon: IconGrid },
  { key: "me", to: "/more", label: "我的", icon: IconUser, changelog: true },
];

export function tabs(): Tab[] {
  return [...ENGINE_TABS.slice(0, -1), ...webModules().flatMap((m) => m.tabs ?? []), ENGINE_TABS.at(-1)!];
}

// What a page tells the phone shell about itself, as its route `handle` (a Screen): the tab it sits under, the short
// name a back button shows when it leads there, and whether it brings its own bottom toolbar. Also the
// names of the pages in this tab's history, so a back button can say where it goes ("‹ 精选").

export interface Screen {
  tab?: TabKey;
  home?: TabKey;
  name?: string;
  toolbar?: boolean;
}

export function useScreen(): Screen {
  let out: Screen = {};
  for (const m of useMatches()) if (m.handle && typeof m.handle === "object") out = { ...out, ...(m.handle as Screen) };
  return out;
}

export function isPhone(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(max-width: 960px)").matches;
}

export function historyIndex(): number {
  if (typeof window === "undefined") return 0;
  const idx = (window.history.state as { idx?: unknown } | null)?.idx;
  return typeof idx === "number" && idx >= 0 ? idx : 0;
}

const SCREENS_KEY = "aihot:screens";
const MAX_SCREENS = 60;

interface HistoryScreen { key: string; name: string; tab?: TabKey }

function readScreens(): Record<string, HistoryScreen> {
  const parsed = readJson(SCREENS_KEY, "session");
  return parsed && typeof parsed === "object" ? (parsed as Record<string, HistoryScreen>) : {};
}

export function noteScreen(name: string | undefined, key: string, tab: TabKey | undefined) {
  const browserKey = (window.history.state as { key?: string } | null)?.key ?? "default";
  if (browserKey !== key) return;
  const idx = historyIndex();
  const screens = readScreens();
  screens[idx] = { key, name: name ?? "", tab };
  for (const key of Object.keys(screens)) if (Number(key) < idx - MAX_SCREENS) delete screens[key];
  writeRaw(SCREENS_KEY, JSON.stringify(screens), "session");
}

export function previousScreen(): string | undefined {
  const idx = historyIndex();
  if (idx === 0) return undefined;
  return readScreens()[idx - 1]?.name;
}

export function rememberedTab(key: string): TabKey | undefined {
  for (const screen of Object.values(readScreens())) {
    if (screen?.key === key) return screen.tab;
  }
  return undefined;
}

// Phones: a page opened one level deeper (an article, an event, a model, a sub-page of 我的) slides in from
// the right over the page it came from, and the bar's back button slides it away again. Such links opt in
// with React Router's `viewTransition`; the router then wraps the page change in a view transition, and
// this marks on <html data-vt> which way it goes for app.css. The browser's own back (a swipe, a button)
// keeps the browser's animation, and the desktop changes pages at once.

let goingBack = false;

export function markBack() {
  goingBack = true;
}

export function usePageTransition() {
  const { key } = useLocation();
  const type = useNavigationType();
  useLayoutEffect(() => {
    document.documentElement.dataset.vt = !isPhone() ? "none" : goingBack ? "back" : type === "POP" ? "none" : "push";
    goingBack = false;
  }, [key]);
}


export function NavigationProgress({ active }: { active: boolean }) {
  const [visible, setVisible] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (active) timer.current = setTimeout(() => setVisible(true), 150);
    else {
      if (timer.current) clearTimeout(timer.current);
      setVisible(false);
    }
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [active]);
  return (
    <div className="pointer-events-none fixed inset-x-0 top-0 z-[60] h-[2px] overflow-hidden" aria-hidden="true"><div className="h-full origin-left bg-accent" style={{
          transform: `scaleX(${visible ? 0.85 : active ? 0 : 1})`,
          opacity: visible ? 1 : 0,
          transition: visible ? "transform 2.4s cubic-bezier(0.1, 0.7, 0.2, 1), opacity 120ms" : "transform 200ms, opacity 300ms 120ms",
        }} /></div>
  );
}

export function BackToTop() {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const onScroll = () => setShown(window.scrollY > window.innerHeight * 1.2);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  return (
    <button type="button" aria-label="回到顶部" onClick={() => window.scrollTo({ top: 0, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" })} className={`fixed bottom-6 right-6 z-30 hidden size-11 items-center justify-center rounded-full border border-line bg-surface text-ink-2 shadow-[var(--shadow-soft)] transition-all duration-200 hover:text-ink lg:flex ${
        shown ? "translate-y-0 opacity-100" : "pointer-events-none translate-y-2 opacity-0"
      }`}
    ><IconArrowUp size={18} /></button>
  );
}

type Choice = "dark" | "system" | "light";

const OPTIONS: Array<{ key: Choice; label: string; icon: ReactNode }> = [
  { key: "dark", label: "深色", icon: <IconMoon size={14} /> },
  { key: "system", label: "跟随系统", icon: <IconMonitor size={14} /> },
  { key: "light", label: "浅色", icon: <IconSun size={14} /> },
];

export function ThemeSwitch({ className = "" }: { className?: string }) {
  const pref = useThemePreference();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const current: Choice = !mounted ? "system" : (pref ?? "system");
  const index = OPTIONS.findIndex((o) => o.key === current);
  const choose = (key: Choice) => {
    const nextPref: ThemePreference = key === "system" ? null : key;
    const apply = () => {
      setThemePreference(nextPref);
      applyTheme(resolvedTheme(nextPref), nextPref === null);
    };
    const doc = document as Document & { startViewTransition?: (cb: () => void) => unknown };
    if (doc.startViewTransition && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      delete doc.documentElement.dataset.vt; // a cross-fade, not the last page change's slide (transitions.ts)
      doc.startViewTransition(apply);
    } else apply();
  };
  return (
    <div role="radiogroup" aria-label="外观" className={`relative grid h-[34px] grid-cols-3 rounded-full border border-line bg-bg-sunk p-[3px] ${className}`}><span
        aria-hidden="true"
        className="absolute inset-y-[3px] left-[3px] w-[calc((100%-6px)/3)] rounded-full border border-line bg-surface shadow-[var(--shadow-card)] transition-transform duration-200 ease-[var(--ease-out-quart)]"
        style={{ transform: `translateX(${index * 100}%)` }}
      />{OPTIONS.map((o) => (
        <button
          key={o.key}
          type="button"
          role="radio"
          aria-checked={current === o.key}
          title={o.label}
          onClick={() => choose(o.key)}
          className={`relative z-10 flex items-center justify-center rounded-full transition-colors duration-150 ${current === o.key ? "text-ink" : "text-ink-4 hover:text-ink-2"}`}
        >{o.icon}<span className="sr-only">{o.label}</span></button>
      ))}</div>
  );
}

// The site opened from the phone's home screen has no browser bar, so no reload: there, pulling down at the
// top of a page reloads its data, with the ring mark turning as it is pulled and spinning while it loads.
// In a browser tab nothing is listened for, and the browser's own pull-to-refresh stays in charge.

const TRIGGER = 64; // pulled this far (after resistance), letting go reloads
const MAX = 96;

function standalone(): boolean {
  return window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

export function PullToRefresh() {
  const revalidator = useRevalidator();
  const revalidate = useRef(revalidator.revalidate);
  revalidate.current = revalidator.revalidate;
  const [pull, setPull] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    if (!standalone()) return;
    let start: { x: number; y: number } | null = null;
    let pulling = false;
    let distance = 0;
    let busy = false;
    const onCancel = () => {
      start = null;
      pulling = false;
      distance = 0;
      setDragging(false);
      if (!busy) setPull(0);
    };
    const onStart = (e: TouchEvent) => {
      onCancel();
      if (busy || e.touches.length !== 1 || window.scrollY > 0 || !isPhone()) return;
      if (document.documentElement.style.overflow === "hidden" || (e.target instanceof Element && e.target.closest('[role="dialog"]'))) return;
      start = { x: e.touches[0]!.clientX, y: e.touches[0]!.clientY };
      pulling = false;
      distance = 0;
    };
    const onMove = (e: TouchEvent) => {
      if (e.touches.length !== 1) return onCancel();
      if (!start) return;
      const dy = e.touches[0]!.clientY - start.y;
      const dx = e.touches[0]!.clientX - start.x;
      if (!pulling) {
        if (dy < -4 || Math.abs(dx) > Math.max(10, dy)) start = null; // scrolling or swiping: not ours
        if (!start || dy < 8 || window.scrollY > 0) return;
        pulling = true;
        setDragging(true);
      }
      e.preventDefault(); // the page stays put while the mark comes down
      distance = Math.min(MAX, Math.max(0, dy - 8) * 0.55);
      setPull(distance);
    };
    const onEnd = () => {
      if (!start) return;
      start = null;
      if (!pulling) return;
      pulling = false;
      setDragging(false);
      if (distance < TRIGGER) return setPull(0);
      busy = true;
      setLoading(true);
      setPull(TRIGGER);
      void revalidate
        .current()
        .catch(() => {})
        .finally(() => {
          busy = false;
          setLoading(false);
          setPull(0);
        });
    };
    document.addEventListener("touchstart", onStart, { passive: true });
    document.addEventListener("touchmove", onMove, { passive: false });
    document.addEventListener("touchend", onEnd);
    document.addEventListener("touchcancel", onCancel);
    return () => {
      document.removeEventListener("touchstart", onStart);
      document.removeEventListener("touchmove", onMove);
      document.removeEventListener("touchend", onEnd);
      document.removeEventListener("touchcancel", onCancel);
    };
  }, []);
  const progress = Math.min(1, pull / TRIGGER);
  return (
    <>{/* The mark is decorative; refresh progress speaks through a live region (决策 P1-17). */}<span role="status" className="sr-only">{loading ? "正在刷新内容" : ""}</span><div
      aria-hidden="true"
      className={`pointer-events-none fixed inset-x-0 top-[calc(var(--bar-h)+env(safe-area-inset-top))] z-30 flex justify-center lg:hidden ${dragging ? "" : "transition-[transform,opacity] duration-300 ease-[var(--ease-out-quart)]"}`}
      style={{ transform: `translateY(${pull - 44}px)`, opacity: pull === 0 && !loading ? 0 : 1 }}
    ><span className="grid size-9 place-items-center rounded-full bg-surface text-accent shadow-[var(--shadow-soft)] ring-1 ring-line-soft"><span className="flex" style={loading ? undefined : { transform: `rotate(${progress * 300}deg)`, opacity: 0.35 + progress * 0.65 }}><RingMark className="size-[18px]" spinning={loading} /></span></span></div></>
  );
}

const subscribe = () => () => {};
const serverTab = () => null;
const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;
const COLUMNS: Record<number, string> = { 4: "grid-cols-4", 5: "grid-cols-5" };

/**
 * The phone tab bar (below lg). A page lights the tab it declares; pages reached from several tabs keep
 * the tab the reader came from. Tapping the tab you are on goes back to its first screen (sliding back,
 * as the bar's back button does); on that screen it scrolls to the top, and at the top it reloads the
 * page's data. Articles bring their own toolbar instead.
 */
export function TabBar({ changelogVersion }: { changelogVersion: string | null }) {
  const screen = useScreen();
  const { pathname, key } = useLocation();
  const revalidator = useRevalidator();
  const dot = useChangelogDot(changelogVersion);
  const last = useRef<TabKey | undefined>(undefined);
  const restored = useSyncExternalStore(subscribe, () => rememberedTab(key), serverTab);
  const active = screen.tab ?? restored ?? last.current ?? screen.home;
  useIsoLayoutEffect(() => {
    if (restored === null) return;
    last.current = active;
    noteScreen(screen.name, key, active);
  }, [active, key, screen.name, restored]);
  if (screen.toolbar) return null;
  const items = tabs();
  return (
    <nav
      aria-label="底部导航"
      className="fixed inset-x-0 bottom-0 z-40 bg-surface/90 pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] shadow-[0_-1px_0_var(--line)] backdrop-blur-xl backdrop-saturate-150 lg:hidden"
    ><div className={`mx-auto grid h-[50px] max-w-[640px] ${COLUMNS[items.length]}`}>{items.map((t) => {
          const on = t.key === active;
          const Icon = t.icon;
          return (
            <Link
              key={t.key}
              to={t.to}
              prefetch="intent"
              aria-current={on ? "page" : undefined}
              viewTransition={on && pathname !== t.to}
              onClick={(event) => {
                if (!on || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                if (pathname !== t.to) return markBack();
                event.preventDefault();
                if (window.scrollY > 0) {
                  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
                  window.scrollTo({ top: 0, behavior: reduce ? "auto" : "smooth" });
                } else if (revalidator.state === "idle") {
                  void revalidator.revalidate();
                }
              }}
              className={`relative flex flex-col items-center justify-center gap-[2px] text-[12px] transition-colors ${on ? "font-semibold text-accent" : "text-ink-3 active:text-ink"}`}
            ><Icon size={23} /><span>{t.label}</span>{dot && t.changelog && <span className="absolute left-[calc(50%+9px)] top-[7px] size-1.5 rounded-full bg-hot" aria-label="有新的更新" />}</Link>
          );
        })}</div></nav>
  );
}

// The phone shell's top bar (below lg). Left: where back leads, or the brand; middle: the page's title
// once its own heading has scrolled up under the bar, or a switch that always shows; right: actions. Tab
// pages also get a large title under the bar. Desktop pages keep their own headers.

export interface BackTarget {
  to: string;
  label: string;
}

export function PhoneBar({ back, title, large = false, sub, leading, center, actions }: {
  back?: BackTarget;
  title?: ReactNode;
  large?: boolean;
  sub?: ReactNode;
  leading?: ReactNode;
  center?: ReactNode;
  actions?: ReactNode;
}) {
  const scrolled = useScrolled();
  const titleShown = useHeadingUnderBar(!center && !!title);
  const wideCenter = !!center && !back && !leading;
  return (
    <><header data-phone-bar="" className={`bleed sticky top-0 z-40 bg-bg/85 backdrop-blur-xl backdrop-saturate-150 transition-shadow duration-200 lg:hidden ${scrolled ? "shadow-[0_1px_0_var(--line-soft)]" : ""}`} ><div className={`-mx-2.5 grid h-[var(--bar-h)] items-center ${wideCenter ? "grid-cols-[minmax(0,1fr)_auto]" : "grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]"}`}>{!wideCenter && <div className="flex min-w-0 items-center">{back ? <BackButton {...back} /> : leading}</div>}<div className={`flex min-w-0 justify-center ${wideCenter ? "" : "max-w-[calc(100vw-184px)]"}`}>{center ?? (
              title && (
                <span aria-hidden={!titleShown} className={`truncate text-[15.5px] font-semibold text-ink transition-[opacity,transform] duration-200 ${titleShown ? "translate-y-0 opacity-100" : "translate-y-1 opacity-0"}`} >{title}</span>
              )
            )}</div><div className="flex min-w-0 items-center justify-end">{actions}</div></div></header>{large && title && (
        <div className="pb-3 pt-0.5 lg:hidden"><h1 data-page-title="" className="page-title">{title}</h1>{sub && <div className="mt-1 text-[12.5px] leading-relaxed text-ink-4">{sub}</div>}</div>
      )}</>
  );
}

function BackButton({ to, label }: BackTarget) {
  const navigate = useNavigate();
  const { key } = useLocation();
  const [text, setText] = useState(label);
  useIsoLayoutEffect(() => {
    if (historyIndex() === 0) return setText(label);
    const behind = previousScreen();
    setText(behind ? behind : "返回");
  }, [key, label]);
  return (
    <button type="button" onClick={() => {
        markBack();
        if (historyIndex() > 0) navigate(-1);
        else navigate(to, { viewTransition: true });
      }} className="flex h-11 min-w-11 items-center pl-1 pr-2 text-[16px] text-accent transition-opacity active:opacity-50" ><IconChevronLeft size={25} strokeWidth={2.1} /><span className="max-w-[7em] truncate">{text}</span></button>
  );
}

export const BarButton = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { label: string; on?: boolean; children: ReactNode }>(function BarButton(
  { label, on = false, children, className = "", ...rest },
  ref,
) {
  return <button ref={ref} type="button" aria-label={label} title={label} className={`relative grid size-11 shrink-0 place-items-center rounded-full transition-colors active:bg-bg-sunk ${on ? "text-accent" : "text-ink-2"} ${className}`} {...rest} >{children}</button>;
});

function useScrolled(): boolean {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      setScrolled(window.scrollY > 4);
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", onScroll);
    };
  }, []);
  return scrolled;
}

/**
 * True once the page's visible heading ([data-page-title]) has gone up under the bar. Without such a
 * heading the bar shows the title at once.
 */
function useHeadingUnderBar(enabled: boolean): boolean {
  const { key } = useLocation();
  const [under, setUnder] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    const heading = [...document.querySelectorAll<HTMLElement>("[data-page-title]")].find((el) => el.getClientRects().length > 0);
    if (!heading) {
      setUnder(true);
      return;
    }
    const bar = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--bar-h")) || 48;
    const io = new IntersectionObserver(([entry]) => setUnder(!!entry && !entry.isIntersecting && entry.boundingClientRect.top < bar), {
      rootMargin: `-${bar}px 0px 0px 0px`,
    });
    io.observe(heading);
    return () => io.disconnect();
  }, [enabled, key]);
  return enabled && under;
}


export function useChangelogDot(latestVersion: string | null): boolean {
  const seen = useChangelogSeen();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!mounted || !latestVersion) return false;
  return !seen || seen < latestVersion;
}

function SideLink({ item, dot }: { item: NavItem; dot: boolean }) {
  const { pathname } = useLocation();
  const isActive = sidebarIsActive(item, pathname);
  const Icon = item.icon;
  return (
    <Link to={item.to} prefetch="intent" aria-current={isActive ? "page" : undefined} className={`flex h-10 items-center gap-2.5 rounded-control px-2.5 text-[14px] transition-colors duration-150 ${
        isActive ? "bg-accent/10 font-semibold text-ink dark:bg-accent-soft" : "font-medium text-ink-3 hover:bg-bg-sunk hover:text-ink"
      }`}
    ><span className={`flex w-[22px] shrink-0 justify-center ${isActive ? "text-accent" : ""}`}><Icon size={17} /></span><span className="min-w-0 truncate">{item.label}</span>{dot && item.changelog && <span className="ml-auto size-1.5 shrink-0 rounded-full bg-hot" aria-label="有新的更新" />}</Link>
  );
}

export function Sidebar({ changelogVersion }: { changelogVersion: string | null }) {
  const dot = useChangelogDot(changelogVersion);
  return (
    <aside className="sticky top-0 hidden h-dvh w-[180px] shrink-0 flex-col border-r border-line bg-sidebar px-3 pb-3.5 pt-6 lg:flex"><Link to="/" className="mb-4 flex h-[50px] items-center px-1 text-ink" aria-label={`${SITE.name} 首页`}><Wordmark size={26} /></Link><nav className="scrollbar-thin -mx-1 flex-1 overflow-y-auto px-1" aria-label="主导航">{sidebar().map((section) => (
          <div key={section.title}><div className="px-2.5 pb-1 pt-3.5 text-[12px] text-ink-4">{section.title}</div><div className="flex flex-col gap-1">{section.items.map((item) => (
                <SideLink key={item.to} item={item} dot={dot} />
              ))}</div></div>
        ))}</nav><div className="mt-2 space-y-2.5 px-1 pt-1">{SITE.github && (
          <a href={SITE.github} target="_blank" rel="noopener noreferrer" className="mx-1 flex h-[34px] items-center justify-center gap-1.5 rounded-full border border-line text-[12.5px] text-ink-3 transition-colors hover:bg-bg-sunk hover:text-ink" ><IconGithub size={14} />GitHub 开源</a>
        )}<ThemeSwitch className="mx-1" />{SITE.icp && (
          <a href="https://beian.miit.gov.cn/" target="_blank" rel="noopener noreferrer" className="block px-2 text-[12px] text-ink-4 hover:text-ink-3">{SITE.icp}</a>
        )}</div></aside>
  );
}
