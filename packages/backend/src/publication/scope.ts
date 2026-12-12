// AI生成
// Public scope at read time. Every query that decides whether a report is public now,
// listed, selected, or evidence of its fact uses these predicates over `publications p` (and, for
// evidence, `fact_articles fa`); no other module spells visibility, the release time or the composite
// rule in SQL, and grouping takes the composite rule from here too. What a publication holds is
// derived once, at publish time, by publish.ts and rules.ts.
export function releasedCondition(now: Date) {
  return sql`(NOT p.selected OR p.visible_after <= ${now})`;
}
export function listedCondition(now: Date) {
  return sql`p.visibility = 'public' AND p.eligible AND ${releasedCondition(now)}`;
}
export function storyReportCondition(now: Date) {
  return sql`p.visibility = 'public' AND s.participation_mode = 'editorial' AND ${releasedCondition(now)}`;
}
export function selectedCondition(now: Date) {
  return sql`p.visibility = 'public' AND p.selected AND p.visible_after <= ${now}`;
}
export function publicReleasedCondition(now: Date) {
  return sql`p.visibility = 'public' AND ${releasedCondition(now)}`;
}
export function seatedCondition(now: Date) {
  return sql`p.visibility = 'public' AND p.selected AND p.seat AND p.visible_after <= ${now}`;
}
export function compositeCondition() {
  return sql`EXISTS (SELECT 1 FROM analyses evidence_an WHERE evidence_an.id = p.analysis_id AND evidence_an.output->>'scope' = 'composite')`;
}
export function latestCompositeCondition(article: ReturnType<typeof sql>) {
  return sql`(SELECT x.output->>'scope' = 'composite' FROM analyses x WHERE x.article_id = ${article}
    ORDER BY x.input_revision DESC, x.id DESC LIMIT 1) IS TRUE`;
}
export function evidenceCondition() {
  return sql`fa.role <> 'mention' AND NOT ${compositeCondition()}`;
}
export function ownFactEvidenceCondition() {
  return sql`EXISTS (SELECT 1 FROM fact_articles fa WHERE fa.fact_id = p.fact_id AND fa.article_id = p.article_id AND ${evidenceCondition()})`;
}
// AI生成
// Publication rules. Each rule is defined once here and used by every exit.
export interface SourceFacts {
  id: string;
  name: string;
  kind: string;
  tier: string;
  participation_mode: string;
  first_party: boolean;
  site_fulltext: boolean;
  syndicate_fulltext: boolean;
}
export function channelOf(sourceKind: string, hasXPost: boolean): "x" | "news" {
  return sourceKind === "x_search" || hasXPost ? "x" : "news";
}
export function isPoolEligible(input: {
  participationMode: string;
  relevance: string | null;
  title: string | null;
  summary: string | null;
  originalPost?: boolean;
}): boolean {
  return input.participationMode === "editorial" && input.relevance === "pass" && !!input.title && (!!input.summary || input.originalPost === true);
}
export function hasItemPage(p: { visibility: string; sourceMode: string }): boolean {
  return p.visibility !== "withdrawn" && p.sourceMode === "editorial";
}
export function isSelectable(eligible: boolean, judgedSelected: boolean | null, tier: string): boolean {
  return eligible && judgedSelected === true && tier !== "EXCLUDE_MP";
}
export function bodyModeOf(source: SourceFacts, bodyStatus: string, hasBody: boolean, licence: string | null = null): "full" | "summary" {
  const allowed = licence === "official-document" ? true : licence === "quote-only" ? false : source.site_fulltext;
  return allowed && bodyStatus === "ok" && hasBody ? "full" : "summary";
}
export function mayRedistribute(source: SourceFacts, bodyMode: "full" | "summary"): boolean {
  return source.syndicate_fulltext && bodyMode === "full";
}
export function isIndexable(p: { visibility: string; sourceMode: string; hasSummary: boolean; selected: boolean; seoIndexedAt: Date | null; seoExcludedAt: Date | null }): boolean {
  return p.visibility === "public" && hasItemPage(p) && p.hasSummary && p.seoExcludedAt === null && (p.selected || p.seoIndexedAt !== null);
}
export function displayTags(tags: string[]): string[] {
  return tags.filter((t) => !t.startsWith("entity:"));
}
export function publicSourceName(name: string): string {
  let bare = name;
  while (/（[^（）]*）/.test(bare)) bare = bare.replace(/（[^（）]*）/g, " ");
  const x = /^X[:：]\s*(.*?)\s*(?:\(@[^)]*\))?\s*$/.exec(bare);
  return (x ? x[1]! : bare).replace(/\s+/g, " ").trim() || /@\w+/.exec(name)?.[0] || name.trim();
}
// AI生成
// A source's T1 label and its authority to speak for an event are separate inputs.
export interface RepresentativeIdentity {
  source_tier: string;
  publisher_role: string | null;
  owner_entity_id: string | null;
  fact_subject: string | null;
}
export const REPRESENTATIVE_COLUMNS = sql`s.tier AS source_tier, s.config->>'publisherRole' AS publisher_role,
  s.owner_entity_id, f.subject AS fact_subject`;
export function representativePriority(row: Partial<RepresentativeIdentity>): number {
  if (row.source_tier === "T1") return 0;
  const owner = entityIdentity(row.owner_entity_id);
  const subjects = row.fact_subject?.split(/[,，、;；+＋&＆/]/u).map((subject) => entityIdentity(subject)) ?? [];
  if (!owner || subjects.some((subject) => !subject) || !subjects.includes(owner)) return 3;
  if (row.publisher_role === "organization") return 1;
  if (row.publisher_role === "person") return 2;
  return 3;
}
export type RepresentativeRow = Partial<RepresentativeIdentity> & { id?: string; article_id?: string; body_mode: "full" | "summary"; score: number | null; timeline_at: Date; };
export function pickRepresentative<T extends RepresentativeRow>(rows: T[]): T {
  return [...rows].sort((a, b) => representativePriority(a) - representativePriority(b)
    || Number(b.body_mode === "full") - Number(a.body_mode === "full")
    || Number(b.score ?? 0) - Number(a.score ?? 0)
    || a.timeline_at.getTime() - b.timeline_at.getTime()
    || (a.article_id ?? a.id ?? "").localeCompare(b.article_id ?? b.id ?? ""))[0]!;
}
// AI生成
export const siteUrl = (path: string): string => `${config.siteUrl}${path}`;
export const itemUrl = (id: string): string => siteUrl(`/items/${id}`);
export const storyUrl = (publicId: string): string => siteUrl(`/story/${publicId}`);
export const periodUrl = (kind: "weekly" | "monthly", key: string): string => siteUrl(`/${kind}/${key}`);
const storyOrigin = (): string => serverModules().map((m) => m.storyOrigin?.()).find((o) => o) ?? config.siteUrl;
export const v1StoryUrl = (publicId: string): string => `${storyOrigin()}/story/${publicId}`;
export const v1StoryApiUrl = (publicId: string): string => `${storyOrigin()}/api/v1/stories/${publicId}`;
// AI生成
// Which originals the site may show in full.
//
// 《中华人民共和国著作权法》第五条：法律、法规及国家机关的决议、决定、命令等，不适用著作权法。
// A state organ's document is therefore not a work at all and may be shown in full; the news report
// printed beside it in the same feed is a work, and may not. A source-level switch cannot tell the
// two apart, so each article carries its own licence (rules.ts bodyModeOf reads it).
//
// This rule is a reading of the material, not a legal opinion. It asks three things of an article:
//   - it comes from an official source's own document column (a document column, not a news column);
//   - its title is a document and not an explanation of one (解读、答记者问、图解… are not);
//   - it looks like a document: it carries its own 发文字号, or its title names its kind
//     （通知、意见、办法…）。
// A column that only republishes another organ's work (思政网转载部委文件) counts only when the
// document keeps its own number, because the exemption belongs to the document, not to the site
// that reprinted it. Anything the rule is unsure about stays closed: a document left shut is a
// smaller harm than a work opened by mistake.
export type BodyLicence = "official-document" | "quote-only" | null;
export type DocumentColumn = "state-organ" | "policy-repost";
interface ColumnRule {
  kind: DocumentColumn;
  hosts: string[];
  path: RegExp;
}
const COLUMNS: ColumnRule[] = [
  { kind: "state-organ", hosts: ["gov.cn", "www.gov.cn"], path: /^\/zhengce\/(content|zhengceku)\// },
  { kind: "state-organ", hosts: ["gov.cn", "www.gov.cn"], path: /^\/zhengce\/(19|20)\d{2}-\d{2}\// },
  { kind: "state-organ", hosts: ["moe.gov.cn", "www.moe.gov.cn"], path: /^\/srcsite\// },
  { kind: "policy-repost", hosts: ["sizhengwang.cn", "www.sizhengwang.cn"], path: /^\/a\/zcwj_/ },
];
const FILE_KINDS = ["通知", "意见", "办法", "规定", "决定", "命令", "公告", "通告", "函", "批复", "方案", "规划", "条例", "细则", "准则", "章程", "规则", "指南", "通报"];
const NOT_A_DOCUMENT = /(解读|答记者问|答问|访谈|图解|一图|问答|新闻发布会|例行发布会|吹风会|讲话|致辞|贺信|贺电|评论|综述|侧记|微观察|观察|征求意见|征集意见|草案|征求意见稿|政策咨询|热点问答|实录|实录|视频|直播|图集|漫画)/;
const QA_BODY = /(?:^|\n)\s*(?:问|答|记者问)\s*[:：]|记者\s*[:：]/;
export interface LicenceInput {
  tier: string;
  participationMode: string;
  url: string;
  title: string | null;
  docNumber: string | null;
  bodyText?: string | null;
}
export function documentColumn(url: string): DocumentColumn | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  const path = decodeURIComponent(parsed.pathname);
  for (const column of COLUMNS) {
    if (!column.hosts.includes(host)) continue;
    if (column.path.test(path)) return column.kind;
  }
  return null;
}
export function isFileStyleTitle(title: string): boolean {
  const bare = title.replace(/[《》「」\s（）()]/g, "");
  return FILE_KINDS.some((kind) => bare.endsWith(kind));
}
export function isExcludedForm(title: string, bodyText?: string | null): boolean {
  if (NOT_A_DOCUMENT.test(title)) return true;
  if (bodyText && QA_BODY.test(bodyText.slice(0, 600))) return true;
  return false;
}
function isOfficialSource(input: LicenceInput): boolean {
  return input.tier === "T1" && input.participationMode === "editorial";
}
export function officialDocumentLicence(input: LicenceInput): BodyLicence {
  if (!isOfficialSource(input)) return null;
  const column = documentColumn(input.url);
  if (!column) return null;
  const title = (input.title ?? "").trim();
  if (!title || isExcludedForm(title, input.bodyText)) return null;
  if (!input.docNumber && !isFileStyleTitle(title)) return null;
  if (column === "policy-repost" && !input.docNumber) return null;
  return "official-document";
}
export function effectiveLicence(stored: string | null, override: string | null): BodyLicence {
  const mark = (override ?? "").trim();
  if (mark === "none") return null;
  for (const value of [mark, (stored ?? "").trim()]) {
    if (value === "official-document" || value === "quote-only") return value;
  }
  return null;
}
import { sql } from "../db.ts";
import { entityIdentity } from "../editorial/writing.ts";
import { config } from "../config.ts";
import { serverModules } from "../modules.ts";
