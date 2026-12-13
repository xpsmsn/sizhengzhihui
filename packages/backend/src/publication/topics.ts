// AI生成
// Topics: stable slugs in three groups (companies, directions, content forms), defined by the industry
// pack (industry/topics.json) and read from there when the process starts. Which reports a topic takes
// is one SQL predicate, `membership`: a direction or a form takes its tags; a company takes the reports
// it is a subject of, but not those that only mention it — among several subject companies, its name must
// appear in the Chinese or the original title. Lists and counts read the selected set one report per
// fact, as v1 and RSS do.
import type { CategoryKey } from "@aihot/contracts/taxonomy";
import type {
  Brand, TopicGroup, TopicGroupKey, TopicLink, TopicPage, TopicSummary, TopicsResponse,
} from "@aihot/contracts/site";
import { readFileSync } from "node:fs";
import path from "node:path";
import { REPO_ROOT } from "../config.ts";
import { FIVE_TOPIC } from "@aihot/industry/five-education";
import { sql } from "../db.ts";
import { ENTITIES } from "../editorial/writing.ts";
import { cached } from "../lib/cache.ts";
import { serverModules } from "../modules.ts";
import { ITEM_COLUMNS, ITEM_FROM, seatHolders, toFeedItemSummary, type ItemRow } from "./items.ts";
import { evidenceCondition, listedCondition, ownFactEvidenceCondition, seatedCondition, selectedCondition, storyReportCondition } from "./scope.ts";
export interface Topic {
  slug: string;
  name: string;
  group: TopicGroupKey;
  definition: string;
  entityId: string | null;
  tags: string[];
  pattern: string | null;
  /** 自定义成员规则：标题正则与排除正则，来自行业配置，不再看标签 */
  regex: string | null;
  ban: string | null;
  /** 单页主题：页内自有分组，不按时间分页，sitemap 也只出主路径 */
  singlePage: boolean;
  aliases: string[];
}
interface TopicFile {
  groups: TopicGroup[];
  topics: Array<{
    slug: string; name: string; group: TopicGroupKey; entityId?: string; aliases?: string[]; tags?: string[]; rules?: string; singlePage?: boolean; definition: string;
  }>;
}
/** 需要按规则而不是按标签归类的主题。规则本身在行业包里，这里只做引用。 */
const TOPIC_RULES: Record<string, { regex: string; ban: string }> = { [FIVE_TOPIC.slug]: FIVE_TOPIC };
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const nameParts = (name: string) => name.split("/").map((s) => s.trim()).filter(Boolean);
function titlePattern(name: string, entityId: string): string {
  const e = ENTITIES[entityId];
  const names = new Set([name, ...nameParts(name), ...(e ? [e.name, ...e.aliases, ...(e.otherNames ?? [])] : [])]);
  return `(?<![A-Za-z])(${[...names].map(escape).join("|")})(?![A-Za-z])`;
}
const file = JSON.parse(readFileSync(path.join(REPO_ROOT, "industry/topics.json"), "utf8")) as TopicFile;
export const TOPIC_GROUPS: TopicGroup[] = file.groups;
export const TOPICS: Topic[] = file.topics.map((t) => {
  const rules = t.rules ? TOPIC_RULES[t.rules] ?? null : null;
  return { slug: t.slug, name: t.name, group: t.group, definition: t.definition, entityId: t.entityId ?? null, tags: t.entityId ? [`entity:${t.entityId}`] : (t.tags ?? []), pattern: t.entityId ? titlePattern(t.name, t.entityId) : null, regex: rules?.regex ?? null, ban: rules?.ban ?? null, singlePage: t.singlePage === true, aliases: t.entityId ? [t.slug, t.name, ...nameParts(t.name), ...(t.aliases ?? [])] : [] };
});
const BY_SLUG = new Map(TOPICS.map((t, position) => [t.slug, { topic: t, position }]));
export function findTopic(slug: string): Topic | null {
  return BY_SLUG.get(slug)?.topic ?? null;
}
const position = (slug: string) => BY_SLUG.get(slug)?.position ?? Number.MAX_SAFE_INTEGER;
export function topicLinks(slugs: string[]): TopicLink[] {
  return slugs.map((s) => findTopic(s)).filter((t): t is Topic => !!t).map((t) => ({ slug: t.slug, name: t.name }));
}
export function topicBrowseLinks() {
  return TOPICS.map(({ slug, name, group }) => ({ slug, name, group }));
}
function topicMatch(tags: ReturnType<typeof sql>, pattern: ReturnType<typeof sql>, regex: ReturnType<typeof sql>, ban: ReturnType<typeof sql>) {
  return sql`((${regex} IS NOT NULL)
      AND (p.title ~* ${regex} OR coalesce(p.original_title, '') ~* ${regex})
      AND (${ban} IS NULL OR (p.title !~* ${ban} AND coalesce(p.original_title, '') !~* ${ban})))
    OR ((${regex} IS NULL) AND p.tags && ${tags} AND (${pattern} IS NULL OR p.title ~* ${pattern} OR coalesce(p.original_title, '') ~* ${pattern}
      OR (SELECT count(*) FROM unnest(p.tags) AS e(tag) WHERE e.tag LIKE 'entity:%') = 1))`;
}
export function topicMembership(topics: Topic[] = TOPICS) {
  const rows = topics.map((t) => ({ slug: t.slug, tags: t.tags, pattern: t.pattern, regex: t.regex, ban: t.ban, position: position(t.slug) }));
  return sql`ARRAY(
    SELECT t.slug FROM jsonb_to_recordset(${sql.json(rows)}::jsonb) AS t(slug text, tags text[], pattern text, regex text, ban text, position int)
    WHERE ${topicMatch(sql`t.tags`, sql`t.pattern`, sql`t.regex`, sql`t.ban`)}
    ORDER BY t.position)`;
}
function inTopic(t: Topic) {
  const pattern: ReturnType<typeof sql> = t.pattern === null ? sql`NULL::text` : sql`${t.pattern}::text`;
  const regex: ReturnType<typeof sql> = t.regex === null ? sql`NULL::text` : sql`${t.regex}::text`;
  const ban: ReturnType<typeof sql> = t.ban === null ? sql`NULL::text` : sql`${t.ban}::text`;
  return topicMatch(sql`${t.tags}::text[]`, pattern, regex, ban);
}
export interface TopicMember {
  id: string;
  at: Date;
  released: Date;
  title: string;
  selected: boolean;
  topics: string[];
  originalTitle: string | null;
  category: CategoryKey | null;
  tags: string[];
  score: number | null;
  publishedAt: Date | null;
  firstParty: boolean;
  factId: number | null;
  factSubject: string | null;
  factAction: string | null;
  factOccurredAt: Date | null;
  factPublishedAt: Date | null;
  scope: string | null;
  story: string | null;
}
interface SeatRow {
  id: string;
  at: Date;
  released: Date;
  title: string;
  selected: boolean;
  original_title: string | null;
  published_at: Date | null;
  fact_published_at: Date | null;
  tags: string[];
  score: number | null;
  first_party: boolean;
  category: CategoryKey | null;
  fact_id: number | null;
  fact_subject: string | null;
  fact_action: string | null;
  fact_occurred_at: Date | null;
  scope: string | null;
  story: string | null;
  topics: string[];
}
interface TopicIndex {
  at: Date;
  bySlug: Map<string, TopicMember[]>;
  modules: Map<string, unknown>;
}
async function readSeats(now: Date, ids?: string[], topics: Topic[] = TOPICS): Promise<TopicMember[]> {
  const rows = await sql<SeatRow[]>`
    WITH seats AS (
      SELECT p.article_id AS id, p.timeline_at AS at, p.visible_after AS released, p.title, p.score, p.selected, (s.tier = 'T1') AS first_party,
        p.category, p.original_title, p.published_at, p.tags, p.fact_id,
        f.subject AS fact_subject, f.action AS fact_action, f.occurred_at AS fact_occurred_at, a.output->>'scope' AS scope,
        st.public_id::text AS story, ${topicMembership(topics)} AS topics
      FROM publications p JOIN sources s ON s.id = p.source_id
      LEFT JOIN facts f ON f.id = p.fact_id
      LEFT JOIN analyses a ON a.id = p.analysis_id
      LEFT JOIN stories st ON st.id = p.story_id AND st.merged_into IS NULL
      WHERE ${listedCondition(now)}
        ${ids ? sql`AND p.article_id = ANY(${[...new Set(ids)]}::text[])` : sql``}
    ), dates AS (
      SELECT p.fact_id, min(coalesce(p.published_at, p.timeline_at)) AS fact_published_at
      FROM publications p WHERE p.fact_id IN (SELECT fact_id FROM seats WHERE fact_id IS NOT NULL)
        AND ${selectedCondition(now)} AND ${ownFactEvidenceCondition()}
      GROUP BY p.fact_id
    )
    SELECT seats.*, dates.fact_published_at FROM seats LEFT JOIN dates ON dates.fact_id = seats.fact_id
    ORDER BY seats.at DESC, seats.id DESC`;
  return rows.map((r) => ({ id: r.id, at: r.at, released: r.released, title: r.title, selected: r.selected, topics: r.topics, score: r.score, firstParty: r.first_party, category: r.category, factId: r.fact_id, story: r.story, originalTitle: r.original_title, publishedAt: r.published_at, factPublishedAt: r.fact_published_at, tags: r.tags, factSubject: r.fact_subject, factAction: r.fact_action, factOccurredAt: r.fact_occurred_at, scope: r.scope, }));
}
async function readIndex(now: Date): Promise<TopicIndex> {
  const members = (await readSeats(now)).filter((seat) => seat.topics.length > 0);
  const bySlug = new Map(TOPICS.map((t) => [t.slug, [] as TopicMember[]]));
  for (const seat of members) for (const slug of seat.topics) bySlug.get(slug)?.push(seat);
  const parts = serverModules().flatMap((m) => (m.topics?.page?.index ? [{ name: m.name, index: m.topics.page.index }] : []));
  return { at: now, bySlug, modules: new Map(await Promise.all(parts.map(async (p) => [p.name, await p.index(members, now)] as const))) };
}
const indexCache = cached(() => readIndex(new Date()), { freshMs: 60_000, maxStaleMs: 60_000 });
const topicIndex = (now?: Date) => (now ? readIndex(now) : indexCache.get());
const DAY = 86400_000;
const RECENT_DAYS = 30;
export const TOPIC_PAGE_SIZE = 20;
const monogram = (t: Topic): Brand => ({ src: null, monogram: t.name.replace(/[^\p{L}\p{N}]/gu, "").slice(0, 1).toUpperCase(), raster: false });
async function companyBrands(): Promise<Map<string, Brand>> {
  const companies = TOPICS.filter((t) => t.group === "company");
  const brands = new Map<string, Brand>(companies.map((t) => [t.slug, monogram(t)]));
  for (const m of serverModules()) {
    if (!m.topics?.marks) continue;
    for (const [slug, mark] of Object.entries(await m.topics.marks())) if (brands.has(slug)) brands.set(slug, mark);
  }
  return brands;
}
const recentCount = (seats: TopicMember[], now: Date) => seats.filter((s) => s.at.getTime() > now.getTime() - RECENT_DAYS * DAY).length;
const isIndexable = (total: number, recent: number) => total >= 50 || (total >= 20 && recent > 0);
const LATEST_CANDIDATES = 3;
async function currentSeats(ids: string[], now: Date, topics: Topic[] = TOPICS): Promise<Map<string, TopicMember>> {
  if (ids.length === 0) return new Map();
  return new Map((await readSeats(now, ids, topics)).map((s) => [s.id, s]));
}
function summarize(t: Topic, seats: TopicMember[], now: Date, brands: Map<string, Brand>, live: Map<string, TopicMember>): TopicSummary {
  const recent = recentCount(seats, now);
  const selectedCount = seats.filter((s) => s.selected).length;
  const latest = seats.slice(0, LATEST_CANDIDATES).map((s) => live.get(s.id)).find((s) => s?.topics.includes(t.slug));
  return { slug: t.slug, name: t.name, group: t.group, definition: t.definition, brand: brands.get(t.slug) ?? null, total: seats.length, selectedCount, recent, indexable: isIndexable(seats.length, recent), latest: latest ? { title: latest.title, at: latest.at.toISOString() } : null, };
}
export async function listTopicSummaries(): Promise<TopicsResponse> {
  const [index, brands] = await Promise.all([topicIndex(), companyBrands()]);
  const live = await currentSeats(TOPICS.flatMap((t) => index.bySlug.get(t.slug)!.slice(0, LATEST_CANDIDATES).map((s) => s.id)), new Date());
  return { groups: TOPIC_GROUPS, topics: TOPICS.map((t) => summarize(t, index.bySlug.get(t.slug)!, index.at, brands, live)) };
}
export interface TopicCount {
  slug: string;
  pages: number;
  indexable: boolean;
  changedAt: Date | null;
}
export async function topicPageCounts(now?: Date): Promise<TopicCount[]> {
  const index = await topicIndex(now);
  return TOPICS.map((t) => { const seats = index.bySlug.get(t.slug)!; const pages = t.singlePage ? 1 : Math.max(1, Math.ceil(seats.length / TOPIC_PAGE_SIZE)); return { slug: t.slug, pages, indexable: isIndexable(seats.length, recentCount(seats, index.at)), changedAt: seats.reduce<Date | null>((m, s) => (!m || s.released > m ? s.released : m), null), }; });
}
export async function loadTopicPage(slug: string, page: number, now?: Date): Promise<TopicPage | null> {
  const topic = findTopic(slug);
  if (!topic || !Number.isInteger(page) || page < 1) return null;
  const index = await topicIndex(now);
  const seats = index.bySlug.get(slug)!;
  const pageCount = Math.max(1, Math.ceil(seats.length / TOPIC_PAGE_SIZE));
  if (page > pageCount) return null;
  const ids = seats.slice((page - 1) * TOPIC_PAGE_SIZE, page * TOPIC_PAGE_SIZE).map((s) => s.id);
  const at = now ?? new Date();
  const recheck = seats.slice(0, LATEST_CANDIDATES).map((s) => s.id);
  const parts = serverModules().flatMap((m) => { const part = m.topics?.page?.read({ topic, page, members: seats, index: index.modules.get(m.name), now: at }); return part ? [{ name: m.name, ...part }] : []; });
  for (const part of parts) recheck.push(...part.recheck);
  const [rows, brands, live] = await Promise.all([
    ids.length
      ? sql<ItemRow[]>`SELECT ${ITEM_COLUMNS} ${ITEM_FROM} WHERE p.article_id = ANY(${ids}::text[]) AND ${listedCondition(at)} AND ${inTopic(topic)}
          ORDER BY p.timeline_at DESC, p.article_id DESC`
      : [],
    companyBrands(),
    currentSeats(recheck, at, [topic]),
  ]);
  const holders = await seatHolders(rows, at);
  const groupName = TOPIC_GROUPS.find((g) => g.key === topic.group)?.name ?? "";
  return {
    topic: { ...summarize(topic, seats, index.at, brands, live), groupName },
    modules: Object.fromEntries(parts.map((part) => [part.name, part.part(live)])),
    items: rows.map((r) => (holders.has(r.id) ? { ...toFeedItemSummary(r), reason: null, sameEvent: holders.get(r.id)! } : toFeedItemSummary(r))),
    page, pageCount, pageSize: TOPIC_PAGE_SIZE,
  };
}
const STORY_TOPICS = 6;
export async function topicsOfStory(storyId: number, now = new Date()): Promise<TopicLink[]> {
  const rows = await sql<{ topics: string[] }[]>`
    SELECT DISTINCT ON (p.article_id) ${topicMembership()} AS topics
    FROM facts f JOIN fact_articles fa ON fa.fact_id = f.id JOIN publications p ON p.article_id = fa.article_id
    JOIN sources s ON s.id = p.source_id
    WHERE f.story_id = ${storyId} AND ${evidenceCondition()} AND ${storyReportCondition(now)}
    ORDER BY p.article_id`;
  const reports = new Map<string, number>();
  for (const r of rows) for (const slug of r.topics) reports.set(slug, (reports.get(slug) ?? 0) + 1);
  const slugs = [...reports].sort(([a, x], [b, y]) => y - x || position(a) - position(b)).map(([slug]) => slug);
  return topicLinks(slugs.slice(0, STORY_TOPICS));
}
