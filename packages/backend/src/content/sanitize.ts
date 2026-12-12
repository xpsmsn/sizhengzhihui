// AI生成
// One body representation for the web page, Markdown export and full RSS: whitelisted HTML.
// External HTML is never executed; images keep their original src and are signed at read time.
import * as cheerio from "cheerio";
import type { AnyNode } from "domhandler";
import sanitizeHtml from "sanitize-html";
import { isNonArticleImage } from "../lib/url.ts";
const ALLOWED_TAGS = [
  "p", "br", "hr", "h2", "h3", "h4", "h5", "ul", "ol", "li", "blockquote", "pre", "code", "table", "thead", "tbody",
  "tfoot", "tr", "th", "td", "caption", "a", "img", "figure", "figcaption", "strong", "em", "b", "i", "u", "s", "del",
  "sup", "sub", "mark", "span", "dl", "dt", "dd", "picture", "video",
];
const PROMO_CLASS = /(?:^|[-_])promo(?:$|[-_])/i;
function dropPromotions(html: string): string {
  if (!/promo/i.test(html)) return html;
  const $ = cheerio.load(html, null, false);
  $("[class]")
    .filter((_, el) => ($(el).attr("class") ?? "").split(/\s+/).some((c) => PROMO_CLASS.test(c)))
    .remove();
  return $.html();
}
const DROP_WHOLE = [
  "script", "style", "noscript", "textarea", "option", "iframe", "object", "embed", "applet", "form", "input", "select",
  "button", "label", "fieldset", "legend", "svg", "link", "meta", "base", "title", "head", "template", "audio",
  "map", "area", "frame", "frameset", "track", "source", "param",
  "annotation", "annotation-xml", "mglyph",
];
export function sanitizeBody(html: string, baseUrl?: string): string {
  const cleaned = sanitizeHtml(dropPromotions(html), {
    allowedTags: ALLOWED_TAGS,
    nonTextTags: DROP_WHOLE,
    allowedAttributes: { a: ["href", "title"], img: ["src", "alt", "width", "height", "title"], video: ["src", "poster", "width", "height"], code: ["class"], pre: ["class"], th: ["colspan", "rowspan", "align"], td: ["colspan", "rowspan", "align"], span: [], },
    allowedClasses: { code: [/^language-[\w-]+$/], pre: [/^language-[\w-]+$/] },
    allowedSchemes: ["http", "https"],
    allowedSchemesByTag: { img: ["http", "https", "data"] },
    allowProtocolRelative: true,
    transformTags: { h1: "h2", h6: "h5", div: (tagName, attribs) => ({ tagName: "p", attribs }), section: "p", article: "p", a: (tagName, attribs) => ({ tagName, attribs: { ...attribs, ...(attribs.href ? { href: resolveUrl(attribs.href, baseUrl) } : {}) }, }), img: (tagName, attribs) => { const src = unwrapProxyUrl(attribs["data-src"] || attribs["data-original"] || attribs.src || ""); return { tagName, attribs: { ...attribs, src: resolveUrl(src, baseUrl) } }; }, video: (tagName, attribs) => ({ tagName, attribs: { ...attribs, ...(attribs.poster ? { poster: resolveUrl(unwrapProxyUrl(attribs.poster), baseUrl) } : {}) }, }), },
    exclusiveFilter: (frame) =>
      (frame.tag === "img" && (!frame.attribs.src || isNonArticleImage(frame.attribs.src, frame.attribs.width, frame.attribs.height))) ||
      (frame.tag === "a" && !frame.text.trim() && !frame.mediaChildren?.length),
  });
  return normalizeBlocks(cleaned);
}
const BLOCK_TAGS = new Set(["p", "h2", "h3", "h4", "h5", "ul", "ol", "li", "blockquote", "pre", "table", "figure", "hr", "dl", "picture", "video"]);
export function normalizeBlocks(html: string): string {
  const $ = cheerio.load(html, null, false);
  $("p").each((_, el) => { const p = $(el); if (!p.text().trim() && !p.find("img, video, picture").length) p.remove(); });
  const out: string[] = [];
  let run: string[] = [];
  let meaningful = false;
  const flush = () => { if (meaningful) out.push(`<p>${run.join("").trim()}</p>`); run = []; meaningful = false; };
  for (const node of $.root().contents().toArray()) {
    if (node.type === "tag" && BLOCK_TAGS.has(node.name)) {
      flush();
      out.push($.html(node));
    } else if (node.type === "text" || node.type === "tag") {
      run.push($.html(node));
      if ($(node).text().trim() || (node.type === "tag" && $(node).is("img, a:has(img), br") && node.name !== "br")) meaningful = true;
    }
  }
  flush();
  return out.join("").trim();
}
const TRAILING_CHROME = [
  /^topics$/i, /^tags?$/i, /^latest in [\p{L}\s&-]{1,30}$/iu, /^latest (?:news|stories)$/i, /^most (?:popular|read)$/i,
  /^related (?:articles|posts|stories|content|reading|coverage)$/i, /^more (?:stories|articles|news)$/i, /^(?:keep reading|read next|up next)$/i,
  /^(?:you (?:might|may) also like|recommended(?: for you)?)$/i, /^(?:subscribe|sign up)\b.{0,80}$/i, /^share (?:this|on)\b.{0,40}$/i,
  /^follow us\b.{0,40}$/i, /^advertisement$/i,
];
const CREDIT_LINES = [
  /^[（(【\[]?\s*(?:责任编辑|责编|编辑|审核|校对|审稿|来源|转自|转载自|本文转载自|原文来源)\s*[：:]/u,
  /^(?:免责声明|版权声明|网站声明|法律声明|版权所有|京ICP|沪ICP)/u,
];
const LEADING_META = /^\s*[\d\s年月日号.\-—:：/　]*(?:发布时间|发表时间|时间|来源|作者|编辑|责编|责任编辑|字号|打印|打印本页|分享到|收藏|扫一扫|阅读次数|点击量)/u;
const BREADCRUMB = /^\s*(?:当前位置|您现在的位置|当前位置：|首页\s*[>》>|]|Home\s*[>》>|])/u;
const collapse = (s: string) => s.replace(/\s+/g, " ").trim();
function linkShare($: cheerio.CheerioAPI, el: AnyNode): number {
  const total = collapse($(el).text()).length;
  if (!total) return 0;
  const linked = $(el).find("a").toArray().reduce((sum, a) => sum + collapse($(a).text()).length, 0);
  return linked / total;
}
const LOGO_TEXT = /^\W*(?:site |official |company |home )?logo\W*$/i;
const LOGO_FILE = /^(?:logos?|logo[-_.]\d*|[\w-]*[-_.]logos?)$/i;
function isSiteLogo(src: string, alt: string, title: string): boolean {
  if (LOGO_TEXT.test(alt) || LOGO_TEXT.test(title)) return true;
  const file = src.split(/[?#]/)[0]!.split("/").pop() ?? "";
  return LOGO_FILE.test(file.replace(/\.[a-z0-9]+$/i, ""));
}
function isFurnitureImage($: cheerio.CheerioAPI, img: AnyNode): boolean {
  const node = $(img);
  const src = node.attr("src") ?? "";
  if (isNonArticleImage(src, node.attr("width"), node.attr("height"))) return true;
  return isSiteLogo(src, node.attr("alt") ?? "", node.attr("title") ?? "");
}
function isLeadingChrome($: cheerio.CheerioAPI, el: AnyNode): boolean {
  const node = $(el);
  const text = collapse(node.text());
  if (!text) {
    if (!node.find("img, video, picture").length) return false;
    return node.find("img").toArray().every((img) => isFurnitureImage($, img));
  }
  if (text.length > 160) return false;
  if (linkShare($, el) >= 0.5) return true;
  if (BREADCRUMB.test(text) || LEADING_META.test(text)) return true;
  const first = node.get(0);
  if (first && "tagName" in first && /^(?:ul|ol|dl)$/i.test(String(first.tagName))) {
    const items = node.find("li, dd, dt").toArray().map((li) => collapse($(li).text()));
    if (items.length && items.reduce((sum, t) => sum + t.length, 0) / items.length <= 14) return true;
  }
  return false;
}
export function trimLeadingChrome(html: string): string {
  const $ = cheerio.load(html, null, false);
  let removed = false;
  for (const node of $.root().children().toArray()) {
    if ("tagName" in node && /^h[1-6]$/i.test(String(node.tagName))) {
      const text = collapse($(node).text());
      if (text.length <= 160 && (LEADING_META.test(text) || CREDIT_LINES.some((re) => re.test(text)))) {
        $(node).remove();
        removed = true;
      }
      continue;
    }
    if (!isLeadingChrome($, node)) break;
    $(node).remove();
    removed = true;
  }
  return removed ? $.html() : html;
}
const DISCLAIMER_MARKER = /^(?:免责声明|版权声明|网站声明|法律声明|版权说明)/u;
const CLAUSE_LINE = /^[（(【\[]?\s*(?:[①②③④⑤⑥⑦⑧⑨⑩]|[一二三四五六七八九十]+[、.)）]|\d+[、.)）])\s*/u;
export function trimTrailingChrome(html: string): string {
  const $ = cheerio.load(html, null, false);
  let blocks = $.root().children().toArray();
  let removed = false;
  while (blocks.length > 1) {
    const last = $(blocks[blocks.length - 1]!);
    const text = collapse(last.text());
    const credit = CREDIT_LINES.some((re) => re.test(text));
    if (!credit && (last.find("img, video, picture").length || /[.。!！?？:：]$/.test(text) || !TRAILING_CHROME.some((re) => re.test(text)))) break;
    last.remove();
    blocks = blocks.slice(0, -1);
    removed = true;
  }
  const tail: AnyNode[] = [];
  for (let i = blocks.length - 1; i >= 0; i -= 1) {
    const text = collapse($(blocks[i]!).text());
    if (CREDIT_LINES.some((re) => re.test(text)) || CLAUSE_LINE.test(text)) {
      tail.unshift(blocks[i]!);
      continue;
    }
    break;
  }
  if (tail.length > 1 && tail.some((node) => DISCLAIMER_MARKER.test(collapse($(node).text())))) {
    for (const node of tail) $(node).remove();
    removed = true;
  }
  return removed ? $.html() : html;
}
export function cleanBody(html: string, baseUrl?: string): string {
  return trimLeadingChrome(trimTrailingChrome(sanitizeBody(html, baseUrl)));
}
const OWN_PROXY = /^(?:https?:\/\/[^/?#]+)?\/api\/img-proxy\?/i;
export function unwrapProxyUrl(src: string): string {
  const s = src.trim();
  if (!OWN_PROXY.test(s)) return src;
  const u = new URLSearchParams(s.slice(s.indexOf("?") + 1).replace(/&amp;/g, "&")).get("u");
  return u && /^https?:\/\//i.test(u) ? u : src;
}
function resolveUrl(href: string, base?: string): string {
  if (!href) return href;
  try {
    return new URL(href, base).toString();
  } catch {
    return href;
  }
}
const escHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const BARE_URL = /https?:\/\/[^\s<>"^`{|}　-〿㐀-䶿一-鿿＀-￯぀-ヿ가-힯☀-➿️‍\u{1f300}-\u{1faff}]+/gu;
const TRAILING_PUNCT = /[.,;:!?*'"”’»…、。，；：！？）\]】}」』》]+$/;
const INLINE = /(`[^`\n]+`|\*\*[^*\n]+\*\*|\[[^\]\n]+\]\(https?:\/\/[^)\s]+\))/g;
function balanced(url: string): string {
  let u = url;
  while (u.endsWith(")") && (u.match(/\(/g)?.length ?? 0) < (u.match(/\)/g)?.length ?? 0)) u = u.slice(0, -1);
  return u;
}
function link(href: string, text: string): string {
  return `<a href="${escHtml(href)}" target="_blank" rel="noopener noreferrer nofollow">${escHtml(text)}</a>`;
}
function linkify(text: string): string {
  let out = "";
  let last = 0;
  for (const m of text.matchAll(BARE_URL)) {
    const url = balanced(m[0].replace(TRAILING_PUNCT, ""));
    if (!/^https?:\/\/[^/]+\.[^/]/.test(url)) continue;
    out += escHtml(text.slice(last, m.index)) + link(url, url);
    last = m.index + url.length;
  }
  return out + escHtml(text.slice(last));
}
function inline(text: string): string {
  return text
    .split(INLINE)
    .map((part, i) => { if (i % 2 === 0) return linkify(part); if (part.startsWith("`")) return `<code>${escHtml(part.slice(1, -1))}</code>`; if (part.startsWith("**")) return `<strong>${linkify(part.slice(2, -2))}</strong>`; const m = /^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/.exec(part)!; return link(m[2]!, m[1]!); })
    .join("");
}
const LIST_ITEM = /^[ \t]*([-*+•]|\d+[.)])[ \t]+/;
const ORDERED = /^[ \t]*\d+[.)][ \t]+/;
const QUOTE = /^[ \t]*>[ \t]?/;
const HEADING = /^(#{1,6})[ \t]+(.+)$/;
function block(para: string): string {
  if (para.startsWith("```")) {
    const code = para.replace(/^```[^\n]*\n?/, "").replace(/\n?```$/, "");
    return `<pre><code>${escHtml(code)}</code></pre>`;
  }
  const lines = para.split("\n").filter((l) => l.trim());
  if (lines.length && lines.every((l) => QUOTE.test(l))) return `<blockquote><p>${lines.map((l) => inline(l.replace(QUOTE, ""))).join("<br>")}</p></blockquote>`;
  if (lines.length > 1 && lines.every((l) => LIST_ITEM.test(l))) {
    const tag = ORDERED.test(lines[0]!) ? "ol" : "ul";
    return `<${tag}>${lines.map((l) => `<li>${inline(l.replace(LIST_ITEM, ""))}</li>`).join("")}</${tag}>`;
  }
  const heading = lines.length === 1 ? HEADING.exec(lines[0]!) : null;
  if (heading) {
    const level = Math.min(heading[1]!.length + 1, 6);
    return `<h${level}>${inline(heading[2]!)}</h${level}>`;
  }
  return `<p>${para.split("\n").map(inline).join("<br>")}</p>`;
}
export function textToHtml(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .split(/\n{2,}/)
    .map((para) => para.trim())
    .filter(Boolean)
    .map(block)
    .join("");
}
