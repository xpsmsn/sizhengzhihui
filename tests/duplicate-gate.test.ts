// AI生成
// 精选入选重复闸门的集成测试：同正文不同标题的转载，在发布时确定性地并入已入选事件的 fact，
// 不另起席位；不同正文的独立内容不被错误合并。
import { tag } from "./setup.ts";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { sql } from "@aihot/backend/db";
import { upsertMaterial } from "@aihot/backend/content/materials";
import { publishArticle } from "@aihot/backend/publication/publish";
import { computeFingerprint } from "@aihot/backend/lib/fingerprint";
import { loadHot } from "@aihot/backend/publication/stories";

describe("duplicate admission gate", async () => {
  const T = tag();
  const SOURCE = `dupgate-${T}`;
  const BODY = `这是用于测试重复闸门的完整正文内容思政工作要紧紧抓在手上-${T}。`.repeat(20);
  before(async () => {
    await sql`INSERT INTO sources (id, name, kind, tier, participation_mode, next_fetch_at)
              VALUES (${SOURCE}, 'dup gate source', 'rss', 'T1', 'editorial', '2100-01-01')`;
  });
  let n = 0;
  /** 建一篇带真实指纹、分组完成、尚未挂 fact 的文章。 */
  async function makeArticle(title: string, body: string): Promise<string> {
    n += 1;
    const { articleId } = await upsertMaterial({
      sourceId: SOURCE, url: `https://example.com/${T}-${n}`, title,
      bodyText: body, bodyHtml: `<p>${body}</p>`, bodyStatus: "ok",
      via: "fetch", publishedAt: new Date(),
    });
    await sql`INSERT INTO analyses (article_id, input_revision, origin, relevance, title_zh, summary_zh, score, selected)
              VALUES (${articleId}, 1, 'rule', 'pass', ${title}, ${`摘要-${n}-${T}`}, 88, true)`;
    const fp = computeFingerprint({ bodyText: body, title, summary: `摘要-${n}-${T}` });
    await sql`UPDATE articles SET
                body_fingerprint = ${fp.bodyFingerprint},
                body_minhash = ${fp.bodyMinhash}::int[],
                fingerprint_kind = ${fp.fingerprintKind},
                grouping_status = 'complete'
              WHERE id = ${articleId}`;
    return articleId;
  }
  /** 给文章建 story + fact 并关联为 primary。 */
  async function attachFact(articleId: string) {
    const [story] = await sql<{ id: number }[]>`
      INSERT INTO stories (public_id, title, first_report_at, latest_at)
      VALUES (${randomUUID()}, ${`事件-${T}`}, now(), now()) RETURNING id`;
    const [fact] = await sql<{ id: number }[]>`
      INSERT INTO facts (public_id, story_id, title)
      VALUES (${`fact-${randomUUID()}`}, ${story!.id}, ${`事实-${T}`}) RETURNING id`;
    await sql`INSERT INTO fact_articles (fact_id, article_id, role)
              VALUES (${fact!.id}, ${articleId}, 'primary')`;
    return { storyId: story!.id, factId: fact!.id };
  }
  const released = () => ({ releasedAt: new Date(Date.now() - 60_000) });

  test("same body, different title: the reprint joins the existing fact and takes no separate seat", async () => {
    const first = await makeArticle("原始报道的标题", BODY);
    const { factId } = await attachFact(first);
    await publishArticle(first, released());

    const reprint = await makeArticle("媒体改写后的完全不同标题", BODY);
    await publishArticle(reprint, released());

    const links = await sql`SELECT fact_id, role FROM fact_articles WHERE article_id = ${reprint}`;
    assert.equal(links.length, 1, "转载被关联到一个 fact");
    assert.equal(links[0]!.fact_id, factId);
    assert.equal(links[0]!.role, "report");

    const hot = await loadHot();
    assert.equal(hot.entries.length, 1, "近期关注只出现一个事件席位");
    const seats = await sql`SELECT article_id, seat FROM publications WHERE fact_id = ${factId}`;
    assert.equal(seats.length, 2);
    assert.equal(seats.filter((s) => s.seat).length, 1, "只有代表文章占席，转载不占独立席位");
  });

  test("a different body is not merged and keeps its own seat", async () => {
    const first = await makeArticle("独立事件甲的标题", BODY);
    const { factId } = await attachFact(first);
    await publishArticle(first, released());

    const otherBody = `这是一篇完全不同的正文内容讨论另一个独立话题-${T}。`.repeat(20);
    const other = await makeArticle("独立事件乙的标题", otherBody);
    await publishArticle(other, released());

    const links = await sql`SELECT fact_id FROM fact_articles
                            WHERE article_id = ${other} AND role IN ('primary', 'report')`;
    assert.equal(links.length, 0, "不同正文不被并入已有 fact");

    const hot = await loadHot();
    assert.equal(hot.entries.length, 2, "独立内容各自占席");
    assert.equal((await sql`SELECT count(*)::int AS n FROM fact_articles WHERE fact_id = ${factId}`)[0]!.n, 1);
  });

  after(async () => {
    const queue = await import("@aihot/backend/jobs/queue");
    const db = await import("@aihot/backend/db");
    await queue.stopBoss();
    await db.closeDb();
  });
});
