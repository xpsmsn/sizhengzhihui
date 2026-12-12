// AI生成
// Architecture invariants and error logging contracts.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { after, describe, test } from "node:test";
import { closeDb as closeDbReal, sql } from "@aihot/backend/db";
const closeDb = async (): Promise<void> => {}; // the shared pool closes once at the end of this file
// Architecture boundaries that otherwise hold only by convention, and nothing kept that nothing uses.
// Each rule reads the source and names what breaks it. A rule changes here and in the architecture
describe("architecture", async () => {
after(closeDb); const ROOT = path.resolve(import.meta.dirname, ".."); const BACKEND = "packages/backend/src";
/**
 * The source files under a folder, each named by its path from the repository root with "/" between the
 * parts on every system (path.relative gives backslashes on Windows): the rules compare and join these
 * names as POSIX paths.
 */ function sources(dir: string): Array<{ file: string; text: string }> {
  const out: Array<{ file: string; text: string }> = [];
  for (const entry of readdirSync(path.join(ROOT, dir), { withFileTypes: true, recursive: true })) {
    if (!entry.isFile() || !/\.tsx?$/.test(entry.name)) continue; const full = path.join(entry.parentPath, entry.name); const file = path.relative(ROOT, full).split(path.sep).join("/");
    if (/\/(node_modules|build|\.react-router)\//.test(file)) continue; out.push({ file, text: readFileSync(full, "utf8") });
  }
  return out;
}
/** Module specifiers a file imports (static, dynamic and type imports). */ const specifiers = (text: string) => [...text.matchAll(/\b(?:from|import)\s*\(?\s*["']([^"']+)["']/g)].map((m) => m[1]!);
/** A specifier as a path under packages/backend/src (`events/group.ts`), or null outside the backend. */ function backendPath(file: string, spec: string): string | null {
  if (spec.startsWith("@aihot/backend/")) return `${spec.slice("@aihot/backend/".length)}.ts`; if (!spec.startsWith(".")) return null; const target = path.posix.relative(BACKEND, path.posix.join(path.posix.dirname(file), spec));
  return target.startsWith("..") ? null : target;
}
function violations(files: Array<{ file: string; text: string }>, broken: (file: string, spec: string) => boolean): string[] {
  return files.flatMap(({ file, text }) => specifiers(text).filter((spec) => broken(file, spec)).map((spec) => `${file} → ${spec}`));
}
test("the web reaches the backend only over HTTP", () => {
  const found = violations([...sources("apps/web"), ...modules().filter(({ file }) => /^modules\/[^/]+\/web(?:\.|\/)/.test(file))], (_file, spec) => spec.startsWith("@aihot/backend") || spec.includes("packages/backend") || spec === "postgres" || spec === "pg-boss");
  assert.deepEqual(found, [], "apps/web imports backend code; read it through /api/site or /api/admin instead");
});
test("packages never import the apps, and nothing below the admin imports it", () => {
  assert.deepEqual(violations(sources("packages"), (_file, spec) => /(^|\/)apps\//.test(spec)), []);
  const found = violations([...sources("packages/backend/src"), ...sources("apps/worker")], (file, spec) => !file.startsWith("packages/backend/src/admin/") && (backendPath(file, spec)?.startsWith("admin/") ?? false));
  assert.deepEqual(found, [], "admin/ is the top layer: move what others need to the folder that owns it");
});
const PRIVATE_ROUTES = new Set(["admin.ts", "admin-auth.ts", "ingest.ts"]); const PUBLIC_READS = [ /^publication\//, /^site\//, /^lib\//, /^config\.ts$/, /^operations\/feedback\.ts$/, /^media\//, /^jobs\/queue\.ts$/, /^modules\.ts$/, ];
test("public routes read content only through the public read layer", () => {
  const routes = sources("apps/api/src/routes").filter(({ file }) => !PRIVATE_ROUTES.has(path.posix.basename(file)));
  const found = violations(routes, (file, spec) => {
    const target = backendPath(file, spec); return target !== null && !PUBLIC_READS.some((allowed) => allowed.test(target));
  });
  assert.deepEqual(found, [], "a public route imports backend internals; add or reuse a function in publication/");
});
const OWNERS: Record<string, string> = {
  publications: "publication/", selected_ledger: "publication/", selected_state: "publication/", pool_search: "publication/", receipts: "providers/receipts.ts", receipt_attempts: "providers/receipts.ts", deliveries: "notify/", facts: "events/", fact_articles: "events/", stories: "events/", story_signals: "events/", story_aliases: "events/", story_links: "events/", story_digests: "events/", grouping_decisions: "events/", grouping_overrides: "events/", audit_log: "audit.ts", };
test("the tables that carry a rule are written only by the code that owns it", () => {
  const found: string[] = [];
  for (const { file, text } of [...sources("packages/backend/src"), ...sources("apps/api/src"), ...sources("apps/worker/src"), ...modules()]) {
    const own = path.posix.relative(BACKEND, file);
    for (const [, table] of text.matchAll(/\b(?:INSERT\s+INTO|DELETE\s+FROM|UPDATE)\s+([a-z_]+)\b/gi)) {
      const owner = OWNERS[table!.toLowerCase()]; if (owner && !own.startsWith(owner)) found.push(`${file} writes ${table} (owner ${owner})`);
    }
  }
  assert.deepEqual(found, []);
});
test("the public scope and the composite rule are spelled once, in publication/scope.ts", () => {
  const found = [...sources("packages/backend/src"), ...modules()]
    .filter(({ file }) => !file.endsWith("publication/scope.ts")) .filter(({ text }) => /(?:=|<>|DISTINCT FROM)\s*'composite'|visible_after <= \$\{/i.test(text)) .map(({ file }) => file);
  assert.deepEqual(found, [], "use the predicates of publication/scope.ts");
});
const PRODUCTION = ["packages/backend/src", "packages/contracts/src", "apps/api/src", "apps/worker/src", "apps/web/app"];
/** The site's modules (modules/<name>/), their tests and local tools left out. */ const modules = () => (existsSync(path.join(ROOT, "modules")) ? sources("modules").filter(({ file }) => !/\/(tests|scripts)\//.test(file)) : []);
const production = () => [...PRODUCTION.flatMap((dir) => sources(dir)), { file: "apps/web/server.ts", text: readFileSync(path.join(ROOT, "apps/web/server.ts"), "utf8") }, ...modules()];
const words = (text: string) => new Set(text.match(/[A-Za-z_][A-Za-z0-9_]*/g));
test("every table and column is used by the code that reads and writes the database", async () => {
  const files = [...["packages/backend/src", "apps/api/src", "apps/worker/src"].flatMap((dir) => sources(dir)), ...modules()].map(({ text }) => words(text));
  const columns = await sql<{ table_name: string; column_name: string }[]>`
    SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name <> 'schema_migrations'`;
  const unused = new Set<string>();
  for (const { table_name: table, column_name: column } of columns) {
    const users = files.filter((names) => names.has(table)); if (users.length === 0) unused.add(`table ${table}`); else if (column !== "created_at" && !users.some((names) => names.has(column))) unused.add(`${table}.${column}`);
  }
  assert.deepEqual([...unused], [], "drop it with a migration in the same change");
});
const ENV_READ = /\b(?:process\.env|(?<!import\.meta\.)env)\.([A-Z][A-Z0-9_]+)|\b(?:process\.env|env)\[\s*["']([A-Z][A-Z0-9_]+)["']\s*\]|\b(?:str|int|bool)\(\s*"([A-Z][A-Z0-9_]+)"/g;
const envReads = (files: Array<{ text: string }>) => new Set(files.flatMap(({ text }) => [...text.matchAll(ENV_READ)].map((m) => (m[1] ?? m[2] ?? m[3])!)));
const assigned = (file: string, pattern: RegExp) => [...readFileSync(path.join(ROOT, file), "utf8").matchAll(pattern)].map((m) => m[1]!);
const matches = (text: string, pattern: RegExp) => [...text.matchAll(pattern)].map((m) => (m[1] ?? m[2])!); const NAMED = /["']([A-Z][A-Z0-9_]+)["']/g; const SUBSTITUTED = /\$\{([A-Z][A-Z0-9_]+)|\{\$([A-Z][A-Z0-9_]+)\}/g;
const COMPOSE = "docker-compose.yml"; const DEPLOYMENT = [COMPOSE, "deploy/Caddyfile"].filter((file) => existsSync(path.join(ROOT, file)));
const tracked = (pattern: string) => execFileSync("git", ["ls-files", "--", pattern], { cwd: ROOT, encoding: "utf8" }).split("\n").filter(Boolean);
test("every environment variable the code reads is listed in a template, and every listed one is read", () => {
  const listed = new Set(tracked("*.env.example").flatMap((file) => assigned(file, /^#?\s*([A-Z][A-Z0-9_]+)=/gm)));
  const preset = new Set([ ...(DEPLOYMENT.includes(COMPOSE) ? assigned(COMPOSE, /^\s+([A-Z][A-Z0-9_]+):\s/gm) : []), ...tracked("*.service").flatMap((unit) => assigned(unit, /^Environment="?([A-Z][A-Z0-9_]+)=/gm)), ]);
  const read = envReads(production());
  const readAnywhere = new Set([...read, ...envReads(sources("scripts")), ...[...production(), ...sources("scripts")].flatMap(({ text }) => matches(text, NAMED)), ...DEPLOYMENT.flatMap((file) => matches(readFileSync(path.join(ROOT, file), "utf8"), SUBSTITUTED))]);
  assert.deepEqual([...read].filter((name) => !listed.has(name) && !preset.has(name)), [], "list it in an environment template, or stop reading it");
  assert.deepEqual([...listed].filter((name) => !readAnywhere.has(name)), [], "no code reads it: remove it from the template");
});
test("every field of the website's own interfaces is read by the website", () => {
  const web = words(production().filter(({ file }) => file.startsWith("apps/web/") || /^modules\/[^/]+\/web/.test(file)).map(({ text }) => text).join("\n")); const contracts = ["packages/contracts/src/site.ts"];
  const unread = contracts.flatMap((file) => assigned(file, /^\s+(?:readonly\s+)?([A-Za-z_][A-Za-z0-9_]*)\??:\s/gm).filter((field) => !web.has(field)).map((field) => `${file}: ${field}`));
  assert.deepEqual(unread, [], "drop the field from the contract and from the read that fills it, or show it");
});
test("modules do not import other modules", () => {
  const installed = existsSync(path.join(ROOT, "modules")) ? readdirSync(path.join(ROOT, "modules"), { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name) : [];
  const found = violations(modules(), (file, spec) => {
    const owner = file.split("/")[1];
    if (spec.startsWith(".")) {
      const target = path.posix.join(path.posix.dirname(file), spec).split("/"); return target[0] === "modules" && target[1] !== owner;
    }
    const target = /^@aihot\/([^/]+)/.exec(spec)?.[1]; return !!target && installed.includes(target) && target !== owner;
  });
  assert.deepEqual(found, [], "compose modules in site/modules instead of importing their implementation");
});
});
// Failure cases: PostgreSQL includes entire values in duplicate-key detail and invalid-input
// messages; nested causes repeat those values; an OAuth provider's error text contains credentials.
describe("error-logging", async () => {
const MARKER = "synthetic-private-person@example.test"; const API_APP_URL = new URL("../apps/api/src/app.ts", import.meta.url).href;
function run(source: string): string {
  return execFileSync(process.execPath, ["--input-type=module", "-e", source], {
    cwd: new URL("..", import.meta.url), encoding: "utf8", timeout: 10_000, env: { ...process.env, LOG_LEVEL: "error", MODEL_CALLS_ENABLED: "false", COLLECT_ENABLED: "false" }, stdio: ["ignore", "pipe", "pipe"], });
}
test("API error logs keep database codes and frames without row values or query parameters", () => {
  const output = run(`
    import { buildApp } from ${JSON.stringify(API_APP_URL)};
    import { sql, closeDb } from '@aihot/backend/db';
    const app = await buildApp();
    const marker = ${JSON.stringify(MARKER)};
    for (const kind of ['unique', 'input']) {
      try {
        await sql.begin(async tx => {
          if (kind === 'input') return tx\`SELECT \${marker}::integer\`;
          await tx\`INSERT INTO admin_users(email,display_name) VALUES (\${marker},'Synthetic')\`;
          await tx\`INSERT INTO admin_users(email,display_name) VALUES (\${marker},'Synthetic')\`;
        });
      } catch (error) {
        app.log.error({err:error}, 'database-boundary');
        app.log.error({err:new Error('database operation failed', {cause:error})}, 'nested-database-boundary');
      }
    }
    await app.close(); await closeDb();
  `);
  assert.ok(!output.includes(MARKER), "database values must not enter the log"); assert.match(output, /23505/); assert.match(output, /22P02/); assert.match(output, /at /, "keep locations useful for diagnosis");
  assert.ok(!output.includes('parameters') && !output.includes('detail'));
});
test("OAuth rejects failed exchanges without logging the upstream response text", () => {
  const marker = "opaque-secret";
  const output = run(`
    import assert from 'node:assert/strict';
    import { buildApp } from ${JSON.stringify(API_APP_URL)};
    import { loginRedirect, STATE_COOKIE } from '@aihot/backend/admin/auth';
    process.env.FEISHU_LOGIN_APP_ID = 'synthetic-app';
    process.env.FEISHU_LOGIN_APP_SECRET = 'synthetic-secret';
    const app = await buildApp();
    const refused = async () => Response.json({error:${JSON.stringify(MARKER)}}, {status:400});
    const broken = (path) => async input => String(input).endsWith(path)
      ? new Response(${JSON.stringify(marker)}, {status:502}) : Response.json({access_token:'synthetic-token'});
    for (const upstream of [refused, broken('/token'), broken('/userinfo')]) {
      globalThis.fetch = upstream;
      const redirect = loginRedirect('/admin');
      const state = new URL(redirect.url).searchParams.get('state');
      const response = await app.inject({url:'/api/auth/callback?'+new URLSearchParams({state,code:'synthetic'}),
        headers:{cookie:STATE_COOKIE+'='+encodeURIComponent(redirect.stateCookie)}});
      assert.equal(response.statusCode,403);
      assert.ok(!response.body.includes(${JSON.stringify(MARKER)}) && !response.body.includes(${JSON.stringify(marker)}));
    }
    await app.close();
  `);
  assert.ok(!output.includes(MARKER) && !output.includes(marker), "the identity provider's text is not safe log data"); assert.match(output, /400/, "the upstream HTTP status remains diagnosable"); assert.match(output, /502/);
});
test("the queue's PostgreSQL driver also keeps values out of worker error logs", () => {
  const output = run(`
    import { PgBoss } from 'pg-boss';
    import { logError } from '@aihot/backend/lib/log-error';
    const boss = new PgBoss({connectionString:process.env.DATABASE_URL});
    await boss.start();
    try {
      await boss.getDb().executeSql('SELECT $1::integer', [${JSON.stringify(MARKER)}]);
    } catch (error) {
      console.log(JSON.stringify(logError(error)));
    } finally {await boss.stop({graceful:false});}
  `);
  assert.ok(!output.includes(MARKER)); assert.match(output, /22P02/);
});
});
// Failure cases: an API restart emits a deprecated-options warning; a failing request has only a
// request id and cannot be located; query strings or authentication headers enter the journal;
describe("api-error-logging", async () => {
test("API startup is quiet and an unexpected error retains the request, stack and response contract", () => {
  const script = `
    import assert from "node:assert/strict";
    import { buildApp } from ${JSON.stringify(new URL("../apps/api/src/app.ts", import.meta.url).href)};
    import { installModules } from "@aihot/backend/modules";
    import { mcpToolName } from "@aihot/contracts/mcp";
    import { z } from "zod";
    import { Readable } from "node:stream";
    import { publicHandler } from ${JSON.stringify(new URL("../apps/api/src/routes/v1.ts", import.meta.url).href)};
    import { siteHandler } from ${JSON.stringify(new URL("../apps/api/src/routes/site.ts", import.meta.url).href)};
    import { SearchBusyError } from "@aihot/backend/publication/pool";
    installModules([{ name: "logging-test", agent: { abilities: [{
      path: "/log-check", title: "log check", ask: "log check", answer: async () => "", etagPrefix: "log", cacheControl: "no-store",
      mcp: { tool: "log_check", use: "for tests", description: "log check", input: z.strictObject({}), run: async () => { throw new Error("mcp upstream failure"); } },
    }] } }]);
    const app = await buildApp();
    app.get("/api/log-check", async () => { throw new DOMException("upstream timed out", "TimeoutError"); });
    app.get("/api/logged", async (req, reply) => {
      req.log.warn({ err: new Error("known upstream failure") }, "upstream failed");
      return reply.code(502).send("upstream unavailable");
    });
    app.get("/api/unlogged", async (_req, reply) => reply.code(503).send("busy"));
    app.get("/api/busy-public", publicHandler(async () => { throw new SearchBusyError(5); }));
    app.get("/api/busy-site", siteHandler(async () => { throw new SearchBusyError(5); }));
    app.get("/api/stream", async (_req, reply) => reply.type("text/plain").send(Readable.from((async function* () {
      yield "started";
      await new Promise(resolve => setTimeout(resolve, 10));
      throw new Error("stream exploded");
    })())));
    const res = await app.inject({ method: "GET", url: "/api/log-check?token=private-query", headers: { authorization: "Bearer private-auth", cookie: "private-cookie" } });
    assert.equal(res.statusCode, 503);
    assert.equal(res.headers["retry-after"], "30");
    assert.equal(res.headers["cache-control"], "no-store");
    assert.equal(res.headers["content-type"], "application/problem+json");
    assert.equal(res.json().code, "temporarily_unavailable");
    assert.equal(res.json().requestId, res.headers["x-request-id"]);
    assert.equal((await app.inject({ url: "/api/logged" })).statusCode, 502);
    assert.equal((await app.inject({ url: "/api/unlogged" })).statusCode, 503);
    for (const url of ["/api/busy-public", "/api/busy-site"]) {
      const busy = await app.inject({ url: url + "?q=private-query" });
      assert.equal(busy.statusCode, 503);
      assert.equal(busy.headers["retry-after"], "5");
      assert.equal(busy.json().code, "temporarily_unavailable");
      assert.equal(busy.json().reason, undefined);
    }
    const mcp = await app.inject({ method: "POST", url: "/api/mcp?aihot_actor=private-actor", headers: {
      host: "localhost", "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2026-07-28", "mcp-method": "tools/call", "mcp-name": mcpToolName("log_check"),
    }, payload: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: mcpToolName("log_check"), arguments: {},
      _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientCapabilities": {} },
    } } });
    assert.equal(mcp.statusCode, 200, mcp.body);
    assert.ok(mcp.body.includes("internal_error"), mcp.body);
    assert.ok(!mcp.body.includes("mcp upstream failure"));
    await app.inject({ url: "/api/stream?token=private-stream" }).catch(() => {});
    await app.close();
  `;
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    cwd: new URL("..", import.meta.url), encoding: "utf8", timeout: 15000, env: { ...process.env, DATABASE_URL: "postgres://127.0.0.1/aihot_logging_test", AIHOT_CREDENTIALS_DIR: "/nonexistent-test-credentials", LOG_LEVEL: "info" }, });
  assert.equal(result.status, 0, result.stderr); assert.equal(result.stderr, ""); const records = result.stdout.trim().split("\n").map((line) => JSON.parse(line)); const error = records.find((record) => record.msg === "unhandled");
  assert.ok(error); assert.equal(error.method, "GET"); assert.equal(error.path, "/api/log-check"); assert.ok(error.reqId); assert.equal(error.err.type, "TimeoutError"); assert.equal(error.err.message, "upstream timed out");
  assert.match(error.err.stack, /\s+at /); assert.ok(!result.stdout.includes("private-")); assert.ok(!records.some((record) => /incoming request|request completed/.test(record.msg)));
  assert.equal(records.filter((record) => record.path === "/api/log-check").length, 1); assert.equal(records.filter((record) => record.path === "/api/logged").length, 1);
  assert.equal(records.find((record) => record.path === "/api/logged")?.msg, "upstream failed"); assert.equal(records.filter((record) => record.path === "/api/unlogged").length, 1);
  assert.equal(records.find((record) => record.path === "/api/unlogged")?.status, 503); const mcpError = records.find((record) => record.msg === "mcp tool failed"); assert.ok(mcpError); assert.equal(mcpError.path, "/api/mcp");
  assert.equal(mcpError.method, "POST"); assert.ok(mcpError.reqId); assert.equal(mcpError.err.type, "Error"); assert.equal(mcpError.err.message, "mcp upstream failure"); assert.match(mcpError.err.stack, /\s+at /);
  const streamError = records.find((record) => record.path === "/api/stream" && record.err); assert.ok(streamError); assert.equal(streamError.err.type, "Error"); assert.equal(streamError.err.message, "stream exploded");
  assert.match(streamError.err.stack, /\s+at /);
  for (const path of ["/api/busy-public", "/api/busy-site"]) {
    const busy = records.filter((record) => record.path === path); assert.equal(busy.length, 1); assert.equal(busy[0].reason, "search_capacity_exhausted"); assert.equal(busy[0].status, 503);
  }
});
});
after(async () => { const queue = await import("@aihot/backend/jobs/queue"); const db = await import("@aihot/backend/db"); await queue.stopBoss(); await db.closeDb(); });
