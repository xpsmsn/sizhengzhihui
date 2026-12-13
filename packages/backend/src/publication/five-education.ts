// AI生成
// 五育并举专题：把站内以某一育为工作对象的稿件按德育、智育、体育、美育、劳动教育分开，
// 供校长和分管领导按条线翻阅。识别规则在 industry/five-education.ts，随行业配置一起改。
//
// 口径是"全部公开动态"（与主题页一致），不是精选——五育的稿子很多是学院做法，评分不高，
// 只取精选会漏掉大半。德育不做事后筛选：站内主体内容本身就是德育，页面改为指向现有主题。
import type { FiveEducationItem, FiveEducationResponse, FiveLaneView, TopicLink } from "@aihot/contracts/site";
import { FIVE_LANES, FIVE_POLICY, FIVE_TOPIC } from "@aihot/industry/five-education";
import { titleSimilar } from "@aihot/industry/merge";
import { TOPIC_TAGS } from "@aihot/industry/taxonomy";
import { sql } from "../db.ts";
import { listedCondition, publicSourceName } from "./scope.ts";
import { TOPIC_GROUPS, TOPICS, findTopic } from "./topics.ts";

interface Row {
  id: string;
  title: string;
  summary: string | null;
  score: number | null;
  at: Date;
  source_name: string;
  tags: string[] | null;
}

/** 每条线最多给多少篇；再多读者也翻不完，需要时按时间继续往下看主题页。 */
const LANE_LIMIT = 30;
const POLICY_LIMIT = 6;
/** 德育不筛选，指到站内最贴近的主题。 */
const DEYU_TOPIC = "/topics/sizheng-course";

const TOPIC_BY_TAG = new Map<string, TopicLink>();
for (const topic of TOPICS) {
  for (const tag of topic.tags) if (!TOPIC_BY_TAG.has(tag)) TOPIC_BY_TAG.set(tag, { slug: topic.slug, name: topic.name });
}

/**
 * 同一篇稿子常被多个信源各自发布，标题几乎一样。按评分从高到低去重，保留最能代表这件事的那条，
 * 免得一条线的清单里同一个标题出现两遍。
 */
function dedupe(rows: Row[]): Row[] {
  const out: Row[] = [];
  for (const r of [...rows].sort((a, b) => (b.score ?? 0) - (a.score ?? 0))) {
    if (!out.some((kept) => titleSimilar(kept.title, r.title))) out.push(r);
  }
  return out;
}

export async function loadFiveEducation(now = new Date()): Promise<FiveEducationResponse> {
  const rows = await sql<Row[]>`
    SELECT p.article_id AS id, p.title, p.summary, p.score, p.timeline_at AS at, s.name AS source_name, p.tags
    FROM publications p JOIN sources s ON s.id = p.source_id
    WHERE ${listedCondition(now)}
    ORDER BY p.timeline_at DESC, p.article_id DESC
    LIMIT 2000`;

  const toItem = (r: Row): FiveEducationItem => {
    const tag = (r.tags ?? []).find((t) => (TOPIC_TAGS as readonly string[]).includes(t));
    return {
      id: r.id,
      title: r.title,
      summary: r.summary,
      sourceName: publicSourceName(r.source_name),
      score: r.score,
      at: r.at.toISOString(),
      topic: tag ? TOPIC_BY_TAG.get(tag) ?? null : null,
    };
  };

  // 国家层面的五育文件在页面顶部单列，不再进各条线的清单，避免同一篇出现两遍。
  // 同一份文件常配一篇答记者问，两条都留在顶部：原文和解读分开看更有用，所以这里不按标题合并。
  const policyRows = rows.filter((r) => FIVE_POLICY.test(r.title));
  const policyIds = new Set(policyRows.map((r) => r.id));
  const laneRows = rows.filter((r) => !policyIds.has(r.id));

  const lanes: FiveLaneView[] = FIVE_LANES.map((lane) => {
    if (!lane.pattern) {
      return { key: lane.key, name: lane.name, note: lane.note, total: 0, items: [], topicHref: DEYU_TOPIC };
    }
    const matched = dedupe(laneRows.filter((r) => lane.pattern!.test(r.title) && !(lane.ban?.test(r.title) ?? false)));
    return {
      key: lane.key,
      name: lane.name,
      note: lane.note,
      total: matched.length,
      items: matched.slice(0, LANE_LIMIT).map(toItem),
      topicHref: null,
    };
  });

  const policy = policyRows.slice(0, POLICY_LIMIT).map(toItem);

  const self = findTopic(FIVE_TOPIC.slug);
  const topic = {
    slug: FIVE_TOPIC.slug,
    name: self?.name ?? "五育并举",
    definition: self?.definition ?? "",
    groupName: TOPIC_GROUPS.find((g) => g.key === self?.group)?.name ?? "",
  };

  return { lanes, policy, topic, updatedAt: now.toISOString() };
}
