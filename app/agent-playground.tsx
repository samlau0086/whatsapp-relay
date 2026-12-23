"use client";

import { useEffect, useRef, useState } from "react";
import { Bot, Plus, Save, Send, ThumbsDown, ThumbsUp } from "lucide-react";
import { authorizedFetch } from "./auth-session";
import { Button, Dialog, FormField, IconButton } from "./ui";

type Rules = { instructions: string; revision: number };
type Session = { id: string; created_at: string };
type Turn = {
  id: string; session_id?: string; user_text: string; response: { reply: string; replyZh?: string; decision: string; reason?: string };
  vote: "up" | "down" | null; feedback_reason: string;
  context_snapshot: { harnessRevision: number; harnessRules: string; model: string };
};
type Feedback = { summary: { up: number; down: number }; data: Turn[] };
export function AgentPlayground({ accountId, token, onToken, onStateChange, request }: {
  accountId: string; token: string; onToken: (token: string) => void;
  onStateChange?: (state: { busy: boolean; dirty: boolean }) => void;
  request?: (path: string, method: string, body?: unknown) => Promise<unknown>;
}) {
  const [rules, setRules] = useState<Rules | null>(null), [instructions, setInstructions] = useState("");
  const [sessions, setSessions] = useState<Session[]>([]), [sessionId, setSessionId] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]), [text, setText] = useState("");
  const [loading, setLoading] = useState(true), [busy, setBusy] = useState(false), [error, setError] = useState(""), [status, setStatus] = useState("");
  const [feedback, setFeedback] = useState<Turn | null>(null), [reason, setReason] = useState("");
  const [samples, setSamples] = useState<Feedback>({ summary: { up: 0, down: 0 }, data: [] });
  const [sampleError, setSampleError] = useState(""), [filter, setFilter] = useState("all");
  const lock = useRef(false), alive = useRef(true), sequence = useRef(0);
  const retry = useRef<{ id: string; text: string; session: string } | null>(null);
  const messages = useRef<HTMLDivElement>(null);
  const base = `/api/v1/accounts/${accountId}/agent-playground`;
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  async function api<T>(path: string, method = "GET", body?: unknown): Promise<T> {
    if (request) return await request(path, method, body) as T;
    const result = await authorizedFetch(base + path, token, { method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });
    if (!alive.current) throw new Error("请求已取消");
    if (result.token !== token) onToken(result.token);
    const data = await result.response.json();
    if (!result.response.ok) throw new Error(data.message ?? "请求失败，请稍后重试");
    return data as T;
  }
  async function load() {
    setLoading(true); setError("");
    try {
      const [saved, list] = await Promise.all([api<Rules>("/rules"), api<{ data: Session[] }>("/sessions")]);
      setRules(saved); setInstructions(saved.instructions); setSessions(list.data);
      await refreshFeedback();
      if (list.data[0]) { setSessionId(list.data[0].id); setTurns((await api<{ data: Turn[] }>(`/sessions/${list.data[0].id}`)).data); }
    } catch (e) { if (alive.current) setError((e as Error).message); }
    finally { if (alive.current) setLoading(false); }
  }
  async function refreshFeedback() {
    try { setSamples(await api<Feedback>("/feedback")); setSampleError(""); }
    catch { if (alive.current) setSampleError("评分样本读取失败，请刷新重试"); }
  }
  useEffect(() => { const timer = setTimeout(() => void load(), 0); return () => clearTimeout(timer); /* 账号变化由父层 key 隔离。 */ }, [accountId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (messages.current) messages.current.scrollTop = messages.current.scrollHeight; }, [turns.length, sessionId]);
  async function run(action: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError(""); setStatus("");
    try { await action(); } catch (e) { if (alive.current) setError((e as Error).message); }
    finally { lock.current = false; if (alive.current) setBusy(false); }
  }
  async function selectSession(id: string) {
    const ticket = ++sequence.current;
    await run(async () => {
      const result = await api<{ data: Turn[] }>(`/sessions/${id}`);
      if (ticket !== sequence.current) return;
      setSessionId(id); setTurns(result.data); setText(""); retry.current = null;
    });
  }
  async function send() {
    if (!text.trim() || !rules || instructions !== rules.instructions) return;
    await run(async () => {
      let current = sessionId;
      if (!current) {
        const created = await api<Session>("/sessions", "POST");
        current = created.id; setSessionId(current); setSessions(items => [created, ...items]);
      }
      const pending = retry.current?.text === text.trim() && retry.current.session === current
        ? retry.current : { id: crypto.randomUUID(), text: text.trim(), session: current };
      retry.current = pending;
      const turn = await api<Turn>(`/sessions/${current}/turns`, "POST", { requestId: pending.id, text: pending.text });
      setTurns(items => items.some(item => item.id === turn.id) ? items : [...items, turn]);
      setText(""); retry.current = null;
    });
  }
  async function vote(turn: Turn, value: "up" | "down", note = "") {
    await run(async () => {
      const saved = await api<Turn>(`/sessions/${sessionId}/turns/${turn.id}/feedback`, "PUT", { vote: value, reason: note });
      setTurns(items => items.map(item => item.id === saved.id ? saved : item)); setFeedback(null); setStatus("反馈已保存");
      await refreshFeedback();
    });
  }
  const dirty = rules !== null && instructions !== rules.instructions;
  useEffect(() => { onStateChange?.({ busy: busy || loading, dirty }); }, [busy, loading, dirty, onStateChange]);
  useEffect(() => {
    const beforeUnload = (event: BeforeUnloadEvent) => { if (dirty || busy) event.preventDefault(); };
    window.addEventListener("beforeunload", beforeUnload);
    return () => window.removeEventListener("beforeunload", beforeUnload);
  }, [dirty, busy]);
  return <section className="rd-playground" aria-label="Agent Playground">
    <header className="rd-playground-heading"><h3><Bot size={18} /> Playground 与 Harness</h3><span>完全自动回复</span></header>
    {loading ? <p role="status">正在载入 Playground…</p> : <>
      <div className="rd-playground-workspace">
      <div className="rd-playground-chat">
      <div className="rd-playground-toolbar">
        <FormField label="模拟会话">{props => <select {...props} disabled={busy} value={sessionId} onChange={e => void selectSession(e.target.value)}>
          {!sessionId && <option value="">新会话</option>}{sessionId && !sessions.some(item => item.id === sessionId) && <option value={sessionId}>评分来源会话</option>}{sessions.map((s, i) => <option key={s.id} value={s.id}>{new Date(s.created_at).toLocaleString("zh-CN")} · {i + 1}</option>)}
        </select>}</FormField>
        <Button icon={Plus} disabled={busy} onClick={() => void run(async () => {
          const created = await api<Session>("/sessions", "POST"); setSessions(items => [created, ...items]); setSessionId(created.id); setTurns([]); setText(""); retry.current = null;
        })}>新建会话</Button>
      </div>
      <div className="rd-playground-messages" ref={messages} role="log" aria-label="模拟对话">
        {!turns.length && <p className="rd-playground-empty">尚无模拟消息</p>}
        {turns.map(turn => <article key={turn.id} className="rd-playground-turn">
          <div className="rd-playground-user"><b>你</b><p>{turn.user_text}</p></div>
          <div className="rd-playground-agent"><b>Agent</b><p>{turn.response.reply || "此历史轮次未生成回复，可重新发送测试。"}</p>
            {!turn.response.reply && turn.response.reason && <p className="rd-playground-note">决策原因：{turn.response.reason}</p>}
            <div className="rd-playground-votes">
              <IconButton icon={ThumbsUp} label="赞同此回复" aria-pressed={turn.vote === "up"} disabled={busy} onClick={() => void vote(turn, "up")} />
              <IconButton icon={ThumbsDown} label="不赞同此回复" aria-pressed={turn.vote === "down"} disabled={busy} onClick={() => { setFeedback(turn); setReason(turn.feedback_reason); setError(""); }} />
              {turn.vote && <small>{turn.vote === "up" ? "已赞同" : "已提交负向反馈"}</small>}
            </div>
            {turn.vote === "down" && turn.feedback_reason && <p className="rd-playground-note">反馈：{turn.feedback_reason}</p>}
            <details><summary>本轮规则 · v{turn.context_snapshot.harnessRevision}</summary><p>{turn.context_snapshot.harnessRules || "无附加规则"}</p><small>{turn.context_snapshot.model}</small></details>
          </div>
        </article>)}
        {busy && <p role="status">正在处理…</p>}
      </div>
      <form className="rd-playground-composer" onSubmit={e => { e.preventDefault(); void send(); }}>
        <FormField label="模拟客户消息" hint={dirty ? "请先保存 Harness 规则" : "使用已保存的账号人设、语言与知识库配置"}>
          {props => <textarea {...props} value={text} maxLength={8000} rows={3} disabled={busy || !rules} onChange={e => setText(e.target.value)} />}
        </FormField>
        <Button icon={Send} variant="primary" type="submit" disabled={busy || !text.trim() || dirty || !rules}>发送</Button>
      </form>
      </div>
      <aside className="rd-playground-harness" aria-label="Harness">
      <details className="rd-playground-rules" open>
        <summary>Harness 规则 · v{rules?.revision ?? 0}{dirty ? " · 未保存" : ""}</summary>
        <details><summary>内置回复约束（只读）</summary><p>仅依据已提供的消息、产品与知识回答；不编造价格、政策或订单状态；不能核实的信息应明确说明并澄清；不承诺未执行的付款、退款或订单操作。完全自动模式不请求人工确认。</p></details>
        <FormField label="账号 Harness 规则" hint="保存后用于模拟与正式自动回复；评分作为独立样本保存。">
          {props => <textarea {...props} rows={5} maxLength={8000} disabled={busy || !rules} value={instructions} onChange={e => setInstructions(e.target.value)} />}
        </FormField>
        <div className="rd-playground-toolbar"><Button icon={Save} disabled={!dirty || busy} onClick={() => void run(async () => {
          const saved = await api<Rules>("/rules", "PUT", { instructions, revision: rules!.revision });
          setRules(saved); setInstructions(saved.instructions); setStatus("Harness 规则已保存");
        })}>保存规则</Button><Button disabled={busy} onClick={() => void run(async () => {
          const saved = await api<Rules>("/rules"); setRules(saved); setStatus("已载入最新版本；当前草稿保留，可合并后保存");
        })}>载入最新版本</Button></div>
      </details>
      <section className="rd-harness-feedback" aria-label="Harness 评分样本">
        <h4>评分样本</h4>
        <p className="rd-harness-counts" aria-live="polite"><span>赞同 {samples.summary.up}</span><span>不赞同 {samples.summary.down}</span></p>
        <div className="rd-playground-toolbar">
          <FormField label="评分筛选">{props => <select {...props} value={filter} onChange={e => setFilter(e.target.value)}><option value="all">全部评分</option><option value="down">不赞同</option><option value="up">赞同</option></select>}</FormField>
          <Button disabled={busy} onClick={() => void run(refreshFeedback)}>刷新样本</Button>
        </div>
        {sampleError && <p role="alert">{sampleError}</p>}
        {!sampleError && !samples.data.some(item => filter === "all" || item.vote === filter) && <p className="rd-playground-empty">暂无对应评分</p>}
        <div className="rd-harness-samples">
          {samples.data.filter(item => filter === "all" || item.vote === filter).map(item => <article key={item.id} className="rd-harness-sample">
            <div className="rd-harness-sample-heading">{item.vote === "up" ? <ThumbsUp size={14}/> : <ThumbsDown size={14}/>}<b>{item.vote === "up" ? "赞同" : "不赞同"}</b><small>规则 v{item.context_snapshot.harnessRevision}</small></div>
            <p>{item.user_text}</p>
            <p className="rd-playground-note">原因：{item.feedback_reason || "未填写"}</p>
            <details><summary>查看回复与规则</summary><p>{item.response.reply || "此历史轮次没有回复正文"}</p><p>{item.context_snapshot.harnessRules || "无附加规则"}</p><small>{item.context_snapshot.model}</small></details>
            {item.vote === "down" && item.feedback_reason && <Button size="compact" disabled={busy || !rules || instructions.length + item.feedback_reason.length + 1 > 8000} onClick={() => { setInstructions(value => [value, item.feedback_reason].filter(Boolean).join("\n")); setStatus("已加入规则草稿，请编辑并保存后生效"); }}>加入规则草稿</Button>}
            {item.session_id && item.session_id !== sessionId && <Button size="compact" disabled={busy} onClick={() => void selectSession(item.session_id!)}>查看会话</Button>}
          </article>)}
        </div>
        <small>当前账号下你的全部会话；展示最近 100 条评分。</small>
      </section>
      </aside>
      </div>
    </>}
    {error && !feedback && <div role="alert">{error}{!rules && <Button onClick={() => void load()}>重试载入</Button>}</div>}
    {status && <p role="status">{status}</p>}
    <Dialog open={feedback !== null} title="不赞同此回复" busy={busy} onRequestClose={() => setFeedback(null)}
      footer={<><Button disabled={busy} onClick={() => setFeedback(null)}>取消</Button><Button variant="primary" loading={busy} onClick={() => feedback && void vote(feedback, "down", reason)}>提交反馈</Button></>}>
      <FormField label="原因（可选）">{props => <textarea {...props} rows={4} maxLength={2000} value={reason} onChange={e => setReason(e.target.value)} />}</FormField>
      {error && <p role="alert">{error}</p>}
    </Dialog>
  </section>;
}
