// AI生成
// 1200×630 share images. satori lays out text with Noto Sans SC (assets/og-fonts) and emits glyphs
// as paths, so rasterising with sharp needs no system fonts. Output is cached on disk by content.
import path from "node:path";
import satori from "satori";
import sharp from "sharp";
export const OG_TEMPLATE_VERSION = "og-2026-12-11.1";
const WIDTH = 1200;
const HEIGHT = 630;
const CACHE_DIR = path.join(config.dataDir, "ogcache");
export interface OgCard {
  kicker: string;
  title: string;
  subtitle?: string | null;
  meta?: string | null;
  badge?: { value: string; label: string } | null;
  accent?: "teal" | "hot" | "amber";
}
let fontsPromise: Promise<Array<{ name: string; data: Buffer; weight: 400 | 700; style: "normal" }>> | null = null;
function fonts() {
  fontsPromise ??= Promise.all([
    readFile(path.join(REPO_ROOT, "assets/og-fonts/noto-sans-sc-400.ttf")),
    readFile(path.join(REPO_ROOT, "assets/og-fonts/noto-sans-sc-700.ttf")),
  ]).then(([regular, bold]) => [
    { name: "Noto Sans SC", data: regular, weight: 400, style: "normal" },
    { name: "Noto Sans SC", data: bold, weight: 700, style: "normal" },
  ]);
  return fontsPromise;
}
export type Node = { type: string; props: Record<string, unknown> & { style?: Record<string, unknown>; children?: unknown } };
export const h = (type: string, style: Record<string, unknown>, children?: unknown, extra: Record<string, unknown> = {}): Node => ({ type, props: { style, children, ...extra } });
export const SITE_HOST = new URL(config.siteUrl).host;
function aspect(svg: string): number {
  const box = /<svg[^>]*\sviewBox="([^"]+)"/.exec(svg)?.[1]?.trim().split(/[\s,]+/).map(Number);
  if (box?.length === 4 && box[2]! > 0 && box[3]! > 0) return box[2]! / box[3]!;
  const width = Number.parseFloat(/<svg[^>]*\swidth="([^"]+)"/.exec(svg)?.[1] ?? "");
  const height = Number.parseFloat(/<svg[^>]*\sheight="([^"]+)"/.exec(svg)?.[1] ?? "");
  return width > 0 && height > 0 ? width / height : 1;
}
const wordmarks = new Map<string, Promise<{ src: string; aspect: number } | null>>();
export async function brandMark(file: string, height: number): Promise<Node | null> {
  let mark = wordmarks.get(file);
  if (!mark) {
    mark = readFile(path.join(REPO_ROOT, "site/brand", file), "utf8").then(
      (svg) => ({ src: `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`, aspect: aspect(svg) }),
      () => null,
    );
    wordmarks.set(file, mark);
  }
  const found = await mark;
  return found && h("img", { height }, undefined, { src: found.src, height, width: Math.round(height * found.aspect) });
}
let emblemPromise: Promise<string | null> | null = null;
export async function emblem(size: number): Promise<Node | null> {
  emblemPromise ??= readFile(path.join(REPO_ROOT, "site/brand/icon.png")).then(
    (png) => `data:image/png;base64,${png.toString("base64")}`,
    () => null,
  );
  const src = await emblemPromise;
  return src ? h("img", { width: size, height: size }, undefined, { src, width: size, height: size }) : null;
}
export function nameMark(size: number, color: string, dot: string): Node {
  return h("div", { display: "flex", alignItems: "center" }, [
    h("div", { width: size * 0.36, height: size * 0.36, borderRadius: 999, backgroundColor: dot, marginRight: size * 0.28 }),
    h("div", { display: "flex", fontSize: size, fontWeight: 700, color, letterSpacing: 0.5 }, SITE.name),
  ]);
}
const PAPER = "#f8f6f1";
const INK = "#26221c";
const INK_3 = "#5c5446";
const INK_4 = "#6b6252";
const CREAM = "#fffcf7";
const LINE = "rgba(38,34,28,0.16)";
const GOLD = "rgba(217,168,98,0.20)";
const ACCENTS = { teal: "#9e2a25", hot: "#c2410c", amber: "#9a6b1f" } as const;
function alpha(hex: string, a: number): string {
  const n = Number.parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}
export function clamp(text: string, max: number) {
  const chars = [...text.replace(/\s+/g, " ").trim()];
  return chars.length > max ? `${chars.slice(0, max - 1).join("")}…` : chars.join("");
}
async function tree(card: OgCard): Promise<Node> {
  const accent = ACCENTS[card.accent ?? "teal"];
  const title = clamp(card.title, 64);
  const length = [...title].length;
  const titleSize = length > 40 ? 46 : length > 24 ? 54 : length > 14 ? 64 : 72;
  const mark = await emblem(76);
  return h(
    "div",
    { width: WIDTH, height: HEIGHT, display: "flex", flexDirection: "column", fontFamily: "Noto Sans SC", color: INK, backgroundColor: PAPER, backgroundImage: `radial-gradient(circle at 96% 0%, ${alpha(accent, 0.14)}, rgba(248,246,241,0) 46%), radial-gradient(circle at 0% 100%, ${GOLD}, rgba(248,246,241,0) 52%)`, },
    [
      h("div", { display: "flex", flexDirection: "column", flex: 1, padding: "52px 64px 34px" }, [
        h("div", { display: "flex", alignItems: "center", justifyContent: "space-between" }, [
          h("div", { display: "flex", alignItems: "center" }, [
            mark ?? h("div", { width: 30, height: 30, borderRadius: 999, backgroundColor: accent, marginRight: 16 }),
            h("div", { display: "flex", fontSize: 38, fontWeight: 700, color: INK, letterSpacing: 2, marginLeft: mark ? 18 : 0 }, SITE.name),
          ]),
          h("div", { display: "flex", fontSize: 24, color: INK_3 }, SITE_HOST),
        ]),
        h("div", { display: "flex", marginTop: 42 }, [
          h("div", { display: "flex", alignItems: "center", padding: "9px 24px", borderRadius: 999, backgroundColor: accent, color: CREAM, fontSize: 26, fontWeight: 700, letterSpacing: 2 }, clamp(card.kicker, 30)),
        ]),
        h("div", { display: "flex", flex: 1, marginTop: 26, gap: 40 }, [
          h("div", { display: "flex", flexDirection: "column", flex: 1 }, [
            h("div", { display: "flex", fontSize: titleSize, fontWeight: 700, lineHeight: 1.24, color: INK }, title),
            card.subtitle ? h("div", { display: "flex", marginTop: 20, fontSize: 27, lineHeight: 1.55, color: INK_3 }, clamp(card.subtitle, length > 40 ? 26 : length > 24 ? 48 : 72)) : null,
          ].filter(Boolean)),
          card.badge
            ? h("div", { display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", width: 168, height: 168, borderRadius: 999, backgroundColor: CREAM, border: `6px solid ${accent}` }, [
                h("div", { display: "flex", fontSize: 58, fontWeight: 700, color: INK }, card.badge.value),
                h("div", { display: "flex", fontSize: 22, color: INK_4 }, card.badge.label),
              ])
            : null,
        ].filter(Boolean)),
        card.meta ? h("div", { display: "flex", marginTop: 20, paddingTop: 18, borderTop: `1px solid ${LINE}`, fontSize: 24, color: INK_4 }, clamp(card.meta, 70)) : null,
      ].filter(Boolean)),
      h("div", { display: "flex", width: WIDTH, height: 12, backgroundColor: accent }),
    ],
  );
}
const OG_PNG = { compressionLevel: 9, palette: true, quality: 100, dither: 1, effort: 10 } as const;
const inflight = new Map<string, Promise<Buffer>>();
export function renderPng(name: string, size: { width: number; height: number }, tree: () => Promise<Node>): Promise<Buffer> {
  let job = inflight.get(name);
  if (!job) {
    job = render(path.join(CACHE_DIR, `${name}.png`), size, tree).finally(() => inflight.delete(name));
    inflight.set(name, job);
  }
  return job;
}
async function render(file: string, size: { width: number; height: number }, tree: () => Promise<Node>): Promise<Buffer> {
  try {
    return await readFile(file);
  } catch {
  }
  const svg = await satori(await tree() as never, { ...size, fonts: await fonts() });
  const png = await sharp(Buffer.from(svg)).png(OG_PNG).toBuffer();
  await mkdir(CACHE_DIR, { recursive: true });
  const tmp = `${file}.${process.pid}.${randomUUID()}.tmp`;
  await writeFile(tmp, png);
  await rename(tmp, file);
  return png;
}
export function ogEtag(card: OgCard): string {
  return createHash("sha256").update(OG_TEMPLATE_VERSION).update(JSON.stringify(card)).digest("hex").slice(0, 24);
}
export async function renderOg(card: OgCard): Promise<{ png: Buffer; etag: string }> {
  const etag = ogEtag(card);
  return { png: await renderPng(etag, { width: WIDTH, height: HEIGHT }, () => tree(card)), etag };
}
// AI生成
// Share posters (1080×1440 PNG) for articles, made for phones: saved from the page or long-pressed in
// chat apps. Same paper-and-ink palette and emblem as the share cards; the QR code opens the article.
export const POSTER_TEMPLATE_VERSION = "poster-2026-12-11.1";
const POSTER_WIDTH = 1080;
const POSTER_HEIGHT = 1440;
export interface Poster {
  url: string;
  kicker: string;
  title: string;
  summary: string | null;
  source: string;
  date: string;
  score: number | null;
}
const ACCENT = "#9e2a25";
async function posterTree(p: Poster): Promise<Node> {
  const title = clamp(p.title, 72);
  const len = [...title].length;
  const titleSize = len > 48 ? 58 : len > 30 ? 66 : 76;
  const summary = p.summary ? clamp(p.summary, len > 48 ? 120 : len > 30 ? 150 : 180) : null;
  const qr = `data:image/svg+xml;base64,${Buffer.from(renderSVG(p.url, { border: 0, ecc: "M", blackColor: INK, whiteColor: "#ffffff" })).toString("base64")}`;
  const mark = await emblem(72);
  return h(
    "div",
    { width: POSTER_WIDTH, height: POSTER_HEIGHT, display: "flex", flexDirection: "column", padding: "84px 88px 72px", fontFamily: "Noto Sans SC", color: INK, backgroundColor: PAPER, backgroundImage: `radial-gradient(circle at 100% 0%, ${alpha(ACCENT, 0.14)}, rgba(248,246,241,0) 52%), radial-gradient(circle at 0% 100%, ${GOLD}, rgba(248,246,241,0) 45%)`, },
    [
      h("div", { display: "flex", alignItems: "center", justifyContent: "space-between" }, [
        h("div", { display: "flex", alignItems: "center" }, [
          mark ?? h("div", { width: 26, height: 26, borderRadius: 999, backgroundColor: ACCENT, marginRight: 16 }),
          h("div", { display: "flex", fontSize: 38, fontWeight: 700, color: INK, letterSpacing: 2, marginLeft: mark ? 18 : 0 }, SITE.name),
        ]),
        h("div", { display: "flex", fontSize: 26, color: INK_3 }, p.date),
      ]),
      h("div", { display: "flex", alignItems: "center", marginTop: 96 }, [
        h("div", { width: 12, height: 12, borderRadius: 999, backgroundColor: ACCENT, marginRight: 16 }),
        h("div", { display: "flex", fontSize: 30, fontWeight: 700, color: ACCENT, letterSpacing: 1 }, clamp(p.kicker, 20)),
        p.score !== null
          ? h("div", { display: "flex", marginLeft: 20, padding: "4px 16px", borderRadius: 999, backgroundColor: alpha(ACCENT, 0.09), fontSize: 26, color: ACCENT }, `精选 · ${Math.round(p.score)} 分`)
          : null,
      ].filter(Boolean)),
      h("div", { display: "flex", marginTop: 30, fontSize: titleSize, fontWeight: 700, lineHeight: 1.3, color: INK }, title),
      summary ? h("div", { display: "flex", marginTop: 36, fontSize: 34, lineHeight: 1.7, color: INK_3 }, summary) : null,
      h("div", { display: "flex", marginTop: 36, fontSize: 28, color: INK_4 }, clamp(`来源：${p.source}`, 34)),
      h("div", { display: "flex", flex: 1 }),
      h(
        "div",
        { display: "flex", alignItems: "center", padding: "36px 40px", borderRadius: 32, backgroundColor: CREAM, border: `2px solid ${LINE}` },
        [
          h("img", { width: 200, height: 200 }, undefined, { src: qr, width: 200, height: 200 }),
          h("div", { display: "flex", flexDirection: "column", marginLeft: 44, flex: 1 }, [
            h("div", { display: "flex", fontSize: 36, fontWeight: 700, color: INK }, "长按识别二维码"),
            h("div", { display: "flex", marginTop: 14, fontSize: 28, lineHeight: 1.5, color: INK_3 }, "阅读全文、中文译文与原文链接"),
            h("div", { display: "flex", marginTop: 22, fontSize: 26, color: ACCENT }, SITE_HOST),
          ]),
        ],
      ),
      h("div", { display: "flex", justifyContent: "center", marginTop: 40, fontSize: 24, color: INK_4 }, `${SITE.name} · ${SITE.tagline}`),
      h("div", { display: "flex", marginLeft: -88, marginRight: -88, marginBottom: -72, width: POSTER_WIDTH, height: 12, backgroundColor: ACCENT }),
    ].filter(Boolean),
  );
}
export function posterEtag(p: Poster): string {
  return createHash("sha256").update(POSTER_TEMPLATE_VERSION).update(JSON.stringify(p)).digest("hex").slice(0, 24);
}
export async function renderPoster(p: Poster): Promise<{ png: Buffer; etag: string }> {
  const etag = posterEtag(p);
  return { png: await renderPng(`poster-${etag}`, { width: POSTER_WIDTH, height: POSTER_HEIGHT }, () => posterTree(p)), etag };
}
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { REPO_ROOT, config } from "../config.ts";
import { SITE } from "@aihot/site";
import { renderSVG } from "uqr";
