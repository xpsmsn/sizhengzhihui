// AI生成
// Web rendering recovery, web error logging and video source bodies.
/// <reference lib="dom" />
import assert from "node:assert/strict";
import { after, afterEach, before, describe, mock, test } from "node:test";
import { createRenderErrorHandler } from "../apps/web/app/lib/render-recovery.ts";
import { data } from "react-router";
import { handleError } from "../apps/web/app/lib/errors.server.ts";
import { apiGet, loadOr404 } from "../apps/web/app/lib/api.server.ts";
import { createRequire } from "node:module";
import { config } from "@aihot/backend/config";
import { extractFromUrl, pageFetchable, readable } from "@aihot/backend/content/extract";
import { fetchRss } from "@aihot/backend/sources/rss";
// A render failure in an old tab may recover once after a release, without hiding current failures.
describe("web-render-recovery", async () => {
const KEY = "aihot-render-recovery-release"; const ORIGIN = "https://news.example.com"; const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
afterEach(() => {
  mock.restoreAll(); if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow); else Reflect.deleteProperty(globalThis, "window");
});
function browser(path = "/topics/openai?page=2#latest", stored = new Map<string, string>()) {
  const location = { href: `${ORIGIN}${path}`, reload: mock.fn() };
  const sessionStorage = {
    getItem: mock.fn((key: string) => stored.get(key) ?? null), setItem: mock.fn((key: string, value: string) => { stored.set(key, value); }), };
  Object.defineProperty(globalThis, "window", { configurable: true, value: { location, sessionStorage } }); const fetch = mock.method(globalThis, "fetch", async () => Response.json({ ok: true, release: "release-B" }));
  const log = mock.method(console, "error", () => {}); return { location, sessionStorage, stored, fetch, log };
}
function errorInfo() {
  return { componentStack: "at TopicRoute" };
}
test("an old document render failure checks fresh health and reloads its exact URL once", async () => {
  const b = browser(); const error = new TypeError("Cannot read properties of undefined (reading 'length')"); const info = errorInfo(); const onError = createRenderErrorHandler("release-A"); await onError(error, info);
  assert.equal(b.fetch.mock.calls.length, 1); assert.equal(b.location.reload.mock.calls.length, 1); assert.equal(b.location.href, `${ORIGIN}/topics/openai?page=2#latest`); assert.equal(b.stored.get(KEY), "release-A");
  assert.equal(b.log.mock.calls[0]!.arguments[0], error, "the original failure remains in the console"); await onError(error, info);
  await createRenderErrorHandler("release-A")(error, info); // A cache can return the same old HTML after reload.
  assert.equal(b.location.reload.mock.calls.length, 1);
});
test("current releases and unsuccessful health checks keep the error page", async () => {
  const replies = [ () => Response.json({ ok: true, release: "release-A" }), () => Response.json({ ok: false, release: "release-B" }), () => Response.json({ ok: true }), () => Response.json({ ok: true, release: "" }), () => Response.json({ ok: true, release: "dev" }), () => Response.json({ ok: true, release: 123 }), () => Response.json({ ok: true, release: "release-B" }, { status: 503 }), () => new Response("<html>challenge</html>"), () => { throw new TypeError("Failed to fetch"); }, ];
  for (const reply of replies) {
    const b = browser(); b.fetch.mock.mockImplementation(async () => reply()); await createRenderErrorHandler("release-A")(new TypeError("render failed"), errorInfo()); assert.equal(b.location.reload.mock.calls.length, 0);
    assert.equal(b.stored.size, 0); mock.restoreAll();
  }
});
test("route responses, admin and unversioned documents never probe health", async () => {
  const b = browser(); const onError = createRenderErrorHandler("release-A");
  for (const status of [404, 503]) {
    await onError({ status, statusText: "Error", internal: false, data: {} }, errorInfo());
  }
  for (const path of ["/admin", "/admin/content/1"]) {
    b.location.href = `${ORIGIN}${path}`; await onError(new Error("admin render failed"), errorInfo());
  }
  b.location.href = `${ORIGIN}/topics/openai?page=2#latest`;
  for (const release of [null, "", "dev"]) {
    await createRenderErrorHandler(release)(new Error("render failed"), errorInfo());
  }
  assert.equal(b.fetch.mock.calls.length, 0); assert.equal(b.location.reload.mock.calls.length, 0);
});
test("blocked storage never risks an automatic reload loop", async () => {
  for (const method of ["getItem", "setItem"] as const) {
    const b = browser(); b.sessionStorage[method].mock.mockImplementation(() => { throw new Error("storage disabled"); }); await createRenderErrorHandler("release-A")(new Error("render failed"), errorInfo());
    assert.equal(b.location.reload.mock.calls.length, 0); mock.restoreAll();
  }
  const b = browser(); Object.defineProperty(window, "sessionStorage", { get() { throw new Error("storage disabled"); } }); await createRenderErrorHandler("release-A")(new Error("render failed"), errorInfo());
  assert.equal(b.location.reload.mock.calls.length, 0);
});
test("navigation while the version check is pending never reloads another page", async () => {
  const b = browser(); let finish!: (response: Response) => void; b.fetch.mock.mockImplementation(() => new Promise<Response>((resolve) => { finish = resolve; }));
  const pending = createRenderErrorHandler("release-A")(new TypeError("metadata changed"), errorInfo()); b.location.href = `${ORIGIN}/all`; finish(Response.json({ ok: true, release: "release-B" })); await pending;
  assert.equal(b.location.reload.mock.calls.length, 0); assert.equal(b.stored.size, 0);
});
});
// Failure cases: ordinary missing routes flood the journal; ignoring every route response hides 5xx;
// loader timeouts become anonymous 503s; logs leak query strings; real crashes lose their stacks;
describe("web-error-logging", async () => {
test("expected route refusals and cancelled requests stay quiet; real errors keep request and stack", (t) => {
  const lines: string[] = []; t.mock.method(console, "error", (line: string) => lines.push(line)); const request = new Request("https://example.test/missing?token=query-only-secret-9386&aihot_actor=query-only-secret-9386");
  handleError({ status: 404, statusText: "Not Found", internal: true, data: "missing", error: new Error("No route matches") }, { request });
  handleError({ status: 405, statusText: "Method Not Allowed", internal: true, data: "method" }, { request }); const controller = new AbortController(); controller.abort();
  handleError(new Error("cancelled"), { request: new Request(request, { signal: controller.signal }) }); assert.deepEqual(lines, []); const error = new TypeError("render exploded"); handleError(error, { request });
  const record = JSON.parse(lines[0]!); assert.equal(record.path, "/missing"); assert.equal(record.method, "GET"); assert.equal(record.err.stack, error.stack); assert.equal(record.err.name, "TypeError");
  assert.ok(!lines.join("\n").includes("query-only-secret-9386")); handleError({ status: 503, statusText: "Unavailable", internal: true, data: "failed", error }, { request }); assert.equal(lines.length, 2);
  assert.equal(JSON.parse(lines[1]!).err.stack, error.stack);
});
test("SSR fetch timeouts keep the upstream path and stack before the existing 503 mapping", async (t) => {
  const lines: string[] = []; t.mock.method(console, "error", (line: string) => lines.push(line)); const error = new DOMException("The operation was aborted due to timeout", "TimeoutError");
  t.mock.method(globalThis, "fetch", async () => { throw error; });
  await assert.rejects(loadOr404("/api/site/timeline?q=query-only-secret-9386&aihot_actor=query-only-secret-9386"), (thrown) => {
    assert.deepEqual(thrown, data({ message: "unavailable" }, { status: 503 })); return true;
  });
  assert.equal(lines.length, 1); const record = JSON.parse(lines[0]!); assert.equal(record.path, "/api/site/timeline"); assert.equal(record.method, "GET"); assert.equal(record.err.name, "TimeoutError");
  assert.equal(record.err.stack, error.stack); assert.ok(!lines[0]!.includes("query-only-secret-9386"));
});
test("SSR keeps ordinary upstream misses and caller cancellations quiet", async (t) => {
  const lines: string[] = []; t.mock.method(console, "error", (line: string) => lines.push(line)); const fetched = t.mock.method(globalThis, "fetch", async () => new Response("{}", { status: 404 }));
  await assert.rejects(loadOr404("/api/site/items/missing"), (error) => {
    assert.deepEqual(error, data({ message: "not_found" }, { status: 404 })); return true;
  });
  const controller = new AbortController(); controller.abort(); fetched.mock.mockImplementation(async () => { throw controller.signal.reason; }); await assert.rejects(apiGet("/api/site/timeline", { signal: controller.signal }));
  assert.deepEqual(lines, []);
});
});
// Observed failures: Atom video descriptions were discarded, then player controls and recommended
// videos were saved as article bodies. Known video pages must never buy article extraction; a feed
describe("video-source-body", async () => {
  before(async () => {
  config.allowPrivateNetworkFetch = true; config.egressProxyUrl = null;
  });
const { MockAgent, getGlobalDispatcher, setGlobalDispatcher } = createRequire(new URL("../packages/backend/package.json", import.meta.url))("undici"); const originalDispatcher = getGlobalDispatcher(); const mock = new MockAgent();
mock.disableNetConnect(); setGlobalDispatcher(mock); const previousPrivateFetch = config.allowPrivateNetworkFetch; const previousProxy = config.egressProxyUrl; config.allowPrivateNetworkFetch = true; config.egressProxyUrl = null;
after(async () => {
  config.allowPrivateNetworkFetch = previousPrivateFetch; config.egressProxyUrl = previousProxy; setGlobalDispatcher(originalDispatcher); await mock.close();
});
const watch = "https://www.youtube.com/watch?v=COJAZQM1aeQ"; const shorts = "https://www.youtube.com/shorts/FByNauagcbY";
const videoUrls = [watch, shorts, "https://m.youtube.com/watch?v=COJAZQM1aeQ", "https://youtu.be/COJAZQM1aeQ", "https://www.youtube.com/embed/COJAZQM1aeQ", "https://vimeo.com/1105244173", "https://player.vimeo.com/video/1105244173"];
const playerText = "Back Skip navigation Search Search with your voice Sign in Video Build an App With Claude Design Tap to unmute Watch later Share Copy link Info Shopping If playback does not begin shortly, try restarting your device. Video unavailable. You are signed out. Videos you watch may be added to the TV watch history and influence TV recommendations. Cancel Confirm. I Tried The LAZIEST Way to Make Money With AI. ";
const playerHtml = `<html><head><title>Watch video</title></head><body><article><p>${playerText.repeat(3)}</p></article></body></html>`; const feedBody = "The publisher supplied an actual explanatory text alongside this video. ".repeat(8);
const entry = (url: string, fields = "") => `<entry><id>entry:${url}</id><title>A video update</title><published>2026-10-03T00:00:00Z</published><link href="${url.replaceAll("&", "&amp;")}"/>${fields}</entry>`;
const atom = (entries: string) => `<feed xmlns="http://www.w3.org/2005/Atom" xmlns:media="http://search.yahoo.com/mrss/">${entries}</feed>`;
const fixtures: Record<string, string> = {
  "/media.xml": atom(entry(watch, `<media:group><media:content url="https://www.youtube.com/v/COJAZQM1aeQ" type="application/x-shockwave-flash"/><media:description>Use &lt;video&gt; and a real app. This is a video description, not a transcript.</media:description></media:group>`) + entry(shorts, `<media:description type="html">&lt;p&gt;A &lt;b&gt;short video&lt;/b&gt; description.&lt;/p&gt;</media:description>`)), "/rss.xml": `<rss xmlns:media="http://search.yahoo.com/mrss/"><channel><item><title>Video</title><link>https://vimeo.com/1105244173</link><media:group><media:content medium="video" type="video/mp4"/><media:description>Published video description.</media:description></media:group></item></channel></rss>`, "/content.xml": atom(entry(watch, `<content type="html"><![CDATA[<p>${feedBody}</p>]]></content>`)), "/summary.xml": atom(entry(watch, `<summary>${feedBody}</summary>`)), "/text.xml": atom(entry("https://publisher.example/article", `<summary>${feedBody}</summary>`)), "/article-with-video.xml": atom(entry("https://publisher.example/article", `<media:group><media:content medium="video"/><media:description>An accompanying clip.</media:description></media:group>`)), };
for (const [path, xml] of Object.entries(fixtures)) mock.get("https://publisher.example").intercept({ path }).reply(200, xml, { headers: { "content-type": "application/atom+xml" } }).persist(); let videoReads = 0;
for (const origin of ["https://www.youtube.com", "https://m.youtube.com", "https://youtu.be", "https://vimeo.com", "https://player.vimeo.com"]) {
  mock.get(origin).intercept({ path: /.*/ }).reply(() => { videoReads++; return { statusCode: 200, data: playerHtml, responseOptions: { headers: { "content-type": "text/html" } } }; }).persist();
}
mock.get("https://publisher.example").intercept({ path: "/video-link" }).reply(302, "", { headers: { location: watch } });
const read = async (path: string, summaryIsBody = false) => (await fetchRss({ id: "video-fixture", kind: "rss", participation_mode: "editorial", config: { feedUrl: "https://publisher.example" + path, summaryIsBody } } as never)).candidates;
test("Atom and RSS Media descriptions survive as excerpts without pretending to be video body text", async () => {
  const items = await read("/media.xml");
  assert.deepEqual(items.map(item => [item.excerpt, item.bodyStatus, item.bodyText]), [ ["Use <video> and a real app. This is a video description, not a transcript.", "none", null], ["A short video description.", "none", null], ]);
  const [rss] = await read("/rss.xml"); assert.equal(rss!.excerpt, "Published video description."); assert.equal(rss!.bodyStatus, "none");
});
test("actual textual feed content stays usable, while a video summary never becomes a transcript", async () => {
  const [content] = await read("/content.xml"); assert.equal(content!.bodyStatus, "ok"); assert.equal(content!.bodyText, feedBody.trim()); const [summary] = await read("/summary.xml", true); assert.equal(summary!.bodyStatus, "none");
  assert.equal(summary!.bodyText, null); assert.equal(summary!.excerpt, feedBody.trim()); assert.equal((await read("/text.xml", true))[0]!.bodyStatus, "ok", "ordinary textual sources keep their explicit summary-is-body policy");
  assert.equal((await read("/article-with-video.xml"))[0]!.bodyStatus, "pending", "an article can have an accompanying video and still need its article body");
});
test("known video pages cannot pass the generic body reader or page-fetch policy", () => {
  for (const url of videoUrls) {
    assert.equal(pageFetchable(url, "rss"), false, url); assert.equal(readable(playerHtml, url), null, url);
  }
  for (const url of ["https://publisher.example/watch?v=article", "https://blog.youtube/news-and-events/article", "https://vimeo.com/blog/post", "https://youtube.com.example/article"]) assert.equal(pageFetchable(url, "rss"), true, url);
  assert.ok(readable(`<html><body><article><p>${feedBody}</p><iframe src="${watch}"></iframe></article></body></html>`, "https://publisher.example/article"));
});
test("manual extraction makes no video request, and an ordinary link redirected to a player cannot save its controls", async () => {
  for (const url of videoUrls) assert.equal(await extractFromUrl(url, "test-video"), null, url); assert.equal(videoReads, 0, "video pages are rejected before a network request or paid fallback");
  assert.equal(await extractFromUrl("https://publisher.example/video-link", "test-redirect"), null);
});
});
