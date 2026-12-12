// Phones: the article's own bottom toolbar in place of the tab bar — 收藏,
// 目录 for long reads (components/ui/OutlineSheet) and 分享 — sliding away while reading down and
// back on the way up or at the end; and the sheet of the article's further actions.
// 打开原文 is not here: the page has one way out (features/item/reading/ContinueCard), and two
// buttons saying the same thing is what made the old page feel busy.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router";
import type { FeedItemSummary, StoryFollowup, StoryFollowupsResponse, StoryRef } from "@aihot/contracts/site";
import { MoreLink } from "../../components/ui/Page";
import { Sheet } from "../../components/ui/overlays";
import { IconBookmark, IconList, IconShare } from "../../components/icons";
import { relativeTime } from "../../lib/format";
import { useStar } from "../feed/FeedItem";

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
