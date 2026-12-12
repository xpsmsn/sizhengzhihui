// AI生成
// Source date parsing: element dates, config boundaries and malformed dates.
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { readable } from "@aihot/backend/content/extract";
import { parseFeedDate, parseLooseDate, readFeedDate, readPublicationDate } from "@aihot/backend/sources/dates";
import { beijingDate } from "@aihot/contracts/time";
import http from "node:http";
import { config } from "@aihot/backend/config";
import { fetchDetail, fromHtml } from "@aihot/backend/sources/web-list";
import { unsupportedConfig } from "@aihot/backend/sources/config-keys";
// Published dates as list pages, article pages and JSON lists print them: a date without a zone is read
// in the source's offset, whatever zone the server runs in (Docker runs in UTC; run this file with TZ=UTC
describe("source-dates", async () => {
const iso = (v: string, offset?: string) => parseLooseDate(v, offset)?.toISOString() ?? null;
test("a date and time without a zone is in the source's offset, not the server's", () => {
  assert.equal(iso("2026-09-26 10:00"), "2026-09-26T02:00:00.000Z"); assert.equal(iso("2026-09-26T10:00:00"), "2026-09-26T02:00:00.000Z"); assert.equal(iso("2026/09/26 10:00"), "2026-09-26T02:00:00.000Z");
  assert.equal(iso("2026年9月26日 10:00"), "2026-09-26T02:00:00.000Z"); assert.equal(iso("2026-09-26 10:00", "-07:00"), "2026-09-26T17:00:00.000Z");
});
test("a bare date is midnight in the source's offset, whichever separator prints it", () => {
  assert.equal(iso("2026/09/26"), "2026-09-25T16:00:00.000Z"); assert.equal(iso("2026年9月26日"), "2026-09-25T16:00:00.000Z"); assert.equal(iso("Sep 26, 2026"), "2026-09-25T16:00:00.000Z");
  assert.equal(iso("2026-09-26"), "2026-09-25T16:00:00.000Z"); assert.equal(iso("September 26th, 2026", "+00:00"), "2026-09-26T00:00:00.000Z");
});
const feed = (v: string, offset?: string) => parseFeedDate(v, offset)?.toISOString() ?? null;
test("a feed's publication time without a zone is in the source's offset on every host", () => {
  const zone = process.env.TZ;
  try {
    for (const tz of ["UTC", "Asia/Shanghai", "America/New_York", "Europe/Berlin"]) {
      process.env.TZ = tz;
      for (const [time, offset, expected] of [ ["2026-10-16 21:30:00", undefined, "2026-10-16T13:30:00.000Z"], ["2026-10-16T21:30:00", undefined, "2026-10-16T13:30:00.000Z"], ["Thu, 16 Oct 2026 21:30:00", undefined, "2026-10-16T13:30:00.000Z"], ["星期四, 16 Oct 2026 21:30:00", undefined, "2026-10-16T13:30:00.000Z"], ["Thu, 16 Oct 2026 21:30:00 +0800", undefined, "2026-10-16T13:30:00.000Z"], ["Thu, 16 Oct 2026 21:30:00 GMT", undefined, "2026-10-16T21:30:00.000Z"], ["2026-10-16T21:30:00.000+09:00", undefined, "2026-10-16T12:30:00.000Z"], ["2026年10月16日 21:30", undefined, "2026-10-16T13:30:00.000Z"], ["2026-10-16 21:30:00", "+00:00", "2026-10-16T21:30:00.000Z"], ["2026-10-16", undefined, "2026-10-15T16:00:00.000Z"], ["", undefined, null], ["unknown", undefined, null], ] as const) assert.equal(feed(time!, offset ?? undefined), expected, `${tz}: ${time}`);
      assert.equal(beijingDate(feed("2026-10-16 21:30:00")!), "2026-10-16", tz);
    }
  } finally { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone;
  }
});
test("a date that carries its zone keeps it", () => {
  assert.equal(iso("2026-09-26T10:00:00Z"), "2026-09-26T10:00:00.000Z"); assert.equal(iso("2026-09-26T10:00:00.000+09:00"), "2026-09-26T01:00:00.000Z"); assert.equal(iso("Sat, 26 Sep 2026 10:00:00 GMT"), "2026-09-26T10:00:00.000Z");
  assert.equal(iso("Sat, 26 Sep 2026 10:00:00 +0200", "-07:00"), "2026-09-26T08:00:00.000Z");
});
test("no date at all is null", () => { assert.equal(iso(""), null); assert.equal(iso("yesterday"), null); });
test("English wall-clock dates are not shifted by the host's daylight-saving gap", () => {
  const zone = process.env.TZ;
  try {
    for (const tz of ["UTC", "Asia/Shanghai", "America/New_York", "Europe/Berlin"]) {
      process.env.TZ = tz; assert.equal(iso("Mar 8, 2026 02:30", "+00:00"), "2026-03-08T02:30:00.000Z", tz); assert.equal(iso("8 March 2026 02:30:45", "+08:00"), "2026-03-07T18:30:45.000Z", tz);
      assert.equal(iso("March 29th, 2026 02:30", "+00:00"), "2026-03-29T02:30:00.000Z", tz); assert.equal(iso("29 Mar 2026 02:30", "-07:00"), "2026-03-29T09:30:00.000Z", tz);
      assert.equal(iso("Sep 26, 2026 10:00 PM"), "2026-09-26T14:00:00.000Z", tz); assert.equal(iso("Sep 26, 2026"), "2026-09-25T16:00:00.000Z", tz); assert.equal(iso("Feb 30, 2026 02:30", "+00:00"), null, tz);
      assert.equal(iso("Mar 8, 2026 25:30", "+00:00"), null, tz);
    }
  } finally { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone;
  }
});
test("English times with explicit zones retain their zone on every host", () => {
  const zone = process.env.TZ;
  try {
    for (const tz of ["UTC", "Asia/Shanghai", "America/New_York", "Europe/Berlin"]) {
      process.env.TZ = tz;
      for (const [time, expected] of [ ["Mar 8, 2026 02:30 GMT", "2026-03-08T02:30:00.000Z"], ["8 Mar 2026 02:30 +0200", "2026-03-08T00:30:00.000Z"], ["Mar 8, 2026 02:30 EST", "2026-03-08T07:30:00.000Z"], ["Mar 8, 2026 10:30 PM PDT", "2026-03-09T05:30:00.000Z"], ["March 8th, 2026 02:30 +0200", "2026-03-08T00:30:00.000Z"], ["Mar 8, 2026 25:30 GMT", null], ]) assert.equal(iso(time!, "+08:00"), expected, `${tz}: ${time}`);
    }
  } finally { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone;
  }
});
test("CST, which Chinese pages print for China time, is read in the source's offset", () => {
  assert.equal(iso("2026-09-26 10:00:00 CST"), "2026-09-26T02:00:00.000Z"); assert.equal(iso("Sep 26, 2026 10:00 PM CST"), "2026-09-26T14:00:00.000Z"); assert.equal(iso("2026-09-26 10:00 CST", "-06:00"), "2026-09-26T16:00:00.000Z");
});
test("a feed date with a Chinese month is read as its Gregorian month", () => {
  const zone = process.env.TZ;
  try {
    for (const tz of ["UTC", "Asia/Shanghai", "America/New_York", "Europe/Berlin"]) {
      process.env.TZ = tz; assert.equal(feed("星期五, 04 十二月 2026 14:54:00 +0800"), "2026-12-04T06:54:00.000Z", tz); assert.equal(feed("04 十二月 2026 14:54:00 +0800"), "2026-12-04T06:54:00.000Z", tz);
      assert.equal(feed("04 十二月 2026 14:54:00 +0000"), "2026-12-04T14:54:00.000Z", tz); assert.equal(feed("04 十二月 2026 14:54:00"), "2026-12-04T06:54:00.000Z", tz);
      assert.equal(feed("04 十二月 2026 14:54:00", "-07:00"), "2026-12-04T21:54:00.000Z", tz); assert.equal(feed("04 十二月 2026"), "2026-12-03T16:00:00.000Z", tz);
    }
  } finally { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone;
  }
});
test("every Chinese month name maps to its Gregorian month, without shadowing", () => {
  for (const [name, month] of [ ["一月", "01"], ["二月", "02"], ["三月", "03"], ["四月", "04"], ["五月", "05"], ["六月", "06"], ["七月", "07"], ["八月", "08"], ["九月", "09"], ["十月", "10"], ["十一月", "11"], ["十二月", "12"], ] as const) assert.equal(iso(`15 ${name} 2026`), `2026-${month}-14T16:00:00.000Z`, name);
  assert.equal(iso("15 正月 2026"), null); assert.equal(iso("15 腊月 2026"), null);
});
test("a Chinese-month date keeps the precision it printed", () => {
  const timed = readFeedDate("星期五, 04 十二月 2026 14:54:00 +0800"); assert.equal(timed.publishedAt?.toISOString(), "2026-12-04T06:54:00.000Z"); assert.equal(timed.publicationTime, "2026-12-04T06:54:00.000Z");
  const day = readPublicationDate("04 十二月 2026"); assert.equal(day.publishedAt?.toISOString(), "2026-12-03T16:00:00.000Z"); assert.equal(day.publicationTime, "2026-12-04");
});
test("an article page's publication time without a zone is the same moment across host zones", () => {
  const page = (time: string) => `<html><head><meta property="article:published_time" content="${time}"></head><body><article><h1>Release</h1><p>${"The model is available to every developer from today, at the same price as before. ".repeat(4)}</p></article></body></html>`;
  const zone = process.env.TZ;
  const read = (tz: string, time: string, offset?: string) => {
    process.env.TZ = tz; return readable(page(time), "https://example.org/post", offset)?.publishedAt?.toISOString() ?? null;
  };
  try {
    for (const tz of ["UTC", "Asia/Shanghai"]) {
      assert.equal(read(tz, "2026-09-26T10:00:00"), "2026-09-26T02:00:00.000Z", tz); assert.equal(read(tz, "2026-09-26T10:00:00", "+00:00"), "2026-09-26T10:00:00.000Z", tz);
      assert.equal(read(tz, "2026-09-26T10:00:00+09:00", "+00:00"), "2026-09-26T01:00:00.000Z", tz);
    }
    for (const tz of ["America/New_York", "Europe/Berlin"]) {
      assert.equal(read(tz, "Mar 8, 2026 02:30", "+00:00"), "2026-03-08T02:30:00.000Z", tz); assert.equal(read(tz, "Mar 29, 2026 02:30", "+00:00"), "2026-03-29T02:30:00.000Z", tz);
    }
  } finally { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone;
  }
});
});
// Real listing date labels can carry a Unix debugging tooltip, while detail rules can select a
// metadata element. Neither should hide the date the configured element actually supplies.
describe("source-date-elements", async () => {
  before(async () => {
  config.allowPrivateNetworkFetch = true;
  });
const html = `<html><head><meta name="date" content="2026-09-11T19:58:33Z"></head><body>` + `<article><a href="/post">A real article</a><span title="Unix: 1789171113866">Sep 11, 2026</span></article></body></html>`;
const server = http.createServer((_req, res) => { res.setHeader("content-type", "text/html"); res.end(html); }); await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`; const previousPrivateFetch = config.allowPrivateNetworkFetch; config.allowPrivateNetworkFetch = true;
after(async () => {
  config.allowPrivateNetworkFetch = previousPrivateFetch; await new Promise<void>((resolve) => server.close(() => resolve()));
});
test("a listing uses the visible date when its tooltip is not a publication date", () => {
  const items = fromHtml(html, base, { config: { url: base, itemSelector: "article", publishedAtSelector: "span[title^='Unix:']", publishedAtUtcOffset: "+00:00" } } as never);
  assert.equal(items[0]!.publishedAt?.toISOString(), "2026-09-11T00:00:00.000Z");
});
test("a detail date selector reads meta content and an invalid tooltip does not mask visible text", async () => {
  for (const [publishedAtSelector, expected] of [["meta[name='date']", "2026-09-11T19:58:33.000Z"], ["span", "2026-09-11T00:00:00.000Z"]]) {
    const item = await fetchDetail(base + "/post", { config: { detail: { publishedAtSelector, publishedAtAuthoritative: true, publishedAtUtcOffset: "+00:00" } } } as never, { date: true, title: false, summary: false });
    assert.equal(item.publishedAt?.toISOString(), expected);
  }
});
});
// An onboarding boundary must remain an exact instant on every host; malformed or rounded-over
// dates must be refused before a source could accidentally collect and analyse its whole archive.
describe("source-config-dates", async () => {
test("ordinary listing sources accept an exact UTC publication boundary", () => {
  for (const kind of ["rss", "web_list", "json_list"] as const) {
    for (const publishedAfter of ["2026-09-28T00:00:00.000Z", "2026-09-28T00:00:00Z", "2024-02-29T23:59:59.999Z"]) {
      assert.deepEqual(unsupportedConfig(kind, { publishedAfter }), []);
    }
  }
});
test("a publication boundary rejects missing zones, incomplete and impossible dates, and non-string values", () => {
  for (const publishedAfter of ["2026-09-28", "2026-09-28T00:00:00", "September 28, 2026", "2026-02-30T00:00:00Z", "2026-09-28T24:00:00Z", "2026-13-01T00:00:00Z", "", null, 1790553600000]) {
    assert.deepEqual(unsupportedConfig("web_list", { publishedAfter }), ["publishedAfter"], String(publishedAfter));
  }
});
test("channels that do not apply the publication boundary refuse it instead of ignoring it", () => {
  for (const kind of ["x_search", "mp_account", "external"] as const) {
    assert.deepEqual(unsupportedConfig(kind, { publishedAfter: "2026-09-28T00:00:00Z" }), ["publishedAfter"]);
  }
});
});
