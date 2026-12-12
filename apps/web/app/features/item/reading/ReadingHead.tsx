import { type SiteItemDetail, type SiteItemInsight } from "@aihot/contracts/site";
import { ITEM_COPY } from "@aihot/site";
import { fullDateTime, relativeTime } from "../../../lib/format";
import { SameEventBadge, ScoreLabel, SelectedBadge, shownScore } from "../../../components/ui/labels";
import { IconArrowUpRight } from "../../../components/icons";

export function ReadingHead({ item }: { item: SiteItemDetail }) {
  const isX = item.channel === "x" && !!item.x;
  const shownAt = item.publishedAt ?? item.discoveredAt;
  const summaryOnly = item.readingMode === "summary-only";
  const fullText = item.reading.mode === "full-text";
  const state = ITEM_COPY.readingModes[item.reading.mode] ?? "";
  return (
    <header className="reading-head"><div className="flex flex-wrap items-center gap-2"><span className="reading-state"><span className="reading-state-dot" aria-hidden="true" />{state}</span>{fullText && (
          <a href={item.links.original} target="_blank" rel="noopener noreferrer" className="reading-origin">{isX ? "在 X 查看原推" : "原文"}<IconArrowUpRight size={13} /></a>
        )}</div>{!isX && <h1 data-page-title="" className="reading-title">{item.title}</h1>}{!isX && item.originalTitle && <p className="reading-subtitle">{item.originalTitle}</p>}<div className="reading-meta">{/* Below the widest layout the left rail carries the source and the time; there the row is not repeated. */}<span className="contents 2xl:hidden"><span className="font-semibold text-ink-2">{isX ? item.x!.authorName : item.source.name}</span>{isX && <span>· @{item.x!.handle} · X</span>}{item.author && !isX && <span>· {item.author}</span>}<span>·</span>{!item.publishedAt && <span>本站收录</span>}<time dateTime={shownAt} className="mono">{fullDateTime(shownAt)}</time><span suppressHydrationWarning>· {relativeTime(shownAt)}</span>{item.selected && (
            <span className="ml-1 lg:hidden">{item.sameEvent ? <SameEventBadge /> : <SelectedBadge />}</span>
          )}{shownScore(item.score) !== null && (
            <span className="ml-1 lg:hidden"><ScoreLabel score={item.score} /></span>
          )}</span>{item.reading.minutes > 0 && <span>阅读约 {item.reading.minutes} 分钟</span>}{item.reading.docNumber && <span className="mono">{item.reading.docNumber}</span>}</div>{item.summary && (!isX || item.summary.replace(/\s+/g, " ").trim() !== item.title) && (
        <section className="reading-lede"><div className="reading-label">{summaryOnly ? "摘要" : ITEM_COPY.reading.digestLabel}<span className="reading-note">{ITEM_COPY.reading.digestNote}</span></div><p className="reading-lead-text">{item.summary}</p></section>
      )}</header>
  );
}

export function LegalNote({ sourceName, author, publishedAt }: {
  sourceName: string;
  author: string | null;
  publishedAt: string | null;
}) {
  return <section className="reading-legal" aria-label="来源"><p><span className="reading-legal-head">{ITEM_COPY.legal.sourceLabel}：</span>{sourceName}{author ? ` · ${author}` : ""}{publishedAt ? ` · 原文发布时间 ${publishedAt}` : ""}</p></section>;
}

type Original = NonNullable<SiteItemDetail["original"]>;

export function OriginalNotice({ original, sourceName }: { original: Original; sourceName: string }) {
  const { excerpt, headings, docNumber, chars } = original;
  return (
    <section className="reading-notice" aria-label="原文线索"><div className="reading-label"><span className="reading-seal" aria-hidden="true" />{excerpt ? "原文节选" : "原文信息"}<span className="reading-note">{ITEM_COPY.reading.clueNote}</span></div><dl className="reading-facts">{docNumber && (
          <div><dt>文号</dt><dd className="mono">{docNumber}</dd></div>
        )}<div><dt>来源</dt><dd>{sourceName}</dd></div><div><dt>篇幅</dt><dd>{chars.toLocaleString("zh-CN")} 字</dd></div></dl>{excerpt && <blockquote className="reading-quote reading-quote-plain">{excerpt}</blockquote>}{headings.length > 0 && (
        <div className="mt-6"><h3 className="reading-subhead">原文目录</h3><ol className="reading-headings">{headings.map((heading, i) => (
              <li key={`${i}-${heading}`}><span className="mono" aria-hidden="true">{String(i + 1).padStart(2, "0")}</span><span>{heading}</span></li>
            ))}</ol></div>
      )}</section>
  );
}

export function ReadingDigest({ insight, title, sourceName }: {
  insight: SiteItemInsight;
  title: string;
  sourceName: string;
}) {
  const points = insight.keyPoints.filter((p) => p.trim());
  return (
    <section className="reading-digest" aria-label="要点速览">{points.length > 0 && (
        <><div className="reading-label">{ITEM_COPY.reading.pointsLabel}<span className="reading-note">{ITEM_COPY.reading.pointsNote}</span></div><ol className="reading-points">{points.map((point, i) => (
              <li key={i}><span className="reading-point-no mono" aria-hidden="true">{String(i + 1).padStart(2, "0")}</span><span>{point}</span></li>
            ))}</ol></>
      )}{insight.quote.trim() && (
        <div className="mt-7"><div className="reading-label">{ITEM_COPY.reading.quoteLabel}<span className="reading-note">{ITEM_COPY.reading.quoteNote}</span></div><blockquote className="reading-quote"><p>「{insight.quote.trim()}」</p><cite className="reading-cite">——《{title}》· {sourceName}</cite></blockquote></div>
      )}</section>
  );
}
