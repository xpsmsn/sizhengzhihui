// AI生成
// Title block choice, body chrome cleanup and Markdown body rendering.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { dropLeadingTitleBlock } from "@aihot/backend/publication/detail";
import { readable } from "@aihot/backend/content/extract";
import { cleanBody } from "@aihot/backend/content/sanitize";
import * as cheerio from "cheerio";
import { markdownBody } from "@aihot/backend/content/extract";
import { fromMarkdown, needsTitle } from "@aihot/backend/sources/web-list";
import { stripTags } from "@aihot/backend/lib/text";
// 官方文件的正文开头常重复文件自己的标题（发文机关的版头）。页面标题已经写过一次，
// 正文里再出现一次就成了噪音；渲染成 h3/h4 时还会被正文样式加上方点，看起来像列表。
describe("title-block", async () => {
test("a body that opens with the document's own title drops that block", () => {
  const html = `<h2><span>教育部关于加强大中小学国家安全教育的实施意见</span></h2><p>教体艺〔2017〕6号</p><p>各省、自治区、直辖市教育厅：</p>`; const out = dropLeadingTitleBlock(html, ["教育部关于加强大中小学国家安全教育的实施意见（2017年7月3日）"]); assert.ok(!out.includes("加强大中小学国家安全教育"), "开头的标题块被去掉");
  assert.ok(out.includes("教体艺〔2017〕6号"), "文号保留"); assert.ok(out.includes("各省、自治区、直辖市教育厅"), "正文保留");
});
test("a title split across two blocks is dropped as a whole, not one half", () => {
  const html = `<h3>教育部等五部门关于印发</h3><h3>《“人工智能+教育”行动计划》的通知</h3><p>教科信〔2026〕1号</p><p>现将《“人工智能+教育”行动计划》印发给你们。</p>`; const out = dropLeadingTitleBlock(html, ["教育部等五部门印发《“人工智能+教育”行动计划》"]); assert.ok(!out.includes("<h3"), "两段标题一起去掉，不留半截标题级块");
  assert.ok(!out.includes("教育部等五部门关于印发"), "标题的上半段去掉"); assert.ok(!out.includes("行动计划》的通知"), "标题的下半段也去掉"); assert.ok(out.includes("教科信〔2026〕1号"), "文号保留"); assert.ok(out.includes("现将《"), "正文保留");
});
test("a body that opens with something else keeps everything", () => { const html = `<h2>一、总体要求</h2><p>各省高校要提高政治站位。</p>`; const out = dropLeadingTitleBlock(html, ["教育部关于加强大中小学国家安全教育的实施意见"]); assert.equal(out, html, "不是标题就不动"); });
test("the original title counts as the title too", () => {
  const html = `<p><strong>国务院关于《医疗康复护理扩容提升工程实施方案》的批复</strong></p><p>国函〔2026〕99号</p><p>国家卫生健康委：</p>`; const out = dropLeadingTitleBlock(html, ["国务院关于批复", "国务院关于《医疗康复护理扩容提升工程实施方案》的批复"]); assert.ok(!out.includes("扩容提升工程实施方案"), "与原标题重复的块被去掉");
  assert.ok(out.includes("国函〔2026〕99号"));
});
test("a body that is only one paragraph keeps its text even when it echoes the title", () => {
  const html = "<p>2027届全国普通高校毕业生就业创业工作部署会召开。</p>"; const out = dropLeadingTitleBlock(html, ["教育部部署2027届全国普通高校毕业生就业创业工作"]); assert.equal(out, html, "唯一的一段正文不删");
});
test("a body that only repeats its title keeps its text too", () => { const html = "<p>教育部关于加强大中小学国家安全教育的实施意见</p>"; const out = dropLeadingTitleBlock(html, ["教育部关于加强大中小学国家安全教育的实施意见"]); assert.equal(out, html, "删空等于丢正文，保留"); });
test("a body without a leading block is returned unchanged", () => { assert.equal(dropLeadingTitleBlock("", ["标题"]), ""); assert.equal(dropLeadingTitleBlock("<p>直接就是正文。</p>", ["标题"]), "<p>直接就是正文。</p>"); });
test("the rest of the body is untouched, whitespace included", () => {
  const html = `<h2>教育部关于加强大中小学国家安全教育的实施意见</h2>\n<p>正文第一段。</p>\n<p>正文第二段。</p>`; const out = dropLeadingTitleBlock(html, ["教育部关于加强大中小学国家安全教育的实施意见"]); assert.equal(out, "\n<p>正文第一段。</p>\n<p>正文第二段。</p>");
});
test("a title block that only mentions the title stays: the block carries other words too", () => {
  const html = `<p>现将《教育部关于加强大中小学国家安全教育的实施意见》印发给你们，请遵照执行。</p><p>各省、自治区、直辖市教育厅：</p>`; const out = dropLeadingTitleBlock(html, ["教育部关于加强大中小学国家安全教育的实施意见"]); assert.equal(out, html, "不是版头就不动");
});
test("the header layout speaks for itself: a file title followed by its number", () => {
  const html = `<h3>教育部办公厅关于开展职业教育教师队伍能力提升行动的通知</h3><p>教师厅函〔2022〕8号</p><p>各省、自治区、直辖市教育厅：</p>`; const out = dropLeadingTitleBlock(html, ["教育部办公厅部署职业教育教师队伍能力提升行动2022年重点工作任务"]); assert.ok(!out.includes("能力提升行动的通知"), "版头里的标题块被去掉");
  assert.ok(out.includes("教师厅函〔2022〕8号"), "文号保留"); assert.ok(out.includes("各省、自治区、直辖市教育厅"), "正文保留");
});
test("a document whose title is woven into its first sentence keeps its first block", () => {
  const html = `<p>中华人民共和国国务院令</p><p>第850号</p><p>中医药传统知识保护条例已经2026年9月18日国务院第97次常务会议通过现予公布。</p>`; const out = dropLeadingTitleBlock(html, ["中医药传统知识保护条例"]); assert.equal(out, html, "整段保留");
});
test("the page and the Markdown export both drop the block the title already says", () => {
  const detail = readFileSync(path.resolve(import.meta.dirname, "../packages/backend/src/publication/detail.ts"), "utf8"); const page = detail.slice(detail.indexOf("export async function loadItemDetail"));
  const exported = detail.slice(detail.indexOf("export async function exportMarkdown")); assert.match(page, /dropLeadingTitleBlock\(/, "详情页读正文时去掉开头标题块"); assert.match(exported, /dropLeadingTitleBlock\(/, "Markdown 导出也去掉开头标题块");
});
test("a foreign original that repeats its own title at the top drops that too", () => {
  const html = `<h2>Notice on the Administration of Foreign Exchange</h2><p>Issued by the Authority. The following rules apply to all registered institutions.</p>`;
  const out = dropLeadingTitleBlock(html, ["关于外汇管理的通知", "Notice on the Administration of Foreign Exchange"]); assert.ok(!out.includes("Notice on the Administration"), "重复的标题块去掉");
  assert.ok(out.includes("The following rules apply"), "正文保留");
});
test("a foreign original that opens with a section heading keeps it", () => {
  const html = `<h2>I. Background</h2><p>The Authority has reviewed the rules and decided to amend them.</p>`; const out = dropLeadingTitleBlock(html, ["关于外汇管理的通知", "Notice on the Administration of Foreign Exchange"]);
  assert.equal(out, html, "小标题不是标题，整段保留");
});
});
// A page's own furniture must not end up in the body it stores: the language switcher and breadcrumb a
// government portal prints above its article, the byline under the title ("2026-12-05　来源：《人民日报》"),
describe("body-chrome", async () => {
const BODY = "本报北京12月4日电（记者闫伊乔）近日，中办、国办印发《关于深入推进基础教育高质量发展的意见》，对基础教育高质量发展作出全面系统部署。"
  + "意见提出，到2030年，九年义务教育优质均衡水平显著提升，免费教育范围稳步扩大，普通高中学位供给持续增加。"
  + "针对科技革命与新质生产力对人才培养的新要求，意见提出一系列创新举措：在资源配置上，完善办学标准，科学规划布局。";
const MOE_PAGE = `<!doctype html><html><head><title>推进基础教育高质量发展有新部署 - 中华人民共和国教育部政府门户网站</title></head><body>
<div class="moe-page-set">
  <div class="m_top"><a href="http://www.moe.gov.cn/"><img src="http://www.moe.gov.cn/images/logo.png"></a>
    <ul><li><span>Languages</span><dl><dd><a href="http://en.moe.gov.cn/">English</a></dd><dd><a href="http://ru.moe.gov.cn/">Русский</a></dd><dd><a href="http://jp.moe.gov.cn/">日本語</a></dd></dl></li>
      <li><a href="http://www.moe.gov.cn/x/">微言教育</a></li><li>无障碍浏览</li></ul>
  </div>
  <div class="moe-breadcrumb"><span>当前位置：</span><a href="http://www.moe.gov.cn/">首页</a>&nbsp;&gt;&nbsp;<a href="../../">新闻</a></div>
  <div class="moe-detail-box">
    <h1>推进基础教育高质量发展有新部署</h1>
    <div class="moe-detail-shuxing">2026-12-05　来源：《人民日报》<span class="shoucang">收藏</span></div>
    <div class=TRS_Editor><p>　　${BODY}</p><p>　　${BODY}</p></div>
    <p>（责任编辑：杨冉）</p>
  </div>
  <div class="moe-foot">网站声明 网站地图 联系我们 版权所有：中华人民共和国教育部</div>
</div></body></html>`;
const GOV_PAGE = `<!doctype html><html><head><title>民政部门全面从严治党答记者问</title></head><body>
<div class="pages-title"><h1>民政部门全面从严治党答记者问</h1></div>
<div class="pages-date"><span>2026-12-08 09:49</span><span>来源：</span><span>人民日报</span><span>字号：默认 大 超大</span><span>| 打印 |</span></div>
<div class="pages_content"><p>${BODY}</p><p>${BODY}</p>
<p>免责声明：凡本站注明“稿件来源：教育在线”的所有文字、图片和音视频稿件，版权均属本网所有。</p></div>
</body></html>`;
test("a portal page's header, breadcrumb, byline and credit line stay out of the body", () => {
  const got = readable(MOE_PAGE, "http://www.moe.gov.cn/jyb_xwfb/s5147/t20261207_1461204.html"); assert.ok(got, "有正文"); assert.equal(got.via, "container", "优先取模板自带的正文容器");
  for (const chrome of ["Languages", "无障碍浏览", "当前位置", "首页", "收藏", "来源：《人民日报》", "责任编辑", "网站声明"]) {
    assert.ok(!got.text.includes(chrome), `正文不含「${chrome}」`);
  }
  assert.ok(got.text.startsWith("本报北京12月4日电"), "正文从第一句开始，节选不再被导航污染");
});
test("a page without a known container drops its byline line and its trailing disclaimer", () => {
  const got = readable(GOV_PAGE, "https://www.gov.cn/zhengce/202612/content_1.htm"); assert.ok(got);
  for (const chrome of ["2026-12-08 09:49", "字号", "打印", "免责声明"]) {
    assert.ok(!got.text.includes(chrome), `正文不含「${chrome}」`);
  }
  assert.ok(got.text.startsWith("本报北京12月4日电"));
});
test("a byline printed under the article's own title is dropped, the title stays", () => {
  const html = cleanBody(`<h2>南京农业大学鼓励引导学生在志愿活动中以专业服务“三农”</h2>
<p>发布时间：2026-12-08　作者：阿妮尔　来源：中国教育新闻网</p>
<p>${BODY}</p>`);
  assert.ok(html.includes("<h2>"), "标题保留"); assert.ok(!html.includes("发布时间"), "署名行去掉"); assert.ok(html.includes(BODY.slice(0, 20)));
});
test("a byline a page wraps in a heading of its own is dropped, the real headings stay", () => {
  const html = cleanBody(`<h3>南京农业大学鼓励引导学生在志愿活动中以专业服务“三农”——</h3><h2>青年志愿者的“田野答卷”</h2>
<h2><span>发布时间：2026-12-08</span><span>作者：阿妮尔 王誉茜 丁群</span><span>来源：中国教育新闻网</span></h2>
<p>${BODY}</p>`);
  assert.ok(html.includes("青年志愿者的“田野答卷”"), "标题保留"); assert.ok(!html.includes("发布时间"), "署名标题去掉"); assert.ok(!html.includes("作者：阿妮尔"), "署名标题去掉"); assert.ok(html.includes(BODY.slice(0, 20)));
});
test("a legal notice printed as marker plus numbered clauses is dropped whole", () => {
  const html = cleanBody(`<p>${BODY}</p><p>原文链接：<a href="https://www.eol.cn/x">教育部关于做好2027届工作的通知</a></p>
<p>免责声明：</p>
<p>① 凡本站注明“稿件来源：教育在线”的所有文字、图片和音视频稿件，版权均属本网所有。</p>
<p>② 本站注明稿件来源为其他媒体的文/图等稿件均为转载稿，并不意味着 scrubbing llas subscribers。</p>`);
  assert.ok(!html.includes("免责声明"), "声明标记去掉"); assert.ok(!html.includes("凡本站注明"), "声明条款去掉"); assert.ok(!html.includes("本站注明稿件来源"), "声明条款去掉"); assert.ok(html.includes("原文链接"), "正文的原文链接保留");
});
test("an article that opens with its own sentences keeps them", () => { const html = cleanBody(`<p>近日，教育部召开新闻发布会。</p><p>${BODY}</p>`); assert.ok(html.includes("近日，教育部召开新闻发布会。")); });
test("a long paragraph that happens to start with 来源： is prose, not a byline", () => { const prose = `来源：这是文章正文的一部分，后面还有很长的内容，${BODY}`; assert.ok(cleanBody(`<p>${prose}</p>`).includes("这是文章正文的一部分")); });
});
describe("markdown-body", async () => {
test("reader Markdown preserves block structure and still passes through the HTML whitelist", () => {
  const html = markdownBody(`Page title
# Article

_An italic note_ and **evidence**.

* First
  * Nested
* Second

| Model | Score |
| --- | --- |
| A | 10 |

\`\`\`python
first()

second()
\`\`\`

[source](/source) ![chart](/chart.png)
<script>alert(1)</script><img src="https://example.org/safe.png" onerror="alert(1)">
[unsafe](javascript:alert(1))`, "https://example.org/post");
  const $ = cheerio.load(html); assert.equal($("h2").text(), "Article", "a heading does not require a preceding blank line"); assert.equal($("ul > li > ul > li").text(), "Nested"); assert.equal($("table tbody td").last().text(), "10");
  assert.equal($("pre code").text(), "first()\n\nsecond()\n"); assert.equal($("em").text(), "An italic note"); assert.ok($('a[href="https://example.org/source"]').length); assert.ok($('img[src="https://example.org/chart.png"]').length);
  assert.doesNotMatch(html, /<script|onerror|javascript:/);
});
test("OpenAI Reader pages drop responsive navigation and recommendations, retaining captions and notes", () => {
  const url = "https://openai.com/index/example/";
  const input = `* [Products](https://openai.com/products/)

Introducing Example | OpenAI
# Example

Capabilities

* [Capabilities](${url}#capabilities)
  * [Coding](${url}#coding)

* [Capabilities](${url}#capabilities)

## Capabilities

The actual article.

_In_[_Benchmark⁠_⁠(opens in a new window)](https://example.org/benchmark)_, agents solve tasks._

## Author

OpenAI

_Evaluations may differ in production._

## Keep reading

[View all](https://openai.com/news/)

[Another article](https://openai.com/index/another/)

Footer navigation`;
  const html = markdownBody(input, url); const $ = cheerio.load(html); assert.deepEqual($("h2").map((_, e) => $(e).text()).get(), ["Example", "Capabilities", "Author"]); assert.equal($("ul").length, 0);
  assert.ok(html.includes("The actual article.")); assert.ok(html.includes("Evaluations may differ in production.")); assert.equal($('a[href="https://example.org/benchmark"]').text(), "Benchmark⁠⁠(opens in a new window)");
  assert.doesNotMatch($("body").text(), /Products|Introducing Example|Keep reading|Another article|Footer|_/);
  assert.ok(markdownBody(input, "https://example.org/index/example/").includes("Footer navigation"), "publisher-specific boundaries must not trim unrelated publishers");
});
});
// A rendered listing can repeat an article: a hero's "Read more" link appears before its titled
// card. The first occurrence must not permanently mask the useful headline later in the page.
describe("markdown-title-choice", async () => {
const source = { config: { url: "https://publisher.example/blog", allowUrlPrefixes: ["https://publisher.example/blog/"] } } as never;
const read = (labels: string[]) => fromMarkdown(labels.map(label => `[${label}](https://publisher.example/blog/new-release)`).join("\n\n"), "https://publisher.example", source);
test("a repeated article takes its actual headline after an earlier call to action", () => {
  assert.deepEqual(read(["Read more", "A new model release", "Read more"]), [{ url: "https://publisher.example/blog/new-release", title: "A new model release" }]);
});
test("a clean headline replaces a repeated card label that swallowed its whole summary", () => {
  assert.equal(read(["An overlong card label with article description. ".repeat(4), "A concise actual headline"])[0]!.title, "A concise actual headline");
});
test("the first clean headline stays stable and a lone call to action can still be enriched from its detail page", () => {
  assert.equal(read(["A clean actual headline", "Another title for the same story", "Read more"])[0]!.title, "A clean actual headline"); assert.equal(read(["Read more"])[0]!.title, "Read more");
});
test("Read the Blog labels require the same title enrichment as other calls to action", () => {
  assert.equal(needsTitle("Read the Blog"), true); assert.equal(read(["Read the Blog", "An actual research headline"])[0]!.title, "An actual research headline");
});
});
describe("text", async () => {
test("stripTags ignores > inside quoted HTML attributes", () => {
  assert.equal( stripTags('<a title="Platforms > Xbox [11,780 articles]" href="/xbox">Xbox</a>'), "Xbox", ); assert.equal(stripTags("<a title='Platforms > Xbox' href='/xbox'>A > B</a>"), "A > B");
  assert.equal(stripTags(`<a title = "don't > do" href = '/xbox'>Xbox</a>`), "Xbox"); assert.equal(stripTags(`<a\ttitle\n=\f"Platforms > Xbox" href='/xbox'>Xbox</a>`), "Xbox");
});
test("stripTags does not pair quotes inside unquoted attribute values", () => {
  assert.equal(stripTags("<a title=don't>Xbox</a><p>next paragraph</p>"), "Xbox next paragraph"); assert.equal(stripTags("<a title=don't>Xbox</a><p title=it's>next paragraph</p>"), "Xbox next paragraph");
  assert.equal(stripTags(`<a data-note=a='b title="Platforms > Xbox">Xbox</a>`), "Xbox");
});
test("stripTags keeps existing comment handling without swallowing following text", () => {
  for (const comment of ["<!-- note -->", "<!-->", "<!--->", "<!-- note --!>", "<!-- don't -->"]) {
    assert.equal(stripTags(`${comment}<p>visible article</p>`), "visible article");
  }
});
test("stripTags preserves existing spacing, entities, and hidden-content handling", () => {
  assert.equal(stripTags("<p>one</p><p>two</p>"), "one two"); assert.equal(stripTags("a<br>b"), "a b"); assert.equal(stripTags("<script>hidden</script><style>hidden</style><noscript>hidden</noscript>visible"), "visible");
  assert.equal(stripTags("&nbsp;&amp; &lt;code&gt; &quot;text&quot; &#39;one&apos;"), '& <code> "text" \'one\'');
});
test("stripTags keeps existing handling of incomplete tags and unclosed attribute quotes", () => {
  assert.equal(stripTags('text <a title="unfinished'), 'text <a title="unfinished'); assert.equal(stripTags('text <a title="unfinished>visible'), "text"); assert.equal(stripTags('<a ="unfinished>y">tail'), 'y">tail');
});
});
