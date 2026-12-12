// AI生成
export function collapseWhitespace(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}
export function truncate(s: string, max: number, ellipsis = "…"): string {
  const chars = [...s];
  if (chars.length <= max) return s;
  return chars.slice(0, Math.max(0, max - ellipsis.length)).join("").trimEnd() + ellipsis;
}
export function stripTagMarkup(html: string, replacement = " "): string {
  let out = "";
  let at = 0;
  while (at < html.length) {
    const start = html.indexOf("<", at);
    if (start < 0) return out + html.slice(at);
    out += html.slice(at, start);
    const firstEnd = html.indexOf(">", start + 1);
    if (firstEnd < 0) return out + html.slice(start);
    let end = firstEnd;
    if (/^<\/?[a-z]/i.test(html.slice(start, start + 3))) {
      let quote = "";
      let tagName = true;
      let attributeName = false;
      let value: "none" | "start" | "unquoted" = "none";
      let i = start + 1;
      for (; i < html.length; i += 1) {
        const char = html[i]!;
        if (quote) {
          if (char === quote) quote = "";
        } else if (char === ">") {
          end = i;
          break;
        } else if (value === "unquoted") {
          if (/[\t\n\f\r ]/.test(char)) value = "none";
        } else if (value === "start") {
          if (/[\t\n\f\r ]/.test(char)) continue;
          value = "none";
          if (char === '"' || char === "'") quote = char;
          else value = "unquoted";
        } else if (tagName) {
          if (/[\t\n\f\r ]/.test(char)) tagName = false;
          else if (char === "/") continue;
          else if (char === "=") {
            tagName = false;
            attributeName = true;
          }
        } else if (char === "=") {
          if (attributeName) {
            attributeName = false;
            value = "start";
          } else {
            attributeName = true;
          }
        } else if (!/[\t\n\f\r ]/.test(char)) {
          attributeName = true;
        }
      }
      if (i === html.length) return out + replacement;
    }
    out += end === start + 1 ? "<>" : replacement;
    at = end + 1;
  }
  return out;
}
export function stripTags(html: string): string {
  const text = html
    .replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h[1-6]|blockquote|pre|tr)>/gi, "\n");
  return collapseWhitespace(
    stripTagMarkup(text)
      .replace(/&nbsp;/g, " ")
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#39;|&apos;/g, "'"),
  );
}
export function escapeXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");
}
export function cjkRatio(s: string): number {
  const letters = s.match(/[\p{L}]/gu) ?? [];
  if (letters.length === 0) return 0;
  const cjk = s.match(/[㐀-鿿豈-﫿]/g) ?? [];
  return cjk.length / letters.length;
}
export function guessLanguage(s: string): "zh" | "en" | "other" {
  const ratio = cjkRatio(s);
  if (ratio > 0.3) return "zh";
  if (/[a-z]/i.test(s)) return "en";
  return "other";
}
// AI生成
// Video watch/share/embed addresses name players, whose controls and recommendations are not articles.
export function isVideoPageUrl(input: string): boolean {
  let url: URL;
  try { url = new URL(input); } catch { return false; }
  if (!/^https?:$/.test(url.protocol)) return false;
  const host = url.hostname.toLowerCase();
  if (/^(?:www\.|m\.)?youtube\.com$/.test(host)) {
    return (/^\/watch\/?$/.test(url.pathname) && !!url.searchParams.get("v")) || /^\/(?:shorts|embed|v)\/[^/]+\/?$/.test(url.pathname);
  }
  if (host === "youtu.be") return /^\/[^/]+\/?$/.test(url.pathname);
  if (host === "vimeo.com" || host === "www.vimeo.com") return /^\/\d+(?:\/[a-zA-Z0-9]+)?\/?$/.test(url.pathname);
  return host === "player.vimeo.com" && /^\/video\/\d+\/?$/.test(url.pathname);
}
// AI生成
// The document a report names (《…》 file names, 文号): the strongest available identity key for
// policy reporting, where wording drifts but the document stays the same. Used by grouping
// (events/group.ts) to recall same-document candidates and by the recent-focus list
// (publication/recent-focus.ts) to seat one event once.
const DOCUMENT_RE = /[《「]\s*([^》」]{2,80}?)\s*[》」]/g;
const DOC_NO_RE = /[\u4e00-\u9fa5]{1,12}[〔\[（(]\s*\d{4}\s*[〕\]）)]\s*\d{1,4}\s*号/g;
/** 刊物与报纸名称：出现在《》里但不是文件，不能作为文件键。 */
const DOCUMENT_KEY_STOPWORDS = new Set([
  "求是", "人民日报", "新华社", "光明日报", "经济日报", "中国教育报",
  "法治日报", "解放军报", "中国青年报", "新华每日电讯",
]);
export function normalizeDocumentKey(raw: string): string {
  return raw.replace(/[\s"“”'‘’·、,，。]/g, "");
}
export function documentKeys(...texts: Array<string | null | undefined>): string[] {
  const keys = new Set<string>();
  for (const text of texts) {
    if (!text) continue;
    for (const m of text.matchAll(DOCUMENT_RE)) {
      const key = normalizeDocumentKey(m[1]);
      if (key.length >= 2 && !DOCUMENT_KEY_STOPWORDS.has(key)) keys.add(key);
    }
    for (const m of text.matchAll(DOC_NO_RE)) {
      const key = normalizeDocumentKey(m[0]);
      if (key.length >= 4) keys.add(key);
    }
  }
  return [...keys];
}
// AI生成
// Opaque cursors: prefix + base64url(JSON). Bound to the query that produced them via a hash.
export class InvalidCursorError extends Error {}
export function encodeCursor(prefix: string, payload: Record<string, unknown>): string {
  return `${prefix}.${Buffer.from(JSON.stringify(payload)).toString("base64url")}`;
}
export function decodeCursor<T extends Record<string, unknown>>(prefix: string, cursor: string): T {
  if (!cursor.startsWith(`${prefix}.`)) throw new InvalidCursorError("unknown cursor format");
  try {
    const json = Buffer.from(cursor.slice(prefix.length + 1), "base64url").toString("utf8");
    const value = JSON.parse(json);
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("not an object");
    return value as T;
  } catch {
    throw new InvalidCursorError("malformed cursor");
  }
}
export function queryBinding(query: unknown): string {
  return shortHash(stableJson(query), 12);
}
import { shortHash, stableJson } from "./ids.ts";
