import { beijingDate, beijingTime, beijingWeekday } from "@aihot/contracts/time";

export function monthDay(date: string): string {
  return `${Number(date.slice(5, 7))}月${Number(date.slice(8, 10))}日`;
}

export function weekdayShort(date: string): string {
  return beijingWeekday(date).replace("星期", "周");
}

export function relativeTime(iso: string, now = Date.now()): string {
  const t = Date.parse(iso);
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 60) return "刚刚";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} 分钟前`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} 小时前`;
  const d = Math.round(h / 24);
  if (d < 30) return `${d} 天前`;
  const mo = Math.round(d / 30);
  if (mo < 12) return `${mo} 个月前`;
  return `${Math.floor(mo / 12)} 年前`;
}

export function fullDateTime(iso: string): string {
  return `${beijingDate(iso)} ${beijingTime(iso)}`;
}

export function monthDayTime(iso: string): string {
  const time = beijingTime(iso);
  // A Beijing-midnight anchor carries no real clock (day-only or legacy rows), so show the date alone.
  return time === "00:00" ? monthDay(beijingDate(iso)) : `${monthDay(beijingDate(iso))} ${time}`;
}

/**
 * The clock shown for a list slot. A source that printed only a date (precision is YYYY-MM-DD) has no
 * time of day, so text is null instead of a made-up 00:00. When the precision is unknown and the
 * anchor sits exactly at Beijing midnight, the midnight is not a claim about the time of day either
 * (legacy rows land there), so text is null as well. Callers keep the slot's layout but render no
 * clock words, and title still explains why on hover.
 */
export function slotClock(at: string, precision: string | null | undefined): { text: string | null; title?: string } {
  const time = beijingTime(at);
  // Any anchor on Beijing midnight carries no real clock (day-only precision, a full timestamp that
  // still lands on midnight, or legacy rows): render no clock. precision only refines the hover text.
  if (time === "00:00") {
    return { text: null, title: precision?.length === 10 ? "原文只标了日期，没有时刻" : "原文未标注时刻" };
  }
  return { text: time };
}

export function sourceInitial(name: string): string {
  const s = name.replace(/^[^\p{L}\p{N}]+/u, "");
  return (s[0] ?? "A").toUpperCase();
}

export async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    ta.remove();
  }
}
