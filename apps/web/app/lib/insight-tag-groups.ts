import type { InsightTag } from "@aihot/contracts/site";

const AUDIENCE_TAGS = new Set(["高校", "辅导员", "大学生", "教师队伍"]);
const ENTITY_TAGS = new Set(["教育部", "中共中央", "共青团中央", "中央宣传部"]);

export type InsightTagKind = "audience" | "entity" | "topic";

export function insightTagKind(tag: string): InsightTagKind {
  if (AUDIENCE_TAGS.has(tag)) return "audience";
  if (ENTITY_TAGS.has(tag)) return "entity";
  return "topic";
}

export interface InsightTagSection {
  kind: InsightTagKind;
  title: string;
  items: InsightTag[];
}

export const INSIGHT_TAG_SECTION_TITLES: Record<InsightTagKind, string> = {
  audience: "群体对象",
  entity: "机构部门",
  topic: "主题领域",
};

/** 把解读标签按群体/机构/主题三类归组，保持组内按热度（接口已排序）。 */
export function groupInsightTags(items: InsightTag[]): InsightTagSection[] {
  const sections: Record<InsightTagKind, InsightTag[]> = { audience: [], entity: [], topic: [] };
  for (const it of items) sections[insightTagKind(it.tag)].push(it);
  return (["audience", "entity", "topic"] as InsightTagKind[])
    .filter((k) => sections[k].length > 0)
    .map((k) => ({ kind: k, title: INSIGHT_TAG_SECTION_TITLES[k], items: sections[k] }));
}
