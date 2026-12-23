import type { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";
import { z } from "zod";
import type { PoolClient } from "pg";
import { authenticate, canAccessAccount } from "./auth.js";
import { pool, transaction } from "./db.js";
import { generatePlaygroundReply, type AgentDecision } from "./agent-engine.js";

const uuid = z.string().uuid();
const rulesSchema = z.object({ instructions: z.string().max(8000), revision: z.number().int().min(0) });
const turnSchema = z.object({ requestId: uuid, text: z.string().trim().min(1).max(8000) });
const feedbackSchema = z.object({ vote: z.enum(["up", "down"]), reason: z.string().max(2000).default("") });
type PlaygroundGenerator = (
  accountId: string, text: string,
  history: Array<{ user_text: string; response: AgentDecision; created_at: string }>,
  database: Pick<PoolClient, "query">,
) => Promise<{ decision: AgentDecision; snapshot: Record<string, unknown> }>;

export function registerAgentPlaygroundRoutes(app: FastifyInstance, generate: PlaygroundGenerator = generatePlaygroundReply) {
  async function access(request: FastifyRequest, reply: FastifyReply) {
    const { id } = request.params as { id: string };
    if (request.principal?.kind !== "user" || !["admin", "supervisor"].includes(request.principal.role ?? "")) {
      return reply.code(403).send({ error: "supervisor_required" });
    }
    if (!uuid.safeParse(id).success) return reply.code(400).send({ error: "invalid_account" });
    if (!canAccessAccount(request.principal, id)) return reply.code(404).send({ error: "not_found" });
    const account = await pool.query("SELECT id FROM channel_accounts WHERE id=$1", [id]);
    if (!account.rowCount) return reply.code(404).send({ error: "not_found" });
  }
  const options = { preHandler: [authenticate, access] };
  const base = "/api/v1/accounts/:id/agent-playground";
  app.get(`${base}/feedback`, options, async request => {
    const { id } = request.params as { id: string };
    const values = [id, request.principal!.id];
    const summary = await pool.query("SELECT count(*) FILTER (WHERE t.vote='up')::int up,count(*) FILTER (WHERE t.vote='down')::int down FROM agent_playground_turns t JOIN agent_playground_sessions s ON s.id=t.session_id WHERE s.account_id=$1 AND s.created_by=$2", values);
    const samples = await pool.query("SELECT t.id,t.session_id,t.user_text,t.response,t.vote,t.feedback_reason,t.feedback_at,jsonb_build_object('harnessRevision',t.context_snapshot->'harnessRevision','harnessRules',t.context_snapshot->'harnessRules','model',t.context_snapshot->'model') context_snapshot FROM agent_playground_turns t JOIN agent_playground_sessions s ON s.id=t.session_id WHERE s.account_id=$1 AND s.created_by=$2 AND t.vote IS NOT NULL ORDER BY t.feedback_at DESC,t.id DESC LIMIT 100", values);
    return { summary: summary.rows[0], data: samples.rows };
  });
  app.get(`${base}/rules`, options, async request => {
    const { id } = request.params as { id: string };
    return (await pool.query("SELECT instructions,revision,updated_at FROM agent_harness_rules WHERE account_id=$1", [id])).rows[0]
      ?? { instructions: "", revision: 0 };
  });
  app.put(`${base}/rules`, options, async (request, reply) => {
    const parsed = rulesSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "invalid_request" });
    const { id } = request.params as { id: string }, { instructions, revision } = parsed.data;
    const saved = await transaction(async client => {
      await client.query("INSERT INTO agent_harness_rules(account_id) VALUES($1) ON CONFLICT DO NOTHING", [id]);
      const result = await client.query("UPDATE agent_harness_rules SET instructions=$2,revision=revision+1,updated_at=now() WHERE account_id=$1 AND revision=$3 RETURNING instructions,revision,updated_at", [id, instructions, revision]);
      if (result.rowCount) await client.query("INSERT INTO audit_log(actor_type,actor_id,action,target_type,target_id,metadata) VALUES('user',$1,'agent.harness.update','account',$2,$3)", [request.principal!.id, id, JSON.stringify({ revision: revision + 1 })]);
      return result.rows[0];
    });
    if (!saved) return reply.code(409).send({ error: "rules_conflict", message: "规则已被其他人修改，请重新载入后合并。" });
    return saved;
  });
  app.get(`${base}/sessions`, options, async request => {
    const { id } = request.params as { id: string };
    return { data: (await pool.query("SELECT id,created_at FROM agent_playground_sessions WHERE account_id=$1 AND created_by=$2 ORDER BY created_at DESC,id DESC LIMIT 50", [id, request.principal!.id])).rows };
  });
  app.post(`${base}/sessions`, options, async (request, reply) => {
    const { id } = request.params as { id: string };
    return reply.code(201).send((await pool.query("INSERT INTO agent_playground_sessions(account_id,created_by) VALUES($1,$2) RETURNING id,created_at", [id, request.principal!.id])).rows[0]);
  });
  async function ownsSession(accountId: string, sessionId: string, userId: string) {
    return uuid.safeParse(sessionId).success && Boolean((await pool.query("SELECT id FROM agent_playground_sessions WHERE id=$1 AND account_id=$2 AND created_by=$3", [sessionId, accountId, userId])).rowCount);
  }
  app.get(`${base}/sessions/:sessionId`, options, async (request, reply) => {
    const { id, sessionId } = request.params as { id: string; sessionId: string };
    if (!await ownsSession(id, sessionId, request.principal!.id)) return reply.code(404).send({ error: "not_found" });
    return { data: (await pool.query("SELECT * FROM agent_playground_turns WHERE session_id=$1 ORDER BY created_at,id", [sessionId])).rows };
  });
  app.post(`${base}/sessions/:sessionId/turns`, options, async (request, reply) => {
    const { id, sessionId } = request.params as { id: string; sessionId: string };
    const parsed = turnSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "invalid_request" });
    if (!await ownsSession(id, sessionId, request.principal!.id)) return reply.code(404).send({ error: "not_found" });
    const { requestId, text } = parsed.data;
    try {
      const turn = await transaction(async client => {
        // 同一会话只运行一轮生成；重试复用已保存结果。
        const lock = await client.query("SELECT pg_try_advisory_xact_lock(hashtextextended($1,118)) locked", [sessionId]);
        if (!lock.rows[0]?.locked) return "busy" as const;
        const existing = await client.query("SELECT * FROM agent_playground_turns WHERE session_id=$1 AND request_id=$2", [sessionId, requestId]);
        if (existing.rowCount) return existing.rows[0].user_text === text ? existing.rows[0] : "conflict" as const;
        const history = await client.query("SELECT user_text,response,created_at FROM agent_playground_turns WHERE session_id=$1 ORDER BY created_at DESC,id DESC LIMIT 20", [sessionId]);
        const generated = await generate(id, text, history.rows.reverse(), client);
        return (await client.query("INSERT INTO agent_playground_turns(session_id,request_id,user_text,response,context_snapshot) VALUES($1,$2,$3,$4,$5) RETURNING *", [sessionId, requestId, text, JSON.stringify(generated.decision), JSON.stringify(generated.snapshot)])).rows[0];
      });
      if (turn === "busy") return reply.code(409).send({ error: "session_busy", message: "此会话正在生成回复，请稍后重试。" });
      if (turn === "conflict") return reply.code(409).send({ error: "request_conflict", message: "重试内容与原请求不一致。" });
      return turn;
    } catch (error) {
      request.log.error({ err: error }, "playground generation failed");
      const cause = error instanceof Error ? error.message : "";
      const message = cause === "agent_playground_reply_required" ? "模型连续返回空回复或忽略，请调整回复模型或 Harness 规则后重试。"
        : cause === "embedding_provider_not_configured" ? "请先配置并启用 text-embedding Provider，或取消分配知识库。"
        : cause.startsWith("embedding_provider_") ? "知识检索失败，请检查独立的 text-embedding 配置及 1536 维向量设置。"
        : "生成失败，请检查回复与建议 Provider 配置后重试。";
      return reply.code(502).send({ error: "generation_failed", message });
    }
  });
  app.put(`${base}/sessions/:sessionId/turns/:turnId/feedback`, options, async (request, reply) => {
    const { id, sessionId, turnId } = request.params as { id: string; sessionId: string; turnId: string };
    const parsed = feedbackSchema.safeParse(request.body);
    if (!parsed.success || !uuid.safeParse(turnId).success) return reply.code(400).send({ error: "invalid_request" });
    if (!await ownsSession(id, sessionId, request.principal!.id)) return reply.code(404).send({ error: "not_found" });
    const { vote, reason } = parsed.data;
    const result = await pool.query("UPDATE agent_playground_turns SET vote=$3,feedback_reason=$4,feedback_at=now() WHERE id=$1 AND session_id=$2 RETURNING *", [turnId, sessionId, vote, vote === "down" ? reason.trim() : ""]);
    if (!result.rowCount) return reply.code(404).send({ error: "not_found" });
    return result.rows[0];
  });
}
