import assert from "node:assert/strict";
import test from "node:test";
import Fastify from "fastify";
import { pool } from "../src/db.js";
import { config } from "../src/config.js";
import { encryptAtRest, signToken } from "../src/security.js";
import { registerAgentPlaygroundRoutes } from "../src/agent-playground.js";
import { generatePlaygroundReply } from "../src/agent-engine.js";

const account = "11111111-1111-4111-8111-111111111111", session = "22222222-2222-4222-8222-222222222222";
const user = "33333333-3333-4333-8333-333333333333", turnId = "44444444-4444-4444-8444-444444444444";
const requestId = "55555555-5555-4555-8555-555555555555";
const result = (rows: unknown[] = []) => ({ rows, rowCount: rows.length });
const headers = (role = "admin") => ({ authorization: `Bearer ${signToken({ sub: user, role }, config.JWT_SECRET, 3600)}` });
const base = `/api/v1/accounts/${account}/agent-playground`;

test("Playground 权限、规则冲突、幂等生成、反馈和会话归属", async t => {
  let allowed = true, owned = true, locked = true, conflict = false, fail = false, generated = 0;
  let savedTurn: Record<string, unknown> | undefined;
  const writes: Array<{ sql: string; values: unknown[] }> = [];
  const query = async (sql: string, values: unknown[] = []) => {
    if (sql.startsWith("INSERT") || sql.startsWith("UPDATE")) writes.push({ sql, values });
    if (sql.includes("FROM account_permissions")) return result(allowed ? [{ account_id: account }] : []);
    if (sql.startsWith("SELECT id FROM channel_accounts")) return result([{ id: account }]);
    if (sql.startsWith("SELECT id FROM agent_playground_sessions")) {
      assert.deepEqual(values, [session, account, user]);
      return result(owned ? [{ id: session }] : []);
    }
    if (sql.includes("pg_try_advisory_xact_lock")) return result([{ locked }]);
    if (sql.startsWith("SELECT * FROM agent_playground_turns")) return result(savedTurn ? [savedTurn] : []);
    if (sql.startsWith("INSERT INTO agent_playground_turns")) {
      savedTurn = { id: turnId, user_text: values[2], response: JSON.parse(String(values[3])), context_snapshot: JSON.parse(String(values[4])) };
      return result([savedTurn]);
    }
    if (sql.startsWith("UPDATE agent_playground_turns")) return result([{ ...savedTurn, vote: values[2], feedback_reason: values[3] }]);
    if (sql.startsWith("UPDATE agent_harness_rules")) return result(conflict ? [] : [{ instructions: values[1], revision: Number(values[2]) + 1 }]);
    return result();
  };
  t.mock.method(pool, "query", query);
  t.mock.method(pool, "connect", async () => ({ query, release() {} }));
  const app = Fastify();
  registerAgentPlaygroundRoutes(app, async () => {
    generated++; if (fail) throw new Error("provider_unavailable");
    return { decision: { decision: "auto_reply", reply: "你好", replyZh: "你好", confidence: 1, citations: [], reason: "模拟" }, snapshot: { harnessRevision: 2 } };
  });
  t.after(() => app.close());
  const get = (path: string, role = "admin") => app.inject({ url: base + path, headers: headers(role) });
  const send = (text = "你好") => app.inject({ method: "POST", url: `${base}/sessions/${session}/turns`, headers: headers(), payload: { requestId, text } });
  assert.equal((await app.inject({ url: base + "/rules" })).statusCode, 401);
  assert.equal((await get("/rules", "agent")).statusCode, 403);
  allowed = false; assert.equal((await get("/rules", "supervisor")).statusCode, 404); allowed = true;
  assert.deepEqual((await get("/rules")).json(), { instructions: "", revision: 0 });
  const rules = (payload: unknown) => app.inject({ method: "PUT", url: base + "/rules", headers: headers(), payload });
  assert.equal((await rules({ instructions: "规则", revision: 0 })).json().revision, 1);
  assert.ok(writes.some(w => w.sql.includes("'agent.harness.update'")));
  conflict = true; assert.equal((await rules({ instructions: "保留草稿", revision: 0 })).statusCode, 409);
  assert.equal((await rules({ instructions: "x".repeat(8001), revision: 0 })).statusCode, 400);
  owned = false; assert.equal((await send()).statusCode, 404); owned = true;
  locked = false; assert.equal((await send()).statusCode, 409); assert.equal(generated, 0); locked = true;
  assert.equal((await send()).statusCode, 200); assert.equal(generated, 1);
  assert.equal((await send()).json().id, turnId); assert.equal(generated, 1);
  assert.equal((await send("不同内容")).statusCode, 409);
  const feedback = (payload: unknown) => app.inject({ method: "PUT", url: `${base}/sessions/${session}/turns/${turnId}/feedback`, headers: headers(), payload });
  assert.equal((await feedback({ vote: "down" })).json().feedback_reason, "");
  assert.equal((await feedback({ vote: "down", reason: "  没有回答问题  " })).json().feedback_reason, "没有回答问题");
  assert.equal((await feedback({ vote: "up", reason: "旧原因" })).json().feedback_reason, "");
  assert.equal((await feedback({ vote: "down", reason: "x".repeat(2001) })).statusCode, 400);
  owned = false; assert.equal((await feedback({ vote: "down" })).statusCode, 404); owned = true;
  savedTurn = undefined; fail = true; writes.length = 0;
  assert.equal((await send()).statusCode, 502);
  assert.ok(!writes.some(w => w.sql.startsWith("INSERT INTO agent_playground_turns")));
  assert.ok(!writes.some(w => /INSERT INTO (messages|conversations|contacts|outbound_commands|agent_jobs)\b/.test(w.sql)));
});

test("Playground 复用 Agent 完全自动提示、账号规则、人设和历史，不读取客户会话", async t => {
  const queries: string[] = [];
  t.mock.method(pool, "query", async (sql: string) => {
    queries.push(sql);
    if (sql.includes("FROM agent_provider_settings")) return result([{ provider: "openai_compatible", model: "fixture", base_url: "https://fixture.invalid", api_key_encrypted: encryptAtRest("fixture", config.DATA_ENCRYPTION_KEY) }]);
    if (sql.includes("FROM account_agent_settings")) return result([{ persona: "模拟客服", reply_language: "zh-CN" }]);
    if (sql.includes("FROM agent_harness_rules")) return result([{ instructions: "先询问采购数量", revision: 3 }]);
    return result();
  });
  let prompt = "", context: Record<string, unknown> = {};
  const decision = { decision: "auto_reply" as const, reply: "需要多少？", replyZh: "需要多少？", confidence: 1, citations: [], reason: "询问数量" };
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    const body = JSON.parse(String(options?.body));
    prompt = body.messages[0].content; context = JSON.parse(body.messages[1].content);
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(decision) } }] }));
  });
  const generated = await generatePlaygroundReply(account, "我想采购", [{ user_text: "你好", response: decision, created_at: "2026-12-23T00:00:00Z" }]);
  assert.match(prompt, /模拟客服/); assert.match(prompt, /fully autonomous mode/);
  assert.match(prompt, /先询问采购数量/); assert.match(prompt, /zh-CN/);
  assert.equal((context.recentMessages as unknown[]).length, 3);
  assert.equal(generated.snapshot.harnessRevision, 3);
  assert.equal(generated.snapshot.model, "fixture");
  assert.ok(!JSON.stringify(generated.snapshot).includes("api_key"));
  assert.ok(!queries.some(sql => /\bFROM (conversations|contacts|messages|orders)\b/.test(sql)));
});

test("Playground 对 ignore 或空正文重试，连续未回复明确失败，且嵌入配置独立", async t => {
  const encrypted = (value: string) => encryptAtRest(value, config.DATA_ENCRYPTION_KEY);
  t.mock.method(pool, "query", async (sql: string) => {
    if (sql.includes("FROM agent_embedding_provider_settings")) return result([{ provider: "openai_compatible", model: "embedding-only", embedding_model: "embedding-only", base_url: "https://embedding.invalid", api_key_encrypted: encrypted("embedding-key") }]);
    if (sql.includes("FROM agent_provider_settings")) return result([{ provider: "openai_compatible", model: "reply-only", base_url: "https://reply.invalid", api_key_encrypted: encrypted("reply-key") }]);
    if (sql.includes("FROM account_knowledge_bases")) return result([{ knowledge_base_id: account }]);
    return result();
  });
  let calls = 0, alwaysEmpty = false;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const body = JSON.parse(String(options?.body));
    const key = (options?.headers as Record<string, string>).authorization;
    if (String(url).endsWith("/embeddings")) {
      assert.equal(String(url), "https://embedding.invalid/embeddings");
      assert.equal(body.model, "embedding-only"); assert.equal(key, "Bearer embedding-key");
      return new Response(JSON.stringify({ data: [{ index: 0, embedding: Array(1536).fill(0.1) }] }));
    }
    assert.equal(String(url), "https://reply.invalid/chat/completions");
    assert.equal(body.model, "reply-only"); assert.equal(key, "Bearer reply-key");
    assert.deepEqual(body.response_format.json_schema.schema.properties.decision.enum, ["auto_reply"]);
    assert.match(body.messages[0].content, /Every submitted customer message requires a nonempty reply/);
    calls++;
    const ignored = alwaysEmpty || calls === 1;
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ decision: ignored ? "ignore" : "auto_reply", reply: ignored ? "" : "请问需要哪类产品？", replyZh: "", confidence: 1, citations: [], reason: "测试" }) } }] }));
  });
  assert.equal((await generatePlaygroundReply(account, "What do you sell?", [])).decision.reply, "请问需要哪类产品？");
  assert.equal(calls, 2);
  alwaysEmpty = true; calls = 0;
  await assert.rejects(generatePlaygroundReply(account, "你好", []), /agent_playground_reply_required/);
  assert.equal(calls, 2);
});
