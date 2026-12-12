// AI生成
// Run after `npm run build -w @aihot/web`. Real production server/router, synthetic HTTP API only.
// 五段版面：报头、导语带、头条、议题块、页脚；议题取自每条的 topic。
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { after, before, test } from "node:test";
import { startWebServer, type WebServer } from "./web-server.ts";

const PARTY = { slug: "party-building", name: "党建与从严治党" };
const CAREER = { slug: "career-employment", name: "就业与生涯" };
const DIGITAL = { slug: "ai-education", name: "AI与教育数字化" };
const GROWTH = { slug: "support-education", name: "帮扶育人" };
const entry = (rank: number, topic: object | null, title: string) => ({
  rank, story: { publicId: "p" + rank, title }, heat: 100 - rank, trend: "unknown", trendPct: null,
  badges: [], participantCount: 0, sourceCount: 1, sourceNames: ["教育部·工作动态"], participants: [],
  spark: [], summary: null, latest: null, cover: null, reportCount: 2, itemId: "i" + rank, topic,
});
let entries: object[] = [];
const api = createServer((req, res) => {
  const path = new URL(req.url!, "http://api.local").pathname;
  res.setHeader("Content-Type", "application/json");
  if (path === "/api/site/meta") return res.end(JSON.stringify({ changelogVersion: "2026-12-12T12:00" }));
  if (path === "/api/site/topics") return res.end(JSON.stringify({
    groups: [],
    topics: [PARTY, CAREER, DIGITAL, GROWTH].map((t) => ({ ...t, group: "hotspot", definition: t.name + "的定义", brand: null, total: 0, recent: 0, indexable: false, latest: null })),
  }));
  if (path === "/api/site/hot") return res.end(JSON.stringify({ computedAt: "2026-12-12T13:24:00.000Z", windowHours: 336, entries }));
  res.statusCode = 404;
  res.end(JSON.stringify({ code: "not_found" }));
});
let web: WebServer;
before(async () => { web = await startWebServer(api); });
after(() => web.stop());
const page = async () => {
  const response = await fetch(web.origin + "/hot");
  assert.equal(response.status, 200, web.logs());
  return await response.text();
};
/** 议题块的标题（h2 带 id="topic-"），按页面顺序返回。 */
const heads = (html: string) => html.split('id="topic-').slice(1)
  .map((part) => part.slice(part.indexOf(">") + 1, part.indexOf("</h2>")));

test("头条独占一版，其余按议题分块，导语数出议题数", async () => {
  entries = [entry(1, PARTY, "头条标题"), entry(2, PARTY, "块内标题"), entry(3, CAREER, "就业标题"), entry(4, DIGITAL, "数字标题")];
  const html = await page();
  assert.ok(html.includes("思政圈在聊"), "导语在");
  assert.ok(html.includes("三件事"), "头条议题算一件，共三件");
  assert.deepEqual(heads(html), ["党建与从严治党", "就业与生涯", "AI与教育数字化"], "块按块内最高 rank 排");
  assert.ok(html.includes("块内标题") && html.includes("头条标题"));
  assert.ok(html.includes('href="/topics/career-employment"'), "进入主题链到主题页");
  assert.ok(html.includes('href="/items/i1"'), "标题链到条目页");
  assert.ok(html.includes("议题取自站内主题"), "页脚口径");
  assert.ok(!html.includes("NO.0") && !html.includes("24 小时热度"), "旧榜单标记已消失");
});

test("头条独有的议题只占索引一行，不生成块", async () => {
  entries = [entry(1, DIGITAL, "数字头条"), entry(2, PARTY, "党建一"), entry(3, PARTY, "党建二"), entry(4, CAREER, "就业标题"), entry(5, GROWTH, "帮扶标题")];
  const html = await page();
  assert.ok(html.includes("四件事"));
  assert.deepEqual(heads(html), ["党建与从严治党", "就业与生涯", "帮扶育人"], "AI与教育数字化 只有索引行");
  assert.ok(html.includes("数字头条"), "头条本身在");
});

test("没有主题的条目进「其他要闻」并排在最后", async () => {
  entries = [entry(1, PARTY, "党建头条"), entry(2, null, "无主题一"), entry(3, null, "无主题二")];
  const html = await page();
  assert.deepEqual(heads(html), ["其他要闻"]);
  assert.ok(html.includes("暂未归入站内主题"));
});

test("只有一条时只说这一条，不生成议题块", async () => {
  entries = [entry(1, PARTY, "唯一标题")];
  const html = await page();
  assert.ok(html.includes("只有 1 条值得看"));
  assert.deepEqual(heads(html), []);
});

test("没有精选时只留空态", async () => {
  entries = [];
  const html = await page();
  assert.ok(html.includes("暂时没有精选内容"));
  assert.deepEqual(heads(html), []);
});
