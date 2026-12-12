// AI生成
// Published dates as list pages, articles and JSON lists print them, read the same on every host.
import { beijingDate, beijingTime } from "@aihot/contracts/time";
import type { SourceRow } from "./types.ts";
export function articleUtcOffset(config: SourceRow["config"]): string | undefined {
  return config.detail?.publishedAtUtcOffset ?? config.publishedAtUtcOffset;
}
const EXPLICIT_ZONE = /\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?\s*(?:[AP]M\s*)?(?:Z|[+-]\d{2}:?\d{2}|GMT|UTC?|[EMP][SD]T|CDT)\b/i;
function calendarDay(y: string | number, mo: string | number, d: string | number): boolean {
  const date = new Date(Date.UTC(Number(y), Number(mo) - 1, Number(d)));
  return date.getUTCFullYear() === Number(y) && date.getUTCMonth() === Number(mo) - 1 && date.getUTCDate() === Number(d);
}
function atOffset(y: string | number, mo: string | number, d: string | number, h: string | number, mi: string | number, s: string | number, utcOffset: string): Date | null {
  if (!calendarDay(y, mo, d) || Number(h) > 23 || Number(mi) > 59 || Number(s) > 59) return null;
  const p = (n: string | number) => String(n).padStart(2, "0");
  const t = Date.parse(`${y}-${p(mo)}-${p(d)}T${p(h)}:${p(mi)}:${p(s)}${utcOffset}`);
  return Number.isFinite(t) ? new Date(t) : null;
}
function normalizePrintedTime(value: string): string {
  return value.replace(
    /(?:(午前|午後)\s*)?(\d{1,2})\s*[時时]\s*(\d{1,2})\s*分(?:\s*(\d{1,2})\s*秒)?/g,
    (match, meridiem: string | undefined, hour: string, minute: string, second: string | undefined, at: number, whole: string) => {
      const h = Number(hour);
      if (h > 23 || Number(minute) > 59 || (second !== undefined && Number(second) > 59)) return match;
      const clock = `${hour}:${minute.padStart(2, "0")}${second === undefined ? "" : `:${second.padStart(2, "0")}`}`;
      if (!meridiem) return clock;
      if (h > 12) return match;
      const hour12 = h === 0 ? 12 : h;
      const gap = /\d$/.test(whole.slice(0, at)) ? " " : "";
      return `${gap}${clock.replace(/^\d+/, String(hour12))} ${meridiem === "午後" ? "PM" : "AM"}`;
    },
  );
}
const CHINESE_MONTHS: Record<string, string> = { 一月: "Jan", 二月: "Feb", 三月: "Mar", 四月: "Apr", 五月: "May", 六月: "Jun", 七月: "Jul", 八月: "Aug", 九月: "Sep", 十月: "Oct", 十一月: "Nov", 十二月: "Dec", };
function normalizeChineseMonth(value: string): string {
  return value.replace(/十一月|十二月|一月|二月|三月|四月|五月|六月|七月|八月|九月|十月/g, (month) => CHINESE_MONTHS[month]!);
}
interface PrintedDate {
  at: Date | null;
  timed: boolean;
}
function parsePrintedDate(value: string | null | undefined, utcOffset: string): PrintedDate {
  const none: PrintedDate = { at: null, timed: false };
  if (!value) return none;
  const v = normalizeChineseMonth(normalizePrintedTime(value.trim())).replace(/(\d),?\s+at\s+(?=\d{1,2}:\d{2})/gi, "$1 ");
  if (!v) return none;
  const compact = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(v);
  if (compact) return { at: atOffset(compact[1]!, compact[2]!, compact[3]!, compact[4]!, compact[5]!, compact[6]!, utcOffset), timed: true };
  const yearFirst = /(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?(?:(?:T|\s*)(\d{1,2}):(\d{2})(?::(\d{2}))?)?/.exec(v);
  const monthFirst = /\b(\d{1,2})\/(\d{1,2})\/(\d{4})(?:(?:T|\s+)(\d{1,2}):(\d{2})(?::(\d{2}))?)?/.exec(v);
  const numericMatch = yearFirst ?? monthFirst;
  const numeric = yearFirst ?? monthFirst?.map((part, i, match) => i === 1 ? match[3]! : i === 2 ? match[1]! : i === 3 ? match[2]! : part);
  if (numeric && !calendarDay(numeric[1]!, numeric[2]!, numeric[3]!)) return none;
  const english = /\b([a-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?[,]?\s+(\d{4})\b/i.exec(v)
    ?? /\b(\d{1,2})\s+([a-z]{3,9})\.?[,]?\s+(\d{2}|\d{4})\b/i.exec(v)?.map((part, i, match) => i === 1 ? match[2]! : i === 2 ? match[1]! : part);
  if (english) {
    if (english[3]!.length === 2) english[3] = String(Number(english[3]) + (Number(english[3]) < 50 ? 2000 : 1900));
    const month = Date.parse(`${english[1]} 1, ${english[3]} 00:00:00 GMT`);
    if (!Number.isFinite(month) || !calendarDay(english[3]!, new Date(month).getUTCMonth() + 1, english[2]!)) return none;
  }
  if (!numeric && !english) return none;
  const text = v.replace(/(\d)(st|nd|rd|th)\b/gi, "$1");
  if (EXPLICIT_ZONE.test(v)) {
    const direct = Date.parse(text);
    if (Number.isFinite(direct)) return { at: new Date(direct), timed: true };
    if (!numeric) return none;
  }
  const m = numeric;
  if (m) {
    const [, y, mo, d, h = "00", mi = "00", s = "00"] = m;
    const after = m[4] === undefined ? "" : v.slice(numericMatch!.index + numericMatch![0].length);
    const meridiem = /^\s*([AP]M)\b/i.exec(after)?.[1]?.toUpperCase();
    if (meridiem && (Number(h) < 1 || Number(h) > 12)) return none;
    const hour = meridiem ? Number(h) % 12 + (meridiem === "PM" ? 12 : 0) : h;
    return { at: atOffset(y!, mo!, d!, hour, mi, s, utcOffset), timed: m[4] !== undefined };
  }
  const en = Date.parse(`${text} GMT`);
  const englishDay = english && !/\d:\d/.test(text) ? Date.parse(`${english[1]} ${english[2]}, ${english[3]} GMT`) : NaN;
  if (!Number.isFinite(en) && !Number.isFinite(englishDay)) return none;
  const utc = new Date(Number.isFinite(en) ? en : englishDay);
  return { at: atOffset(utc.getUTCFullYear(), utc.getUTCMonth() + 1, utc.getUTCDate(), utc.getUTCHours(), utc.getUTCMinutes(), utc.getUTCSeconds(), utcOffset), timed: /\d{1,2}:\d{2}/.test(text.replace(/\([^)]*\)/g, "")), };
}
export function parseLooseDate(value: string | null | undefined, utcOffset = "+08:00"): Date | null {
  return parsePrintedDate(value, utcOffset).at;
}
export function parseFeedDate(value: string | null | undefined, utcOffset?: string): Date | null {
  const v = value?.replace(/星期[一二三四五六日天][,，、]?\s*/, "").replace(/\s+/g, " ").trim();
  if (!v) return null;
  const loose = parseLooseDate(v, utcOffset);
  if (loose) return loose;
  const t = Date.parse(v);
  return Number.isFinite(t) ? new Date(t) : null;
}
export function readFeedDate(value: string | null | undefined, utcOffset = "+08:00"): PublicationDate {
  const v = value?.replace(/星期[一二三四五六日天][,，、]?\s*/, "").replace(/\s+/g, " ").trim();
  if (!v) return { publishedAt: null, publicationTime: null };
  const printed = parsePrintedDate(v, utcOffset);
  if (printed.at) {
    return printed.timed
      ? { publishedAt: printed.at, publicationTime: printed.at.toISOString() }
      : { publishedAt: printed.at, publicationTime: dayAt(printed.at, utcOffset) };
  }
  const t = Date.parse(v);
  return Number.isFinite(t) ? { publishedAt: new Date(t), publicationTime: new Date(t).toISOString() } : { publishedAt: null, publicationTime: null };
}
export interface PublicationDate {
  publishedAt: Date | null;
  publicationTime: string | null;
}
export function readPublicationDate(value: string | null | undefined, utcOffset = "+08:00"): PublicationDate {
  const printed = parsePrintedDate(value, utcOffset);
  if (!printed.at) return { publishedAt: null, publicationTime: null };
  if (printed.timed || /^\d{14}$/.test((value ?? "").trim())) return { publishedAt: printed.at, publicationTime: printed.at.toISOString() };
  return { publishedAt: printed.at, publicationTime: dayAt(printed.at, utcOffset) };
}
export function describePublicationTime(at: Date | null, source: string | null | undefined): string {
  if (!at) return "未知";
  if (!source) return `${beijingDate(at)} ${beijingTime(at)}（历史记录，原始精度未知）`;
  if (/^\d{4}-\d{2}-\d{2}$/.test(source)) return `${source}（原文仅有日期，时刻未知）`;
  return `${beijingDate(at)} ${beijingTime(at)}（北京时间）`;
}
const RELATIVE_UNITS: Record<string, number> = { 秒: 1e3, 分钟: 60e3, 分: 60e3, 小时: 3600e3, 天: 86400e3, second: 1e3, minute: 60e3, min: 60e3, m: 60e3, hour: 3600e3, hr: 3600e3, h: 3600e3, day: 86400e3, d: 86400e3 };
const DAYS_BACK: Record<string, number> = { 今天: 0, 昨天: 1, 前天: 2, yesterday: 1 };
function dayAt(at: Date, utcOffset: string): string {
  const offsetMs = Date.UTC(2000, 0, 1) - atOffset(2000, 1, 1, 0, 0, 0, utcOffset)!.getTime();
  return new Date(at.getTime() + offsetMs).toISOString().slice(0, 10);
}
export function readRelativeDate(value: string | null | undefined, now: Date, utcOffset = "+08:00"): PublicationDate {
  const v = collapse(value).replace(/^(?:[^·]+·\s*|·\s+)/, "");
  const none = { publishedAt: null, publicationTime: null };
  if (!v) return none;
  const dayTime = /^(今天|昨天|前天)\s*(\d{1,2}):(\d{2})$/.exec(v);
  if (dayTime) {
    const day = dayAt(new Date(now.getTime() - DAYS_BACK[dayTime[1]!]! * 86400e3), utcOffset);
    const at = atOffset(day.slice(0, 4), day.slice(5, 7), day.slice(8, 10), dayTime[2]!, dayTime[3]!, 0, utcOffset);
    return at ? { publishedAt: at, publicationTime: at.toISOString() } : none;
  }
  let ms: number | null = null;
  let unitMs = 0;
  if (/^(刚刚|just now)$/i.test(v)) ms = 0;
  else if (/^(昨天|前天|yesterday)$/i.test(v)) [ms, unitMs] = [DAYS_BACK[v.toLowerCase()]! * 86400e3, 86400e3];
  else {
    const m = /^(\d{1,3})\s*(秒|分钟|分|小时|天)前$/.exec(v) ?? /^(\d{1,3})\s*(?:(second|minute|min|hour|hr|day)s?|(m|h|d))\s+ago$/i.exec(v);
    const name = (m?.[2] ?? m?.[3])?.toLowerCase();
    if (m && name) [ms, unitMs] = [Number(m[1]) * RELATIVE_UNITS[name]!, RELATIVE_UNITS[name]!];
  }
  if (ms === null) return none;
  const at = new Date(now.getTime() - ms);
  if (unitMs < 86400e3) return { publishedAt: at, publicationTime: at.toISOString() };
  const day = dayAt(at, utcOffset);
  return { publishedAt: atOffset(day.slice(0, 4), day.slice(5, 7), day.slice(8, 10), 0, 0, 0, utcOffset), publicationTime: day };
}
const collapse = (v: string | null | undefined) => (v ?? "").replace(/\s+/g, " ").trim();
