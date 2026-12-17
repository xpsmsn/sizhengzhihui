import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { type FeedItemSummary, type MediaView, type SiteItemDetail, type SiteItemInsight, type StoryFollowup, type StoryFollowupsResponse, type StoryRef, type XPostView } from "@aihot/contracts/site";
import { ITEM_COPY } from "@aihot/site";
import { IconArrowUpRight, IconBookmark, IconCopy, IconList, IconShare } from "../components/icons";
import { MoreLink, SameEventBadge, SelectedBadge, keepShortBookTitles } from "../components/ui";
import { Lightbox, Sheet, type LightboxImage } from "../components/ui/overlays";
import { fullDateTime, relativeTime } from "../lib/format";
import { useStar } from "./feed";

// An article body as the server sent it (sanitised HTML, in the first HTML response), enhanced after
// hydration: code blocks get a head with the language and a copy button and are coloured on demand,
// and pictures that are not links open in the viewer, stepping through the body's pictures.

function canZoom(img: HTMLImageElement): boolean {
  return !img.closest("a") && !(img.naturalWidth && img.naturalWidth < 120);
}

function zoomable(root: HTMLElement): HTMLImageElement[] {
  return [...root.querySelectorAll<HTMLImageElement>("img")].filter(canZoom);
}

function enhanceCode(root: HTMLElement): () => void {
  const blocks = [...root.querySelectorAll<HTMLPreElement>("pre")].filter((pre) => pre.textContent?.trim());
  if (!blocks.length) return () => {};
  let disposed = false;
  const timers = new Set<ReturnType<typeof setTimeout>>();
  let highlighter: Promise<typeof import("./highlight")> | undefined;
  const pending = new Map<Element, { code: HTMLElement; source: string; label: HTMLElement }>();
  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      const block = pending.get(entry.target);
      if (!block) continue;
      pending.delete(entry.target);
      observer.unobserve(entry.target);
      colour(block.code, block.source, block.label);
    }
  }, { rootMargin: "200px 0px" });
  const observe = (pre: HTMLPreElement, code: HTMLElement, source: string, label: HTMLElement) => {
    pending.set(pre, { code, source, label });
    observer.observe(pre);
  };
  for (const pre of blocks) {
    const code = pre.querySelector("code") ?? pre;
    const source = code.textContent ?? "";
    const wrapped = pre.parentElement?.classList.contains("code-block");
    if (wrapped) {
      const label = pre.parentElement!.querySelector<HTMLElement>(".code-block-head span");
      if (!code.classList.contains("hljs") && label) observe(pre, code, source, label);
      continue;
    }
    const shell = document.createElement("div");
    shell.className = "code-block";
    const head = document.createElement("div");
    head.className = "code-block-head";
    const label = document.createElement("span");
    label.textContent = "代码";
    const button = document.createElement("button");
    button.type = "button";
    button.className = "code-block-copy";
    button.textContent = "复制";
    button.setAttribute("aria-label", "复制代码");
    button.addEventListener("click", async () => {
      let ok = true;
      try {
        await navigator.clipboard.writeText(source);
      } catch {
        ok = false;
      }
      button.dataset.status = ok ? "copied" : "error";
      button.textContent = ok ? "已复制" : "请手动复制";
      const timer = setTimeout(() => {
        timers.delete(timer);
        button.dataset.status = "";
        button.textContent = "复制";
      }, ok ? 1800 : 2400);
      timers.add(timer);
    });
    head.append(label, button);
    pre.parentNode?.insertBefore(shell, pre);
    shell.append(head, pre);
    observe(pre, code, source, label);
  }
  function colour(code: HTMLElement, source: string, label: HTMLElement) {
    void (highlighter ??= import("./highlight"))
      .then(({ highlightCode }) => {
        if (disposed || !code.isConnected || code.classList.contains("hljs")) return;
        const coloured = highlightCode(source);
        if (!coloured) return;
        code.innerHTML = coloured.html;
        code.classList.add("hljs");
        label.textContent = coloured.label;
      })
      .catch(() => {});
  }
  return () => {
    disposed = true;
    observer.disconnect();
    pending.clear();
    for (const t of timers) clearTimeout(t);
  };
}

export function ArticleBody({ html }: { html: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [images, setImages] = useState<LightboxImage[]>([]);
  const [open, setOpen] = useState<number | null>(null);
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const cleanCode = enhanceCode(root);
    const mark = (img: HTMLImageElement) => {
      if (canZoom(img)) {
        img.classList.add("zoomable");
        img.tabIndex = 0;
        img.setAttribute("role", "button");
        img.setAttribute("aria-label", img.alt ? `查看大图：${img.alt}` : "查看大图");
      } else if (img.classList.contains("zoomable")) {
        img.classList.remove("zoomable");
        img.removeAttribute("tabindex");
        img.removeAttribute("role");
        img.removeAttribute("aria-label");
      }
    };
    for (const img of root.querySelectorAll("img")) mark(img);
    const onLoad = (e: Event) => {
      if (e.target instanceof HTMLImageElement) mark(e.target);
    };
    const showImage = (e: MouseEvent | KeyboardEvent) => {
      const img = e.target instanceof HTMLImageElement ? e.target : null;
      if (!img || !img.classList.contains("zoomable")) return;
      const list = zoomable(root);
      const index = list.indexOf(img);
      if (index < 0) return;
      e.preventDefault();
      setImages(list.map((i) => ({ src: i.src, alt: i.alt })));
      setOpen(index);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Enter" || e.key === " ") showImage(e);
    };
    root.addEventListener("load", onLoad, true);
    root.addEventListener("click", showImage);
    root.addEventListener("keydown", onKeyDown);
    return () => {
      cleanCode();
      root.removeEventListener("load", onLoad, true);
      root.removeEventListener("click", showImage);
      root.removeEventListener("keydown", onKeyDown);
    };
  }, [html]);
  return <><div ref={ref} className="prose" dangerouslySetInnerHTML={{ __html: html }} /><Lightbox images={images} index={open} onIndex={setOpen} onClose={() => setOpen(null)} /></>;
}

const previews = new Map<string, FeedItemSummary>();
const MAX_PREVIEWS = 40;

export function rememberPreview(item: FeedItemSummary) {
  previews.delete(item.id);
  previews.set(item.id, item);
  if (previews.size > MAX_PREVIEWS) previews.delete(previews.keys().next().value!);
}

export function takePreview(id: string): FeedItemSummary | null {
  const preview = previews.get(id) ?? null;
  previews.delete(id);
  return preview;
}


function PlayMark() {
  return <span className="absolute inset-0 grid place-items-center" aria-hidden="true"><span className="grid size-11 place-items-center rounded-full bg-black/55 text-white ring-1 ring-white/30 backdrop-blur-sm transition-transform duration-200 group-hover:scale-105"><svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" className="ml-0.5"><path d="M7 4.5v15a1 1 0 001.5.87l13-7.5a1 1 0 000-1.74l-13-7.5A1 1 0 007 4.5z" /></svg></span></span>;
}

/**
 * The post's pictures as tiles, all of them (X allows up to nine; list cards show four). Images open in
 * a viewer that steps through them; videos are only a still in our data, so they open the original post.
 */
export function MediaGallery({ media, postUrl }: { media: MediaView[]; postUrl: string }) {
  const [open, setOpen] = useState<number | null>(null);
  const shown = media.slice(0, 9);
  const images = shown.filter((m) => m.kind !== "video");
  const single = shown.length === 1;
  const tile = `group relative overflow-hidden rounded-tile border border-line-soft bg-bg-sunk ${single ? "max-w-[420px]" : "aspect-[16/10]"}`;
  return (
    <><div className={`mt-5 grid gap-2 ${single ? "grid-cols-1" : shown.length === 2 || shown.length === 4 ? "grid-cols-2" : "grid-cols-2 sm:grid-cols-3"}`}>{shown.map((m) => {
          const img = (
            <img src={m.poster ?? m.url} srcSet={m.srcSet} sizes={single ? "auto, (min-width: 460px) 420px, calc(100vw - 32px)" : "auto, (min-width: 800px) 248px, (min-width: 640px) calc(33.333vw - 19px), calc(50vw - 24px)"} width={m.width ?? undefined} height={m.height ?? undefined} decoding="async" alt={m.alt ?? ""} loading="lazy" className={`block w-full object-cover transition-transform duration-300 group-hover:scale-[1.015] ${single ? "max-h-[360px]" : "h-full"}`} style={single && m.width && m.height ? { aspectRatio: `${m.width} / ${m.height}` } : undefined} />
          );
          return m.kind === "video" ? (
            <a key={m.url} href={postUrl} target="_blank" rel="noopener noreferrer" aria-label="打开原推播放视频" className={tile}>{img}<PlayMark /></a>
          ) : (
            <button key={m.url} type="button" onClick={() => setOpen(images.indexOf(m))} aria-label={m.alt ? `查看大图：${m.alt}` : "查看大图"} className={`${tile} cursor-zoom-in`}>{img}</button>
          );
        })}</div><Lightbox images={images.map((m) => ({ src: m.url, alt: m.alt }))} index={open} onIndex={setOpen} onClose={() => setOpen(null)} /></>
  );
}

type Quoted = NonNullable<XPostView["quoted"]>;

function Author({ quoted }: { quoted: Pick<Quoted, "authorName" | "handle"> }) {
  return <><span className="text-ink-4">引用</span><span className="font-semibold text-ink-2">{quoted.authorName || `@${quoted.handle}`}</span>{quoted.authorName && quoted.handle && <span className="text-ink-4">@{quoted.handle}</span>}</>;
}

export function QuotedPost({ quoted, original = false }: { quoted: Quoted; original?: boolean }) {
  const zh = original ? null : quoted.translation;
  return (
    <figure className="mt-6 rounded-tile border border-line px-4 py-3.5"><figcaption className="flex flex-wrap items-baseline gap-x-1.5 text-[13px]"><Author quoted={quoted} /></figcaption><blockquote className="mt-2 whitespace-pre-line text-[15px] leading-[1.75] text-ink-2">{zh ?? quoted.text}</blockquote>{zh && (
        <details className="mt-2 text-[13px] text-ink-4"><summary className="cursor-pointer select-none hover:text-ink-3">原文</summary><p className="mt-1.5 whitespace-pre-line text-[14px] leading-[1.7] text-ink-3">{quoted.text}</p></details>
      )}{quoted.url && (
        <a href={quoted.url} target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex items-center gap-0.5 text-[13px] text-accent hover:text-accent-ink">在 X 查看被引用的帖子 <IconArrowUpRight size={13} /></a>
      )}</figure>
  );
}

export function QuotedLine({ quoted }: { quoted: Omit<Quoted, "url"> }) {
  return <div className="mt-2.5 rounded-tile border border-line-soft px-3 py-2 text-[13px] leading-[1.6]"><div className="flex flex-wrap items-baseline gap-x-1.5"><Author quoted={quoted} /></div><p className="mt-0.5 line-clamp-2 text-ink-3">{quoted.translation ?? quoted.text}</p></div>;
}


// Phones: the article's own bottom toolbar in place of the tab bar — 收藏,
// 目录 for long reads (components/ui/OutlineSheet) and 分享 — sliding away while reading down and
// back on the way up or at the end; and the sheet of the article's further actions.
// 打开原文 is not here: the page has one way out (features/item), and two
// buttons saying the same thing is what made the old page feel busy.

type Starrable = Pick<FeedItemSummary, "id" | "title" | "summary" | "source" | "publishedAt" | "score" | "selected">;

function useReadingDown(): boolean {
  const [down, setDown] = useState(false);
  useEffect(() => {
    let last = window.scrollY;
    let frame = 0;
    const update = () => {
      frame = 0;
      const y = window.scrollY;
      const end = document.documentElement.scrollHeight - window.innerHeight;
      if (y < 80 || y > end - 120) {
        setDown(false);
        last = y;
      } else if (Math.abs(y - last) > 6) {
        setDown(y > last);
        last = y;
      }
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", onScroll);
    };
  }, []);
  return down;
}

function Tool({ icon, label, onClick, pressed }: { icon: ReactNode; label: string; onClick?: () => void; pressed?: boolean }) {
  const cls = `flex flex-col items-center justify-center gap-[2px] text-[12px] transition-colors active:opacity-50 disabled:opacity-40 ${pressed ? "font-semibold text-accent" : "text-ink-3"}`;
  return <button type="button" onClick={onClick} disabled={!onClick} aria-pressed={pressed} className={cls}>{icon}{label}</button>;
}

export function ReaderToolbar({ item, onOutline, onShare }: {
  item: Starrable;
  onOutline?: () => void;
  onShare: () => void;
}) {
  const hidden = useReadingDown();
  const star = useStar(item);
  return (
    <nav aria-label="阅读工具" className={`fixed inset-x-0 bottom-0 z-40 bg-surface/90 pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] shadow-[0_-1px_0_var(--line)] backdrop-blur-xl backdrop-saturate-150 transition-transform duration-300 ease-[var(--ease-out-quart)] lg:hidden ${hidden ? "translate-y-full" : ""}`} ><div className={`mx-auto grid h-[50px] max-w-[640px] ${onOutline ? "grid-cols-3" : "grid-cols-2"}`}><Tool pressed={star.on} onClick={star.toggle} label={star.on ? "已收藏" : "收藏"} icon={
            <span key={star.pulse} className={`flex ${star.pulse ? "anim-bump" : ""}`}>
              <IconBookmark size={22} filled={star.on} />
            </span>
          } />{onOutline && <Tool onClick={onOutline} label="目录" icon={<IconList size={22} />} />}<Tool onClick={onShare} label="分享" icon={<IconShare size={22} />} /></div></nav>
  );
}

export interface ActionRow {
  key: string;
  label: string;
  icon: ReactNode;
  onSelect?: () => void;
  href?: string;
  download?: boolean;
}

export function ActionsSheet({ open, onClose, rows }: { open: boolean; onClose: () => void; rows: ActionRow[] }) {
  const row = "flex h-[52px] w-full items-center gap-3.5 rounded-tile px-3 text-left text-[16px] text-ink transition-colors active:bg-bg-sunk";
  return (
    <Sheet open={open} onClose={onClose} label="更多操作"><ul className="px-2 pt-2">{rows.map((r) => (
          <li key={r.key}>{r.href ? (
              <a href={r.href} download={r.download} onClick={onClose} className={row}><span className="text-ink-3">{r.icon}</span>{r.label}</a>
            ) : (
              <button type="button" onClick={() => {
                  onClose();
                  r.onSelect?.();
                }} className={row} ><span className="text-ink-3">{r.icon}</span>{r.label}</button>
            )}</li>
        ))}</ul></Sheet>
  );
}

/**
 * "事件后续": the other developments of the event this report belongs to, newest first, with a link to
 * the whole event. Loaded after the page so the article renders without waiting for it.
 */
export function StoryFollowups({ story, currentId }: { story: StoryRef; currentId: string }) {
  const [items, setItems] = useState<StoryFollowup[] | null>(null);
  const [more, setMore] = useState(false);
  const anchor = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const controller = new AbortController();
    let started = false;
    setItems(null);
    const load = () => {
      if (started) return;
      started = true;
      fetch(`/api/site/stories/${encodeURIComponent(story.publicId)}/followups`, { signal: controller.signal })
        .then((r) => (r.ok ? r.json() : null))
        .then((body: StoryFollowupsResponse | null) => {
          if (!body || controller.signal.aborted) return;
          setItems(body.items.filter((d) => d.representative.id !== currentId));
          setMore(body.more);
        }).catch(() => {});
    };
    const observer = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) { observer?.disconnect(); load(); }
    }, { rootMargin: "500px" });
    if (observer && anchor.current) observer.observe(anchor.current);
    else load();
    return () => { observer?.disconnect(); controller.abort(); };
  }, [story.publicId, currentId]);
  return <div ref={anchor}><noscript><a href={`/story/${story.publicId}`}>查看事件全部后续</a></noscript>{items && items.length > 0 && <Followups items={items} more={more} story={story} />}</div>;
}

function Followups({items, more, story}: {items: StoryFollowup[]; more: boolean; story: StoryRef}) {
  return (
    <section className="mt-10 border-t border-line pt-5"><div className="mb-2 flex items-center justify-between"><h2 className="text-[14px] font-semibold text-ink">事件后续 <span className="num font-normal text-ink-4">· {items.length}{more ? "+" : ""}</span></h2><MoreLink to={`/story/${story.publicId}`}>查看事件全部</MoreLink></div><ul className="divide-y divide-line-soft">{items.map((d) => (
          <li key={d.factId}><Link viewTransition to={`/items/${d.representative.id}`} className="group flex flex-col gap-0.5 py-2.5 sm:flex-row sm:items-baseline sm:gap-3"><span className="flex min-w-0 flex-1 items-baseline gap-2"><span className="shrink-0 rounded-mark bg-accent-soft px-1 text-[12px] leading-[16px] text-accent">同事件</span><span className="min-w-0 text-[13.5px] leading-snug text-ink-2 group-hover:text-accent sm:truncate">{d.representative.title}</span></span><span className="shrink-0 pl-[46px] text-[12px] text-ink-4 sm:pl-0" suppressHydrationWarning>{d.representative.source.name} · {relativeTime(d.representative.timelineAt)}</span></Link></li>
        ))}</ul></section>
  );
}


export function ContinueCard({ url, label = "打开原文", endMark, lead, onCopy, fallback }: {
  url: string;
  label?: string;
  endMark: string;
  lead: string;
  onCopy: () => void;
  fallback?: React.ReactNode;
}) {
  return <section className="reading-continue" aria-label="继续阅读原文"><div className="reading-endmark">{endMark}</div><h2 className="reading-continue-title">继续阅读原文</h2><p className="reading-continue-lead">{lead}</p><div className="reading-continue-row"><a href={url} target="_blank" rel="noopener noreferrer" className="reading-go">{label}<IconArrowUpRight size={14} /></a><button type="button" onClick={onCopy} className="reading-copy"><IconCopy size={14} />复制链接</button></div><p className="reading-url">原文链接：<span className="mono break-all">{url}</span></p>{fallback && <p className="reading-fallback">{fallback}</p>}</section>;
}


export function ReadingHead({ item }: { item: SiteItemDetail }) {
  const isX = item.channel === "x" && !!item.x;
  const shownAt = item.publishedAt ?? item.discoveredAt;
  const summaryOnly = item.readingMode === "summary-only";
  const fullText = item.reading.mode === "full-text";
  const state = ITEM_COPY.readingModes[item.reading.mode] ?? "";
  return (
    <header className="reading-head"><div className="flex flex-wrap items-center gap-2"><span className="reading-state"><span className="reading-state-dot" aria-hidden="true" />{state}</span>{fullText && (
          <a href={item.links.original} target="_blank" rel="noopener noreferrer" className="reading-origin">{isX ? "在 X 查看原推" : "原文"}<IconArrowUpRight size={13} /></a>
        )}</div>{!isX && <h1 data-page-title="" className="reading-title">{keepShortBookTitles(item.title)}</h1>}{!isX && item.originalTitle && <p className="reading-subtitle">{item.originalTitle}</p>}<div className="reading-meta">{/* Below the widest layout the left rail carries the source and the time; there the row is not repeated. */}<span className="contents 2xl:hidden"><span className="font-semibold text-ink-2">{isX ? item.x!.authorName : item.source.name}</span>{isX && <span>@{item.x!.handle} · X</span>}{item.author && !isX && <span>{item.author}</span>}{!item.publishedAt && <span>本站收录</span>}<span className="inline-flex items-baseline gap-1.5"><time dateTime={shownAt} className="mono">{fullDateTime(shownAt)}</time><span className="text-ink-4" suppressHydrationWarning>{relativeTime(shownAt)}</span></span>{item.selected && (
            <span className="ml-1 lg:hidden">{item.sameEvent ? <SameEventBadge /> : <SelectedBadge />}</span>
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
