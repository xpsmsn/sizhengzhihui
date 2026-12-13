// AI生成
// 政策解读的事件聚合（纯函数，不碰数据库）：同一份文件、同一发声主体的多条解读收成一件事。
import assert from "node:assert/strict";
import { test } from "node:test";
import type { InsightView } from "@aihot/contracts/site";
import { clusterInsights, insightAngle } from "../app/lib/insight-clusters.ts";

let seq = 0;
const insight = (title: string, score = 82, sourceName = "教育部", topic: string | null = null): InsightView => ({
  articleId: `a${++seq}`,
  title,
  sourceName,
  score,
  tldr: "摘要",
  background: "背景",
  pointCount: 3,
  tags: [],
  topic,
  generatedAt: "2026-12-13T00:00:00.000Z",
});

test("空列表不产生任何事件", () => {
  assert.deepEqual(clusterInsights([]), []);
});

test("同一份文件的不同渠道稿归为一件事，取分数最高者为代表", () => {
  const clusters = clusterInsights([
    insight("中办、国办印发《关于深入推进基础教育高质量发展的意见》", 90, "中国政府网"),
    insight("中办、国办印发《关于深入推进基础教育高质量发展的意见》", 84, "教育部"),
    insight("教育部解读《关于深入推进基础教育高质量发展的意见》", 82, "中国教育在线"),
  ]);
  assert.equal(clusters.length, 1);
  assert.equal(clusters[0]!.lead.score, 90);
  assert.equal(clusters[0]!.others.length, 2);
  assert.equal(clusters[0]!.sourceCount, 3);
  assert.equal(clusters[0]!.title, "《关于深入推进基础教育高质量发展的意见》");
});

test("同一发声主体谈同一领域，措辞不同也归为一件事", () => {
  const clusters = clusterInsights([
    insight("教育部党组书记、部长怀进鹏接受人民日报采访：以高质量党建引领教育事业高质量发展"),
    insight("教育部党组书记、部长怀进鹏在《求是》撰文：全面加强学校党建工作", 84),
    insight("怀进鹏：全面加强学校党建工作"),
  ]);
  assert.equal(clusters.length, 1);
  assert.equal(clusters[0]!.others.length, 2);
  assert.equal(clusters[0]!.lead.score, 84, "同分时取评分更高者");
});

test("不同领域的两件事不合并", () => {
  const clusters = clusterInsights([
    insight("习近平对国有企业党的建设工作作出重要指示强调持之以恒推进全面从严治党"),
    insight("中办、国办印发《关于深入推进基础教育高质量发展的意见》"),
  ]);
  assert.equal(clusters.length, 2);
});

test("不同事件即使都提「讲话」也不会被误并", () => {
  const clusters = clusterInsights([
    insight("习近平在纪念孙中山先生诞辰160周年大会上的讲话"),
    insight("武昌理工学院师生学习习近平总书记在纪念中国工农红军长征胜利90周年大会上的重要讲话精神"),
  ]);
  assert.equal(clusters.length, 2, "孙中山与长征是两件事，不能因措辞相近合并");
});

test("单条事件保留原标题，不做公共子串截断", () => {
  const only = "教育部印发通知部署2027届全国普通高校毕业生就业工作";
  const clusters = clusterInsights([insight(only)]);
  assert.equal(clusters[0]!.title, only);
  assert.equal(clusters[0]!.others.length, 0);
});

test("事件按各自最早出现的顺序排列，不因合并而跳到最前", () => {
  const a = insight("中办、国办印发《关于深入推进基础教育高质量发展的意见》", 90);
  const b = insight("教育部印发通知部署2027届全国普通高校毕业生就业工作", 82);
  const c = insight("教育部解读《关于深入推进基础教育高质量发展的意见》", 82);
  const clusters = clusterInsights([a, b, c]);
  assert.deepEqual(clusters.map((x) => x.lead.articleId), [a.articleId, b.articleId]);
});

test("角度按标题判定：原文、官方解读、评论、学习动态、报道", () => {
  assert.equal(insightAngle(insight("中共中央关于持之以恒推进全面从严治党若干重大问题的决定")), "原文");
  assert.equal(insightAngle(insight("教育部解读《关于深入推进基础教育高质量发展的意见》")), "官方解读");
  assert.equal(insightAngle(insight("高校思政课改革观察")), "评论");
  assert.equal(insightAngle(insight("武昌理工学院师生学习重要讲话精神")), "学习动态");
  assert.equal(insightAngle(insight("怀进鹏谈全面加强学校党建工作")), "报道");
});
