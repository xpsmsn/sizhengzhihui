import { useState, type ReactNode } from "react";
import { ITEM_COPY } from "@aihot/site";
import { sourceInitial } from "../../lib/format";

type Tone = "selected" | "accent" | "amber" | "hot" | "ok" | "neutral";

const TONES: Record<Tone, string> = {
  selected: "bg-amber-soft text-amber-ink",
  accent: "bg-accent-soft text-accent",
  amber: "bg-amber-soft text-amber-ink",
  hot: "bg-hot-soft text-hot",
  ok: "bg-ok-soft text-ok",
  neutral: "bg-bg-sunk text-ink-3 border border-line-soft",
};

export function Badge({ tone = "neutral", dot = false, children, className = "", title }: { tone?: Tone; dot?: boolean; children: ReactNode; className?: string; title?: string }) {
  return <span title={title} className={`inline-flex h-[18px] shrink-0 items-center gap-1 rounded-full px-2 text-[12px] font-medium leading-none ${TONES[tone]} ${className}`}>{dot && <span className="size-[5px] rounded-full bg-current" aria-hidden="true" />}{children}</span>;
}

export function SelectedBadge() {
  return <Badge tone="selected" dot>精选</Badge>;
}

export function SameEventBadge() {
  return <Badge title="同一新闻已有精选代表">同新闻</Badge>;
}

export function Kicker({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`flex items-center gap-2.5 text-[12px] font-semibold tracking-[0.3em] text-accent ${className}`}><span className="h-[2px] w-6 rounded-full bg-accent" aria-hidden="true" />{children}</div>;
}

/**
 * The AI score as a small pill, tinted by tier instead of drawn as a bar: strong picks (85+) in a wash of
 * warm red, solid ones (70+) in the accent, the rest as quiet text. The score itself is unchanged.
 * The tier is never colour alone: every pill carries its label ("AI 评分" / "评分") as visible text,
 * which also serves as the accessible name (no aria-label, so what is read matches what is seen).
 */
const TIERS = [
  { min: 85, className: "bg-hot/10 text-hot ring-hot/25" },
  { min: 70, className: "bg-accent-soft text-accent ring-accent/20" },
  { min: 0, className: "text-ink-4 ring-line-soft" },
];

export function shownScore(score: number | null): number | null {
  return ITEM_COPY.showScore ? score : null;
}

export function ScoreLabel({ score, compact = false }: { score: number | null; compact?: boolean }) {
  const shown = shownScore(score);
  if (shown === null) return null;
  const value = Math.round(shown);
  const tier = TIERS.find((t) => value >= t.min)!;
  return <span title={`AI 评分 ${value}/100`} className={`inline-flex h-[20px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2 ring-1 ring-inset ${tier.className}`} ><span className="text-[12px] font-medium leading-none opacity-80">{compact ? "评分" : "AI 评分"}</span><span className="h-2.5 w-px bg-current opacity-25" aria-hidden="true" /><span className="mono text-[12.5px] font-bold leading-none tabular-nums">{value}</span></span>;
}

export function SourceAvatar({ name, iconUrl, avatarUrl, iconSrcSet, avatarSrcSet, size = 18 }: { name: string; iconUrl?: string | null; avatarUrl?: string | null; iconSrcSet?: string; avatarSrcSet?: string; size?: number }) {
  const [failed, setFailed] = useState(false);
  const src = avatarUrl ?? iconUrl;
  if (src && !failed) {
    return <img src={src} srcSet={avatarUrl ? avatarSrcSet : iconSrcSet} sizes={`${size}px`} decoding="async" alt="" width={size} height={size} loading="lazy" onError={() => setFailed(true)} className="shrink-0 rounded-full bg-bg-sunk object-cover" style={{ width: size, height: size }} />;
  }
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return <span aria-hidden="true" className="inline-flex shrink-0 items-center justify-center rounded-full font-semibold text-white" style={{ width: size, height: size, fontSize: Math.max(9, Math.round(size * 0.5)), background: `oklch(0.6 0.07 ${h})` }} >{sourceInitial(name)}</span>;
}
