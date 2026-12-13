import type { InsightView } from "@aihot/contracts/site";

export interface InsightGroup {
  key: string;
  items: InsightView[];
}

/**
 * 保守折叠：把列表中相邻、权威主题（来自原始文章唯一的主题标签）相同的条目归为一组，不跨条目
 * 合并，避免把相隔很远的不同事件误并。每组第一条作为代表，其余由组件折叠收纳。
 */
export function groupInsights(items: InsightView[]): InsightGroup[] {
  const groups: InsightGroup[] = [];
  for (const item of items) {
    const key = item.topic ?? `item:${item.articleId}`;
    const last = groups[groups.length - 1];
    if (last && last.key === key) last.items.push(item);
    else groups.push({ key, items: [item] });
  }
  return groups;
}
