import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import type { ReportKind, ReportLatestPage, ReportNavigationEntry } from "@aihot/contracts/site";
import { beijingDate, isoWeekRange } from "@aihot/contracts/time";
import { REPORTS, SITE, subjectAfter } from "@aihot/site";
import { RELEASE } from "@aihot/industry/taxonomy";
import { BarButton, PhoneBar, type BackTarget } from "../components/shell";
import { OutlineSheet, type OutlineEntry } from "../components/ui/overlays";
import { IconList } from "../components/icons";
import { issueNumber, periodGrid, type PeriodCell } from "../lib/insights";
import { KindSwitch, ReportArchive, ReportPhoneNav } from "./report/ReportPaper";
export { issueNumber, periodGrid };
export type { PeriodCell };

export const KINDS: ReportKind[] = ["weekly", "monthly"];
export const KIND_PATH: Record<ReportKind, string> = { weekly: "/weekly", monthly: "/monthly" };
export const KIND_LABEL: Record<ReportKind, string> = { weekly: "周报", monthly: "月报" };

export function kindFromPath(pathname: string): ReportKind {
  if (pathname.startsWith("/monthly")) return "monthly";
  return "weekly";
}

export const feedLink = (kind: ReportKind) => ({ tagName: "link", rel: "alternate", type: "application/rss+xml", title: `${SITE.name} ${KIND_LABEL[kind]}`, href: `/feed/${kind}.xml` }) as const;

export function reportPath(kind: ReportKind, key: string): string {
  return `${KIND_PATH[kind]}/${key}`;
}

const { measure, noun } = REPORTS.entry;
export const ENTRIES_UNIT = `${measure}${noun}`;

export function headline(kind: ReportKind, key: string, count: number): string {
  if (kind === "weekly") return subjectAfter(`本周的 ${count} ${measure}`, noun);
  return subjectAfter(`${Number(key.slice(5, 7))} 月的 ${count} ${measure}`, noun);
}

export function shortDay(iso: string): string {
  return beijingDate(iso).slice(5).replace("-", ".");
}

export interface ArchiveGroup {
  id: string;
  label: string;
  entries: Array<ReportNavigationEntry & { short: string }>;
}

/**
 * The archive column: days grouped by month, weeks by the month their Monday falls in ("第2周"),
 * months by year. Newest first, as the index comes.
 */
export function archiveGroups(kind: ReportKind, index: ReportNavigationEntry[]): ArchiveGroup[] {
  const groups: ArchiveGroup[] = [];
  const push = (id: string, label: string, e: ReportNavigationEntry & { short: string }) => {
    const g = groups[groups.length - 1];
    if (g && g.id === id) g.entries.push(e);
    else groups.push({ id, label, entries: [e] });
  };
  if (kind === "weekly") {
    const byMonth = new Map<string, string[]>();
    for (const e of index) {
      const m = isoWeekRange(e.key)!.start.slice(0, 7);
      byMonth.set(m, [...(byMonth.get(m) ?? []), e.key]);
    }
    for (const e of index) {
      const m = isoWeekRange(e.key)!.start.slice(0, 7);
      const weeks = [...byMonth.get(m)!].sort();
      push(m, `${m.slice(0, 4)} 年 ${Number(m.slice(5))} 月`, { ...e, short: `第${weeks.indexOf(e.key) + 1}周` });
    }
    return groups;
  }
  for (const e of index) {
    push(e.key.slice(0, 4), `${e.key.slice(0, 4)} 年`, { ...e, short: `${Number(e.key.slice(5, 7))} 月` });
  }
  return groups;
}

export function archiveMark(kind: ReportKind, key: string): { big: string; small: string | null } {
  if (kind === "weekly") {
    const { start } = isoWeekRange(key)!;
    return { big: key.slice(6), small: `${Number(start.slice(5, 7))}.${Number(start.slice(8, 10))} 起` };
  }
  return { big: key.slice(5, 7), small: null };
}

export function chipLabel(kind: ReportKind, key: string, index: ReportNavigationEntry[], _today: string): string {
  if (kind === "monthly") return `${Number(key.slice(5, 7))} 月`;
  const group = archiveGroups("weekly", index).find((g) => g.entries.some((e) => e.key === key));
  const entry = group?.entries.find((e) => e.key === key);
  return group && entry ? `${Number(group.id.slice(5))}月${entry.short}` : key;
}

export function dateMark(kind: ReportKind, key: string): { figure: string; top: string; bottom: string } {
  if (kind === "weekly") {
    const { start, end } = isoWeekRange(key)!;
    return { figure: key.slice(6), top: `${key.slice(0, 4)} 年第 ${Number(key.slice(6))} 周`, bottom: `${start.slice(5).replace("-", ".")} — ${end.slice(5).replace("-", ".")}` };
  }
  return { figure: key.slice(5, 7), top: `${key.slice(0, 4)} 年`, bottom: `${Number(key.slice(5, 7))} 月` };
}

export const EDITION: Record<ReportKind, string> = { weekly: "每周一出刊", monthly: "每月 1 日出刊" };

/**
 * The masthead's figures, in the order a reader wants them, in the site's words (REPORTS). Releases of the
 * pack's headline launch kind (RELEASE, "个新模型" for AI) count only where the pack has one; zero is left out.
 */
const UNITS = REPORTS.metricUnits;
const METRICS: Array<[key: string, unit: string]> = [
  ["totalEvents", ENTRIES_UNIT],
  ["totalStories", ENTRIES_UNIT],
  ["sourcesCount", UNITS.sourcesCount],
  ["firstPartyEvents", UNITS.firstPartyEvents],
  ...(RELEASE ? [["modelsReleased", RELEASE.unit] as [string, string]] : []),
  ["selectedCount", UNITS.selectedCount],
  ["reportsCovered", UNITS.reportsCovered],
];
export function metricItems(metrics: Record<string, number>): Array<{ value: number; unit: string }> {
  return METRICS.filter(([k]) => typeof metrics[k] === "number" && (k !== "modelsReleased" || metrics[k]! > 0)).map(([k, unit]) => ({ value: metrics[k]!, unit }));
}

export function neighbourLabel(kind: ReportKind, key: string, direction: "prev" | "next"): string {
  const which = direction === "prev" ? "上一期" : "下一期";
  return kind === "weekly" ? `${which} · 第 ${Number(key.slice(6))} 周` : `${which} · ${Number(key.slice(5, 7))} 月`;
}

export function dateLine(kind: ReportKind, key: string): string {
  const m = dateMark(kind, key);
  return kind === "weekly" ? `${m.top} · ${m.bottom}` : `${m.top} ${m.bottom}`;
}

export const MOTTO: Record<ReportKind, string> = { weekly: `${REPORTS.motto} · 每周综述`, monthly: `${REPORTS.motto} · 每月盘点` };


/**
 * Report pages sit beside their own archive column (desktop), flush against the site sidebar. Phones get
 * a bar with the kind switch and the issue's outline (本期目录), the recent issues under it; a page below
 * the reports (the archive) gets a bar leading back instead. The paper is centred beside the archive, on
 * a faintly toned paper in the light theme, up to 1160px.
 */
export function ReportLayout({ kind, index, current, today, outline = [], back, title, children }: {
  kind: ReportKind;
  index: ReportNavigationEntry[];
  current: string | null;
  today: string;
  outline?: OutlineEntry[];
  back?: BackTarget;
  title?: string;
  children: ReactNode;
}) {
  const [outlineOpen, setOutlineOpen] = useState(false);
  return (
    <div className="report-shell lg:-mx-7 lg:-mb-[72px] lg:-mt-6 lg:flex lg:min-h-dvh"><ReportArchive kind={kind} index={index} current={current} /><div className="min-w-0 flex-1 pb-6 lg:flex lg:flex-col lg:items-center lg:px-10 lg:pb-16 lg:pt-9">{back ? (
          <PhoneBar back={back} title={title} />
        ) : (
          <><PhoneBar center={<KindSwitch kind={kind} phone />} actions={
                outline.length > 0 && (
                  <BarButton label="本期目录" onClick={() => setOutlineOpen(true)}>
                    <IconList size={21} />
                  </BarButton>
                )
              } /><ReportPhoneNav kind={kind} index={index} current={current} today={today} />{outline.length > 0 && <OutlineSheet title="本期目录" open={outlineOpen} onClose={() => setOutlineOpen(false)} outline={outline} />}</>
        )}<div className="w-full lg:max-w-[1160px]">{children}</div></div></div>
  );
}

const SHELF_KINDS: ReportKind[] = ["weekly", "monthly"];

function ShelfTile({ kind, page }: { kind: ReportKind; page: ReportLatestPage | null }) {
  const report = page?.report ?? null;
  const label = KIND_LABEL[kind];
  const meta = [report?.issueNumber != null ? `第 ${report.issueNumber} 期` : null, report?.readingMinutes ? `${report.readingMinutes} 分钟` : null].filter((m): m is string => m !== null);
  return (
    <Link viewTransition to={KIND_PATH[kind]} className="group block border-b border-line-soft px-1 py-4 transition-colors last:border-b-0 sm:border-b-0 sm:px-5 sm:py-4">
      <span className="flex items-baseline gap-1.5 text-[12px] text-ink-4">
        <span className="font-semibold text-ink">{label}</span>
        {meta.length > 0 ? <span className="num">{meta.join(" · ")}</span> : null}
      </span>
      <span className="mt-1 block text-[14px] font-semibold leading-[1.6] text-ink transition-colors group-hover:text-accent">{report?.title ?? "第一期发布后出现在这里"}</span>
      <span className="mt-0.5 block truncate text-[12.5px] leading-[1.6] text-ink-3">{REPORTS.descriptions[kind]}</span>
    </Link>
  );
}

/**
 * 政策解读页的「本期报告」刊头带：周报、月报各一格，给出最新一期的期号、标题与栏目导语。
 * 数据来自 /api/site/reports/{kind}/latest-page；某一刊尚未出刊（page 为 null 或 report 为空）时，
 * 仍保留入口与导语，只是不显示期号。
 */
export function ReportShelf({ weekly, monthly }: { weekly: ReportLatestPage | null; monthly: ReportLatestPage | null }) {
  const pages: Record<ReportKind, ReportLatestPage | null> = { weekly, monthly };
  return (
    <section aria-labelledby="report-shelf-title" className="mb-6">
      <div className="flex items-baseline justify-between gap-3 border-b border-line-soft pb-2">
        <h2 id="report-shelf-title" className="section-title">本期报告</h2>
        <span className="text-[12px] text-ink-4">每周综合回顾 · 每月盘点</span>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 sm:divide-x sm:divide-line-soft">
        {SHELF_KINDS.map((kind) => (
          <ShelfTile key={kind} kind={kind} page={pages[kind]} />
        ))}
      </div>
    </section>
  );
}
