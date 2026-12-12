// AI生成
// Original preview rendering and report leads.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { docNumberOf, excerptOf, headingsOf, mayQuote, originalPreview, EXCERPT_MAX_CHARS, EXCERPT_MAX_RATIO, EXCERPT_MIN_CHARS, HEADING_LIMIT } from "@aihot/backend/publication/detail";
import { type ReportCitation } from "@aihot/contracts/site";
import { leadItemOf } from "@aihot/backend/publication/reports";
// The quote shown where a page does not carry the original in full is the one place that copies the
// original, so its limits are fixed in publication/excerpt.ts and checked here: an opening run only,
describe("original-preview", async () => {
const long = "教育部关于加强新时代高校思想政治工作队伍建设的意见。各地区各高校要提高政治站位，把队伍建设摆在突出位置。"
  + "意见提出，要配齐配强专职辅导员队伍，落实专职辅导员配备比例要求，完善辅导员职务职级双线晋升通道。".repeat(40);
test("a quote is the opening run of the text, never past its caps", () => {
  const quote = excerptOf(long)!; assert.ok(quote.length <= EXCERPT_MAX_CHARS, `引用不超过 ${EXCERPT_MAX_CHARS} 字`); assert.ok(quote.length <= Math.floor([...long].length * EXCERPT_MAX_RATIO), "引用不超过原文的 15%");
  assert.ok(long.startsWith(quote.replace(/…$/, "")), "引用是原文开头的连续片段"); assert.ok(quote.endsWith("。") || quote.endsWith("…"), "引用落在句末或标明截断");
});
test("a short original gets no quote rather than a large share of itself", () => {
  assert.equal(excerptOf("关于做好2026年寒假工作的通知。请各学院按要求执行。"), null, "原文太短，占比过高"); const justShort = "一".repeat(Math.ceil(EXCERPT_MIN_CHARS / EXCERPT_MAX_RATIO) - 1); assert.equal(excerptOf(justShort), null);
  const longEnough = "甲".repeat(Math.ceil(EXCERPT_MIN_CHARS / EXCERPT_MAX_RATIO) + 10); assert.ok(excerptOf(longEnough));
});
test("a source that may not be quoted gets facts but no quote", () => {
  assert.equal(mayQuote("mp_account"), false); assert.equal(mayQuote("web_list"), true); assert.equal(excerptOf(long, false), null); const preview = originalPreview({ text: long, html: null, sourceKind: "mp_account" });
  assert.equal(preview!.excerpt, null); assert.ok(preview!.chars > 0);
});
test("headings are the original's own, deduplicated, capped and short", () => {
  const html = `<h2>一、总体要求</h2><p>正文</p><h3>（一）指导思想</h3><h2>一、总体要求</h2><h4>不计入</h4>`
    + Array.from({ length: 20 }, (_, i) => `<h2>第${i}章 ${"长".repeat(60)}</h2>`).join(""); const headings = headingsOf(html); assert.ok(headings.length <= HEADING_LIMIT); assert.equal(headings[0], "一、总体要求");
  assert.ok(!headings.includes("不计入"), "只列一级与二级标题"); assert.ok(headings.every((h) => [...h].length <= 31), "每条标题不超过 30 字（含省略号）");
});
test("headings carry no markup and no empty entries", () => { assert.deepEqual(headingsOf(`<h2><span class="x">附<span>则</span></span></h2><h3>  </h3>`), ["附则"]); assert.deepEqual(headingsOf(null), []); });
test("a document number is read from the opening of the text", () => {
  assert.equal(docNumberOf("教育部文件\n教思政〔2026〕3号\n现将有关事项通知如下"), "教思政〔2026〕3号"); assert.equal(docNumberOf("中华人民共和国教育部令 第 43 号"), null, "只认发文字号，不认令号"); assert.equal(docNumberOf("这是一篇新闻报道，没有文号。"), null);
});
test("a preview needs a body, and says how long the original is", () => {
  assert.equal(originalPreview({ text: "   ", html: null }), null); assert.equal(originalPreview({ text: null, html: null }), null); const preview = originalPreview({ text: long, html: "<h2>一、总体要求</h2>" })!;
  assert.equal(preview.chars, [...long].length); assert.deepEqual(preview.headings, ["一、总体要求"]); assert.ok(preview.excerpt);
});
});
// A daily's front-page picture comes from the item its lead is about: the editors' lead matched to an
// item by title, never simply the first highlight.
describe("report-lead", async () => {
const cite = (itemId: string, title: string, available = true) => ({ itemId, title, available }) as ReportCitation; const arena = cite("a", "Claude Opus 5.5 (High) 以 1509 分登顶 Arena Text Arena 榜首");
const openai = cite("b", "OpenAI 暂停最强模型的训练与工具使用，披露智能体利用 DNS 漏洞联网及泄露 GitHub token 等安全事件");
test("an editors' lead is matched to the item it is written about", () => { assert.equal(leadItemOf("OpenAI 暂停最强模型训练与工具使用，披露智能体安全事件", [arena, openai], [arena, openai])?.itemId, "b"); });
test("a lead that matches no item clearly has no item", () => { assert.equal(leadItemOf("多家公司发布新模型，行业竞争加剧", [arena], [arena, openai]), undefined); });
test("without an editors' lead the first highlight leads", () => { assert.equal(leadItemOf(undefined, [arena], [openai, arena])?.itemId, "a"); });
test("a withdrawn highlight never leads the front page", () => { const withdrawn = cite("w", "已下架", false); assert.equal(leadItemOf(undefined, [withdrawn, arena], [withdrawn, arena, openai])?.itemId, "a"); });
});
