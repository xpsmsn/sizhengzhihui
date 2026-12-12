// AI生成
// Article body extraction: readable text from the article page, or "unconfirmed" — never a wrong body.
// Jina Reader is the budgeted fallback for pages that only render in a browser.
import * as cheerio from "cheerio";
import TurndownService from "turndown";
export interface ExtractedBody {
  html: string;
  text: string;
  images: Array<{ kind: "image"; url: string; width: number | null; height: number | null }>;
  via: "readability" | "container" | "jina";
  publishedAt?: Date | null;
}
const MIN_BODY_CHARS = 200;
const ARTICLE_CONTAINERS = [
  ".TRS_Editor", "#UCAP-CONTENT", "#zoom", ".xl_content", ".article-content", ".articleContent", "#article-content", ".detail-content",
];
function containerHtml(document: ReturnType<typeof parseHTML>["document"]): string | null {
  for (const selector of ARTICLE_CONTAINERS) {
    const found = document.querySelector(selector);
    const html = found?.innerHTML ?? "";
    if (html.trim()) return html;
  }
  return null;
}
function settleInlineVisibility(document: ReturnType<typeof parseHTML>["document"]) {
  for (const el of document.querySelectorAll("[style]")) {
    const style = el.getAttribute("style") ?? "";
    if (!/display|visibility/i.test(style)) continue;
    const applied = new Map<string, { value: string; important: boolean }>();
    for (const declaration of style.split(";")) {
      const colon = declaration.indexOf(":");
      const name = declaration.slice(0, colon).trim().toLowerCase();
      if (colon < 0 || (name !== "display" && name !== "visibility")) continue;
      const raw = declaration.slice(colon + 1).trim().toLowerCase();
      const important = /!\s*important$/.test(raw);
      const value = raw.replace(/!\s*important$/, "").trim();
      if (value && (important || !applied.get(name)?.important)) applied.set(name, { value, important });
    }
    el.setAttribute("style", [...applied].map(([name, { value }]) => `${name}:${value}`).join(";"));
  }
}
export function readable(html: string, url: string, utcOffset?: string): ExtractedBody | null {
  if (isVideoPageUrl(url)) return null;
  const { document } = parseHTML(html);
  try {
    const base = document.createElement("base");
    base.setAttribute("href", url);
    document.head?.appendChild(base);
  } catch {
  }
  settleInlineVisibility(document);
  const container = containerHtml(document);
  const article = new Readability(document as unknown as ConstructorParameters<typeof Readability>[0], { charThreshold: MIN_BODY_CHARS, keepClasses: false }).parse();
  const fromContainer = container !== null && stripTags(container).length >= MIN_BODY_CHARS;
  const source = fromContainer ? container! : article?.content;
  if (!source) return null;
  const clean = cleanBody(source, url);
  const text = stripTags(clean);
  if (text.length < MIN_BODY_CHARS) return null;
  const images: ExtractedBody["images"] = [];
  for (const m of clean.matchAll(/<img\b[^>]*\bsrc="([^"]+)"[^>]*>/gi)) {
    const w = /\bwidth="(\d+)"/.exec(m[0]);
    const h = /\bheight="(\d+)"/.exec(m[0]);
    images.push({ kind: "image", url: m[1]!.replace(/&amp;/g, "&"), width: w ? Number(w[1]) : null, height: h ? Number(h[1]) : null });
    if (images.length >= 12) break;
  }
  return { html: clean, text, images, via: fromContainer ? "container" : "readability", publishedAt: parseLooseDate(article?.publishedTime, utcOffset) };
}
export async function extractFromUrl(url: string, subject: string, utcOffset?: string): Promise<ExtractedBody | null> {
  if (isVideoPageUrl(url)) return null;
  try {
    const res = await guardedFetch(url, { timeoutMs: 20_000, maxBytes: 6 * 1024 * 1024 });
    if (isVideoPageUrl(res.url)) return null;
    const type = res.headers.get("content-type") ?? "";
    if (res.status === 200 && /html/.test(type)) {
      const got = readable(res.text(), res.url, utcOffset);
      if (got) return got;
    }
  } catch {
  }
  try {
    const page = await jinaRead(url, { purpose: "body_fallback", subject });
    const html = markdownBody(page.markdown, url);
    const text = stripTags(html);
    if (text.length < MIN_BODY_CHARS) return null;
    return { html, text, images: [], via: "jina" };
  } catch (error) {
    if (error instanceof BudgetExceededError) return null;
    throw error;
  }
}
export function pageFetchable(url: string, sourceKind: string): boolean {
  if (sourceKind === "x_search" || sourceKind === "mp_account" || isVideoPageUrl(url)) return false;
  try {
    const u = new URL(url);
    return /^https?:$/.test(u.protocol) && !/(^|\.)(x\.com|twitter\.com|mp\.weixin\.qq\.com)$/i.test(u.hostname);
  } catch {
    return false;
  }
}
export async function extractArticleBody(articleId: string): Promise<"ok" | "unconfirmed" | "skipped"> {
  const [a] = await sql<{ id: string; url: string; body_status: string; revision: number; config: SourceRow["config"] }[]>`
    SELECT a.id, a.url, a.body_status, a.revision, s.config
    FROM articles a JOIN sources s ON s.id = a.source_id WHERE a.id = ${articleId}`;
  if (!a || a.body_status === "ok") return "skipped";
  const got = await extractFromUrl(a.url, `article:${a.id}`, articleUtcOffset(a.config));
  if (!got) {
    return markUnconfirmed(articleId, a.revision);
  }
  return sql.begin(async (tx) => {
    const [row] = await tx<{ title: string; excerpt: string | null; content_hash: string | null }[]>`
      SELECT title, excerpt, content_hash FROM articles
      WHERE id = ${articleId} AND revision = ${a.revision} AND body_status <> 'ok' FOR UPDATE`;
    if (!row) return "skipped";
    const time = a.config.detail?.publishedAtAuthoritative === true ? null : await fillPublicationTime(tx, articleId, got.publishedAt);
    const hash = contentHash({ title: row.title, bodyText: got.text, excerpt: row.excerpt });
    if (!time && hash === row.content_hash) {
      await tx`UPDATE articles SET body_status = 'ok', updated_at = now() WHERE id = ${articleId}`;
      return "ok";
    }
    await reviseMaterial(tx, articleId, { set: sql`body_html = ${got.html}, body_text = ${got.text}, body_status = 'ok', media = CASE WHEN jsonb_array_length(media) = 0 THEN ${sql.json(got.images as never)}::jsonb ELSE media END`, hash, title: row.title, bodyText: got.text, });
    return "ok";
  });
}
async function markUnconfirmed(articleId: string, revision: number): Promise<"unconfirmed" | "skipped"> {
  const rows = await sql`UPDATE articles SET body_status = 'unconfirmed', updated_at = now()
    WHERE id = ${articleId} AND revision = ${revision} AND body_status <> 'ok' RETURNING id`;
  return rows.length ? "unconfirmed" : "skipped";
}
// AI生成
const turndown = new TurndownService({ headingStyle: "atx", codeBlockStyle: "fenced", bulletListMarker: "-" });
turndown.keep(["sup", "sub", "u", "mark", "dl", "video"]);
turndown.addRule("strikethrough", { filter: ["del", "s"], replacement: (content) => `~~${content}~~` });
turndown.addRule("table", {
  filter: "table",
  replacement: (_content, node) => {
    const html = (node as unknown as { outerHTML: string }).outerHTML;
    const $ = cheerio.load(html, null, false);
    const table = $("table").first();
    const rows = table.find("tr").toArray();
    if (!rows.length) return `\n\n${html}\n\n`;
    const width = $(rows[0]!).children("th, td").length;
    const complex = table.find("table, [rowspan], [colspan], pre, ul, ol, dl").length > 0 ||
      !width || $(rows[0]!).children("th").length !== width ||
      rows.some((row) => $(row).children("th, td").length !== width);
    if (complex) return `\n\n${html}\n\n`;
    const cells = (row: (typeof rows)[number]) => $(row).children("th, td").toArray().map((cell) =>
      turndown.turndown($(cell).html() ?? "").trim().replace(/\|/g, "\\|").replace(/\s*\n\s*/g, "<br>"));
    const line = (values: string[]) => `| ${values.join(" | ")} |`;
    const align = $(rows[0]!).children("th").toArray().map((cell) => { const value = $(cell).attr("align"); return value === "right" ? "---:" : value === "center" ? ":---:" : value === "left" ? ":---" : "---"; });
    const caption = table.children("caption").html();
    return `\n\n${caption ? `${turndown.turndown(caption)}\n\n` : ""}${[line(cells(rows[0]!)), line(align), ...rows.slice(1).map((row) => line(cells(row)))].join("\n")}\n\n`;
  },
});
export function bodyToMarkdown(html: string, baseUrl?: string): string {
  return turndown.turndown(sanitizeBody(html, baseUrl)).trim();
}
export function markdownBody(markdown: string, url: string): string {
  const page = new URL(url);
  const openaiArticle = page.hostname === "openai.com" && page.pathname.startsWith("/index/");
  if (openaiArticle) {
    markdown = markdown.replace(/_\[_([^\]\n]+?)_([\u2060\s]*\(opens in a new window\))\]\((https?:\/\/[^\s)]+)\)_/g, " [$1$2]($3)");
  }
  let html = marked.parse(markdown, { async: false, gfm: true });
  if (openaiArticle) {
    const $ = cheerio.load(html, null, false);
    const title = $("h1").first();
    if (title.length) title.prevAll().remove();
    $("ul").filter((_, list) => {
      const links = $(list).find("a");
      return links.length > 0 && !$(list).clone().find("a").remove().end().text().trim()
        && links.toArray().every((link) => { const target = URL.parse($(link).attr("href") ?? "", url); if (!target) return false; return target.origin === page.origin && target.pathname === page.pathname && !!target.hash; });
    }).each((_, list) => {
      const previous = $(list).prev("p");
      if (previous.text().trim() === $(list).find("a").first().text().trim()) previous.remove();
      $(list).remove();
    });
    const footer = $("h2, h3").filter((_, h) => /^(?:Keep reading|Continue reading)$/i.test($(h).text().trim())).first();
    if (footer.next().find('a[href="https://openai.com/news/"]').length) {
      footer.nextAll().remove();
      footer.remove();
    }
    html = $.html();
  }
  return cleanBody(html, url);
}
import { Readability } from "@mozilla/readability";
import { parseHTML } from "linkedom";
import { sql } from "../db.ts";
import { guardedFetch } from "../lib/http-fetch.ts";
import { isVideoPageUrl, stripTags } from "../lib/text.ts";
import { BudgetExceededError, jinaRead } from "../providers/receipts.ts";
import { articleUtcOffset, parseLooseDate } from "../sources/dates.ts";
import type { SourceRow } from "../sources/types.ts";
import { contentHash, fillPublicationTime, reviseMaterial } from "./materials.ts";
import { marked } from "marked";
import { cleanBody, sanitizeBody } from "./sanitize.ts";
