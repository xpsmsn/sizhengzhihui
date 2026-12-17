// AI生成
// Item detail and Markdown export, both behind the same visibility and licence rules.
export { insightDetail, listInsightTags, listInsights, listInsightsByTag } from "../reports/insights.ts";
interface DetailRow extends ItemRow {
  body_html: string | null;
  body_text: string | null;
  body_status: string;
  source_kind: string;
  tr_html: string | null;
  tr_complete: boolean | null;
  topics: string[];
}
export type DetailResult =
  | { kind: "found"; item: SiteItemDetail; row: DetailRow }
  | { kind: "not_found" };
function withOutline(html: string): { html: string; outline: OutlineEntry[] } {
  const outline: OutlineEntry[] = [];
  let n = 0;
  const out = html.replace(/<h([2-4])(?: id="sec-\d+")?>([\s\S]*?)<\/h\1>/gi, (_m, level: string, inner: string) => { n += 1; const id = `sec-${n}`; const text = stripTagMarkup(inner, "").trim(); if (text) outline.push({ id, text: text.slice(0, 80), level: Number(level) }); return `<h${level} id="${id}">${inner}</h${level}>`; });
  return { html: out, outline };
}
async function loadRow(id: string): Promise<DetailRow | null> {
  const [row] = await sql<DetailRow[]>`
    SELECT ${ITEM_COLUMNS}, a.body_html, a.body_text, a.body_status, s.kind AS source_kind, tr.body_html AS tr_html, tr.complete AS tr_complete,
      ${topicMembership()} AS topics
    ${ITEM_FROM}
    WHERE p.article_id = ${id}`;
  return row ?? null;
}
function readingBody(
  language: "zh" | "original",
  zh: { html: string; kind: "translation" | "original" } | null,
  original: string | null,
  complete: boolean,
  page: (html: string) => { html: string; outline: OutlineEntry[] },
): Pick<SiteItemDetail, "body" | "outline" | "hasTranslation" | "bodyLanguage"> {
  const bodyLanguage = language === "original" && original ? "original" : zh?.html ? "zh" : "original";
  const shown = bodyLanguage === "zh" ? zh!.html : original;
  const sent = shown ? page(shown) : { html: shown, outline: [] };
  return { body: { zh: bodyLanguage === "zh" ? sent.html : null, original: bodyLanguage === "original" ? sent.html : null, zhKind: zh?.kind ?? null, complete }, outline: sent.outline, hasTranslation: zh?.kind === "translation" && !!zh.html && !!original, bodyLanguage, };
}
const RECOMMEND_LIMIT = 5;
const RECOMMEND_SCAN = 40;
async function loadTopicRecommendations(slug: string, currentId: string, now: Date, current: { title: string; factId: string | null }): Promise<TopicRecommendation[]> {
  const topic = findTopic(slug);
  if (!topic) return [];
  // 同主题的其他公开文章：先按精选、时间排好，再逐条剔掉与当前文章同一件事的报道，
  // 以及彼此重复的事件（同事件判断与解读侧栏、列表页聚合共用 industry/merge.ts）。
  const rows = await sql<{ id: string; title: string; sourceName: string; score: number | null; factId: string | null }[]>`
    SELECT p.article_id AS id, p.title, s.name AS "sourceName", p.score, p.fact_id::text AS "factId"
    FROM publications p JOIN sources s ON s.id = p.source_id
    WHERE p.tags && ${topic.tags} AND p.article_id <> ${currentId}
      AND ${listedCondition(now)}
    ORDER BY p.selected DESC, p.timeline_at DESC, p.score DESC NULLS LAST
    LIMIT ${RECOMMEND_SCAN}`;
  const sameEvent = (a: { title: string; factId: string | null }, b: { title: string; factId: string | null }) =>
    (a.factId !== null && a.factId === b.factId)
    || shareFile(a.title, b.title)
    || titleSimilar(a.title, b.title)
    || sameVoice(a.title, b.title);
  const picked: { title: string; factId: string | null }[] = [];
  const out: TopicRecommendation[] = [];
  for (const r of rows) {
    const candidate = { title: r.title, factId: r.factId };
    if (sameEvent(current, candidate) || picked.some((p) => sameEvent(p, candidate))) continue;
    picked.push(candidate);
    out.push({ id: r.id, title: r.title, sourceName: r.sourceName, score: r.score });
    if (out.length >= RECOMMEND_LIMIT) break;
  }
  return out;
}
export async function loadItemDetail(id: string, language: "zh" | "original" = "zh", now = new Date()): Promise<DetailResult> {
  const row = await loadRow(id);
  if (!row || !hasItemPage({ visibility: row.visibility, sourceMode: row.source_mode })) return { kind: "not_found" };
  const summary = toItemSummary(row);
  if (row.visibility === "summary-only") {
    const item: SiteItemDetail = {
      ...summary,
      selected: false,
      score: null,
      category: null,
      story: null,
      reason: null,
      tags: [],
      x: null,
      readingMode: "summary-only",
      author: null,
      body: null,
      original: null,
      insight: null,
      reading: { mode: "summary", chars: 0, minutes: 0, docNumber: null },
      outline: [],
      relatedStories: [],
      topics: [],
      indexable: false,
      markdownAvailable: false,
      group: null,
      hasTranslation: false,
      bodyLanguage: "original",
      recommendations: [],
    };
    return { kind: "found", item, row };
  }
  const related = await sql<StoryRef[]>`
    SELECT DISTINCT st.public_id::text AS "publicId", st.title
    FROM fact_articles fa JOIN facts f ON f.id = fa.fact_id JOIN stories st ON st.id = f.story_id
    WHERE fa.article_id = ${id} AND fa.role <> 'mention' AND st.merged_into IS NULL
    ORDER BY "publicId" LIMIT 6`;
  let x: SiteItemDetail["x"] = null;
  let reading: Pick<SiteItemDetail, "body" | "outline" | "hasTranslation" | "bodyLanguage"> = { body: null, outline: [], hasTranslation: false, bodyLanguage: "original" };
  if (showsPost(row)) {
    const post = xView(row, false, true);
    const text = String(row.x_post?.text ?? row.body_text ?? "");
    if (post?.translation || text.trim()) reading = readingBody(language, post?.translation ? { html: textToHtml(post.translation), kind: "translation" } : null, text.trim() ? textToHtml(text) : null, true,
      (html) => ({ html, outline: withOutline(html).outline }));
    if (post) {
      const { text: _text, translation: _translation, ...shown } = post;
      x = shown;
    }
  } else if (row.body_mode === "full" && row.body_html) {
    const chinese = isChineseBody(row);
    const titles = [row.title, row.original_title];
    const body = dropLeadingTitleBlock(row.body_html, titles);
    const zh = chinese ? { html: body, kind: "original" as const } : row.tr_html ? { html: row.tr_html, kind: "translation" as const } : null;
    reading = readingBody(language, zh, chinese ? null : body, chinese ? true : row.tr_complete ?? false, (html) => withOutline(proxyBodyImages(html)));
  }
  let group: SiteItemDetail["group"] = null;
  if (row.fact_id) {
    const [g] = await sql<{ public_id: string; reports: number; sources: number }[]>`
      SELECT f.public_id, count(p.article_id) AS reports, count(DISTINCT p.source_id) AS sources
      FROM facts f JOIN fact_articles fa ON fa.fact_id = f.id JOIN publications p ON p.article_id = fa.article_id
      WHERE f.id = ${row.fact_id} AND ${evidenceCondition()} AND ${listedCondition(now)}
      GROUP BY f.public_id`;
    if (g) {
      group = { factId: g.public_id, reportCount: Number(g.reports), additionalSourceCount: Math.max(0, Number(g.sources) - 1), };
    }
  }
  const sameEvent = (await seatHolders([row], now)).get(row.id) ?? null;
  const original = reading.body || row.channel === "x" || row.body_status !== "ok"
    ? null
    : originalPreview({ text: row.body_text, html: row.body_html, sourceKind: row.source_kind });
  const hasBody = !!(reading.body?.zh || reading.body?.original);
  const chars = original?.chars ?? (row.body_text ? [...row.body_text.replace(/\s+/g, " ")].length : 0);
  const mode = readingModeOf({ hasBody, hasExcerpt: !!original?.excerpt });
  const insight = hasBody ? null : await itemInsight(id);
  const recommendations = row.topics[0]
    ? await loadTopicRecommendations(row.topics[0], id, now, { title: row.title, factId: row.fact_id == null ? null : String(row.fact_id) })
    : [];
  const item: SiteItemDetail = {
    ...summary,
    x,
    ...(sameEvent ? { reason: null, sameEvent } : {}),
    readingMode: "full",
    author: row.author,
    body: reading.body,
    original,
    insight,
    reading: { mode, chars, minutes: readingMinutesOf(chars), docNumber: original?.docNumber ?? docNumberOf(row.body_text) },
    outline: reading.outline,
    relatedStories: related,
    topics: topicLinks(row.topics),
    indexable: row.indexable,
    markdownAvailable: markdownAvailable(row),
    group,
    hasTranslation: reading.hasTranslation,
    bodyLanguage: reading.bodyLanguage,
    recommendations,
  };
  return { kind: "found", item, row };
}
export function markdownAvailable(row: {
  visibility: string; source_mode: string; summary: string | null; body_mode: string; body_html?: string | null; channel: string; x_post: Record<string, any> | null;
}): boolean {
  if (row.visibility !== "public" || !hasItemPage({ visibility: row.visibility, sourceMode: row.source_mode })) return false;
  return !!row.summary || (showsPost(row) && (!!row.x_post?.text || !!row.x_post?.media?.length || !!row.x_post?.quoted?.text)) || (row.body_mode === "full" && !!row.body_html);
}
// AI生成
// What a page may show of an original whose full text it does not carry.
//
// The full text is gated by licence (rules.ts bodyModeOf). An unlicensed original still needs to be
// recognisable: readers must see whether it is the document they came for. Two things do that without
// copying the work — the document's own facts (number, length, headings) and a short opening quote.
//
// The quote is the only part that copies the original, so its rules are fixed here and nowhere else:
//   - it is the opening run of the text, never a collage of chosen passages;
//   - it is capped by both an absolute length and a share of the original, the smaller one wins;
//   - below a floor it is dropped rather than shown as a stub (quoting too much of a short piece is
//     substitution, quoting too little of it is noise);
//   - it is plain text: no images, which a proxy would copy as well.
//   - the text usually opens with the title the page already shows above it, so the quote starts
//     after that title: a page that says the same thing twice is not citing the original.
// Anything that leaves the website as data (RSS, /api/v1, MCP, llms.txt, Markdown export, the search
// index) does not carry it: a quote inside a page is a citation, the same quote in a feed is
// redistribution.
export const EXCERPT_MAX_CHARS = 150;
export const EXCERPT_MAX_RATIO = 0.15;
export const EXCERPT_MIN_CHARS = 40;
export const HEADING_LIMIT = 10;
export const HEADING_MAX_CHARS = 30;
export interface OriginalPreview {
  excerpt: string | null;
  headings: string[];
  docNumber: string | null;
  chars: number;
}
export function excerptOf(text: string | null | undefined, quote = true): string | null {
  if (!quote) return null;
  const clean = (text ?? "").replace(/\s+/g, " ").trim();
  const all = [...clean];
  const cap = Math.min(EXCERPT_MAX_CHARS, Math.floor(all.length * EXCERPT_MAX_RATIO));
  if (cap < EXCERPT_MIN_CHARS) return null;
  const head = all.slice(0, cap).join("");
  const sentence = Math.max(head.lastIndexOf("。"), head.lastIndexOf("！"), head.lastIndexOf("？"), head.lastIndexOf("；"));
  if (sentence >= cap / 2) return head.slice(0, sentence + 1).trim();
  return `${head.trimEnd()}…`;
}
export function headingsOf(html: string | null | undefined): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const match of (html ?? "").matchAll(/<h[23][^>]*>([\s\S]*?)<\/h[23]>/gi)) {
    const text = collapse(stripTagMarkup(match[1] ?? "", ""));
    if (!text || seen.has(text)) continue;
    seen.add(text);
    out.push(truncate(text, HEADING_MAX_CHARS));
    if (out.length >= HEADING_LIMIT) break;
  }
  return out;
}
const DOC_NUMBER = /([一-鿿]{1,8}[〔［[]\s*(?:19|20)\d{2}\s*[〕］\]]\s*第?\s*\d+\s*号)|((?:19|20)\d{2}\s*年\s*第?\s*\d+\s*号)/;
export function docNumberOf(text: string | null | undefined): string | null {
  const found = DOC_NUMBER.exec((text ?? "").slice(0, 800));
  return found ? collapse(found[0]).replace(/\s+/g, "") : null;
}
export function mayQuote(sourceKind: string | null | undefined): boolean {
  return sourceKind !== "mp_account";
}
export function originalPreview(input: { text: string | null; html: string | null; sourceKind?: string | null; quote?: boolean }): OriginalPreview | null {
  const text = input.text ?? "";
  if (!text.trim()) return null;
  return { excerpt: excerptOf(text, input.quote !== false && mayQuote(input.sourceKind)), headings: headingsOf(input.html), docNumber: docNumberOf(text), chars: [...text.replace(/\s+/g, " ")].length, };
}
function collapse(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}
// AI生成
// What a page may show of one article, and how long it takes to read.
//
// A detail page is in one of three states, and says which one it is in, so a reader knows before
// scrolling whether the whole original is here or only a taste of it:
//   - "full-text": the original is here in full;
//   - "excerpt": the page may quote its opening and show its own headings;
//   - "summary": the page carries a summary and a way out, nothing of the text itself.
/** Chinese reading speed for this kind of material, in characters a minute. */
const CHARS_PER_MINUTE = 400;
export type ReadingMode = "full-text" | "excerpt" | "summary";
export function readingModeOf(input: { hasBody: boolean; hasExcerpt: boolean }): ReadingMode {
  if (input.hasBody) return "full-text";
  return input.hasExcerpt ? "excerpt" : "summary";
}
export function readingMinutesOf(chars: number): number {
  if (!Number.isFinite(chars) || chars <= 0) return 0;
  return Math.max(1, Math.round(chars / CHARS_PER_MINUTE));
}
// AI生成
// Starred items live in the browser; this tells the page which ones are still public, and the source
// name a public one shows today (older stars saved the admin name). A starred item stays available as
// long as its page does (rules.hasItemPage), whether or not it is in the lists.
export async function itemAvailability(ids: string[]): Promise<Record<string, ItemAvailability>> {
  const clean = [...new Set(ids.filter((id) => /^[a-zA-Z0-9_-]{1,80}$/.test(id)))].slice(0, 500);
  const out: Record<string, ItemAvailability> = {};
  for (const id of clean) out[id] = { status: "unavailable" };
  if (clean.length === 0) return out;
  const rows = await sql<{ id: string; visibility: string; source_mode: string; source_name: string }[]>`
    SELECT p.article_id AS id, p.visibility, s.participation_mode AS source_mode, s.name AS source_name
    FROM publications p JOIN sources s ON s.id = p.source_id WHERE p.article_id IN ${sql(clean)}`;
  for (const r of rows) {
    if (!hasItemPage({ visibility: r.visibility, sourceMode: r.source_mode })) continue;
    out[r.id] = { status: r.visibility === "summary-only" ? "summary-only" : "public", sourceName: publicSourceName(r.source_name) };
  }
  return out;
}
// AI生成
// The reading layer of the public read face: a page that shows the original in full shows it, a
// page that may quote it shows a taste of it, a page that may show neither carries a summary and
// a way out. The rule of what may be quoted is publication/excerpt.ts; what may be shown in full is
// publication/licence.ts.
interface InsightRow {
  article_id: string;
  tldr: string | null;
  background: string | null;
  key_points: string[] | null;
  quote: string | null;
  significance: string | null;
  implications: string | null;
  questions: string[] | null;
}
export async function itemInsight(articleId: string): Promise<SiteItemInsight | null> {
  const [r] = await sql<InsightRow[]>`
    SELECT article_id, tldr, background, key_points, quote, significance, implications, questions
    FROM insights WHERE article_id = ${articleId}`;
  if (!r) return null;
  return { tldr: r.tldr ?? "", background: r.background ?? "", keyPoints: r.key_points ?? [], quote: r.quote ?? "", significance: r.significance ?? "", implications: r.implications ?? "", questions: r.questions ?? [], };
}
// AI生成
// 官方文件的正文开头常重复文件自己的标题（发文机关的版头：发文机关标志、文件标题）。
// 页面标题已经写过一次，正文里再出现一次就成了噪音；它常是 h3/h4，还会被正文样式加上方点，
// 看起来像两条并列的项目符号。这里把开头那段与标题重复的块去掉，其余正文一字不动。
//
// 只在"确实重复"时才动，三条依据：
//   - 逐字比对：开头的块与标题的最长公共子序列够长、够像（去标点后比），才删；
//   - 整组才算：标题常被拆成"机关+事由"两行，只删一半会留下半截标题（还带方点），
//     所以要几行合起来像标题才算——一组既要能说清标题（覆盖），自己也不能有太多别的（纯度）；
//   - 版头结构：开头是个文件标题，紧跟着的下一块只有发文字号——公文版头就是这样排的，
//     这时那个标题级块就是文件自己的标题（哪怕页面上的标题被改写过）。
// 三条都不成立就原样返回——宁可多一句重复，也不误删正文的第一句。
const NOISE = /[\s《》「」『』（）()【】〔〕\[\]{}"'“”‘’,，。、：:；;！!？?·…—\-~～]/;
export function withoutNoise(text: string, limit = Number.MAX_SAFE_INTEGER): { text: string; ends: number[] } {
  const chars: string[] = [];
  const ends: number[] = [];
  let at = 0;
  for (const ch of text) {
    at += ch.length;
    if (NOISE.test(ch)) continue;
    chars.push(ch);
    ends.push(at);
    if (chars.length >= limit) break;
  }
  return { text: chars.join(""), ends };
}
function bare(s: string): string {
  return s
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(NOISE, "")
    .replace(/\d{4}年\d{1,2}月\d{1,2}日$/, "");
}
function stripTail(s: string): string {
  return s
    .replace(/[（(]\s*\d{4}\s*年\s*\d{1,2}\s*月\s*\d{1,2}\s*日\s*[）)]\s*$/, "")
    .replace(/[^\s]{0,12}[〔\[［(]\s*(?:19|20)\d{2}\s*[〕\]］)]\s*第?\s*\d+\s*号\s*[）)]?\s*$/, "")
    .replace(/\d{4}\s*年\s*\d{1,2}\s*月\s*\d{1,2}\s*日\s*$/, "");
}
function hasVisibleText(html: string): boolean {
  return html.replace(/<[^>]+>/g, " ").replace(/&nbsp;|&#160;/gi, " ").replace(/\s/g, "").length > 0;
}
function plain(s: string): string {
  return bare(stripTail(s.replace(/<[^>]+>/g, " ").replace(/&nbsp;|&#160;/gi, " ")));
}
function commonLength(a: string, b: string): number {
  let prev = new Array<number>(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    const cur = new Array<number>(b.length + 1).fill(0);
    for (let j = 1; j <= b.length; j++) {
      cur[j] = a[i - 1] === b[j - 1] ? prev[j - 1]! + 1 : Math.max(prev[j]!, cur[j - 1]!);
    }
    prev = cur;
  }
  return prev[b.length]!;
}
const TITLE_COVER = 0.9;
const GROUP_PURITY = 0.7;
const MIN_COMMON = 8;
const MAX_BLOCKS = 4;
const LEADING_BLOCK = /^<(h[1-6]|p)\b[^>]*>([\s\S]*?)<\/\1>/i;
const DOC_NUMBER_BLOCK = /^[^\s〔（(]{0,12}[〔\[［(]\s*(?:19|20)\d{2}\s*[〕\]］)]\s*第?\s*\d+\s*号\s*$/;
const MIN_HEADING_CHARS = 12;
interface LeadingBlock {
  start: number;
  end: number;
  tag: string;
  text: string;
  raw: string;
}
function leadingBlocks(html: string): LeadingBlock[] {
  const blocks: LeadingBlock[] = [];
  let at = /^\s*/.exec(html)![0].length;
  while (blocks.length < MAX_BLOCKS) {
    const rest = html.slice(at);
    const m = LEADING_BLOCK.exec(rest);
    if (!m || m.index !== 0) break;
    const end = at + m[0].length;
    const raw = m[2]!.replace(/<[^>]+>/g, "").replace(/&nbsp;|&#160;/gi, " ").trim();
    blocks.push({ start: at, end, tag: m[1]!.toLowerCase(), text: plain(m[2]!), raw });
    at = end + /^\s*/.exec(html.slice(end))![0].length;
  }
  return blocks;
}
export function leadingTitleCut(text: string, titles: Array<string | null | undefined>): number {
  if (!text.trim()) return 0;
  const { text: norm, ends } = withoutNoise(text);
  if (!norm) return 0;
  let best = 0;
  for (const raw of titles) {
    const target = withoutNoise(raw ?? "").text;
    if (target.length < MIN_COMMON) continue;
    const limit = Math.min(target.length, norm.length);
    for (let s = 0; s <= limit; s++) {
      if (!target.startsWith(norm.slice(0, s))) continue;
      if (!norm.startsWith(target, s)) continue;
      const end = ends[s + target.length - 1]!;
      if (end > best) best = end;
    }
  }
  return best;
}
export async function exportMarkdown(id: string): Promise<{ filename: string; body: string } | null> {
  const row = await loadRow(id);
  if (!row || !markdownAvailable(row)) return null;
  const lines: string[] = [];
  lines.push(`# ${row.title}`, "");
  if (row.original_title) lines.push(`> 原标题：${row.original_title}`, "");
  lines.push(`- 来源：${publicSourceName(row.source_name)}`);
  lines.push(row.published_at ? `- 发布时间：${row.published_at.toISOString()}` : `- 收录时间：${row.discovered_at.toISOString()}`);
  lines.push(`- ${SITE.name}：${itemUrl(row.id)}`);
  lines.push(`- 原文：${row.url}`, "");
  if (row.summary) lines.push("## 摘要", "", row.summary, "");
  if (row.selected && row.seat && row.reason) lines.push(`## ${ITEM_COPY.reasonLabel}`, "", row.reason, "");
  if (showsPost(row) && row.x_post) {
    const post = xView(row);
    if (post?.text) lines.push("## 正文", "", post.text, "");
    if (post?.translation) lines.push("## 中文译文", "", post.translation, "");
    for (const media of post?.media ?? []) {
      const url = media.url.startsWith("/") ? siteUrl(media.url) : media.url;
      lines.push(media.kind === "image" ? `![${media.alt ?? ""}](${url})` : `[视频](${url})`, "");
    }
    const q = post?.quoted;
    if (q?.text) lines.push(`## 引用 @${q.handle ?? ""}`, "", ...String(q.text).split("\n").map((l) => `> ${l}`), "", ...(q.url ? [q.url, ""] : []));
    if (q?.text && q.translation) lines.push("### 引用中文译文", "", ...q.translation.split("\n").map((l) => `> ${l}`), "");
  } else if (row.body_mode === "full" && row.body_html) {
    const translation = exportTranslation(row);
    if (translation) lines.push("## 正文 · 中文译文", "", bodyToMarkdown(translation, row.url), "");
    const body = dropLeadingTitleBlock(row.body_html, [row.title, row.original_title]);
    lines.push(isChineseBody(row) ? "## 正文" : "## 正文 · 原文", "", bodyToMarkdown(body, row.url), "");
  }
  return { filename: `${SITE.mcpPrefix}-${row.id}.md`, body: lines.join("\n").replace(/\n{3,}/g, "\n\n") };
}
export function dropLeadingTitleBlock(html: string, titles: Array<string | null | undefined>): string {
  if (!html.trim()) return html;
  const targets = titles.map((t) => plain(t ?? "")).filter((t) => t.length >= MIN_COMMON);
  if (targets.length === 0) return html;
  const blocks = leadingBlocks(html);
  if (blocks.length === 0) return html;
  let best = { k: 0, cover: 0, purity: 0 };
  for (const target of targets) {
    const common: number[] = [];
    for (let k = 1; k <= blocks.length; k++) {
      const combined = blocks.slice(0, k).map((b) => b.text).join("");
      common.push(commonLength(combined, target));
    }
    if (common[0]! < MIN_COMMON) continue;
    for (let k = 1; k <= blocks.length; k++) {
      if (k > 1 && common[k - 1]! <= common[k - 2]!) break;
      const combined = blocks.slice(0, k).map((b) => b.text).join("");
      const cover = common[k - 1]! / target.length;
      const purity = common[k - 1]! / Math.max(combined.length, 1);
      if (cover < TITLE_COVER || purity < GROUP_PURITY || common[k - 1]! < MIN_COMMON) continue;
      if (cover > best.cover || (cover === best.cover && purity > best.purity)) best = { k, cover, purity };
    }
  }
  const cut = (end: number) => html.slice(0, blocks[0]!.start) + html.slice(end);
  const keepBody = (rest: string) => (hasVisibleText(rest) ? rest : html);
  if (best.k) return keepBody(cut(blocks[best.k - 1]!.end));
  const head = blocks[0]!;
  const next = blocks[1];
  if (/^h[1-6]$/.test(head.tag) && head.text.length >= MIN_HEADING_CHARS && isFileStyleTitle(head.text)
    && next && DOC_NUMBER_BLOCK.test(next.raw)) {
    return keepBody(cut(head.end));
  }
  return html;
}
import { type ItemAvailability, type OutlineEntry, type SiteItemDetail, type SiteItemInsight, type StoryRef, type TopicRecommendation } from "@aihot/contracts/site";
import { sameVoice, shareFile, titleSimilar } from "@aihot/industry/merge";
import { ITEM_COPY, SITE } from "@aihot/site";
import { bodyToMarkdown } from "../content/extract.ts";
import { sql } from "../db.ts";
import { stripTagMarkup, truncate } from "../lib/text.ts";
import { proxyBodyImages } from "../media/imgproxy.ts";
import { textToHtml } from "../content/sanitize.ts";
import { ITEM_COLUMNS, ITEM_FROM, exportTranslation, isChineseBody, seatHolders, showsPost, toItemSummary, xView, type ItemRow } from "./items.ts";
import { evidenceCondition, hasItemPage, isFileStyleTitle, itemUrl, listedCondition, publicSourceName, siteUrl } from "./scope.ts";
import { findTopic, topicLinks, topicMembership } from "./topics.ts";
