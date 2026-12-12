// AI生成
// The backend's sockets for modules (modules/<name>/server.ts). The api and worker processes install the
// site's list when they start (site/modules/server.ts); the engine reads the sockets when it needs them and
// never imports a module, so it runs the same with none installed: the open-source edition, and the
// engine's own tests. Each socket names the engine file that reads it.
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { WorkOptions } from "pg-boss";
import type { z } from "zod";
import type { Brand } from "@aihot/contracts/site";
import type { Db } from "./db.ts";
import type { QueueOptions } from "./jobs/queue.ts";
import type { Finding } from "./notify/feishu.ts";
import type { Topic, TopicMember } from "./publication/topics.ts";
export interface Scheduled {
  name: string;
  cron: string;
  run: () => Promise<unknown>;
  missed?: "skip" | "once";
  when?: () => boolean;
}
export interface Responder {
  take: (found: Finding[], now: number) => Promise<{ tell: Finding[]; held: string[] }>;
  raise: (found: Finding, now: number) => Promise<Finding | null>;
}
export interface ModelStep {
  label: string;
  env: string;
  purposes: string[];
  vision?: boolean;
}
export interface AgentAbility {
  path: string;
  title: string;
  ask: string;
  answer: () => Promise<string>;
  etagPrefix: string;
  cacheControl: string;
  mcp: { tool: string; use: string; description: string; input: z.ZodObject; run: (args: Record<string, unknown>) => Promise<{ text: string; structured: Record<string, unknown> }>; };
}
export interface LlmsLines {
  api?: string[];
  pace?: string[];
  pages?: string[];
  topics?: string[];
  access?: string[];
  usage?: string[];
  guideClients?: string[];
  ways?: string[];
}
export interface ModuleQueue<T = never> {
  name: string;
  options: QueueOptions;
  worker: WorkOptions;
  run: (data: T[]) => Promise<unknown>;
}
export function defineQueue<T>(queue: ModuleQueue<T>): ModuleQueue<T> {
  return queue;
}
export interface SitemapEntry {
  loc: string;
  lastmod?: Date | null;
  changefreq?: string;
  priority?: number;
}
export interface EngineHooks {
  articleChanged: (change: { id: string; kind: "detail" | "body" | "content"; reduced?: boolean; reason: string; previousStoryIds?: number[] }, tx: Db) => Promise<void>;
  sourceRepublished: (change: { sourceId: string }) => Promise<void>;
  reportsChanged: (change: { reason: string }, tx: Db) => Promise<void>;
  requestAnswered: (req: FastifyRequest, reply: FastifyReply, path: string) => void;
  exitServed: (exit: string, req: FastifyRequest) => void;
}
export interface TopicPageAsk {
  topic: Topic;
  page: number;
  members: readonly TopicMember[];
  index: unknown;
  now: Date;
}
export interface JsonNotice {
  notice: object;
  private?: boolean;
}
export interface McpNotice {
  instructions: string;
  text: string;
  notice: object;
}
export interface FeedNotice {
  guid: string;
  title: string;
  link: string;
  description: string;
  at: Date;
}
export interface RequestNotices {
  json: (req: FastifyRequest) => JsonNotice | null;
  agent: (req: FastifyRequest) => string | null;
  mcp: (req: FastifyRequest) => McpNotice | null;
  feed: (req: FastifyRequest, feedPath: string) => FeedNotice | null;
}
export interface ServerModule {
  name: string;
  http?: (app: FastifyInstance) => void;
  agent?: { abilities?: AgentAbility[]; unavailable?: string[]; requests?: string[]; };
  llms?: () => Promise<LlmsLines> | LlmsLines;
  sitemap?: { pages?: SitemapEntry[]; entries?: () => Promise<SitemapEntry[]>; };
  admin?: { counts?: Record<string, () => Promise<number>>; runs?: () => Promise<unknown>; };
  models?: Record<string, ModelStep>;
  schedules?: Scheduled[];
  alerts?: (now: number) => Promise<Finding[]>;
  responder?: Responder;
  retention?: (now: Date) => Promise<Record<string, unknown>>;
  on?: Partial<EngineHooks>;
  topics?: { page?: { index?: (members: readonly TopicMember[], now: Date) => Promise<unknown>; read: (ask: TopicPageAsk) => { recheck: string[]; part: (current: ReadonlyMap<string, TopicMember>) => unknown } | null; }; marks?: () => Promise<Record<string, Brand>>; };
  sourceKinds?: Record<string, {
    resumed?: (sourceId: string, tx: Db) => Promise<void>;
    fetchNow?: (source: { id: string; config: Record<string, unknown> }) => Promise<Record<string, unknown>>;
  }>;
  sourceHealth?: (now: number) => Promise<string[]>;
  queues?: ModuleQueue[];
  followUps?: (now: number) => Promise<Finding[]>;
  hosts?: string[];
  notices?: Partial<RequestNotices>;
  storyOrigin?: () => string | null;
  feedbackKeys?: (ip: string) => string[];
}
export function defineServerModule(module: ServerModule): ServerModule {
  return module;
}
let installed: readonly ServerModule[] = [];
export function installModules(modules: readonly ServerModule[]): void {
  installed = modules;
}
export function serverModules(): readonly ServerModule[] {
  return installed;
}
export function responder(): Responder | null {
  return installed.find((m) => m.responder)?.responder ?? null;
}
export function requestNotice<K extends keyof RequestNotices>(exit: K, ...args: Parameters<RequestNotices[K]>): ReturnType<RequestNotices[K]> | null {
  for (const m of installed) {
    const ask = m.notices?.[exit] as ((...a: Parameters<RequestNotices[K]>) => ReturnType<RequestNotices[K]>) | undefined;
    const notice = ask?.(...args);
    if (notice) return notice;
  }
  return null;
}
export async function emit<K extends Exclude<keyof EngineHooks, "requestAnswered" | "exitServed">>(hook: K, ...args: Parameters<EngineHooks[K]>): Promise<void> {
  for (const m of installed) {
    const handler = m.on?.[hook] as ((...a: Parameters<EngineHooks[K]>) => Promise<void>) | undefined;
    if (handler) await handler(...args);
  }
}
