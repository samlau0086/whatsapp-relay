// 仅供公开验收台使用，数据保存在内存，不调用任何业务接口。
export function createPlaygroundFixture() {
  let rules = { instructions: "回答简洁，报价前先确认采购数量。", revision: 1 };
  const sessions = [{ id: "lab-session", created_at: "2026-12-23T09:00:00Z" }];
  type Turn = { id: string; user_text: string; response: { decision: string; reply: string }; vote: string | null; feedback_reason: string; context_snapshot: { harnessRevision: number; harnessRules: string; model: string } };
  const turns: Record<string, Turn[]> = {
    "lab-session": [{ id: "lab-turn", user_text: "你好，我想了解产品报价。", response: { decision: "auto_reply", reply: "您好，请问您需要哪款产品，预计采购多少件？" }, vote: null, feedback_reason: "", context_snapshot: { harnessRevision: 1, harnessRules: rules.instructions, model: "验收模拟" } }],
  };
  return async (path: string, method: string, body?: unknown) => {
    const data = body as Record<string, unknown> | undefined;
    if (path === "/feedback") {
      const samples = Object.entries(turns).flatMap(([session_id, items]) => items.filter(item => item.vote).map(item => ({ ...item, session_id })));
      return { summary: { up: samples.filter(item => item.vote === "up").length, down: samples.filter(item => item.vote === "down").length }, data: samples };
    }
    if (path === "/rules") {
      if (method === "PUT") rules = { instructions: String(data!.instructions), revision: rules.revision + 1 };
      return { ...rules };
    }
    if (path === "/sessions") {
      if (method === "GET") return { data: [...sessions] };
      const session = { id: crypto.randomUUID(), created_at: new Date().toISOString() };
      sessions.unshift(session); turns[session.id] = []; return session;
    }
    const parts = path.split("/"), session = parts[2];
    if (parts.length === 3) return { data: [...turns[session]] };
    if (parts.at(-1) === "feedback") {
      const turn = turns[session].find(item => item.id === parts[4])!;
      turn.vote = String(data!.vote); turn.feedback_reason = String(data!.reason ?? "");
      return { ...turn };
    }
    const turn: Turn = {
      id: crypto.randomUUID(), user_text: String(data!.text), response: { decision: "auto_reply", reply: "您好，请问您需要哪款产品，预计采购多少件？" },
      vote: null, feedback_reason: "", context_snapshot: { harnessRevision: rules.revision, harnessRules: rules.instructions, model: "验收模拟" },
    };
    turns[session].push(turn); return turn;
  };
}

export function createAgentProviderFixture() {
  const values = { reply: { provider: "openai_compatible", enabled: true, api_key: "lab-reply-key", base_url: "https://reply.example.invalid/v1", model: "lab-reply-model" },
    embedding: { provider: "openai_compatible", enabled: true, api_key: "lab-embedding-key", base_url: "https://embedding.example.invalid/v1", model: "lab-embedding-model" } };
  return async (path: string, method: string, body?: unknown) => {
    const kind = path.includes("embedding") ? "embedding" : "reply";
    if (method === "PUT") {
      const data = body as { enabled: boolean; apiKey?: string; baseUrl: string; model: string };
      values[kind] = { ...values[kind], enabled: data.enabled, api_key: data.apiKey || values[kind].api_key, base_url: data.baseUrl, model: data.model };
    }
    return { data: [{ ...values[kind] }] };
  };
}
