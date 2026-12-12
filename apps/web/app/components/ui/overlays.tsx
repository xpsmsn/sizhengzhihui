import { cloneElement, useEffect, useId, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactElement, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { IconArrowLeft, IconArrowRight, IconClose, IconSearch } from "../icons";
import { Form, Link, useLocation, useNavigation } from "react-router";
import { type SearchSuggestions } from "@aihot/contracts/site";
import { addRecentSearch, clearRecentSearches, useRecentSearches } from "../../lib/local-state";

const layers: object[] = [];
let pageOverflow = "";

export function useModal({ open, panel, onClose, initialFocus, returnFocus, onKeyDown }: {
  open: boolean;
  panel: RefObject<HTMLElement | null>;
  onClose: () => void;
  initialFocus?: RefObject<HTMLElement | null>;
  returnFocus?: RefObject<HTMLElement | null>;
  onKeyDown?: (event: KeyboardEvent) => void;
}) {
  const current = useRef({ onClose, onKeyDown });
  current.current = { onClose, onKeyDown };
  useEffect(() => {
    if (!open || !panel.current) return;
    const element = panel.current;
    element.inert = false;
    const opener = returnFocus ? returnFocus.current : (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    const layer = {};
    if (!layers.length) {
      pageOverflow = document.documentElement.style.overflow;
      document.documentElement.style.overflow = "hidden";
    }
    layers.push(layer);
    if (!element.contains(document.activeElement)) (initialFocus?.current ?? element).focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => {
      if (layers.at(-1) !== layer) return;
      if (event.key === "Escape") {
        event.preventDefault();
        current.current.onClose();
      } else if (event.key === "Tab") {
        const focusable = [...element.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea, [tabindex], [contenteditable="true"]')]
          .filter((node) => node.tabIndex >= 0 && !node.matches(":disabled") && !node.closest("[inert]") && node.getClientRects().length > 0 && getComputedStyle(node).visibility !== "hidden");
        event.preventDefault();
        if (!focusable.length) return element.focus({ preventScroll: true });
        const at = focusable.indexOf(document.activeElement as HTMLElement);
        const next = event.shiftKey ? (at <= 0 ? focusable.length - 1 : at - 1) : (at + 1) % focusable.length;
        focusable[next]!.focus();
      } else current.current.onKeyDown?.(event);
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      element.inert = true;
      const wasTop = layers.at(-1) === layer;
      layers.splice(layers.indexOf(layer), 1);
      if (!layers.length) document.documentElement.style.overflow = pageOverflow;
      if (wasTop && opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, [open, panel, initialFocus, returnFocus]);
}

// Enter and leave animations with CSS keyframes instead of an animation library (about 35 KB of
// compressed JavaScript on every page). An element mounts with its entrance class; when it goes away
// it stays mounted with its exit class for `duration`, then unmounts. Reduced motion is handled by the
// global rule in app.css. Content present at the first render never animates in.

type Animatable = ReactElement<{ className?: string; style?: CSSProperties }>;

export function Presence({ show, children, enter, exit, duration }: {
  show: boolean;
  children: Animatable;
  enter: string;
  exit: string;
  duration: number;
}) {
  const [phase, setPhase] = useState<"still" | "in" | "out" | "gone">(show ? "still" : "gone");
  const last = useRef<Animatable>(children);
  if (show) last.current = children;
  const mounted = useRef(false);
  useEffect(() => {
    if (!mounted.current) {
      mounted.current = true;
      return;
    }
    if (show) {
      setPhase("in");
      return;
    }
    setPhase((p) => (p === "gone" ? p : "out"));
    const timer = setTimeout(() => setPhase((p) => (p === "out" ? "gone" : p)), duration);
    return () => clearTimeout(timer);
  }, [show, duration]);
  if (!show && phase === "gone") return null;
  const child = show ? children : last.current;
  const cls = !show ? exit : phase === "in" ? enter : "";
  return cloneElement(child, { className: `${child.props.className ?? ""} ${cls}`.trim() });
}

/**
 * A block that opens to its natural height and closes to nothing (grid rows 0fr ↔ 1fr). Only the height
 * is clipped, so rows inside may still reach past its sides (phone rows run to the screen's edges).
 */
export function Collapse({ open, children, duration = 240, className = "" }: { open: boolean; children: ReactNode; duration?: number; className?: string }) {
  return <Presence show={open} enter="anim-collapse-in" exit="anim-collapse-out" duration={duration}><div className={`grid ${className}`} style={{ "--anim-ms": `${duration}ms` } as CSSProperties}><div className="min-h-0 overflow-x-visible overflow-y-clip">{children}</div></div></Presence>;
}

// The phone's bottom sheet: slides up over a dimmed page, follows the finger down from its handle (or
// from its content once that is scrolled to the top) and closes when let go far or fast enough. While
// open the page behind does not scroll, focus stays inside, and Escape or the backdrop closes it.

const CLOSE_DISTANCE = 110;
const CLOSE_VELOCITY = 0.6; // px per ms

export function Sheet({ open, onClose, title, children, label, centered = false }: {
  open: boolean;
  onClose: () => void;
  centered?: boolean;
  title?: ReactNode;
  children: ReactNode;
  label?: string;
}) {
  const titleId = useId();
  const panel = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const handle = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useModal({ open, panel, onClose });
  useEffect(() => {
    if (!open) return;
    const el = panel.current;
    if (el) el.style.transform = "";
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const el = panel.current;
    const content = body.current;
    const grip = handle.current;
    if (!el || !grip) return;
    let drag: { y0: number; y: number; t: number; v: number } | null = null;
    const begin = (y: number) => {
      drag = { y0: y, y, t: performance.now(), v: 0 };
      el.style.transition = "none";
    };
    const follow = (y: number) => {
      if (!drag) return;
      const now = performance.now();
      drag.v = (y - drag.y) / Math.max(1, now - drag.t);
      drag.y = y;
      drag.t = now;
      el.style.transform = `translateY(${Math.max(0, y - drag.y0)}px)`;
    };
    const release = (cancelled = false) => {
      if (!drag) return;
      const moved = drag.y - drag.y0;
      const fast = drag.v > CLOSE_VELOCITY && performance.now() - drag.t < 100;
      drag = null;
      el.style.transition = "transform 260ms cubic-bezier(0.22, 1, 0.36, 1)";
      if (!cancelled && (moved > CLOSE_DISTANCE || (fast && moved > 12))) close.current();
      else el.style.transform = "";
    };
    const onGripUp = () => release();
    const cancel = () => release(true);
    const onGripDown = (e: PointerEvent) => {
      if (!e.isPrimary) return cancel();
      if (e.pointerType === "mouse" && e.button !== 0) return;
      if (e.target instanceof Element && e.target.closest("button, a")) return;
      grip.setPointerCapture(e.pointerId);
      begin(e.clientY);
    };
    const onGripMove = (e: PointerEvent) => follow(e.clientY);
    grip.addEventListener("pointerdown", onGripDown);
    grip.addEventListener("pointermove", onGripMove);
    grip.addEventListener("pointerup", onGripUp);
    grip.addEventListener("pointercancel", cancel);
    let touchY: number | null = null;
    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) return onTouchCancel();
      touchY = content && content.scrollTop <= 0 ? e.touches[0]!.clientY : null;
    };
    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length !== 1) return onTouchCancel();
      if (touchY === null) return;
      const y = e.touches[0]!.clientY;
      if (!drag) {
        if (y - touchY < 6) {
          if (y < touchY) touchY = null; // scrolling the content up: leave it to the browser
          return;
        }
        begin(touchY);
      }
      e.preventDefault();
      follow(y);
    };
    const onTouchEnd = () => {
      touchY = null;
      release();
    };
    const onTouchCancel = () => {
      touchY = null;
      cancel();
    };
    content?.addEventListener("touchstart", onTouchStart, { passive: true });
    content?.addEventListener("touchmove", onTouchMove, { passive: false });
    content?.addEventListener("touchend", onTouchEnd);
    content?.addEventListener("touchcancel", onTouchCancel);
    return () => {
      grip.removeEventListener("pointerdown", onGripDown);
      grip.removeEventListener("pointermove", onGripMove);
      grip.removeEventListener("pointerup", onGripUp);
      grip.removeEventListener("pointercancel", cancel);
      content?.removeEventListener("touchstart", onTouchStart);
      content?.removeEventListener("touchmove", onTouchMove);
      content?.removeEventListener("touchend", onTouchEnd);
      content?.removeEventListener("touchcancel", onTouchCancel);
    };
  }, [open]);
  if (typeof document === "undefined") return null;
  return createPortal(
    <Presence show={open} enter="anim-fade-in" exit="anim-fade-out" duration={220}><div className={`fixed inset-0 z-[70] flex flex-col justify-end ${centered ? "sm:items-center sm:justify-center sm:p-6" : ""}`}><button type="button" aria-label="关闭" tabIndex={-1} onClick={onClose} className="absolute inset-0 cursor-default bg-[rgba(8,14,15,0.42)]" /><div ref={panel} role="dialog" aria-modal="true" aria-labelledby={title ? titleId : undefined} aria-label={title ? undefined : label} tabIndex={-1} className={`sheet-panel anim-sheet-in relative mx-auto flex max-h-[88dvh] w-full max-w-[640px] flex-col rounded-t-sheet bg-surface shadow-[0_-12px_40px_rgba(0,0,0,0.16)] outline-none ${centered ? "sm:w-auto sm:min-w-[400px] sm:rounded-sheet sm:pb-2" : ""}`} ><div ref={handle} className="touch-none select-none"><span aria-hidden="true" className={`mx-auto mt-[7px] block h-[5px] w-9 rounded-full bg-line-strong ${centered ? "sm:invisible" : ""}`} />{title && (
              <div className="flex min-h-12 items-center gap-3 pl-5 pr-2"><h2 id={titleId} className="min-w-0 flex-1 text-[17px] font-bold leading-snug text-ink">{title}</h2><button type="button" aria-label="关闭" onClick={onClose} className="grid size-11 shrink-0 place-items-center rounded-full text-ink-3"><span className="grid size-[30px] place-items-center rounded-full bg-bg-sunk dark:bg-bg-muted"><IconClose size={15} strokeWidth={2} /></span></button></div>
            )}</div><div ref={body} className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-[max(16px,env(safe-area-inset-bottom))]">{children}</div></div></div></Presence>,
    document.body,
  );
}

export interface LightboxImage {
  src: string;
  alt?: string | null;
}

/**
 * Pictures shown full size over the page. While open, keyboard focus stays in the viewer (Tab moves
 * between its buttons), the page behind does not scroll, Escape closes it and the arrow keys move
 * between pictures; closing puts focus back where it was. On touch screens a picture follows the finger:
 * sideways to the next or previous one, down to close; two fingers zoom as the browser does.
 */
export function Lightbox({ images, index, onIndex, onClose }: { images: LightboxImage[]; index: number | null; onIndex: (i: number) => void; onClose: () => void }) {
  const open = index !== null && !!images[index];
  const dialog = useRef<HTMLDivElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const state = useRef({ index, count: images.length, onIndex, onClose });
  state.current = { index, count: images.length, onIndex, onClose };
  useModal({
    open,
    panel: dialog,
    initialFocus: closeButton,
    onClose,
    onKeyDown: (e) => {
      if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
      const { index: at, count, onIndex: go } = state.current;
      if (at !== null && count > 1) go((at + (e.key === "ArrowRight" ? 1 : -1) + count) % count);
      e.preventDefault();
    },
  });
  const img = useRef<HTMLImageElement>(null);
  const drag = useRef<{ x: number; y: number; dx: number; dy: number; axis: "x" | "y" | null; moved: boolean } | null>(null);
  const suppressTap = useRef(false);
  const zoomed = () => (window.visualViewport?.scale ?? 1) > 1.01;
  const place = (dx: number, dy: number, animate: boolean) => {
    const el = img.current;
    const backdrop = dialog.current;
    if (!el || !backdrop) return;
    el.style.transition = animate ? "transform 220ms cubic-bezier(0.22, 1, 0.36, 1)" : "none";
    el.style.transform = dx || dy ? `translate(${dx}px, ${dy}px)` : "";
    backdrop.style.backgroundColor = dy > 0 ? `rgba(0, 0, 0, ${Math.max(0.3, 0.85 - dy / 600)})` : "";
  };
  const cancelDrag = () => {
    suppressTap.current = true;
    drag.current = null;
    place(0, 0, true);
  };
  const onTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length !== 1 || zoomed()) return cancelDrag();
    suppressTap.current = false;
    drag.current = e.target instanceof Element && e.target.closest("button") ? null : { x: e.touches[0]!.clientX, y: e.touches[0]!.clientY, dx: 0, dy: 0, axis: null, moved: false };
  };
  const onTouchMove = (e: React.TouchEvent) => {
    if (e.touches.length !== 1 || zoomed()) return cancelDrag();
    const d = drag.current;
    if (!d) return;
    d.dx = e.touches[0]!.clientX - d.x;
    d.dy = e.touches[0]!.clientY - d.y;
    if (!d.axis && Math.hypot(d.dx, d.dy) > 8) d.axis = Math.abs(d.dx) > Math.abs(d.dy) ? "x" : "y";
    if (!d.axis) return;
    d.moved = true;
    if (d.axis === "x" && images.length > 1) place(d.dx, 0, false);
    else if (d.axis === "y") place(0, Math.max(0, d.dy), false);
  };
  const onTouchEnd = (e: React.TouchEvent) => {
    if (e.touches.length || zoomed()) return cancelDrag();
    const d = drag.current;
    if (!d?.moved) return;
    suppressTap.current = true;
    drag.current = null;
    const { index: at, count, onIndex: go, onClose: close } = state.current;
    if (d.axis === "x" && count > 1 && at !== null && Math.abs(d.dx) > 60) {
      place(0, 0, false);
      go((at + (d.dx < 0 ? 1 : -1) + count) % count);
    } else if (d.axis === "y" && d.dy > 110) {
      close();
    } else {
      place(0, 0, true);
    }
  };
  const tappedAfterDrag = () => {
    const moved = suppressTap.current;
    suppressTap.current = false;
    drag.current = null;
    return moved;
  };
  const current = open ? images[index!]! : null;
  const many = images.length > 1;
  const nav = "absolute top-1/2 grid size-11 -translate-y-1/2 place-items-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/20";
  if (typeof document === "undefined") return null;
  return createPortal(
    <Presence show={open} enter="anim-fade-in" exit="anim-fade-out" duration={160}><div ref={dialog} role="dialog" aria-modal="true" tabIndex={-1} aria-label={many && index !== null ? `图片 ${index + 1} / ${images.length}` : "图片"} onClick={() => {
          if (!tappedAfterDrag()) onClose();
        }} onTouchStart={onTouchStart} onTouchMove={onTouchMove} onTouchEnd={onTouchEnd} onTouchCancel={cancelDrag} className="fixed inset-0 z-[80] grid cursor-zoom-out touch-pinch-zoom place-items-center bg-black/85 p-4 sm:p-10" >{current && (
          <img ref={img} key={current.src} src={current.src} decoding="async" alt={current.alt ?? ""} className="lightbox-img anim-zoom-in min-h-0 min-w-0 max-h-[calc(100dvh-5rem)] max-w-full rounded-control object-contain shadow-2xl" />
        )}<button ref={closeButton} type="button" aria-label="关闭" onClick={(e) => { e.stopPropagation(); onClose(); }} className="absolute right-[max(16px,env(safe-area-inset-right))] top-[max(16px,env(safe-area-inset-top))] grid size-11 place-items-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/20"><IconClose size={18} /></button>{many && index !== null && (
          <><button type="button" aria-label="上一张" onClick={(e) => { e.stopPropagation(); onIndex((index - 1 + images.length) % images.length); }} className={`${nav} left-[max(12px,env(safe-area-inset-left))] sm:left-5`}><IconArrowLeft size={18} /></button><button type="button" aria-label="下一张" onClick={(e) => { e.stopPropagation(); onIndex((index + 1) % images.length); }} className={`${nav} right-[max(12px,env(safe-area-inset-right))] sm:right-5`}><IconArrowRight size={18} /></button><span className="num pointer-events-none absolute bottom-4 left-1/2 -translate-x-1/2 rounded-full bg-black/40 px-2.5 py-0.5 text-[12px] text-white/85">{index + 1} / {images.length}</span></>
        )}</div></Presence>, document.body
  );
}

export interface OutlineEntry {
  id: string;
  text: string;
  level: number;
  mark?: string;
  note?: string;
}

/**
 * Scrolls an anchor to the top (its scroll margin keeps it clear of the bar) and puts it in the address
 * without a new history entry: back still leaves the page for the one it came from, at its position.
 */
export function scrollToAnchor(id: string) {
  const target = document.getElementById(id);
  if (!target) return;
  target.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
  history.replaceState(history.state, "", `${location.pathname}${location.search}#${id}`);
}

export function OutlineSheet({ open, onClose, outline, title = "目录" }: { open: boolean; onClose: () => void; outline: OutlineEntry[]; title?: string }) {
  const [current, setCurrent] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    const bar = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--bar-h")) || 48;
    let at: string | null = null;
    for (const o of outline) {
      const el = document.getElementById(o.id);
      if (el && el.getBoundingClientRect().top <= bar + 24) at = o.id;
    }
    setCurrent(at);
  }, [open, outline]);
  let n = 0;
  return (
    <Sheet open={open} onClose={onClose} title={title}><ol className="px-3">{outline.map((o) => {
          const top = o.level <= 2;
          if (top && o.mark === undefined) n += 1;
          const mark = o.mark ?? (top ? String(n).padStart(2, "0") : "");
          const on = o.id === current;
          return (
            <li key={o.id}><a href={`#${o.id}`} onClick={(e) => {
                  e.preventDefault();
                  onClose();
                  requestAnimationFrame(() => scrollToAnchor(o.id));
                }} aria-current={on ? "location" : undefined} className={`flex min-h-12 items-center gap-3 rounded-tile px-2 py-2 transition-colors active:bg-bg-sunk ${on ? "bg-accent-softer text-accent" : ""} ${top ? "" : "pl-9"}`} >{top && <span className={`mono w-5 shrink-0 text-[13px] ${on ? "font-bold" : "text-ink-4"}`}>{mark}</span>}<span className={`min-w-0 flex-1 leading-[1.45] ${top ? "text-[15.5px]" : "text-[14px]"} ${on ? "font-semibold" : top ? "text-ink-2" : "text-ink-3"}`}>{o.text}</span>{on ? <span className="shrink-0 text-[12px] font-semibold">正在读</span> : o.note && <span className="num shrink-0 text-[12px] text-ink-4">{o.note}</span>}</a></li>
          );
        })}</ol></Sheet>
  );
}

// Phone search: opens over the page from the bars' magnifier with the keyboard
// already up — the field is focused inside the same tap, which iOS requires — and searches 全部动态
// (/all?q=…). Below the field: this browser's recent searches, topics to browse and what is hot now.

let overlay: HTMLDivElement | null = null;
let field: HTMLInputElement | null = null;
const opener: { current: HTMLElement | null } = { current: null };
let open = false;
let openedAt = "default";
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
function setOpen(next: boolean) {
  open = next;
  for (const l of listeners) l();
}

export function openSearch(query = "", trigger?: HTMLElement) {
  if (!open) opener.current = trigger ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
  openedAt = (window.history.state as { key?: string } | null)?.key ?? "default";
  if (overlay && field) {
    overlay.inert = false; // closed, it is inert, and nothing inside an inert overlay takes focus
    field.value = query;
    field.focus({ preventScroll: true });
  }
  setOpen(true);
}

let suggestions: Promise<SearchSuggestions> | null = null;

function loadSuggestions() {
  suggestions ??= fetch('/api/site/search/suggestions')
    .then(r => { if (!r.ok) throw new Error(String(r.status)); return r.json() as Promise<SearchSuggestions>; })
    .finally(() => { suggestions = null; });
  return suggestions;
}

const RANK_COLOR = ["text-rank-1", "text-rank-2", "text-rank-3"];

export function SearchOverlay() {
  const shown = useSyncExternalStore(subscribe, () => open, () => false);
  const panel = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [hasText, setHasText] = useState(false);
  const recent = useRecentSearches();
  const navigation = useNavigation();
  const { key } = useLocation();
  const [more, setMore] = useState<Awaited<ReturnType<typeof loadSuggestions>> | null>(null);
  useModal({ open: shown, panel, initialFocus: input, returnFocus: opener, onClose: close });
  useEffect(() => {
    overlay = panel.current;
    field = input.current;
    return () => {
      overlay = null;
      field = null;
      setOpen(false);
    };
  }, []);
  useEffect(() => {
    if (!shown) return;
    let active = true;
    setHasText(!!input.current?.value);
    setMore(null);
    void loadSuggestions().then(value => { if (active) setMore(value); }).catch(() => {});
    const desktop = window.matchMedia("(min-width: 961px)");
    const onResize = () => { if (desktop.matches) close(); };
    onResize();
    desktop.addEventListener("change", onResize);
    return () => {
      active = false;
      desktop.removeEventListener("change", onResize);
    };
  }, [shown]);
  useEffect(() => {
    if (navigation.state === "loading" && open) close();
  }, [navigation.state]);
  useEffect(() => {
    if (openedAt !== key && open) close();
  }, [key]);
  function close() {
    input.current?.blur();
    setOpen(false);
  }
  const companies = (more?.topics ?? []).filter((t) => t.group === "company").slice(0, 6);
  const chip = "inline-flex h-11 max-w-full items-center rounded-full px-3.5 text-[14px] transition-colors";
  return (
    <div ref={panel} role="dialog" aria-modal="true" aria-label="搜索" tabIndex={-1} inert={!shown} className={`fixed inset-0 z-[75] flex flex-col bg-bg pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] transition-[opacity,transform] duration-200 ease-[var(--ease-out-quart)] lg:hidden ${shown ? "translate-y-0 opacity-100" : "pointer-events-none -translate-y-1 opacity-0"}`} ><Form method="get" action="/all" role="search" onSubmit={(e) => {
          const q = input.current?.value.trim() ?? "";
          if (!q) {
            e.preventDefault();
            return;
          }
          addRecentSearch(q);
        }} className="flex h-14 shrink-0 items-center gap-1 pl-4 pr-1 pt-[env(safe-area-inset-top)]" ><label className="relative flex-1"><span className="sr-only">搜索标题、摘要和正文</span><IconSearch size={18} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-ink-4" /><input ref={input} name="q" type="search" onInput={(e) => setHasText(!!e.currentTarget.value)} tabIndex={shown ? 0 : -1} placeholder="搜索标题、摘要和正文" maxLength={200} autoComplete="off" enterKeyHint="search" className="h-10 w-full rounded-full bg-surface pl-10 pr-9 text-[16px] text-ink outline-none ring-1 ring-inset ring-line-strong transition-shadow placeholder:text-ink-4 focus:ring-accent focus:shadow-[0_0_0_3px_var(--accent-soft)] [&::-webkit-search-cancel-button]:hidden" />{hasText && (
            <button type="button" aria-label="清空" tabIndex={shown ? 0 : -1} onClick={() => {
                if (input.current) input.current.value = "";
                setHasText(false);
                input.current?.focus();
              }} className="absolute right-1 top-1/2 grid size-11 -translate-y-1/2 place-items-center rounded-full text-ink-4" ><IconClose size={15} /></button>
          )}</label><button type="button" tabIndex={shown ? 0 : -1} onClick={close} className="h-11 shrink-0 px-3 text-[16px] text-accent">取消</button></Form>{shown && (
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-[max(24px,env(safe-area-inset-bottom))]">{recent.length > 0 && (
            <section className="pt-3"><div className="flex items-center justify-between"><h2 className="text-[13px] font-semibold text-ink-3">最近搜索</h2><button type="button" onClick={clearRecentSearches} className="-mr-2 h-11 px-2 text-[13px] text-ink-4">清除</button></div><div className="mt-1.5 flex flex-wrap gap-2">{recent.map((q) => (
                  <Link key={q} to={`/all?q=${encodeURIComponent(q)}`} onClick={() => addRecentSearch(q)} className={`${chip} bg-surface text-ink-2 ring-1 ring-inset ring-line active:bg-bg-sunk`}><span className="truncate">{q}</span></Link>
                ))}</div></section>
          )}{companies.length > 0 && (
            <section className="pt-6"><h2 className="text-[13px] font-semibold text-ink-3">按主题找</h2><div className="mt-2.5 flex flex-wrap gap-2">{companies.map((t) => (
                  <Link viewTransition key={t.slug} to={`/topics/${t.slug}`} className={`${chip} bg-bg-sunk text-ink-2 ring-1 ring-inset ring-line-soft active:bg-bg-muted dark:bg-bg-muted/60`}><span className="truncate">{t.name}</span></Link>
                ))}<Link viewTransition to="/topics" className={`${chip} gap-0.5 font-medium text-accent`}>全部 {more!.topics.length} 个主题</Link></div></section>
          )}{(more?.hot.length ?? 0) > 0 && (
            <section className="pt-6"><h2 className="text-[13px] font-semibold text-ink-3">正在热议</h2><ol className="mt-1 divide-y divide-line-soft">{more!.hot.map((h, i) => (
                  <li key={h.to}><Link viewTransition to={h.to} className="grid h-12 grid-cols-[18px_minmax(0,1fr)] items-center gap-x-3 active:opacity-60"><span className={`num text-center text-[15px] font-black ${RANK_COLOR[i] ?? "text-rank-rest"}`}>{h.rank}</span><span className="truncate text-[15px] text-ink">{h.title}</span></Link></li>
                ))}</ol></section>
          )}</div>
      )}</div>
  );
}
