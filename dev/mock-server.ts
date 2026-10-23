/* Local test server: serves the built app AND runs the REAL server code (server/app.ts) with in-memory storage
   and fake Razorpay, OpenRouter, Google and email. For testing only — never deploy this.
   Sign-in codes are printed in this terminal. Fake Google sign-in: POST /api/auth/google { credential: "test:you@example.com" }. */
import { createServer } from "node:http";
import * as core from "../server/core";
import { createApp } from "../server/app";
import { memoryStore, memoryChats } from "../server/memory";
import { memoryRecords } from "../server/records";
import type { AppDeps, AppEnv } from "../server/auth";

const DIST = process.argv[2] || "dist", PORT = +(process.argv[3] || 8095);
export const keys = new Map<string, { key: string; hash: string; limit: number; usage: number; disabled: boolean; name: string }>();
export const plans: { id: string; item: { name: string; amount: number; currency: string } }[] = [];
let n = 0;
const fakeFetch = (async (url: string | URL, init?: RequestInit) => {
  const u = String(url), m = init?.method || "GET", body = init?.body ? JSON.parse(String(init.body)) : {};
  if (u === "https://api.razorpay.com/v1/plans") { const p = { id: "plan_MOCK" + (++n), ...body }; plans.push(p); return Response.json(p); }
  if (u === "https://api.razorpay.com/v1/subscriptions") return Response.json({ id: "sub_MOCK" + (++n).toString().padStart(6, "0") });
  if (u === "https://openrouter.ai/api/v1/keys" && m === "POST") { const k = { key: "sk-or-v1-cust" + (++n), hash: "h" + n, limit: body.limit, usage: 0, disabled: false, name: body.name }; keys.set(k.hash, k); return Response.json({ data: { hash: k.hash }, key: k.key }); }
  const mm = u.match(/\/api\/v1\/keys\/(.+)$/);
  if (mm) { const k = keys.get(mm[1]); if (!k) return Response.json({}, { status: 404 }); if (m === "PATCH") Object.assign(k, body); return Response.json({ data: k }); }
  return Response.json({ error: { message: "unexpected " + u } }, { status: 500 });
}) as typeof fetch;
const env: AppEnv = { OPENROUTER_MANAGEMENT_KEY: "mgmt", RAZORPAY_KEY_ID: "rzp_test_mock", RAZORPAY_KEY_SECRET: "rzp_secret", RAZORPAY_WEBHOOK_SECRET: "wh_secret", KEY_ENCRYPTION_SECRET: "k".repeat(40), SESSION_SECRET: "s".repeat(40), GOOGLE_CLIENT_ID: "mock-client-id", FACEBOOK_APP_ID: process.env.MOCK_NO_FACEBOOK ? undefined : "mock-fb-app", ADMIN_EMAILS: process.env.ADMIN_EMAILS || "admin@example.com" } as AppEnv; // /admin: sign in as admin@example.com
const deps: AppDeps = {
  store: memoryStore(), chats: memoryChats(), records: memoryRecords(), env, fetch: fakeFetch,
  verifyGoogle: async t => { const email = t.replace(/^test:/, ""); return { sub: "g-" + email, email, emailVerified: true, name: email.split("@")[0] }; },
  verifyFacebook: async t => { if (!t.startsWith("test:")) throw new Error("bad token"); const email = t.slice(5); return { id: "fb-" + email, email, name: email.split("@")[0] }; },
  sendEmail: async (to, subject) => { console.log(`[mock email] to ${to}: ${subject}`); },
};

const app = createApp(deps, { distDir: DIST, secureCookies: false, devEmail: true, extraRoutes: {
  // test helpers: what Razorpay would sign / send
  "/api/__test/sign": async (_r, url) => ({ signature: core.hmacHex(env.RAZORPAY_KEY_SECRET, url.searchParams.get("pay") + "|" + url.searchParams.get("sub")) }),
  "/api/__test/webhook": async (_r, url) => { const b = JSON.stringify({ event: url.searchParams.get("event"), payload: { subscription: { entity: { id: url.searchParams.get("sub") } }, payment: { entity: { id: url.searchParams.get("pay") || undefined } } } }); return core.handleWebhook(deps, b, core.hmacHex(env.RAZORPAY_WEBHOOK_SECRET, b)); },
  "/api/__test/keys": async () => [...keys.values()],
  "/api/__test/plans": async () => plans,
  "/api/__test/usage": async (_r, url) => { const k = [...keys.values()].pop(); if (k) k.usage = +(url.searchParams.get("usd") || 0); return k; },
} });
// helpers live under /api/__test/… so they pass through the same handler
createServer((req, res) => {
  const u = new URL(req.url || "/", "http://x");
  if (u.pathname.startsWith("/__test/")) req.url = "/api" + req.url;
  app(req, res).catch(e => { console.error(e); res.writeHead(500); res.end(); });
}).listen(PORT, () => console.log("mock server on http://localhost:" + PORT));
