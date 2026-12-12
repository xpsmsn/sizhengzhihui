// AI生成
// Image fetch, resize and cache, shared by the signed image proxy and the vision analysis: a (mode, url)
// is fetched once through the egress route and both get the same file.
import path from "node:path";
import sharp from "sharp";
const CACHE_DIR = path.join(config.dataDir, "imgcache");
const ORIGINAL_TTL_MS = 60_000;
const ORIGINAL_MAX_BYTES = 32 * 1024 * 1024;
const ORIGINAL_MAX_ENTRIES = 32;
export const SVG_PASSTHROUGH_MAX_BYTES = 128 * 1024;
const recentOriginals = new Map<string, { value: GuardedResponse; until: number }>();
let originalBytes = 0;
export interface PreparedImage {
  body: Buffer;
  type: string;
  pendingAnimation?: boolean;
}
const inflight = new Map<string, Promise<PreparedImage>>();
const originals = new Map<string, Promise<GuardedResponse>>();
const failures = new Map<string, { until: number; error: unknown }>();
function pruneOriginals(now: number): void {
  for (const [url, entry] of recentOriginals) {
    if (entry.until <= now) {
      originalBytes -= entry.value.body.length;
      recentOriginals.delete(url);
    }
  }
}
function rememberOriginal(url: string, value: GuardedResponse): void {
  const now = Date.now();
  pruneOriginals(now);
  if (value.body.length > ORIGINAL_MAX_BYTES) return;
  while (recentOriginals.size >= ORIGINAL_MAX_ENTRIES || originalBytes + value.body.length > ORIGINAL_MAX_BYTES) {
    const first = recentOriginals.keys().next().value!;
    originalBytes -= recentOriginals.get(first)!.value.body.length;
    recentOriginals.delete(first);
  }
  recentOriginals.set(url, { value, until: now + ORIGINAL_TTL_MS });
  originalBytes += value.body.length;
}
function original(url: string): Promise<GuardedResponse> {
  pruneOriginals(Date.now());
  const recent = recentOriginals.get(url);
  if (recent) {
    recentOriginals.delete(url);
    recentOriginals.set(url, recent);
    return Promise.resolve(recent.value);
  }
  const failed = failures.get(url);
  if (failed && failed.until > Date.now()) return Promise.reject(failed.error);
  failures.delete(url);
  let job = originals.get(url);
  if (!job) {
    job = fetchOriginal(url).then((res) => {
      rememberOriginal(url, res);
      return res;
    }).catch((error: unknown) => {
      if (error instanceof ImageBudgetExceeded) throw error;
      failures.set(url, { until: Date.now() + 60_000, error });
      if (failures.size > 512) failures.delete(failures.keys().next().value!);
      throw error;
    }).finally(() => originals.delete(url));
    originals.set(url, job);
  }
  return job;
}
async function fetchOriginal(url: string): Promise<GuardedResponse> {
  const allowed = upstreamAllowed();
  if (!allowed.ok) throw new ImageBudgetExceeded(allowed.reason);
  const res = await guardedFetch(url, { timeoutMs: 20_000, maxBytes: 15 * 1024 * 1024, headers: { accept: "image/avif,image/webp,image/*,*/*;q=0.8" }, });
  recordUpstream(res.body.length);
  if (res.status !== 200) throw new Error(`upstream ${res.status}`);
  return res;
}
export function decodeIco(buf: Buffer): Buffer | { raw: Buffer; width: number; height: number } | null {
  if (buf.length < 6 || buf.readUInt16LE(0) !== 0 || buf.readUInt16LE(2) !== 1) return null;
  const entries = Array.from({ length: buf.readUInt16LE(4) }, (_, i) => 6 + i * 16)
    .filter((at) => at + 16 <= buf.length)
    .map((at) => ({ size: buf[at] || 256, bytes: buf.readUInt32LE(at + 8), offset: buf.readUInt32LE(at + 12) }))
    .filter((e) => e.offset + e.bytes <= buf.length)
    .sort((a, b) => b.size - a.size);
  for (const e of entries) {
    const data = buf.subarray(e.offset, e.offset + e.bytes);
    if (data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return Buffer.from(data);
    if (data.length < 40) continue;
    const width = data.readInt32LE(4);
    const height = Math.abs(data.readInt32LE(8)) / 2;
    const bits = data.readUInt16LE(14);
    if ((bits !== 32 && bits !== 24) || width <= 0 || height <= 0) continue;
    const stride = Math.ceil((width * bits) / 32) * 4;
    const pixels = data.subarray(data.readUInt32LE(0));
    if (pixels.length < stride * height) continue;
    const raw = Buffer.alloc(width * height * 4);
    for (let y = 0; y < height; y++) {
      const row = pixels.subarray((height - 1 - y) * stride);
      for (let x = 0; x < width; x++) {
        const p = x * (bits / 8);
        const o = (y * width + x) * 4;
        raw[o] = row[p + 2]!;
        raw[o + 1] = row[p + 1]!;
        raw[o + 2] = row[p]!;
        raw[o + 3] = bits === 32 ? row[p + 3]! : 255;
      }
    }
    return { raw, width, height };
  }
  return null;
}
export class ImageBudgetExceeded extends Error {}
export function produceImage(url: string, mode: string): Promise<PreparedImage> {
  const key = `${mode}|${url}`;
  let job = inflight.get(key);
  if (!job) {
    job = produce(url, mode).finally(() => inflight.delete(key));
    inflight.set(key, job);
  }
  return job;
}
function cacheFile(url: string, mode: string): string {
  const key = createHash("sha256").update(`${mode}|${url}`).digest("hex");
  return path.join(CACHE_DIR, key.slice(0, 2), key);
}
async function saveImage(file: string, image: { body: Buffer; type: string }): Promise<void> {
  const tmp = `${file}.${randomUUID()}.tmp`;
  await writeFile(tmp, image.body);
  await writeFile(`${tmp}.type`, image.type);
  await rename(tmp, file);
  await rename(`${tmp}.type`, `${file}.type`);
}
async function cachedImage(file: string, body: Buffer, type: string, mode: string): Promise<PreparedImage> {
  const webp = body.toString("ascii", 0, 4) === "RIFF" && body.toString("ascii", 8, 12) === "WEBP";
  if (webp) type = "image/webp";
  else if (type === "image/webp") type = (await sharp(body, { animated: true, limitInputPixels: false }).metadata()).mediaType ?? type;
  if (type === "image/svg+xml" && body.length > SVG_PASSTHROUGH_MAX_BYTES) {
    if (await readFile(`${file}.prepared`).then(() => true, () => false)) return { body, type };
    const image = await resizeImage(body, type, mode);
    if (image.type === "image/svg+xml") await writeFile(`${file}.prepared`, "original");
    else await saveImage(file, image);
    return image;
  }
  if (type !== "image/gif") return { body, type };
  const prepared = await readFile(`${file}.prepared`).then(() => true, () => false);
  if (prepared) return { body, type };
  const meta = await sharp(body, { animated: true, limitInputPixels: false }).metadata();
  const pixels = (meta.width ?? 0) * (meta.pageHeight ?? 0) * (meta.pages ?? 1);
  return { body, type, ...(pixels > 0 && pixels <= ANIMATION_MAX_PIXELS ? { pendingAnimation: true } : {}) };
}
async function produce(url: string, mode: string): Promise<PreparedImage> {
  const file = cacheFile(url, mode);
  try {
    const [body, meta] = await Promise.all([readFile(file), readFile(`${file}.type`, "utf8")]);
    return cachedImage(file, body, meta, mode);
  } catch {
  }
  const res = await original(url);
  const image = await resizeImage(res.body, res.headers.get("content-type") ?? "", mode);
  await mkdir(path.dirname(file), { recursive: true });
  await saveImage(file, image);
  if (image.type === "image/svg+xml" && image.body.length > SVG_PASSTHROUGH_MAX_BYTES) await writeFile(`${file}.prepared`, "original");
  return cachedImage(file, image.body, image.type, mode);
}
const ANIMATION_MAX_PIXELS = 200_000_000;
export async function convertAnimated(url: string, mode: string): Promise<number> {
  const file = cacheFile(url, mode);
  const [body, type] = await Promise.all([readFile(file).catch(() => null), readFile(`${file}.type`, "utf8").catch(() => null)]);
  if (!body || type !== "image/gif") return 0;
  if (await readFile(`${file}.prepared`).then(() => true, () => false)) return 0;
  const meta = await sharp(body, { animated: true, limitInputPixels: false }).metadata();
  const frames = meta.pages ?? 1;
  if (!meta.width || !meta.pageHeight || meta.width * meta.pageHeight * frames > ANIMATION_MAX_PIXELS) return 0;
  const width = IMAGE_WIDTHS[mode as keyof typeof IMAGE_WIDTHS] ?? 1600;
  const webp = await sharp(body, { animated: true, limitInputPixels: ANIMATION_MAX_PIXELS })
    .resize({ width, withoutEnlargement: true })
    .webp({ quality: 80, effort: 4, loop: meta.loop ?? 0, ...(meta.delay ? { delay: meta.delay } : {}) })
    .toBuffer().catch(() => null);
  if (!webp || webp.length > body.length * 0.85) {
    await writeFile(`${file}.prepared`, "original");
    return 0;
  }
  await saveImage(file, { body: webp, type: "image/webp" });
  return body.length - webp.length;
}
export function resizeImage(body: Buffer, upstreamType: string, mode: string): Promise<{ body: Buffer; type: string }> {
  return encodeImage(body, upstreamType, mode, true);
}
export function rasterImage(body: Buffer, upstreamType: string, mode: string): Promise<{ body: Buffer; type: string }> {
  return encodeImage(body, upstreamType, mode, false);
}
async function encodeImage(body: Buffer, upstreamType: string, mode: string, vectors: boolean): Promise<{ body: Buffer; type: string }> {
  const ico = decodeIco(body);
  const suppliedType = upstreamType.split(";")[0]!.trim().toLowerCase();
  const binary = suppliedType === "application/octet-stream" || suppliedType === "binary/octet-stream" || suppliedType === "";
  if (!suppliedType.startsWith("image/") && !ico && !binary) throw new Error("upstream is not an image");
  let type = ico ? "image/png" : suppliedType;
  if (/icon$/.test(type) && !ico) throw new Error("unreadable icon");
  const avatar = mode === "avatar" || mode.startsWith("avatar-");
  const width = IMAGE_WIDTHS[mode as keyof typeof IMAGE_WIDTHS] ?? 1600;
  const raw = ico && !Buffer.isBuffer(ico) ? { raw: { width: ico.width, height: ico.height, channels: 4 as const } } : {};
  const input = ico && !Buffer.isBuffer(ico) ? ico.raw : ico ?? body;
  const meta = await sharp(input, { ...raw, failOn: "none" }).metadata();
  if (binary && !ico) {
    if (!meta.mediaType?.startsWith("image/")) throw new Error("upstream is not an image");
    type = meta.mediaType;
  }
  if ((meta.pages ?? 1) > 1 || type === "image/gif") return { body, type };
  if (vectors && type === "image/svg+xml" && !avatar && (body.length <= SVG_PASSTHROUGH_MAX_BYTES || (meta.width !== undefined && meta.width < width))) return { body, type };
  const density = type === "image/svg+xml" && meta.width ? Math.max(72, Math.min(300, Math.ceil(width / meta.width * 72))) : 72;
  let image = sharp(input, { ...raw, failOn: "none", density }).rotate();
  image = avatar ? image.resize(width, width, { fit: "cover" }) : image.resize({ width, withoutEnlargement: true });
  if (ico || type === "image/png" || type === "image/svg+xml") {
    const webp = await image.webp({ quality: 88, alphaQuality: 100, smartSubsample: true, effort: 4 }).toBuffer();
    if (vectors && type === "image/svg+xml" && !avatar && webp.length >= brotliCompressSync(body, {
      params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 5 },
    }).length) return { body, type };
    return { body: webp, type: "image/webp" };
  }
  if (type === "image/webp") return { body: await image.webp({ quality: 82 }).toBuffer(), type };
  return { body: await image.jpeg({ quality: 82, mozjpeg: true }).toBuffer(), type: "image/jpeg" };
}
// AI生成
// The upstream budget of image fetches. The image proxy is the one path where the origin fetches
// third-party bytes on a reader's behalf (vision analysis shares it), so a site may cap them per minute
// and per Beijing day (site.ts DEPLOYMENT.imageUpstreamBudget; IMGPROXY_UPSTREAM_MB_PER_MINUTE and
// IMGPROXY_UPSTREAM_GB_PER_DAY win). Past it, uncached images get 503 until the window resets (cached ones
// are still served); a spent day goes into the alerts' digest.
function budget(env: string | undefined, site: number | undefined, unit: number): number {
  const value = env ?? site;
  return value === undefined ? Infinity : Number(value) * unit;
}
const MINUTE_BUDGET = budget(process.env.IMGPROXY_UPSTREAM_MB_PER_MINUTE, DEPLOYMENT.imageUpstreamBudget?.mbPerMinute, 1e6);
const DAY_BUDGET = budget(process.env.IMGPROXY_UPSTREAM_GB_PER_DAY, DEPLOYMENT.imageUpstreamBudget?.gbPerDay, 1e9);
let minute = { at: 0, bytes: 0 };
let day = { key: "", bytes: 0 };
let tripped: string | null = null;
export function upstreamAllowed(now = Date.now()): { ok: true } | { ok: false; reason: string } {
  const m = Math.floor(now / 60_000);
  if (minute.at !== m) minute = { at: m, bytes: 0 };
  const d = beijingDate(now);
  if (day.key !== d) day = { key: d, bytes: 0 };
  if (minute.bytes >= MINUTE_BUDGET) return trip("minute", now);
  if (day.bytes >= DAY_BUDGET) return trip("day", now);
  tripped = null;
  return { ok: true };
}
function trip(window: "minute" | "day", now: number): { ok: false; reason: string } {
  const reason = window === "minute" ? `图片代理上游流量超过每分钟 ${MINUTE_BUDGET / 1e6} MB` : `图片代理上游流量超过当日 ${DAY_BUDGET / 1e9} GB`;
  if (tripped !== window) {
    tripped = window;
    void sql`INSERT INTO settings (key, value, updated_by) VALUES ('egress.imgproxy', ${sql.json({ window, reason, at: new Date(now).toISOString(), dayBytes: day.bytes })}, 'api')
             ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`.catch(() => {});
  }
  return { ok: false, reason };
}
export function recordUpstream(bytes: number, now = Date.now()): void {
  upstreamAllowed(now);
  minute.bytes += bytes;
  day.bytes += bytes;
}
export async function upstreamFindings(now = Date.now()): Promise<Finding[]> {
  const [img] = await sql<{ value: { window: string; reason: string }; updated_at: Date }[]>`SELECT value, updated_at FROM settings WHERE key = 'egress.imgproxy'`;
  if (!img || img.value.window !== "day" || now - img.updated_at.getTime() >= 86400_000) return [];
  return [{ key: "egress.imgproxy", level: "later", title: "图片代理今天的流量额度用完了，未缓存的图片到零点前显示不出来", detail: String(img.value.reason) }];
}
// AI生成
// Images of a newly selected item, prepared as it is selected: every rendition its card and its
// page ask the image proxy for is fetched and resized once (a first reader otherwise waits seconds
// for the source site), animations are re-encoded, and the share image is rendered before the
// content push makes chat apps fetch it.
export function proxiedRenditions(answers: unknown[]): Array<{ url: string; mode: string }> {
  const text = JSON.stringify(answers).replaceAll("&amp;", "&").replaceAll("\\u0026", "&");
  const seen = new Map<string, { url: string; mode: string }>();
  for (const m of text.matchAll(/\/api\/img-proxy\?u=([^&"\s\\]+)&mode=([a-z0-9-]+)/g)) {
    const url = decodeURIComponent(m[1]!);
    seen.set(`${m[2]}|${url}`, { url, mode: m[2]! });
  }
  return [...seen.values()];
}
export async function prepareArticleMedia(articleId: string): Promise<{ renditions: number; failed: number; animatedSaved: number }> {
  const { loadItemDetail } = await import("../publication/detail.ts");
  const [zh, original] = await Promise.all([loadItemDetail(articleId), loadItemDetail(articleId, "original")]);
  if (zh.kind !== "found" || original.kind !== "found") return { renditions: 0, failed: 0, animatedSaved: 0 };
  let failed = 0;
  let animatedSaved = 0;
  const renditions = proxiedRenditions([toFeedItemSummary(zh.row), zh.item, original.item]);
  for (const { url, mode } of renditions) {
    try {
      const image = await produceImage(url, mode);
      if (image.type === "image/gif") animatedSaved += await convertAnimated(url, mode);
    } catch {
      failed += 1;
    }
  }
  return { renditions: renditions.length, failed, animatedSaved };
}
export async function warmShareImage(articleId: string): Promise<boolean> {
  try {
    const card = await loadItemOgCard(articleId);
    if (!card) return false;
    await renderOg(card);
    return true;
  } catch (error) {
    console.warn(JSON.stringify({ level: "warn", msg: "share image preparation failed", articleId, err: logError(error) }));
    return false;
  }
}
// AI生成
// Fixed renditions use the existing signed mode parameter. Responsive candidates reuse the same
// mode as previews and full-size viewers, so identical pixels have one browser/CDN address.
export const IMAGE_WIDTHS = {
  avatar: 96, card: 336, thumb: 720, full: 1600, og: 1200,
  "avatar-48": 48, "avatar-96": 96,
  "image-336": 336, "image-720": 720, "image-1200": 1200, "image-1600": 1600,
} as const;
export type ProxyMode = keyof typeof IMAGE_WIDTHS;
export type ResponsiveImageKind = "avatar" | "card" | "body" | "hero";
export const RESPONSIVE_MODES = {
  avatar: ["avatar-48", "avatar"],
  card: ["card", "thumb"],
  body: ["thumb", "image-1200", "full"],
  hero: ["thumb", "image-1200", "full"],
} as const satisfies Record<ResponsiveImageKind, readonly ProxyMode[]>;
import { createHash, randomUUID } from "node:crypto";
import { brotliCompressSync, constants as zlibConstants } from "node:zlib";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { config } from "../config.ts";
import { guardedFetch, type GuardedResponse } from "../lib/http-fetch.ts";
import { beijingDate } from "@aihot/contracts/time";
import { DEPLOYMENT } from "@aihot/site";
import { sql } from "../db.ts";
import type { Finding } from "../notify/feishu.ts";
import { toFeedItemSummary } from "../publication/items.ts";
import { loadItemOgCard } from "../publication/feeds.ts";
import { renderOg } from "./og.ts";
import { logError } from "../lib/log-error.ts";
