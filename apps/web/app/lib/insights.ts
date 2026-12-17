import type { HotEntryView, InsightTag, InsightView, ReportKind, ReportNavigationEntry, TopicLink } from "@aihot/contracts/site";
import { isoWeekLabel, isoWeekRange } from "@aihot/contracts/time";
import { domainOf, fileNames, personOf, shareFile, titleSimilar } from "@aihot/industry/merge";

/**
 * 政策解读的事件聚合。
 *
 * 同一份文件、同一场会议或同一篇讲话，常被多个渠道各自发稿：原文发布、部委解读、答记者问、
 * 媒体评论。它们标题不同、来源不同，却讲的是同一件事，平铺在列表里就成了"同一件事刷屏"。
 * 这里把它们收成一张"解读专辑"：一件事一个条目，其余作为不同角度的解读折叠在下面，由读者
 * 主动展开。
 *
 * 归并依据三条，都是确定性的，与"近期关注"分席共用同一份标题规则（industry/merge.ts）：
 * 1. 强键——标题里出现同一个文件名（《…》），且不是《求是》这类刊物名；
 * 2. 弱键——归一化后标题的二元组 Dice 相似度达到阈值；
 * 3. 主体键——同一发声主体谈同一领域（如同一部长在不同媒体谈学校党建）。
 */

/** 解读的角度。读者先看代表篇，再按角度挑着看其余各篇。 */
export type InsightAngle = "原文" | "官方解读" | "评论" | "学习动态" | "报道";

export interface InsightCluster {
  key: string;
  /** 这件事的名字：组内标题的公共部分；太短则取组内最精炼的一条 */
  title: string;
  lead: InsightView;
  others: InsightView[];
  /** 组内出现过的不同来源数 */
  sourceCount: number;
  angle: InsightAngle;
}

/** 组内所有标题都包含的最长子串，用来给这件事起名。 */
function commonTitle(titles: string[]): string | null {
  if (titles.length === 0) return null;
  let common = titles[0]!;
  for (const t of titles.slice(1)) {
    let best = "";
    for (let i = 0; i < common.length; i++) {
      for (let j = common.length; j > i + best.length; j--) {
        const piece = common.slice(i, j);
        if (t.includes(piece)) {
          best = piece;
          break;
        }
      }
    }
    common = best;
    if (!common) return null;
  }
  const trimmed = common.replace(/^[，。、：；·—\-\s]+|[，。、：；·—\-\s]+$/g, "");
  return trimmed.length >= 8 ? trimmed : null;
}

/** 名字里若正好是一份文件名，补上书名号。 */
function titled(name: string, titles: string[]): string {
  const bare = name.replace(/^《|》$/g, "");
  return titles.some((t) => fileNames(t).includes(bare)) ? `《${bare}》` : bare;
}

/**
 * 组标题。优先用组内标题的公共部分（"《…意见》""纪念…大会"这类），它天然就是这件事的名字；
 * 公共部分太短时退回组内最精炼的一条——同一件事的几种写法里，最短的那条通常已经说清了
 * "谁 + 什么事"，比堆满职务头衔的代表篇标题更适合做卡片标题。
 */
function clusterTitle(members: InsightView[]): string {
  const titles = members.map((m) => m.title);
  if (members.length > 1) {
    const common = commonTitle(titles);
    if (common) return titled(common, titles);
  }
  const concise = titles.filter((t) => t.length >= 12).sort((a, b) => a.length - b.length)[0];
  return concise ?? members[0]!.title;
}

export function insightAngle(it: InsightView): InsightAngle {
  const t = it.title;
  if (/解读|答记者问|答问|发布会|负责人就/.test(t)) return "官方解读";
  if (/评论|述评|观察|锐评|时评/.test(t) || /评论|观察/.test(it.sourceName)) return "评论";
  if (/师生|研讨|热议|反响|学习贯彻|专题学习|读书班|宣讲/.test(t)) return "学习动态";
  if (/印发|发表|公布|出台|审议通过|全文|决定|讲话|强调|指示|撰文/.test(t)) return "原文";
  return "报道";
}

/** 代表篇：分数高者优先；同分时原文与官方解读优先于评论，再同则取标题更完整的。 */
const ANGLE_ORDER: Record<InsightAngle, number> = { 原文: 0, 官方解读: 1, 报道: 2, 评论: 3, 学习动态: 4 };

function compareLead(a: InsightView, b: InsightView): number {
  return b.score - a.score
    || ANGLE_ORDER[insightAngle(a)] - ANGLE_ORDER[insightAngle(b)]
    || b.title.length - a.title.length;
}

export function clusterInsights(items: InsightView[]): InsightCluster[] {
  const parent = items.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)));
  const union = (i: number, j: number) => { parent[find(i)] = find(j); };

  const voices = items.map((it) => {
    const person = personOf(it.title);
    const domain = domainOf(it.title);
    return person && domain ? `${person}|${domain}` : null;
  });

  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const sameVoice = voices[i] !== null && voices[i] === voices[j];
      if (shareFile(items[i]!.title, items[j]!.title) || sameVoice || titleSimilar(items[i]!.title, items[j]!.title)) union(i, j);
    }
  }

  const buckets = new Map<number, number[]>();
  for (let i = 0; i < items.length; i++) {
    const root = find(i);
    const list = buckets.get(root);
    if (list) list.push(i);
    else buckets.set(root, [i]);
  }

  const clusters: InsightCluster[] = [];
  for (const indexes of buckets.values()) {
    const members = indexes.map((i) => items[i]!).sort(compareLead);
    clusters.push({
      key: members.map((m) => m.articleId).sort().join("+"),
      title: clusterTitle(members),
      lead: members[0]!,
      others: members.slice(1),
      sourceCount: new Set(members.map((m) => m.sourceName)).size,
      angle: insightAngle(members[0]!),
    });
  }

  // 保持列表原有的时间顺序：按组内最先出现的条目排。
  const firstIndex = (c: InsightCluster) => Math.min(
    items.findIndex((it) => it.articleId === c.lead.articleId),
    ...c.others.map((o) => items.findIndex((it) => it.articleId === o.articleId)),
  );
  const order = new Map(clusters.map((c) => [c.key, firstIndex(c)]));
  return clusters.sort((a, b) => order.get(a.key)! - order.get(b.key)!);
}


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

export interface HotSection {
  /** 1-based：页面上的 01、02… */
  no: number;
  /** null = 其他要闻 */
  topic: TopicLink | null;
  /** 要列出的条目（不含头条），按 rank 升序 */
  entries: HotEntryView[];
  /** 这个议题的全部条目数（含头条）：索引行的计数 */
  count: number;
  /** 头条所属议题：索引行标「头条」 */
  lead: boolean;
}

export interface HotLayout {
  lead: HotEntryView | null;
  sections: HotSection[];
  /** sections.length：导语里的「N 件事」 */
  topicCount: number;
}

const hotKeyOf = (topic: TopicLink | null) => topic?.slug ?? "";

export function groupHot(entries: HotEntryView[]): HotLayout {
  const lead = entries[0] ?? null;
  if (!lead) return { lead: null, sections: [], topicCount: 0 };
  const leadKey = hotKeyOf(lead.topic);
  const byKey = new Map<string, HotSection>();
  for (const e of [...entries].sort((a, b) => a.rank - b.rank)) {
    const key = hotKeyOf(e.topic);
    const section = byKey.get(key) ?? { no: 0, topic: e.topic, entries: [], count: 0, lead: key === leadKey };
    section.count += 1;
    if (e !== lead) section.entries.push(e);
    byKey.set(key, section);
  }
  const others = [...byKey.values()]
    .filter((s) => !s.lead)
    .sort((a, b) => Number(a.topic == null) - Number(b.topic == null) || (a.entries[0]?.rank ?? 0) - (b.entries[0]?.rank ?? 0));
  const sections = [byKey.get(leadKey)!, ...others];
  sections.forEach((s, i) => { s.no = i + 1; });
  return { lead, sections, topicCount: sections.length };
}

export function issueNumber(index: ReportNavigationEntry[], key: string): number | null {
  return index.find((e) => e.key === key)?.issueNumber ?? null;
}

export interface PeriodCell {
  key: string | null;
  label: string;
  state: "current" | "issue" | "none" | "pad";
}

const reportPad = (n: number) => String(n).padStart(2, "0");

export function periodGrid(kind: ReportKind, key: string, index: ReportNavigationEntry[], current: number): { title: string; note: string; columns: number; heads: string[] | null; cells: PeriodCell[] } {
  const exists = new Set(index.map((e) => e.key));
  const cell = (k: string, name: string): PeriodCell => {
    const n = k === key ? current : issueNumber(index, k);
    return { key: k, label: n ? `${name} · 第 ${n} 期` : `${name} · 未出刊`, state: k === key ? "current" : exists.has(k) ? "issue" : "none" };
  };
  const count = (cells: PeriodCell[]) => cells.filter((c) => c.state === "issue" || c.state === "current").length;
  const year = key.slice(0, 4);
  if (kind === "weekly") {
    const weeks = Number(isoWeekLabel(`${year}-12-28`).slice(6));
    const cells = Array.from({ length: weeks }, (_, i) => {
      const k = `${year}-W${reportPad(i + 1)}`;
      const { start, end } = isoWeekRange(k)!;
      return cell(k, `第 ${i + 1} 周（${start.slice(5).replace("-", ".")}—${end.slice(5).replace("-", ".")}）`);
    });
    return { title: `${year} 年`, note: `全年 ${count(cells)} 期`, columns: 13, heads: null, cells };
  }
  const cells = Array.from({ length: 12 }, (_, i) => cell(`${year}-${reportPad(i + 1)}`, `${i + 1} 月`));
  return { title: `${year} 年`, note: `全年 ${count(cells)} 期`, columns: 6, heads: null, cells };
}

