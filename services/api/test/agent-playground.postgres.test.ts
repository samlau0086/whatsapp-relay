import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import test from "node:test";
import Fastify from "fastify";
import pg from "pg";
import { pool } from "../src/db.js";
import { config } from "../src/config.js";
import { encryptAtRest, signToken } from "../src/security.js";
import { registerAgentPlaygroundRoutes } from "../src/agent-playground.js";
import { registerAgentProviderRoutes } from "../src/agent-providers.js";

test("PostgreSQL：Playground 迁移幂等、隔离、规则并发、重试及事务回滚", { skip: !process.env.PLAYGROUND_PG_BIN }, async t => {
  const directory = await mkdtemp(join(tmpdir(), "relay-playground-test-")), bin = process.env.PLAYGROUND_PG_BIN!;
  const run = (name: string, args: string[]) => execFileSync(join(bin, process.platform === "win32" ? `${name}.exe` : name), args, { windowsHide: true, stdio: "ignore", timeout: 60000 });
  const listener = createServer(); await new Promise<void>(done => listener.listen(0, "127.0.0.1", done));
  const port = (listener.address() as { port: number }).port; await new Promise<void>(done => listener.close(() => done()));
  const db = new pg.Pool({ host: "127.0.0.1", port, user: "postgres", database: "postgres" }), app = Fastify();
  let started = false;
  try {
    run("initdb", ["-D", directory, "-A", "trust", "-U", "postgres", "--encoding=UTF8", "--no-locale"]);
    run("pg_ctl", ["-D", directory, "-l", join(directory, "postgres.log"), "-o", `-h 127.0.0.1 -p ${port}`, "-w", "start"]); started = true;
    await db.query(`CREATE TABLE users(id uuid PRIMARY KEY);
      CREATE TABLE channel_accounts(id uuid PRIMARY KEY);
      CREATE TABLE account_permissions(user_id uuid,account_id uuid,can_read boolean);
      CREATE TABLE audit_log(actor_type text,actor_id uuid,action text,target_type text,target_id text,metadata jsonb);
      CREATE TABLE agent_provider_settings(provider text PRIMARY KEY,enabled boolean,api_key_encrypted text,base_url text,model text,embedding_model text,updated_at timestamptz DEFAULT now());`);
    const migration = await readFile(new URL("../../../infra/postgres/migrations/118_agent_playground.sql", import.meta.url), "utf8");
    await db.query(migration); await db.query(migration);
    await db.query("INSERT INTO agent_provider_settings(provider,enabled,api_key_encrypted,base_url,model,embedding_model) VALUES('openai',true,$1,'https://old.invalid','chat-old','embed-old')", [encryptAtRest("old-key", config.DATA_ENCRYPTION_KEY)]);
    const providerMigration = await readFile(new URL("../../../infra/postgres/migrations/119_agent_embedding_provider.sql", import.meta.url), "utf8");
    await db.query(providerMigration); await db.query(providerMigration);
    assert.equal((await db.query("SELECT model FROM agent_embedding_provider_settings")).rows[0].model, "embed-old");
    const account = randomUUID(), otherAccount = randomUUID(), actor = randomUUID(), otherActor = randomUUID();
    await db.query("INSERT INTO users VALUES($1),($2)", [actor, otherActor]);
    await db.query("INSERT INTO channel_accounts VALUES($1),($2)", [account, otherAccount]);
    await db.query("INSERT INTO account_permissions VALUES($1,$2,true)", [actor, account]);
    t.mock.method(pool, "query", db.query.bind(db));
    t.mock.method(pool, "connect", db.connect.bind(db));
    let generated = 0, fail = false;
    registerAgentPlaygroundRoutes(app, async (_account, text, history, client) => {
      generated++;
      assert.equal((await client.query("SELECT current_database() name")).rows[0].name, "postgres");
      if (fail) throw new Error("模拟 Provider 失败");
      return { decision: { decision: "auto_reply", reply: `模拟：${text}`, replyZh: text, confidence: 1, citations: [], reason: "测试" }, snapshot: { harnessRevision: 1, historyLength: history.length } };
    });
    const headers = (userId = actor, role = "admin") => ({ authorization: `Bearer ${signToken({ sub: userId, role }, config.JWT_SECRET, 3600)}` });
    const base = `/api/v1/accounts/${account}/agent-playground`;
    const call = (method: "GET" | "POST" | "PUT", path: string, payload?: unknown, userId = actor, role = "admin") => app.inject({ method, url: base + path, headers: headers(userId, role), payload });
    registerAgentProviderRoutes(app);
    const providerSave = await app.inject({ method: "PUT", url: "/api/v1/admin/agent-embedding-provider/openrouter", headers: headers(), payload: { enabled: true, apiKey: "independent", baseUrl: "https://embed.invalid", model: "new-embed" } });
    assert.equal(providerSave.statusCode, 200, providerSave.body);
    assert.equal((await db.query("SELECT model FROM agent_provider_settings WHERE enabled")).rows[0].model, "chat-old");
    const replySave = await app.inject({ method: "PUT", url: "/api/v1/admin/agent-provider/siliconflow", headers: headers(), payload: { enabled: true, apiKey: "chat-key", baseUrl: "https://reply.invalid", model: "new-chat" } });
    assert.equal(replySave.statusCode, 200, replySave.body);
    assert.equal((await db.query("SELECT model FROM agent_embedding_provider_settings WHERE enabled")).rows[0].model, "new-embed");
    await db.query("UPDATE agent_embedding_provider_settings SET enabled=false");
    await db.query(providerMigration);
    assert.equal((await db.query("SELECT count(*)::int n FROM agent_embedding_provider_settings WHERE enabled")).rows[0].n, 0);
    assert.equal((await db.query("SELECT model FROM agent_embedding_provider_settings WHERE provider='openrouter'")).rows[0].model, "new-embed");
    // 模拟全新安装：首次无旧配置，稍后配置回复 Provider 也不能在重启时隐式启用嵌入。
    await db.query("BEGIN");
    try {
      await db.query("DELETE FROM agent_embedding_provider_settings; DELETE FROM agent_provider_settings; DELETE FROM relay_schema_migrations WHERE name='119_agent_embedding_provider'");
      await db.query(providerMigration);
      await db.query("INSERT INTO agent_provider_settings(provider,enabled,base_url,model,embedding_model) VALUES('openai',true,'https://later.invalid','later-chat','later-embed')");
      await db.query(providerMigration);
      assert.equal((await db.query("SELECT count(*)::int n FROM agent_embedding_provider_settings")).rows[0].n, 0);
    } finally { await db.query("ROLLBACK"); }
    await db.query("DELETE FROM audit_log");
    const updates = await Promise.all(["简洁回答", "先问采购数量"].map(instructions => call("PUT", "/rules", { instructions, revision: 0 })));
    assert.deepEqual(updates.map(r => r.statusCode).sort(), [200, 409]);
    assert.equal((await db.query("SELECT count(*)::int count FROM audit_log")).rows[0].count, 1);
    const session = (await call("POST", "/sessions")).json().id;
    const requestId = randomUUID(), path = `/sessions/${session}/turns`;
    const first = await call("POST", path, { requestId, text: "你好" });
    assert.equal(first.statusCode, 200, first.body);
    assert.equal((await call("POST", path, { requestId, text: "你好" })).json().id, first.json().id);
    assert.equal(generated, 1);
    assert.equal((await call("GET", `/sessions/${session}`, undefined, otherActor)).statusCode, 404);
    const cross = await app.inject({ url: `/api/v1/accounts/${otherAccount}/agent-playground/sessions/${session}`, headers: headers() });
    assert.equal(cross.statusCode, 404);
    assert.equal((await call("GET", "/rules", undefined, otherActor, "supervisor")).statusCode, 404);
    const feedbackPath = `${path}/${first.json().id}/feedback`;
    assert.equal((await call("PUT", feedbackPath, { vote: "down" })).json().feedback_reason, "");
    assert.equal((await call("PUT", feedbackPath, { vote: "down", reason: "没有回答问题" })).json().feedback_reason, "没有回答问题");
    for (const [sampleAccount, sampleActor] of [[account, otherActor], [otherAccount, actor]]) {
      const hiddenSession = (await db.query("INSERT INTO agent_playground_sessions(account_id,created_by) VALUES($1,$2) RETURNING id", [sampleAccount, sampleActor])).rows[0].id;
      await db.query("INSERT INTO agent_playground_turns(session_id,request_id,user_text,response,context_snapshot,vote) VALUES($1,$2,'私有样本','{}','{}','up')", [hiddenSession, randomUUID()]);
      const feedback = (await call("GET", "/feedback")).json();
      assert.deepEqual(feedback.summary, { up: 0, down: 1 });
      assert.equal(feedback.data.length, 1);
      assert.equal(feedback.data[0].feedback_reason, "没有回答问题");
      await db.query("DELETE FROM agent_playground_sessions WHERE id=$1", [hiddenSession]);
    }
    const lock = await db.connect();
    try {
      await lock.query("BEGIN"); await lock.query("SELECT pg_advisory_xact_lock(hashtextextended($1,118))", [session]);
      assert.equal((await call("POST", path, { requestId: randomUUID(), text: "并发测试" })).statusCode, 409);
    } finally { await lock.query("ROLLBACK"); lock.release(); }
    fail = true;
    assert.equal((await call("POST", path, { requestId: randomUUID(), text: "失败测试" })).statusCode, 502);
    assert.equal((await db.query("SELECT count(*)::int count FROM agent_playground_turns")).rows[0].count, 1);
    await db.query(migration);
    assert.equal((await call("GET", `/sessions/${session}`)).json().data[0].feedback_reason, "没有回答问题");
    await db.query("DELETE FROM channel_accounts WHERE id=$1", [account]);
    for (const table of ["agent_playground_turns", "agent_playground_sessions", "agent_harness_rules"]) {
      assert.equal((await db.query(`SELECT count(*)::int count FROM ${table}`)).rows[0].count, 0);
    }
  } finally {
    await app.close(); await db.end();
    if (started) run("pg_ctl", ["-D", directory, "-m", "immediate", "-w", "stop"]);
    const target = resolve(directory), prefix = resolve(tmpdir()) + sep;
    assert.ok(target.startsWith(prefix) && target.includes("relay-playground-test-"));
    await rm(target, { recursive: true, force: true });
  }
});
