import { CATEGORY_TAGS, ENTITY_TAGS, TOPIC_TAGS } from "@aihot/industry/taxonomy";

// 标签在前端的四种角色。主题是主分类骨架，主体是机构实体，类别是旧的内容分类，其余是横向串联的
// 群体与领域词。靠 industry 词表做确定性判断，不依赖模型。
export type TagKind = "topic" | "entity" | "category" | "other";

const topicSet = new Set<string>(TOPIC_TAGS);
const entitySet = new Set<string>(ENTITY_TAGS);
const categorySet = new Set<string>(CATEGORY_TAGS);

// 主题标签到主题页 slug 的映射，与 industry/topics.json 对应；slug 是稳定的外部标识，不在此改名。
export const TOPIC_TAG_SLUG: Record<string, string> = {
  重要讲话精神: "key-speech",
  党建与从严治党: "party-building",
  网络生态与网络文明: "network-ecology",
  思政课建设: "sizheng-course",
  三全育人: "sanquan-education",
  一站式学生社区: "one-stop-community",
  就业与生涯: "career-employment",
  教育规划与改革: "education-planning",
  育人实践案例: "case-practice",
  教育数字化: "digital-education",
};

export function tagKind(tag: string): TagKind {
  if (topicSet.has(tag)) return "topic";
  if (entitySet.has(tag)) return "entity";
  if (categorySet.has(tag)) return "category";
  return "other";
}

export function topicHref(tag: string): string | null {
  const slug = TOPIC_TAG_SLUG[tag];
  return slug ? `/topics/${slug}` : null;
}
