// AI生成
// Listing fetch, source parsing and the parser audit.
import assert from "node:assert/strict";
import { syncBuiltinESMExports } from "node:module";
import { after, before, describe, mock, test } from "node:test";
import timersPromises from "node:timers/promises";
import { MockAgent, getGlobalDispatcher, setGlobalDispatcher } from "undici";
import { config } from "@aihot/backend/config";
import { fetchListing } from "@aihot/backend/sources/listing-fetch";
import { fetchRss } from "@aihot/backend/sources/rss";
import { fetchWebList, fetchDetail, fromHtml, fromMarkdown } from "@aihot/backend/sources/web-list";
import { fetchJsonList } from "@aihot/backend/sources/json-list";
import { type SourceRow } from "@aihot/backend/sources/types";
import http from "node:http";
import { sanitizeBody, trimTrailingChrome } from "@aihot/backend/content/sanitize";
import { noiseFiltered } from "@aihot/backend/sources/filters";
import { contentHash } from "@aihot/backend/content/materials";
import { unsupportedConfig } from "@aihot/backend/sources/config-keys";
import { parseLooseDate } from "@aihot/backend/sources/dates";
// Free listing reads: one retry after a dropped connection or an upstream 500, YouTube's intermittent
// missing feed included, and nothing else is read twice. Without live services or a database.
describe("listing-fetch", async () => {
  before(async () => {
  config.allowPrivateNetworkFetch = true; config.egressProxyUrl = null;
  });
const previousDispatcher = getGlobalDispatcher(); const previousPrivate = config.allowPrivateNetworkFetch; const previousProxy = config.egressProxyUrl; const mockAgent = new MockAgent(); mockAgent.disableNetConnect();
setGlobalDispatcher(mockAgent); config.allowPrivateNetworkFetch = true; config.egressProxyUrl = null; mock.method(timersPromises, "setTimeout", async () => undefined); syncBuiltinESMExports();
after(async () => {
  mock.restoreAll(); syncBuiltinESMExports(); config.allowPrivateNetworkFetch = previousPrivate; config.egressProxyUrl = previousProxy; setGlobalDispatcher(previousDispatcher); await mockAgent.close();
});
const origin = "https://publisher.invalid"; const channelPath = "/feeds/videos.xml?channel_id=UCV03SRZXJEz-hchIAogeJOg"; const youtube = "https://www.youtube.com";
const xml = '<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>A new video</title><link href="https://www.youtube.com/watch?v=video"/><published>2026-10-02T19:44:06Z</published></entry></feed>';
const source = (kind: string, config: Record<string, unknown>, cursor: SourceRow["cursor"] = null) => ({ id: "listing-retry", kind, config, cursor, participation_mode: "editorial" }) as SourceRow;
const dropped = (message = "Client network socket disconnected before secure TLS connection was established") => Object.assign(new Error(message), { code: "ECONNRESET" });
test("RSS, HTML and JSON listings recover from a dropped connection, a second drop fails", async () => {
  for (const [kind, path, body] of [ ["rss", "/rss.xml", xml], ["web_list", "/blog", '<a href="/blog/post"><h3>A new post</h3><p>October 02, 2026</p></a>'], ["json_list", "/items", JSON.stringify([{ title: "A new post", url: origin + "/post" }])], ] as const) {
    mockAgent.get(origin).intercept({ path }).replyWithError(dropped()); mockAgent.get(origin).intercept({ path }).reply(200, body); const items = kind === "rss" ? (await fetchRss(source(kind, { feedUrl: origin + path }))).candidates
      : kind === "web_list" ? await fetchWebList(source(kind, { url: origin + path, parseMode: "html", itemSelector: "a:has(h3)", titleSelector: "h3", publishedAtSelector: "p", publishedAtUtcOffset: "+00:00" }))
      : await fetchJsonList(source(kind, { url: origin + path, titlePaths: ["title"], urlTemplate: "{raw:url}" })); assert.equal(items.length, 1, kind); assert.match(items[0]!.title, /^A new /);
  }
  const failure = dropped("Socket closed"); mockAgent.get(origin).intercept({ path: "/twice" }).replyWithError(failure).times(2); mockAgent.get(origin).intercept({ path: "/twice" }).reply(200, "Must not be read");
  await assert.rejects(fetchListing(origin + "/twice"), (error: Error) => (error.cause as NodeJS.ErrnoException)?.code === failure.code); assert.equal(mockAgent.pendingInterceptors().filter(i => i.path === "/twice").length, 1);
});
test("YouTube's intermittent 404 is retried with the same validators and accepts a valid 304", async () => {
  const s = source("rss", { feedUrl: youtube + channelPath }); mockAgent.get(youtube).intercept({ path: channelPath }).reply(200, xml, { headers: { etag: '"saved"' } }); const first = await fetchRss(s);
  assert.equal(first.candidates.length, 1); s.cursor = { rss: first.validator };
  for (const status of [404, 304]) {
    mockAgent.get(youtube).intercept({ path: channelPath, headers: { "if-none-match": '"saved"' } }).reply(status, "");
  }
  const second = await fetchRss(s); assert.equal(second.notModified, true); assert.deepEqual(second.candidates, []); assert.equal(second.validator.etag, '"saved"');
});
test("upstream 500 is retried once, but ordinary missing URLs and access/rate refusals are read once", async () => {
  mockAgent.get(origin).intercept({ path: "/temporary" }).reply(500, "Temporary error"); mockAgent.get(origin).intercept({ path: "/temporary" }).reply(200, "Recovered");
  assert.equal((await fetchListing(origin + "/temporary")).text(), "Recovered");
  for (const [host, path, status] of [ [origin, "/missing", 404], [origin, "/auth", 401], [origin, "/verify", 403], [origin, "/rate", 429], ["https://www.youtube.com.evil.invalid", channelPath, 404], [youtube, "/watch?v=missing", 404], ] as const) {
    let hits = 0; mockAgent.get(host).intercept({ path }).reply(status, () => { hits++; return "Refused"; }).persist(); assert.equal((await fetchListing(host + path)).status, status); assert.equal(hits, 1, host + path);
  }
});
});
// Listing parsers on the page shapes Jina returns for real sites: card links that wrap an image, a title
// attribute, http links under https prefixes, and navigation that is no post. Also what made articles
describe("sources", async () => {
  before(async () => {
  config.allowPrivateNetworkFetch = true;
  });
const source = (config: Record<string, unknown>) => ({ id: "test-list", config }) as never;
const pages: Record<string, () => string> = {
  "/verge.xml": () => `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom">` + `<entry><title>AMD is acquiring World Labs</title><link rel="alternate" href="https://example.org/amd-world-labs"/><published>2026-09-28T17:31:35-04:00</published>` + `<summary type="html">AMD announced today that it's acquiring World Labs.</summary>` + `<content type="html"><![CDATA[<p>${"AMD announced today that it is acquiring World Labs in an all-stock deal. ".repeat(8)}</p><p>Read the full story at The Verge.</p>]]></content></entry>` + `<entry><title>A whole post</title><link rel="alternate" href="https://example.org/whole"/><published>2026-09-28T10:00:00Z</published>` + `<content type="html"><![CDATA[<p>${"The feed carries this post whole, paragraph after paragraph. ".repeat(30)}</p>]]></content></entry></feed>`, "/notes.xml": () => `<?xml version="1.0"?><rss version="2.0"><channel><title>Show</title><item><title>Episode 42</title><link>https://example.org/episodes/42</link>` + `<pubDate>Wed, 30 Sep 2026 00:00:00 GMT</pubDate><description>How leaders build confidence with their team.</description></item></channel></rss>`, "/notes.atom": () => `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><entry><title>Episode 42</title><link rel="alternate" href="https://example.org/episodes/42"/>` + `<published>2026-09-30T00:00:00Z</published><summary type="html">How leaders build confidence with their team.</summary></entry></feed>`, "/zoneless.json": () => JSON.stringify({ result: [{ id: "a", title: "采购公告", publishDate: "2026-09-30 17:43:58" }, { id: "b", title: "Zoned", publishDate: "2026-09-30T17:43:58Z" }, { id: "c", title: "Abbreviated zone", publishDate: "Wed, 30 Sep 2026 17:43:58 EST" }] }), "/zoneless-post": () => `<html><head><meta property="article:published_time" content="2026-09-30 17:43:58"></head><body><p>Post</p></body></html>`, "/days.json": () => JSON.stringify({ data: { list: [{ seq: 695, ttl: "MCFlow", day: "20260922" }, { seq: 1, ttl: "Bad day", day: "20260230" }] } }), "/zoneless-feed.xml": () => `<?xml version="1.0"?><rss version="2.0"><channel><title>时政</title><item><title>晚间新闻</title><link>https://example.org/night</link>` + `<pubDate>Wed, 30 Sep 2026 21:30:00</pubDate><description>正文</description></item></channel></rss>`, "/ld-post": () => `<html><head><script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"WebSite","name":"Blog"},` + `{"@type":"BlogPosting","headline":"Turn REST APIs into MCP tools","datePublished":"2026-09-24"}]}</script></head><body><p>Post</p></body></html>`, };
const server = http.createServer((req, res) => {
  const path = req.url ?? ""; const found = Object.hasOwn(pages, path); res.writeHead(found ? 200 : 404, { "content-type": "text/html; charset=utf-8" }); res.end(found ? pages[path]!() : "");
});
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve())); const site = `http://127.0.0.1:${(server.address() as { port: number }).port}`; config.allowPrivateNetworkFetch = true;
after(() => new Promise<void>((resolve) => server.close(() => resolve())));
test("Jina card links become posts with their own titles", () => {
  const md = [ "[Skip to main content](http://example.org/blog/#main)", "[![Image 1: hero](https://cdn.example.org/a.jpg) ##### 智元发布GE-Act 2.0 新闻资讯 | 2026-09-20](https://example.org/blog/220.html \"智元发布GE-Act 2.0\")", "[![Image 2](https://cdn.example.org/b.png) ##### 小米18 Pro Max 测评 尾巴视频](http://example.org/blog/784.html)", "[![Image 3](https://cdn.example.org/c.png)](https://example.org/blog/carousel.html)", "# [Introducing v6](http://example.org/blog/introducing-v6)", "[2026](http://example.org/blog/2026) [Algorithms & Theory](http://example.org/blog/label/algorithms) [Next page](http://example.org/blog/page/2)", ].join("\n\n");
  const out = fromMarkdown(md, "https://example.org", source({ url: "https://r.jina.ai/http://example.org/blog/", allowUrlPrefixes: ["https://example.org/blog/"] }));
  assert.deepEqual(out, [ { url: "https://example.org/blog/220.html", title: "智元发布GE-Act 2.0" }, { url: "https://example.org/blog/784.html", title: "小米18 Pro Max 测评 尾巴视频" }, { url: "https://example.org/blog/introducing-v6", title: "Introducing v6" }, ]);
});
test("anchors into the listing page itself are navigation, not posts", () => {
  const html = [ '<a href="/#paper">Paper</a>', '<a href="/#blog">Blog</a>', '<a href="https://example.org/#join">Join Us</a>', '<a href="/">Home</a>', '<a href="/blog/mimo-v2-6-tool-call">Diagnosing Tool-Call Repetition</a>', ].join("");
  const out = fromHtml(html, "https://example.org/", source({ url: "https://example.org/" })); assert.deepEqual(out.map((c) => c.url), ["https://example.org/blog/mimo-v2-6-tool-call"]);
});
test("posts addressed by a query on the listing's path are posts, its pages and filters are not", () => {
  const links: [string, string][] = [ ["/?p=123", "First research announcement"], ["/?p=456&lang=en", "Second research announcement"], ["/?utm_source=nav", "Home with tracking"], ["/?paged=2", "Older posts page"], ["/?cat=3", "Research category"], ["/#about", "About this site"], ];
  const html = links.map(([href, text]) => `<a href="${href}">${text}</a>`).join(""); const md = links.map(([href, text]) => `[${text}](https://example.org${href})`).join("\n\n");
  const posts = ["https://example.org/?p=123", "https://example.org/?p=456&lang=en"]; assert.deepEqual(fromHtml(html, "https://example.org/", source({ url: "https://example.org/" })).map((c) => c.url), posts);
  assert.deepEqual(fromMarkdown(md, "https://example.org/", source({ url: "https://r.jina.ai/https://example.org/" })).map((c) => c.url), posts); const filtered = source({ url: "https://example.org/news?lang=en&kind=ai" });
  const out = fromHtml('<a href="/news?kind=ai&lang=en&utm_medium=x&page=2">Next page of news</a><a href="/news?kind=ai&lang=en&id=7">A news post</a>', "https://example.org/", filtered);
  assert.deepEqual(out.map((c) => c.url), ["https://example.org/news?kind=ai&lang=en&id=7"]);
  assert.equal(fromHtml('<a href="https://www.example.org/">Home on www</a>', "https://example.org/", source({ url: "https://example.org/" })).length, 1);
});
test("promotions a feed rotates inside its posts are left out of the body", () => {
  const promo = (label: string, name: string) => `<div class="border-bottom border-top mt-5 mb-5 msr-promo text-center alignwide" data-bi-aN="promo">` + `<p class="msr-promo__label text-uppercase"><span>${label}</span></p><div class="row"><div class="msr-promo__content">` + `<h2 class="h4">${name}</h2><p>Join Microsoft researchers.</p><a href="https://example.org/podcast">Listen now</a></div></div></div>`;
  const post = (p: string) => `<p>Skala is now available in the tools scientists use.</p>${p}<p>From community release to native integration.</p>`; const a = sanitizeBody(post(promo("PODCAST SERIES", "Ideas")), "https://example.org/post");
  const b = sanitizeBody(post(promo("", "Foundry Labs")), "https://example.org/post"); assert.equal(a, b, "the same post whichever promotion it carried"); assert.ok(!/PODCAST SERIES|Ideas|Foundry Labs|Listen now/.test(a));
  assert.ok(a.includes("native integration"), "the post's own text stays");
});
test("a listing that links other articles in its teasers takes only the links that begin a line", () => {
  const md = [ "### [Amodei critics target Trump with hit piece before White House dinner](https://example.org/2026/09/27/amodei)", "[![Image 3: Scoop](https://example.org/a.jpg)](https://example.org/2026/09/27/dinner)", "[Scoop: Anthropic's Dario Amodei to have White House dinner](https://example.org/2026/09/27/dinner)", "[How Ed Sheeran's U.S. tour went off the rails in 3 weeks](https://example.org/2026/09/25/sheeran)[![Image 12: Ed Sheeran](https://example.org/b.jpg)](https://example.org/2026/09/25/sheeran)", "Ed Sheeran's two Gillette Stadium shows were canceled Friday, capping a [chaotic three weeks](https://example.org/2026/09/15/sheeran-loop).", "**Why it matters:** AI is energy-hungry. [Political divides](https://example.org/2026/09/24/climate-politics) can slow progress.", "[Go deeper (3 min. read)](https://example.org/2026/09/25/sheeran)", ].join("\n\n");
  const config = { url: "https://r.jina.ai/https://example.org/technology", allowUrlPrefixes: ["https://example.org/2"], linksStartLine: true };
  assert.deepEqual(fromMarkdown(md, "https://example.org", source(config)).map((c) => c.title), [ "Amodei critics target Trump with hit piece before White House dinner", "Scoop: Anthropic's Dario Amodei to have White House dinner", "How Ed Sheeran's U.S. tour went off the rails in 3 weeks", ]);
  assert.equal(fromMarkdown(md, "https://example.org", source({ ...config, linksStartLine: undefined })).length, 5, "without the option prose links count");
});
test("feed text that only teases the article is a summary: the page is fetched before judging", async () => {
  const read = await fetchRss({ id: "test-feed", config: { feedUrl: `${site}/verge.xml` }, participation_mode: "editorial", cursor: null } as never, { force: true }); const [teaser, whole] = read.candidates;
  assert.equal(teaser!.bodyStatus, "pending"); assert.equal(teaser!.bodyText, null); assert.equal(teaser!.excerpt, "AMD announced today that it's acquiring World Labs."); assert.equal(whole!.bodyStatus, "ok");
  assert.ok(whole!.bodyText!.length > 1200); const signal = await fetchRss({ id: "test-feed", config: { feedUrl: `${site}/verge.xml` }, participation_mode: "hot_signal", cursor: null } as never, { force: true });
  assert.equal(signal.candidates[0]!.bodyStatus, "ok");
});
test("a source that declares its feed summary the body keeps a short one, in RSS and Atom; a teaser is still a summary", async () => {
  const note = "How leaders build confidence with their team.";
  const read = async (path: string, summaryIsBody?: boolean) => (await fetchRss({ id: "test-feed", config: { feedUrl: `${site}${path}`, ...(summaryIsBody ? { summaryIsBody } : {}) }, participation_mode: "editorial", cursor: null } as never, { force: true })).candidates;
  for (const path of ["/notes.xml", "/notes.atom"]) {
    const [plain] = await read(path); assert.deepEqual([plain!.bodyStatus, plain!.bodyText, plain!.excerpt], ["pending", null, note], `${path}: a short summary sends the item to its page`); const [declared] = await read(path, true);
    assert.deepEqual([declared!.bodyStatus, declared!.bodyText, declared!.excerpt], ["ok", note, note], `${path}: declared, it is the body`);
  }
  assert.equal((await read("/verge.xml", true))[0]!.bodyStatus, "pending", "a teaser still asks for the page");
});
test("hidden page parts are dropped whole, and a news page's closing blocks are trimmed", () => {
  const html = sanitizeBody( `<p>MAI-Transcribe-2 is our most capable transcription model.</p><template><div><p>${"QUFB".repeat(500)}</p></div></template>` + `<svg><text>chart label</text></svg><p>Energy <math><mi>E</mi><annotation encoding="application/x-tex">E=mc^2</annotation></math> matters.</p>`, "https://example.org/post", );
  assert.ok(!/QUFB|chart label|mc\^2/.test(html), html); assert.ok(html.includes("most capable transcription model") && html.includes("Energy E matters"));
  const chart = '<p><a href="https://example.org/chart.png"><img src="https://example.org/chart.png" alt="B200 prices"></a></p>'; assert.ok(sanitizeBody(sanitizeBody(`<p>Prices doubled.</p>${chart}<p> </p>`)).includes('alt="B200 prices"'));
  assert.equal(sanitizeBody("<p>Text.</p><p> <br></p><p><a href=\"https://example.org/\"></a></p>"), "<p>Text.</p>");
  const article = "<p>MongoDB’s shares dropped by more than 17%.</p><h2>Topics</h2><p>More on the deal.</p><p>Subscribe to our plan to get the API.</p>";
  assert.equal(trimTrailingChrome(`${article}<p>Topics</p><p>Subscribe for the industry’s biggest tech news</p><h2>Latest in AI</h2>`), article); assert.equal(trimTrailingChrome(article), article);
});
test("noise words match whatever their case", () => {
  const source = { config: { ingestNoiseFilter: { dropMarkers: ["笔记本", "iphone"], keepIfMatches: ["agent"] } } } as never; const c = (title: string, excerpt: string) => ({ url: "https://example.org/a", title, excerpt }) as never;
  assert.equal(noiseFiltered(c("Manus：正组建团队开发面向国内市场的产品", "与笔记本厂商合作的 Agent 产品"), source), false); assert.equal(noiseFiltered(c("新款笔记本开售", "首发价 4999 元"), source), true); assert.equal(noiseFiltered(c("iPhone 18 开售", ""), source), true);
});
test("a time without a zone is read in the source's offset, in JSON lists and in detail page metadata", async () => {
  const list = async (extra: Record<string, unknown> = {}) => (await fetchJsonList({ id: "test-json", config: { url: `${site}/zoneless.json`, itemsPath: "result", titlePaths: ["title"], urlTemplate: "https://example.org/p/{id}", publishedAtPath: "publishDate", ...extra } } as never))
    .map((c) => c.publishedAt?.toISOString()); assert.deepEqual(await list(), ["2026-09-30T09:43:58.000Z", "2026-09-30T17:43:58.000Z", "2026-09-30T22:43:58.000Z"], "+08:00 by default, as list pages; a time with its zone keeps it");
  assert.deepEqual(await list({ publishedAtUtcOffset: "+00:00" }), ["2026-09-30T17:43:58.000Z", "2026-09-30T17:43:58.000Z", "2026-09-30T22:43:58.000Z"]);
  const detail = async (offset?: string) => (await fetchDetail(`${site}/zoneless-post`, { id: "test-feed", config: { detail: { maxFetches: 20, publishedAtUtcOffset: offset } } } as never, { date: true, title: false, summary: false, body: false })).publishedAt?.toISOString();
  assert.deepEqual([await detail(), await detail("+00:00")], ["2026-09-30T09:43:58.000Z", "2026-09-30T17:43:58.000Z"]);
});
test("dates in yyyymmdd and in JSON-LD are read", async () => {
  const days = await fetchJsonList({ id: "test-json", config: { url: `${site}/days.json`, itemsPath: "data.list", titlePaths: ["ttl"], urlTemplate: "https://example.org/blog/view?seq={seq}", publishedAtPath: "day", publishedAtUnit: "yyyymmdd" } } as never);
  assert.deepEqual(days.map((c) => c.publishedAt?.toISOString() ?? null), ["2026-09-22T00:00:00.000Z", null], "February 30 is no date");
  const got = await fetchDetail(`${site}/ld-post`, { id: "test-feed", config: { detail: { maxFetches: 20 } } } as never, { date: true, title: false, summary: false, body: false });
  assert.equal(got.publishedAt?.toISOString(), "2026-09-23T16:00:00.000Z");
});
test("an RSS pubDate without a zone is the source's wall-clock time on every host", async () => {
  const zone = process.env.TZ;
  try {
    for (const tz of ["UTC", "Asia/Shanghai", "America/New_York"]) {
      process.env.TZ = tz; const { candidates } = await fetchRss({ id: "test-feed", config: { feedUrl: `${site}/zoneless-feed.xml` }, participation_mode: "editorial", cursor: null } as never, { force: true });
      assert.equal(candidates[0]!.publishedAt?.toISOString(), "2026-09-30T13:30:00.000Z", tz);
    }
  } finally { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone;
  }
});
});
// Failures found in source audits: product/version labels parsed as dates, rolled-over calendar
// dates, and dated help-center sections collected as a single article or without their full body.
describe("source-parser-audit", async () => {
  before(async () => {
  config.allowPrivateNetworkFetch = true;
  });
const section = (id: string, date: string, title: string, body: string) => `<div class="intercom-interblocks-subheading3"><h3 id="${id}">${date}</h3></div>` + `<div class="intercom-interblocks-paragraph"><p><b>${title}</b></p></div>` + `<div class="intercom-interblocks-paragraph"><p>${body}</p></div>`;
const older = section("h_older", "September 25, 2026", "Build plugins", "Create a plugin and track its review.");
const newest = section("h_newest", "September 28, 2026", "A model launch", 'A new model is available. <a href="/docs/new">Read about it</a>.'); let prepend = false;
const server = http.createServer((req, res) => {
  res.setHeader("content-type", "text/html");
  if (req.url === "/redirect") {
    res.writeHead(302, { location: "/help/notes" }); res.end(); return;
  }
  res.end(`<html><body><h1>Release notes</h1><article>` + `<div class="intercom-interblocks-subheading"><h2 id="h_month">September 2026</h2></div>` + (prepend ? section("h_future", "October 1, 2026", "Another release", "A separate update.") : "") + newest + older + `<div class="intercom-interblocks-subheading3"><h3 id="h_empty">September 20, 2026</h3></div>` + `<div><p> </p></div><div class="intercom-interblocks-subheading"><h2 id="h_old_month">August 2026</h2></div>` + `</article><footer>Help center footer</footer></body></html>`);
});
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve)); const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`; const previousPrivateFetch = config.allowPrivateNetworkFetch;
config.allowPrivateNetworkFetch = true;
after(async () => {
  config.allowPrivateNetworkFetch = previousPrivateFetch; await new Promise<void>((resolve) => server.close(() => resolve()));
});
const source = { config: { url: base + "/redirect", parseMode: "intercom_changelog", publishedAtUtcOffset: "+00:00" } } as never;
test("dates require a real complete calendar day, never a product version or an impossible day", () => {
  for (const value of ["Version 3", "Sonnet 5", "5", "September 2026", "2026-02-30", "2026/02/30 12:00", "2026年4月31日", "February 30, 2026"]) {
    assert.equal(parseLooseDate(value), null, value);
  }
  assert.equal(parseLooseDate("February 29, 2024", "+00:00")?.toISOString(), "2024-02-29T00:00:00.000Z");
});
test("Intercom daily sections have independent URLs, dates and complete bodies without month headings or empty days", async () => {
  assert.deepEqual(unsupportedConfig("web_list", (source as { config: Record<string, unknown> }).config), []); const items = await fetchWebList(source);
  assert.deepEqual(items.map((item) => [item.url, item.title, item.publishedAt?.toISOString(), item.bodyStatus]), [ [base + "/help/notes#h_newest", "A model launch", "2026-09-28T00:00:00.000Z", "ok"], [base + "/help/notes#h_older", "Build plugins", "2026-09-25T00:00:00.000Z", "ok"], ]);
  assert.notEqual(items[0]!.identityKey, items[1]!.identityKey); assert.match(items[0]!.bodyHtml!, new RegExp(`href="${base}/docs/new"`)); assert.doesNotMatch(items[0]!.bodyText!, /Build plugins|Help center footer/);
});
test("inserting a new help-center section does not change older identities or material hashes", async () => {
  const before = await fetchWebList(source); prepend = true; const after = await fetchWebList(source);
  for (const item of before) {
    const same = after.find((candidate) => candidate.identityKey === item.identityKey); assert.ok(same); assert.equal(contentHash(same), contentHash(item));
  }
});
});
