import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { authenticate } from "./auth.js";
import { pool, transaction } from "./db.js";
import { config } from "./config.js";
import { decryptAtRest, encryptAtRest } from "./security.js";

const defaults = [
  { provider: "openai", base_url: "https://api.openai.com/v1", model: "gpt-5.6-luna", embedding_model: "text-embedding-3-small" },
  { provider: "openrouter", base_url: "https://openrouter.ai/api/v1", model: "openai/gpt-oss-20b", embedding_model: "openai/text-embedding-3-small" },
  { provider: "siliconflow", base_url: "https://api.siliconflow.cn/v1", model: "deepseek-ai/DeepSeek-V3.2", embedding_model: "Qwen/Qwen3-Embedding-4B" },
  { provider: "openai_compatible", base_url: "", model: "", embedding_model: "" },
];
const schema = z.object({
  enabled: z.boolean(), apiKey: z.string().max(16000).optional(),
  baseUrl: z.string().trim().url().max(2000).refine(value => /^https?:\/\//i.test(value)),
  model: z.string().trim().min(1).max(300),
  embeddingModel: z.string().trim().min(1).max(300).optional(),
});

export function registerAgentProviderRoutes(app: FastifyInstance) {
  for (const embedding of [false, true]) {
    const table = embedding ? "agent_embedding_provider_settings" : "agent_provider_settings";
    const path = embedding ? "/api/v1/admin/agent-embedding-provider" : "/api/v1/admin/agent-provider";
    app.get(path, { preHandler: authenticate }, async (request, reply) => {
      if (request.principal?.role !== "admin") return reply.code(403).send({ error: "admin_required" });
      reply.header("cache-control", "no-store");
      const rows = await pool.query(`SELECT provider,enabled,base_url,model,${embedding ? "model AS embedding_model" : "embedding_model"},api_key_encrypted,updated_at FROM ${table} ORDER BY provider`);
      return { data: defaults.map(item => {
        const row = rows.rows.find(value => value.provider === item.provider);
        return row ? { provider: row.provider, enabled: Boolean(row.enabled), key_configured: Boolean(row.api_key_encrypted),
          api_key: row.api_key_encrypted ? decryptAtRest(row.api_key_encrypted, config.DATA_ENCRYPTION_KEY) : "",
          base_url: row.base_url, model: row.model, embedding_model: row.embedding_model, updated_at: row.updated_at }
          : { ...item, model: embedding ? item.embedding_model : item.model, enabled: false, key_configured: false, api_key: "", updated_at: null };
      }) };
    });
    app.put(`${path}/:provider`, { preHandler: authenticate }, async (request, reply) => {
      if (request.principal?.role !== "admin") return reply.code(403).send({ error: "admin_required" });
      const { provider } = request.params as { provider: string };
      if (!defaults.some(item => item.provider === provider)) return reply.code(404).send({ error: "not_found" });
      const parsed = schema.safeParse(request.body);
      if (!parsed.success) return reply.code(400).send({ error: "invalid_request" });
      const body = parsed.data;
      const current = await pool.query(`SELECT api_key_encrypted FROM ${table} WHERE provider=$1`, [provider]);
      const encrypted = body.apiKey?.trim() ? encryptAtRest(body.apiKey.trim(), config.DATA_ENCRYPTION_KEY) : current.rows[0]?.api_key_encrypted ?? null;
      if (body.enabled && !encrypted) return reply.code(400).send({ error: "api_key_required" });
      await transaction(async client => {
        // 固定锁顺序，串行化同类配置启用，互不影响另一类 Provider。
        await client.query("SELECT pg_advisory_xact_lock($1)", [embedding ? 11902 : 11901]);
        if (body.enabled) await client.query(`UPDATE ${table} SET enabled=false,updated_at=now() WHERE provider<>$1`, [provider]);
        if (embedding) {
          await client.query(`INSERT INTO ${table}(provider,enabled,api_key_encrypted,base_url,model) VALUES($1,$2,$3,$4,$5) ON CONFLICT(provider) DO UPDATE SET enabled=EXCLUDED.enabled,api_key_encrypted=EXCLUDED.api_key_encrypted,base_url=EXCLUDED.base_url,model=EXCLUDED.model,updated_at=now()`, [provider, body.enabled, encrypted, body.baseUrl, body.model]);
        } else {
          await client.query(`INSERT INTO ${table}(provider,enabled,api_key_encrypted,base_url,model,embedding_model) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(provider) DO UPDATE SET enabled=EXCLUDED.enabled,api_key_encrypted=EXCLUDED.api_key_encrypted,base_url=EXCLUDED.base_url,model=EXCLUDED.model,updated_at=now()`, [provider, body.enabled, encrypted, body.baseUrl, body.model, body.embeddingModel ?? defaults.find(item => item.provider === provider)!.embedding_model]);
        }
        await client.query("INSERT INTO audit_log(actor_type,actor_id,action,target_type,target_id,metadata) VALUES('user',$1,$2,'agent_provider',$3,$4)", [request.principal!.id, embedding ? "agent.embedding_provider.update" : "agent.provider.update", provider, JSON.stringify({ enabled: body.enabled, baseUrl: body.baseUrl, model: body.model })]);
      });
      return { provider, enabled: body.enabled, keyConfigured: Boolean(encrypted) };
    });
  }
}
