// AI生成
// 五育并举的识别规则与说明。
//
// 五育并举（德智体美劳全面培养）是一条育人主线，横跨思政课、日常思政、实践育人多块工作，
// 所以在主题体系里单独占一个主题（/topics/five-education），页面内部再按五条线分开列。
// 这里的规则只做一件事：从采集到的稿件里认出"以某一育为工作对象"的那些。
//
// 为什么德育不设识别规则：站内绝大多数内容本身就是德育（思政课、主题教育、党团班建设），
// 再筛一遍等于把全站搬进来。主题页里德育改为指向现有的思政主题，读者不会看到重复的两份内容。
// 换行业时，这张表要整体替换。

export type FiveLaneKey = "tiyu" | "meiyu" | "laoyu" | "zhiyu" | "deyu";

/** 构词干扰：命中即不属于五育。每一条线共用，理由见文件末尾的 FIVE_TOPIC。 */
const FIVE_BAN = /([一二三四五六七八九十]位一体|党建|党支部|党总支|干部|纪委|巡视|统战|党课)/;

export interface FiveLane {
  key: FiveLaneKey;
  name: string;
  /** 在高校指什么，一句话 */
  note: string;
  /** 识别规则；德育不参与筛选，为 null */
  pattern: RegExp | null;
  /** 构词干扰，命中即排除 */
  ban: RegExp | null;
}

export const FIVE_LANES: FiveLane[] = [
  {
    key: "deyu",
    name: "德育",
    note: "思政课、主题教育、党团班建设——站内主体内容都属于这一育",
    pattern: null,
    ban: null,
  },
  {
    key: "zhiyu",
    name: "智育",
    note: "科学素养、基础学科、拔尖创新人才培养",
    pattern: /(科学教育|科学素养|基础学科|拔尖|强基计划|科技创新人才)/,
    ban: FIVE_BAN,
  },
  {
    key: "tiyu",
    name: "体育",
    note: "体育课程、体质健康、运动竞赛与体育思政",
    pattern: /(体育课|体育教育|体育思政|体育学院|体育学|体质健康|体质提升|运动会|体育强健|校园足球|冰雪运动|体育大讲堂)/,
    ban: FIVE_BAN,
  },
  {
    key: "meiyu",
    name: "美育",
    note: "艺术课程、展演实践与美育思政",
    pattern: /(美育|艺术教育|艺术展演|音乐剧|舞蹈诗剧|美术学院|艺术学院|审美教育|高雅艺术)/,
    ban: FIVE_BAN,
  },
  {
    key: "laoyu",
    name: "劳动教育",
    note: "劳动课程、劳动实践与耕读教育",
    pattern: /(劳动教育|劳动课|劳动实践|劳动素养|耕读|劳动育人|劳动基地)/,
    ban: FIVE_BAN,
  },
];

/**
 * 五育主题的成员：五条线的关键词并集。
 * 「美术学院」「艺术学院」「体育学院」这些词常出现在单位名里，稿件本身讲的是党建、干部、巡视这类事，
 * 所以整条主题统一排除这些构词干扰——一篇讲艺术学院的党建稿，哪一育都不算。
 */
export const FIVE_TOPIC = {
  slug: "five-education",
  regex: [...new Set(FIVE_LANES.flatMap((l) => (l.pattern ? [l.pattern.source] : [])))].join("|"),
  ban: FIVE_BAN.source,
};

/** 国家层面的五育文件，页面顶部单独列出。 */
export const FIVE_POLICY = /(劳动教育的意见|美育浸润行动|学生体质强健计划|五育并举|德智体美劳全面培养)/;
