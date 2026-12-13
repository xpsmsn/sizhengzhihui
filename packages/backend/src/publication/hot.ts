// AI生成
// The latest hot ranking through the public read layer. A stored entry is shown only while its
// representative is still listed evidence of the story (regrouping or a withdrawal can undo it before
// the next ranking); the web shows heat values, machine exits only ranks (stories.ts).
const ranking = cached(queryLatestHotRanking, SHARED_ONLY);
export function latestHotRanking(): Promise<HotRanking | null> {
  return ranking.get();
}
export async function hotSearchLinks() {
  const rows = await recentFocusRows(new Date(), 5);
  return rows.map((r, i) => ({ rank: i + 1, title: r.title, to: r.story_public_id ? `/story/${r.story_public_id}` : `/items/${r.article_id}`, }));
}
async function queryLatestHotRanking(): Promise<HotRanking | null> {
  const row = await storedHotRanking();
  if (!row) return null;
  const now = new Date();
  const entries = row.entries;
  const current = entries.length ? await sql<{ story_id: number; article_id: string; story_title: string; url: string; source_name: string; latest_at: Date }[]>`
    SELECT DISTINCT ON (f.story_id, p.article_id) f.story_id, p.article_id, st.title AS story_title, p.url, s.name AS source_name,
      latest.at AS latest_at
    FROM facts f JOIN stories st ON st.id = f.story_id JOIN fact_articles fa ON fa.fact_id = f.id JOIN publications p ON p.article_id = fa.article_id
    JOIN sources s ON s.id = p.source_id
    JOIN LATERAL (
      SELECT max(coalesce(p.published_at, p.discovered_at)) AS at
      FROM facts f JOIN fact_articles fa ON fa.fact_id = f.id JOIN publications p ON p.article_id = fa.article_id
      WHERE f.story_id = st.id AND ${evidenceCondition()} AND ${listedCondition(now)}
    ) latest ON true
    WHERE f.story_id IN ${sql(entries.map((entry) => entry.storyId))} AND p.article_id IN ${sql(entries.map((entry) => entry.representativeItemId ?? ""))}
      AND ${evidenceCondition()} AND ${listedCondition(now)}
    ORDER BY f.story_id, p.article_id, (fa.role = 'primary') DESC, f.id` : [];
  const valid = new Map(current.map((report) => [`${report.story_id}:${report.article_id}`, report]));
  const visible = entries.flatMap((entry) => { const report = valid.get(`${entry.storyId}:${entry.representativeItemId}`); return report ? [{ ...entry, title: report.story_title, latestAt: report.latest_at.toISOString(), representativeUrl: report.url, representativeSource: report.source_name }] : []; });
  return { ...row, entries: visible };
}
interface Extras {
  faces: Map<string, string | null>;
  texts: Map<number, { summary: string | null; latest: string | null }>;
}
const readExtras = cachedByKey((ranking: HotRanking) => String(ranking.id), queryExtras, { ...SHARED_ONLY, maxKeys: 4 });
async function queryExtras(ranking: HotRanking): Promise<Extras> {
  const ids = ranking.entries.map((e) => e.storyId);
  const [faces, texts] = await Promise.all([
    sql<{ name: string; icon_url: string | null; avatar: string | null }[]>`
      SELECT DISTINCT ON (s.id) s.name, s.icon_url, a.x_post->>'avatarUrl' AS avatar
      FROM story_signals ss JOIN sources s ON s.id = ss.source_id
      LEFT JOIN articles a ON a.id = CASE WHEN s.icon_url IS NULL THEN ss.article_id END AND a.x_post ? 'avatarUrl'
      WHERE ss.story_id = ANY(${ids}::bigint[])
      ORDER BY s.id, (a.id IS NULL), a.discovered_at DESC, a.id DESC`,
    storyTexts(ids),
  ]);
  return { faces: new Map(faces.map((f) => [f.name, f.icon_url ?? f.avatar])), texts: new Map([...texts].map(([id, t]) => [id, { summary: t.digest ?? t.summary, latest: t.latest?.title ?? null }])), };
}
export async function rankingExtras(ranking: HotRanking) {
  const { faces, texts } = await readExtras(ranking);
  return {
    participants: (e: HotEntry): HotParticipant[] => {
      const people = e.participants
        .map((p, i) => ({ p, i, icon: faces.get(p.name) ?? null }))
        .sort((x, y) => Number(y.p.kind === "editorial") - Number(x.p.kind === "editorial") || tierRank(x.p.tier) - tierRank(y.p.tier) || Number(!!y.icon) - Number(!!x.icon) || x.i - y.i);
      const named = new Map<string, (typeof people)[number]>();
      for (const person of people) {
        const name = publicSourceName(person.p.name);
        if (!named.has(name)) named.set(name, person);
      }
      return [...named].map(([name, { p, icon }], i): HotParticipant => {
        const person: HotParticipant = { name, kind: p.kind };
        if (p.kind === "editorial" && i < HOT_FACE_LIMIT) {
          person.iconUrl = proxiedImage(icon, "avatar");
          const srcSet = proxiedImageSet(icon, "avatar");
          if (srcSet) person.iconSrcSet = srcSet;
        }
        return person;
      });
    },
    text: (e: HotEntry) => texts.get(e.storyId) ?? { summary: null, latest: null },
  };
}
export async function loadHotStrip(): Promise<HotStripEntry[] | null> {
  const rows = await recentFocusRows(new Date(), 5);
  if (rows.length < 3) return null;
  return rows.map((r, i) => ({ rank: i + 1, title: r.title, heat: r.score ?? 0, trend: "unknown" as const, storyPublicId: r.story_public_id, itemId: r.story_public_id ? null : r.article_id, participants: [], participantCount: 1, sourceName: publicSourceName(r.source_name), }));
}
// AI生成
// The "近期关注" list: the last 14 days' selected reports, one seat per event.
//
// A report and the other reports of the same event carry the same title, so ranking the reports
// themselves would show the same news twice (the same title from two sources, each with its own
// score). The event's best-scoring report represents it. One event must also stay one seat when
// grouping left a duplicate outside its story: the seats are merged again here by the strongest
// keys they share — the story they belong to or mention (composite roundups only mention), the
// document they name (《…》 file name or 文号), else their fact or the report itself. The home strip
// and the /hot page read this one list, so they never disagree.
//
// Two hazards shape the merge. A seat naming two events — two documents, or a roundup mentioning
// two stories — must join ONE of them and never chain them into one seat, whatever the score order:
// such a seat registers no event key and joins afterwards, alone at most. And no key is ever
// "story:null": a mention without a story is no identity.
export const RECENT_FOCUS_DAYS = 14;
const RECENT_FOCUS_RANK_LIMIT = 100;
const MERGE_FETCH_CAP = 300;
export interface RecentFocusRow {
  article_id: string;
  title: string;
  summary: string | null;
  score: number | null;
  source_name: string;
  url: string;
  timeline_at: Date;
  story_public_id: string | null;
  source_count: number;
  source_names: string[];
  report_count: number;
}
export interface FocusSeat {
  article_id: string;
  title: string;
  summary: string | null;
  score: number | null;
  source_name: string;
  url: string;
  timeline_at: Date;
  story_id: number | null;
  story_public_id: string | null;
  fact_id: number | null;
  mentioned_story_ids: number[];
  source_names: string[];
  report_ids: string[];
  body_fingerprint: string | null;
  body_minhash: number[] | null;
  fingerprint_kind: string | null;
  body_length: number;
}
export async function recentFocusRank(storyPublicId: string, now: Date): Promise<number | null> {
  const rows = await recentFocusRows(now, RECENT_FOCUS_RANK_LIMIT);
  const at = rows.findIndex((r) => r.story_public_id === storyPublicId);
  return at < 0 ? null : at + 1;
}
export async function recentFocusRows(now: Date, limit: number): Promise<RecentFocusRow[]> {
  const since = new Date(now.getTime() - RECENT_FOCUS_DAYS * 86400_000);
  const seats = await sql<FocusSeat[]>`
    WITH one_per_event AS (
      SELECT DISTINCT ON (coalesce(p.story_id::text, p.fact_id::text, p.article_id))
             p.article_id, p.title, p.summary, p.score, p.story_id, p.fact_id, p.url,
             s.name AS source_name, p.timeline_at,
             st.public_id::text AS story_public_id,
             a.body_fingerprint, a.body_minhash, a.fingerprint_kind,
             length(coalesce(a.body_text, '')) AS body_length
      FROM publications p
      JOIN sources s ON s.id = p.source_id
      JOIN articles a ON a.id = p.article_id
      LEFT JOIN stories st ON st.id = p.story_id AND st.merged_into IS NULL
      WHERE ${selectedCondition(now)}
        AND p.timeline_at >= ${since}
      ORDER BY coalesce(p.story_id::text, p.fact_id::text, p.article_id),
               coalesce(p.score, 0) DESC, p.timeline_at DESC, p.article_id
    )
    SELECT o.article_id, o.title, o.summary, o.score, o.source_name, o.url, o.timeline_at,
           o.story_id, o.story_public_id, o.fact_id,
           coalesce(ms.story_ids, ARRAY[]::int[]) AS mentioned_story_ids,
           COALESCE(ss.names, ARRAY[o.source_name]) AS source_names,
           CASE WHEN o.fact_id IS NULL THEN ARRAY[o.article_id]
                ELSE coalesce(ss.report_ids, ARRAY[o.article_id]) END AS report_ids,
           o.body_fingerprint, o.body_minhash, o.fingerprint_kind, o.body_length
    FROM one_per_event o
    LEFT JOIN LATERAL (
      SELECT array_agg(DISTINCT f2.story_id)::int[] AS story_ids
      FROM fact_articles fa2 JOIN facts f2 ON f2.id = fa2.fact_id
      WHERE fa2.article_id = o.article_id AND f2.story_id IS NOT NULL
    ) ms ON true
    LEFT JOIN LATERAL (
      SELECT array_agg(DISTINCT s2.name) AS names, array_agg(DISTINCT p.article_id) AS report_ids
      FROM publications p JOIN sources s2 ON s2.id = p.source_id
      WHERE o.fact_id IS NOT NULL AND p.fact_id = o.fact_id
        AND ${selectedCondition(now)}
    ) ss ON true
    ORDER BY coalesce(o.score, 0) DESC, o.timeline_at DESC, o.article_id
    LIMIT ${MERGE_FETCH_CAP}`;
  return mergeFocusSeats(seats).slice(0, limit);
}
function seatKeys(s: FocusSeat): { own: string[]; links: string[] } {
  const own = [
    ...(s.story_id != null ? [`story:${s.story_id}`] : []),
    ...(s.fact_id != null ? [`fact:${s.fact_id}`] : []),
    `article:${s.article_id}`,
  ];
  const mentions = s.mentioned_story_ids.filter((id): id is number => id != null).map((id) => `story:${id}`);
  const files = documentKeys(s.title).map((k) => `file:${k}`);
  return { own, links: [...new Set([...mentions, ...files])].filter((k) => !own.includes(k)) };
}
/** 正文相似度达到这个值才确定性自动合并；更低的灰色判断留给写路径的模型复核。 */
const AUTO_SIMILARITY = 0.9;
/** 自动合并的正文长度比区间，防止长短文本因套话相同被误并。 */
const AUTO_LENGTH_MIN = 0.8;
const AUTO_LENGTH_MAX = 1.25;
/**
 * 基于正文指纹判断两个席位是否为同一事件的确定性合并：
 * 归一化正文哈希相同（精确同文），或正文 MinHash 高相似且长度接近（近似同文）。
 * 弱证据（无正文）不做近似自动合并，避免标题摘要碰巧相似导致误并。
 */
function fingerprintMatch(a: FocusSeat, b: FocusSeat): boolean {
  if (a.body_fingerprint && a.body_fingerprint === b.body_fingerprint) return true;
  if (!a.body_minhash || !b.body_minhash) return false;
  if (a.fingerprint_kind !== "body" || b.fingerprint_kind !== "body") return false;
  if (!a.body_length || !b.body_length) return false;
  const ratio = Math.min(a.body_length, b.body_length) / Math.max(a.body_length, b.body_length);
  if (ratio < AUTO_LENGTH_MIN || ratio > AUTO_LENGTH_MAX) return false;
  return minhashSimilarity(a.body_minhash, b.body_minhash) >= AUTO_SIMILARITY;
}
/**
 * 同一事件的两种接法：正文几乎相同，或标题在讲同一件事。后者接的是"同一件事、各渠道改写
 * 标题"——正文指纹对改写过的稿子无能为力，席位就会一件事占好几席。标题规则与政策解读的
 * 事件聚合共用一份（industry/merge.ts），两处的口径不会漂移。
 */
function sameEvent(a: FocusSeat, b: FocusSeat): boolean {
  return fingerprintMatch(a, b) || titleSimilar(a.title, b.title) || sameVoice(a.title, b.title);
}
export function mergeFocusSeats(seats: FocusSeat[]): RecentFocusRow[] {
  const ordered = [...seats].sort(
    (a, b) => (b.score ?? 0) - (a.score ?? 0)
      || b.timeline_at.getTime() - a.timeline_at.getTime()
      || a.article_id.localeCompare(b.article_id),
  );
  const groups: FocusSeat[][] = [];
  const groupOfKey = new Map<string, number>();
  for (const seat of ordered) {
    const { own, links } = seatKeys(seat);
    const weak = links.length === 1 ? links : [];
    const lookups = [...own, ...weak];
    const gid = lookups.map((k) => groupOfKey.get(k)).find((v) => v !== undefined);
    const twin = gid ?? groups.findIndex((g) => sameEvent(seat, g[0]!));
    const idx = twin >= 0 ? twin : groups.length;
    if (idx === groups.length) groups.push([]);
    groups[idx]!.push(seat);
    for (const k of [...own, ...weak]) if (!groupOfKey.has(k)) groupOfKey.set(k, idx);
  }
  for (let gi = 0; gi < groups.length; gi++) {
    const members = groups[gi]!;
    if (members.length !== 1) continue;
    const { own, links } = seatKeys(members[0]!);
    if (!links.length || own.some((k) => k.startsWith("story:") || k.startsWith("fact:"))) continue;
    const target = links.map((k) => groupOfKey.get(k)).find((v) => v !== undefined && v !== gi);
    if (target === undefined) continue;
    groups[target]!.push(...members);
    groups[gi] = [];
  }
  const rows = groups.filter((g) => g.length).map((members) => {
    members.sort(
      (a, b) => (b.score ?? 0) - (a.score ?? 0)
        || b.timeline_at.getTime() - a.timeline_at.getTime()
        || a.article_id.localeCompare(b.article_id),
    );
    const rep = members[0]!;
    const sourceNames: string[] = [];
    const reportIds = new Set<string>();
    for (const m of members) {
      const names = m.source_names.length ? m.source_names : [m.source_name];
      for (const name of names) if (!sourceNames.includes(name)) sourceNames.push(name);
      for (const id of m.report_ids) reportIds.add(id);
    }
    return {
      article_id: rep.article_id,
      title: rep.title,
      summary: rep.summary,
      score: rep.score,
      source_name: rep.source_name,
      url: rep.url,
      timeline_at: new Date(Math.max(...members.map((m) => m.timeline_at.getTime()))),
      story_public_id: rep.story_public_id ?? members.find((m) => m.story_public_id)?.story_public_id ?? null,
      source_count: sourceNames.length,
      source_names: sourceNames,
      report_count: reportIds.size,
    } satisfies RecentFocusRow;
  });
  return rows.sort(
    (a, b) => (b.score ?? 0) - (a.score ?? 0)
      || b.timeline_at.getTime() - a.timeline_at.getTime(),
  );
}
import { HOT_FACE_LIMIT, type HotParticipant, type HotStripEntry } from "@aihot/contracts/site";
import { sameVoice, titleSimilar } from "@aihot/industry/merge";
import { sql } from "../db.ts";
import { storedHotRanking, tierRank, type HotEntry, type HotRanking } from "../events/hot.ts";
import { SHARED_ONLY, cached, cachedByKey } from "../lib/cache.ts";
import { proxiedImage, proxiedImageSet } from "../media/imgproxy.ts";
import { evidenceCondition, listedCondition, publicSourceName, selectedCondition } from "./scope.ts";
import { storyTexts } from "./stories.ts";
import { documentKeys } from "../lib/text.ts";
import { minhashSimilarity } from "../lib/fingerprint.ts";
