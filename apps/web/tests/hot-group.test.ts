// AI生成
// 近期关注的分组规则（纯函数，不碰数据库）：头条独占一版，其余按站内主题分块。
import assert from "node:assert/strict";
import { test } from "node:test";
import type { HotEntryView, TopicLink } from "@aihot/contracts/site";
import { groupHot } from "../app/features/hot/group.ts";

const A: TopicLink = { slug: "a", name: "甲议题" };
const B: TopicLink = { slug: "b", name: "乙议题" };
const entry = (rank: number, topic: TopicLink | null): HotEntryView => ({
  rank, story: { publicId: "p" + rank, title: "标题" + rank }, heat: 100 - rank,
  trend: "unknown", trendPct: null, badges: [], participantCount: 0, sourceCount: 1,
  sourceNames: ["教育部"], participants: [], spark: [], summary: null, latest: null,
  cover: null, reportCount: 1, itemId: "i" + rank, topic,
});

test("空榜单不产生任何版面", () => {
  assert.deepEqual(groupHot([]), { lead: null, sections: [], topicCount: 0 });
});

test("只有一条时只有头条，索引一行", () => {
  const l = groupHot([entry(1, A)]);
  assert.equal(l.lead?.rank, 1);
  assert.equal(l.topicCount, 1);
  assert.equal(l.sections[0]!.lead, true);
  assert.equal(l.sections[0]!.count, 1);
  assert.deepEqual(l.sections[0]!.entries, [], "头条不重复出现在块里");
});

test("全部同一议题：一个块，索引一行", () => {
  const l = groupHot([entry(1, A), entry(2, A), entry(3, A)]);
  assert.equal(l.topicCount, 1);
  assert.equal(l.sections[0]!.count, 3);
  assert.deepEqual(l.sections[0]!.entries.map((e) => e.rank), [2, 3]);
});

test("头条独有的议题占索引首行但不生成块", () => {
  const l = groupHot([entry(1, A), entry(2, B), entry(3, B)]);
  assert.equal(l.topicCount, 2);
  assert.equal(l.sections[0]!.lead, true);
  assert.deepEqual(l.sections[0]!.entries, [], "议题甲只有头条");
  assert.equal(l.sections[1]!.topic?.slug, "b");
  assert.deepEqual(l.sections[1]!.entries.map((e) => e.rank), [2, 3]);
});

test("没有主题的条目归入「其他要闻」且排最后", () => {
  const l = groupHot([entry(1, A), entry(2, null), entry(3, B), entry(4, null)]);
  assert.equal(l.topicCount, 3);
  const last = l.sections.at(-1)!;
  assert.equal(last.topic, null);
  assert.deepEqual(last.entries.map((e) => e.rank), [2, 4]);
});

test("「其他要闻」即使分数更高也排最后，其余块按块内最高 rank", () => {
  const l = groupHot([entry(1, A), entry(2, null), entry(3, B), entry(4, null), entry(5, A)]);
  assert.deepEqual(l.sections.map((s) => s.topic?.slug ?? null), ["a", "b", null]);
  assert.deepEqual(l.sections[1]!.entries.map((e) => e.rank), [3]);
  assert.deepEqual(l.sections[2]!.entries.map((e) => e.rank), [2, 4]);
});

test("块内按 rank 升序，编号从 01 起连续", () => {
  const l = groupHot([entry(1, A), entry(3, B), entry(2, B)]);
  assert.deepEqual(l.sections.map((s) => s.no), [1, 2]);
  assert.deepEqual(l.sections[1]!.entries.map((e) => e.rank), [2, 3]);
});

test("同名不同主题的条目不会混进同一个块", () => {
  const l = groupHot([entry(1, A), entry(2, B), entry(3, A)]);
  assert.deepEqual(l.sections.map((s) => s.topic?.slug), ["a", "b"]);
  assert.deepEqual(l.sections[1]!.entries.map((e) => e.rank), [2]);
});
