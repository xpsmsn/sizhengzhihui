// AI生成
// Weekly and monthly reports. Windows are Beijing calendar based and written into the report;
// missed schedule points are caught up; regeneration creates a revision. What every issue carries is
// decided by rule: the selected reports of its period; a model only writes its overview and
// introductions, from the brief in the industry pack (industry/prompts/report-period*.md).
export const REPORT_VERSION = promptVersion("report-period", "report-period-sections", "report-period-no-sections");
type ReportKind = "weekly" | "monthly";
async function savedReport(kind: ReportKind, key: string) {
  const [row] = await sql<{ entries: number }[]>`
    SELECT coalesce(jsonb_array_length(content->'storyOrder'), 0) AS entries
    FROM reports WHERE kind = ${kind} AND key = ${key}`;
  return row;
}
async function saveReport(kind: ReportKind, key: string, start: Date, end: Date, content: Record<string, unknown>, reason: string | undefined, model: string | null, receiptIds: number[]): Promise<boolean> {
  return sql.begin(async (tx) => {
    const insert = async () => (await tx`INSERT INTO reports (kind, key, window_start, window_end, content, generated_at, model, origin)
      VALUES (${kind}, ${key}, ${start}, ${end}, ${tx.json(content as never)}, now(), ${model}, 'model') ON CONFLICT (kind, key) DO NOTHING`).count > 0;
    let written: boolean;
    if (reason === undefined) written = await insert();
    else {
      const [existing] = await tx<{ id: number; revision: number; content: unknown; generated_at: Date }[]>`
        SELECT id, revision, content, generated_at FROM reports WHERE kind = ${kind} AND key = ${key} FOR UPDATE`;
      if (existing) {
        await tx`INSERT INTO report_revisions (report_id, revision, content, generated_at, reason)
                 VALUES (${existing.id}, ${existing.revision}, ${tx.json(existing.content as never)}, ${existing.generated_at}, ${reason}) ON CONFLICT DO NOTHING`;
        await tx`UPDATE reports SET content = ${tx.json(content as never)}, window_start = ${start}, window_end = ${end}, generated_at = now(),
                   model = ${model}, revision = revision + 1, origin = 'model', updated_at = now() WHERE id = ${existing.id}`;
        written = true;
      } else written = await insert();
    }
    if (written) await emit("reportsChanged", { reason: `${kind} ${key} published` }, tx);
    for (const id of receiptIds) await completeReceipt(tx, id);
    return written;
  });
}
const PERIOD_EVENTS = { weekly: 20, monthly: 30 } as const;
const INTRO_EVENTS = 3;
const OVERVIEW_CHARS = { weekly: 240, monthly: 340 } as const;
const INTRO_CHARS = 90;
const BRIEF = {
  weekly: { kindName: "周报", span: "一周", sentences: "三句话", chars: "160" },
  monthly: { kindName: "月报", span: "个月", sentences: "三到四句话", chars: "240" },
} as const;
export const PeriodSchema = z.object({ overview: z.string().max(1500).catch(""), sections: z.record(z.string(), z.string().max(600)).catch({}), });
export function periodPrompt(kind: "weekly" | "monthly", startDate: string, endDateInclusive: string, groups: Array<{ label: string; items: Candidate[] }>) {
  const list = groups.map((g) => [`【${g.label}】`, ...g.items.map((e) => `- ${e.title}｜${e.summary.slice(0, 140)}`)].join("\n")).join("\n");
  const introduced = groups.filter((g) => g.items.length >= INTRO_EVENTS).map((g) => g.label);
  return {
    system: promptText("report-period", {
      ...BRIEF[kind],
      sections: introduced.length ? promptText("report-period-sections", { columns: introduced.map((l) => `「${l}」`).join("") }) : promptText("report-period-no-sections"),
      sectionsExample: introduced.length ? `{"${introduced[0]}": "..."}` : "{}",
    }),
    user: `本期：${startDate} 至 ${endDateInclusive}\n${list}`,
  };
}
const COMPANY_NAMES = Object.values(ENTITIES).map((e) => [e.name, ...e.aliases, ...(e.otherNames ?? [])].map((n) => n.toLowerCase()));
const PLAIN = new Set([...PLAIN_TERMS, SITE.name.toLowerCase()]);
export function grounded(text: string, corpus: string): boolean {
  const known = corpus.toLowerCase();
  const companies = COMPANY_NAMES.filter((names) => names.some((n) => known.includes(n)));
  const named = (word: string) => PLAIN.has(word) || known.includes(word) || companies.some((names) => names.includes(word));
  const words = (text.match(/[A-Za-z][A-Za-z0-9.+-]*/g) ?? []).map((w) => w.replace(/[.+-]+$/, "")).filter((w) => /[A-Z0-9]/.test(w));
  const figures = (text.match(/\d+(?:\.\d+)?%?/g) ?? []).filter((f) => f.length >= 3 || /[.%]/.test(f));
  const lower = text.toLowerCase();
  const mentioned = COMPANY_NAMES.filter((names) => names.some((n) => /\p{Script=Han}/u.test(n) && lower.includes(n)));
  return words.every((w) => named(w.toLowerCase())) && figures.every((f) => known.includes(f)) && mentioned.every((names) => companies.includes(names));
}
export function fitted(text: string, max: number): string | null {
  let out = "";
  for (const sentence of text.trim().match(/[^。！？]+(?:[。！？]+[」”’）]*|$)/g) ?? []) {
    if ([...out + sentence].length > max) break;
    out += sentence;
  }
  return out.trim() || null;
}
async function composePeriod(kind: "weekly" | "monthly", key: string, startDate: string, endDateInclusive: string, reason: string | undefined) {
  const previous = await savedReport(kind, key);
  if (previous && reason === undefined) return { key, entries: previous.entries };
  const start = beijingAt(addDays(startDate, -1), EDITION_TIMES.cutoff);
  const end = beijingAt(endDateInclusive, EDITION_TIMES.cutoff);
  const selected = await candidates(start, end);
  const top = selected.slice(0, PERIOD_EVENTS[kind]);
  if (!top.length) return null;
  const issues = Math.round((end.getTime() - start.getTime()) / 86_400_000);
  const groups = SECTION_ORDER
    .map((label) => ({ label, items: top.filter((e) => sectionOf(e.category) === label) }))
    .filter((g) => g.items.length > 0);
  const corpus = [`${startDate} ${endDateInclusive}`, ...top.map((e) => `${e.title} ${e.summary}`)].join("\n");
  const model = await modelFor("report");
  let written: z.infer<typeof PeriodSchema> = { overview: "", sections: {} };
  let receiptId: number | null = null;
  try {
    const res = await chatJson({
      model, purpose: `report_${kind}`, subject: `report:${kind}:${key}`, promptVersion: REPORT_VERSION,
      ...periodPrompt(kind, startDate, endDateInclusive, groups), schema: PeriodSchema, temperature: 0.3, maxTokens: 2500,
    });
    written = res.data;
    receiptId = res.receiptId;
  } catch (error) {
    if (shutdownSignal.signal.aborted) throw error;
    console.error(JSON.stringify({ level: "warn", msg: "period writer failed; the issue goes out with its plain overview", report: `${kind}:${key}`, error: logError(error) }));
  }
  const usable = (text: string | undefined, max: number) => { const fit = fitted(text ?? "", max); return fit && grounded(fit, corpus) ? fit : null; };
  const overview = usable(written.overview, OVERVIEW_CHARS[kind]);
  const intro = (g: { label: string; items: Candidate[] }) => g.items.length >= INTRO_EVENTS ? usable(written.sections[g.label], INTRO_CHARS) : null;
  const [lead] = top as [Candidate, ...Candidate[]];
  const content = {
    kind,
    title: kind === "weekly" ? `${SITE.name} 周报 · ${key}` : `${SITE.name} 月报 · ${key}`,
    ...(kind === "weekly" ? { isoLabel: key } : { monthLabel: key }),
    periodStart: startDate,
    periodEnd: endDateInclusive,
    headline: lead.title,
    leadItemId: lead.itemId,
    highlights: top.slice(1, 4).map((e) => e.itemId),
    overview,
    themes: groups.map((g) => ({ heading: g.label, summary: intro(g), storyRefs: g.items.map(({ category: _c, factKey: _f, ...e }) => e) })),
    storyOrder: top.map((e) => e.itemId),
    metrics: { totalStories: top.length, selectedCount: selected.length, reportsCovered: issues },
    generator: { version: REPORT_VERSION, model, written: overview !== null },
  };
  await saveReport(kind, key, start, end, content, reason, model, receiptId === null ? [] : [receiptId]);
  return { key, entries: top.length };
}
export async function composeWeekly(label: string, reason?: string) {
  const range = isoWeekRange(label);
  if (!range) throw new Error(`bad week label ${label}`);
  return composePeriod("weekly", label, range.start, range.end, reason);
}
export async function composeMonthly(label: string, reason?: string) {
  const range = monthRange(label);
  if (!range) throw new Error(`bad month label ${label}`);
  return composePeriod("monthly", label, range.start, range.end, reason);
}
export function dueWeekly(now = new Date()): string {
  const today = beijingDate(now);
  const dow = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7;
  const due = dow > 0 || beijingTime(now) >= EDITION_TIMES.weekly;
  return isoWeekLabel(addDays(today, -dow - (due ? 7 : 14)));
}
export function dueMonthly(now = new Date()): string {
  const [y, m, d] = beijingDate(now).split("-").map(Number) as [number, number, number];
  const due = d > 1 || beijingTime(now) >= EDITION_TIMES.monthly;
  const back = due ? 1 : 2;
  const month = (y * 12 + (m - 1) - back);
  return `${Math.floor(month / 12)}-${String((month % 12) + 1).padStart(2, "0")}`;
}
const nextWeek = (label: string) => isoWeekLabel(addDays(isoWeekRange(label)!.start, 7));
const nextMonth = (label: string) => { const [y, m] = label.split("-").map(Number) as [number, number]; return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`; };
export async function composeDueReports(now = new Date(), limit = 8): Promise<{ generated: string[]; failed: string[] }> {
  const generated: string[] = [];
  const failed: string[] = [];
  const kinds: Array<{ kind: ReportKind; due: string; next: (k: string) => string; compose: (k: string) => Promise<unknown> }> = [
    { kind: "weekly", due: dueWeekly(now), next: nextWeek, compose: composeWeekly },
    { kind: "monthly", due: dueMonthly(now), next: nextMonth, compose: composeMonthly },
  ];
  kinds: for (const k of kinds) {
    const have = new Set((await sql<{ key: string }[]>`SELECT key FROM reports WHERE kind = ${k.kind}`).map((r) => r.key));
    const first = [...have].sort()[0] ?? k.due;
    for (let key = first; key <= k.due; key = k.next(key)) {
      if (have.has(key)) continue;
      if (shutdownSignal.signal.aborted || generated.length >= limit) break kinds;
      try {
        const res = await k.compose(key);
        if (res) generated.push(`${k.kind}:${key}`);
      } catch (error) {
        failed.push(`${k.kind}:${key}`);
        console.error(JSON.stringify({ level: "error", msg: "report failed", report: `${k.kind}:${key}`, error: logError(error) }));
      }
    }
  }
  if (failed.length) throw new Error(`reports: ${failed.join(", ")} failed${generated.length ? `; ${generated.join(", ")} written` : ""}`);
  return { generated, failed };
}
// AI生成
// A classification correction moves the same frozen entry; it never composes another issue or pays
// a writer. The override, publication, report revisions and audit commit in the caller's transaction.
interface Entry { itemId: string; firstParty?: boolean; role?: string; [key: string]: unknown }
interface Group { heading?: string; summary?: unknown; storyRefs?: Entry[]; [key: string]: unknown }
interface Content { themes?: Group[]; metrics?: Record<string, number>; [key: string]: unknown }
export async function correctReportClassification(tx: Tx, articleId: string, reason: string): Promise<boolean> {
  const [item] = await tx<{ category: string | null }[]>`SELECT category FROM publications WHERE article_id=${articleId}`;
  if (!item?.category) return false;
  const reports = await tx<{ id: number; kind: string; content: Content; revision: number; generated_at: Date }[]>`
    SELECT id,kind,content,revision,generated_at FROM reports
    WHERE content @> ${tx.json({ themes: [{ storyRefs: [{ itemId: articleId }] }] })}
    ORDER BY id FOR UPDATE`;
  let changed = false;
  for (const report of reports) {
    const content = structuredClone(report.content);
    const groups = content.themes ?? [];
    const from = groups.find(g => g.storyRefs?.some(e => e.itemId === articleId));
    if (!from || !SECTION_ORDER.includes(from.heading ?? "")) continue;
    const label = sectionOf(item.category);
    if (from.heading !== label) {
      const moving = from.storyRefs!.filter(e => e.itemId === articleId);
      from.storyRefs = from.storyRefs!.filter(e => e.itemId !== articleId);
      let target = groups.find(g => g.heading === label);
      if (!target) { target = { heading: label, storyRefs: [] }; groups.push(target); }
      target.storyRefs!.push(...moving);
      from.summary = null; target.summary = null;
    }
    const arranged = groups.filter(g => g.storyRefs?.length).sort((a, b) => SECTION_ORDER.indexOf(a.heading!) - SECTION_ORDER.indexOf(b.heading!));
    content.themes = arranged;
    if (JSON.stringify(content) === JSON.stringify(report.content)) continue;
    await tx`INSERT INTO report_revisions (report_id,revision,content,generated_at,reason)
      VALUES (${report.id},${report.revision},${tx.json(report.content as never)},${report.generated_at},${`classification ${articleId}: ${reason}`})`;
    await tx`UPDATE reports SET content=${tx.json(content as never)},revision=revision+1,updated_at=now() WHERE id=${report.id}`;
    changed = true;
  }
  if (changed) await emit("reportsChanged", { reason: `report classification ${articleId}` }, tx);
  return changed;
}
// AI生成
// What a period report carries. A period carries its selected reports: public, not backfill, attributed
// by the later of arrival and release, and not released long after they happened. Sections are the
// industry pack's (industry/taxonomy.ts CATEGORIES).
export const SECTION_OF: Record<string, string> = Object.fromEntries(CATEGORIES.map((c) => [c.key, c.section]));
export const SECTION_ORDER: readonly string[] = [...new Set(CATEGORIES.map((c) => c.section))];
const DEFAULT_SECTION = SECTION_OF.industry ?? SECTION_ORDER.at(-1)!;
export const sectionOf = (category: string | null) => SECTION_OF[category ?? ""] ?? DEFAULT_SECTION;
export interface ReportEntry {
  itemId: string;
  factId: string | null;
  storyPublicId: string | null;
  title: string;
  summary: string;
  sourceName: string;
  sourceUrl: string;
  sourceId: string;
  firstParty: boolean;
  role: string;
  score: number | null;
  publishedAt: string;
}
export interface Candidate extends ReportEntry {
  category: string | null;
  factKey: string;
}
type ReportRow = RepresentativeIdentity & { id: string; title: string; summary: string | null; url: string; category: string | null; tags: string[]; score: number | null; first_party: boolean; body_mode: "full" | "summary"; timeline_at: Date; source_id: string; source_name: string; source_kind: string; fact_id: number | null; fact_public_id: string | null; story_id: number | null; story_public_id: string | null; };
const REPORT_FIELDS = sql`p.article_id AS id, p.title, p.summary, p.url, p.category, p.tags, p.score, (s.tier = 'T1') AS first_party, p.body_mode, p.timeline_at,
  ${REPRESENTATIVE_COLUMNS}, s.id AS source_id, s.name AS source_name, s.kind AS source_kind,
  f.id AS fact_id, f.public_id AS fact_public_id, st.id AS story_id, st.public_id::text AS story_public_id`;
export async function periodReports(start: Date, end: Date): Promise<ReportRow[]> {
  return sql.begin("isolation level read committed", async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtext('report_candidates'))`;
    return tx<ReportRow[]>`
      SELECT ${REPORT_FIELDS}
      FROM publications p JOIN sources s ON s.id = p.source_id
      LEFT JOIN facts f ON f.id = p.fact_id AND ${ownFactEvidenceCondition()}
      LEFT JOIN stories st ON st.id = f.story_id
      -- Attribute each item by the later of arrival and release; either range can use its index.
      WHERE p.visibility = 'public' AND p.selected AND NOT p.backfill
        AND (
          (p.visible_after <= p.timeline_at AND p.timeline_at >= ${start} AND p.timeline_at < ${end})
          OR (p.visible_after > p.timeline_at AND p.visible_after >= ${start} AND p.visible_after < ${end})
        )
        AND p.timeline_at >= ${start}::timestamptz - interval '24 hours'`;
  });
}
function roleOf(kind: string, official: boolean): string {
  if (official) return kind === "x_search" ? "X·官方" : "官方";
  if (kind === "x_search") return "X·KOL";
  if (kind === "mp_account") return "公众号";
  return "媒体";
}
function reportEntry(r: ReportRow): ReportEntry {
  return { itemId: r.id, factId: r.fact_public_id, storyPublicId: r.story_public_id, title: r.title, summary: r.summary ?? "", sourceName: r.source_name, sourceUrl: r.url, sourceId: r.source_id, firstParty: r.first_party, role: roleOf(r.source_kind, representativePriority(r) < 3), score: r.score, publishedAt: r.timeline_at.toISOString(), };
}
const factKeyOf = (r: ReportRow) => r.fact_public_id ?? `a:${r.id}`;
function groupBy<T>(rows: T[], key: (row: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const row of rows) out.set(key(row), [...(out.get(key(row)) ?? []), row]);
  return out;
}
export async function candidates(start: Date, end: Date): Promise<Candidate[]> {
  const rows = await periodReports(start, end);
  return [...groupBy(rows, factKeyOf)]
    .map(([factKey, members]): Candidate => { const r = pickRepresentative(members); return { ...reportEntry(r), category: r.category, factKey }; })
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
}
import { z } from "zod";
import { EDITION_TIMES, SITE } from "@aihot/site";
import { CATEGORIES, PLAIN_TERMS, RELEASE } from "@aihot/industry/taxonomy";
import { ENTITIES, isRelease, promptText, promptVersion } from "../editorial/writing.ts";
import { modelFor } from "../editorial/models.ts";
import { addDays, beijingAt, beijingDate, beijingTime, isoWeekLabel, isoWeekRange, monthRange } from "@aihot/contracts/time";
import { sql, type Tx } from "../db.ts";
import { logError } from "../lib/log-error.ts";
import { chatJson } from "../providers/llm.ts";
import { completeReceipt } from "../providers/receipts.ts";
import { shutdownSignal } from "../jobs/queue.ts";
import { emit } from "../modules.ts";
import { REPRESENTATIVE_COLUMNS, pickRepresentative, representativePriority, type RepresentativeIdentity } from "../publication/scope.ts";
import { evidenceCondition, listedCondition, ownFactEvidenceCondition } from "../publication/scope.ts";
