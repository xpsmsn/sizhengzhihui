// AI生成
// First-party site API (/api/site/*). Not a public API: it may evolve with the website,
// but it is served from the same public read layer as v1, RSS and MCP.
import type { CategoryKey, ChannelKey } from "./taxonomy.ts";
export interface SourceRef {
  name: string;
}
export interface MediaView {
  kind: "image" | "video";
  url: string;
  fullUrl?: string;
  width: number | null;
  height: number | null;
  alt: string | null;
  poster: string | null;
  srcSet?: string;
}
export interface XPostView {
  authorName: string;
  handle: string;
  avatarUrl: string | null;
  avatarSrcSet?: string;
  text: string;
  translation: string | null;
  quoted: { authorName: string; handle: string; text: string; url: string; translation: string | null } | null;
  media: MediaView[];
}
export interface StoryRef {
  publicId: string;
  title: string;
}
export interface ItemSummary {
  id: string;
  title: string;
  originalTitle: string | null;
  summary: string | null;
  reason: string | null;
  source: SourceRef;
  links: { original: string };
  publishedAt: string | null;
  publishedTime: string | null;
  discoveredAt: string;
  timelineAt: string;
  category: CategoryKey | null;
  tags: string[];
  score: number | null;
  selected: boolean;
  channel: "news" | "x";
  story: StoryRef | null;
}
export interface FeedItemSummary extends Pick<ItemSummary, "id" | "title" | "summary" | "reason" | "source" | "publishedAt" | "publishedTime" | "timelineAt" | "category" | "tags" | "score" | "selected" | "channel"> {
  x: (Pick<XPostView, "authorName" | "handle" | "avatarUrl" | "avatarSrcSet" | "media"> & {
    quoted: Omit<NonNullable<XPostView["quoted"]>, "url"> | null;
  }) | null;
  sameEvent?: { id: string; title: string } | null;
}
export interface GroupInfo {
  factId: string;
  additionalSourceCount: number;
  reportCount: number;
}
export interface TimelineCard {
  key: string;
  anchorAt: string;
  anchorTime: string | null;
  item: FeedItemSummary;
  group: GroupInfo | null;
}
export interface HotStripEntry {
  rank: number;
  title: string;
  heat: number;
  trend: "up" | "down" | "flat" | "new" | "unknown";
  storyPublicId: string | null;
  itemId: string | null;
  participants: HotParticipant[];
  participantCount: number;
  sourceName: string;
}
export interface TimelineFilters {
  channel: ChannelKey;
  category: CategoryKey | readonly CategoryKey[] | null;
  tag: string | null;
  minScore?: number | null;
}
export interface TimelineResponse {
  filters: TimelineFilters;
  cards: TimelineCard[];
  nextCursor: string | null;
  hot: HotStripEntry[] | null;
  dayCounts: Record<string, number>;
}
export interface PoolResponse {
  /** `score` 只在不搜索时使用：全部动态是未筛选的池子，按评分排能先把值得看的顶上来。 */
  filters: TimelineFilters & { q: string | null; tab: "time" | "relevance" | "score" };
  items: FeedItemSummary[];
  page: number;
  pageCount: number;
  total: number;
  todayCount: number;
  freshness: string;
}
export interface InsightView {
  articleId: string;
  title: string;
  sourceName: string;
  score: number;
  tldr: string;
  background: string;
  pointCount: number;
  tags: string[];
  topic: string | null;
  generatedAt: string;
}
export interface InsightsResponse {
  items: InsightView[];
}
export interface InsightTag {
  tag: string;
  count: number;
}
export interface InsightTagsResponse {
  items: InsightTag[];
}
export interface InsightCover {
  url: string;
  srcSet?: string;
  width: number | null;
  height: number | null;
}
export interface InsightRelated {
  id: string;
  title: string;
  sourceName: string;
  /** 与当前这篇是否在讲同一件事（同一文件、同一会议或同一发声主体的其他稿件） */
  sameEvent: boolean;
}
export interface InsightDetail extends InsightView {
  keyPoints: string[];
  significance: string;
  quote: string;
  implications: string;
  questions: string[];
  cover: InsightCover | null;
  related: InsightRelated[];
  originalUrl: string;
}
export interface OutlineEntry {
  id: string;
  text: string;
  level: number;
}
export interface SiteItemInsight {
  tldr: string;
  background: string;
  keyPoints: string[];
  quote: string;
  significance: string;
  implications: string;
  questions: string[];
}
export interface SiteItemReading {
  mode: "full-text" | "excerpt" | "summary";
  chars: number;
  minutes: number;
  docNumber: string | null;
}
export interface TopicRecommendation {
  id: string;
  title: string;
  sourceName: string;
  score: number | null;
}
export interface SiteItemDetail extends ItemSummary {
  x: Omit<XPostView, "text" | "translation"> | null;
  sameEvent?: { id: string; title: string } | null;
  readingMode: "full" | "summary-only";
  author: string | null;
  body: { zh: string | null; original: string | null; zhKind: "translation" | "original" | null; complete: boolean } | null;
  original: { excerpt: string | null; headings: string[]; docNumber: string | null; chars: number } | null;
  insight: SiteItemInsight | null;
  reading: SiteItemReading;
  outline: OutlineEntry[];
  relatedStories: StoryRef[];
  topics: TopicLink[];
  indexable: boolean;
  markdownAvailable: boolean;
  group: GroupInfo | null;
  hasTranslation: boolean;
  bodyLanguage: "zh" | "original";
  recommendations: TopicRecommendation[];
}
export interface GroupReport {
  id: string;
  title: string;
  source: SourceRef;
  timelineAt: string;
  originalUrl: string;
}
export interface GroupReportsResponse {
  factId: string;
  reports: GroupReport[];
}
export const HOT_FACE_LIMIT = 6;
export interface HotParticipant {
  name: string;
  kind: "editorial" | "signal";
  iconUrl?: string | null;
  iconSrcSet?: string;
}
export interface HotEntryView {
  rank: number;
  story: StoryRef;
  heat: number;
  trend: "up" | "down" | "flat" | "new" | "unknown";
  trendPct: number | null;
  badges: Array<"surge" | "new" | "rising">;
  participantCount: number;
  sourceCount: number;
  sourceNames: string[];
  participants: HotParticipant[];
  spark: Array<number | null>;
  summary: string | null;
  latest: string | null;
  cover: { url: string; srcSet?: string; width: number | null; height: number | null } | null;
  reportCount?: number;
  itemId: string | null;
  /** 这条内容所属的站内主题（industry/topics.json 里顺序在前的那个）；没有标签时为 null。 */
  topic: TopicLink | null;
}
export interface HotResponse {
  computedAt: string | null;
  windowHours: number;
  entries: HotEntryView[];
}
export interface HeatPoint {
  hour: string;
  heat: number;
  participants: number;
}
export interface StoryReportView {
  id: string;
  title: string;
  summary: string | null;
  source: SourceRef & { firstParty: boolean };
  publishedAt: string;
  selected: boolean;
}
export interface StoryFactView {
  factId: string;
  title: string;
  firstReportAt: string;
  reportCount: number;
  representative: StoryReportView;
}
export interface StoryDetail {
  publicId: string;
  title: string;
  status: "active" | "watching" | "settled";
  reportCount: number;
  sourceCount: number;
  firstReportAt: string | null;
  latestAt: string | null;
  digest: string | null;
  digestUpdatedAt: string | null;
  summary: string | null;
  excerpt: { text: string; sourceName: string } | null;
  latest: string | null;
  latestReport: { id: string } | null;
  developments: StoryFactView[];
  officialReports: StoryReportView[];
  timeline: StoryReportView[];
  heat: HeatPoint[];
  related: Array<StoryRef & { relation: "storyline" | "related" }>;
  topics: TopicLink[];
}
export type ReportKind = "weekly" | "monthly";
export interface ReportCitation {
  itemId: string | null;
  title: string;
  summary: string | null;
  sourceName: string;
  sourceUrl: string;
  sourceIconUrl: string | null;
  sourceIconSrcSet?: string;
  firstParty: boolean;
  publishedAt: string | null;
  available: boolean;
}
export interface ReportDetail {
  kind: ReportKind;
  key: string;
  issueNumber: number;
  title: string;
  generatedAt: string;
  lead: { title: string; leadParagraph: string } | null;
  leadItemId: string | null;
  overview: string | null;
  highlights: ReportCitation[];
  sections: Array<{ label: string; summary: string | null; items: ReportCitation[] }>;
  flashes: ReportCitation[];
  cover: { url: string; srcSet?: string; width: number | null; height: number | null; caption: string | null } | null;
  metrics: Record<string, number>;
  readingMinutes: number;
  prev: string | null;
  next: string | null;
}
export interface ReportIndexEntry {
  key: string;
  issueNumber: number;
  title: string | null;
  count: number;
}
export interface ReportIndexResponse {
  kind: ReportKind;
  items: ReportIndexEntry[];
}
export interface ReportLatestPage {
  index: ReportNavigationEntry[];
  report: ReportDetail | null;
}
export interface ReportNavigationResponse {
  items: ReportNavigationEntry[];
}
export interface SiteMeta {
  changelogVersion: string;
}
export interface ChangelogRelease {
  date: string;
  time: string;
  kind: "更新" | "优化" | "公告" | "下线";
  title: string;
  body: string[];
  urgent?: true;
  feature?: unknown;
}
export interface ChangelogResponse {
  latestVersion: string;
  releases: ChangelogRelease[];
}
export interface SiteContact {
  wechatQr: string | null;
  feishuQr: string | null;
  makerAvatar: string | null;
}
export interface SiteStats {
  sources: number;
  sourceKinds: Record<string, number>;
  items: number;
  selected: number;
  reports: { weekly: number; monthly: number };
  day: { collected: number; selected: number };
  sampleSources: Array<{ name: string; kind: string; heatOnly: boolean }>;
  latest: Array<{ id: string; title: string; source: string }>;
}
export interface StoryFollowup {
  factId: string;
  representative: { id: string; title: string; source: { name: string }; timelineAt: string };
}
export interface StoryFollowupsResponse { items: StoryFollowup[]; more: boolean }
export interface ItemAvailability {
  status: "public" | "summary-only" | "unavailable";
  sourceName?: string;
}
export interface ReportNavigationEntry { key: string; issueNumber: number; title?: string | null; count?: number }
export type TopicGroupKey = "company" | "field" | "genre";
export interface TopicGroup {
  key: TopicGroupKey;
  name: string;
  blurb: string;
}
export interface TopicLink {
  slug: string;
  name: string;
}

/** 五育并举：一条育人线及其下的稿件 */
export interface FiveLaneView {
  key: string;
  name: string;
  note: string;
  /** 达标的稿件总数（含未返回的） */
  total: number;
  items: FiveEducationItem[];
  /** 德育不筛选，指向站内主题 */
  topicHref: string | null;
}
export interface FiveEducationItem {
  id: string;
  title: string;
  summary: string | null;
  sourceName: string;
  score: number | null;
  at: string;
  topic: TopicLink | null;
}
export interface FiveEducationResponse {
  lanes: FiveLaneView[];
  /** 国家层面的五育文件 */
  policy: FiveEducationItem[];
  /** 这一页在主题体系里的身份，用于主题页头部与面包屑 */
  topic: TopicLink & { definition: string; groupName: string };
  updatedAt: string;
}
export interface Brand {
  src: string | null;
  monogram: string;
  raster: boolean;
}
export interface TopicSummary extends TopicLink {
  group: TopicGroupKey;
  definition: string;
  brand: Brand | null;
  total: number;
  selectedCount: number;
  recent: number;
  indexable: boolean;
  latest: { title: string; at: string } | null;
}
export interface TopicsResponse {
  groups: TopicGroup[];
  topics: TopicSummary[];
}
export interface SearchSuggestions {
  topics: Array<TopicLink & { group: TopicGroupKey }>;
  hot: Array<{ rank: number; title: string; to: string }>;
}
export interface TopicPage {
  topic: TopicSummary & { groupName: string };
  modules: Record<string, unknown>;
  items: FeedItemSummary[];
  page: number;
  pageCount: number;
  pageSize: number;
}
