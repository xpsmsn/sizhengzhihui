// AI生成
// URL identity, URL normalisation and non-article image detection.
import assert from "node:assert/strict";
import http from "node:http";
import net from "node:net";
import dns from "node:dns/promises";
import { syncBuiltinESMExports } from "node:module";
import { after, describe, mock, test } from "node:test";
import { Agent, fetch as undiciFetch } from "undici";
import { guardedFetch } from "@aihot/backend/lib/http-fetch";
import { assertPublicUrl, guardedLookup, isBlockedAddress } from "@aihot/backend/lib/url";
import { identityKeyForUrl, normalizeUrl, tweetIdFromUrl } from "../packages/backend/src/lib/url.ts";
import { isNonArticleImage } from "../packages/backend/src/lib/url.ts";
// The fetch guard: internal addresses stay unreachable in every spelling, and a name that resolves
// to one is refused at connect time too (DNS rebinding after the URL check).
describe("url", async () => {
let hits = 0; const server = http.createServer((_req, res) => { hits++; res.end("public content"); }); await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
const { port } = server.address() as { port: number };
after(async () => {
  server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()));
});
test("internal and reserved addresses are blocked in every spelling", () => {
  const blocked = [ "127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "255.255.255.255", "198.18.0.0", "198.18.0.1", "198.19.255.255", "::ffff:198.18.0.1", "64:ff9b::c612:1", "2002:c612:1::1", "::1", "::", "fd00::1", "fe80::1", "ff02::1", "2001:db8::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "::ffff:a00:1", "::ffff:a9fe:a9fe", "::7f00:1", // IPv4-mapped and -compatible
    "64:ff9b::7f00:1", "64:ff9b:1::1", "2002:7f00:1::1", "2001:0:4136:e378::1", // NAT64, 6to4, Teredo
    "not-an-ip", ];
  const allowed = ["8.8.8.8", "1.1.1.1", "2606:4700:4700::1111", "::ffff:8.8.8.8", "64:ff9b::808:808", "2002:808:808::1"]; assert.deepEqual(blocked.filter((a) => !isBlockedAddress(a)), [], "not blocked");
  assert.deepEqual(allowed.filter((a) => isBlockedAddress(a)), [], "wrongly blocked");
});
test("URL literals that embed a loopback address are refused before any request", async () => {
  for (const url of ["http://[::ffff:127.0.0.1]/", "http://[::127.0.0.1]/", "http://[64:ff9b::127.0.0.1]/", "http://localhost/"]) {
    await assert.rejects(assertPublicUrl(url), Error, url);
  }
  await assert.rejects(guardedFetch(`http://[::ffff:127.0.0.1]:${port}/`));
});
test("benchmark literals are refused without a local-debug override", async () => {
  for (const host of ["198.18.0.1", "198.19.255.255", "3323068417", "0xc6120001", "[::ffff:198.18.0.1]"]) {
    await assert.rejects(assertPublicUrl(`http://${host}/`), /Blocked/, host);
  }
  assert.equal((await assertPublicUrl("http://198.18.0.1/", true)).hostname, "198.18.0.1");
});
test("the connection guard refuses private, mixed, reserved and empty DNS answers, including a changed answer", async () => {
  const agent = new Agent({ connect: { lookup: guardedLookup as never } }); const before = hits;
  const answers: Record<string, string[]> = { "public.invalid": ["93.184.216.34"], "private.invalid": ["127.0.0.1"], "mixed.invalid": ["93.184.216.34", "127.0.0.1"], "reserved.invalid": ["198.18.0.1"], "empty.invalid": [] };
  const savedLookup = dns.lookup;
  mock.method(dns, "lookup", async (host: string, options: unknown) => {
    if (!(host in answers)) return savedLookup(host, options as never); return answers[host]!.map(address => ({ address, family: 4 }));
  });
  const savedConnect = net.connect;
  mock.method(net, "connect", function (this: unknown, options: net.TcpNetConnectOpts, ...rest: unknown[]) {
    if (options.host && options.host in answers) {
      const lookup = options.lookup!;
      options = { ...options, port, lookup(host, opts, done) {
        lookup(host, opts, (error, address, family) => {
          if (error) return done(error, address, family); done(null, Array.isArray(address) ? address.map(a => ({ ...a, address: "127.0.0.1" })) : "127.0.0.1", family);
        });
      } };
    }
    return Reflect.apply(savedConnect, this, [options, ...rest]);
  });
  syncBuiltinESMExports();
  try {
    const read = async (host: string, targetPort = port) => {
      const response = await undiciFetch(`http://${host}:${targetPort}/`, { dispatcher: agent }); return response.text();
    };
    assert.equal(await read("public.invalid"), "public content");
    for (const host of ["private.invalid", "mixed.invalid", "reserved.invalid", "empty.invalid"]) {
      await assert.rejects(read(host));
    }
    answers["public.invalid"] = ["127.0.0.1"]; await assert.rejects(read("public.invalid", port + 1), "a new connection cannot reuse the name's previous public DNS answer");
    assert.equal(hits, before + 1, "refused DNS answers never reach the destination"); } finally { await agent.destroy(); mock.restoreAll(); syncBuiltinESMExports();
  }
});
});
describe("url-identity", async () => {
test("X and Twitter status URL variants keep the same material identity", () => {
  for (const host of ["x.com", "twitter.com", "www.x.com", "www.twitter.com", "mobile.twitter.com", "m.twitter.com"]) {
    for (const path of ["/openai/status/1234567890", "/openai/statuses/1234567890", "/i/status/1234567890"]) {
      const url = `https://${host}${path}?s=20#thread`; assert.equal(tweetIdFromUrl(url), "1234567890", url); assert.equal(identityKeyForUrl(url), "x:1234567890", url);
    }
  }
  assert.equal(tweetIdFromUrl("http://TWITTER.COM/openai/status/1234567890/photo/1"), "1234567890");
});
test("other sites containing a tweet URL keep their own material identity", () => {
  const tweet = "https://x.com/openai/status/1234567890";
  const urls = [ `https://news.example.org/article/42?related=${tweet}`, `https://news.example.org/article/42#${tweet}`, `https://news.example.org/archive/${tweet}`, "https://notx.com/openai/status/1234567890", "https://nottwitter.com/openai/status/1234567890", "https://x.com.example.org/openai/status/1234567890", "https://x.com@news.example.org/openai/status/1234567890", ];
  for (const url of urls) {
    assert.equal(tweetIdFromUrl(url), null, url); assert.equal(identityKeyForUrl(url), `url:${normalizeUrl(url)}`, url); assert.notEqual(identityKeyForUrl(url), identityKeyForUrl(tweet), url);
  }
});
test("only a complete status id at the expected path identifies a tweet", () => {
  for (const url of [ "https://x.com/search?q=https://x.com/openai/status/1234567890", "https://x.com/archive/openai/status/1234567890", "https://x.com/openai/status/1234567890junk", "https://x.com/openai/status/", "https://x.com/openai/status/not-a-number", ]) assert.equal(tweetIdFromUrl(url), null, url);
});
test("invalid and non-HTTP URLs cannot acquire a tweet identity", () => {
  for (const url of ["not a URL", "x.com/openai/status/1234567890", "ftp://x.com/openai/status/1234567890"]) {
    assert.equal(tweetIdFromUrl(url), null, url); assert.equal(identityKeyForUrl(url), null, url);
  }
});
});
describe("image-url", async () => {
test("YouTube watch and shorts pages are not article images", () => { assert.equal(isNonArticleImage("https://www.youtube.com/watch?v=dQw4w9WgXcQ"), true); assert.equal(isNonArticleImage("https://youtube.com/shorts/abcdefghijk"), true); });
test("YouTube embed, /v/, and youtu.be pages are not article images", () => {
  assert.equal(isNonArticleImage("https://www.youtube.com/embed/dQw4w9WgXcQ"), true); assert.equal(isNonArticleImage("https://www.youtube.com/v/dQw4w9WgXcQ"), true); assert.equal(isNonArticleImage("https://youtu.be/dQw4w9WgXcQ"), true);
});
test("Vimeo watch and player pages are not article images", () => { assert.equal(isNonArticleImage("https://vimeo.com/123456789"), true); assert.equal(isNonArticleImage("https://player.vimeo.com/video/123456789"), true); });
test("real image hosts stay eligible", () => { assert.equal(isNonArticleImage("https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg"), false); assert.equal(isNonArticleImage("https://example.com/photo.png"), false); });
test("1x1 tracking pixels are rejected", () => { assert.equal(isNonArticleImage("https://example.com/pixel.gif", "1", "1"), true); });
});
