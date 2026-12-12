// AI生成
// Reports through the public read layer: website DTOs and the v1 shapes. Only real reports are
// listed; a missing date is a 404, never another day. Withdrawn citations are marked, not shown.
import type { ReportCitation, ReportDetail, ReportIndexEntry, ReportNavigationEntry, ReportKind } from "@aihot/contracts/site";
import { REPORTS, SITE, withSubject } from "@aihot/site";
import { sql } from "../db.ts";
import { cached, type Cached } from "../lib/cache.ts";
import { proxiedImage, proxiedImageSet } from "../media/imgproxy.ts";
import { isoWeekRange, monthRange } from "@aihot/contracts/time";
import { itemUrl, periodUrl, siteUrl } from "./scope.ts";
import { publicSourceName } from "./scope.ts";
import { listedCondition, publicReleasedCondition } from "./scope.ts";
export type { ReportKind };
interface ReportRow {
  kind: ReportKind;
  key: string;
  window_start: Date;
  window_end: Date;
  content: Record<string, any>;
  generated_at: Date;
}
interface Availability {
  available: boolean;
  summary: string | null;
  firstParty: boolean;
  sourceId: string | null;
  sourceName: string | null;
  sourceIcon: string | null;
  publishedAt: Date | null;
}
async function availability(ids: string[]): Promise<Map<string, Availability>> {
  const out = new Map<string, Availability>();
  if (ids.length === 0) return out;
  const rows = await sql<{ id: string; available: boolean; summary: string | null; first_party: boolean; source_id: string; source_name: string | null; icon_url: string | null; at: Date | null }[]>`
    SELECT p.article_id AS id, (${publicReleasedCondition(new Date())}) AS available, p.summary, (s.tier = 'T1') AS first_party, p.source_id, s.name AS source_name, s.icon_url,
      coalesce(p.published_at, p.discovered_at) AS at
    FROM publications p LEFT JOIN sources s ON s.id = p.source_id
    WHERE p.article_id IN ${sql(ids)}`;
  for (const r of rows) {
    out.set(r.id, { available: r.available, summary: r.summary, firstParty: r.first_party, sourceId: r.source_id, sourceName: r.source_name, sourceIcon: r.icon_url, publishedAt: r.at, });
  }
  return out;
}
async function unavailableIds(ids: string[]): Promise<Set<string>> {
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length) return new Set();
  const rows = await sql<{ id: string }[]>`
    SELECT p.article_id AS id FROM publications p
    WHERE p.article_id = ANY(${unique}::text[]) AND NOT (${publicReleasedCondition(new Date())})`;
  return new Set(rows.map((r) => r.id));
}
export async function reportIndexRows(kind: ReportKind, limit: number) {
  return sql<{ key: string; issue_number: number; content: Record<string, any>; generated_at: Date }[]>`
    SELECT key, generated_at, (row_number() OVER (ORDER BY key))::int AS issue_number, jsonb_build_object(
      'headline', content->'headline', 'title', content->'title',
      'leadItemId', content->'leadItemId', 'highlights', content->'highlights',
      'themes',
      jsonb_build_array(jsonb_build_object('storyRefs',
        (SELECT coalesce(jsonb_agg(jsonb_build_object('itemId', item->'itemId', 'title', item->'title') ORDER BY ord), '[]'::jsonb)
         FROM jsonb_array_elements(jsonb_path_query_array(content, '$.themes[*].storyRefs[*]'::jsonpath)
         ) WITH ORDINALITY AS cited(item, ord))))) AS content
    FROM reports WHERE kind = ${kind} ORDER BY key DESC LIMIT ${limit}`;
}
function entriesOf(content: Record<string, any>): Array<Record<string, any>> {
  return (content.themes ?? []).flatMap((t: any) => t.storyRefs ?? []);
}
function leadCandidates(content: Record<string, any>): Array<Record<string, any>> {
  const entries = entriesOf(content);
  const leadId = content.leadItemId ?? writtenLeadId(content, entries);
  if (!leadId) return periodicHeadline(content) ? [] : entries;
  const byId = new Map(entries.filter((e) => e.itemId).map((e) => [String(e.itemId), e]));
  const order = new Set([leadId, ...(content.highlights ?? []), ...entries.map((e) => e.itemId)].filter(Boolean).map(String));
  return [...order].map((id) => byId.get(id)).filter((e): e is Record<string, any> => !!e);
}
export interface IssueLead { itemId: string | null; title: string; leadParagraph: string | null }
function writtenLeadId(content: Record<string, any>, entries = entriesOf(content)): string | null {
  const title = periodicHeadline(content);
  if (!title) return null;
  return leadItemOf(title, [], entries as ReportCitation[])?.itemId ?? null;
}
export function issueLead(content: Record<string, any>, gone: Set<string>): IssueLead | null {
  const candidates = leadCandidates(content);
  if (!candidates.length) {
    const title = periodicHeadline(content);
    return title ? { itemId: null, title: String(title), leadParagraph: null } : null;
  }
  const first = candidates.find((e) => !e.itemId || !gone.has(String(e.itemId)));
  if (!first) return null;
  const lead = { itemId: first.itemId ? String(first.itemId) : null, title: String(first.title ?? "") };
  const writtenId = content.leadItemId ? null : writtenLeadId(content);
  if (writtenId && first.itemId === writtenId) return { ...lead, title: String(periodicHeadline(content)), leadParagraph: null };
  return { ...lead, leadParagraph: null };
}
function periodOverview(content: Record<string, any>, kind: "weekly" | "monthly", gone: Set<string>): string | null {
  const changed = entriesOf(content).some((e) => e.itemId && gone.has(e.itemId));
  if (!changed && typeof content.overview === "string" && content.overview) return content.overview;
  const shown = leadCandidates(content).filter((e) => !e.itemId || !gone.has(String(e.itemId)));
  if (!shown.length) return null;
  return `${kind === "weekly" ? "本周" : "本月"} ${shown.length} ${REPORTS.entry.measure}${REPORTS.entry.noun}，最受关注的是：${shown.slice(0, 3).map((e) => e.title).join("；")}。`;
}
function periodicHeadline(content: Record<string, any>): string | null {
  const text = String(content.headline ?? content.title ?? "");
  const issueName = text.startsWith(`${SITE.name} `) && /^[周月]报 · /.test(text.slice(SITE.name.length + 1));
  return text && !issueName ? text : null;
}
export async function unavailableHeadlineIds(rows: Array<{ content: Record<string, any> }>): Promise<Set<string>> {
  const reports = rows.map((r) => leadCandidates(r.content)).filter((items) => items.length > 0);
  const gone = new Set<string>();
  const checked = new Set<string>();
  while (true) {
    const candidates = reports.map((items) => items.find((i) => !i.itemId || !gone.has(i.itemId))?.itemId)
      .filter((id): id is string => !!id && !checked.has(id));
    if (!candidates.length) return gone;
    for (const id of await unavailableIds(candidates)) gone.add(id);
    for (const id of candidates) checked.add(id);
  }
}
const goneIn = (avail: Map<string, Availability>) => new Set([...avail].filter(([, a]) => !a.available).map(([id]) => id));
const stillPublic = (raw: Record<string, any>, avail: Map<string, Availability>) => !raw.itemId || (avail.get(raw.itemId)?.available ?? true);
function citationMetadata(raw: Record<string, any>, a: Availability | undefined) {
  return { summary: raw.summary ?? a?.summary ?? null, sourceName: String(a?.sourceName ?? raw.sourceName ?? raw.source?.name ?? ""), sourceUrl: String(raw.sourceUrl ?? raw.links?.original ?? ""), publishedAt: a?.publishedAt?.toISOString() ?? (raw.publishedAt ? new Date(raw.publishedAt).toISOString() : null), };
}
function sectionSummary(section: Record<string, any>, avail: Map<string, Availability>): string | null {
  if ((section.storyRefs ?? []).some((e: Record<string, any>) => !stillPublic(e, avail))) return null;
  return typeof section.summary === "string" && section.summary ? section.summary : null;
}
function citationFrom(raw: Record<string, any>, avail: Map<string, Availability>): ReportCitation {
  const id = raw.itemId ?? null;
  const a = id ? avail.get(id) : undefined;
  if (!stillPublic(raw, avail)) {
    return { itemId: id, title: String(raw.title ?? ""), summary: null, sourceName: "", sourceUrl: "", sourceIconUrl: null, firstParty: false, publishedAt: null, available: false, };
  }
  const iconSrcSet = a?.sourceIcon ? proxiedImageSet(a.sourceIcon, "avatar") : null;
  const metadata = citationMetadata(raw, a);
  return {
    itemId: id,
    title: String(raw.title ?? ""),
    ...metadata,
    sourceName: publicSourceName(metadata.sourceName),
    sourceIconUrl: a?.sourceIcon ? proxiedImage(a.sourceIcon, "avatar") : null,
    ...(iconSrcSet ? { sourceIconSrcSet: iconSrcSet } : {}),
    firstParty: a?.firstParty ?? false,
    available: true,
  };
}
function citedSources(content: Record<string, any>, avail: Map<string, Availability>): number {
  const cited = entriesOf(content).filter((e) => stillPublic(e, avail));
  return new Set(cited.map((e) => (e.itemId ? avail.get(e.itemId)?.sourceId : undefined) ?? e.sourceId).filter(Boolean)).size;
}
const bigrams = (text: string) => { const chars = [...text.toLowerCase().replace(/[\s\p{P}]/gu, "")]; return new Set(chars.slice(1).map((ch, i) => chars[i] + ch)); };
export function leadItemOf(leadTitle: string | undefined, highlights: ReportCitation[], all: ReportCitation[]): ReportCitation | undefined {
  if (!leadTitle) return highlights.find((c) => c.available) ?? all.find((c) => c.available);
  const want = bigrams(leadTitle);
  if (want.size === 0) return undefined;
  let best: { c: ReportCitation; share: number } | undefined;
  for (const c of all) {
    const have = bigrams(c.title);
    const share = [...want].filter((b) => have.has(b)).length / want.size;
    if (!best || share > best.share) best = { c, share };
  }
  return best && best.share >= 0.5 ? best.c : undefined;
}
async function leadCover(itemId: string): Promise<{ url: string; srcSet?: string; width: number | null; height: number | null } | null> {
  const [row] = await sql<{ m: { url: string; width?: number; height?: number } }[]>`
    SELECT img.m
    FROM publications p JOIN articles a ON a.id = p.article_id
    CROSS JOIN LATERAL (
      SELECT m FROM jsonb_array_elements(coalesce(a.media, '[]'::jsonb)) m
      WHERE m->>'kind' = 'image' AND coalesce((m->>'width')::numeric, 800) >= 480 LIMIT 1
    ) img
    WHERE (p.article_id = ${itemId} OR p.story_id = (SELECT story_id FROM publications WHERE article_id = ${itemId}))
      AND ${listedCondition(new Date())} AND p.body_mode <> 'summary'
    ORDER BY (p.article_id = ${itemId}) DESC, p.first_party DESC, coalesce(p.score, 0) DESC, p.article_id
    LIMIT 1`;
  if (!row) return null;
  const url = proxiedImage(row.m.url, "full");
  if (!url) return null;
  const srcSet = proxiedImageSet(row.m.url, "hero");
  return { url, ...(srcSet ? { srcSet } : {}), width: typeof row.m.width === "number" ? row.m.width : null, height: typeof row.m.height === "number" ? row.m.height : null };
}
function readingMinutes(text: string): number {
  return Math.max(1, Math.round([...text].length / 450));
}
async function neighbors(kind: ReportKind, key: string): Promise<{ prev: string | null; next: string | null }> {
  const [row] = await sql<{ prev: string | null; next: string | null }[]>`
    SELECT (SELECT key FROM reports WHERE kind = ${kind} AND key < ${key} ORDER BY key DESC LIMIT 1) AS prev,
      (SELECT key FROM reports WHERE kind = ${kind} AND key > ${key} ORDER BY key ASC LIMIT 1) AS next`;
  return { prev: row?.prev ?? null, next: row?.next ?? null };
}
export async function loadReport(kind: ReportKind, key: string): Promise<ReportDetail | null> {
  const [r] = await sql<(Pick<ReportRow, "content" | "generated_at"> & { issue_number: number })[]>`
    SELECT r.content, r.generated_at, (SELECT count(*)::int FROM reports earlier WHERE earlier.kind = r.kind AND earlier.key <= r.key) AS issue_number
    FROM reports r WHERE r.kind = ${kind} AND r.key = ${key}`;
  if (!r) return null;
  const c = r.content;
  const entries: Array<Record<string, any>> = (c.themes ?? []).flatMap((t: any) => t.storyRefs ?? []);
  const avail = await availability([...new Set(entries.map((i) => i.itemId).filter(Boolean))]);
  const cite = (raw: Record<string, any>) => citationFrom(raw, avail);
  const sections: ReportDetail["sections"] = (c.themes ?? []).map((t: any) => ({ label: String(t.heading), summary: sectionSummary(t, avail), items: (t.storyRefs ?? []).map(cite) }));
  const all = sections.flatMap((s) => s.items);
  const highlightIds: string[] = c.highlights ?? [];
  const highlights = highlightIds.length
    ? highlightIds.map((id) => all.find((x: ReportCitation) => x.itemId === id)).filter((x): x is ReportCitation => !!x)
    : all.slice(0, 3);
  const text = [c.overview ?? "", ...all.map((i: ReportCitation) => `${i.title}${i.summary ?? ""}`)].join("");
  const gone = goneIn(avail);
  const hasCitedLead = !!c.leadItemId || !!writtenLeadId(c);
  const named = hasCitedLead ? issueLead(c, gone) : null;
  const overview = periodOverview(c, kind, gone);
  const leadItem = hasCitedLead
    ? all.find((x) => x.itemId === named?.itemId)
    : (highlights.find((x) => x.available) ?? all.find((x) => x.available));
  const [{ prev, next }, picture] = await Promise.all([neighbors(kind, key), leadItem?.itemId && leadItem.available ? leadCover(leadItem.itemId) : null]);
  const cover = picture && leadItem ? { ...picture, caption: c.leadItemId ? null : leadItem.title } : null;
  const headline = periodicHeadline(c);
  const title = String((hasCitedLead && c.title === headline ? named?.title : c.title) ?? (kind === "weekly" ? `${SITE.name} 周报 · ${key}` : `${SITE.name} 月报 · ${key}`));
  return {
    kind,
    key,
    issueNumber: r.issue_number,
    title,
    generatedAt: r.generated_at.toISOString(),
    lead: hasCitedLead
      ? (named ? { title: named.title, leadParagraph: overview ?? "" } : null)
      : c.lead ? { ...c.lead, leadParagraph: overview ?? "" } : (headline ? { title: headline, leadParagraph: overview ?? "" } : null),
    leadItemId: c.leadItemId && leadItem?.available ? leadItem.itemId : null,
    overview,
    highlights,
    sections,
    flashes: [],
    cover,
    metrics: {
      ...c.metrics,
      ...(c.metrics?.firstPartyEvents !== undefined ? { firstPartyEvents: all.filter((i) => i.firstParty).length } : {}),
      ...(c.metrics?.sourcesCount !== undefined ? { sourcesCount: citedSources(c, avail) } : {}),
    },
    readingMinutes: readingMinutes(text),
    prev,
    next,
  };
}
const INDEX_LIMIT = 400;
const indexes = new Map<ReportKind, Cached<{ rows: Awaited<ReturnType<typeof reportIndexRows>>; gone: Set<string> }>>();
export function reportIndex(kind: ReportKind) {
  let entry = indexes.get(kind);
  if (!entry) {
    entry = cached(async () => {
      const rows = await reportIndexRows(kind, INDEX_LIMIT);
      return { rows, gone: await unavailableHeadlineIds(rows) };
    }, { freshMs: 60_000, maxStaleMs: 60_000 });
    indexes.set(kind, entry);
  }
  return entry.get();
}
export async function listReports(kind: ReportKind, limit = INDEX_LIMIT): Promise<ReportIndexEntry[]> {
  const index = await reportIndex(kind);
  const rows = index.rows.slice(0, limit);
  const gone = index.gone;
  return rows.map((r) => ({ key: r.key, issueNumber: r.issue_number, title: issueLead(r.content, gone)?.title ?? null, count: entriesOf(r.content).length, }));
}
const attribution = (url: string) => ({ name: SITE.name, url });
export interface FeedIssue {
  key: string;
  generatedAt: Date;
  headline: string | null;
  leadParagraph: string | null;
  sections: Array<{ label: string; items: Array<{ title: string; link: string }> }>;
}
export async function feedIssues(kind: ReportKind, limit: number): Promise<FeedIssue[]> {
  const rows = await sql<{ key: string; generated_at: Date; content: Record<string, any> }[]>`
      SELECT key, generated_at, jsonb_build_object(
        'headline', content->'headline', 'title', content->'title', 'overview', content->'overview',
        'leadItemId', content->'leadItemId', 'highlights', content->'highlights',
        'themes', (SELECT coalesce(jsonb_agg(jsonb_build_object('heading', t->'heading', 'storyRefs',
          (SELECT coalesce(jsonb_agg(jsonb_build_object('itemId', i->'itemId', 'title', i->'title') ORDER BY ord), '[]'::jsonb)
           FROM jsonb_array_elements(coalesce(t->'storyRefs', '[]'::jsonb)) WITH ORDINALITY AS e(i, ord))) ORDER BY tord), '[]'::jsonb)
          FROM jsonb_array_elements(coalesce(content->'themes', '[]'::jsonb)) WITH ORDINALITY AS x(t, tord))) AS content
      FROM reports WHERE kind = ${kind} ORDER BY key DESC LIMIT ${limit}`;
  const gone = await unavailableIds(rows.flatMap((r) => entriesOf(r.content).map((i) => i.itemId)));
  return rows.map((r) => {
    const lead = issueLead(r.content, gone);
    const groups: Array<{ label: unknown; items?: Array<Record<string, any>> }> =
      (r.content.themes ?? []).map((t: any) => ({ label: t.heading, items: t.storyRefs }));
    return {
      key: r.key,
      generatedAt: r.generated_at,
      headline: lead?.title ?? null,
      leadParagraph: periodOverview(r.content, kind, gone),
      sections: groups.map((g) => ({
        label: String(g.label),
        items: (g.items ?? []).filter((i) => i.itemId && !gone.has(i.itemId)).map((i) => ({ title: String(i.title), link: itemUrl(i.itemId) })),
      })).filter((s) => s.items.length > 0),
    };
  });
}
export type PeriodKind = "weekly" | "monthly";
function periodOf(kind: PeriodKind, key: string) {
  const range = kind === "weekly" ? isoWeekRange(key) : monthRange(key);
  return { ...(kind === "weekly" ? { week: key } : { month: key }), periodStart: range?.start ?? null, periodEnd: range?.end ?? null };
}
export function isPeriodKey(kind: PeriodKind, key: string): boolean {
  return (kind === "weekly" ? isoWeekRange(key) : monthRange(key)) !== null;
}
export async function v1Periods(kind: PeriodKind, limit: number) {
  const index = await reportIndex(kind);
  const items = index.rows.slice(0, limit).map((r) => {
    const url = periodUrl(kind, r.key);
    return {
      ...periodOf(kind, r.key),
      generatedAt: r.generated_at.toISOString(),
      headline: issueLead(r.content, index.gone)?.title ?? null,
      links: { aihot: url },
      attribution: attribution(url),
    };
  });
  return { schemaVersion: 1 as const, count: items.length, items };
}
export async function v1Period(kind: PeriodKind, key: string | "latest") {
  const [r] = key === "latest"
    ? await sql<ReportRow[]>`SELECT kind, key, window_start, window_end, content, generated_at FROM reports WHERE kind = ${kind} ORDER BY key DESC LIMIT 1`
    : await sql<ReportRow[]>`SELECT kind, key, window_start, window_end, content, generated_at FROM reports WHERE kind = ${kind} AND key = ${key}`;
  if (!r) return null;
  const c = r.content;
  const raw: Array<Record<string, any>> = (c.themes ?? []).flatMap((t: any) => t.storyRefs ?? []);
  const avail = await availability([...new Set(raw.map((i) => i.itemId).filter(Boolean))] as string[]);
  const ok = (i: Record<string, any>) => !i.itemId || (avail.get(i.itemId)?.available ?? true);
  const gone = goneIn(avail);
  const url = periodUrl(kind, r.key);
  return {
    schemaVersion: 1 as const,
    report: {
      ...periodOf(kind, r.key),
      generatedAt: r.generated_at.toISOString(),
      windowStart: r.window_start.toISOString(),
      windowEnd: r.window_end.toISOString(),
      links: { aihot: url },
      attribution: attribution(url),
      headline: issueLead(c, gone)?.title ?? null,
      overview: periodOverview(c, kind, gone),
      sections: (c.themes ?? []).map((t: any) => ({
        label: String(t.heading),
        summary: sectionSummary(t, avail),
        items: (t.storyRefs ?? []).filter(ok).map((i: any) => { const metadata = citationMetadata(i, avail.get(i.itemId)); return { title: String(i.title), summary: String(metadata.summary ?? ""), source: { name: metadata.sourceName }, links: { aihot: i.itemId ? itemUrl(i.itemId) : null, original: metadata.sourceUrl }, publishedAt: metadata.publishedAt, attribution: attribution(i.itemId ? itemUrl(i.itemId) : url), }; }),
      })).filter((s: { items: unknown[] }) => s.items.length > 0),
    },
  };
}
export { siteUrl };
export function reportNavigation(index: ReportIndexEntry[], key: string): ReportNavigationEntry[] {
  const at = index.findIndex((e) => e.key === key);
  return index.map((entry, n) => ({ key: entry.key, issueNumber: entry.issueNumber,
    ...(entry.key.slice(0, 7) === key.slice(0, 7) || n < 3 || Math.abs(n - at) <= 1 ? { title: entry.title } : {}),
  }));
}
export async function loadReportNavigation(kind: ReportKind, key: string) {
  return reportNavigation(await listReports(kind), key);
}
export async function loadReportMonth(kind: ReportKind, month: string) {
  return (await listReports(kind)).filter((e) => e.key.startsWith(month)).map(({ key, issueNumber, title }) => ({ key, issueNumber, title }));
}
