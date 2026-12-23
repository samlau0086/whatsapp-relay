// 真实组件、模拟 API；不连接客户、数据库或 Provider。
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import postcss from "postcss";
import tailwindcss from "@tailwindcss/postcss";
import { chromium } from "playwright";

const root = fileURLToPath(new URL("..", import.meta.url));
const entry = `import React from 'react';import {createRoot} from 'react-dom/client';import {AgentPlayground} from './app/agent-playground';import {AgentProviderSettings} from './app/agent-provider-settings';
createRoot(document.getElementById('root')).render(<div className="rd-workspace"><div className="rd-settings-content"><div className="settings-panel"><div className="agent-settings-grid rd-agent-settings"><AgentProviderSettings token="fixture" onToken={()=>{}}/><section className="provider-form agent-card"><h2>账号自动化</h2></section><AgentPlayground accountId="fixture" token="fixture" onToken={()=>{}}/></div></div></div></div>);`;
const bundle = await build({ stdin: { contents: entry, resolveDir: root, loader: "tsx" }, bundle: true, write: false, format: "iife", platform: "browser", define: { "process.env.NODE_ENV": '"production"', "process.env.NEXT_PUBLIC_RELAY_API_URL": '""' } });
const css = [(await postcss([tailwindcss()]).process(await readFile(resolve(root, "app/globals.css"), "utf8"), { from: resolve(root, "app/globals.css") })).css,
  await readFile(resolve(root, "app/ui/ui.css"), "utf8"), await readFile(resolve(root, "app/agent-playground.css"), "utf8")].join("\n");
const server = createServer((req, res) => {
  if (req.url === "/bundle.js") { res.setHeader("content-type", "text/javascript"); return res.end(bundle.outputFiles[0].text); }
  res.setHeader("content-type", "text/html; charset=utf-8");
  res.end(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}html,body{height:auto;overflow:visible}body{padding:12px}</style><div id="root"></div><script src="/bundle.js"></script></html>`);
});
await new Promise(done => server.listen(0, "127.0.0.1", done));
let browser;
try {
  browser = await chromium.launch({ headless: true });
  await mkdir(resolve(root, "outputs/agent-playground"), { recursive: true });
  for (const viewport of [{ width: 1440, height: 1000 }, { width: 390, height: 844 }, { width: 320, height: 568 }, { width: 844, height: 390 }]) {
    const page = await browser.newPage({ viewport }), errors = [], requests = [];
    let failSend = false, failVote = false, failRules = false, failSamples = false, rules = { instructions: "先确认采购数量", revision: 1 };
    let turns = [], sessions = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.route("**/api/v1/**", async route => {
      const req = route.request(), url = new URL(req.url()), path = url.pathname.split("/agent-playground")[1], method = req.method();
      const data = method === "GET" ? undefined : req.postDataJSON();
      if (url.pathname.includes("/admin/agent-")) {
        const embedding = url.pathname.includes("embedding");
        if (method === "GET") return route.fulfill({ json: { data: [{ provider: "openai_compatible", enabled: true, api_key: embedding ? "embed-key" : "reply-key", base_url: embedding ? "https://embed.invalid" : "https://reply.invalid", model: embedding ? "embed-model" : "reply-model" }] } });
        requests.push({ path: url.pathname, method, data });
        return route.fulfill({ json: { enabled: true } });
      }
      assert.ok(path !== undefined, "不应调用其他业务接口");
      requests.push({ path, method, data });
      if (path === "/feedback") {
        if (failSamples) return route.fulfill({ status: 500, json: { message: "样本暂时无法读取" } });
        const samples = turns.filter(item => item.vote);
        return route.fulfill({ json: { summary: { up: samples.filter(item => item.vote === "up").length, down: samples.filter(item => item.vote === "down").length }, data: samples } });
      }
      if (path === "/rules") {
        if (method === "PUT") {
          if (failRules) return route.fulfill({ status: 409, json: { message: "规则版本冲突" } });
          rules = { instructions: data.instructions, revision: rules.revision + 1 };
        }
        return route.fulfill({ json: rules });
      }
      if (path === "/sessions") {
        if (method === "GET") return route.fulfill({ json: { data: sessions } });
        const session = { id: "session-a", created_at: "2026-12-23T09:00:00Z" };
        sessions = [session]; return route.fulfill({ json: session });
      }
      if (path.endsWith("/feedback")) {
        if (failVote) return route.fulfill({ status: 500, json: { message: "反馈暂时无法保存" } });
        const turn = turns.find(t => path.includes(t.id));
        Object.assign(turn, { vote: data.vote, feedback_reason: data.reason });
        return route.fulfill({ json: turn });
      }
      if (path.endsWith("/turns")) {
        if (failSend) return route.fulfill({ status: 502, json: { message: "生成失败，请重试" } });
        const turn = { id: `turn-${turns.length}`, user_text: data.text, response: { reply: "您好，请问预计采购多少件？", decision: "auto_reply" }, vote: null, feedback_reason: "",
          context_snapshot: { harnessRevision: rules.revision, harnessRules: rules.instructions, model: "fixture-model" } };
        turns.push(turn); return route.fulfill({ json: turn });
      }
      return route.fulfill({ json: { data: turns } });
    });
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    const message = page.getByLabel("模拟客户消息");
    await message.waitFor();
    const replyProvider = page.getByRole("region", { name: "Agent 回复与建议", exact: true });
    const embeddingProvider = page.getByRole("region", { name: "Text Embedding", exact: true });
    await replyProvider.getByLabel("回复与建议模型").fill("updated-reply");
    await replyProvider.getByRole("button", { name: "保存回复配置" }).click();
    await replyProvider.getByText("配置已保存", { exact: true }).waitFor();
    assert.equal(await embeddingProvider.getByLabel("Embedding 模型").inputValue(), "embed-model");
    await embeddingProvider.getByRole("button", { name: "保存 Embedding配置" }).click();
    await embeddingProvider.getByText("配置已保存", { exact: true }).waitFor();
    const providerWrites = requests.filter(r => r.path.includes("/admin/"));
    assert.deepEqual(providerWrites.map(r => [r.data.apiKey, r.data.model]), [["reply-key", "updated-reply"], ["embed-key", "embed-model"]]);
    const ruleInput = page.getByLabel("账号 Harness 规则");
    await ruleInput.fill("回答简短；先询问采购数量");
    await message.fill("产品如何报价？");
    assert.equal(await page.getByRole("button", { name: "发送", exact: true }).isDisabled(), true);
    failRules = true; await page.getByRole("button", { name: "保存规则", exact: true }).click();
    await page.getByRole("alert").filter({ hasText: "规则版本冲突" }).waitFor();
    assert.equal(await ruleInput.inputValue(), "回答简短；先询问采购数量");
    failRules = false; await page.getByRole("button", { name: "保存规则", exact: true }).click();
    await page.getByText("Harness 规则 · v2", { exact: true }).waitFor();
    failSend = true; await page.getByRole("button", { name: "发送", exact: true }).click();
    await page.getByRole("alert").filter({ hasText: "生成失败" }).waitFor();
    assert.equal(await message.inputValue(), "产品如何报价？");
    failSend = false; await page.getByRole("button", { name: "发送", exact: true }).click();
    await page.getByText("您好，请问预计采购多少件？", { exact: true }).waitFor();
    const sends = requests.filter(r => r.path.endsWith("/turns"));
    assert.equal(sends.length, 2); assert.equal(sends[0].data.requestId, sends[1].data.requestId);
    await page.getByRole("button", { name: "赞同此回复", exact: true }).click();
    await page.getByRole("button", { name: "赞同此回复", exact: true, pressed: true }).waitFor();
    const harness = page.getByRole("region", { name: "Harness 评分样本" });
    await harness.getByText("赞同 1", { exact: true }).waitFor();
    const down = page.getByRole("button", { name: "不赞同此回复", exact: true });
    await down.click();
    const dialog = page.getByRole("dialog", { name: "不赞同此回复", exact: true });
    await dialog.waitFor(); await page.keyboard.press("Escape");
    assert.equal(await dialog.count(), 0); assert.equal(await down.evaluate(el => el === document.activeElement), true);
    await down.click(); await page.getByLabel("原因（可选）").fill("没有回答交期");
    failVote = true; await dialog.getByRole("button", { name: "提交反馈" }).click();
    await dialog.getByRole("alert").waitFor();
    assert.equal(await page.getByLabel("原因（可选）").inputValue(), "没有回答交期");
    failVote = false; await dialog.getByRole("button", { name: "提交反馈" }).click();
    await page.getByText("反馈：没有回答交期", { exact: true }).waitFor();
    await harness.getByText("不赞同 1", { exact: true }).waitFor();
    await harness.getByText("原因：没有回答交期", { exact: true }).waitFor();
    await harness.getByRole("button", { name: "加入规则草稿" }).click();
    assert.match(await ruleInput.inputValue(), /没有回答交期/);
    await ruleInput.fill("回答简短；先询问采购数量");
    await down.click(); await page.getByLabel("原因（可选）").fill("");
    await dialog.getByRole("button", { name: "提交反馈" }).click();
    await page.getByRole("button", { name: "不赞同此回复", exact: true, pressed: true }).waitFor();
    await harness.getByText("原因：未填写", { exact: true }).waitFor();
    await harness.getByLabel("评分筛选").selectOption("up");
    await harness.getByText("暂无对应评分").waitFor();
    await harness.getByLabel("评分筛选").selectOption("down");
    await harness.getByText("原因：未填写", { exact: true }).waitFor();
    failSamples = true; await harness.getByRole("button", { name: "刷新样本" }).click();
    await harness.getByRole("alert").waitFor();
    assert.equal(await harness.locator(".rd-harness-sample").count(), 1);
    failSamples = false; await harness.getByRole("button", { name: "刷新样本" }).click();
    await page.waitForFunction(() => !document.querySelector('.rd-harness-feedback [role="alert"]'));
    assert.equal(requests.filter(r => r.method === "PUT" && r.path.endsWith("/feedback")).at(-1).data.reason, "");
    await page.getByText("本轮规则 · v2", { exact: true }).click();
    assert.equal(await page.locator("html").evaluate(el => el.scrollWidth > el.clientWidth), false);
    await page.locator(".rd-playground-heading").scrollIntoViewIfNeeded();
    await page.screenshot({ path: resolve(root, `outputs/agent-playground/${viewport.width}x${viewport.height}.png`), fullPage: true });
    await page.locator(".rd-playground").screenshot({ path: resolve(root, `outputs/agent-playground/playground-${viewport.width}x${viewport.height}.png`) });
    turns[0].response.decision = "ignore";
    await page.reload();
    await page.getByRole("button", { name: "不赞同此回复", exact: true, pressed: true }).waitFor();
    await page.getByRole("log").getByText("您好，请问预计采购多少件？", { exact: true }).waitFor();
    assert.equal(errors.length, 0, errors.join("\n"));
    await page.close();
    console.log(`${viewport.width}x${viewport.height}：独立 Provider、Harness 评分与筛选、草稿、失败重试、空原因、Escape、历史回复及布局通过`);
  }
} finally { await browser?.close(); await new Promise(done => server.close(done)); }
