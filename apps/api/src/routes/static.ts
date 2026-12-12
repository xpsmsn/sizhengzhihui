// AI生成
// Discovery and static files: sitemap, llms.txt, the site's public files (robots.txt, security.txt, the web
// manifest, the OpenAPI document), icons, the IndexNow key and the about page's contact codes.
import path from "node:path";
const PUBLIC = path.join(REPO_ROOT, "site/public");
const BRAND = path.join(REPO_ROOT, "site/brand");
const ICON_CACHE = "public, max-age=2592000, stale-while-revalidate=604800";
const TYPES: Record<string, string> = { ".json": "application/json; charset=UTF-8", ".txt": "text/plain; charset=UTF-8", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".ico": "image/x-icon", ".webmanifest": "application/manifest+json", };
function fillPlaceholders(text: string, json: boolean): string {
  const values: Record<string, string> = { siteName: SITE.name, siteUrl: config.siteUrl, description: SITE.description, tagline: SITE.tagline, locale: SITE.locale, weeklyTime: EDITION_TIMES.weekly, monthlyTime: EDITION_TIMES.monthly, version: PUBLIC_INTERFACE_VERSION, categoryList: PUBLIC_API_CATEGORY_KEYS.join(", "), };
  const filled = text.replace(/\{\{(\w+)\}\}/g, (all, key: string) => { const value = values[key]; if (value === undefined) return all; return json ? JSON.stringify(value).slice(1, -1) : value; });
  if (!json || !filled.includes('"{{categories}}"')) return filled;
  const walk = (node: unknown) => { if (!node || typeof node !== "object") return; const o = node as Record<string, unknown>; for (const key of ["enum", "examples"]) if (Array.isArray(o[key]) && (o[key] as unknown[]).includes("{{categories}}")) o[key] = [...PUBLIC_API_CATEGORY_KEYS]; for (const v of Object.values(o)) walk(v); };
  const doc: unknown = JSON.parse(filled);
  walk(doc);
  return JSON.stringify(doc, null, 2);
}
interface Entry {
  body: Buffer;
  etag: string;
}
const etagOf = (body: Buffer) => `W/"${createHash("sha256").update(body).digest("hex").slice(0, 16)}"`;
const fileCache = new Map<string, Entry & { mtime: number }>();
async function loadFile(file: string, fill = false): Promise<Entry> {
  const s = await stat(file);
  const cached = fileCache.get(file);
  if (cached && cached.mtime === s.mtimeMs) return cached;
  let body = await readFile(file);
  if (fill && body.includes("{{")) body = Buffer.from(fillPlaceholders(body.toString("utf8"), /\.(json|webmanifest)$/.test(file)));
  const entry = { body, etag: etagOf(body), mtime: s.mtimeMs };
  fileCache.set(file, entry);
  return entry;
}
function sendEntry(req: FastifyRequest, reply: FastifyReply, entry: Entry, opts: { type: string; cacheControl: string; publicApi?: boolean }) {
  if (opts.publicApi) applyPublicHeaders(reply);
  reply.header("Content-Type", opts.type);
  reply.header("Cache-Control", opts.cacheControl);
  reply.header("ETag", entry.etag);
  if (req.headers["if-none-match"] === entry.etag) return reply.code(304).send();
  return reply.send(entry.body);
}
export async function sendFile(req: FastifyRequest, reply: FastifyReply, file: string, opts: { type?: string; cacheControl: string; publicApi?: boolean; fill?: boolean }) {
  let entry;
  try {
    entry = await loadFile(file, opts.fill);
  } catch {
    return reply.code(404).type("text/plain; charset=utf-8").send("Not found");
  }
  return sendEntry(req, reply, entry, { type: opts.type ?? TYPES[path.extname(file)] ?? "application/octet-stream", cacheControl: opts.cacheControl, publicApi: opts.publicApi });
}
export function registerStatic(app: FastifyInstance) {
  app.get("/sitemap.xml", async (req, reply) => {
    try {
      const { xml, expiresAt } = await loadSitemap();
      const seconds = Math.max(0, Math.floor((expiresAt - Date.now()) / 1000));
      return sendTextWithEtag(req, reply, xml, { etagPrefix: "sitemap", cacheControl: seconds > 0 ? `public, max-age=0, s-maxage=${seconds}, must-revalidate` : "no-store", contentType: "application/xml" });
    } catch (error) {
      req.log.error({ err: error }, "sitemap unavailable");
      return reply.code(503).header("Retry-After", "300").header("Cache-Control", "no-store").send("Sitemap temporarily unavailable");
    }
  });
  app.get("/llms.txt", async (req, reply) => { const text = llmsTxt(await loadLlmsAvailability()); applyPublicHeaders(reply, { cors: false }); return sendTextWithEtag(req, reply, text, { etagPrefix: "llms", cacheControl: "public, max-age=300, must-revalidate", contentType: "text/plain; charset=utf-8" }); });
  app.get("/robots.txt", (req, reply) => sendFile(req, reply, path.join(PUBLIC, "robots.txt"), { cacheControl: "public, max-age=3600", fill: true }));
  app.get("/.well-known/security.txt", (req, reply) => sendFile(req, reply, path.join(PUBLIC, ".well-known/security.txt"), { cacheControl: "public, max-age=86400", fill: true }));
  app.get("/manifest.webmanifest", (req, reply) => sendFile(req, reply, path.join(PUBLIC, "manifest.webmanifest"), { cacheControl: "public, max-age=86400, stale-while-revalidate=604800", fill: true }));
  app.get("/openapi-v1.json", (req, reply) => sendFile(req, reply, path.join(PUBLIC, "openapi-v1.json"), { cacheControl: "public, max-age=300, must-revalidate", publicApi: true, fill: true }));
  if (config.indexNowKey) {
    const key: Entry = { body: Buffer.from(config.indexNowKey), etag: etagOf(Buffer.from(config.indexNowKey)) };
    app.get(`/${config.indexNowKey}.txt`, (req, reply) => sendEntry(req, reply, key, { type: TYPES[".txt"]!, cacheControl: "public, max-age=3600" }));
  }
  for (const icon of ["favicon.ico", "icon.png", "icon-192.png", "apple-icon.png", "logo.svg", ...SITE.rootIcons]) {
    app.get(`/${icon}`, (req, reply) => sendFile(req, reply, path.join(BRAND, icon), { cacheControl: ICON_CACHE }));
  }
  for (const { slot, file } of CONTACT_ALIASES) {
    app.get(`/${file}`, async (_req, reply) => {
      const contact = await loadContact();
      return reply.code(302).header("Location", contact[`${slot}Qr`]).header("Cache-Control", "public, max-age=3600").send();
    });
  }
  app.get("/contact/:file", async (req, reply) => { const file = (req.params as { file: string }).file; if (!/^[\w.-]+\.(png|jpg|jpeg|webp)$/.test(file)) return reply.code(404).send(); const hashed = /-[0-9a-f]{8}\./.test(file); const cacheControl = hashed ? "public, max-age=31536000, immutable" : "public, max-age=3600"; const uploaded = path.join(config.dataDir, "uploads", file); const target = (await stat(uploaded).then(() => true, () => false)) ? uploaded : path.join(BRAND, "contact", file); return sendFile(req, reply, target, { cacheControl }); });
}
// AI生成
// RSS routes. Unknown query parameters are accepted and never change content.
async function sendFeed(req: FastifyRequest, reply: FastifyReply, xml: string, cacheControl: string) {
  applyPublicHeaders(reply, { cors: false });
  for (const m of serverModules()) m.on?.exitServed?.("rss", req);
  return sendTextWithEtag(req, reply, xml, { etagPrefix: "rss", cacheControl, contentType: "application/rss+xml; charset=utf-8" });
}
const noticeFor = (req: FastifyRequest) => (feedPath: string) => requestNotice("feed", req, feedPath);
function feedError(reply: FastifyReply) {
  return reply.code(503).header("Retry-After", "60").header("Cache-Control", "no-store").type("text/plain; charset=utf-8").send("Feed temporarily unavailable");
}
export function registerFeeds(app: FastifyInstance) {
  for (const url of ["/feed.xml", "/feed/full.xml", "/feed/all.xml", "/feed/weekly.xml", "/feed/monthly.xml", "/feed/category/:file", "/feed/full/category/:file"]) {
    app.options(url, async (_req, reply) => reply.code(204).header("Allow", "GET, HEAD, OPTIONS").send());
  }
  const item = (kind: ItemFeedKind) => async (req: FastifyRequest, reply: FastifyReply) => {
    try {
      return await sendFeed(req, reply, await itemFeed(kind, null, { notice: noticeFor(req) }), feedCacheControl(kind));
    } catch (error) {
      req.log.error({ err: error }, "feed error");
      return feedError(reply);
    }
  };
  app.get("/feed.xml", item("selected"));
  app.get("/feed/full.xml", item("selected-full"));
  app.get("/feed/all.xml", item("all"));
  for (const kind of ["weekly", "monthly"] as const) {
    app.get(`/feed/${kind}.xml`, async (req, reply) => {
      try {
        return await sendFeed(req, reply, await reportFeed(kind, noticeFor(req)), feedCacheControl(kind));
      } catch (error) {
        req.log.error({ err: error }, "feed error");
        return feedError(reply);
      }
    });
  }
  for (const full of [false, true]) {
    app.get(full ? "/feed/full/category/:file" : "/feed/category/:file", async (req, reply) => {
      const file = (req.params as { file: string }).file;
      const slug = file.replace(/\.xml$/, "");
      if (!file.endsWith(".xml") || !isFeedCategory(slug)) return reply.code(404).type("text/plain; charset=utf-8").send("Not found");
      const kind = full ? "selected-full" : "selected";
      try {
        return await sendFeed(req, reply, await itemFeed(kind, slug, { notice: noticeFor(req) }), feedCacheControl(kind));
      } catch (error) {
        req.log.error({ err: error }, "feed error");
        return feedError(reply);
      }
    });
  }
}
import { readFile, stat } from "node:fs/promises";
import { createHash } from "node:crypto";
import { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import { EDITION_TIMES, SITE } from "@aihot/site";
import { CONTACT_ALIASES, PUBLIC_INTERFACE_VERSION } from "@aihot/contracts/http-policy";
import { PUBLIC_API_CATEGORY_KEYS } from "@aihot/contracts/taxonomy";
import { REPO_ROOT, config } from "@aihot/backend/config";
import { applyPublicHeaders, sendTextWithEtag } from "../http/respond.ts";
import { feedCacheControl, isFeedCategory, itemFeed, llmsTxt, loadLlmsAvailability, loadSitemap, reportFeed, type ItemFeedKind } from "@aihot/backend/publication/feeds";
import { loadContact } from "@aihot/backend/site/contact";
import { requestNotice, serverModules } from "@aihot/backend/modules";
