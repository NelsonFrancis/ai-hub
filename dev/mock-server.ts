/* Local test server: serves the built app AND runs the REAL billing code (server/core.ts)
   with fake Razorpay + OpenRouter management APIs. For testing only — never deploy this. */
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { join, extname, normalize } from "node:path";
import * as core from "../server/core";

const DIST = process.argv[2] || "dist", PORT = +(process.argv[3] || 8095);
const data = new Map<string, unknown>();
const store: core.Store = { get: async <T>(k: string) => (data.has(k) ? JSON.parse(JSON.stringify(data.get(k))) as T : null),
  set: async (k, v, o) => { if (o?.onlyIfNew && data.has(k)) return false; data.set(k, JSON.parse(JSON.stringify(v))); return true; } };
export const keys = new Map<string, { key: string; hash: string; limit: number; usage: number; disabled: boolean; name: string }>();
let n = 0;
const fakeFetch = (async (url: string | URL, init?: RequestInit) => {
  const u = String(url), m = init?.method || "GET", body = init?.body ? JSON.parse(String(init.body)) : {};
  if (u === "https://api.razorpay.com/v1/subscriptions") return Response.json({ id: "sub_MOCK" + (++n).toString().padStart(6, "0") });
  if (u === "https://openrouter.ai/api/v1/keys" && m === "POST") { const k = { key: "sk-or-v1-cust" + (++n), hash: "h" + n, limit: body.limit, usage: 0, disabled: false, name: body.name }; keys.set(k.hash, k); return Response.json({ data: { hash: k.hash }, key: k.key }); }
  const mm = u.match(/\/api\/v1\/keys\/(.+)$/);
  if (mm) { const k = keys.get(mm[1]); if (!k) return Response.json({}, { status: 404 }); if (m === "PATCH") Object.assign(k, body); return Response.json({ data: k }); }
  return Response.json({ error: { message: "unexpected " + u } }, { status: 500 });
}) as typeof fetch;
const env: core.Env = { OPENROUTER_MANAGEMENT_KEY: "mgmt", RAZORPAY_KEY_ID: "rzp_test_mock", RAZORPAY_KEY_SECRET: "rzp_secret", RAZORPAY_WEBHOOK_SECRET: "wh_secret", KEY_ENCRYPTION_SECRET: "k".repeat(40), RAZORPAY_PLAN_BASIC: "plan_b", RAZORPAY_PLAN_CREATOR: "plan_c" };
const deps: core.Deps = { store, env, fetch: fakeFetch };
const TYPES: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".png": "image/png", ".webmanifest": "application/manifest+json", ".json": "application/json", ".css": "text/css" };

createServer(async (req, res) => {
  const url = new URL(req.url || "/", "http://x"); let raw = ""; for await (const c of req) raw += c;
  const json = () => { try { return JSON.parse(raw || "{}"); } catch { return {}; } };
  const send = async (r: Response) => { res.writeHead(r.status, { "Content-Type": "application/json" }); res.end(await r.text()); };
  const routes: Record<string, () => Promise<unknown>> = {
    "/api/config": async () => core.handleConfig(env), "/api/subscribe": () => core.handleSubscribe(deps, json(), "test"),
    "/api/activate": () => core.handleActivate(deps, json(), "test"), "/api/restore": () => core.handleRestore(deps, json(), "test"),
    "/api/status": () => core.handleStatus(deps, json()),
    "/api/razorpay-webhook": () => core.handleWebhook(deps, raw, String(req.headers["x-razorpay-signature"] || "")),
    // test helpers: what Razorpay would sign / send
    "/__test/sign": async () => ({ signature: core.hmacHex(env.RAZORPAY_KEY_SECRET, url.searchParams.get("pay") + "|" + url.searchParams.get("sub")) }),
    "/__test/webhook": async () => { const b = JSON.stringify({ event: url.searchParams.get("event"), payload: { subscription: { entity: { id: url.searchParams.get("sub") } }, payment: { entity: { id: url.searchParams.get("pay") || undefined } } } }); return core.handleWebhook(deps, b, core.hmacHex(env.RAZORPAY_WEBHOOK_SECRET, b)); },
    "/__test/keys": async () => [...keys.values()],
    "/__test/usage": async () => { const k = [...keys.values()].pop(); if (k) k.usage = +(url.searchParams.get("usd") || 0); return k; },
  };
  if (routes[url.pathname]) return send(await core.respond(routes[url.pathname]));
  try { const p = normalize(join(DIST, url.pathname === "/" ? "index.html" : url.pathname)); if (!p.startsWith(normalize(DIST))) throw 0;
    const body = await readFile(p); res.writeHead(200, { "Content-Type": TYPES[extname(p)] || "application/octet-stream" }); res.end(body); }
  catch { res.writeHead(404); res.end("not found"); }
}).listen(PORT, () => console.log("mock server on", PORT));
