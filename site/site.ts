// AI生成
// 站点身份和读者看得到的文案。换成你的行业时，先改这个文件。
// 网页和后端都读它；改完重新构建（docker compose up --build）即可生效。
// 域名不在这里：部署时用环境变量 SITE_URL 设置。
export const EDITION_TIMES = { cutoff: "08:00", weekly: "10:00", monthly: "10:30" };
export const EDITION_WHEN = { weekly: `每周一 ${EDITION_TIMES.weekly}`, monthly: `每月 1 日 ${EDITION_TIMES.monthly}`, };
export const SITE = {
  name: "思政智汇",
  subject: "思政",
  homeTitle: "思政智汇 — 高校思政动态 · 每日精选与政策解读",
  topicsTitle: "思政主题：按工作领域看最新动态",
  feedbackExample: "例如：我在搜索某个关键词时遇到……我原本想……",
  feedbackLead: "发现 bug、想要的功能、看不顺眼的地方，都可以告诉我们。",
  feedbackEmailHint: "留下邮箱，我们可以回信联系你",
  description: `从一批思政信源里挑出值得看的内容，把同一件事的多篇报道归到一起；遇到重要的政策、讲话，自动写一段解读。`,
  llmsIntro: null as string | null,
  tagline: "值得关注的思政动态",
  keywords: ["思政资讯", "高校思政", "政策解读", "辅导员动态"] as string[],
  since: null as string | null,
  locale: "zh-CN",
  defaultUrl: "http://localhost:3000",
  rootIcons: [] as string[],
  mcpPrefix: "sizhengzhihui",
  interfaceVersion: "5.0.0",
  contactEmail: null as string | null,
  footerNote: "思政智汇 · 汇集思政动态，服务育人一线",
  icp: null as string | null,
  github: null as string | null,
  organization: { name: "思政智汇", founder: null as null | { name: string; alternateName?: string; jobTitle?: string; description?: string; url?: string }, },
  crawlerName: "SizhengZhihuiBot/1.0",
} as const;
export const POLICY = {
  terms: { name: "使用规则", description: "本站网页、RSS、公开 API 与 MCP 的使用规则。", covers: null as string | null, notes: null as null | { rss: string; api: string }, license: null as null | { llms: string; agent: string }, headers: null as null | Record<string, string>, },
  privacy: { description: "本站如何处理浏览器本地数据、反馈资料与访问日志。", covers: null as string | null, },
  xPostIsFullText: true,
} as const;
export const ITEM_COPY = {
  reasonLabel: "推荐理由",
  showScore: true,
  readingModes: {
    "full-text": "全文在站内",
    excerpt: "站内可节选",
    summary: "仅摘要预览",
  } as Record<string, string>,
  reading: { digestLabel: "AI 导读", digestNote: "AI 生成，仅供快速了解", pointsLabel: "要点速览", pointsNote: "由 AI 根据原文提炼改写", quoteLabel: "原文关键表述", quoteNote: "仅供介绍与导读", clueLabel: "原文线索", clueNote: "以下为原文基本信息", endMark: "以上为要点速览", endMarkExcerpt: "以上为原文节选", },
  legal: { sourceLabel: "来源与作者", },
};
interface ContactCard {
  kind: string;
  title: string;
  note: string;
  alias?: string;
}
export const ABOUT = {
  kicker: `关于 ${SITE.name}`,
  description: `关于 ${SITE.name}：${SITE.description}`,
  headline: ["思政领域每天都有新动态，", "辅导员真正该看的，只有几条。"] as [string, string],
  lead: `${SITE.name} 替你盯着{sources}个信源：抓取、归并、打分、精选，遇到重要的政策与讲话就自动写一段解读。免费，不用注册。`,
  sourcesFallback: "十几",
  steps: { collect: "教育部、全国高校思想政治工作网等信源都在看；更新越勤的源看得越勤，最快 15 分钟看一次。", store: "抓到的都存下来，同一件事的报道归到一起，“近期关注”榜就是从这里算出来的。", select: `模型先看是不是思政领域的事、有没有实际价值，再写中文标题、摘要和${ITEM_COPY.reasonLabel}；会议通知、宣传稿和重复转发进不来。`, publish: `遇到重要的政策与讲话自动写一段解读，${EDITION_WHEN.weekly} 出周报，${EDITION_WHEN.monthly} 出月报。`, },
  maker: null as null | { name: string; avatarSourceId?: string | null; greeting: string[]; wechat?: ContactCard; feishu?: ContactCard; },
  copyright: [`${SITE.name} 是聚合摘要和阅读索引，原文版权归各来源所有。如果你是来源方，希望更正、下架或调整展示方式，可以通过`, "联系我们。"] as [string, string],
  termsAnchor: null as string | null,
} as const;
export const ADMIN = { feedbackNote: null as string | null, banNote: null as string | null, budgetNote: null as string | null, };
export const AGENT = { search: { scope: "按政策、高校、人物或话题搜最近 7 天", ask: "最近有哪些思政政策与名校案例？" }, };
export const REPORTS = { imprint: SITE.name.toUpperCase(), motto: SITE.subject as string, descriptions: { weekly: subjectAfter("每周", "综合回顾"), monthly: subjectAfter("每月", "盘点"), }, entry: { measure: "件", noun: "大事" }, metricUnits: { sourcesCount: "个来源", firstPartyEvents: "件一手发布", selectedCount: "条精选", topicCount: "条动态", reportsCovered: "天" }, shareUnit: "件大事", };
export const ALERTS = { quietMinutes: 360, usualFlow: null as string | null, workerLogs: "看 worker 的日志（docker compose logs worker）", modelStops: {} as Record<string, string>, };
export const SOURCE_DEFAULTS = { siteFulltext: false, };
export const COMMUNITY_FEEDS: { dev: string[]; hn: string[] } = { dev: [], hn: [], };
export const CARDS: Record<string, { kicker: string; title: string; subtitle: string; accent?: "hot" | "amber" }> = {
  site: { kicker: subjectAfter("每日", "精选"), title: SITE.tagline, subtitle: SITE.description },
  all: { kicker: subjectAfter("全部", "动态"), title: "所有信源的最新动态，一站看完", subtitle: "按时间汇总各信源的最新动态，可按类别与标签筛选。" },
  hot: { kicker: "近期关注", title: "近 14 天最值得读的动态", subtitle: "按 AI 评分排序，同一件事只占一席。", accent: "hot" },
  weekly: { kicker: withSubject("周报"), title: `一周${REPORTS.entry.noun}，一次看清`, subtitle: "本周的主线、重要发布与值得回看的讨论。" },
  monthly: { kicker: withSubject("月报"), title: "一个月的变化", subtitle: "月度主线与关键事件回顾。" },
  about: { kicker: "关于", title: `关于 ${SITE.name}`, subtitle: SITE.description },
  terms: { kicker: "使用规则", title: `${SITE.name} 使用规则`, subtitle: "网页、API、RSS 与 MCP 的使用范围。" },
  privacy: { kicker: "隐私说明", title: `${SITE.name} 隐私说明`, subtitle: "访问日志、浏览器本地数据与反馈资料的处理方式。" },
  changelog: { kicker: "更新日志", title: `${SITE.name} 更新日志`, subtitle: "功能更新、优化、公告与下线记录。" },
  feedback: { kicker: "反馈", title: "告诉我们哪里可以更好", subtitle: "内容、功能、接入，或来源方的更正与下架请求。" },
  agent: { kicker: "Agent 接入", title: `把 ${SITE.name} 接进你的 Agent`, subtitle: "MCP、RSS、API 三种方式，匿名只读，无需 API Key。" },
};
export const ACCESS = { ratePerMinute: null as number | null, userAgent: null as string | null, };
export const DEPLOYMENT = { credentialsDir: null as string | null, credentialFiles: {} as Partial<Record<string, string>>, requiredSecrets: [] as const, originHost: null as string | null, loginReturnHeader: null as string | null, imageUpstreamBudget: null as null | { mbPerMinute: number; gbPerDay: number }, directFetchHosts: [] as string[], selectionGold: null as null | { file: string; sample: number; split: string; sweep: [number, number] }, };
export const FEED_COPY = { allLeavesOut: [] as string[], };
export const PUBLIC_CATEGORIES = {
  merge: {},
  feedLabels: {},
} as const;
export function withSubject(noun: string): string {
  return /[A-Za-z0-9]$/.test(SITE.subject) ? `${SITE.subject} ${noun}` : `${SITE.subject}${noun}`;
}
export function subjectAfter(text: string, noun?: string): string {
  const gap = /^[A-Za-z0-9]/.test(SITE.subject) ? " " : "";
  return `${text}${gap}${noun ? withSubject(noun) : SITE.subject}`;
}
function spokenTime(time: string): string {
  const [hour, minute] = time.split(":").map(Number) as [number, number];
  return `${hour} 点${minute ? ` ${minute} 分` : ""}`;
}
