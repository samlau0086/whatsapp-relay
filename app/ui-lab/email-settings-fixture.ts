import type { authorizedFetch } from "../auth-session";

// 仅在内存中保存独立验收数据，不调用业务或 Provider API。
export function createEmailSettingsFixture(): typeof authorizedFetch {
  let providers = [{
    id: "lab-resend", name: "网站客服发信", provider: "resend", enabled: true,
    isDefault: true, configured: true, fromName: "客服团队", fromEmail: "support@example.com",
    replyTo: "", host: "", port: 587, tls: "starttls", username: "", secret: "",
  }];
  const bindings: Record<string, string> = {};
  return async (path, token, init) => {
    const data = init?.body ? JSON.parse(String(init.body)) : {};
    let body: unknown = { saved: true };
    if (!init?.method) {
      body = { data: providers, bindings: Object.entries(bindings).map(([account_id, provider_id]) => ({account_id, provider_id})) };
    } else if (path.includes("email-provider-bindings")) {
      const id = path.split("/").at(-1)!;
      if (data.providerId) bindings[id] = data.providerId;
      else delete bindings[id];
    } else if (!path.endsWith("/test")) {
      const id = path.split("/").at(-1)!;
      if (data.isDefault) providers = providers.map(item => ({ ...item, isDefault: false }));
      providers = [...providers.filter(item => item.id !== id), { ...data, id, configured: true, secret: "" }];
    }
    return { token, response: new Response(JSON.stringify(body), {status: 200}) };
  };
}
