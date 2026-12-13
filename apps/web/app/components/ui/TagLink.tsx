import { Link } from "react-router";
import { tagKind, topicHref } from "../../lib/tags";

// 全站统一的标签渲染：主题标签用主色浅底并进主题页，主体标签用中性描边，类别与其他词弱化，
// 都保留 # 前缀。尺寸、圆角、间距一致，只靠配色区分角色。
const STYLES: Record<string, string> = {
  topic: "bg-accent-soft text-accent font-medium hover:bg-accent/15",
  entity: "bg-bg-sunk text-ink-3 border border-line-soft hover:border-line-strong hover:text-accent",
  category: "bg-bg-sunk/50 text-ink-4 hover:text-accent",
  other: "bg-bg-sunk/50 text-ink-4 hover:text-accent",
};

export function TagLink({ tag, to, className = "" }: { tag: string; to?: string; className?: string }) {
  const kind = tagKind(tag);
  const href = to ?? topicHref(tag) ?? `/all?tag=${encodeURIComponent(tag)}`;
  return (
    <Link viewTransition to={href} className={`inline-flex items-center rounded-full px-2.5 py-1 text-[12.5px] leading-none transition-colors ${STYLES[kind]} ${className}`}>
      #{tag}
    </Link>
  );
}
