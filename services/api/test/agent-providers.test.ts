import assert from "node:assert/strict";
import test from "node:test";
import Fastify from "fastify";
import { pool } from "../src/db.js";
import { config } from "../src/config.js";
import { decryptAtRest, encryptAtRest, signToken } from "../src/security.js";
import { registerAgentProviderRoutes } from "../src/agent-providers.js";

test("回复和嵌入 Provider 独立启用、密钥保留、校验与管理员权限", async t => {
  const writes: Array<{ sql: string; values: unknown[] }> = [];
  const encrypted = encryptAtRest("stored-key", config.DATA_ENCRYPTION_KEY);
  const query = async (sql: string, values: unknown[] = []) => {
    if (sql.startsWith("SELECT api_key")) return { rows: [{ api_key_encrypted: encrypted }], rowCount: 1 };
    writes.push({ sql, values }); return { rows: [], rowCount: 0 };
  };
  t.mock.method(pool, "query", query);
  t.mock.method(pool, "connect", async () => ({ query, release() {} }));
  const app = Fastify(); registerAgentProviderRoutes(app); t.after(() => app.close());
  const headers = (role = "admin") => ({ authorization: `Bearer ${signToken({ sub: "33333333-3333-4333-8333-333333333333", role }, config.JWT_SECRET, 3600)}` });
  const call = (embedding: boolean, payload: unknown, role = "admin") => app.inject({ method: "PUT", url: `/api/v1/admin/agent-${embedding ? "embedding-" : ""}provider/openai_compatible`, headers: headers(role), payload });
  const body = { enabled: true, baseUrl: "https://fixture.invalid/v1", model: "fixture-model" };
  assert.equal((await call(true, body, "supervisor")).statusCode, 403);
  assert.equal((await call(false, { ...body, model: "" })).statusCode, 400);
  assert.equal((await call(true, { ...body, baseUrl: "file:///etc" })).statusCode, 400);
  writes.length = 0;
  assert.equal((await call(true, body)).statusCode, 200);
  assert.ok(writes.some(item => item.sql.startsWith("UPDATE agent_embedding_provider_settings")));
  assert.ok(!writes.some(item => /\b(?:UPDATE|INSERT INTO) agent_provider_settings\b/.test(item.sql)));
  const embeddingWrite = writes.find(item => item.sql.startsWith("INSERT INTO agent_embedding_provider_settings"))!;
  assert.equal(decryptAtRest(String(embeddingWrite.values[2]), config.DATA_ENCRYPTION_KEY), "stored-key");
  writes.length = 0;
  assert.equal((await call(false, { ...body, apiKey: "reply-key" })).statusCode, 200);
  assert.ok(writes.some(item => item.sql.startsWith("UPDATE agent_provider_settings")));
  assert.ok(!writes.some(item => item.sql.includes("agent_embedding_provider_settings")));
  assert.ok(!JSON.stringify(writes.filter(item => item.sql.includes("audit_log"))).includes("reply-key"));
  for (const path of ["agent-provider", "agent-embedding-provider"]) {
    assert.equal((await app.inject({ url: `/api/v1/admin/${path}`, headers: headers("supervisor") })).statusCode, 403);
    const response = await app.inject({ url: `/api/v1/admin/${path}`, headers: headers() });
    assert.equal(response.statusCode, 200);
    assert.equal(response.headers["cache-control"], "no-store");
    assert.equal(response.json().data.length, 4);
  }
});
