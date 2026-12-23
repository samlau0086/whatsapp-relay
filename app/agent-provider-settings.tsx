"use client";

import { useEffect, useRef, useState } from "react";
import { Copy, Eye, EyeOff, Save } from "lucide-react";
import { authorizedFetch } from "./auth-session";
import { Button, FormField, IconButton } from "./ui";

type Provider = { provider: string; enabled: boolean; api_key: string; base_url: string; model: string };
type ProviderProps = { token: string; onToken: (token: string) => void; request?: (path: string, method: string, body?: unknown) => Promise<unknown> };
export function AgentProviderSettings({ token, onToken, request }: ProviderProps) {
  return <section className="rd-agent-providers" aria-label="Agent Provider">
    <ProviderEditor token={token} onToken={onToken} request={request} embedding={false} />
    <ProviderEditor token={token} onToken={onToken} request={request} embedding />
  </section>;
}
function ProviderEditor({ token, onToken, request, embedding }: ProviderProps & { embedding: boolean }) {
  const [items, setItems] = useState<Provider[]>([]), [selected, setSelected] = useState("");
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [status, setStatus] = useState(""), [visible, setVisible] = useState(false);
  const lock = useRef(false);
  const alive = useRef(true);
  const path = embedding ? "/api/v1/admin/agent-embedding-provider" : "/api/v1/admin/agent-provider";
  const title = embedding ? "Text Embedding" : "Agent 回复与建议";
  async function api(url: string, method = "GET", body?: unknown) {
    if (request) return request(url, method, body);
    const result = await authorizedFetch(url, token, { method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });
    if (!alive.current) throw new Error("请求已取消");
    if (result.token !== token) onToken(result.token);
    if (!result.response.ok) throw new Error(method === "GET" ? "Provider 配置读取失败" : "保存失败，请检查 Endpoint、模型及 API Key");
    return result.response.json();
  }
  async function load() {
    const body = await api(path) as { data: Provider[] };
    if (!alive.current) return;
    setItems(body.data); setSelected(body.data.find(item => item.enabled)?.provider ?? body.data[0]?.provider ?? "");
  }
  useEffect(() => {
    alive.current = true;
    const timer = setTimeout(() => void load().catch(e => { if (alive.current) setError((e as Error).message); }), 0);
    return () => { alive.current = false; clearTimeout(timer); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const provider = items.find(item => item.provider === selected);
  const patch = (change: Partial<Provider>) => { setStatus(""); setItems(values => values.map(item => item.provider === selected ? { ...item, ...change } : item)); };
  async function save() {
    if (!provider || lock.current) return;
    lock.current = true; setBusy(true); setError(""); setStatus("");
    try {
      await api(`${path}/${selected}`, "PUT", { enabled: provider.enabled, apiKey: provider.api_key.trim() || undefined, baseUrl: provider.base_url, model: provider.model });
      setItems(values => values.map(item => item.provider !== selected && provider.enabled ? { ...item, enabled: false } : item));
      setStatus("配置已保存");
    } catch (e) { setError((e as Error).message); }
    finally { lock.current = false; setBusy(false); }
  }
  return <section className="rd-provider-editor" aria-label={title}>
    <h3>{title}</h3>
    <FormField label={`${title} Provider`}>{props => <select {...props} disabled={busy || !items.length} value={selected} onChange={e => { setSelected(e.target.value); setVisible(false); setError(""); setStatus(""); }}>
      {items.map(item => <option key={item.provider} value={item.provider}>{({ openai: "OpenAI", openrouter: "OpenRouter", siliconflow: "SiliconFlow", openai_compatible: "OpenAI Compatible" } as Record<string, string>)[item.provider]}</option>)}
    </select>}</FormField>
    {provider ? <fieldset disabled={busy}>
      <label className="rd-provider-enabled"><input type="checkbox" checked={provider.enabled} onChange={e => patch({ enabled: e.target.checked })} />启用此 Provider</label>
      <FormField label="API Key">{props => <div className="rd-provider-secret"><input {...props} type={visible ? "text" : "password"} autoComplete="off" value={provider.api_key} onChange={e => patch({ api_key: e.target.value })} />
        <IconButton icon={visible ? EyeOff : Eye} label={visible ? "隐藏 API Key" : "显示 API Key"} onClick={() => setVisible(value => !value)} />
        <IconButton icon={Copy} label="复制 API Key" disabled={!provider.api_key} onClick={async () => {
          try { await navigator.clipboard.writeText(provider.api_key); setStatus("API Key 已复制"); }
          catch { setError("剪贴板不可用，请显示后手动复制"); }
        }} /></div>}</FormField>
      <FormField label="Endpoint">{props => <input {...props} value={provider.base_url} onChange={e => patch({ base_url: e.target.value })} />}</FormField>
      <FormField label={embedding ? "Embedding 模型" : "回复与建议模型"} hint={embedding ? "1536 维；更换模型后须重新索引已有知识。" : undefined}>
        {props => <input {...props} value={provider.model} onChange={e => patch({ model: e.target.value })} />}
      </FormField>
      <Button icon={Save} loading={busy} disabled={!provider.base_url.trim() || !provider.model.trim()} onClick={() => void save()}>保存{embedding ? " Embedding" : "回复"}配置</Button>
    </fieldset> : !error && <p role="status">正在载入配置…</p>}
    {error && <p role="alert">{error}<Button disabled={busy} onClick={() => { setError(""); void load().catch(e => setError((e as Error).message)); }}>重新载入</Button></p>}
    {status && <p role="status">{status}</p>}
  </section>;
}
