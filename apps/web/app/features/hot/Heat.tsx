import { HOT_FACE_LIMIT, type HotEntryView, type HotParticipant } from "@aihot/contracts/site";
import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { SourceAvatar } from "../../components/ui/labels";

// Geometry shared by the heat charts: hourly values split into runs at unobserved hours, each run drawn
// as a monotone curve, which bends smoothly but never overshoots a reading (no peak above the real
// peak, no dip below zero), so the smoothing changes the look and not the numbers. Unobserved hours
// are never drawn: the curve and its wash stop at them.

export type Pt = readonly [x: number, y: number];

export function observedRuns(values: ReadonlyArray<number | null>): number[][] {
  const runs: number[][] = [];
  let run: number[] = [];
  values.forEach((v, i) => {
    if (v !== null) run.push(i);
    else if (run.length) {
      runs.push(run);
      run = [];
    }
  });
  if (run.length) runs.push(run);
  return runs;
}

const f = (n: number) => +n.toFixed(2);

export function curvePath(pts: readonly Pt[]): string {
  const n = pts.length;
  if (n === 0) return "";
  if (n === 1) return `M${f(pts[0]![0])} ${f(pts[0]![1])}h0`;
  const slope: number[] = [];
  for (let i = 0; i < n - 1; i++) slope.push((pts[i + 1]![1] - pts[i]![1]) / (pts[i + 1]![0] - pts[i]![0] || 1));
  const tangent = pts.map((_, i) => {
    if (i === 0) return slope[0]!;
    if (i === n - 1) return slope[n - 2]!;
    const a = slope[i - 1]!;
    const b = slope[i]!;
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  });
  let d = `M${f(pts[0]![0])} ${f(pts[0]![1])}`;
  for (let i = 0; i < n - 1; i++) {
    const [x0, y0] = pts[i]!;
    const [x1, y1] = pts[i + 1]!;
    const h = (x1 - x0) / 3;
    d += `C${f(x0 + h)} ${f(y0 + tangent[i]! * h)} ${f(x1 - h)} ${f(y1 - tangent[i + 1]! * h)} ${f(x1)} ${f(y1)}`;
  }
  return d;
}

export function areaPath(pts: readonly Pt[], base: number): string {
  if (pts.length < 2) return "";
  return `${curvePath(pts)}L${f(pts[pts.length - 1]![0])} ${f(base)}L${f(pts[0]![0])} ${f(base)}Z`;
}

export function Delta({ trend, pct, className = "" }: { trend: HotEntryView["trend"]; pct: number | null; className?: string }) {
  const base = `inline-flex h-[22px] shrink-0 items-center gap-0.5 rounded-full px-2 text-[12px] font-medium tabular-nums ${className}`;
  if (trend === "unknown") return null; // 思政领域热度变化平缓：部分信源采集暂时落后时不做比较，直接不显示，与首页近期关注行为一致。
  if (trend === "new" || pct === null) return <span className={`${base} bg-accent-soft text-accent`}>新上榜</span>;
  if (trend === "flat") return <span className={`${base} bg-bg-sunk text-ink-4 dark:bg-bg-muted/60`} title="较 6 小时前">持平</span>;
  const up = trend === "up";
  return <span className={`${base} ${up ? "bg-hot-soft text-hot" : "bg-bg-sunk text-ink-4 dark:bg-bg-muted/60"}`} title="较 6 小时前">{up ? "↑" : "↓"} {Math.abs(Math.round(pct))}%</span>;
}

/**
 * Who is talking about a hot story: overlapping faces of the 精选组 sources in the order the server
 * gives (T1, T1.5, T2), then a count for everyone else, 氛围组 included. Hover lists every name; where
 * the faces are their own control (not inside a link), a tap or Enter opens the list, so phones and
 * keyboards reach it too.
 */
export function Faces({ participants, total, size = 24, interactive = true }: { participants: HotParticipant[]; total: number; size?: number; interactive?: boolean }) {
  const shown = participants.filter((p) => p.kind === "editorial").slice(0, HOT_FACE_LIMIT);
  const rest = total - shown.length;
  const names = participants.map((p) => p.name).join("、");
  const faces = (
    <>{shown.map((p, i) => (
        <span key={p.name} className={`rounded-full ring-2 ring-surface ${i ? "-ml-1.5" : ""}`}><SourceAvatar name={p.name} iconUrl={p.iconUrl} iconSrcSet={p.iconSrcSet} size={size} /></span>
      ))}{rest > 0 && (
        <span className="-ml-1.5 inline-flex items-center justify-center rounded-full bg-bg-sunk px-1.5 text-[12px] font-medium text-ink-3 ring-2 ring-surface dark:bg-bg-muted" style={{ height: size, minWidth: size }}>+{rest}</span>
      )}</>
  );
  if (!interactive) {
    return <span className="relative z-10 flex shrink-0 items-center" title={names}>{faces}</span>;
  }
  return <FacesButton participants={participants} total={total} names={names}>{faces}</FacesButton>;
}

function FacesButton({ participants, total, names, children }: { participants: HotParticipant[]; total: number; names: string; children: React.ReactNode }) {
  const [at, setAt] = useState<{ top: number; left: number } | null>(null);
  const open = at !== null;
  const root = useRef<HTMLSpanElement>(null);
  const popup = useRef<HTMLSpanElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    const close = () => setAt(null);
    const onDown = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node) && !popup.current?.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", close, { passive: true });
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", close);
      window.removeEventListener("resize", close);
    };
  }, [open]);
  const editorial = participants.filter((p) => p.kind === "editorial");
  const signal = participants.filter((p) => p.kind !== "editorial");
  const more = total - participants.length;
  return (
    <span ref={root} className="relative z-10 inline-flex shrink-0"><button type="button" title={names} aria-expanded={open} aria-controls={id} aria-label={`${total} 位参与者，查看名单`} onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (open) return setAt(null);
          const r = e.currentTarget.getBoundingClientRect();
          const below = window.innerHeight - r.bottom > 240;
          setAt({ top: below ? r.bottom + 6 : Math.max(8, r.top - 6 - 240), left: Math.min(Math.max(8, r.left), document.documentElement.clientWidth - 248) });
        }} className="-m-1 flex items-center rounded-full p-1 outline-offset-2" >{children}</button>{open && createPortal(
        <span ref={popup} id={id} role="dialog" aria-label="参与讨论的来源" style={at} className="fixed z-50 max-h-[240px] w-[240px] overflow-y-auto rounded-control border border-line bg-raised p-3 text-[12.5px] leading-relaxed text-ink-2 shadow-[var(--shadow-pop)]">{editorial.length > 0 && (
            <><span className="block text-[12px] font-semibold text-ink-4">精选组</span><span className="mt-0.5 block">{editorial.map((p) => p.name).join("、")}</span></>
          )}{signal.length > 0 && (
            <><span className={`block text-[12px] font-semibold text-ink-4 ${editorial.length ? "mt-2" : ""}`}>氛围组</span><span className="mt-0.5 block">{signal.map((p) => p.name).join("、")}</span></>
          )}{more > 0 && <span className="mt-2 block text-[12px] text-ink-4">另有 {more} 位未列出</span>}</span>, document.body
      )}</span>
  );
}

// The small 24-hour heat curve beside a hot-list entry, over a wash of its colour that fades to the
// baseline, ending in a dot for now. Hours without a comparable snapshot break the curve rather than
// being drawn as zero; with fewer than three observed hours nothing is drawn. The curve fills whatever
// box the class gives it: strokes and the dot keep their size however the box stretches.
export function Sparkline({ values, className = "h-6 w-[88px]" }: { values: Array<number | null>; className?: string }) {
  const id = `spark${useId().replace(/[^\w-]/g, "")}`;
  const W = 100;
  const H = 100;
  const seen = values.filter((v): v is number => v !== null);
  if (seen.length < 3) return <span className={`block ${className}`} aria-hidden="true" />;
  const max = Math.max(...seen) || 1;
  const x = (i: number) => (i / Math.max(1, values.length - 1)) * W;
  const y = (v: number) => (1 - v / max) * H;
  const runs = observedRuns(values).map((run) => run.map((i): Pt => [x(i), y(values[i]!)]));
  const end = runs[runs.length - 1]!.at(-1)!;
  const dot = `M${end[0]} ${end[1]}h0`;
  const gaps = seen.length < values.length;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className={`overflow-visible text-accent ${className}`} role="img" aria-label={`近 24 小时热度走势${gaps ? "，部分时段缺少可比数据" : ""}`}><defs><linearGradient id={id} x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="currentColor" stopOpacity="0.2" /><stop offset="1" stopColor="currentColor" stopOpacity="0" /></linearGradient></defs>{runs.map((pts) => (
        <path key={`a${pts[0]![0]}`} d={areaPath(pts, H)} fill={`url(#${id})`} />
      ))}{runs.map((pts) => (
        <path key={`l${pts[0]![0]}`} d={curvePath(pts)} fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
      ))}<path d={dot} stroke="currentColor" strokeOpacity="0.18" strokeWidth="11" strokeLinecap="round" vectorEffect="non-scaling-stroke" /><path d={dot} stroke="var(--surface)" strokeWidth="6.5" strokeLinecap="round" vectorEffect="non-scaling-stroke" /><path d={dot} stroke="currentColor" strokeWidth="4.5" strokeLinecap="round" vectorEffect="non-scaling-stroke" /></svg>
  );
}
