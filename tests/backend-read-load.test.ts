// AI生成
// Read load: cold reads and cached rankings.
import assert from "node:assert/strict";
import { after, describe, test } from "node:test";
import { closeDb as closeDbReal, sql } from "@aihot/backend/db";
import { latestHotRanking } from "@aihot/backend/publication/hot";
import { loadSiteStats } from "@aihot/backend/site/stats";
const closeDb = async (): Promise<void> => {}; // the shared pool closes once at the end of this file
describe("backend-read-load", async () => {
after(closeDb);
test('a cold read that finds nothing yet does not stick: later reads see the first published ranking', async () => {
  await sql`INSERT INTO sources (id, name, kind, participation_mode, enabled) VALUES
    ('editorial', 'Editorial', 'rss', 'editorial', true),
    ('signal', 'Signal', 'x_search', 'hot_signal', true),
    ('disabled', 'Disabled', 'rss', 'editorial', false)`;
  const stats = await loadSiteStats(); assert.deepEqual([stats.sources, stats.sourceKinds], [2, { rss: 1, x_search: 1 }]); assert.equal(await latestHotRanking(), null);
  const [published] = await sql`INSERT INTO hot_rankings (computed_at, rule_version, entries, published)
    VALUES (now(), 'test', '[]', true) RETURNING id`;
  assert.equal((await latestHotRanking())?.id, published!.id);
});
});
after(async () => { const queue = await import("@aihot/backend/jobs/queue"); const db = await import("@aihot/backend/db"); await queue.stopBoss(); await db.closeDb(); });
