// AI生成
// The single entrance for new material from every channel (collectors, external reports, imports).
// It owns identity, revisions and the timeline rule, so no entrance can bypass them.
export interface MediaItem {
  kind: "image" | "video";
  url: string;
  width?: number | null;
  height?: number | null;
  alt?: string | null;
  poster?: string | null;
}
export interface XPostData {
  tweetId: string;
  authorName: string;
  handle: string;
  avatarUrl?: string | null;
  text: string;
  quoted?: { authorName: string; handle: string; text: string; url: string; media?: MediaItem[] } | null;
  media?: MediaItem[];
  lang?: string | null;
  replyTo?: string | null;
}
export interface MaterialInput {
  sourceId: string;
  url: string;
  title: string;
  identityKey?: string;
  author?: string | null;
  language?: string | null;
  publishedAt?: Date | null;
  publicationTime?: string | null;
  sourceUpdatedAt?: Date | null;
  excerpt?: string | null;
  bodyHtml?: string | null;
  bodyText?: string | null;
  bodyStatus?: "pending" | "ok" | "unconfirmed" | "none";
  media?: MediaItem[];
  xPost?: XPostData | null;
  raw?: unknown;
  via: "fetch" | "ingest" | "import" | (string & {});
  discoveredAt?: Date;
  backfill?: string | null;
  id?: string;
}
export interface MaterialResult {
  articleId: string;
  created: boolean;
  revised: boolean;
  backfill: boolean;
  processingNeeded?: boolean;
}
export const STALE_ON_DISCOVERY_MS = 48 * 3600 * 1000;
export const FUTURE_TOLERANCE_MS = 3600 * 1000;
export interface TimelineDecision {
  publishedAt: Date | null;
  timelineAt: Date;
  backfill: boolean;
  backfillReason: string | null;
}
export function decideTimeline(claimed: Date | null | undefined, discoveredAt: Date, explicitBackfill?: string | null): TimelineDecision {
  let publishedAt: Date | null = claimed && Number.isFinite(claimed.getTime()) ? claimed : null;
  if (publishedAt && publishedAt.getTime() > discoveredAt.getTime() + FUTURE_TOLERANCE_MS) publishedAt = null;
  let backfillReason: string | null = null;
  if (explicitBackfill) backfillReason = explicitBackfill;
  else if (!publishedAt) backfillReason = "unknown-publication-time";
  else if (publishedAt && discoveredAt.getTime() - publishedAt.getTime() > STALE_ON_DISCOVERY_MS) backfillReason = "stale-on-discovery";
  const backfill = backfillReason !== null;
  const timelineAt = publishedAt ?? discoveredAt;
  return { publishedAt, timelineAt, backfill, backfillReason };
}
export async function fillPublicationTime(db: Db, articleId: string, claimed: Date | null | undefined, publicationTime?: string | null): Promise<TimelineDecision | null> {
  if (!claimed || !Number.isFinite(claimed.getTime())) return null;
  const [a] = await db<{ published_at: Date | null; discovered_at: Date; backfill_reason: string | null }[]>`
    SELECT published_at, discovered_at, backfill_reason FROM articles WHERE id = ${articleId}`;
  if (!a || a.published_at) return null;
  const explicit = a.backfill_reason === "unknown-publication-time" ? null : a.backfill_reason;
  const next = decideTimeline(claimed, a.discovered_at, explicit);
  if (!next.publishedAt) return null;
  await db`UPDATE articles SET published_at = ${next.publishedAt}, published_at_claim = ${claimed},
    publication_time = ${publicationTime ?? claimed.toISOString()},
    timeline_at = ${next.timelineAt}, backfill = ${next.backfill}, backfill_reason = ${next.backfillReason} WHERE id = ${articleId}`;
  return next;
}
export function isHistorical(a: { backfill: boolean; published_at: Date | null; discovered_at: Date }): boolean {
  return a.backfill && (!a.published_at || a.discovered_at.getTime() - a.published_at.getTime() > STALE_ON_DISCOVERY_MS);
}
export function contentHash(c: { title: string; bodyText?: string | null; excerpt?: string | null }): string {
  return sha256([collapseWhitespace(c.title), collapseWhitespace(c.bodyText ?? ""), collapseWhitespace(c.excerpt ?? "")].join("\u0001"));
}
const LOST = "\uFFFD";
function sameBarringLoss(a: string | null | undefined, b: string | null | undefined): boolean {
  const chars = (s: string | null | undefined) => Array.from(collapseWhitespace(s ?? "").replace(/\uFFFD+/g, LOST));
  const x = chars(a);
  const y = chars(b);
  return x.length === y.length && x.every((c, i) => c === y[i] || c === LOST || y[i] === LOST);
}
const maskTrailingCounts = (s: string | null | undefined) => s?.replace(/(?:\s*\p{L}+[:：]\s*\d[\d,]*){2,}\s*$/u, (run) => run.replace(/\d[\d,]*/g, "#"));
export function identityKeyFor(m: MaterialInput): string {
  if (m.identityKey) return m.identityKey;
  if (m.xPost?.tweetId) return `x:${m.xPost.tweetId}`;
  const fromUrl = identityKeyForUrl(m.url);
  if (fromUrl) return fromUrl;
  return `src:${m.sourceId}:${sha256(m.url + "\u0001" + m.title).slice(0, 32)}`;
}
export async function upsertMaterial(m: MaterialInput, db: Db = sql): Promise<MaterialResult> {
  const run = (tx: Db) => upsertIn(tx, m);
  return "begin" in db ? (db as typeof sql).begin(run) : run(db);
}
async function lockMaterial(db: Db, identityKey: string) {
  const [existing] = await db<{ id: string; source_id: string; revision: number; content_hash: string | null; backfill: boolean; published_at: Date | null; publication_time: string | null; title: string; body_text: string | null; excerpt: string | null; participation_mode: string }[]>`
    SELECT a.id, a.source_id, a.revision, a.content_hash, a.backfill, a.published_at, a.publication_time, a.title, a.body_text, a.excerpt, s.participation_mode
    FROM articles a JOIN sources s ON s.id = a.source_id WHERE a.identity_key = ${identityKey} FOR UPDATE OF a`;
  return existing;
}
async function upsertIn(db: Db, m: MaterialInput): Promise<MaterialResult> {
  m = { ...m,
    publishedAt: m.publishedAt && Number.isFinite(m.publishedAt.getTime()) ? m.publishedAt : null,
    sourceUpdatedAt: m.sourceUpdatedAt && Number.isFinite(m.sourceUpdatedAt.getTime()) ? m.sourceUpdatedAt : null,
  };
  const identityKey = identityKeyFor(m);
  const discoveredAt = m.discoveredAt ?? new Date();
  const title = collapseWhitespace(m.title).slice(0, 1000) || m.url;
  const t = decideTimeline(m.publishedAt, discoveredAt, m.backfill);
  let existing = await lockMaterial(db, identityKey);
  if (!existing) {
    const newId = m.id ?? newArticleId();
    const hash = contentHash({ title, bodyText: m.bodyText, excerpt: m.excerpt });
    const [inserted] = await db<{ id: string }[]>`
      INSERT INTO articles (id, source_id, identity_key, url, title, author, language, published_at, published_at_claim,
        publication_time, discovered_at, source_updated_at, timeline_at, backfill, backfill_reason, revision, content_hash, excerpt,
        body_text, body_html, body_status, media, x_post, raw)
      VALUES (${newId}, ${m.sourceId}, ${identityKey}, ${m.url}, ${title}, ${m.author ?? null}, ${m.language ?? null},
        ${t.publishedAt}, ${m.publishedAt ?? null}, ${m.publicationTime ?? null}, ${discoveredAt}, ${m.sourceUpdatedAt ?? null}, ${t.timelineAt},
        ${t.backfill}, ${t.backfillReason}, 1, ${hash}, ${m.excerpt ?? null}, ${m.bodyText ?? null}, ${m.bodyHtml ?? null},
        ${m.bodyStatus ?? (m.bodyText ? "ok" : "pending")}, ${db.json((m.media ?? []) as never)},
        ${m.xPost ? db.json(m.xPost as never) : null}, ${m.raw === undefined ? null : db.json(m.raw as never)})
      ON CONFLICT (identity_key) DO NOTHING RETURNING id`;
    if (inserted) {
      await db`INSERT INTO article_revisions (article_id, revision, content_hash, title, body_text)
               VALUES (${newId}, 1, ${hash}, ${title}, ${m.bodyText ?? null})`;
      await db`INSERT INTO article_discoveries (article_id, source_id, via, discovered_at)
               VALUES (${newId}, ${m.sourceId}, ${m.via}, ${discoveredAt}) ON CONFLICT DO NOTHING`;
      await reconcileMaterialSource(db, newId, { sourceId: m.sourceId, author: m.author });
      return { articleId: newId, created: true, revised: false, backfill: t.backfill };
    }
    existing = await lockMaterial(db, identityKey);
  }
  await db`INSERT INTO article_discoveries (article_id, source_id, via, discovered_at)
           VALUES (${existing!.id}, ${m.sourceId}, ${m.via}, ${discoveredAt}) ON CONFLICT DO NOTHING`;
  const unchanged: MaterialResult = { articleId: existing!.id, created: false, revised: false, backfill: existing!.backfill };
  if (await reconcileMaterialSource(db, existing!.id, { sourceId: m.sourceId, author: m.author })) {
    if (existing!.participation_mode !== "editorial") {
      const [pending] = await db`SELECT 1 FROM articles a JOIN sources s ON s.id = a.source_id
        WHERE a.id = ${existing!.id} AND s.participation_mode = 'editorial'
          AND NOT EXISTS (SELECT 1 FROM analyses an WHERE an.article_id = a.id AND an.input_revision = a.revision AND an.relevance IS NOT NULL)`;
      if (pending) unchanged.processingNeeded = true;
    }
    return unchanged;
  }
  if (existing!.source_id !== m.sourceId) {
    return unchanged;
  }
  if (m.publicationTime && m.publishedAt && existing!.published_at?.getTime() === m.publishedAt.getTime()
      && (existing!.publication_time === null || existing!.publication_time.length === 10 && m.publicationTime.length > 10)) {
    await db`UPDATE articles SET publication_time = ${m.publicationTime} WHERE id = ${existing!.id}`;
    existing!.publication_time = m.publicationTime;
  }
  const time = existing!.published_at ? null : await fillPublicationTime(db, existing!.id, m.publishedAt, m.publicationTime);
  const bodyText = m.bodyText ?? existing!.body_text;
  const excerpt = m.excerpt ?? existing!.excerpt;
  const next = contentHash({ title, bodyText, excerpt });
  if (!time && existing!.content_hash === next) return unchanged;
  if (!time && existing!.content_hash === null) {
    await db`UPDATE articles SET content_hash = ${next}, excerpt = coalesce(excerpt, ${m.excerpt ?? null}) WHERE id = ${existing!.id}`;
    await db`INSERT INTO article_revisions (article_id, revision, content_hash, title, body_text)
             VALUES (${existing!.id}, ${existing!.revision}, ${next}, ${title}, ${bodyText}) ON CONFLICT DO NOTHING`;
    return unchanged;
  }
  const [seen] = await db`SELECT 1 FROM article_revisions WHERE article_id = ${existing!.id} AND content_hash = ${next} LIMIT 1`;
  if (!time && seen) return unchanged;
  if (!time && sameBarringLoss(existing!.title, title) && sameBarringLoss(existing!.body_text, bodyText)
    && (sameBarringLoss(existing!.excerpt, excerpt) || sameBarringLoss(maskTrailingCounts(existing!.excerpt), maskTrailingCounts(excerpt)))) return unchanged;
  const media = m.media ? sql.json(m.media as never) : null;
  await reviseMaterial(db, existing!.id, {
    set: sql`title = ${title}, author = coalesce(${m.author ?? null}, author), language = coalesce(${m.language ?? null}, language),
      source_updated_at = ${m.sourceUpdatedAt ?? null}, excerpt = coalesce(${m.excerpt ?? null}, excerpt),
      body_text = coalesce(${m.bodyText ?? null}, body_text), body_html = coalesce(${m.bodyHtml ?? null}, body_html),
      body_status = CASE WHEN ${m.bodyText ?? null}::text IS NULL THEN body_status ELSE ${m.bodyStatus ?? "ok"} END,
      media = CASE WHEN ${media}::jsonb IS NULL THEN media ELSE ${media}::jsonb END,
      x_post = coalesce(${m.xPost ? sql.json(m.xPost as never) : null}, x_post)`,
    hash: next, title, bodyText,
  });
  return { articleId: existing!.id, created: false, revised: true, backfill: time?.backfill ?? existing!.backfill };
}
export async function reviseMaterial(db: Db, articleId: string, revision: { set: ReturnType<typeof sql>; hash: string; title: string; bodyText: string | null }): Promise<void> {
  // 正文每变一次就重算指纹：跨源同文合并、近期关注去重都读这三列，
  // 若只在一次性回填脚本里算过，之后入库的文章永远没有指纹，去重等于没开。
  const fp = computeFingerprint({ bodyText: revision.bodyText, title: revision.title });
  const [row] = await db<{ revision: number }[]>`
    UPDATE articles SET ${revision.set}, revision = revision + 1, content_hash = ${revision.hash}, ${groupingReset()},
      body_fingerprint = ${fp.bodyFingerprint}, body_minhash = ${fp.bodyMinhash}::int[], fingerprint_kind = ${fp.fingerprintKind},
      processing_state = 'new', processing_attempts = 0, processing_retry_at = NULL, processing_error = NULL, processing_queued_at = NULL,
      updated_at = now()
    WHERE id = ${articleId}
    RETURNING revision`;
  await db`INSERT INTO article_revisions (article_id, revision, content_hash, title, body_text)
           VALUES (${articleId}, ${row!.revision}, ${revision.hash}, ${revision.title}, ${revision.bodyText})`;
  if ((await db`SELECT 1 FROM publications WHERE article_id = ${articleId}`).length) {
    const published = await publishArticleTx(db as Tx, articleId);
    await emit("articleChanged", { id: articleId, kind: "content", reduced: published?.reduced, reason: "material revision" }, db);
  }
}
// AI生成
// Textless and link-only posts keep their own text and media instead of model-written copy.
export const isEmptyOrLinkOnly = (text: string) => !text.replace(/https?:\/\/\S+/giu, "").trim();
export function originalPostCopy(post: { text?: unknown } | null | undefined, url: string, article?: { text?: string } | null): { title: string; summary: string | null } | null {
  if (!post || article?.text?.trim()) return null;
  const text = String(post.text ?? "");
  if (!isEmptyOrLinkOnly(text)) return null;
  return { title: collapseWhitespace(text) || url, summary: text.trim() ? text : null };
}
import { sql, type Db, type Tx } from "../db.ts";
import { newArticleId, sha256 } from "../lib/ids.ts";
import { identityKeyForUrl } from "../lib/url.ts";
import { collapseWhitespace } from "../lib/text.ts";
import { computeFingerprint } from "../lib/fingerprint.ts";
import { publishArticleTx } from "../publication/publish.ts";
import { groupingReset, reconcileMaterialSource } from "./provenance.ts";
import { emit } from "../modules.ts";
