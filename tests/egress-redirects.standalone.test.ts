// AI生成
// Egress proxy, egress routing and HTTP redirects.
import assert from "node:assert/strict";
import http, { createServer } from "node:http";
import net from "node:net";
import { after, before, describe, test } from "node:test";
import { createRequire } from "node:module";
import { createEgressProxy } from "@aihot/backend/lib/http-fetch";
import { MockAgent, getGlobalDispatcher, setGlobalDispatcher } from "undici";
import { DEPLOYMENT } from "@aihot/site";
import { config } from "@aihot/backend/config";
import { guardedFetch } from "@aihot/backend/lib/http-fetch";
import { tag } from "./setup.ts";
import { fetchJsonList } from "@aihot/backend/sources/json-list";
import { type SourceRow } from "@aihot/backend/sources/types";
// Failure cases: a blocked local DNS holds every image in the lookup thread pool; a proxy resolves
// a checked name to an internal address; CONNECT loses the original HTTP host.
describe("egress-proxy", async () => {
const { fetch } = createRequire(new URL("../packages/backend/package.json", import.meta.url))("undici"); const tunnels: string[] = []; const origin = createServer((req, res) => res.end(req.headers.host)); const proxy = createServer();
proxy.on("connect", (req, socket, head) => {
  tunnels.push(req.url!);
  const upstream = net.connect((origin.address() as net.AddressInfo).port, "127.0.0.1", () => {
    socket.write("HTTP/1.1 200 Connection Established\r\n\r\n"); upstream.write(head); socket.pipe(upstream).pipe(socket);
  });
  socket.on("error", () => upstream.destroy()); upstream.on("error", () => socket.destroy()); socket.on("close", () => upstream.destroy());
});
await Promise.all([origin, proxy].map((s) => new Promise<void>((r) => s.listen(0, "127.0.0.1", r)))); const proxyUrl = `http://127.0.0.1:${(proxy.address() as net.AddressInfo).port}`;
after(async () => {
  await Promise.all([origin, proxy].map((s) => new Promise<void>((r) => s.close(() => r()))));
});
test("egress resolves independently of local DNS and pins CONNECT while preserving Host", async () => {
  const agent = createEgressProxy(proxyUrl, async () => ["93.184.216.34"]);
  try {
    const res = await fetch("http://image.invalid:8080/photo", { dispatcher: agent }); assert.equal(await res.text(), "image.invalid:8080"); assert.equal(tunnels.at(-1), "93.184.216.34:8080");
  } finally { await agent.close(); }
});
test("internal, mixed, reserved, empty and malformed DNS answers never reach the proxy", async () => {
  for (const addresses of [["127.0.0.1"], ["93.184.216.34", "10.0.0.1"], ["::ffff:169.254.169.254"], ["2001:db8::1"], ["198.18.0.1"], ["198.19.255.255"], [], ["not-an-ip"]]) {
    const before = tunnels.length; const agent = createEgressProxy(proxyUrl, async () => addresses);
    try {
      await assert.rejects(fetch("http://image.invalid/photo", { dispatcher: agent })); assert.equal(tunnels.length, before);
    } finally { await agent.close(); }
  }
});
});
// Failures: domestic feeds inherit the proxy's overseas DNS/CDN; a host exception leaks to
// unrelated domains or redirect targets; choosing a direct route bypasses the private-address guard.
describe("egress-routing", async () => {
  before(async () => {
  config.egressProxyUrl = `http://127.0.0.1:${(proxy.address() as { port: number }).port}`; config.allowPrivateNetworkFetch = true;
  });
const deployment = DEPLOYMENT as unknown as { directFetchHosts?: string[] }; const previousHosts = deployment.directFetchHosts; const previousProxy = config.egressProxyUrl; const previousPrivate = config.allowPrivateNetworkFetch;
const previousDispatcher = getGlobalDispatcher(); const mock = new MockAgent(); mock.disableNetConnect(); setGlobalDispatcher(mock); let proxyHits = 0; const proxy = createServer();
proxy.on("connect", (_req, socket) => {
  proxyHits++; socket.end("HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
});
await new Promise<void>(resolve => proxy.listen(0, "127.0.0.1", resolve)); config.egressProxyUrl = `http://127.0.0.1:${(proxy.address() as { port: number }).port}`; config.allowPrivateNetworkFetch = true;
deployment.directFetchHosts = ["domestic.invalid", "localhost"];
after(async () => {
  deployment.directFetchHosts = previousHosts; config.egressProxyUrl = previousProxy; config.allowPrivateNetworkFetch = previousPrivate; setGlobalDispatcher(previousDispatcher); await mock.close();
  await new Promise<void>(resolve => proxy.close(() => resolve()));
});
test("configured public host uses the direct transport without consulting proxy DNS", async () => {
  mock.get("https://domestic.invalid").intercept({ path: "/feed" }).reply(200, "feed"); const before = proxyHits; assert.equal((await guardedFetch("https://domestic.invalid/feed", { timeoutMs: 1000 })).text(), "feed");
  assert.equal(proxyHits, before);
});
test("a redirect recalculates routing for its destination instead of inheriting the exception", async () => {
  mock.get("https://domestic.invalid").intercept({ path: "/move" }).reply(302, "", { headers: { location: "https://abroad.invalid/feed" } }); const before = proxyHits;
  await assert.rejects(guardedFetch("https://domestic.invalid/move", { timeoutMs: 1000 })); assert.ok(proxyHits > before); assert.equal(mock.pendingInterceptors().some(i => i.path === "/move"), false, "the direct first hop was read");
});
test("the host list matches exact hostnames and explicit direct callers still work", async () => {
  const before = proxyHits; await assert.rejects(guardedFetch("https://domestic.invalid.evil.invalid/feed", { timeoutMs: 1000 })); assert.ok(proxyHits > before);
  mock.get("https://paid.invalid").intercept({ path: "/api" }).reply(200, "api"); assert.equal((await guardedFetch("https://paid.invalid/api", { route: "direct" })).text(), "api");
});
test("direct host exceptions never grant permission to fetch a private address", async () => {
  config.allowPrivateNetworkFetch = false; try { await assert.rejects(guardedFetch("http://localhost/metadata"), /Blocked/); } finally { config.allowPrivateNetworkFetch = true; }
});
});
// 重定向测试只使用虚构凭据和回环服务；HTTPS 分支使用禁止联网的传输替身。
describe("http-redirects", async () => {
  before(async () => {
  config.allowPrivateNetworkFetch = true;
  });
interface Hit { method: string; url: string; headers: http.IncomingHttpHeaders; body: string } type Handler = (hit: Hit, res: http.ServerResponse) => void | Promise<void>;
async function fixture() {
  const hits: Hit[] = []; const routes = new Map<string, Handler>();
  const server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = []; for await (const chunk of req) chunks.push(Buffer.from(chunk)); const hit = { method: req.method!, url: req.url!, headers: req.headers, body: Buffer.concat(chunks).toString() }; hits.push(hit);
    const route = routes.get(new URL(hit.url, "http://fixture").pathname); if (route) await route(hit, res); else { res.writeHead(200, { "content-type": "application/json" }); res.end('{"code":0,"title":"fixture","content":"fixture"}'); }
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  return { hits, routes, url: `http://127.0.0.1:${(server.address() as { port: number }).port}`, close: async () => { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); } };
}
const a = await fixture(); const b = await fixture(); const savedPrivate = config.allowPrivateNetworkFetch; config.allowPrivateNetworkFetch = true; const key = `fictional-${tag()}`;
after(async () => {
  config.allowPrivateNetworkFetch = savedPrivate; await a.close(); await b.close();
});
function redirect(path: string, location: string, status = 302) {
  a.routes.set(path, (_hit, res) => { res.writeHead(status, { location }); res.end("redirect"); });
}
for (const headers of [{ Authorization: `Bearer ${key}` }, { aUtHoRiZaTiOn: key }, { Cookie: `session=${key}` }, { "Proxy-Authorization": key }, { "X-Unknown-Credential": key }] as Array<Record<string, string>>) {
  test(`cross-origin replay refuses sensitive header ${Object.keys(headers)[0]}`, async () => {
    redirect("/header", b.url + "/capture", 307); const count = b.hits.length; await assert.rejects(guardedFetch(a.url + "/header", { headers }), /redirect/i); assert.equal(b.hits.length, count, "目标服务不得收到请求");
  });
}
for (const body of [JSON.stringify({ key }), ""]) {
  test(`body-bearing request stays origin-bound (${body ? "JSON" : "empty"})`, async () => {
    redirect("/body", b.url + "/capture", 307); const count = b.hits.length; await assert.rejects(guardedFetch(a.url + "/body", { method: "POST", body }), /redirect/i); assert.equal(b.hits.length, count);
  });
}
test("explicit query protection and late relative chain stay bound to the original origin", async () => {
  redirect("/chain", "/next?key=" + key, 307); redirect("/next", `//127.0.0.1:${new URL(b.url).port}/capture?key=${key}`, 307); const count = b.hits.length; const options = { redirectPolicy: "same-origin" as const };
  await assert.rejects(guardedFetch(`${a.url}/chain?key=${key}`, options), /redirect/i); assert.equal(b.hits.length, count);
});
test("ordinary public headers allow a different-origin redirect", async () => {
  redirect("/public", b.url + "/public");
  const headers = { Accept: "text/plain", "Accept-Language": "en", "User-Agent": "fixture", "If-None-Match": '"fixture"', "If-Modified-Since": "Wed, 01 Jan 2020 00:00:00 GMT", Range: "bytes=0-100", "If-Range": '"fixture"', "Cache-Control": "no-cache" };
  const result = await guardedFetch(a.url + "/public", { headers }); assert.equal(result.status, 200); assert.equal(result.url, b.url + "/public"); assert.equal(b.hits.at(-1)!.method, "GET");
});
for (const status of [301, 302, 303, 307, 308]) {
  for (const method of ["POST", "PUT", "GET", "HEAD"]) {
    test(`same-origin ${status} preserves expected ${method} semantics`, async () => {
      const path = `/method-${status}-${method}`; redirect(path, "/final", status); const hasBody = method === "POST" || method === "PUT"; const body = hasBody ? "fixture-body" : undefined;
      const headers = { Authorization: key, ...(hasBody ? { "Content-Type": "application/json", "Content-Language": "en", "Content-Location": "/body", "Content-Encoding": "identity", "Content-Length": String(Buffer.byteLength(body!)) } : {}) };
      const before = structuredClone(headers); await guardedFetch(a.url + path, { method: method.toLowerCase(), headers, body });
      const converted = ((status === 301 || status === 302) && method === "POST") || (status === 303 && method !== "GET" && method !== "HEAD"); const hit = a.hits.at(-1)!; assert.equal(hit.method, converted ? "GET" : method);
      assert.equal(hit.body, converted ? "" : body ?? ""); assert.equal(hit.headers.authorization, key);
      if (converted) for (const name of ["content-type", "content-language", "content-location", "content-encoding", "content-length"]) assert.equal(hit.headers[name], undefined, name); assert.deepEqual(headers, before, "不得修改调用方头对象");
    });
  }
}
for (const status of [300, 304, 305]) {
  test(`non-redirect ${status} with Location is returned without another request`, async () => {
    redirect("/not-redirect", b.url + "/unexpected", status); const count = b.hits.length; const result = await guardedFetch(a.url + "/not-redirect"); assert.equal(result.status, status); assert.equal(b.hits.length, count);
  });
}
test("protected request remains bound after its body was removed by 303", async () => {
  redirect("/drop", "/after-drop", 303); redirect("/after-drop", b.url + "/capture", 302); const count = b.hits.length; await assert.rejects(guardedFetch(a.url + "/drop", { method: "POST", body: key }), /redirect/i);
  assert.equal(b.hits.length, count);
});
test("synthetic HTTPS downgrade is refused before target dispatch without TLS bypass", async () => {
  const previous = getGlobalDispatcher(); const mock = new MockAgent(); mock.disableNetConnect(); let targets = 0;
  mock.get("https://secure.invalid").intercept({ path: "/secret" }).reply(302, "", { headers: { location: "http://secure.invalid/capture" } });
  mock.get("http://secure.invalid").intercept({ path: "/capture" }).reply(() => { targets++; return { statusCode: 200, data: "unexpected" }; }); setGlobalDispatcher(mock);
  try {
    await assert.rejects(guardedFetch("https://secure.invalid/secret", { headers: { Authorization: key }, route: "direct" }), /redirect/i); assert.equal(targets, 0);
  } finally { setGlobalDispatcher(previous); await mock.close(); }
});
test("redirect limits do not expose query credentials", async () => {
  redirect("/cycle", "/cycle?key=" + key);
  await assert.rejects(guardedFetch(`${a.url}/cycle?key=${key}`, { maxRedirects: 1 }), (error: Error) => {
    assert.match(error.message, /redirect/i); assert.ok(!error.message.includes(key)); return true;
  });
});
test("one deadline and response byte limit remain effective", async () => {
  a.routes.set("/slow", async (_hit, res) => { await new Promise(resolve => setTimeout(resolve, 65)); res.writeHead(302, { location: "/slow" }); res.end(); });
  await assert.rejects(guardedFetch(a.url + "/slow", { timeoutMs: 100, maxRedirects: 9 }), { name: "TimeoutError" }); a.routes.set("/large", (_hit, res) => { res.end("x".repeat(1000)); });
  await assert.rejects(guardedFetch(a.url + "/large", { maxBytes: 100 }), /too large/i);
});
test("normal private-network guards still refuse direct and redirect destinations", async () => {
  config.allowPrivateNetworkFetch = false;
  try {
    const count = b.hits.length; await assert.rejects(guardedFetch(b.url + "/secret"), /Blocked/); config.allowPrivateNetworkFetch = true;
    a.routes.set("/guarded-hop", (_hit, res) => {
      config.allowPrivateNetworkFetch = false; res.writeHead(302, { location: b.url + "/secret" }); res.end();
    });
    await assert.rejects(guardedFetch(a.url + "/guarded-hop"), /Blocked/); assert.equal(b.hits.length, count);
  } finally { config.allowPrivateNetworkFetch = true; }
});
test("opaque JSON-source query configuration cannot redirect to another origin", async () => {
  redirect("/json", b.url + "/json?api_key=" + key); b.routes.set("/json", (_hit, res) => { res.writeHead(200, { "content-type": "application/json" }); res.end('[{"title":"fixture","url":"https://example.org/item"}]'); });
  const source: SourceRow = { id: "redirect-fixture", name: "fixture", kind: "json_list", tier: "T1", participation_mode: "editorial", first_party: false, interval_minutes: 60, enabled: true, cursor: null, fail_count: 0, config: { url: `${a.url}/json?api_key=${key}`, titlePaths: ["title"], urlTemplate: "{raw:url}" } };
  const count = b.hits.length; await assert.rejects(fetchJsonList(source), /redirect/i); assert.equal(b.hits.length, count);
});
test("opaque JSON query callers retain same-origin redirects", async () => {
  redirect("/json-safe", "/json-final?api_key=" + key); a.routes.set("/json-final", (_hit, res) => { res.writeHead(200, { "content-type": "application/json" }); res.end('[{"title":"same-origin","url":"https://example.org/safe"}]'); });
  const source: SourceRow = { id: "same-origin", name: "fixture", kind: "json_list", tier: "T1", participation_mode: "editorial", first_party: false, interval_minutes: 60, enabled: true, cursor: null, fail_count: 0, config: { url: `${a.url}/json-safe?api_key=${key}`, titlePaths: ["title"], urlTemplate: "{raw:url}" } };
  assert.equal((await fetchJsonList(source))[0]!.title, "same-origin");
});
});
