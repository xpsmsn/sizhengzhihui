// AI生成
// 正文指纹：归一化正文的全文 SHA256（精确同文）与 128 位 MinHash 签名（近似同文）。
// 归一化去掉标点、空白与大小写差异，使跨站转载的同一篇通稿得到相同指纹；
// MinHash 基于 5-gram 估算 Jaccard，抗局部增删和网站模板文字。
import { createHash } from "node:crypto";
import { sha256 } from "./ids.ts";

export const MINHASH_PERMS = 128;
export const SHINGLE_K = 5;
/** 归一化正文达到这个长度才按正文建指纹，否则用标题加摘要并标记为弱证据。 */
export const MIN_BODY_CHARS = 100;

/** 归一化：去掉空白、标点与符号，英文小写，只留汉字、字母与数字。 */
export function normalizeFingerprintText(s: string | null | undefined): string {
  return (s ?? "").replace(/[\s\p{P}\p{S}]/gu, "").toLowerCase();
}

/** 确定性 PRNG，用于生成固定的 MinHash 通用哈希系数（结果可复现）。 */
function mulberry32(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** 128 组 (a, b)：a 取奇数，保证在 mod 2^32 下是可逆的通用哈希。 */
const rng = mulberry32(0x517a6869);
const PARAMS = Array.from({ length: MINHASH_PERMS }, () => ({
  a: (rng() * 0x100000000) | 1,
  b: (rng() * 0x100000000) | 0,
}));

/** FNV-1a 32 位基础哈希。 */
function fnv1a32(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** 文本的 MinHash 签名；文本短于 5-gram 时返回全 0（无证据，不参与相似比较）。 */
export function minhash(text: string): Int32Array {
  const sig = new Int32Array(MINHASH_PERMS);
  if (text.length < SHINGLE_K) return sig;
  const words = new Uint32Array(sig.buffer);
  words.fill(0xffffffff);
  const seen = new Set<string>();
  for (let i = 0; i <= text.length - SHINGLE_K; i++) {
    const shingle = text.slice(i, i + SHINGLE_K);
    if (seen.has(shingle)) continue;
    seen.add(shingle);
    const h0 = fnv1a32(shingle);
    for (let p = 0; p < MINHASH_PERMS; p++) {
      const v = (Math.imul(PARAMS[p]!.a, h0) + PARAMS[p]!.b) >>> 0;
      if (v < words[p]!) words[p] = v;
    }
  }
  return sig;
}

/** 两个 MinHash 签名的相似度估算（命中位置占比，即 Jaccard 的无偏估计）。 */
export function minhashSimilarity(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let shared = 0;
  for (let i = 0; i < MINHASH_PERMS; i++) if (a[i] === b[i]) shared++;
  return shared / MINHASH_PERMS;
}

export interface ArticleFingerprint {
  bodyFingerprint: string;
  bodyMinhash: number[];
  fingerprintKind: "body" | "title-summary";
}

/** 计算一篇文章的指纹；正文不足时退到标题加摘要，标记弱证据。 */
export function computeFingerprint(input: {
  bodyText?: string | null;
  title?: string | null;
  summary?: string | null;
}): ArticleFingerprint {
  const body = normalizeFingerprintText(input.bodyText);
  const kind = body.length >= MIN_BODY_CHARS ? "body" : "title-summary";
  const text = kind === "body"
    ? body
    : normalizeFingerprintText((input.title ?? "") + (input.summary ?? ""));
  return {
    bodyFingerprint: sha256(text),
    bodyMinhash: [...minhash(text)],
    fingerprintKind: kind,
  };
}

/** 归一化正文的全文哈希（单独暴露，便于按精确同文快速归并）。 */
export function fingerprintOfText(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}
