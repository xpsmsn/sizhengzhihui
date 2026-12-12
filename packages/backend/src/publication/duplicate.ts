// AI生成
// 精选入选的确定性重复闸门：发布单篇文章时，用正文指纹识别已入选的同事件报道，
// 把转载并入已有事件的 fact，不另起席位。只做确定性判断，不调用模型；
// 灰色相似度的判断留给写路径的分组模型，这里不做。
import type { Tx } from "../db.ts";
import { minhashSimilarity } from "../lib/fingerprint.ts";

const AUTO_SIMILARITY = 0.9;
const AUTO_LENGTH_MIN = 0.8;
const AUTO_LENGTH_MAX = 1.25;

export interface DuplicateTarget {
  factId: number;
  storyId: number | null;
}
interface CandidateRow {
  article_id: string;
  fact_id: number;
  story_id: number | null;
  body_fingerprint: string | null;
  body_minhash: number[] | null;
  fingerprint_kind: string | null;
  body_length: number;
}
export interface DuplicateFingerprint {
  articleId: string;
  bodyFingerprint: string | null;
  bodyMinhash: number[] | null;
  fingerprintKind: string | null;
  bodyLength: number;
}
/**
 * 查找当前文章应并入的已入选事件：精确同文（归一化正文哈希相同）直接命中；
 * 近似同文需 MinHash 高相似、正文长度接近且双方都是正文证据。
 */
export async function findDuplicateFact(
  tx: Tx,
  current: DuplicateFingerprint,
): Promise<DuplicateTarget | null> {
  const candidates = await tx<CandidateRow[]>`
    SELECT p.article_id, p.fact_id, p.story_id,
           a.body_fingerprint, a.body_minhash, a.fingerprint_kind,
           length(coalesce(a.body_text, '')) AS body_length
    FROM publications p JOIN articles a ON a.id = p.article_id
    WHERE p.article_id <> ${current.articleId}
      AND p.selected AND p.visibility = 'public'
      AND p.fact_id IS NOT NULL
      AND p.timeline_at >= now() - interval '14 days'
    ORDER BY coalesce(p.score, 0) DESC
    LIMIT 50`;
  for (const c of candidates) {
    if (current.bodyFingerprint && c.body_fingerprint === current.bodyFingerprint) {
      return { factId: c.fact_id, storyId: c.story_id };
    }
    if (!current.bodyMinhash || !c.body_minhash) continue;
    if (current.fingerprintKind !== "body" || c.fingerprint_kind !== "body") continue;
    if (!current.bodyLength || !c.body_length) continue;
    const ratio = Math.min(current.bodyLength, c.body_length) / Math.max(current.bodyLength, c.body_length);
    if (ratio < AUTO_LENGTH_MIN || ratio > AUTO_LENGTH_MAX) continue;
    if (minhashSimilarity(current.bodyMinhash, c.body_minhash) >= AUTO_SIMILARITY) {
      return { factId: c.fact_id, storyId: c.story_id };
    }
  }
  return null;
}
