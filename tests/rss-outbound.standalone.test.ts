// AI生成
// RSS/Atom output: XHTML, links, licence text and the outbound protocol.
import assert from "node:assert/strict";
import http from "node:http";
import { after, before, describe, test } from "node:test";
import { config } from "@aihot/backend/config";
import { fetchRss } from "@aihot/backend/sources/rss";
import { escapeXml } from "@aihot/backend/lib/text";
import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { documentColumn, effectiveLicence, isExcludedForm, isFileStyleTitle, officialDocumentLicence } from "@aihot/backend/publication/scope";
// Atom text stays literal; XHTML keeps mixed text/element order before HTML cleaning.
describe("rss-xhtml", async () => {
  before(async () => {
  config.allowPrivateNetworkFetch = true;
  });
const body = `<p>Before <strong>bold</strong>, between <em>italic</em>, after.</p><p>${'A complete research article with enough text for the feed body. '.repeat(8)}</p>`;
const xhtml = (html: string) => `<div xmlns="http://www.w3.org/1999/xhtml">${html}</div>`;
const pages: Record<string, string> = {
  '/title': `<title type="xhtml">${xhtml('New <em>research</em> result')}</title><summary type="xhtml">${xhtml('First <b>important</b> result, then another.')}</summary>`, '/html-title': '<title type="html">New &lt;em&gt;research&lt;/em&gt; result</title><summary type="html">First &lt;b&gt;important&lt;/b&gt; result, then another.</summary>', '/body': `<title>New result</title><content type="xhtml">${xhtml(body)}</content>`, '/html': `<title>New result</title><content type="html">${escapeXml(body)}</content>`, '/cdata': `<title>New result</title><content type="html"><![CDATA[${body}]]></content>`, '/unsafe': `<title>New result</title><content type="xhtml">${xhtml(`${body}<script>alert(1)</script><p><a href="javascript:alert(1)" onclick="alert(1)">Unsafe link</a> &lt;img src=x onerror=alert(1)&gt;</p>`)}</content>`, };
const server = http.createServer((req, res) => {
  res.setHeader('content-type', 'application/atom+xml');
  res.end(`<feed xmlns="http://www.w3.org/2005/Atom"><id>urn:test:feed</id><title>Test</title><updated>2026-09-29T00:00:00Z</updated><author><name>Test</name></author><entry><id>urn:test:entry</id><updated>2026-09-29T00:00:00Z</updated><link href="https://example.org/article"/>${pages[req.url!]}</entry></feed>`);
});
await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve)); const previousPrivateFetch = config.allowPrivateNetworkFetch; config.allowPrivateNetworkFetch = true;
after(async () => {
  config.allowPrivateNetworkFetch = previousPrivateFetch; await new Promise<void>(resolve => server.close(() => resolve()));
});
async function read(path: string, summaryIsBody = false) {
  const feedUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}${path}`; return (await fetchRss({ config: { feedUrl, summaryIsBody }, participation_mode: 'editorial' } as never)).candidates;
}
test('Atom HTML and XHTML titles and summaries keep the article and its text in order', async () => {
  for (const path of ['/title', '/html-title']) {
    const items = await read(path); assert.equal(items.length, 1); assert.equal(items[0]!.title, 'New research result'); assert.equal(items[0]!.excerpt, 'First important result, then another.');
  }
});
test('Atom XHTML bodies match escaped HTML and CDATA without losing mixed-content order', async () => {
  const [item] = await read('/body'); assert.equal(item!.bodyStatus, 'ok'); assert.match(item!.bodyHtml!, /Before <strong>bold<\/strong>, between <em>italic<\/em>, after\./);
  for (const path of ['/html', '/cdata']) {
    const [control] = await read(path); assert.equal(item!.bodyHtml, control!.bodyHtml); assert.equal(item!.bodyText, control!.bodyText);
  }
});
test('Atom XHTML still passes through HTML sanitization without decoding escaped markup twice', async () => {
  const [item] = await read('/unsafe'); assert.equal(item!.bodyStatus, 'ok'); assert.doesNotMatch(item!.bodyHtml!, /<script|<img|javascript:|onclick=/); assert.ok(item!.bodyHtml!.includes('&lt;img'), 'escaped markup remains text');
});
for (const type of ['', ' type="text"']) {
  const label = type ? 'explicit' : 'default'; const title = '<dialog>'; const summary = 'Use <model> & keep &lt;literal&gt; unchanged.';
  const plainBody = `${summary} <script>alert(1)</script> <img src="https://example.org/literal.png"> ${'Article text. '.repeat(30)}`;
  pages[`/${label}-text`] = `<title${type}>${escapeXml(title)}</title><summary${type}>${escapeXml(summary)}</summary><content${type}>${escapeXml(plainBody)}</content>`;
  pages[`/${label}-summary`] = `<title>Summary article</title><summary${type}>${escapeXml(summary)}</summary>`;
  test(`Atom ${label} text preserves literal markup and entities without creating HTML or media`, async () => {
    const items = await read(`/${label}-text`); assert.equal(items.length, 1); const item = items[0]!; assert.equal(item.title, title); assert.equal(item.excerpt, summary); assert.equal(item.bodyStatus, 'ok');
    assert.equal(item.bodyText, plainBody.trim()); assert.ok(item.bodyHtml!.includes('&lt;script&gt;')); assert.ok(item.bodyHtml!.includes('&amp;lt;literal&amp;gt;')); assert.doesNotMatch(item.bodyHtml!, /<script|<img/);
    assert.deepEqual(item.media, []);
  });
  test(`Atom ${label} text summary is preserved both as an excerpt and an optional body`, async () => {
    const [excerpt] = await read(`/${label}-summary`); assert.equal(excerpt!.excerpt, summary); assert.equal(excerpt!.bodyStatus, 'pending'); assert.equal(excerpt!.bodyHtml, null); const [article] = await read(`/${label}-summary`, true);
    assert.equal(article!.excerpt, summary); assert.equal(article!.bodyStatus, 'ok'); assert.equal(article!.bodyText, summary); assert.ok(article!.bodyHtml!.includes('&lt;model&gt;'));
  });
}
});
// Atom link bases are inherited from feed to entry to link, starting at the fetched document URL.
describe("rss-links", async () => {
  before(async () => {
  config.allowPrivateNetworkFetch = true;
  });
const entry = (links: string, base = "") => `<entry${base}><id>urn:test:entry</id><title>Research update</title><updated>2026-10-01T00:00:00Z</updated>${links}</entry>`;
const feed = (entries: string, base = "") => `<feed xmlns="http://www.w3.org/2005/Atom"${base}><id>urn:test:feed</id><title>News</title><updated>2026-10-01T00:00:00Z</updated><author><name>Publisher</name></author>${entries}</feed>`;
const pages: Record<string, string> = {
  "/feed-base": feed(entry('<link href="article-1"/>'), ' xml:base="https://publisher.example/news/"'), "/entry-base": feed(entry('<link href="article-1"/>', ' xml:base="https://publisher.example/stories/"'), ' xml:base="https://feed.example/"'), "/link-base": feed(entry('<link xml:base="https://publisher.example/articles/" href="article-1"/>')), "/news/inherited.xml": feed(entry('<link xml:base="../articles/" href="article-1"/>', ' xml:base="stories/"'), ' xml:base="../publisher/"'), "/news/feed.xml": feed(entry('<link href="article-1"/>')), "/absolute": feed(entry('<link rel="self" href="entry.xml"/><link rel="alternate" href="https://publisher.example/article-1"/>'), ' xml:base="https://feed.example/"'), "/fallback": feed(entry('<link rel="related" href="article-1"/>')), "/missing": feed(entry("") + entry('<link rel="alternate"/>')), "/fragments": feed(entry('<link href="notes#first"/>') + entry('<link href="notes#second"/>'), ' xml:base="https://publisher.example/"'), };
const server = http.createServer((req, res) => {
  if (req.url === "/old/feed.xml") {
    res.writeHead(302, { location: "/news/feed.xml" }); return res.end();
  }
  res.setHeader("content-type", "application/atom+xml"); res.end(pages[req.url!] ?? "");
});
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve)); const root = `http://127.0.0.1:${(server.address() as { port: number }).port}`; const previousPrivateFetch = config.allowPrivateNetworkFetch;
config.allowPrivateNetworkFetch = true;
after(async () => {
  config.allowPrivateNetworkFetch = previousPrivateFetch; await new Promise<void>((resolve) => server.close(() => resolve()));
});
async function read(path: string) {
  return (await fetchRss({ config: { feedUrl: root + path }, participation_mode: "editorial" } as never)).candidates;
}
test("Atom article links honor absolute xml:base on feed, entry and link", async () => {
  for (const [path, expected] of [ ["/feed-base", "https://publisher.example/news/article-1"], ["/entry-base", "https://publisher.example/stories/article-1"], ["/link-base", "https://publisher.example/articles/article-1"], ]) assert.equal((await read(path!))[0]!.url, expected);
});
test("relative xml:base values compose through feed, entry and link", async () => { assert.equal((await read("/news/inherited.xml"))[0]!.url, root + "/publisher/articles/article-1"); });
test("relative Atom links use the final document URL after redirects", async () => { assert.equal((await read("/old/feed.xml"))[0]!.url, root + "/news/article-1"); });
test("absolute alternate links and the first-link fallback keep working", async () => {
  assert.equal((await read("/absolute"))[0]!.url, "https://publisher.example/article-1"); assert.equal((await read("/fallback"))[0]!.url, root + "/article-1"); assert.deepEqual(await read("/missing"), []);
});
test("resolved Atom article URLs keep their fragments, which sources of page sections use as identity", async () => {
  const items = await read("/fragments"); assert.deepEqual(items.map((item) => item.url), ["https://publisher.example/notes#first", "https://publisher.example/notes#second"]);
});
});
// Failure cases: an HTTP/2 idle socket error must not kill the process after a completed fetch;
// direct requests, proxy destinations, HTTPS proxies and DNS-over-HTTPS must all negotiate HTTP/1.1.
describe("outbound-protocol", async () => {
const exec = promisify(execFile); const opensslMissing = await exec("openssl", ["version"]).then(() => false, () => "openssl is not on PATH"); let cert = ""; let key = "";
if (!opensslMissing) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "outbound-protocol-")); cert = path.join(directory, "cert.pem"); key = path.join(directory, "key.pem");
  await exec("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", cert, "-days", "1", "-subj", "/CN=outbound.invalid", "-addext", "subjectAltName=DNS:outbound.invalid,DNS:cloudflare-dns.com,IP:127.0.0.1,IP:93.184.216.34"]);
  after(() => rm(directory, { recursive: true, force: true }));
}
for (const route of ["direct", "proxy", "secure-proxy", "dns"] as const) {
  test(`outbound ${route} negotiates HTTP/1.1 and retains TLS identity`, { skip: opensslMissing }, async () => {
    const { stdout } = await exec(process.execPath, ["--input-type=module", "-e", `
      import { readFileSync } from 'node:fs';
      import { createServer } from 'node:http';
      import { createSecureServer } from 'node:http2';
      import net from 'node:net';
      import tls from 'node:tls';
      import { createRequire } from 'node:module';
      import { guardedFetch } from '@aihot/backend/lib/http-fetch';
      import { createEgressProxy, createEgressResolver } from '@aihot/backend/lib/http-fetch';
      const { fetch } = createRequire(new URL('./packages/backend/package.json', import.meta.url))('undici');
      const route = process.env.TEST_OUTBOUND_ROUTE;
      const options = { key: readFileSync(process.env.TEST_TLS_KEY), cert: readFileSync(process.env.NODE_EXTRA_CA_CERTS), allowHTTP1: true };
      const requests = [], tunnels = [], proxyProtocols = [], sockets = new Set();
      const origin = createSecureServer(options, (req, res) => {
        requests.push({ version: req.httpVersion, host: req.headers.host ?? req.headers[':authority'], sni: req.socket.servername });
        if (req.url.startsWith('/dns-query')) {
          res.setHeader('content-type', 'application/json');
          res.end(JSON.stringify({ Status: 0, Answer: [{ type: 1, data: '93.184.216.34', TTL: 60 }] }));
        } else res.end('ok');
      });
      const proxy = route === 'secure-proxy' ? createSecureServer(options) : createServer();
      function tunnel(req, socket, head) {
        tunnels.push(req.url);
        const upstream = net.connect(origin.address().port, '127.0.0.1', () => {
          socket.write('HTTP/1.1 200 Connection Established\\r\\n\\r\\n');
          upstream.write(head);
          socket.pipe(upstream).pipe(socket);
        });
        sockets.add(upstream);
        socket.on('error', () => upstream.destroy());
        upstream.on('error', () => socket.destroy());
        socket.on('close', () => upstream.destroy());
      }
      proxy.on('connect', tunnel);
      if (route === 'secure-proxy') {
        proxy.on('secureConnection', socket => proxyProtocols.push(socket.alpnProtocol));
        proxy.on('stream', stream => { stream.respond({ ':status': 503 }); stream.end(); });
      }
      for (const server of [origin, proxy]) {
        server.on('connection', socket => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)); });
        await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
      }
      // Only the direct public IP is redirected to the local fixture. Certificate checks remain on;
      // the proxy paths exercise their real CONNECT and TLS implementation without interception.
      const connect = tls.connect;
      tls.connect = function(options, ...rest) {
        if (options.host === '93.184.216.34') options = { ...options, host: '127.0.0.1', port: origin.address().port };
        return connect.call(this, options, ...rest);
      };
      const proxyUrl = (route === 'secure-proxy' ? 'https' : 'http') + '://127.0.0.1:' + proxy.address().port;
      let error = null, agent;
      try {
        if (route === 'direct') {
          const result = await guardedFetch('https://93.184.216.34/item', { route: 'direct' });
          if (result.text() !== 'ok') throw new Error('response lost');
        } else if (route === 'dns') {
          await createEgressResolver(proxyUrl)('outbound.invalid');
        } else {
          agent = createEgressProxy(proxyUrl, async () => ['93.184.216.34']);
          const response = await fetch('https://outbound.invalid/item', { dispatcher: agent, signal: AbortSignal.timeout(2000) });
          if (await response.text() !== 'ok') throw new Error('response lost');
        }
      } catch (failure) { error = String(failure); }
      finally {
        await agent?.destroy();
        for (const socket of sockets) socket.destroy();
        await Promise.all([origin, proxy].map(server => new Promise(resolve => server.close(resolve))));
      }
      console.log(JSON.stringify({ requests, tunnels, proxyProtocols: [...new Set(proxyProtocols)], error }));
    `], {
      cwd: new URL("../", import.meta.url), timeout: 10000, env: { ...process.env, EGRESS_PROXY_URL: "", ALLOW_PRIVATE_NETWORK_FETCH: "false", NODE_EXTRA_CA_CERTS: cert, TEST_TLS_KEY: key, TEST_OUTBOUND_ROUTE: route }, });
    const result = JSON.parse(stdout) as { requests: Array<{ version: string; host: string; sni: string }>; tunnels: string[]; proxyProtocols: string[]; error: string | null }; assert.equal(result.error, null, JSON.stringify(result));
    assert.ok(result.requests.length > 0); assert.ok(result.requests.every(request => request.version === "1.1"), JSON.stringify(result));
    if (route === "proxy" || route === "secure-proxy") {
      assert.deepEqual(result.tunnels, ["93.184.216.34:443"]); assert.equal(result.requests[0]!.host, "outbound.invalid"); assert.equal(result.requests[0]!.sni, "outbound.invalid");
    }
    if (route === "secure-proxy") assert.deepEqual(result.proxyProtocols, ["http/1.1"]);
    if (route === "dns") {
      assert.ok(result.requests.every(request => request.host === "cloudflare-dns.com" && request.sni === "cloudflare-dns.com"));
    }
  });
}
});
// Which originals the site may show in full. The rule is a reading of the material, not a legal
// opinion: a document column of an official source, a title that is a document and not an
describe("licence", async () => {
const DOC = {
  tier: "T1", participationMode: "editorial", title: "教育部关于加强新时代高校思想政治工作队伍建设的意见", docNumber: "教思政〔2026〕3号", bodyText: "为深入贯彻落实党中央关于加强高校思想政治工作队伍建设的决策部署，现就进一步加强和改进新时代高校思想政治工作队伍建设提出如下意见。", };
test("an official document opens; the same text in a news column does not", () => {
  const url = "https://www.gov.cn/zhengce/content/2026-11/23/content_6911234.htm"; assert.equal(officialDocumentLicence({ ...DOC, url }), "official-document");
  assert.equal(officialDocumentLicence({ ...DOC, url: "https://www.gov.cn/yaowen/liebiao/202611/content_6911999.htm" }), null, "新闻栏目不是文件");
});
test("a document column is read from the path, not from the title", () => {
  assert.equal(documentColumn("https://www.gov.cn/zhengce/content/2026-11/23/content_6911234.htm"), "state-organ"); assert.equal(documentColumn("https://www.gov.cn/zhengce/zhengceku/2026-06/10/content_5694963.htm"), "state-organ");
  assert.equal(documentColumn("https://www.gov.cn/zhengce/2026-11/23/content_6911200.htm"), "state-organ"); assert.equal(documentColumn("http://www.moe.gov.cn/srcsite/A02/s7031/202601/t20260101_1234.html"), "state-organ");
  assert.equal(documentColumn("https://www.sizhengwang.cn/a/zcwj_llwztx/202601/t20260101_1234.shtml"), "policy-repost"); assert.equal(documentColumn("https://www.sizhengwang.cn/a/gzdt_qg/202601/t20260101_1234.shtml"), null, "高校动态不是文件栏目");
  assert.equal(documentColumn("https://www.gov.cn/yaowen/liebiao/202611/content_6911999.htm"), null); assert.equal(documentColumn("not a url"), null);
});
test("a title that explains a document is not the document", () => {
  for (const title of [ "《教育部关于加强新时代高校思想政治工作队伍建设的意见》政策解读", "教育部有关负责人就《关于加强新时代高校思想政治工作队伍建设的意见》答记者问", "一图读懂教育部关于加强新时代高校思想政治工作队伍建设的意见", "新闻发布会实录：教育部介绍高校思想政治工作队伍建设情况", "教育部关于加强新时代高校思想政治工作队伍建设的意见（公开征求意见稿）", "高校思政工作队伍建设情况吹风会", ]) {
    assert.equal(isExcludedForm(title, null), true, `不应开放：${title}`); assert.equal(officialDocumentLicence({ ...DOC, url: "https://www.gov.cn/zhengce/content/2026-11/23/content_6911234.htm", title, bodyText: null }), null);
  }
});
test("a question-and-answer body is excluded even under a file-style title", () => {
  const url = "https://www.gov.cn/zhengce/content/2026-11/23/content_6911234.htm"; assert.equal(isExcludedForm("教育部关于加强新时代高校思想政治工作队伍建设的意见", "问：请问队伍建设有哪些要求？答：一是配齐配强专职辅导员队伍。"), true);
  assert.equal(officialDocumentLicence({ ...DOC, url, bodyText: "问：请问队伍建设有哪些要求？答：一是配齐配强专职辅导员队伍。" }), null);
});
test("a document title is recognised by its kind", () => {
  for (const title of [ "教育部关于加强新时代高校思想政治工作队伍建设的意见", "《高等学校思想政治工作质量评价工程》实施办法", "中共中央办公厅 国务院办公厅关于深入推进基础教育高质量发展的意见", "教育部办公厅关于做好2026年高校思想政治工作的通知", "教育部关于公布国家级一流本科课程认定结果的通知", ]) {
    assert.equal(isFileStyleTitle(title), true, `应认作文号体裁：${title}`);
  }
  for (const title of [ "教育部召开全国高校思想政治工作会议", "高校思想政治工作取得显著成效", "关于加强高校思想政治工作的调研报告", ]) {
    assert.equal(isFileStyleTitle(title), false, `不应认作文号体裁：${title}`);
  }
});
test("a document needs a number or a file-style title", () => {
  const url = "https://www.gov.cn/zhengce/content/2026-11/23/content_6911234.htm"; assert.equal(officialDocumentLicence({ ...DOC, url, title: "高校思想政治工作队伍建设有关情况", docNumber: null }), null, "没有文号也没有文件体裁");
  assert.equal(officialDocumentLicence({ ...DOC, url, title: "高校思想政治工作队伍建设有关情况", docNumber: "教思政〔2026〕3号" }), "official-document", "有文号即可");
  assert.equal(officialDocumentLicence({ ...DOC, url, title: "教育部办公厅关于做好2026年高校思想政治工作的通知", docNumber: null }), "official-document", "文件体裁即可");
});
test("a column that only republishes another organ's work needs the document's own number", () => {
  const repost = "https://www.sizhengwang.cn/a/zcwj_llwztx/202601/t20260101_1234.shtml"; assert.equal(officialDocumentLicence({ ...DOC, url: repost, docNumber: null }), null, "转载栏目没有文号就不开");
  assert.equal(officialDocumentLicence({ ...DOC, url: repost }), "official-document", "有发文字号即为国家机关文件");
});
test("only an official editorial source carries documents", () => {
  const url = "https://www.gov.cn/zhengce/content/2026-11/23/content_6911234.htm"; assert.equal(officialDocumentLicence({ ...DOC, url, tier: "T1_5" }), null, "机构账号不是国家机关");
  assert.equal(officialDocumentLicence({ ...DOC, url, tier: "T2" }), null); assert.equal(officialDocumentLicence({ ...DOC, url, participationMode: "hot_signal" }), null, "热度信源只做证据");
});
test("a manual override decides over the rule and over the stored mark", () => {
  assert.equal(effectiveLicence(null, "official-document"), "official-document"); assert.equal(effectiveLicence("official-document", "quote-only"), "quote-only", "人工覆盖优先");
  assert.equal(effectiveLicence("official-document", "none"), null, "覆盖为 none 即回到信源开关"); assert.equal(effectiveLicence("quote-only", null), "quote-only"); assert.equal(effectiveLicence(null, null), null);
  assert.equal(effectiveLicence("nonsense", "nonsense"), null, "认不出的值按没有标记处理");
});
});
