// AI生成
// Reading layout: item reading, reading mode, topic SEO, category groups and hidden inline styles.
/// <reference lib="dom" />
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { readingMinutesOf, readingModeOf } from "@aihot/backend/publication/detail";
import { siteUrl, topicLd } from "../apps/web/app/lib/seo.ts";
import { CATEGORY_GROUPS, CATEGORY_KEYS, CATEGORY_LABELS, groupKeyOf, type CategoryKey } from "../packages/contracts/src/taxonomy.ts";
import { readable } from "@aihot/backend/content/extract";
// The two locks of the reading page:
// - the page has one way out (打开原文 appears once), so a reader is never asked to choose
describe("item-reading", async () => {
const ROOT = path.resolve(import.meta.dirname, "..");
function read(relative: string): string {
  return readFileSync(path.join(ROOT, relative), "utf8");
}
/** Every file under a folder, as paths from the repository root with "/" between the parts. */ function files(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(path.join(ROOT, dir), { withFileTypes: true, recursive: true })) {
    if (!entry.isFile() || !/\.tsx?$/.test(entry.name)) continue; out.push(path.relative(ROOT, path.join(entry.parentPath, entry.name)).split(path.sep).join("/"));
  }
  return out;
}
const ITEM_PAGE = ["apps/web/app/routes/item.tsx", "apps/web/app/routes/item-original.tsx", ...files("apps/web/app/features/item").filter((f) => !f.endsWith("PosterSheet.tsx"))];
test("the reading page has one way out, and the two ways that exist never show together", () => {
  const links = ITEM_PAGE.flatMap((file) => {
    const text = read(file); return [...text.matchAll(/href=\{(?:item\.links\.original|url)\}/g)].map((m) => ({ file, href: m[0] }));
  });
  const where = links.map((l) => l.file).sort(); assert.deepEqual(where, [ "apps/web/app/features/item/reading/ContinueCard.tsx", "apps/web/app/features/item/reading/ReadingHead.tsx", ], "打开原文的链接只在文末的卡与标题下的轻量外链两处");
  const route = read("apps/web/app/routes/item.tsx"); assert.match(route, /!fullText && \(\s*<ContinueCard/, "文末的卡只在没有全文时出现"); const head = read("apps/web/app/features/item/reading/ReadingHead.tsx");
  assert.match(head, /fullText && \(\s*<a href=\{item\.links\.original\}/, "标题下的外链只在有全文时出现");
});
test("the phone toolbar no longer offers 原文, and the page's foot no longer links the source", () => {
  const tools = read("apps/web/app/features/item/ReaderTools.tsx"); assert.ok(!tools.includes('label="原文"'), "底栏不再有原文项"); assert.ok(!tools.includes("IconExternal"), "底栏不再有外链图标"); const route = read("apps/web/app/routes/item.tsx");
  assert.ok(!route.includes("来源："), "正文末尾的来源行没有了（来源与作者在 LegalNote 里）");
});
test("the quote of an original stays out of every machine exit", () => {
  const exits = [ "packages/backend/src/publication/v1.ts", "packages/backend/src/publication/feeds.ts", "packages/backend/src/publication/agent.ts", "packages/backend/src/publication/timeline.ts", "packages/backend/src/publication/pool.ts", "apps/api/src/routes/v1.ts", "apps/api/src/routes/static.ts", "apps/api/src/routes/mcp.ts", "apps/api/src/routes/agent.ts", ];
  for (const file of exits) {
    const text = read(file); assert.ok(!/excerpt|originalPreview|headingsOf|docNumberOf/.test(text), `${file} 不带原文节选`);
  }
  const detail = read("packages/backend/src/publication/detail.ts"); const exported = detail.slice(detail.indexOf("export async function exportMarkdown"));
  assert.ok(!/excerpt|originalPreview|headingsOf|docNumberOf/.test(exported), "Markdown 导出不带原文节选");
});
});
// What a page may show of one article, and how long it takes to read. The three modes are the
// page's own states, and every detail page says which one it is in.
describe("reading-mode", async () => {
test("a page that shows the whole original says so", () => { assert.equal(readingModeOf({ hasBody: true, hasExcerpt: true }), "full-text"); assert.equal(readingModeOf({ hasBody: true, hasExcerpt: false }), "full-text"); });
test("a page that may quote the opening says so; one that may not says so too", () => {
  assert.equal(readingModeOf({ hasBody: false, hasExcerpt: true }), "excerpt"); assert.equal(readingModeOf({ hasBody: false, hasExcerpt: false }), "summary");
});
test("reading time counts Chinese characters, and nothing reads as zero minutes", () => {
  assert.equal(readingMinutesOf(0), 0); assert.equal(readingMinutesOf(1), 1); assert.equal(readingMinutesOf(400), 1); assert.equal(readingMinutesOf(1000), 3); assert.equal(readingMinutesOf(12000), 30);
});
});
// A topic page tells search engines it is a collection at its own address. It must not claim a list
// the page does not show, and a list it shows keeps its order and links to event pages only.
describe("topic-seo", async () => {
const topic = {
  path: "/topics/tutorials", name: "教程实践 最新动态", description: "值得阅读的教程与实践。", dateModified: "2026-10-02T08:00:00.000Z", lists: [] as Array<{ name: string; entries: Array<{ title: string; href: string | null }> }>, };
test("a topic page is a collection at its own address", () => {
  const json = topicLd(topic); assert.equal(json["@type"], "CollectionPage"); assert.equal(json.url, `${siteUrl()}/topics/tutorials`); assert.equal(json.dateModified, topic.dateModified); assert.equal("mainEntity" in json, false);
  assert.equal("mainEntity" in topicLd({ ...topic, lists: [{ name: "大事记", entries: [] }] }), false);
});
test("a list the page shows keeps its ordered entry names and public story links", () => {
  const json = topicLd({ ...topic, lists: [{ name: "大事记", entries: [ { title: "正式发布", href: "/story/model-release" }, { title: "历史节点", href: null }, ] }] });
  const list = json.mainEntity as { numberOfItems: number; itemListElement: unknown[] }; assert.equal(list.numberOfItems, 2);
  assert.deepEqual(list.itemListElement, [ { "@type": "ListItem", position: 1, name: "正式发布", url: `${siteUrl()}/story/model-release` }, { "@type": "ListItem", position: 2, name: "历史节点" }, ]);
});
});
// 信息流「岗位频道」分组与筛选参数的独立测试（无数据库）。
describe("category-groups", async () => {
test("四个岗位频道恰好覆盖全部类目，互不重叠", () => {
  const seen = new Set<string>();
  for (const g of CATEGORY_GROUPS) {
    for (const c of g.categories) {
      assert.ok(!seen.has(c), `类目 ${c} 出现在多个频道`); seen.add(c);
    }
  }
  assert.deepEqual([...seen].sort(), [...CATEGORY_KEYS].sort());
});
test("每个频道有标签和说明，标签唯一", () => {
  const labels = CATEGORY_GROUPS.map((g) => g.label); assert.equal(new Set(labels).size, labels.length);
  for (const g of CATEGORY_GROUPS) {
    assert.ok(g.label.length > 0 && g.hint.length > 0); for (const c of g.categories) assert.ok(CATEGORY_LABELS[c as CategoryKey], `未知类目 ${c}`);
  }
});
test("groupKeyOf 顺序无关；不完整的组返回 null", () => {
  assert.equal(groupKeyOf(["speech", "policy", "leadership"]), "briefing"); assert.equal(groupKeyOf(["leadership", "speech", "policy"]), "briefing"); assert.equal(groupKeyOf(["theory"]), "theory");
  assert.equal(groupKeyOf(["speech", "policy"]), null); assert.equal(groupKeyOf([]), null); assert.equal(groupKeyOf(["speech", "policy", "leadership", "theory"]), null);
});
test("网址类目参数（逗号列表）的解析与还原与契约助手一致", () => {
  const parse = (raw: string | null): CategoryKey | CategoryKey[] | null => {
    const parts = [...new Set((raw ?? "").split(",").map((s) => s.trim()).filter((p): p is CategoryKey => (CATEGORY_KEYS as readonly string[]).includes(p)))]; return parts.length === 0 ? null : parts.length === 1 ? parts[0] : parts;
  };
  const encode = (c: CategoryKey | readonly CategoryKey[] | null): string | null => {
    if (c == null) return null; return typeof c === "string" ? c : c.join(",");
  };
  for (const g of CATEGORY_GROUPS) {
    const encoded = g.categories.join(","); const parsed = parse(encoded); assert.equal(groupKeyOf(typeof parsed === "string" ? [parsed] : parsed!), g.key); assert.equal(encode(parsed), encoded);
  }
  assert.equal(parse("speech"), "speech"); assert.equal(parse("speech, speech"), "speech"); assert.equal(parse("nonsense, speech"), "speech"); assert.equal(parse(null), null);
});
});
// Failure cases: an inline style hides a block in a way Readability's literal check misses (property or
// keyword in another case, "!important", an important declaration followed by a plain one), so text a
describe("hidden-inline-style", async () => {
const prose = "The article explains the research methods, results and limitations, with original evidence for its conclusions. ".repeat(6); const marker = "SECONDARY_MARKER: this block sits inside the article. ".repeat(6);
const page = (block: string) => `<html><head><title>Research article</title></head><body><article><h1>Research article</h1><p>${prose}</p>${block}<p>${prose}</p></article></body></html>`;
const bodyWith = (style: string) => {
  const body = readable(page(`<div style="${style}"><p>${marker}</p></div>`), "https://example.com/article"); assert.ok(body?.text.includes("research methods"), style); return body!.text.includes("SECONDARY_MARKER");
};
test("whatever a browser hides by inline style stays out of the body", () => {
  for (const style of [ "display:none", "DISPLAY:NONE", "Display: None", "display:none !important", "display:none!important", "display: none ! IMPORTANT", "visibility:hidden", "VISIBILITY:HIDDEN", "visibility:hidden !important", "DISPLAY:none !important; display:block", "color:red; display:block; Display:none", "background:url(a;b.png); display:none", ]) assert.equal(bodyWith(style), false, style);
});
test("whatever a browser shows stays in the body", () => {
  for (const style of [ "", "color:red", "display:block", "display:none; display:block", "display:none; DISPLAY:block", "visibility:hidden; visibility:visible", "display:none; display:block !important", "background:url(a;b.png)", ]) assert.equal(bodyWith(style), true, style);
});
test("a hidden placeholder still lets its noscript image through", () => {
  const body = readable(page(`<figure><img hidden src="/blank.gif"><noscript><img src="/real.jpg"></noscript><figcaption>Evidence chart</figcaption></figure>`), "https://example.com/article");
  assert.deepEqual(body?.images.map((image) => image.url), ["https://example.com/real.jpg"]);
});
});
