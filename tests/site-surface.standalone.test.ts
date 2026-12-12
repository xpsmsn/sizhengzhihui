// AI生成
// Site surface: rejected public methods, collection health and recent-focus merging.
import assert from "node:assert/strict";
import { after, describe, test } from "node:test";
import { type InjectOptions } from "fastify";
import { buildApp } from "../apps/api/src/app.ts";
import { isOverdue, NEVER_RAN_MS, OVERDUE_LATE_MS, overdueSources, type SourceScheduleRow } from "../packages/backend/src/sources/schedules.ts";
import { documentKeys } from "../packages/backend/src/lib/text.ts";
import { mergeFocusSeats, type FocusSeat } from "../packages/backend/src/publication/hot.ts";
// Rejected public methods have one protocol response, even when their body cannot be parsed.
// Failure modes: body parsing masks 405, CORS is missing on the error, and TRACE falls into 404.
describe("public-methods", async () => {
const app = await buildApp(); after(() => app.close());
test("public read-only endpoints reject methods before interpreting their bodies", async () => {
  for (const url of ["/api/v1", "/api/v1/items", "/openapi-v1.json"]) {
    for (const method of ["POST", "PUT", "PATCH", "DELETE", "TRACE"] as const) {
      for (const contentType of ["application/json", "application/octet-stream"]) {
        const res = await app.inject({ method: method as InjectOptions["method"], url, headers: { "content-type": contentType }, payload: "{" }); assert.equal(res.statusCode, 405, `${method} ${url} ${contentType}`);
        assert.equal(res.json().code, "method_not_allowed"); assert.equal(res.headers["access-control-allow-origin"], "*"); assert.equal(res.headers.allow, "GET, HEAD, OPTIONS"); assert.equal(res.headers["cache-control"], "no-store");
      }
    }
  }
});
});
// 漏采判定的独立测试（无数据库）。
describe("collection-health", async () => {
const NOW = Date.parse("2026-12-08T12:00:00+08:00");
const row = (patch: Partial<SourceScheduleRow>): SourceScheduleRow => ({
  id: "s1", name: "测试源", participation_mode: "editorial", interval_minutes: 30, next_fetch_at: null, last_fetch_at: null, last_ok_at: null, created_at: new Date(NOW - 86400_000), fail_count: 0, last_error: null, ...patch, });
test("到点超过 30 分钟没跑 = 漏采", () => { assert.equal(isOverdue(row({ next_fetch_at: new Date(NOW - OVERDUE_LATE_MS - 1) }), NOW), true); assert.equal(isOverdue(row({ next_fetch_at: new Date(NOW - OVERDUE_LATE_MS + 60_000) }), NOW), false); });
test("计划时间还没到（含失败退避）不算漏采", () => { assert.equal(isOverdue(row({ next_fetch_at: new Date(NOW + 3600_000), last_fetch_at: new Date(NOW - 3600_000), fail_count: 3 }), NOW), false); });
test("在采集窗口内（刚入队的 10 分钟宽限）不算漏采", () => { assert.equal(isOverdue(row({ next_fetch_at: new Date(NOW - 5 * 60_000), last_fetch_at: new Date(NOW - 20 * 60_000) }), NOW), false); });
test("从没跑过的新信源：两小时后才算漏采", () => {
  assert.equal(isOverdue(row({ next_fetch_at: null, last_fetch_at: null, created_at: new Date(NOW - NEVER_RAN_MS - 1) }), NOW), true);
  assert.equal(isOverdue(row({ next_fetch_at: null, last_fetch_at: null, created_at: new Date(NOW - NEVER_RAN_MS + 60_000) }), NOW), false);
  assert.equal(isOverdue(row({ next_fetch_at: new Date(NOW), last_fetch_at: null, created_at: new Date(NOW - 86400_000) }), NOW), false);
});
test("overdueSources 按晚点毫秒给出名单", () => {
  const rows = [ row({ id: "a", next_fetch_at: new Date(NOW - 40 * 60_000) }), row({ id: "b", next_fetch_at: new Date(NOW + 60_000) }), ]; const late = overdueSources(rows, NOW); assert.equal(late.length, 1); assert.equal(late[0]!.id, "a");
  assert.equal(late[0]!.lateMs, 40 * 60_000);
});
});
// The recent-focus merge (publication/recent-focus.ts): one seat per event even when grouping left
// a duplicate outside its story. The live case: the same policy-file report twice (one seated by
describe("recent-focus-merge", async () => {
const at = (iso: string) => new Date(iso);
function seat(over: Partial<FocusSeat>): FocusSeat {
  const base: FocusSeat = {
    article_id: "a", title: "", summary: null, score: 50, source_name: "某来源", url: "https://e", timeline_at: at("2026-12-05T00:00:00Z"), story_id: null, story_public_id: null, fact_id: null, mentioned_story_ids: [], source_names: ["某来源"], report_ids: [], };
  const s = { ...base, ...over }; if (!over.report_ids) s.report_ids = [`rep-${s.article_id}`]; return s;
}
test("documentKeys reads file names and document numbers, ignoring spacing", () => { assert.deepEqual( documentKeys("中办、国办印发《 关于深入推进基础教育高质量发展的意见 》", "教就业〔2026〕4号发布"), ["关于深入推进基础教育高质量发展的意见", "教就业〔2026〕4号"], ); });
test("the live duplicate shape merges to one seat, a different event stays apart", () => {
  const rows = mergeFocusSeats([ seat({ article_id: "xnd8", title: "中办、国办印发《关于深入推进基础教育高质量发展的意见》", score: 90, story_id: 296, story_public_id: "s296", fact_id: 308, source_names: ["中国政府网·推送信息", "教育部·工作动态"], report_ids: ["xnd8", "y11xw"] }), seat({ article_id: "l70k", title: "中办、国办印发《关于深入推进基础教育高质量发展的意见》", score: 84, source_name: "教育部·媒体聚焦", source_names: ["教育部·媒体聚焦"], timeline_at: at("2026-12-06T00:00:00Z") }), seat({ article_id: "nmtc", title: "中办国办印发《关于深入推进基础教育高质量发展的意见》，教育部部署特殊教育优质融合发展", score: 67, mentioned_story_ids: [296], source_name: "教育部·媒体聚焦", source_names: ["教育部·媒体聚焦"] }), seat({ article_id: "xybx", title: "教育部解读《关于深入推进基础教育高质量发展的意见》", score: 82, source_name: "中国教育在线·资讯", source_names: ["中国教育在线·资讯"] }), seat({ article_id: "zyjy", title: "教育部部署2026年职业教育活动周", score: 76, story_id: 300, story_public_id: "s300", fact_id: 310, source_name: "教育部·工作动态", source_names: ["教育部·工作动态"] }), ]);
  assert.equal(rows.length, 2); const [first, second] = rows; assert.equal(first.article_id, "xnd8"); assert.equal(first.story_public_id, "s296"); assert.equal(first.score, 90); assert.equal(first.report_count, 5);
  assert.deepEqual(first.source_names, ["中国政府网·推送信息", "教育部·工作动态", "教育部·媒体聚焦", "中国教育在线·资讯"]); assert.equal(first.source_count, 4); assert.equal(second.article_id, "zyjy");
});
test("a roundup naming two documents joins one event and never chains two, best score first", () => {
  const hubFirst = mergeFocusSeats([ seat({ article_id: "roundup", title: "《文件甲》《文件乙》政策综述", score: 90 }), seat({ article_id: "ea", title: "《文件甲》印发", score: 80, story_id: 1, story_public_id: "s1", fact_id: 11 }), seat({ article_id: "eb", title: "《文件乙》印发", score: 70, story_id: 2, story_public_id: "s2", fact_id: 22 }), ]);
  assert.equal(hubFirst.length, 2); assert.deepEqual(hubFirst.map((r) => r.story_public_id), ["s1", "s2"]); assert.equal(hubFirst[0]!.report_count, 2, "the roundup went to the better-scoring event only");
  assert.equal(hubFirst[1]!.report_count, 1);
  const hubLast = mergeFocusSeats([ seat({ article_id: "ea", title: "《文件甲》印发", score: 80, story_id: 1, story_public_id: "s1", fact_id: 11 }), seat({ article_id: "eb", title: "《文件乙》印发", score: 70, story_id: 2, story_public_id: "s2", fact_id: 22 }), seat({ article_id: "roundup", title: "《文件甲》《文件乙》政策综述", score: 60 }), ]);
  assert.equal(hubLast.length, 2); assert.deepEqual(hubLast.map((r) => r.story_public_id), ["s1", "s2"]);
});
test("a roundup mentioning two stories joins one event and never chains them", () => {
  const seats = [ seat({ article_id: "ev1", title: "某校召开思政课建设推进会", score: 80, story_id: 1, story_public_id: "s1", fact_id: 11 }), seat({ article_id: "ev2", title: "某院开展辅导员素质能力培训", score: 70, story_id: 2, story_public_id: "s2", fact_id: 22 }), seat({ article_id: "roundup", title: "本周高校思政工作要点综述", score: 60, mentioned_story_ids: [1, 2] }), ];
  for (const input of [seats, [...seats].reverse()]) {
    const rows = mergeFocusSeats(input); assert.deepEqual(rows.map((r) => r.story_public_id).sort(), ["s1", "s2"], "两个事件各占一席"); assert.equal(rows.reduce((n, r) => n + r.report_count, 0), 3, "综述归入其中一席");
  }
});
test("a mention without a story is no identity: story:null never merges two lone reports", () => {
  const rows = mergeFocusSeats([ seat({ article_id: "m1", title: "某地开展思政课集体备课活动纪实", mentioned_story_ids: [null as never] }), seat({ article_id: "m2", title: "某校举办辅导员素质能力大赛决赛", mentioned_story_ids: [null as never] }), ]);
  assert.equal(rows.length, 2);
});
test("report_count counts distinct articles across the merged seats", () => {
  const rows = mergeFocusSeats([ seat({ article_id: "sa", title: "《文件丙》印发", score: 90, story_id: 5, story_public_id: "s5", fact_id: 51, report_ids: ["x", "y"] }), seat({ article_id: "sb", title: "《文件丙》印发综述", score: 80, story_id: null, fact_id: 51, report_ids: ["y", "z"] }), ]);
  assert.equal(rows.length, 1); assert.equal(rows[0]!.report_count, 3, "shared article y counts once");
});
test("near-duplicate titles without a document key merge; province and year editions never do", () => {
  const merged = mergeFocusSeats([ seat({ article_id: "ra", title: "人力资源社会保障部办公厅、教育部办公厅联合印发通知加强高校毕业生求职安全教育", score: 70 }), seat({ article_id: "rb", title: "人力资源社会保障部、教育部联合印发通知加强高校毕业生求职安全教育", score: 68 }), ]); assert.equal(merged.length, 1);
  assert.equal(merged[0]!.report_count, 2);
  const kept = mergeFocusSeats([ seat({ article_id: "hb", title: "湖北省印发全民国防教育十五五规划实施方案", score: 70 }), seat({ article_id: "hn", title: "湖南省印发全民国防教育十五五规划实施方案", score: 68 }), seat({ article_id: "e27", title: "教育部部署2027届全国普通高校毕业生就业工作", score: 66 }), seat({ article_id: "e28", title: "教育部部署2028届全国普通高校毕业生就业工作", score: 64 }), ]);
  assert.equal(kept.length, 4);
  const editions = mergeFocusSeats([ seat({ article_id: "hb2", title: "省教育厅办公室关于做好2027届普通高校毕业生就业创业工作的通知（湖北省）", score: 70 }), seat({ article_id: "hn2", title: "省教育厅办公室关于做好2027届普通高校毕业生就业创业工作的通知（湖南省）", score: 68 }), ]);
  assert.equal(editions.length, 2, "省版各占一席");
});
test("lone reports without a shared key stay separate seats", () => {
  const rows = mergeFocusSeats([ seat({ article_id: "x", title: "某地开展思政课集体备课", score: 70 }), seat({ article_id: "y", title: "某校举办辅导员素质能力大赛", score: 70 }), ]); assert.equal(rows.length, 2);
});
});
