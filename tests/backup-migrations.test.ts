// AI生成
// Backup/restore, migrations and schedule retirement (pg-boss + PostgreSQL).
import { tag } from "./setup.ts";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, beforeEach, describe, test } from "node:test";
import { promisify } from "node:util";
import sharp from "sharp";
import { config } from "@aihot/backend/config";
import { closeDb as closeDbReal, sql } from "@aihot/backend/db";
import { runBackup } from "@aihot/backend/operations/backup";
import { submitFeedback } from "@aihot/backend/operations/feedback";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import postgres from "postgres";
import { runMigrations } from "../scripts/migrate.ts";
import { getBoss } from "@aihot/backend/jobs/queue";
import { installModules } from "@aihot/backend/modules";
import { registerSchedules } from "../apps/worker/src/schedules.ts";
const closeDb = async (): Promise<void> => {}; // the shared pool closes once at the end of this file
const __noopAsync = async (): Promise<void> => {};
// Backups restore: a real database dump and file archive (uploads and feedback screenshots) are
// unpacked and read back; the object store is a stand-in inside this process. A missing uploads directory
describe("backup", async () => {
const run = promisify(execFile); const T = tag(); const originalDataDir = config.dataDir; const originalFetch = globalThis.fetch;
const env = {
  DB_BACKUP_STORE_SECRET_ID: "test-backup-id", DB_BACKUP_STORE_SECRET_KEY: "test-backup-key", DB_BACKUP_STORE_BUCKET: "test-bucket", DB_BACKUP_STORE_REGION: "test-region", DB_BACKUP_STORE_DOMAIN: "backup.invalid", FEISHU_INTERNAL_ENABLED: "false", };
const originalEnv = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]])); Object.assign(process.env, env); const roots: string[] = []; const databases = new Set<string>(); const objects = new Map<string, Buffer>();
const PNG = await sharp({ create: { width: 4, height: 4, channels: 3, background: "#808080" } }).png().toBuffer(); const NOW = new Date("2026-11-01T04:00:00Z"); const stem = sql.options.database.toLowerCase().replace(/[^a-z0-9]+/g, "-");
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(input instanceof Request ? input.url : String(input)); assert.equal(url.origin, "https://backup.invalid", "the backup fixture must not contact any real service"); const chunks: Buffer[] = [];
  for await (const chunk of init!.body as unknown as AsyncIterable<Uint8Array>) chunks.push(Buffer.from(chunk)); objects.set(url.pathname.slice(1), Buffer.concat(chunks)); return new Response(null, { status: 200 });
}) as typeof fetch;
beforeEach(async () => {
  config.dataDir = await mkdtemp(path.join(tmpdir(), "aihot-backup-files-")); roots.push(config.dataDir); objects.clear();
});
after(async () => {
  globalThis.fetch = originalFetch; config.dataDir = originalDataDir;
  for (const [key, value] of Object.entries(originalEnv)) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
  for (const name of databases) await sql.unsafe(`DROP DATABASE "${name}" WITH (FORCE)`); await __noopAsync(); for (const root of roots) await rm(root, { recursive: true, force: true });
});
async function extractSavedFiles() {
  const destination = await mkdtemp(path.join(tmpdir(), "aihot-backup-restored-")); roots.push(destination); const archive = objects.get(`daily/${stem}-files-202611010400.tar.gz`);
  assert.ok(archive, "backup must supply the real file archive"); const archivePath = path.join(destination, "files.tar.gz"); await writeFile(archivePath, archive); const data = path.join(destination, "data"); await mkdir(data);
  await run("tar", ["-xzf", archivePath, "-C", data]); return { destination, data };
}
test("a real paired restore opens a feedback screenshot when forwarding is disabled and uploads are absent", async () => {
  const content = `Fictional backup feedback ${T}`; const { id } = await submitFeedback({ content, screenshot: { mime: "image/png", data: PNG }, ip: "203.0.113.220", userAgent: `test-${T}` });
  const [before] = await sql`SELECT screenshot_key, forward_error FROM feedback WHERE id = ${id}`; assert.match(before!.screenshot_key, /^local:/); assert.equal(before!.forward_error, "pending"); const externalKey = `feishu:synthetic-${T}`;
  const [external] = await sql<{ id: number }[]>`INSERT INTO feedback (content, source_hash, screenshot_key) VALUES ('Fictional external reference', ${`external:${T}`}, ${externalKey}) RETURNING id`; const summary = await runBackup(NOW);
  assert.equal(summary.uploaded, true); const { destination, data } = await extractSavedFiles(); const dump = objects.get(`daily/${stem}-202611010400.dump`); assert.ok(dump, "backup must supply the real database dump");
  const dumpPath = path.join(destination, "database.dump"); await writeFile(dumpPath, dump); const name = `${new URL(config.databaseUrl).pathname.slice(1)}_restore_test`; assert.match(name, /^[a-z0-9_]+_test$/);
  await sql.unsafe(`CREATE DATABASE "${name}"`); databases.add(name); const restoredUrl = new URL(config.databaseUrl); restoredUrl.pathname = `/${name}`;
  await run("pg_restore", ["--exit-on-error", "--no-owner", "--dbname", restoredUrl.href, dumpPath], { maxBuffer: 16 * 1024 * 1024 });
  await run(process.execPath, ["--input-type=module", "--eval", `
    import assert from "node:assert/strict";
    import { existsSync } from "node:fs";
    import { readFile } from "node:fs/promises";
    import { feedbackScreenshot } from "@aihot/backend/admin/settings";
    import { closeDb, sql } from "@aihot/backend/db";
    try {
      const [row] = await sql\`SELECT content, screenshot_key FROM feedback WHERE id = \${Number(process.env.RESTORED_ID)}\`;
      assert.equal(row.content, process.env.RESTORED_CONTENT);
      assert.equal(row.screenshot_key, process.env.RESTORED_KEY);
      const [external] = await sql\`SELECT screenshot_key FROM feedback WHERE id = \${Number(process.env.RESTORED_EXTERNAL_ID)}\`;
      assert.equal(external.screenshot_key, process.env.RESTORED_EXTERNAL_KEY);
      assert.equal(await feedbackScreenshot(Number(process.env.RESTORED_EXTERNAL_ID)), null);
      const file = await feedbackScreenshot(Number(process.env.RESTORED_ID));
      assert.ok(file && existsSync(file), "restored local feedback screenshot must exist");
      assert.deepEqual(await readFile(file), Buffer.from(process.env.RESTORED_BYTES, "base64"));
    } finally { await closeDb(); }
  `], { cwd: path.resolve(import.meta.dirname, ".."), env: { ...process.env, DATABASE_URL: restoredUrl.href, AIHOT_DATA_DIR: data, RESTORED_ID: String(id), RESTORED_CONTENT: content, RESTORED_KEY: before!.screenshot_key, RESTORED_BYTES: PNG.toString("base64"), RESTORED_EXTERNAL_ID: String(external!.id), RESTORED_EXTERNAL_KEY: externalKey } });
});
async function save(relative: string, data = PNG) {
  const file = path.join(config.dataDir, relative); await mkdir(path.dirname(file), { recursive: true }); await writeFile(file, data);
}
test("both attachment roots restore nested paths and bytes, without caches or previous backups", async () => {
  const upload = Buffer.from("fictional uploaded file"); await save("uploads/nested/user-file.bin", upload); await save("feedback-screenshots/local.png");
  for (const dir of ["imgcache", "ogcache", "backups"]) await save(`${dir}/excluded.bin`, Buffer.from("not an attachment")); const summary = await runBackup(NOW); assert.equal(summary.uploaded, true);
  const { data } = await extractSavedFiles(); assert.deepEqual((await readdir(data)).sort(), ["feedback-screenshots", "uploads"]); assert.deepEqual(await readFile(path.join(data, "uploads/nested/user-file.bin")), upload);
  assert.deepEqual(await readFile(path.join(data, "feedback-screenshots/local.png")), PNG);
  assert.deepEqual([...objects.keys()].sort(), ["daily", "weekly", "monthly"].flatMap(prefix => [`${prefix}/${stem}-202611010400.dump`, `${prefix}/${stem}-files-202611010400.tar.gz`]).sort());
  for (const object of summary.objects) assert.equal(object.sha256, createHash("sha256").update(objects.get(object.key)!).digest("hex"));
});
for (const dirs of [[], ["uploads", "feedback-screenshots"]]) {
  test(`missing/empty roots produce an extractable archive: ${dirs.join("+") || "neither"}`, async () => {
    for (const dir of dirs) await mkdir(path.join(config.dataDir, dir)); const summary = await runBackup(NOW); assert.equal(summary.uploaded, true); const { data } = await extractSavedFiles();
    assert.deepEqual((await readdir(data)).sort(), [...dirs].sort()); for (const dir of dirs) assert.deepEqual(await readdir(path.join(data, dir)), []);
  });
}
test("an unreadable upload directory cannot become a successful empty backup", async () => {
  assert.equal((await runBackup(NOW)).uploaded, true); const shipped = objects.size; const [last] = await sql`SELECT value FROM settings WHERE key = 'backup.last'`;
  await symlink("uploads", path.join(config.dataDir, "uploads")); // ELOOP, without depending on root/permission behavior
  await assert.rejects(runBackup(new Date("2026-11-01T04:01:00Z")), /ELOOP/); assert.equal(objects.size, shipped, "do not send an empty archive as a replacement for unreadable files");
  const [after] = await sql`SELECT value FROM settings WHERE key = 'backup.last'`; assert.deepEqual(after, last, "last successful backup remains accurate");
});
async function withPackingFailures(failures: number, action: (count: () => Promise<number>) => Promise<void>) {
  const bin = path.join(config.dataDir, "test-bin"); await mkdir(bin); const countFile = path.join(bin, "count"); const realTar = (await run("sh", ["-c", "command -v tar"])).stdout.trim(); assert.ok(path.isAbsolute(realTar));
  await writeFile(path.join(bin, "tar"), `#!/bin/sh
n=0
if [ -f "$BACKUP_TEST_COUNT" ]; then n=$(cat "$BACKUP_TEST_COUNT"); fi
n=$((n+1))
printf '%s' "$n" > "$BACKUP_TEST_COUNT"
if [ "$n" -le "$BACKUP_TEST_FAILURES" ]; then echo 'fictional packing failure' >&2; exit 2; fi
exec "$BACKUP_TEST_TAR" "$@"
`, { mode: 0o755 });
  const replacement = { PATH: `${bin}:${process.env.PATH}`, BACKUP_TEST_COUNT: countFile, BACKUP_TEST_FAILURES: String(failures), BACKUP_TEST_TAR: realTar };
  const previous = Object.fromEntries(Object.keys(replacement).map(key => [key, process.env[key]])); Object.assign(process.env, replacement); try { await action(async () => Number(await readFile(countFile, "utf8"))); }
  finally {
    for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  }
}
test("packing retries once and a successful retry preserves the screenshot", async () => {
  await save("feedback-screenshots/retry.png");
  await withPackingFailures(1, async count => {
    assert.equal((await runBackup(NOW)).uploaded, true); assert.equal(await count(), 2);
  });
  const { data } = await extractSavedFiles(); assert.deepEqual(await readFile(path.join(data, "feedback-screenshots/retry.png")), PNG);
});
test("persistent packing failure still sends the database and reports incomplete backup", async () => {
  await save("feedback-screenshots/failure.png");
  await withPackingFailures(2, async count => {
    await assert.rejects(runBackup(NOW), /database backed up, but the file archive failed: fictional packing failure/); assert.equal(await count(), 2);
  });
  assert.equal(objects.size, 3); assert.ok([...objects.keys()].every(key => key.endsWith(".dump"))); const [row] = await sql`SELECT value FROM settings WHERE key = 'backup.last'`; assert.equal(row!.value.uploaded, false);
  assert.match(row!.value.filesError, /^fictional packing failure/); assert.doesNotMatch(row!.value.filesError, /Command failed|-czf/, "the command line would crowd out the reason"); assert.equal(row!.value.objects.length, 3);
  assert.deepEqual(await readFile(path.join(config.dataDir, "feedback-screenshots/failure.png")), PNG);
});
test("local retention keeps three dump/archive pairs without deleting source attachments", async () => {
  await save("feedback-screenshots/retained.png"); for (const day of [1, 2, 3, 4]) await runBackup(new Date(`2026-11-0${day}T04:00:00Z`));
  assert.deepEqual((await readdir(path.join(config.dataDir, "backups"))).sort(), [2, 3, 4].flatMap(day => [`${stem}-2026110${day}0400.dump`, `${stem}-files-2026110${day}0400.tar.gz`]).sort());
  assert.deepEqual(await readFile(path.join(config.dataDir, "feedback-screenshots/retained.png")), PNG);
});
});
// Exercise migration failures against PostgreSQL: bounded locks, atomic bookkeeping, and invalid indexes.
describe("migrations", async () => {
const db = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} }); const other = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} }); const roots: string[] = [];
after(async () => { await db.end(); await other.end(); for (const root of roots) rmSync(root, { recursive: true, force: true }); });
function fixture(files: Record<string, string>) {
  const root = mkdtempSync(path.join(tmpdir(), "migrations-")); roots.push(root);
  for (const [file, text] of Object.entries(files)) {
    const target = path.join(root, file); mkdirSync(path.dirname(target), { recursive: true }); writeFileSync(target, text);
  }
  return root;
}
test("unsafe later files and duplicate module names fail before any change", async () => {
  await assert.rejects(runMigrations(db, fixture({
    "database/migrations/9000_first.sql": "CREATE TABLE migration_never_created (id int);", "modules/example/migrations/9001_unsafe.sql": "UPDATE articles SET title = 'bad';", })), /9001_unsafe/);
  assert.equal((await db`SELECT to_regclass('migration_never_created') AS name`)[0].name, null);
  await assert.rejects(runMigrations(db, fixture({
    "database/migrations/9000_duplicate.sql": "CREATE TABLE migration_never_created (id int);", "modules/example/migrations/9000_duplicate.sql": "CREATE TABLE another_never_created (id int);", })), /two migrations/);
});
test("an interrupted historical multi-statement transaction never commits its schema or ledger entry", async () => {
  await assert.rejects(runMigrations(db, fixture({
    "database/migrations/0051_atomic.sql": "CREATE TABLE migration_rolled_back (id int); ALTER TABLE migration_missing ADD COLUMN flag text;", })), /0051_atomic/);
  assert.equal((await db`SELECT to_regclass('migration_rolled_back') AS name`)[0].name, null); assert.equal((await db`SELECT 1 FROM schema_migrations WHERE name = '0051_atomic.sql'`).length, 0);
});
test("a busy table aborts the migration promptly and leaves the serving schema alone", async () => {
  await db`CREATE TABLE migration_locked (id int)`; let release!: () => void; let acquired!: () => void; const ready = new Promise<void>((resolve) => { acquired = resolve; });
  const hold = new Promise<void>((resolve) => { release = resolve; });
  const blocker = other.begin(async (tx) => {
    await tx`LOCK TABLE migration_locked IN ACCESS SHARE MODE`; acquired(); await hold;
  });
  await ready; const start = Date.now();
  try {
    await assert.rejects(runMigrations(db, fixture({
      "database/migrations/9003_lock.sql": "ALTER TABLE migration_locked ADD COLUMN flag text;", })), /9003_lock.*lock timeout/s);
    assert.ok(Date.now() - start < 4000, "DDL must not queue behind a long read for the HTTP timeout");
  } finally { release(); await blocker; }
  assert.equal((await db`SELECT 1 FROM information_schema.columns WHERE table_name = 'migration_locked' AND column_name = 'flag'`).length, 0); assert.equal((await db`SELECT 1 FROM schema_migrations WHERE name = '9003_lock.sql'`).length, 0);
});
test("concurrent module indexes apply and resume safely when only bookkeeping was interrupted", async () => {
  await db`CREATE TABLE migration_indexed (id int)`; await db`INSERT INTO migration_indexed VALUES (1), (2)`; await db`CREATE INDEX CONCURRENTLY migration_idx ON migration_indexed (id)`;
  const root = fixture({
    "modules/example/migrations/9004_index.sql": "CREATE INDEX CONCURRENTLY IF NOT EXISTS migration_idx ON migration_indexed (id);", "database/migrations/9005_column.sql": "ALTER TABLE migration_indexed ADD COLUMN flag boolean NOT NULL DEFAULT false;", });
  assert.equal(await runMigrations(db, root), 2); assert.equal(await runMigrations(db, root), 0); assert.equal((await db`SELECT indisvalid FROM pg_index WHERE indexrelid = 'migration_idx'::regclass`)[0].indisvalid, true);
  assert.equal((await db`SELECT flag FROM migration_indexed LIMIT 1`)[0].flag, false);
});
test("IF NOT EXISTS must not turn an invalid or wrong-table index into a successful migration", async () => {
  await db`CREATE TABLE migration_invalid (id int)`; await db`INSERT INTO migration_invalid VALUES (1), (1)`; await assert.rejects(db`CREATE UNIQUE INDEX CONCURRENTLY migration_invalid_idx ON migration_invalid (id)`);
  await assert.rejects(runMigrations(db, fixture({
    "database/migrations/9006_invalid.sql": "CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS migration_invalid_idx ON migration_invalid (id);", })), /invalid.*DROP INDEX CONCURRENTLY/s);
  await assert.rejects(runMigrations(db, fixture({
    "database/migrations/9007_wrong_table.sql": "CREATE INDEX CONCURRENTLY IF NOT EXISTS migration_idx ON migration_invalid (id);", })), /different table/);
  assert.equal((await db`SELECT 1 FROM schema_migrations WHERE name IN ('9006_invalid.sql', '9007_wrong_table.sql')`).length, 0);
});
});
// Retirement failures: old schedules keep producing work, already-unscheduled queues keep old jobs,
// or cleanup removes a live/business queue or its durable run history. Use pg-boss and PostgreSQL.
describe("schedule-retirement", async () => {
after(async () => { await __noopAsync(); await __noopAsync(); });
test("retired schedules remove their execution queues while live jobs and run history remain", async () => {
  const boss = await getBoss(); const retired = ["cron.retired.scheduled", "cron.retired.unscheduled", "cron.paused"];
  for (const name of [...retired, "cron.kept", "business.kept"]) {
    await boss.createQueue(name); await boss.send(name, { fixture: true }, { startAfter: "2099-01-01" });
  }
  await boss.schedule(retired[0]!, "0 0 1 1 *"); await boss.schedule("cron.paused", "0 0 1 1 *"); await sql`INSERT INTO job_runs (job, status, finished_at) VALUES ('retired.scheduled', 'ok', now())`;
  installModules([{ name: "test", schedules: [ { name: "kept", cron: "0 0 1 1 *", run: async () => ({}) }, { name: "paused", cron: "0 0 1 1 *", when: () => false, run: async () => ({}) }, ] }]); await registerSchedules(boss);
  const schedules = await boss.getSchedules();
  for (const name of retired) {
    assert.ok(!schedules.some((s) => s.name === name)); assert.equal(await boss.getQueue(name), null, `${name} leaves no execution queue`); assert.equal((await sql`SELECT id FROM pgboss.job WHERE name = ${name}`).length, 0);
  }
  assert.ok(schedules.some((s) => s.name === "cron.kept"));
  for (const name of ["cron.kept", "business.kept"]) {
    assert.ok(await boss.getQueue(name)); assert.equal((await sql`SELECT id FROM pgboss.job WHERE name = ${name}`).length, 1);
  }
  assert.equal((await sql`SELECT id FROM job_runs WHERE job = 'retired.scheduled'`).length, 1);
});
});
after(async () => { const queue = await import("@aihot/backend/jobs/queue"); const db = await import("@aihot/backend/db"); await queue.stopBoss(); await db.closeDb(); });
