import { useLayoutEffect, type ReactNode } from "react";
import { subjectAfter } from "@aihot/site";
import { webModules } from "../../modules";
import { IconBolt, IconBookmark, IconDoc, IconFlame, IconGrid, IconHeart, IconHistory, IconList, IconMessage, IconPlug, IconUser } from "../icons";
import { useLocation, useMatches, useNavigationType } from "react-router";
import { readJson, writeRaw } from "../../lib/local-state";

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
      { to: "/insights", label: "政策解读", icon: IconDoc },
      { to: "/topics", label: "主题", icon: IconGrid },
      { to: "/five-education", label: "五育并举", icon: IconHeart },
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
