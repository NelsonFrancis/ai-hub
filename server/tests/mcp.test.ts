/* Connect (MCP): private links, the JSON-RPC endpoint and its tools, all on the customer's own plan key. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { createHash } from "node:crypto";
import { hmacHex, handleSubscribe, handleActivate, type SubRecord } from "../core";
import { startEmailLogin, verifyEmailLogin, type AppDeps } from "../auth";
import { memoryStore, memoryChats } from "../memory";
import { memoryRecords } from "../records";
import { createApp } from "../app";
import { makeLink, revokeLinks, userOfToken, handleMcp, MAX_LINKS } from "../mcp";

interface Key { hash: string; key: string; limit: number; usage: number; disabled: boolean }
function world() {
  const keys = new Map<string, Key>(); let n = 0; const calls: { url: string; auth: string; body?: Record<string, unknown> }[] = [];
  const fetchFn = (async (url: string | URL, init?: RequestInit) => {
    const u = String(url), method = init?.method || "GET", body = init?.body ? JSON.parse(String(init.body)) : undefined;
    const auth = String((init?.headers as Record<string, string> | undefined)?.Authorization || "");
    calls.push({ url: u, auth, body });
    if (u.endsWith("/v1/plans")) return Response.json({ id: "plan_T" + (++n) });
    if (u.endsWith("/v1/subscriptions")) return Response.json({ id: "sub_TEST" + (++n).toString().padStart(4, "0") });
    if (u.endsWith("/api/v1/keys") && method === "POST") { const k: Key = { hash: "h" + (++n), key: "sk-or-v1-cust" + n, limit: body.limit, usage: 0, disabled: false }; keys.set(k.hash, k); return Response.json({ data: { hash: k.hash }, key: k.key }); }
    const km = u.match(/\/api\/v1\/keys\/(.+)$/);
    if (km) { const k = keys.get(decodeURIComponent(km[1]))!; if (method === "PATCH") Object.assign(k, body); return Response.json({ data: { ...k } }); }
    if (u === "https://openrouter.ai/api/v1/videos" && method === "POST") return Response.json({ id: "vid_" + (++n), status: "pending" }, { status: 202 });
    if (u === "https://openrouter.ai/api/v1/audio/speech") return new Response(new Uint8Array([73, 68, 51, 4]), { headers: { "content-type": "audio/mpeg" } });
    if (u.startsWith("https://openrouter.ai/api/v1/models?output_modalities=image")) return Response.json({ data: [{ id: "google/test-image", created: 2 }] });
    if (u === "https://openrouter.ai/api/v1/chat/completions") return Response.json({ choices: [{ message: { images: [{ image_url: { url: "data:image/png;base64,iVBORw0KGgo=" } }] } }] });
    return Response.json({ error: { message: "unexpected " + u } }, { status: 500 });
  }) as typeof fetch;
  const codes: string[] = [];
  const d: AppDeps = {
    store: memoryStore(), chats: memoryChats(), records: memoryRecords(), fetch: fetchFn, sleep: async () => undefined,
    env: { OPENROUTER_MANAGEMENT_KEY: "m", RAZORPAY_KEY_ID: "rzp_test_x", RAZORPAY_KEY_SECRET: "rzp_secret", RAZORPAY_WEBHOOK_SECRET: "wh", KEY_ENCRYPTION_SECRET: "e".repeat(40), SESSION_SECRET: "s".repeat(40) },
    verifyGoogle: async () => { throw new Error("no"); },
    sendEmail: async (_to, subject) => { if (/sign-in code$/.test(subject)) codes.push(subject.slice(0, 6)); },
  };
  const signUp = async (email: string) => { await startEmailLogin(d, { email }); return verifyEmailLogin(d, { email, code: codes[codes.length - 1] }); };
  const plan = async (userId: string, email: string) => {
    const { subscriptionId } = await handleSubscribe(d, { packageId: "starter", name: "A", phone: "9876543210", currency: "INR" }, "", userId, email);
    await handleActivate(d, { subscriptionId, paymentId: "pay_P0000001", signature: hmacHex("rzp_secret", "pay_P0000001|" + subscriptionId) });
    const s = (await d.store.get<SubRecord>("sub:" + subscriptionId))!; return keys.get(s.keyHash!)!;
  };
  return { d, calls, keys, signUp, plan };
}
const links = { video: (id: string) => "https://perri.in/api/mcp/x/video/" + id };
const rpc = (method: string, params?: unknown, id: number | null = 1) => ({ jsonrpc: "2.0", ...(id === null ? {} : { id }), method, ...(params ? { params } : {}) });

test("mcp: a link needs a plan; only its hash is stored; revoking turns every link off", async () => {
  const w = world(); const { user } = await w.signUp("a@b.co");
  await assert.rejects(makeLink(w.d, user.id), /needs an active plan/);
  await w.plan(user.id, "a@b.co");
  const { token } = await makeLink(w.d, user.id);
  assert.match(token, /^prr_[A-Za-z0-9_-]{30,60}$/);
  const hash = createHash("sha256").update(token).digest("hex");
  assert.deepEqual(await w.d.store.get("mcp:" + hash), { userId: user.id, createdAt: (await w.d.store.get<{ createdAt: number }>("mcp:" + hash))!.createdAt });
  assert.equal(await w.d.store.get("mcp:" + token), null, "the token itself is never a key");
  assert.equal(await userOfToken(w.d, token), user.id);
  assert.equal(await userOfToken(w.d, token.slice(0, -1) + (token.endsWith("A") ? "B" : "A")), null);
  const second = (await makeLink(w.d, user.id)).token;
  assert.deepEqual(await revokeLinks(w.d, user.id), { ok: true, removed: 2 });
  assert.equal(await userOfToken(w.d, token), null); assert.equal(await userOfToken(w.d, second), null);
});

test("mcp: only the newest links are kept", async () => {
  const w = world(); const { user } = await w.signUp("a@b.co"); await w.plan(user.id, "a@b.co");
  const first = (await makeLink(w.d, user.id)).token;
  for (let i = 0; i < MAX_LINKS; i++) await makeLink(w.d, user.id);
  assert.equal(await userOfToken(w.d, first), null);
});

test("mcp: initialize, tools/list, notifications and unknown methods", async () => {
  const w = world(); const { user } = await w.signUp("a@b.co"); await w.plan(user.id, "a@b.co");
  const init = await handleMcp(w.d, user.id, rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } }), links) as { result: { protocolVersion: string; serverInfo: { name: string }; capabilities: { tools: unknown } } };
  assert.equal(init.result.protocolVersion, "2025-06-18"); assert.equal(init.result.serverInfo.name, "perri"); assert.ok(init.result.capabilities.tools);
  assert.equal(await handleMcp(w.d, user.id, rpc("notifications/initialized", undefined, null), links), null);
  const list = await handleMcp(w.d, user.id, rpc("tools/list"), links) as { result: { tools: { name: string; inputSchema: { type: string } }[] } };
  assert.deepEqual(list.result.tools.map(t => t.name), ["generate_video", "video_status", "generate_image", "text_to_speech", "credits_left"]);
  assert.ok(list.result.tools.every(t => t.inputSchema.type === "object"));
  assert.equal((await handleMcp(w.d, user.id, rpc("nope"), links) as { error: { code: number } }).error.code, -32601);
});

test("mcp: tools run on the customer's plan key with the same checks as the app", async () => {
  const w = world(); const { user } = await w.signUp("a@b.co"); const key = await w.plan(user.id, "a@b.co");
  const call = async (name: string, args: unknown) => (await handleMcp(w.d, user.id, rpc("tools/call", { name, arguments: args }), links) as { result: { isError?: boolean; content: { type: string; text?: string; data?: string; mimeType?: string }[]; structuredContent?: Record<string, unknown> } }).result;
  const credits = await call("credits_left", {});
  assert.ok(Number(credits.structuredContent?.credits) > 0);
  const v = await call("generate_video", { prompt: "A paper boat drifts down a rainy street gutter, close-up, soft light", seconds: 5, resolution: "480p" });
  assert.ok(!v.isError, v.content[0].text || "");
  const sent = w.calls.find(c => c.url === "https://openrouter.ai/api/v1/videos")!;
  assert.equal(sent.auth, "Bearer " + key.key); assert.equal(sent.body?.duration, 5);
  const short = await call("generate_video", { prompt: "hi" });
  assert.equal(short.isError, true); assert.match(short.content[0].text!, /Describe the video/);
  key.usage = key.limit; // the month's credits are used up
  const broke = await call("generate_video", { prompt: "A paper boat drifts down a rainy street gutter, close-up, soft light" });
  assert.equal(broke.isError, true); assert.match(broke.content[0].text!, /credits/);
  key.usage = 0;
  const speech = await call("text_to_speech", { text: "Hello from Perri" });
  assert.deepEqual([speech.content[0].type, speech.content[0].mimeType, speech.content[0].data], ["audio", "audio/mpeg", "SUQzBA=="]);
  assert.equal(w.calls.find(c => c.url.endsWith("/audio/speech"))!.auth, "Bearer " + key.key);
  const img = await call("generate_image", { prompt: "A red kite over hills" });
  assert.deepEqual([img.content[0].type, img.content[0].mimeType], ["image", "image/png"]);
  assert.equal(w.calls.find(c => c.url.endsWith("/chat/completions"))!.body?.model, "google/test-image");
});

test("mcp: over HTTP — a wrong link gets 401, a good one answers JSON-RPC from any origin, and link routes need sign-in", async () => {
  const w = world(); const s = await w.signUp("a@b.co"); await w.plan(s.user.id, "a@b.co");
  const { token } = await makeLink(w.d, s.user.id);
  const server = createServer(createApp(w.d, { distDir: "dist", secureCookies: false })).listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const post = (path: string, body: unknown, headers: Record<string, string> = {}) => fetch(base + path, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...headers }, body: JSON.stringify(body) });
    assert.equal((await post("/api/mcp/prr_" + "x".repeat(40), rpc("tools/list"))).status, 401);
    const ok = await post("/api/mcp/" + token, rpc("tools/list"), { Origin: "https://claude.ai" });
    assert.equal(ok.status, 200); assert.equal(ok.headers.get("access-control-allow-origin"), "*");
    assert.equal(((await ok.json()) as { result: { tools: unknown[] } }).result.tools.length, 5);
    assert.equal((await post("/api/mcp/" + token, rpc("notifications/initialized", undefined, null))).status, 202);
    assert.equal((await fetch(base + "/api/mcp/" + token)).status, 405, "no server-sent stream");
    assert.equal((await post("/api/mcp/link", {})).status, 401);
    const made = await post("/api/mcp/link", {}, { Cookie: "perri_session=" + s.token });
    assert.equal(made.status, 200); assert.match(((await made.json()) as { token: string }).token, /^prr_/);
    const gone = await fetch(base + "/api/mcp/link", { method: "DELETE", headers: { "Content-Type": "application/json", Cookie: "perri_session=" + s.token }, body: "{}" });
    assert.deepEqual(await gone.json(), { ok: true, removed: 2 });
    assert.equal((await post("/api/mcp/" + token, rpc("tools/list"))).status, 401);
  } finally { server.close(); }
});
