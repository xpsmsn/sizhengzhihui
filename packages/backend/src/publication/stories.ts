// AI生成
// Stories (events) and the hot ranking through the public read layer. The website sees heat values;
// v1 and MCP only see ranks and counts.
export type StoryLookup = { kind: "found"; storyId: number; publicId: string } | { kind: "merged"; target: string } | { kind: "not_found" };
function storyStatusFor(latestAt: Date | null, now: number): "active" | "watching" | "settled" {
  if (!latestAt) return "settled";
  const age = now - latestAt.getTime();
  if (age < 24 * 3600 * 1000) return "active";
  if (age < 72 * 3600 * 1000) return "watching";
  return "settled";
}
export async function resolveStory(publicId: string): Promise<StoryLookup> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(publicId)) return { kind: "not_found" };
  const [s] = await sql<{ id: number; merged_into: number | null }[]>`SELECT id, merged_into FROM stories WHERE public_id = ${publicId}`;
  let targetId: number | null = s ? (s.merged_into ?? null) : null;
  if (!s) {
    const [alias] = await sql<{ story_id: number }[]>`SELECT story_id FROM story_aliases WHERE public_id = ${publicId}`;
    if (!alias) return { kind: "not_found" };
    targetId = alias.story_id;
  }
  if (targetId) {
    for (let i = 0; i < 10; i++) {
      const rows: Array<{ id: number; public_id: string; merged_into: number | null }> = await sql`SELECT id, public_id::text, merged_into FROM stories WHERE id = ${targetId}`;
      const t = rows[0];
      if (!t) return { kind: "not_found" };
      if (!t.merged_into) return { kind: "merged", target: t.public_id };
      targetId = t.merged_into;
    }
    return { kind: "not_found" };
  }
  return { kind: "found", storyId: s!.id, publicId };
}
interface ReportRow extends RepresentativeIdentity {
  role: string;
  body_mode: "full" | "summary";
  score: number | null;
  timeline_at: Date;
  id: string;
  title: string;
  summary: string | null;
  url: string;
  selected: boolean;
  at: Date;
  source_id: string;
  source_name: string;
  first_party: boolean;
  fact_id: number;
}
async function storyReports(storyId: number, now: Date): Promise<ReportRow[]> {
  return sql<ReportRow[]>`
    SELECT DISTINCT ON (p.article_id) p.article_id AS id, p.title, p.summary, p.url, p.selected,
      coalesce(p.published_at, p.discovered_at) AS at, s.id AS source_id, s.name AS source_name,
      (s.tier = 'T1') AS first_party, f.id AS fact_id,
      CASE WHEN ${compositeCondition()} THEN 'mention' ELSE fa.role END AS role, p.body_mode, p.score, p.timeline_at, ${REPRESENTATIVE_COLUMNS}
    FROM facts f JOIN fact_articles fa ON fa.fact_id = f.id JOIN publications p ON p.article_id = fa.article_id
    JOIN sources s ON s.id = p.source_id
    WHERE f.story_id = ${storyId} AND ${storyReportCondition(now)}
    ORDER BY p.article_id, (fa.role = 'primary') DESC, (fa.role <> 'mention') DESC, f.id`;
}
function reportView(r: ReportRow): StoryReportView {
  return { id: r.id, title: r.title, summary: r.summary, source: { name: publicSourceName(r.source_name), firstParty: r.first_party }, publishedAt: r.at.toISOString(), selected: r.selected, };
}
async function storyContent(storyId: number, now: Date) {
  const [s] = await sql<{ public_id: string; title: string }[]>`SELECT public_id::text, title FROM stories WHERE id = ${storyId}`;
  if (!s) return null;
  const reports = await storyReports(storyId, now);
  if (reports.length === 0) return null;
  reports.sort((a, b) => b.at.getTime() - a.at.getTime() || a.id.localeCompare(b.id));
  const primaryReports = reports.filter((r) => r.role !== "mention");
  const byFact = new Map<number, ReportRow[]>();
  for (const r of primaryReports) byFact.set(r.fact_id, [...(byFact.get(r.fact_id) ?? []), r]);
  const facts = await sql<{ id: number; public_id: string; title: string }[]>`
    SELECT id, public_id, title FROM facts WHERE story_id = ${storyId}`;
  const developments = facts
    .filter((f) => byFact.has(f.id))
    .map((f) => { const members = byFact.get(f.id)!; const selected = members.filter((r) => r.selected); const rep = pickRepresentative(selected.length ? selected : members); const first = members.reduce((m, r) => (r.at < m ? r.at : m), members[0]!.at); return { factId: f.public_id, title: f.title, firstReportAt: first.toISOString(), reportCount: members.length, representative: rep }; })
    .sort((a, b) => Date.parse(b.firstReportAt) - Date.parse(a.firstReportAt));
  const latestReport = primaryReports[0];
  if (!latestReport) return null;
  const firstReportAt = primaryReports[primaryReports.length - 1]!.at;
  return { s, reports, primaryReports, developments, latestReport, firstReportAt };
}
async function relatedStories(storyId: number, now: Date) {
  return sql<{ public_id: string; title: string; relation: "storyline" | "related" }[]>`
    SELECT st.public_id::text, st.title, l.relation FROM story_links l JOIN stories st ON st.id = l.other_id
    WHERE l.story_id = ${storyId} AND st.merged_into IS NULL AND EXISTS (
      SELECT 1 FROM facts f JOIN fact_articles fa ON fa.fact_id = f.id JOIN publications p ON p.article_id = fa.article_id
      JOIN sources s ON s.id = p.source_id
      WHERE f.story_id = st.id AND ${evidenceCondition()} AND ${storyReportCondition(now)}
    ) ORDER BY st.latest_at DESC NULLS LAST, st.id DESC LIMIT 8`;
}
export async function loadStoryDetail(storyId: number, now = new Date()): Promise<StoryDetail | null> {
  const content = await storyContent(storyId, now);
  if (!content) return null;
  const { s, reports, developments, latestReport, firstReportAt } = content;
  const heat = await heatSeries(storyId, now);
  const [related, topics, texts] = await Promise.all([relatedStories(storyId, now), topicsOfStory(storyId, now), storyTexts([storyId], now)]);
  const text = texts.get(storyId)!;
  const latest = text.latest ?? latestReport;
  const latestAt = latest.at;
  const origin = developments[developments.length - 1]?.representative;
  return {
    publicId: s.public_id,
    title: s.title,
    status: storyStatusFor(latestAt, now.getTime()),
    reportCount: reports.length,
    sourceCount: new Set(reports.map((r) => r.source_id)).size,
    firstReportAt: firstReportAt.toISOString(),
    latestAt: latestAt.toISOString(),
    digest: text.digest,
    digestUpdatedAt: text.digestUpdatedAt?.toISOString() ?? null,
    summary: text.summary,
    excerpt: !text.digest && !text.summary && origin?.summary ? { text: origin.summary, sourceName: publicSourceName(origin.source_name) } : null,
    latest: latest.title,
    latestReport: { id: latest.id },
    developments: developments.map((d) => ({ ...d, representative: reportView(d.representative) })),
    officialReports: reports.filter((r) => r.role !== "mention" && r.first_party).slice(0, 12).map(reportView),
    timeline: reports.slice(0, 100).map(reportView),
    heat: heat.map((h): HeatPoint => ({ hour: h.hour.toISOString(), heat: Number(h.heat), participants: h.participants })),
    related: related.map((r) => ({ publicId: r.public_id, title: r.title, relation: r.relation })),
    topics,
  };
}
const SPARK_HOURS = 24;
async function sparklines(storyIds: number[], at: Date): Promise<Map<number, Array<number | null>>> {
  const end = Math.floor(at.getTime() / 3600000) * 3600000;
  const start = end - SPARK_HOURS * 3600000;
  const rows = storyIds.length
    ? await sql<{ story_id: number; hour: Date; heat: string }[]>`
        SELECT story_id, hour, heat FROM story_heat_hourly
        WHERE story_id = ANY(${storyIds}::bigint[]) AND complete AND hour >= ${new Date(start)} AND hour <= ${new Date(end)}`
    : [];
  const out = new Map<number, Array<number | null>>(storyIds.map((id) => [id, Array.from({ length: SPARK_HOURS + 1 }, () => null)]));
  for (const r of rows) {
    const slot = Math.round((r.hour.getTime() - start) / 3600000);
    const line = out.get(Number(r.story_id));
    if (line && slot >= 0 && slot <= SPARK_HOURS) line[slot] = Number(r.heat);
  }
  return out;
}
const hotCovers = cachedByKey((ranking: HotRanking) => String(ranking.id), queryHotCovers, { ...SHARED_ONLY, maxKeys: 4 });
async function queryHotCovers({ entries }: HotRanking) {
  const at = new Date();
  const ids = entries.map((e) => e.storyId);
  const reps = entries.map((e) => e.representativeItemId).filter((id): id is string => !!id);
  const rows = await sql<{ story_id: number; m: { url: string; width?: number; height?: number } }[]>`
    SELECT DISTINCT ON (p.story_id) p.story_id, img.m
    FROM publications p JOIN articles a ON a.id = p.article_id
    CROSS JOIN LATERAL (
      SELECT m FROM jsonb_array_elements(coalesce(a.media, '[]'::jsonb)) m
      WHERE m->>'kind' = 'image' AND coalesce((m->>'width')::numeric, 800) >= 480 LIMIT 1
    ) img
    WHERE p.story_id = ANY(${ids}::bigint[]) AND ${listedCondition(at)} AND p.body_mode <> 'summary'
    ORDER BY p.story_id, (p.article_id::text = ANY(${reps}::text[])) DESC, p.first_party DESC, p.selected DESC, coalesce(p.score, 0) DESC, p.article_id`;
  const covers = new Map(rows.map((c) => [Number(c.story_id), { url: c.m.url, width: typeof c.m.width === "number" ? c.m.width : null, height: typeof c.m.height === "number" ? c.m.height : null }]));
  return covers;
}
const RECENT_FOCUS_LIMIT = 10;
/** 每条内容命中的站内主题 slug，顺序即 topicMembership 的顺序（第一个就是页面显示的主题）。 */
async function hotTopicsFor(articleIds: string[]): Promise<Map<string, string[]>> {
  const rows = articleIds.length
    ? await sql<{ article_id: string; topics: string[] }[]>`
        SELECT p.article_id, ${topicMembership()} AS topics
        FROM publications p WHERE p.article_id = ANY(${articleIds}::text[])`
    : [];
  return new Map(rows.map((r) => [r.article_id, r.topics ?? []]));
}
export async function loadHot(): Promise<HotResponse> {
  const now = new Date();
  const rows = await recentFocusRows(now, RECENT_FOCUS_LIMIT);
  if (!rows.length) return { computedAt: null, windowHours: RECENT_FOCUS_DAYS * 24, entries: [] };
  const topics = await hotTopicsFor(rows.map((r) => r.article_id));
  const topicOf = (articleId: string) => topicLinks(topics.get(articleId) ?? [])[0] ?? null;
  return {
    computedAt: now.toISOString(),
    windowHours: RECENT_FOCUS_DAYS * 24,
    entries: rows.map((r, i) => ({
      rank: i + 1,
      story: { publicId: r.story_public_id ?? r.article_id, title: r.title },
      heat: r.score ?? 0,
      trend: "unknown" as const,
      trendPct: null,
      badges: [] as Array<"surge" | "new" | "rising">,
      participantCount: 0,
      sourceCount: r.source_count,
      reportCount: r.report_count,
      sourceNames: r.source_names.map(publicSourceName),
      participants: [],
      spark: [],
      summary: r.summary,
      latest: null,
      cover: null,
      itemId: r.story_public_id ? null : r.article_id,
      topic: topicOf(r.article_id),
    })),
  };
}
export async function v1HotTopics() {
  const rows = await recentFocusRows(new Date(), RECENT_FOCUS_LIMIT);
  const items = rows.map((r, i) => {
    const story = r.story_public_id ? v1StoryUrl(r.story_public_id) : null;
    const links = {
      aihot: itemUrl(r.article_id),
      original: r.url,
      ...(story ? { story } : {}),
    };
    return { rank: i + 1, id: r.story_public_id ?? r.article_id, title: r.title, source: { name: publicSourceName(r.source_name) }, links, sourceCount: r.source_count, signalCount: 0, participantCount: 0, sourceNames: r.source_names.map(publicSourceName), latestAt: r.timeline_at.toISOString(), };
  });
  return { schemaVersion: 1 as const, count: items.length, items };
}
export async function v1Story(storyId: number) {
  const now = new Date();
  const content = await storyContent(storyId, now);
  if (!content) return null;
  const { s, reports, latestReport, firstReportAt } = content;
  const text = (await storyTexts([storyId], now)).get(storyId)!;
  const latest = text.latest ?? latestReport;
  const latestAt = latest.at;
  const neighbors = (await relatedStories(storyId, now)).map((r) => { const links = { aihot: storyUrl(r.public_id), api: v1StoryApiUrl(r.public_id) }; return { publicId: r.public_id, title: r.title, relation: r.relation, links }; });
  return {
    schemaVersion: 1 as const,
    story: {
      publicId: s.public_id,
      title: s.title,
      status: storyStatusFor(latestAt, now.getTime()) === "settled" ? ("settled" as const) : ("active" as const),
      sourceCount: new Set(reports.map((r) => r.source_id)).size,
      reportCount: reports.length,
      firstReportAt: firstReportAt.toISOString(),
      latestAt: latestAt.toISOString(),
      latest: latest.title,
      digest: text.digest,
      digestUpdatedAt: text.digestUpdatedAt?.toISOString() ?? null,
      links: { aihot: storyUrl(s.public_id) },
      reports: reports.slice(0, 50).map((r) => ({ id: r.id, title: r.title, summary: r.summary, source: { name: r.source_name, firstParty: r.first_party }, publishedAt: r.at.toISOString(), links: { aihot: itemUrl(r.id), original: r.url }, })),
      storyline: neighbors.filter((n) => n.relation === "storyline"),
      related: neighbors.filter((n) => n.relation === "related"),
    },
  };
}
// AI生成
// What the site tells readers about an event (the hot list and the event page), by the rule the digest is
// written by (events/digest.ts): its listed evidence. A digest stands while its saved evidence remains
// public and unchanged; the latest development is the newest listed evidence.
export interface StoryText {
  digest: string | null;
  digestUpdatedAt: Date | null;
  summary: string | null;
  latest: { id: string; title: string; at: Date } | null;
}
export async function storyTexts(storyIds: number[], now = new Date()): Promise<Map<number, StoryText>> {
  if (storyIds.length === 0) return new Map();
  const rows = await sql<{ id: number; digest: string | null; digest_updated_at: Date | null; article_ids: string[] | null; inputs_hash: string | null; current: boolean; summary: string | null; latest_id: string | null; latest_title: string; latest_at: Date }[]>`
    SELECT st.id, st.digest, st.digest_updated_at, saved.article_ids, saved.inputs_hash,
      CASE WHEN EXISTS (
        SELECT 1 FROM facts f JOIN fact_articles fa ON fa.fact_id = f.id JOIN publications p ON p.article_id = fa.article_id
        WHERE f.story_id = st.id AND p.summary = st.summary AND ${evidenceCondition()} AND ${listedCondition(now)}
      ) THEN st.summary END AS summary,
      coalesce(st.digest = saved.digest, false) AND NOT EXISTS (
        SELECT 1 FROM unnest(saved.article_ids) AS input(article_id)
        WHERE NOT EXISTS (SELECT 1 FROM facts f JOIN fact_articles fa ON fa.fact_id = f.id JOIN publications p ON p.article_id = fa.article_id
          WHERE f.story_id = st.id AND p.article_id = input.article_id AND ${evidenceCondition()} AND ${listedCondition(now)})
      ) AS current,
      latest.id AS latest_id, latest.title AS latest_title, latest.at AS latest_at
    FROM stories st LEFT JOIN LATERAL (
      SELECT article_ids, inputs_hash, digest FROM story_digests WHERE story_id = st.id ORDER BY version DESC LIMIT 1
    ) saved ON true LEFT JOIN LATERAL (
      SELECT p.article_id AS id, p.title, coalesce(p.published_at, p.discovered_at) AS at
      FROM facts f JOIN fact_articles fa ON fa.fact_id = f.id JOIN publications p ON p.article_id = fa.article_id
      WHERE f.story_id = st.id AND ${evidenceCondition()} AND ${listedCondition(now)}
      ORDER BY coalesce(p.published_at, p.discovered_at) DESC, p.article_id LIMIT 1
    ) latest ON true
    WHERE st.id = ANY(${storyIds}::bigint[])`;
  const reports = await digestReports(sql, rows.filter((r) => r.current && r.digest && r.inputs_hash).map((r) => Number(r.id)), now);
  return new Map(rows.map((r) => { const saved = new Set(r.article_ids ?? []); const current = r.current && saved.size > 0 && !!r.inputs_hash && digestInputsHash(reports.filter((p) => Number(p.story_id) === Number(r.id) && saved.has(p.id))) === r.inputs_hash; return [Number(r.id), { digest: current ? r.digest : null, digestUpdatedAt: current ? r.digest_updated_at : null, summary: r.summary, latest: r.latest_id ? { id: r.latest_id, title: r.latest_title, at: r.latest_at } : null, }]; }));
}
// AI生成
// The saved digest's evidence and fingerprint, shared by its writer and every public reader.
export interface DigestReport {
  story_id: number;
  id: string;
  title: string;
  summary: string | null;
  source_name: string;
  first_party: boolean;
  at: Date;
  fact_id: number;
  fact_subject: string | null;
  fact_action: string | null;
  fact_object: string | null;
  fact_conditions: string | null;
  evidence: string | null;
  structured_fact: unknown;
}
export function digestFactEvidence(report: Omit<DigestReport, "story_id">) {
  const fact = report.structured_fact && typeof report.structured_fact === "object" ? report.structured_fact as Record<string, unknown> : {};
  const conditions = Array.isArray(fact.conditions) ? fact.conditions.flatMap((condition) => {
    if (!condition || typeof condition !== "object") return [];
    const value = condition as Record<string, unknown>;
    return typeof value.text === "string" && typeof value.quote === "string" ? [{ text: value.text, quote: value.quote }] : [];
  }) : [];
  return { subject: report.fact_subject, action: report.fact_action, object: report.fact_object,
    conditions: report.fact_conditions, evidence: report.evidence, extractedConditions: conditions,
    extractedEvidence: typeof fact.evidence === "string" ? fact.evidence : null };
}
export async function digestReports(db: Db, storyIds: number[], now = new Date()): Promise<DigestReport[]> {
  if (!storyIds.length) return [];
  return db<DigestReport[]>`
    SELECT DISTINCT ON (f.story_id, p.article_id) f.story_id, p.article_id AS id, p.title, p.summary,
      s.name AS source_name, (s.tier = 'T1') AS first_party,
      coalesce(p.published_at, p.discovered_at) AS at, f.id AS fact_id, f.subject AS fact_subject,
      f.action AS fact_action, f.object AS fact_object, f.conditions AS fact_conditions, fa.evidence,
      an.output->'fact' AS structured_fact
    FROM facts f JOIN fact_articles fa ON fa.fact_id = f.id JOIN publications p ON p.article_id = fa.article_id
    JOIN sources s ON s.id = p.source_id LEFT JOIN analyses an ON an.id = p.analysis_id
    WHERE f.story_id = ANY(${storyIds}::bigint[]) AND ${evidenceCondition()} AND ${listedCondition(now)}
    ORDER BY f.story_id, p.article_id, (fa.role = 'primary') DESC, f.id`;
}

export function digestInputsHash(reports: DigestReport[]): string {
  return sha256(stableJson([...reports].sort((a, b) => a.id.localeCompare(b.id)).map((r) => [r.id, r.fact_id, r.title, r.summary ?? "", r.source_name, r.first_party, r.at.toISOString(), digestFactEvidence(r)])));
}
// AI生成
// Duplicate reports of one news fact ("另有 N 家信源报道"). Members must pass the same visibility, pool
// eligibility and parent-page filters as the card they open under.
export interface GroupReportsQuery {
  factPublicId: string;
  channel: ChannelKey;
  category: CategoryKey | readonly CategoryKey[] | null;
  tag: string | null;
}
const MAX_REPORTS = 100;
export async function loadGroupReports(q: GroupReportsQuery, now = new Date()): Promise<GroupReportsResponse | null> {
  const members = await sql<{ id: string; title: string; timeline_at: Date; url: string; source_name: string }[]>`
    SELECT p.article_id AS id, p.title, p.timeline_at, p.url, s.name AS source_name
    FROM facts f JOIN fact_articles fa ON fa.fact_id = f.id JOIN publications p ON p.article_id = fa.article_id
    JOIN sources s ON s.id = p.source_id
    WHERE f.public_id = ${q.factPublicId} AND ${evidenceCondition()} AND ${listedCondition(now)}
      ${channelCondition(q.channel)} ${categoryCondition(q.category)} ${tagCondition(q.tag)}
    ORDER BY p.timeline_at DESC, p.article_id ASC
    LIMIT ${MAX_REPORTS}`;
  if (members.length === 0) return null;
  return { factId: q.factPublicId, reports: members.map((m) => ({ id: m.id, title: m.title, source: { name: publicSourceName(m.source_name) }, timelineAt: m.timeline_at.toISOString(), originalUrl: m.url, })), };
}

// AI生成
// "事件后续" on an article page: the news facts of its event that made 精选, newest first.
const SHOWN = 8;
type Member = RepresentativeIdentity & { fact_id: number; fact_public_id: string; id: string; title: string; source_name: string; body_mode: "full" | "summary"; score: number | null; timeline_at: Date; sort_at: Date; };
export async function loadStoryFollowups(storyPublicId: string, now = new Date()): Promise<StoryFollowupsResponse | null> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(storyPublicId)) return null;
  const members = await sql<Member[]>`
    SELECT p.fact_id, f.public_id AS fact_public_id, p.article_id AS id, p.title, s.name AS source_name,
      p.body_mode, p.score, p.timeline_at, p.sort_at, ${REPRESENTATIVE_COLUMNS}
    FROM stories st JOIN publications p ON p.story_id = st.id JOIN sources s ON s.id = p.source_id JOIN facts f ON f.id = p.fact_id
    WHERE st.public_id = ${storyPublicId} AND st.merged_into IS NULL AND ${selectedCondition(now)} AND ${ownFactEvidenceCondition()}`;
  const byFact = new Map<number, Member[]>();
  for (const m of members) byFact.set(m.fact_id, [...(byFact.get(m.fact_id) ?? []), m]);
  if (byFact.size === 0) return null;
  const facts = [...byFact.values()]
    .map((reports) => ({ factId: reports[0]!.fact_public_id, first: Math.min(...reports.map((r) => r.sort_at.getTime())), representative: pickRepresentative(reports), }))
    .sort((a, b) => b.first - a.first || a.factId.localeCompare(b.factId));
  return { items: facts.slice(0, SHOWN).map(({ factId, representative: r }) => ({ factId, representative: { id: r.id, title: r.title, source: { name: publicSourceName(r.source_name) }, timelineAt: r.timeline_at.toISOString() }, })), more: facts.length > SHOWN, };
}
import { type GroupReportsResponse, type HeatPoint, type HotResponse, type StoryDetail, type StoryFollowupsResponse, type StoryReportView } from "@aihot/contracts/site";
import { SITE } from "@aihot/site";
import { sql, type Db } from "../db.ts";
import { SHARED_ONLY, cachedByKey } from "../lib/cache.ts";
import { proxiedImage, proxiedImageSet } from "../media/imgproxy.ts";
import { heatSeries, type HotRanking } from "../events/hot.ts";
import { REPRESENTATIVE_COLUMNS, compositeCondition, evidenceCondition, itemUrl, listedCondition, ownFactEvidenceCondition, pickRepresentative, publicSourceName, selectedCondition, storyReportCondition, storyUrl, v1StoryApiUrl, v1StoryUrl, type RepresentativeIdentity } from "./scope.ts";
import { RECENT_FOCUS_DAYS, latestHotRanking, recentFocusRows } from "./hot.ts";
import { topicLinks, topicMembership, topicsOfStory } from "./topics.ts";
import { sha256, stableJson } from "../lib/ids.ts";
import { type CategoryKey, type ChannelKey } from "@aihot/contracts/taxonomy";
import { categoryCondition, channelCondition, tagCondition } from "./items.ts";
