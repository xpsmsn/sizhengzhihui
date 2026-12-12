// AI生成
// Share images (1200×630 PNG) for pages, items, reports, topics and events. Only public content
// gets a card; anything else is a real 404.
const PAGES: Record<string, OgCard> = {
  ...CARDS,
  topics: { kicker: "主题", title: `${TOPICS.length} ${subjectAfter("个长期追踪的", "方向")}`, subtitle: `${TOPIC_GROUPS.map((g) => g.name).join("、")}。` },
};
const CONTENT_IMAGE_CACHE = "public, max-age=300, s-maxage=3600, must-revalidate";
async function send(req: FastifyRequest, reply: FastifyReply, card: OgCard, maxAge: number, cacheControl = `public, max-age=${maxAge}, s-maxage=${maxAge * 7}, stale-while-revalidate=86400`) {
  const tag = `"og-${ogEtag(card)}"`;
  reply.header("ETag", tag).header("Cache-Control", cacheControl);
  if (String(req.headers["if-none-match"] ?? "").split(",").some((t) => t.trim().replace(/^W\//, "") === tag)) return reply.code(304).send();
  return reply.type("image/png").send((await renderOg(card)).png);
}
function notFound(reply: FastifyReply) {
  return reply.code(404).header("Cache-Control", "public, max-age=300").type("text/plain; charset=utf-8").send("Not found");
}
const REPORT_NAMES: Record<ReportKind, string> = { weekly: withSubject("周报"), monthly: withSubject("月报") };
export function registerOg(app: FastifyInstance) {
  app.get("/og/site.png", (req, reply) => send(req, reply, PAGES.site!, 86400));
  app.get("/og/pages/:file", async (req, reply) => { const name = (req.params as { file: string }).file.replace(/\.png$/, ""); const card = PAGES[name]; if (!card || !(req.params as { file: string }).file.endsWith(".png")) return notFound(reply); return send(req, reply, card, 86400); });
  app.get("/og/items/:file", async (req, reply) => { const file = (req.params as { file: string }).file; if (!file.endsWith(".png")) return notFound(reply); const card = await loadItemOgCard(file.slice(0, -4)); if (!card) return notFound(reply); return send(req, reply, card, 3600, CONTENT_IMAGE_CACHE); });
  app.get("/og/posters/:file", async (req, reply) => {
    const file = (req.params as { file: string }).file;
    if (!file.endsWith(".png")) return notFound(reply);
    const d = await loadItemShare(file.slice(0, -4));
    if (!d) return notFound(reply);
    const poster: Poster = { url: `${config.siteUrl}/items/${d.id}`, kicker: d.category ? CATEGORY_LABELS[d.category] : withSubject("动态"), title: d.title, summary: d.summary, source: d.source.name, date: beijingDate(d.timelineAt), score: d.selected && ITEM_COPY.showScore ? d.score : null, };
    const tag = `"poster-${posterEtag(poster)}"`;
    reply.header("ETag", tag).header("Cache-Control", CONTENT_IMAGE_CACHE);
    if (String(req.headers["if-none-match"] ?? "").split(",").some((t) => t.trim().replace(/^W\//, "") === tag)) return reply.code(304).send();
    return reply.type("image/png").send((await renderPoster(poster)).png);
  });
  app.get("/og/reports/:kind/:file", async (req, reply) => {
    const { kind, file } = req.params as { kind: string; file: string };
    if (!["weekly", "monthly"].includes(kind) || !file.endsWith(".png")) return notFound(reply);
    const r = await loadReport(kind as ReportKind, file.slice(0, -4));
    if (!r) return notFound(reply);
    const count = r.sections.reduce((n, s) => n + s.items.length, 0);
    return send(req, reply, {
      kicker: `${REPORT_NAMES[r.kind]} · ${r.key}`,
      title: r.lead?.title ?? r.title,
      subtitle: r.lead?.leadParagraph ?? r.overview,
      meta: count > 0 ? `${count} ${REPORTS.shareUnit} · 约 ${r.readingMinutes} 分钟读完` : null,
    }, 3600, CONTENT_IMAGE_CACHE);
  });
  app.get("/og/topics/:file", async (req, reply) => { const file = (req.params as { file: string }).file; const t = file.endsWith(".png") ? findTopic(file.slice(0, -4)) : null; if (!t) return notFound(reply); return send(req, reply, { kicker: `主题 · ${TOPIC_GROUPS.find((g) => g.key === t.group)?.name ?? ""}`, title: `${t.name} 最新动态`, subtitle: t.definition }, 86400); });
  app.get("/og/stories/:file", async (req, reply) => {
    const file = (req.params as { file: string }).file;
    if (!file.endsWith(".png")) return notFound(reply);
    const found = await resolveStory(file.slice(0, -4));
    if (found.kind !== "found") return notFound(reply);
    const s = await loadStoryDetail(found.storyId);
    if (!s) return notFound(reply);
    const rank = await recentFocusRank(s.publicId, new Date());
    return send(req, reply, {
      kicker: rank ? `热点第 ${rank} · 事件` : "事件",
      title: s.title,
      subtitle: s.latest ?? s.digest,
      meta: `${s.sourceCount} 个来源 · ${s.reportCount} 篇报道`,
      accent: rank ? "hot" : "teal",
    }, 3600, CONTENT_IMAGE_CACHE);
  });
}
// AI生成
// Signed image proxy. Validate before reading prepared bytes or returning 304; calculate a fresh
// remaining lifetime on every request so the CDN never inherits an aged HTTP response's max-age.
function imageCacheControl(exp: string, limit: number): string {
  const remaining = Math.min(limit, Number(exp) - Math.floor(Date.now() / 1000));
  return remaining > 0 ? `public, max-age=${remaining}, s-maxage=${remaining}` : "no-store";
}
export function registerMedia(app: FastifyInstance) {
  app.get("/api/img-proxy", async (req, reply) => {
    const q = looseQuery(req);
    const verdict = verifyProxyRequest({ u: q.u, mode: q.mode, exp: q.exp, sig: q.sig });
    if (!verdict.ok) {
      const malformed = verdict.reason === "missing" || verdict.reason === "bad-url";
      return reply.code(malformed ? 400 : 403)
        .header("Cache-Control", "no-store")
        .header("X-Img-Proxy-Sig", verdict.reason === "expired" ? "expired" : "invalid")
        .type("text/plain; charset=utf-8").send(malformed ? "invalid query\n" : "forbidden\n");
    }
    reply.header("X-Img-Proxy-Sig", "valid");
    try {
      const { body, type, pendingAnimation } = await produceImage(verdict.url, verdict.mode);
      let queued = false;
      if (pendingAnimation) {
        try {
          const key = createHash("sha256").update(`${verdict.mode}|${verdict.url}`).digest("hex");
          await enqueue(QUEUES.prepareMedia, { url: verdict.url, mode: verdict.mode }, { singletonKey: `rendition:${key}` });
          queued = true;
        } catch (error) {
          req.log.warn({ err: error }, "img-proxy preparation enqueue failed");
        }
      }
      const etag = `"${createHash("sha256").update(type).update("\0").update(body).digest("hex")}"`;
      reply
        .header("Content-Type", type)
        .header("Cache-Control", pendingAnimation && !queued ? "no-store" : imageCacheControl(q.exp!, pendingAnimation ? 60 : 7 * 86400))
        .header("ETag", etag)
        .header("X-Content-Type-Options", "nosniff")
        .header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox");
      if (etagMatches(req.headers["if-none-match"], etag)) return reply.code(304).send();
      return reply.send(body);
    } catch (error) {
      if (error instanceof ImageBudgetExceeded) {
        return reply.code(503).header("Retry-After", "60").header("Cache-Control", "no-store").type("text/plain; charset=utf-8").send("Image proxy is busy; try again later");
      }
      req.log.warn({ err: error, host: new URL(verdict.url).hostname }, "img-proxy upstream failed");
      return reply.code(502).header("Cache-Control", imageCacheControl(q.exp!, 60)).type("text/plain; charset=utf-8").send("Upstream image unavailable");
    }
  });
}
import { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import { CATEGORY_LABELS } from "@aihot/contracts/taxonomy";
import { beijingDate } from "@aihot/contracts/time";
import { loadItemOgCard, loadItemShare } from "@aihot/backend/publication/feeds";
import { loadReport, type ReportKind } from "@aihot/backend/publication/reports";
import { TOPICS, TOPIC_GROUPS, findTopic } from "@aihot/backend/publication/topics";
import { recentFocusRank } from "@aihot/backend/publication/hot";
import { loadStoryDetail, resolveStory } from "@aihot/backend/publication/stories";
import { ogEtag, posterEtag, renderOg, renderPoster, type OgCard, type Poster } from "@aihot/backend/media/og";
import { CARDS, ITEM_COPY, REPORTS, subjectAfter, withSubject } from "@aihot/site";
import { config } from "@aihot/backend/config";
import { createHash } from "node:crypto";
import { QUEUES, enqueue } from "@aihot/backend/jobs/queue";
import { ImageBudgetExceeded, produceImage } from "@aihot/backend/media/images";
import { verifyProxyRequest } from "@aihot/backend/media/imgproxy";
import { etagMatches, looseQuery } from "../http/respond.ts";
