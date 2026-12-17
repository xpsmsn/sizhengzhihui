// 站点的字标和圆环标记：页面用 Wordmark 画站名（size 是字标高度，单位像素），RingMark 是小标记，转起来就是加载动画。
// 字标是思源宋体 700 的矢量轮廓（site/brand/wordmark-paths.ts），星标为朱砂五角星；文字走 currentColor，
// 星标走 --accent，深色模式自动跟随。矢量不依赖字体加载，任意尺寸都清晰。
import { SITE } from "../site.ts";
import { WORDMARK_INK, WORDMARK_STAR, WORDMARK_VIEWBOX } from "./wordmark-paths.ts";

// 轮廓按墨高 100 归一化，102 的 viewBox 上下各留 1；0.84 让字标和原来的 0.92em 字号视觉高度一致。
const VISUAL = 0.84;

export function Wordmark({ size = 24, className = "", title = SITE.name }: { size?: number; className?: string; title?: string }) {
  const height = Math.round(size * VISUAL);
  return (
    <span className={`inline-flex items-center leading-none ${className}`} style={{ height }} aria-label={title} role="img">
      <svg viewBox={WORDMARK_VIEWBOX} height={height} width={Math.round((height * 526.12) / 102)} aria-hidden="true" focusable="false" style={{ display: "block" }}>
        <path d={WORDMARK_STAR} fill="var(--accent)" />
        <path d={WORDMARK_INK} fill="currentColor" />
      </svg>
    </span>
  );
}
export function RingMark({ className = "", spinning = false }: { className?: string; spinning?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <g style={spinning ? { transformOrigin: "12px 12px", animation: "spin-slow 1.1s linear infinite" } : undefined}>
        <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeDasharray="42 15" />
      </g>
      <circle cx="12" cy="12" r="2.6" fill="currentColor" />
    </svg>
  );
}
