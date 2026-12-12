import { IntentLink } from "../../components/ui/Page";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router";
import { type ReportCitation, type ReportDetail, type ReportKind, type ReportNavigationEntry, type ReportNavigationResponse } from "@aihot/contracts/site";
import { REPORTS, SITE, subjectAfter, withSubject } from "@aihot/site";
import { Badge, Kicker, SourceAvatar } from "../../components/ui/labels";
import { IconArrowLeft, IconArrowRight, IconArrowUpRight, IconChevronRight } from "../../components/icons";
import { type OutlineEntry } from "../../components/ui/overlays";
import { monthDay } from "../../lib/format";
import { EDITION, KINDS, KIND_LABEL, KIND_PATH, MOTTO, archiveGroups, archiveMark, chipLabel, dateLine, dateMark, headline, metricItems, neighbourLabel, periodGrid, reportPath, shortDay } from "./format";
import weekly from "@aihot/site/brand/nameplates/weekly.svg?url&no-inline";
import monthly from "@aihot/site/brand/nameplates/monthly.svg?url&no-inline";
import viewBoxes from "@aihot/site/brand/nameplates/index.json";
import { PillTabs } from "../../components/ui/Controls";

// One report with a newspaper's structure in the site's own look: a nameplate with its 报眼 (the box
// beside it for the issue and date), a band of the issue's figures, the front page (the lead, today's
// highlights and the page index), then one page per section in two columns, the neighbouring issues
// and a colophon. Colours, type and components are the site's; only the structure is a paper's.
// Rules are hairlines in two weights: line-strong closes the masthead and underlines a page's heading
// and the neighbours; line parts stories, columns and list rows. Nothing is set in solid ink. Stories
// sit in rows of two whose rules run across the page, each story as tall as its neighbour.

const pad = (n: number) => String(n).padStart(2, "0");
const keyOf = (c: ReportCitation) => c.itemId ?? c.title;
const anchorOf = (c: ReportCitation) => (c.itemId ? `r-${c.itemId}` : null);
const LINK = "inline-flex min-h-7 items-center gap-0.5 font-medium transition-colors hover:text-accent";
const before = (phrase: string, noun: string) => phrase.slice(0, -noun.length);

function Masthead({ report, index, quiet }: { report: ReportDetail; index: ReportNavigationEntry[]; quiet: boolean }) {
  const mark = dateMark(report.kind, report.key);
  const label = KIND_LABEL[report.kind];
  return (
    <header className="pt-5 lg:pt-0"><div className="flex items-center justify-between gap-4 text-[12px] text-ink-4"><span className="num">{dateLine(report.kind, report.key)}</span><span className="hidden tracking-[0.3em] @[640px]:inline">{MOTTO[report.kind]}</span><span>{EDITION[report.kind]}</span></div><div className="flex items-stretch justify-between gap-5 py-6 @[880px]:gap-10 @[880px]:py-8"><div className="flex min-w-0 flex-col justify-center"><h1 id="report-start" className="scroll-mt-[calc(var(--bar-h)+1.5rem)]"><span className="sr-only">{before(withSubject(label), label)}{label} · {dateLine(report.kind, report.key)}</span><Nameplate which={report.kind} className="block h-[44px] w-auto @[520px]:h-[58px] @[880px]:h-[74px] @[1040px]:h-[84px]" /></h1><p className="mt-3 text-[12px] tracking-[0.36em] text-ink-4 @[880px]:mt-4 @[880px]:text-[12.5px]">{REPORTS.imprint}</p></div>{/* 报眼: the box beside the nameplate, as a Chinese daily sets it: the issue and the date in the
            nameplate's dots, and on wider paper the issue calendar beside them. */}<div className="flex shrink-0 items-stretch well rounded-panel"><div className="flex w-[112px] flex-col items-center justify-center px-2 py-3 text-center @[880px]:w-[150px] @[880px]:py-4"><span className="text-[12px] tracking-[0.2em] text-ink-4">第 {report.issueNumber} 期</span><Halftone seed={`${report.kind}-${report.key}-date`} className="num mt-2 whitespace-nowrap text-[44px] font-black leading-[0.95] tracking-[-0.04em] text-ink @[880px]:text-[64px]">{mark.figure}</Halftone><span className="mt-2 text-[12px] text-ink-2">{mark.top}</span><span className="text-[12px] text-ink-4">{mark.bottom}</span></div><IssueDots kind={report.kind} reportKey={report.key} issueNumber={report.issueNumber} index={index} className="hidden w-[176px] border-l border-line px-4 py-4 @[760px]:block @[880px]:w-[196px]" /></div></div>{/* A quiet day has no figures to set and nothing to read through: the masthead just closes. */}{quiet ? (
        <div aria-hidden="true" className="border-t border-line-strong" />
      ) : (
        <div className="flex flex-wrap items-baseline gap-x-8 gap-y-1.5 border-y border-line-strong py-3">{metricItems(report.metrics).map((m) => (
            <span key={m.unit} className="inline-flex items-baseline gap-1.5 whitespace-nowrap"><span className="num text-[22px] font-bold leading-none tracking-[-0.02em] text-ink @[880px]:text-[24px]">{m.value}</span><span className="text-[12px] text-ink-4">{m.unit}</span></span>
          ))}<span className="ml-auto whitespace-nowrap text-[12px] text-ink-4">约 {report.readingMinutes} 分钟读完</span></div>
      )}</header>
  );
}

function Source({ c, size = 16 }: { c: ReportCitation; size?: number }) {
  return <span className="inline-flex min-w-0 items-center gap-1.5"><SourceAvatar name={c.sourceName} iconUrl={c.sourceIconUrl} iconSrcSet={c.sourceIconSrcSet} size={size} /><span className="truncate">{c.sourceName}</span>{c.firstParty && <Badge tone="accent">一手</Badge>}</span>;
}

/**
 * The way on from a story: its original. Each story is one report (for an event, the one the edition
 * chose: first-hand first, then the best scored), so there is one place to go.
 */
function Original({ c, className = "" }: { c: ReportCitation; className?: string }) {
  return <a href={c.sourceUrl} target="_blank" rel="noopener noreferrer" aria-label={`阅读${c.sourceName}原文：${c.title}（新标签页）`} className={`${LINK} text-[12.5px] text-ink-3 ${className}`}>原文 <IconArrowUpRight size={12} /></a>;
}

/**
 * Under a daily entry: the event's other developments, or other reports of the launch it stands for.
 * Titles only, each to its page; a withdrawn one stays, struck through.
 */
function Related({ items, className = "" }: { items: ReportCitation[]; className?: string }) {
  return (
    <ul className={`space-y-1.5 ${className}`}>{items.slice(0, 4).map((r) => (
        <li key={keyOf(r)} className="flex gap-2.5 text-[13.5px] leading-[1.65]"><span className="mt-[9px] size-1 shrink-0 rounded-full bg-ink-4" aria-hidden="true" /><span className="min-w-0 [overflow-wrap:anywhere]">{r.available && r.itemId ? (
              <IntentLink viewTransition to={`/items/${r.itemId}`} className="text-ink-2 transition-colors hover:text-accent">{r.title}</IntentLink>
            ) : (
              <span title={WITHDRAWN_NOTE} className="text-ink-4 line-through">{r.title}</span>
            )}{r.available && <span className="ml-2 text-[12px] text-ink-4">{r.sourceName}</span>}</span></li>
      ))}</ul>
  );
}

function Story({ c, dated, className = "" }: { c: ReportCitation; dated: boolean; className?: string }) {
  return (
    <article id={anchorOf(c) ?? undefined} className={`flex min-w-0 scroll-mt-[calc(var(--bar-h)+1.5rem)] flex-col py-6 ${className}`}><div className="flex items-center gap-2 text-[12px] text-ink-3"><Source c={c} />{dated && c.publishedAt && <span className="num ml-auto shrink-0 text-ink-4">{shortDay(c.publishedAt)}</span>}</div>{c.available ? (
        <><h3 className="mt-3 text-[19px] font-bold leading-[1.5] tracking-[-0.01em] text-ink [overflow-wrap:anywhere] [text-wrap:pretty] @[880px]:text-[20px]">{c.itemId ? (
              <IntentLink viewTransition to={`/items/${c.itemId}`} className="transition-colors hover:text-accent">{c.title}</IntentLink>
            ) : (
              c.title
            )}</h3>{c.summary && <p className="mt-2 line-clamp-4 text-[15px] leading-[1.85] text-ink-2 [overflow-wrap:anywhere] @[560px]:text-justify">{c.summary}</p>}<div className="mt-auto pt-3"><Original c={c} /></div></>
      ) : (
        <p className="mt-3 text-[14px] leading-relaxed text-ink-4"><span className="line-through">{c.title}</span> · {WITHDRAWN_NOTE}</p>
      )}</article>
  );
}

/**
 * Rows of two once the page is wide enough: both cells as tall as the taller, a hairline between them
 * and one rule under the row across the whole page, even under a single cell.
 */
export function Rows<T>({ items, children }: { items: T[]; children: (item: T, cell: string) => ReactNode }) {
  const rows: T[][] = [];
  for (let i = 0; i < items.length; i += 2) rows.push(items.slice(i, i + 2));
  return (
    <div>{rows.map((row, r) => (
        <div key={r} className="grid border-b border-line @[760px]:grid-cols-2">{row.map((item, i) => children(item, i === 0 ? "@[760px]:pr-10 @[1040px]:pr-12" : "border-t border-line @[760px]:border-l @[760px]:border-t-0 @[760px]:pl-10 @[1040px]:pl-12"))}</div>
      ))}</div>
  );
}

interface Page {
  id: string;
  label: string;
  summary: string | null;
  items: ReportCitation[];
}

/**
 * The story an issue leads with: the item it names.
 * Only a public item leads: a withdrawn one stays in its page, marked.
 */
function leadStoryOf(report: ReportDetail): ReportCitation | null {
  if (!report.leadItemId) return null;
  return report.sections.flatMap((s) => s.items).find((c) => c.itemId === report.leadItemId && c.available) ?? null;
}

const WITHDRAWN_NOTE = "该内容已按来源方要求下架或调整展示方式。";

/**
 * Sections as pages. A story cited twice appears once, and
 * the story leading the front page is not repeated inside.
 */
function pagesOf(report: ReportDetail, leadStory: ReportCitation | null): Page[] {
  const seen = new Set<string>(leadStory ? [keyOf(leadStory)] : []);
  return report.sections
    .map((s, i) => ({
      id: `s-${i + 1}`,
      label: s.label,
      summary: s.summary,
      items: s.items
        .filter((c) => {
          const k = keyOf(c);
          if (seen.has(k)) return false;
          seen.add(k);
          return true;
        }),
    }))
    .filter((p) => p.items.length > 0);
}

/**
 * The lead's picture; landscape pictures are cropped to between 16:10 and 2:1. A picture that is not
 * the lead's own (a weekly or monthly's, from its first highlight) is captioned with its story.
 */
function LeadPicture({ cover, onError, priority = false, className = "" }: { cover: NonNullable<ReportDetail["cover"]>; onError: () => void; priority?: boolean; className?: string }) {
  const ratio = cover.width && cover.height ? cover.width / cover.height : 16 / 9;
  const shown = ratio >= 1.25 ? Math.min(2, Math.max(1.6, ratio)) : Math.max(0.8, ratio);
  return (
    <figure className={className}><div className="overflow-hidden well rounded-panel" style={{ aspectRatio: shown }}><img src={cover.url} srcSet={cover.srcSet}
          sizes={priority ? "(min-width: 1700px) 780px, (min-width: 1580px) calc(100vw - 920px), (min-width: 1420px) calc(100vw - 880px), (min-width: 1024px) calc(100vw - 540px), (min-width: 640px) 608px, calc(100vw - 32px)" : "auto, (min-width: 1180px) 300px, (min-width: 640px) 608px, calc(100vw - 32px)"}
          width={cover.width ?? undefined} height={cover.height ?? undefined}
          alt="" loading={priority ? "eager" : "lazy"} fetchPriority={priority ? "high" : "auto"} decoding="async" onError={onError} className="size-full object-cover" /></div>{cover.caption && <figcaption className="mt-2.5 line-clamp-2 text-[12.5px] leading-[1.6] text-ink-4">图 · {cover.caption}</figcaption>}</figure>
  );
}

/**
 * A weekly's or monthly's overview. Such an issue leading with an event sets the event on its front
 * page as a daily does, so the overview opens the issue above it.
 */
function Overview({ text }: { text: string }) {
  return <section aria-label="本期导读" className="border-b border-line py-7 @[880px]:py-9"><Kicker>本期导读</Kicker><p className="mt-4 max-w-[46em] text-[16.5px] leading-[1.9] text-ink-2 @[560px]:text-justify @[880px]:text-[17.5px]">{text}</p></section>;
}

function FrontPage({ report, pages, leadStory, count }: { report: ReportDetail; pages: Page[]; leadStory: ReportCitation | null; count: number }) {
  const byEvent = !!leadStory;
  const [broken, setBroken] = useState<string | null>(null);
  const cover = report.cover && report.cover.url !== broken ? report.cover : null;
  const wide = !cover?.width || !cover.height || cover.width / cover.height >= 1.25;
  const title = report.lead?.title ?? leadStory?.title ?? headline(report.kind, report.key, count);
  const dek = !leadStory ? (report.lead?.leadParagraph ?? report.overview) : leadStory.summary;
  const highlights = report.highlights.filter((h) => !leadStory || keyOf(h) !== keyOf(leadStory)).slice(0, 3);
  const inPage = new Set(pages.flatMap((p) => p.items.map((c) => c.itemId)).filter(Boolean));
  const period = report.kind === "weekly" ? "本周" : "本月";
  const index = [...pages.map((p) => ({ id: p.id, label: p.label, n: `${p.items.length} 件` })), ...(report.flashes.length > 0 ? [{ id: "s-flash", label: "快讯", n: `${report.flashes.length} 条` }] : [])];
  return (
    <section aria-label="头版" className="grid @[880px]:grid-cols-[minmax(0,1fr)_300px] @[1040px]:grid-cols-[minmax(0,1fr)_340px]">{/* On a phone the headline comes before a landscape picture, so the first screen carries the news. */}<div id={leadStory ? (anchorOf(leadStory) ?? undefined) : undefined} className="flex min-w-0 scroll-mt-[calc(var(--bar-h)+1.5rem)] flex-col py-7 @[880px]:border-r @[880px]:border-line @[880px]:py-10 @[880px]:pr-10"><Kicker>{byEvent ? "头条" : "本期导读"}</Kicker>{cover && wide && <LeadPicture cover={cover} onError={() => setBroken(cover.url)} priority className="order-2 mt-5 @[560px]:order-1" />}<h2 className="order-1 mt-4 text-[32px] font-black leading-[1.28] tracking-[-0.03em] text-ink [text-wrap:balance] @[520px]:text-[40px] @[560px]:order-2 @[1040px]:text-[48px] @[1040px]:leading-[1.22]">{leadStory?.itemId ? (
            <IntentLink viewTransition to={`/items/${leadStory.itemId}`} className="transition-colors hover:text-accent">{title}</IntentLink>
          ) : (
            title
          )}</h2>{dek && (
          <div className={cover && !wide ? "order-3 mt-6 grid gap-6 @[640px]:grid-cols-[minmax(0,1fr)_minmax(0,38%)] @[880px]:mt-7" : "order-3"}><p className={`text-[16.5px] leading-[1.9] text-ink-2 @[880px]:text-[17.5px] ${cover && !wide ? "" : "mt-6 @[560px]:text-justify @[880px]:mt-7"}`}>{dek}</p>{cover && !wide && <LeadPicture cover={cover} onError={() => setBroken(cover.url)} />}</div>
        )}{leadStory && (
          <div className="order-4 mt-5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12.5px] text-ink-3"><Source c={leadStory} size={18} /><Original c={leadStory} /></div>
        )}</div><aside className="min-w-0 border-t border-line py-7 @[880px]:border-t-0 @[880px]:py-10 @[880px]:pl-8">{highlights.length > 0 && (
          <><Kicker>{period}看点</Kicker><ol className="mt-2">{highlights.map((h, i) => {
                const anchor = anchorOf(h);
                const to = anchor && inPage.has(h.itemId) ? `#${anchor}` : h.itemId ? `/items/${h.itemId}` : h.sourceUrl;
                if (!h.available) {
                  return <li key={keyOf(h)} className="flex gap-3.5 border-b border-line py-4"><span className="num w-6 shrink-0 text-[26px] font-black leading-[0.95] tracking-[-0.03em] text-ink-4">{i + 1}</span><span className="min-w-0 text-[13.5px] leading-[1.55] text-ink-4"><span className="line-through">{h.title}</span><span className="mt-1 block text-[12px]">{WITHDRAWN_NOTE}</span></span></li>;
                }
                return <li key={keyOf(h)}><Link to={to} viewTransition={to.startsWith("/")} className="group flex gap-3.5 border-b border-line py-4"><span className="num w-6 shrink-0 text-[26px] font-black leading-[0.95] tracking-[-0.03em] text-accent">{i + 1}</span><span className="min-w-0"><span className="block text-[15px] font-bold leading-[1.55] text-ink transition-colors group-hover:text-accent">{h.title}</span><span className="mt-1.5 block truncate text-[12px] text-ink-4">{h.sourceName}</span></span></Link></li>;
              })}</ol></>
        )}{index.length > 0 && (
          <nav aria-label="本期版面" className={highlights.length > 0 ? "mt-8" : ""}><Kicker>本期版面</Kicker><ol className="mt-3">{index.map((p, i) => (
                <li key={p.id}><a href={`#${p.id}`} className="group flex items-baseline gap-2 py-1.5 text-[13.5px]"><span className="num w-7 shrink-0 text-[14px] font-bold text-ink">{pad(i + 1)}</span><span className="min-w-0 flex-1 truncate text-ink-2 transition-colors group-hover:text-accent">{p.label}</span><span className="num shrink-0 text-[12px] text-ink-4">{p.n}</span></a></li>
              ))}</ol></nav>
        )}</aside></section>
  );
}

/**
 * The front page of a day with nothing new: the lead alone across the page, in the lead's own type,
 * saying so and naming the hours it covers. No highlights, pages or index follow.
 */
function QuietFront({ lead }: { lead: NonNullable<ReportDetail["lead"]> }) {
  return <section aria-label="头版" className="pt-10 @[880px]:pt-16"><Kicker>头版</Kicker><h2 className="mt-4 text-[32px] font-black leading-[1.28] tracking-[-0.03em] text-ink [text-wrap:balance] @[520px]:text-[40px] @[1040px]:text-[48px] @[1040px]:leading-[1.22]">{lead.title}</h2>{lead.leadParagraph && <p className="mt-6 max-w-[46em] text-[16.5px] leading-[1.9] text-ink-2 @[880px]:mt-7 @[880px]:text-[17.5px]">{lead.leadParagraph}</p>}</section>;
}

export function SectionPage({ id, no, label, children }: { id: string; no?: number; label: string; children: ReactNode }) {
  return <section id={id} aria-labelledby={`${id}-t`} className="scroll-mt-[calc(var(--bar-h)+1.5rem)] pt-12 @[880px]:pt-16"><header className="flex items-baseline gap-3 border-b border-line-strong pb-3 @[880px]:gap-4">{no !== undefined && <span className="num text-[26px] font-black leading-none tracking-[-0.03em] text-accent @[880px]:text-[30px]">{pad(no)}</span>}<h2 id={`${id}-t`} className="min-w-0 text-[24px] font-black leading-[1.25] tracking-[-0.02em] text-ink @[880px]:text-[28px]">{label}</h2></header>{children}</section>;
}

const COLUMNS = "@[760px]:columns-2 @[760px]:gap-x-12 @[760px]:[column-rule:1px_solid_var(--line)]";

function Neighbours({ report, index }: { report: ReportDetail; index: ReportNavigationEntry[] }) {
  const titleOf = (key: string) => index.find((e) => e.key === key)?.title ?? `${withSubject(KIND_LABEL[report.kind])} · ${key}`;
  const cell = "group flex min-w-0 flex-col py-6";
  const title = "mt-2.5 line-clamp-2 text-[16px] font-bold leading-[1.5] text-ink transition-colors group-hover:text-accent @[880px]:text-[18px]";
  return (
    <nav aria-label="前后各期" className="mt-16 grid grid-cols-2 border-y border-line-strong">{report.prev ? (
        <Link to={reportPath(report.kind, report.prev)} className={`${cell} pr-5 @[880px]:pr-10`}><span className="inline-flex items-center gap-1 text-[12px] text-ink-4"><IconArrowLeft size={13} /> {neighbourLabel(report.kind, report.prev, "prev")}</span><span className={title}>{titleOf(report.prev)}</span></Link>
      ) : (
        <span />
      )}{report.next ? (
        <Link to={reportPath(report.kind, report.next)} className={`${cell} items-end border-l border-line pl-5 text-right @[880px]:pl-10`}><span className="inline-flex items-center gap-1 text-[12px] text-ink-4">{neighbourLabel(report.kind, report.next, "next")} <IconArrowRight size={13} /></span><span className={title}>{titleOf(report.next)}</span></Link>
      ) : (
        <span className="border-l border-line" />
      )}</nav>
  );
}

function History({ report, index }: { report: ReportDetail; index: ReportNavigationEntry[] }) {
  const others = index.filter((e) => e.key !== report.key).slice(0, 12);
  if (others.length === 0) return null;
  const label = KIND_LABEL[report.kind];
  return (
    <section id="report-history" className="scroll-mt-[calc(var(--bar-h)+1.5rem)] pt-12"><Kicker>{before(subjectAfter("往期", label), label)}{label}</Kicker><ul className="mt-3">{others.map((e) => (
          <li key={e.key}><Link to={reportPath(report.kind, e.key)} className="group flex items-baseline gap-4 border-b border-line py-3"><span className="num w-[76px] shrink-0 text-[12.5px] text-ink-4">{e.key}</span><span className="min-w-0 flex-1 truncate text-[14px] text-ink-2 transition-colors group-hover:text-accent">{e.title ?? `${SITE.name} ${KIND_LABEL[report.kind]} · ${e.key}`}</span></Link></li>
        ))}</ul></section>
  );
}

export function reportOutline(report: ReportDetail): OutlineEntry[] {
  const pages = pagesOf(report, leadStoryOf(report));
  if (pages.length === 0 && report.flashes.length === 0) return [];
  return [
    { id: "report-start", text: "头版", level: 2, mark: "" },
    ...pages.map((p, i) => ({ id: p.id, text: p.label, level: 2, mark: pad(i + 1), note: `${p.items.length} 件` })),
    ...(report.flashes.length > 0 ? [{ id: "s-flash", text: "快讯", level: 2, mark: pad(pages.length + 1), note: `${report.flashes.length} 条` }] : []),
  ];
}

export function ReportPaper({ report, index }: { report: ReportDetail; index: ReportNavigationEntry[] }) {
  const leadStory = leadStoryOf(report);
  const pages = pagesOf(report, leadStory);
  const count = pages.reduce((sum, p) => sum + p.items.length, 0) + (leadStory ? 1 : 0);
  const quiet = count === 0 && report.flashes.length === 0;
  return (
    <article className="@container"><Masthead report={report} index={index} quiet={quiet} />{quiet ? (
        report.lead && <QuietFront lead={report.lead} />
      ) : (
        <>{leadStory && report.overview && <Overview text={report.overview} />}<FrontPage report={report} pages={pages} leadStory={leadStory} count={count} /></>
      )}{pages.map((p, i) => (
        <SectionPage key={p.id} id={p.id} no={i + 1} label={p.label}>{p.summary && (
            <p className="border-b border-line py-5 text-[15.5px] leading-[1.9] text-ink-2 @[560px]:text-justify"><span className="mr-2 font-semibold text-accent">本版导读</span>{p.summary}</p>
          )}<Rows items={p.items}>{(c, cell) => <Story key={`${p.id}-${keyOf(c)}`} c={c} dated className={cell} />}</Rows></SectionPage>
      ))}{report.flashes.length > 0 && (
        <SectionPage id="s-flash" no={pages.length + 1} label="快讯"><ul className={`${COLUMNS} @[1040px]:columns-3`}>{report.flashes.map((f, i) => (
              <li key={`${keyOf(f)}-${i}`} className="flex break-inside-avoid gap-2.5 border-b border-line py-3 text-[14.5px] leading-[1.65]"><span className="mt-[9px] size-1.5 shrink-0 rounded-full bg-accent" aria-hidden="true" /><span className="min-w-0">{!f.available ? (
                    <span className="text-ink-4"><span className="line-through">{f.title}</span><span className="ml-2 text-[12px]">{WITHDRAWN_NOTE}</span></span>
                  ) : f.itemId ? (
                    <Link viewTransition to={`/items/${f.itemId}`} className="text-ink transition-colors hover:text-accent">{f.title}</Link>
                  ) : (
                    <span className="text-ink">{f.title}</span>
                  )}{f.available && <span className="ml-2 text-[12px] text-ink-4">{f.sourceName}</span>}</span></li>
            ))}</ul></SectionPage>
      )}<Neighbours report={report} index={index} /><History report={report} index={index} /><footer className="py-10 text-center"><div className="text-[13px] font-semibold tracking-[0.6em] text-ink-4">（本期完）</div><p className="mt-3 text-[12px] text-ink-4">{`${SITE.name} `}{KIND_LABEL[report.kind]}由编辑系统根据公开来源自动综合，每条均附原文 ·{" "}<Link to="#report-history" className="font-medium text-ink-3 transition-colors hover:text-accent">往期{KIND_LABEL[report.kind]}</Link></p></footer></article>
  );
}

// The date in the masthead's 报眼 as a signal board: text drawn on a canvas as a halftone of dots, the
// accent part in the brand teal and the rest in ink, over a faint grid of unlit dots and the text's own
// faint silhouette. The dot texture comes from `seed` (the issue), so every
// issue's board differs. Dots print in from the left on load and light up under the pointer; reduced
// motion gets the still board.
// The real text stays in the page (for search, screen readers and before the script runs); the canvas
// covers it once drawn. Mark the accent part of `children` with data-accent.

interface Dot {
  x: number;
  y: number;
  r: number;
  c: 0 | 1;
}

function hashSeed(s: string): number {
  let h = 2166136261;
  for (const ch of s) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function valueNoise(seed: number) {
  const rnd = mulberry32(seed);
  const size = 64;
  const grid = Float32Array.from({ length: size * size }, () => rnd());
  const at = (ix: number, iy: number) => grid[(((iy % size) + size) % size) * size + (((ix % size) + size) % size)]!;
  return (x: number, y: number) => {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x - ix;
    const fy = y - iy;
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    const a = at(ix, iy);
    const b = at(ix + 1, iy);
    const c = at(ix, iy + 1);
    const d = at(ix + 1, iy + 1);
    return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
  };
}

const TAU = Math.PI * 2;
const INTRO_MS = 950;
const easeOutBack = (p: number) => 1 + 2.2 * (p - 1) ** 3 + 1.2 * (p - 1) ** 2;

export function Halftone({ seed, className = "", children }: { seed: string; className?: string; children: ReactNode }) {
  const hostRef = useRef<HTMLSpanElement>(null);
  const textRef = useRef<HTMLSpanElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [drawn, setDrawn] = useState(false);
  useEffect(() => {
    const host = hostRef.current;
    const label = textRef.current;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!host || !label || !canvas || !ctx) return;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const hover = matchMedia("(hover: hover) and (pointer: fine)").matches;
    const noise = valueNoise(hashSeed(seed));
    const phase = mulberry32(hashSeed(seed) ^ 0x9e3779b9);
    const phaseX = phase();
    const phaseY = phase();
    let lit: Dot[] = [];
    let glyphs: Array<{ ch: string; font: string; x: number; y: number; accent: boolean }> = [];
    let tint: HTMLCanvasElement | null = null;
    let idle: Array<{ x: number; y: number; r: number }> = [];
    let width = 0;
    let height = 0;
    let pad = 0;
    let reach = 60;
    let colors = { ink: "#000", accent: "#000", idle: "#ccc" };
    let started = 0;
    let frame = 0;
    let pointer: { x: number; y: number } | null = null;
    let disposed = false;
    const paintTint = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      tint = document.createElement("canvas");
      tint.width = canvas.width;
      tint.height = canvas.height;
      const t = tint.getContext("2d");
      if (!t) return;
      t.setTransform(dpr, 0, 0, dpr, pad * dpr, pad * dpr);
      t.textBaseline = "alphabetic";
      for (const g of glyphs) {
        t.font = g.font;
        t.fillStyle = g.accent ? colors.accent : colors.ink;
        t.fillText(g.ch, g.x, g.y);
      }
    };
    const readColors = () => {
      const accentEl = label.querySelector<HTMLElement>("[data-accent]");
      const root = getComputedStyle(document.documentElement);
      colors = {
        ink: getComputedStyle(label).color,
        accent: accentEl ? getComputedStyle(accentEl).color : getComputedStyle(label).color,
        idle: root.getPropertyValue("--line").trim() || "#ddd",
      };
    };
    // Lay the title out as a mask from the heading's own glyph boxes, then sample it on a grid. The
    // canvas reaches a little past the heading on every side (glyphs outgrow a tight line height);
    // drawing stays in the heading's coordinates.
    const layout = () => {
      const box = host.getBoundingClientRect();
      width = box.width;
      height = box.height;
      if (width === 0 || height === 0) return false;
      pad = Math.ceil(parseFloat(getComputedStyle(label).fontSize) * 0.25);
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      Object.assign(canvas.style, { left: `${-pad}px`, top: `${-pad}px`, width: `${width + 2 * pad}px`, height: `${height + 2 * pad}px` });
      canvas.width = Math.round((width + 2 * pad) * dpr);
      canvas.height = Math.round((height + 2 * pad) * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, pad * dpr, pad * dpr);
      const S = 2;
      const mask = document.createElement("canvas");
      mask.width = Math.ceil((width + 2 * pad) * S);
      mask.height = Math.ceil((height + 2 * pad) * S);
      const m = mask.getContext("2d", { willReadFrequently: true });
      if (!m) return false;
      m.setTransform(S, 0, 0, S, pad * S, pad * S);
      m.textBaseline = "alphabetic";
      const range = document.createRange();
      const walker = document.createTreeWalker(label, NodeFilter.SHOW_TEXT);
      let fontSize = 0;
      glyphs = [];
      let x0 = Infinity;
      let x1 = -Infinity;
      let y0 = Infinity;
      let y1 = -Infinity;
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const el = node.parentElement!;
        const style = getComputedStyle(el);
        const accent = !!el.closest("[data-accent]");
        m.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
        m.fillStyle = accent ? "#f00" : "#00f";
        fontSize = Math.max(fontSize, parseFloat(style.fontSize));
        const text = node.textContent ?? "";
        for (let i = 0; i < text.length; i++) {
          const ch = text[i]!;
          if (!ch.trim()) continue;
          range.setStart(node, i);
          range.setEnd(node, i + 1);
          const r = range.getBoundingClientRect();
          const metrics = m.measureText(ch);
          const ascent = metrics.fontBoundingBoxAscent || metrics.actualBoundingBoxAscent * 1.1;
          m.fillText(ch, r.left - box.left, r.top - box.top + ascent);
          glyphs.push({ ch, font: m.font, x: r.left - box.left, y: r.top - box.top + ascent, accent });
          x0 = Math.min(x0, r.left - box.left);
          x1 = Math.max(x1, r.right - box.left);
          y0 = Math.min(y0, r.top - box.top);
          y1 = Math.max(y1, r.bottom - box.top);
        }
      }
      if (!fontSize) return false;
      const data = m.getImageData(0, 0, mask.width, mask.height).data;
      const W = mask.width;
      const H = mask.height;
      const cell = Math.max(2.2, fontSize / 24);
      const row = cell * 0.866;
      const scale = cell * 5;
      reach = fontSize * 0.55;
      lit = [];
      idle = [];
      const taps = [0.2, 0.5, 0.8];
      let rowIndex = 0;
      for (let y = y0 - cell + phaseY * row; y < y1 + cell; y += row, rowIndex++) {
        const shift = rowIndex % 2 ? cell / 2 : 0;
        for (let x = x0 - cell + phaseX * cell + shift; x < x1 + cell; x += cell) {
          let cover = 0;
          let red = 0;
          let blue = 0;
          for (const ty of taps) {
            for (const tx of taps) {
              const px = Math.floor((x + pad + tx * cell) * S);
              const py = Math.floor((y + pad + ty * cell) * S);
              if (px < 0 || py < 0 || px >= W || py >= H) continue;
              const k = (py * W + px) * 4;
              const a = data[k + 3]! / 255;
              cover += a;
              red += data[k]! * a;
              blue += data[k + 2]! * a;
            }
          }
          cover /= taps.length * taps.length;
          const cx = x + cell / 2;
          const cy = y + cell / 2;
          if (cover > 0.08) {
            const texture = 0.84 + 0.16 * noise(cx / scale, cy / scale);
            lit.push({ x: cx, y: cy, r: cell * 0.47 * Math.sqrt(Math.min(1, cover)) * texture, c: red > blue ? 1 : 0 });
          } else {
            idle.push({ x: cx, y: cy, r: cell * 0.12 });
          }
        }
      }
      return true;
    };
    const draw = (now: number) => {
      frame = 0;
      if (disposed) return;
      const t = still ? 1 : Math.min(1, (now - started) / INTRO_MS);
      ctx.clearRect(-pad, -pad, width + 2 * pad, height + 2 * pad);
      if (tint) {
        ctx.globalAlpha = 0.12 * t;
        ctx.drawImage(tint, -pad, -pad, width + 2 * pad, height + 2 * pad);
        ctx.globalAlpha = 1;
      }
      const near = (x: number, y: number) => (pointer ? Math.max(0, 1 - Math.hypot(x - pointer.x, y - pointer.y) / reach) : 0);
      ctx.globalAlpha = 1;
      ctx.fillStyle = colors.idle;
      ctx.beginPath();
      for (const d of idle) {
        ctx.moveTo(d.x + d.r, d.y);
        ctx.arc(d.x, d.y, d.r, 0, TAU);
      }
      ctx.fill();
      if (pointer) {
        ctx.fillStyle = colors.accent;
        for (const d of idle) {
          const k = near(d.x, d.y);
          if (k <= 0) continue;
          ctx.globalAlpha = 0.55 * k;
          ctx.beginPath();
          ctx.arc(d.x, d.y, d.r * (1 + 2.2 * k), 0, TAU);
          ctx.fill();
        }
        ctx.globalAlpha = 1;
      }
      for (const c of [0, 1] as const) {
        ctx.fillStyle = c ? colors.accent : colors.ink;
        ctx.beginPath();
        for (const d of lit) {
          if (d.c !== c) continue;
          const p = Math.min(1, Math.max(0, (t * 1.5 - (d.x / width) * 0.5) / 0.9));
          if (p <= 0) continue;
          const k = near(d.x, d.y);
          const r = d.r * easeOutBack(p) * (1 + 0.55 * k * k);
          ctx.moveTo(d.x + r, d.y);
          ctx.arc(d.x, d.y, r, 0, TAU);
        }
        ctx.fill();
      }
      if (t < 1) frame = requestAnimationFrame(draw);
    };
    const redraw = () => {
      if (!frame) frame = requestAnimationFrame(draw);
    };
    const rebuild = () => {
      if (!layout()) return;
      readColors();
      paintTint();
      redraw();
    };
    const onMove = (e: PointerEvent) => {
      const box = host.getBoundingClientRect();
      pointer = { x: e.clientX - box.left, y: e.clientY - box.top };
      redraw();
    };
    const onLeave = () => {
      pointer = null;
      redraw();
    };
    const resize = new ResizeObserver(() => rebuild());
    const recolour = () => {
      readColors();
      paintTint();
      redraw();
    };
    const theme = new MutationObserver(recolour);
    const scheme = matchMedia("(prefers-color-scheme: dark)");
    const onScheme = recolour;
    document.fonts.ready.then(() => {
      if (disposed || !layout()) return;
      readColors();
      paintTint();
      started = performance.now();
      setDrawn(true);
      redraw();
      resize.observe(host);
      theme.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "class"] });
      scheme.addEventListener("change", onScheme);
      if (hover && !still) {
        canvas.addEventListener("pointermove", onMove);
        canvas.addEventListener("pointerleave", onLeave);
      }
    });
    return () => {
      disposed = true;
      if (frame) cancelAnimationFrame(frame);
      resize.disconnect();
      theme.disconnect();
      scheme.removeEventListener("change", onScheme);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerleave", onLeave);
    };
  }, [seed]);
  return <span ref={hostRef} className={`relative inline-block ${className}`}><span ref={textRef} className={`transition-opacity duration-300 ${drawn ? "opacity-0" : ""}`}>{children}</span><canvas ref={canvasRef} aria-hidden="true" className={`absolute left-0 top-0 size-0 transition-opacity duration-300 ${drawn ? "opacity-100" : "opacity-0"}`} /></span>;
}

// The dot grid in the masthead's 报眼, beside the date: one dot per day of the month (dailies), week
// of the year (weeklies) or month (monthlies). Issues that exist are ink dots, this issue is a larger
// teal dot in a ring, the rest are faint. Hover names the day and its issue; a click opens it. Drawn
// on a canvas in the same dot language as the nameplate; the archive column is the accessible way
// to the same issues.

const ROW = 20;
const DOT_INTRO_MS = 700;

export function IssueDots({ kind, reportKey, issueNumber, index, className = "" }: { kind: ReportKind; reportKey: string; issueNumber: number; index: ReportNavigationEntry[]; className?: string }) {
  const grid = useMemo(() => periodGrid(kind, reportKey, index, issueNumber), [kind, reportKey, index, issueNumber]);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const navigate = useNavigate();
  const rows = Math.ceil(grid.cells.length / grid.columns);
  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const { cells, columns } = grid;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let width = 0;
    let cw = 0;
    let hovered = -1;
    let started = 0;
    let frame = 0;
    let disposed = false;
    let colors = { ink: "#000", accent: "#000", idle: "#ccc" };
    const readColors = () => {
      const root = getComputedStyle(document.documentElement);
      colors = {
        ink: root.getPropertyValue("--ink").trim() || "#000",
        accent: root.getPropertyValue("--accent").trim() || "#000",
        idle: root.getPropertyValue("--line-strong").trim() || "#ccc",
      };
    };
    const size = () => {
      width = canvas.clientWidth;
      if (!width) {
        if (frame) cancelAnimationFrame(frame);
        frame = 0;
        return;
      }
      cw = width / columns;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(rows * ROW * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    const draw = (now: number) => {
      frame = 0;
      if (disposed || !width) return;
      const t = still ? 1 : Math.min(1, (now - started) / DOT_INTRO_MS);
      ctx.clearRect(0, 0, width, rows * ROW);
      const unit = Math.min(cw, ROW);
      cells.forEach((c, i) => {
        if (c.state === "pad") return;
        const p = Math.min(1, Math.max(0, t * 1.6 - (i / cells.length) * 0.6));
        if (p <= 0) return;
        const grow = easeOutBack(p) * (i === hovered ? 1.4 : 1);
        const x = ((i % columns) + 0.5) * cw;
        const y = (Math.floor(i / columns) + 0.5) * ROW;
        const r = (c.state === "current" ? 0.26 : c.state === "issue" ? 0.17 : 0.08) * unit * grow;
        ctx.fillStyle = c.state === "current" ? colors.accent : c.state === "issue" ? colors.ink : colors.idle;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, TAU);
        ctx.fill();
        if (c.state === "current") {
          ctx.globalAlpha = 0.4;
          ctx.strokeStyle = colors.accent;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.arc(x, y, unit * 0.42 * easeOutBack(p), 0, TAU);
          ctx.stroke();
          ctx.globalAlpha = 1;
        }
      });
      if (t < 1) frame = requestAnimationFrame(draw);
    };
    const redraw = () => {
      if (width && !frame) frame = requestAnimationFrame(draw);
    };
    const cellAt = (e: PointerEvent | MouseEvent) => {
      const box = canvas.getBoundingClientRect();
      const col = Math.floor((e.clientX - box.left) / cw);
      const row = Math.floor((e.clientY - box.top) / ROW);
      const i = row * columns + col;
      return col >= 0 && col < columns && i >= 0 && i < cells.length ? i : -1;
    };
    const onMove = (e: PointerEvent) => {
      const i = cellAt(e);
      const c = cells[i];
      const open = !!c && c.state === "issue";
      canvas.style.cursor = open ? "pointer" : "default";
      canvas.title = c && c.state !== "pad" ? c.label : "";
      const next = c && c.state !== "none" && c.state !== "pad" ? i : -1;
      if (next !== hovered) {
        hovered = next;
        redraw();
      }
    };
    const onLeave = () => {
      hovered = -1;
      canvas.title = "";
      redraw();
    };
    const onClick = (e: MouseEvent) => {
      const c = cells[cellAt(e)];
      if (c?.key && c.state === "issue") navigate(`${KIND_PATH[kind]}/${c.key}`);
    };
    const resize = new ResizeObserver(() => {
      size();
      redraw();
    });
    const recolour = () => {
      readColors();
      redraw();
    };
    const theme = new MutationObserver(recolour);
    const scheme = matchMedia("(prefers-color-scheme: dark)");
    readColors();
    size();
    started = performance.now();
    redraw();
    resize.observe(canvas);
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "class"] });
    scheme.addEventListener("change", recolour);
    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerleave", onLeave);
    canvas.addEventListener("click", onClick);
    return () => {
      disposed = true;
      if (frame) cancelAnimationFrame(frame);
      resize.disconnect();
      theme.disconnect();
      scheme.removeEventListener("change", recolour);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerleave", onLeave);
      canvas.removeEventListener("click", onClick);
    };
  }, [grid, rows, kind, navigate]);
  return (
    <div className={className}><div className="flex items-baseline justify-between text-[12px] text-ink-4"><span className="font-semibold tracking-[0.2em] text-ink-2">{grid.title}</span><span className="num">{grid.note}</span></div>{grid.heads && (
        <div className="mt-2 grid text-center text-[12px] leading-none text-ink-4" style={{ gridTemplateColumns: `repeat(${grid.columns}, minmax(0, 1fr))` }}>{grid.heads.map((h) => (
            <span key={h}>{h}</span>
          ))}</div>
      )}<canvas ref={canvasRef} aria-hidden="true" className="mt-1 block w-full" style={{ height: rows * ROW }} /></div>
  );
}

const NAMEPLATES = {
  weekly: { url: weekly, viewBox: viewBoxes.weekly },
  monthly: { url: monthly, viewBox: viewBoxes.monthly },
} as const;

export function Nameplate({ which, className = "" }: { which: keyof typeof NAMEPLATES; className?: string }) {
  const n = NAMEPLATES[which];
  return <svg viewBox={n.viewBox} className={className} aria-hidden="true" focusable="false"><use href={`${n.url}#accent`} className="fill-accent" /><use href={`${n.url}#ink`} className="fill-ink" /></svg>;
}

export function KindSwitch({ kind, phone = false }: { kind: ReportKind; phone?: boolean }) {
  return (
    <PillTabs
      fill={!phone}
      size={phone ? "sm" : "md"}
      layoutId={phone ? "report-kind-phone" : "report-kind"}
      label="切换周报、月报"
      active={kind}
      items={KINDS.map((k) => ({ key: k, label: KIND_LABEL[k], to: KIND_PATH[k], resetScroll: phone, prefetch: 'intent' }))}
    />
  );
}

export function ReportArchive({ kind, index, current }: { kind: ReportKind; index: ReportNavigationEntry[]; current: string | null }) {
  const groups = archiveGroups(kind, index);
  const openId = groups.find((g) => g.entries.some((e) => e.key === current))?.id ?? groups[0]?.id;
  return (
    <aside className="sticky top-0 hidden h-dvh w-[280px] shrink-0 flex-col border-r border-line bg-[color-mix(in_srgb,var(--sidebar)_50%,var(--surface))] pl-5 pr-3 lg:flex dark:bg-[color-mix(in_srgb,var(--sidebar)_50%,var(--bg))]"><div className="pb-4 pt-8"><KindSwitch kind={kind} /></div><div className="border-b border-line-strong pb-2 pl-1 text-[12px] font-semibold tracking-[0.3em] text-ink">往期</div><nav aria-label={`${KIND_LABEL[kind]}历史`} className="scrollbar-thin -mr-3 flex-1 overflow-y-auto pb-6 pr-3">{groups.map((g) => (
          <ArchiveGroup key={g.id} g={g} kind={kind} current={current} initiallyOpen={g.id === openId} />
        ))}</nav></aside>
  );
}

function ArchiveGroup({ g, kind, current, initiallyOpen }: {
  g: ReturnType<typeof archiveGroups>[number]; kind: ReportKind; current: string | null; initiallyOpen: boolean;
}) {
  const [open, setOpen] = useState(initiallyOpen);
  useEffect(() => setOpen(initiallyOpen), [initiallyOpen]);
  const mark = (key: string) => archiveMark(kind, key);
  return (
    <details open={open} onToggle={(event) => setOpen(event.currentTarget.open)} className="disclosure group/month border-b border-line"><summary className="flex h-11 items-center gap-1.5 pl-1 pr-1.5 text-[13px] text-ink transition-colors hover:text-accent"><IconChevronRight size={14} className="text-ink-4 transition-transform duration-200 group-open/month:rotate-90" /><span className="flex-1 font-semibold">{g.label}</span><span className="num text-[12px] text-ink-4">{g.entries.length}</span></summary><ul className="space-y-0.5 pb-3">{g.entries.map((e) => {
          const on = e.key === current;
          return (
            <li key={e.key}><IntentLink
                to={reportPath(kind, e.key)}
                aria-current={on ? "page" : undefined}
                title={e.title ?? undefined}
                className={`group flex gap-3 rounded-tile py-2.5 pl-2.5 pr-2 transition-colors ${on ? "bg-accent-soft" : "hover:bg-bg-sunk"}`}
              ><span className="flex w-11 shrink-0 flex-col items-center"><span className={`num text-[19px] font-black leading-none tracking-[-0.03em] ${on ? "text-accent" : "text-ink"}`}>{mark(e.key).big}</span>{mark(e.key).small && <span className="mt-1 whitespace-nowrap text-[12px] leading-none text-ink-4">{mark(e.key).small}</span>}</span><span className={`line-clamp-2 min-w-0 text-[12.5px] leading-[18px] transition-colors ${on ? "font-semibold text-ink" : "text-ink-2 group-hover:text-ink"}`}>{e.title ?? `${KIND_LABEL[kind]} ${e.key}`}</span></IntentLink></li>
          );
        })}</ul></details>
  );
}

export function ReportPhoneNav({ kind, index, current, today }: { kind: ReportKind; index: ReportNavigationEntry[]; current: string | null; today: string }) {
  const recent = index.slice(0, 3);
  const earlier = "#report-history";
  const chip = "inline-flex h-11 shrink-0 items-center rounded-full border px-4 text-[13px] transition-colors";
  if (recent.length === 0) return null;
  return (
    <nav aria-label={`最近的${KIND_LABEL[kind]}`} className="scrollbar-none bleed flex gap-2 overflow-x-auto pb-1 pt-1.5 lg:hidden">{recent.map((e) => {
        const on = e.key === current;
        return <IntentLink key={e.key} to={reportPath(kind, e.key)} aria-current={on ? "page" : undefined} className={`${chip} ${on ? "border-ink bg-ink font-semibold text-bg" : "border-line-strong bg-surface text-ink-2 active:bg-bg-sunk"}`}>{chipLabel(kind, e.key, index, today)}</IntentLink>;
      })}{index.length > 3 && (
        <IntentLink to={earlier} className={`${chip} border-line-strong bg-surface text-ink-2 active:bg-bg-sunk`}>更早</IntentLink>
      )}</nav>
  );
}
