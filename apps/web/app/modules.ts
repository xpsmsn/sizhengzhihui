import { type ComponentType, type ReactNode } from "react";
import { type TopicSummary } from "@aihot/contracts/site";
import { type NavItem, type Tab } from "./components/shell/nav";
import { WEB_MODULES } from "@aihot/site/modules/web";

// What a module's web.tsx (modules/<name>/web.tsx) may add to the engine's pages: navigation entries, admin
// entries and the parts of a few pages that leave room for them. Its own pages come from its module.ts
// (routes.ts). The site's list is read through site-modules.ts.
//
// Every page loads web.tsx. A part only one page draws is given as its loader (`Part`), so it ships with that
// page's code: the page waits for its parts while its own code loads (site-modules.ts `loadParts`) and then
// renders them like any import.

export interface AdminNavEntry {
  to: string;
  label: string;
  count?: string;
  tone?: "bad" | "accent";
}

export type Part<T> = () => Promise<{ default: T }>;

export interface AgentPanelProps {
  base: string;
  tag: string | null;
  now: number;
}

export interface AgentTrack {
  key: string;
  name: string;
  short: string;
  badge?: string;
  pitch: string;
  fit: string;
  icon: ComponentType<{ size?: number }>;
  Panel: ComponentType<AgentPanelProps>;
  anchors?: string[];
}

/**
 * A tag on everything the agent page's visitors copy, so their use of each way in can be told apart: copied
 * addresses carry it as a query parameter, the curl commands in their User-Agent, and panels get its value.
 */
export interface CopyTag {
  useValue: () => string;
  query: string;
  userAgent: (value: string) => string;
  Note: ComponentType;
  mcp: string;
  rss: string;
}

export interface AgentLinks {
  href: (anchor: string) => string;
  open: (anchor: string) => void;
}

export interface AgentPart {
  tracks?: AgentTrack[];
  tag?: CopyTag;
  Banner?: ComponentType<AgentPanelProps & AgentLinks>;
  blocks?: Array<{ track: string; anchor: string; Block: ComponentType<AgentPanelProps> }>;
  guideClients?: string[];
  resources?: Array<[label: string, href: string, note: string]>;
  tools?: Array<{ name: string; does: string; ask: string }>;
  mcpTroubles?: ReactNode[];
  rssLead?: string[];
  api?: { group: string; rows: Array<[path: string, does: string, often: string]> };
  recipes?: Array<{ key: string; label: string; Body: ComponentType<{ base: string; curl: string }> }>;
  apiErrors?: Array<[status: string, what: ReactNode]>;
}

export interface TopicPagePart {
  name: string;
  shows: (data: unknown, topic: TopicSummary) => boolean;
  Block: ComponentType<{ data: unknown; topic: TopicSummary }>;
  entries: (data: unknown) => Array<{ title: string; href: string | null }>;
  news: (data: unknown) => string[];
}

export interface WebModule {
  name: string;
  sidebar?: { section: string; items: NavItem[] };
  tabs?: Tab[];
  tools?: Array<{ to: string; label: string; icon: ReactNode }>;
  admin?: {
    groups?: Array<{ group: string; items: AdminNavEntry[] }>;
    content?: AdminNavEntry[];
    runs?: Part<ComponentType<{ data: unknown }>>;
    landing?: string;
    prices?: string;
  };
  root?: {
    bootScript?: string;
    Top?: ComponentType;
    Bottom?: ComponentType;
    documentHeaders?: (request: Request) => Record<string, string>;
  };
  agent?: Part<AgentPart>;
  topicPage?: Part<TopicPagePart>;
  darkMarks?: string[];
  starredImports?: Array<{ label: string; run: () => Promise<{ ok: boolean; text: string }> }>;
  /**
   * The feedback page (routes/feedback.tsx): a draft kept elsewhere in this browser, read when the page
   * keeps none of its own ({ content, email, pageUrl }), and cleared once its own is saved or sent.
   */
  feedbackDraft?: { read: () => unknown; clear: () => void };
  termsLinks?: Array<{ to: string; label: string }>;
  agentWays?: string[];
}

export function defineWebModule(module: WebModule): WebModule {
  return module;
}

export function webModules(): readonly WebModule[] {
  return WEB_MODULES;
}

export async function loadParts<T>(pick: (m: WebModule) => Part<T> | undefined): Promise<Array<{ name: string; part: T }>> {
  return Promise.all(WEB_MODULES.flatMap((m) => {
    const load = pick(m);
    return load ? [load().then((loaded) => ({ name: m.name, part: loaded.default }))] : [];
  }));
}
