/* Rate limits: the visitor's real IP (a forged X-Forwarded-For doesn't help), the per-IP safety net on /api/, per-user route limits. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createApp, clientIp, memoryLimiter, API_PER_MINUTE } from "../app";
import { rateLimit, HttpError } from "../core";
import { memoryStore, memoryChats } from "../memory";
import { startEmailLogin, verifyEmailLogin, type AppDeps } from "../auth";

const mail: string[] = [];
/** A signed-in session (through the real email-code sign-in). */
async function createSession(d: AppDeps, email: string) {
  await startEmailLogin(d, { email }, "test-" + email); const code = mail[mail.length - 1].slice(0, 6);
  return (await verifyEmailLogin(d, { email, code }, "test-" + email)).token;
}

const req = (headers: Record<string, string>, remote = "10.0.0.9") => ({ headers, socket: { remoteAddress: remote } }) as never;

test("client IP: the edge's header is trusted in production; a forged first X-Forwarded-For hop never is", () => {
  assert.equal(clientIp(req({ "cf-connecting-ip": "203.0.113.7", "x-forwarded-for": "1.2.3.4, 203.0.113.7" }), true), "203.0.113.7");
  assert.equal(clientIp(req({ "true-client-ip": "203.0.113.8" }), true), "203.0.113.8");
  assert.equal(clientIp(req({ "x-forwarded-for": "6.6.6.6, 198.51.100.4" }), true), "198.51.100.4"); // no edge header: last hop
  assert.equal(clientIp(req({ "cf-connecting-ip": "6.6.6.6" }), false), "10.0.0.9"); // not behind the edge: don't trust it
  assert.equal(clientIp(req({}), false), "10.0.0.9");
});

test("memory limiter: counts per key and window, then says when to retry", () => {
  let t = 1_000_000; const limit = memoryLimiter(() => t);
  for (let i = 0; i < 3; i++) limit("a", 3, 60);
  assert.throws(() => limit("a", 3, 60), (e: unknown) => e instanceof HttpError && e.status === 429 && (e.retryAfter || 0) > 0 && (e.retryAfter || 0) <= 60);
  limit("b", 3, 60); // other keys unaffected
  t += 60_000; limit("a", 3, 60); // next window
});

test("store limiter: windows other than an hour, with Retry-After", async () => {
  let t = 5_000_000; const d = { store: memoryStore(() => t), now: () => t } as never;
  await rateLimit(d, "ip", "x", 1, 60);
  await assert.rejects(rateLimit(d, "ip", "x", 1, 60), (e: unknown) => e instanceof HttpError && e.status === 429 && (e.retryAfter || 0) <= 60);
  t += 61_000; await rateLimit(d, "ip", "x", 1, 60);
});

function app(trustProxy = true) {
  const deps = { store: memoryStore(), chats: memoryChats(), env: { SESSION_SECRET: "s".repeat(40) }, fetch: (async () => Response.json({})) as never, sendEmail: async (_to: string, subject: string) => { mail.push(subject); } } as unknown as AppDeps;
  const handle = createApp(deps, { distDir: "dist", secureCookies: false, trustProxy });
  const call = (path: string, headers: Record<string, string> = {}, method = "GET", body?: unknown) => new Promise<{ status: number; headers: Record<string, unknown>; body: string }>(resolve => {
    let status = 0, h: Record<string, unknown> = {};
    const res = { headersSent: false, writeHead(s: number, x: Record<string, unknown>) { status = s; h = x || {}; return res; }, end(b?: unknown) { resolve({ status, headers: h, body: String(b ?? "") }); }, setHeader() {} };
    const chunks = body === undefined ? [] : [Buffer.from(JSON.stringify(body))];
    const r = { url: path, method, headers: { host: "perri.in", ...(body === undefined ? {} : { "content-type": "application/json" }), ...headers }, socket: { remoteAddress: "10.0.0.1" },
      on(ev: string, cb: (x?: unknown) => void) { if (ev === "data") chunks.forEach(c => cb(c)); if (ev === "end") cb(); return r; }, [Symbol.asyncIterator]: async function* () { for (const c of chunks) yield c; } };
    void handle(r as never, res as never);
  });
  return { deps, call };
}

test("api: one IP gets a 429 with Retry-After after the per-minute cap; changing X-Forwarded-For doesn't get round it", async () => {
  const { call } = app();
  for (let i = 0; i < API_PER_MINUTE; i++) assert.equal((await call("/api/config", { "cf-connecting-ip": "198.51.100.1", "x-forwarded-for": `9.9.${i % 250}.${i % 7}` })).status, 200);
  const r = await call("/api/config", { "cf-connecting-ip": "198.51.100.1", "x-forwarded-for": "8.8.8.8" });
  assert.equal(r.status, 429); assert.ok(Number(r.headers["Retry-After"] ?? r.headers["retry-after"]) > 0);
  assert.equal((await call("/api/config", { "cf-connecting-ip": "198.51.100.2" })).status, 200); // someone else is fine
  assert.equal((await call("/api/health", { "cf-connecting-ip": "198.51.100.1" })).status, 200); // health checks aren't limited
});

test("api: sync is limited per user, not per IP", async () => {
  const { deps, call } = app();
  const a = await createSession(deps, "asha@example.com"), b = await createSession(deps, "ravi@example.com");
  const sync = (tok: string, ip: string) => call("/api/sync", { cookie: "perri_session=" + tok, "cf-connecting-ip": ip }, "POST", { since: 0, after: "", chats: [] });
  for (let i = 0; i < 240; i++) assert.notEqual((await sync(a, "198.51.100." + (i % 200))).status, 429);
  assert.equal((await sync(a, "198.51.100.250")).status, 429); // a new IP doesn't help
  assert.notEqual((await sync(b, "198.51.100.251")).status, 429); // another user is unaffected
});

test("https: production responses tell browsers to use HTTPS only (HSTS); local ones don't", async () => {
  const { createServer } = await import("node:http");
  for (const secure of [true, false]) {
    const deps = { store: memoryStore(), chats: memoryChats(), env: { SESSION_SECRET: "s".repeat(40) }, fetch: (async () => Response.json({})) as never } as unknown as AppDeps;
    const server = createServer(createApp(deps, { distDir: "dist", secureCookies: secure })).listen(0);
    try {
      const port = (server.address() as { port: number }).port;
      const h = (await fetch(`http://localhost:${port}/api/config`)).headers.get("strict-transport-security");
      if (secure) assert.match(h || "", /max-age=31536000; includeSubDomains/); else assert.equal(h, null);
    } finally { server.close(); }
  }
});
