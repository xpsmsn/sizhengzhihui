import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { IconArrowUp, IconMonitor, IconMoon, IconSun } from "../icons";
import { applyTheme, resolvedTheme, setThemePreference, useThemePreference, type ThemePreference } from "../../lib/local-state";
import { Link, useLocation, useRevalidator } from "react-router";
import { RingMark } from "@aihot/site/brand/Logo.tsx";
import { isPhone, markBack, noteScreen, rememberedTab, tabs, useScreen, type TabKey } from "./nav";
import { useChangelogDot } from "./Sidebar";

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
