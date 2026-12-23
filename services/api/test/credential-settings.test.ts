import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("admin credential settings reload decrypted values without caching or logging request secrets",async()=>{
  const server=await readFile(new URL("../src/server.ts",import.meta.url),"utf8");
  const providers=await readFile(new URL("../src/agent-providers.ts",import.meta.url),"utf8");
  const ui=(await readFile(new URL("../../../app/whatsapp-inbox.tsx",import.meta.url),"utf8"))+(await readFile(new URL("../../../app/agent-provider-settings.tsx",import.meta.url),"utf8"));
  for(const route of ["paypal-settings","translation-providers","tts-providers"]){
    const routeIndex=server.indexOf(`app.get("/api/v1/admin/${route}`);
    assert.notEqual(routeIndex,-1,`${route} admin GET route must exist`);
    const routeSource=server.slice(routeIndex,routeIndex+1800);
    assert.match(routeSource,/role!=="admin"/);
    assert.match(routeSource,/cache-control","no-store"/);
    assert.match(routeSource,/decryptAtRest/);
  }
  assert.match(server,/registerAgentProviderRoutes\(app\)/);
  assert.match(providers,/request\.principal\?\.role !== "admin"/);
  assert.match(providers,/"cache-control", "no-store"/);
  assert.match(providers,/decryptAtRest/);
  assert.match(server,/"req.body.apiKey","req.body.clientId","req.body.clientSecret","req.body.sandboxClientId","req.body.sandboxClientSecret","req.body.liveClientId","req.body.liveClientSecret"/);
  assert.match(ui,/function SecretField/);
  assert.match(ui,/navigator\.clipboard\?\.writeText/);
  assert.match(ui,/<EyeOff size=\{16\}\/>:<Eye size=\{16\}\/>/);
  assert.match(ui,/sandbox:\{clientId:String\(body\.sandboxClientId/);
  assert.match(ui,/live:\{clientId:String\(body\.liveClientId/);
  assert.match(ui,/value=\{current\.apiKey\}/);
  assert.match(ui,/value=\{provider\.api_key\}/);
  assert.match(ui,/className="order-payment"/);
  assert.match(ui,/className="order-summary-open"/);
  assert.match(ui,/aria-label=\{`查看订单 #\$\{order\.orderNumber\} 详情`\}/);
  assert.match(ui,/setPaymentOrderTarget\(order\)/);
  assert.match(ui,/paymentOrderTarget &&/);
});
