import { useState } from "react";
import { type MediaView, type XPostView } from "@aihot/contracts/site";
import { Lightbox } from "../../components/ui/overlays";
import { IconArrowUpRight } from "../../components/icons";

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
