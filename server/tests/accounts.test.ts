import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { HttpError, hmacHex, handleSubscribe, handleActivate, handleRestore } from "../core";
import { startEmailLogin, verifyEmailLogin, googleLogin, userFromSession, logout, me, deleteAccount, type AppDeps } from "../auth";
import { handleSync, LIMITS } from "../sync";
import { memoryStore, memoryChats } from "../memory";
import { createApp, contentSecurityPolicy } from "../app";
import { createHash } from "node:crypto";

/* ---------- fakes ---------- */
function world() {
  let t = 1_700_000_000_000; const clock = { now: () => t, advance: (ms: number) => { t += ms; } };
  const mail: { to: string; subject: string }[] = [];
  let n = 0;
  const fetchFn = (async (url: string | URL, init?: RequestInit) => {
    const u = String(url), body = init?.body ? JSON.parse(String(init.body)) : {};
    if (u.endsWith("/v1/plans")) return Response.json({ id: "plan_T" + (++n) });
    if (u.endsWith("/v1/subscriptions")) return Response.json({ id: "sub_TEST" + (++n).toString().padStart(4, "0") });
    if (u.endsWith("/api/v1/keys") && init?.method === "POST") return Response.json({ data: { hash: "h" + (++n) }, key: "sk-or-v1-k" + n, limit: body.limit });
    return Response.json({ data: {} });
  }) as typeof fetch;
  const chats = memoryChats();
  const d: AppDeps & { chats: typeof chats } = {
    store: memoryStore(clock.now), chats, fetch: fetchFn, now: clock.now, sleep: async () => undefined,
    env: { OPENROUTER_MANAGEMENT_KEY: "m", RAZORPAY_KEY_ID: "rzp_test_x", RAZORPAY_KEY_SECRET: "rzp_secret", RAZORPAY_WEBHOOK_SECRET: "wh", KEY_ENCRYPTION_SECRET: "e".repeat(40), SESSION_SECRET: "s".repeat(40), GOOGLE_CLIENT_ID: "cid" },
    verifyGoogle: async tok => { const [sub, email, verified] = tok.split("|"); return { sub, email, emailVerified: verified === "1", name: "Asha" }; },
    sendEmail: async (to, subject) => { mail.push({ to, subject }); },
  };
  const lastCode = () => mail[mail.length - 1].subject.slice(0, 6);
  return { d, clock, mail, lastCode };
}
const rejects = async (p: Promise<unknown>, status: number) => { await assert.rejects(p, (e: unknown) => e instanceof HttpError && e.status === status); };

/* ---------- email codes ---------- */
test("email code: signs in with the right code, once", async () => {
  const w = world();
  await startEmailLogin(w.d, { email: " Asha@Example.com " });
  assert.equal(w.mail[0].to, "asha@example.com"); assert.match(w.mail[0].subject, /^\d{6} is your Perri sign-in code$/);
  const s = await verifyEmailLogin(w.d, { email: "asha@example.com", code: w.lastCode() });
  assert.equal(s.user.email, "asha@example.com"); assert.equal(s.token.length, 64);
  assert.equal((await userFromSession(w.d, s.token))?.id, s.user.id);
  await rejects(verifyEmailLogin(w.d, { email: "asha@example.com", code: w.lastCode() }), 400); // already used
});

test("email code: wrong guesses are limited, codes expire, and the same email maps to the same account", async () => {
  const w = world();
  await startEmailLogin(w.d, { email: "a@b.co" }); const code = w.lastCode(); const wrong = code === "000000" ? "111111" : "000000";
  for (let i = 0; i < 5; i++) await rejects(verifyEmailLogin(w.d, { email: "a@b.co", code: wrong }), 400);
  await rejects(verifyEmailLogin(w.d, { email: "a@b.co", code }), 400); // locked after 5 wrong tries
  await startEmailLogin(w.d, { email: "a@b.co" }); w.clock.advance(11 * 60_000);
  await rejects(verifyEmailLogin(w.d, { email: "a@b.co", code: w.lastCode() }), 400); // expired
  await startEmailLogin(w.d, { email: "a@b.co" }); const s1 = await verifyEmailLogin(w.d, { email: "a@b.co", code: w.lastCode() });
  await startEmailLogin(w.d, { email: "A@B.co" }); const s2 = await verifyEmailLogin(w.d, { email: "a@b.co", code: w.lastCode() });
  assert.equal(s1.user.id, s2.user.id);
});

test("email code: at most 5 codes per email per hour", async () => {
  const w = world();
  for (let i = 0; i < 5; i++) await startEmailLogin(w.d, { email: "spam@b.co" }, "ip" + i);
  await rejects(startEmailLogin(w.d, { email: "spam@b.co" }, "another-ip"), 429);
  await rejects(startEmailLogin(w.d, { email: "not-an-email" }), 400);
});

/* ---------- Google ---------- */
test("google: needs a verified email and joins the account that already uses that email", async () => {
  const w = world();
  await rejects(googleLogin(w.d, { credential: "g1|asha@example.com|0" }), 401);
  await startEmailLogin(w.d, { email: "asha@example.com" }); const byEmail = await verifyEmailLogin(w.d, { email: "asha@example.com", code: w.lastCode() });
  const byGoogle = await googleLogin(w.d, { credential: "g1|Asha@example.com|1" });
  assert.equal(byGoogle.user.id, byEmail.user.id); assert.equal(byGoogle.user.google, true);
  w.d.env.GOOGLE_CLIENT_ID = ""; await rejects(googleLogin(w.d, { credential: "g1|asha@example.com|1" }), 503);
});

/* ---------- sessions & account ---------- */
test("sessions: logout ends the session; sessions expire after 30 days", async () => {
  const w = world();
  const a = await googleLogin(w.d, { credential: "g1|a@b.co|1" }), b = await googleLogin(w.d, { credential: "g1|a@b.co|1" });
  await logout(w.d, a.token);
  assert.equal(await userFromSession(w.d, a.token), null); assert.ok(await userFromSession(w.d, b.token));
  w.clock.advance(31 * 86400_000); assert.equal(await userFromSession(w.d, b.token), null);
  assert.equal(await userFromSession(w.d, "not-a-token"), null);
});

test("delete account: blocked while a plan is active; otherwise removes the account, chats and sessions", async () => {
  const w = world();
  const s = await googleLogin(w.d, { credential: "g1|a@b.co|1" }); const user = (await userFromSession(w.d, s.token))!;
  await handleSync(w.d, user.id, { chats: [{ id: "c1", data: "{\"id\":\"c1\"}" }], profile: "{}" });
  const { subscriptionId } = await handleSubscribe(w.d, { packageId: "starter", name: "A", email: "a@b.co", phone: "9876543210" }, "", user.id);
  await handleActivate(w.d, { subscriptionId, paymentId: "pay_1234567", signature: hmacHex("rzp_secret", "pay_1234567|" + subscriptionId) });
  assert.equal((await me(w.d, user)).plan?.status, "active");
  await rejects(deleteAccount(w.d, user), 409);
  const sub = await w.d.store.get<Record<string, unknown>>("sub:" + subscriptionId); await w.d.store.set("sub:" + subscriptionId, { ...sub, status: "cancelled" });
  await deleteAccount(w.d, user);
  assert.equal(await userFromSession(w.d, s.token), null);
  assert.equal(w.d.chats.docs.size, 0);
  const again = await googleLogin(w.d, { credential: "g1|a@b.co|1" });
  assert.notEqual(again.user.id, user.id, "signing in again starts a fresh account");
});

/* ---------- sync ---------- */
test("sync: another device receives new, changed and deleted chats and the profile", async () => {
  const w = world();
  const r1 = await handleSync(w.d, "u1", { since: 0, chats: [{ id: "c1", data: "{\"id\":\"c1\",\"v\":1}" }, { id: "c2", data: "{\"id\":\"c2\"}" }], profile: "{\"memory\":[]}" });
  assert.equal(r1.chats.length, 2); assert.equal(r1.profile, "{\"memory\":[]}");
  const d2 = await handleSync(w.d, "u1", { since: 0 }); // second device, first sync
  assert.deepEqual(d2.chats.map(c => c.chatId).sort(), ["c1", "c2"]);
  w.clock.advance(10_000);
  await handleSync(w.d, "u1", { ...r1.next, chats: [{ id: "c1", data: "{\"id\":\"c1\",\"v\":2}" }, { id: "c2", deleted: true }] });
  const d2b = await handleSync(w.d, "u1", d2.next);
  const byId = Object.fromEntries(d2b.chats.map(c => [c.chatId, c]));
  assert.equal(byId.c1.data, "{\"id\":\"c1\",\"v\":2}"); assert.equal(byId.c2.deleted, true);
  assert.ok(d2b.profile === null || d2b.profile === "{\"memory\":[]}", "an unchanged profile may be re-sent (the app ignores it), never altered");
  w.clock.advance(60_000); assert.equal((await handleSync(w.d, "u1", d2b.next)).profile, null, "once caught up, an unchanged profile isn't re-sent");
  assert.equal((await handleSync(w.d, "u2", { since: 0 })).chats.length, 0, "users never see each other's chats");
});

test("sync: big accounts arrive in pages without losing chats", async () => {
  const w = world();
  for (let i = 0; i < 5; i++) await handleSync(w.d, "u1", { chats: Array.from({ length: 50 }, (_, k) => ({ id: `c${i}_${k}`, data: "{}" })) });
  const seen = new Set<string>(); let cur: { since: number; after: string } = { since: 0, after: "" }, pages = 0;
  for (;;) { const r = await handleSync(w.d, "u1", cur); r.chats.forEach(c => seen.add(c.chatId)); cur = r.next; pages++; if (!r.more) break; }
  assert.equal(seen.size, 250); assert.ok(pages >= 3);
});

test("sync: rejects bad uploads without saving any of them", async () => {
  const w = world();
  await rejects(handleSync(w.d, "u1", { chats: [{ id: "ok1", data: "{}" }, { id: "bad id!", data: "{}" }] }), 400);
  await rejects(handleSync(w.d, "u1", { chats: [{ id: "c1", data: "not json" }] }), 400);
  await rejects(handleSync(w.d, "u1", { chats: [{ id: "c1", data: JSON.stringify({ x: "y".repeat(LIMITS.chatBytes) }) }] }), 413);
  await rejects(handleSync(w.d, "u1", { chats: Array.from({ length: 201 }, (_, i) => ({ id: "c" + i, deleted: true })) }), 413);
  assert.equal(w.d.chats.docs.size, 0);
});

test("sync: each account has a storage allowance; deleting and trimming always go through", async () => {
  const w = world(); const keep = { ...LIMITS };
  try {
    LIMITS.chatsPerUser = 3; LIMITS.bytesPerUser = 60;
    await handleSync(w.d, "u1", { chats: [{ id: "a", data: "{}" }, { id: "b", data: "{}" }, { id: "c", data: "{}" }] });
    await rejects(handleSync(w.d, "u1", { chats: [{ id: "d", data: "{}" }] }), 413); // a 4th chat
    await handleSync(w.d, "u1", { chats: [{ id: "a", data: JSON.stringify({ v: 2 }) }] }); // editing an existing chat is fine
    await handleSync(w.d, "u1", { chats: [{ id: "c", deleted: true }, { id: "d", data: "{}" }] }); // swap one out
    await rejects(handleSync(w.d, "u1", { chats: [{ id: "b", data: JSON.stringify({ x: "y".repeat(60) }) }] }), 413); // over the byte allowance
    await handleSync(w.d, "u2", { chats: [{ id: "a", data: "{}" }] }); // another account has its own allowance
    LIMITS.chatsPerUser = 1; // allowance lowered below what's stored: deleting still works
    await handleSync(w.d, "u1", { chats: [{ id: "d", deleted: true }] });
  } finally { Object.assign(LIMITS, keep); }
});

/* ---------- HTTP layer ---------- */
test("http: login sets an httpOnly cookie, buying and sync need it, and cross-site posts are blocked", async () => {
  const w = world();
  const server = createServer(createApp(w.d, { distDir: "dist", secureCookies: true })).listen(0);
  const base = `http://localhost:${(server.address() as AddressInfo).port}`;
  const post = (path: string, body: unknown, headers: Record<string, string> = {}) => fetch(base + path, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
  try {
    assert.equal((await post("/api/sync", { since: 0 })).status, 401);
    assert.equal((await post("/api/plan/cancel", { subscriptionId: "sub_X" }, { Origin: base })).status, 401, "cancelling requires an account");
    assert.equal((await post("/api/subscribe", { packageId: "basic" })).status, 401, "buying requires an account");
    assert.equal((await post("/api/auth/google", { credential: "g1|a@b.co|1" }, { Origin: "https://evil.example" })).status, 403);
    assert.equal((await fetch(base + "/api/auth/google", { method: "POST", body: "credential=x", headers: { "Content-Type": "application/x-www-form-urlencoded" } })).status, 415);
    const login = await post("/api/auth/google", { credential: "g1|a@b.co|1" }, { Origin: base });
    assert.equal(login.status, 200); assert.equal((await login.json()).user.email, "a@b.co");
    const cookie = login.headers.get("set-cookie") || "";
    assert.match(cookie, /perri_session=[0-9a-f]{64}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=2592000; Secure/);
    const auth = { Cookie: cookie.split(";")[0] };
    assert.equal((await post("/api/sync", { since: 0 }, auth)).status, 200);
    assert.equal((await (await fetch(base + "/api/auth/me", { headers: auth })).json()).user.email, "a@b.co");
    const out = await post("/api/auth/logout", {}, auth); assert.match(out.headers.get("set-cookie") || "", /Max-Age=0/);
    assert.equal((await post("/api/sync", { since: 0 }, auth)).status, 401);
    const cfg = await (await fetch(base + "/api/config")).json(); assert.equal(cfg.auth.google, "cid");
    assert.equal((await fetch(base + "/../../package.json")).status, 404);
  } finally { server.close(); }
});

test("http: cross-site posts are blocked even without an Origin header, and pages only run their own scripts", async () => {
  const w = world();
  const server = createServer(createApp(w.d, { distDir: "dist", secureCookies: true })).listen(0);
  const base = `http://localhost:${(server.address() as AddressInfo).port}`;
  try {
    const r = await fetch(base + "/api/auth/google", { method: "POST", headers: { "Content-Type": "application/json", "Sec-Fetch-Site": "cross-site" }, body: JSON.stringify({ credential: "g1|a@b.co|1" }) });
    assert.equal(r.status, 403);
    const page = await fetch(base + "/");
    const csp = page.headers.get("content-security-policy") || "";
    assert.match(csp, /script-src 'self' 'sha256-/); assert.match(csp, /object-src 'none'/); assert.match(csp, /frame-ancestors 'none'/);
    assert.doesNotMatch(csp, /'unsafe-inline' https:\/\/accounts|script-src[^;]*'unsafe-(inline|eval)'/, "no inline or eval scripts allowed");
    assert.equal(page.headers.get("cross-origin-opener-policy"), "same-origin-allow-popups");
  } finally { server.close(); }
});

test("csp: every inline script on a page is allowed by its hash; JSON-LD and src scripts aren't hashed", () => {
  const js = "console.log(1)", h = createHash("sha256").update(js).digest("base64");
  const csp = contentSecurityPolicy(`<script>${js}</script><script type="application/ld+json">{"a":1}</script><script src="/x.js"></script>`);
  const scriptSrc = csp.split("; ").find(p => p.startsWith("script-src"))!;
  assert.ok(scriptSrc.includes(`'sha256-${h}'`));
  assert.equal((scriptSrc.match(/sha256-/g) || []).length, 1);
});

test("http: a session cookie from before the rebrand (aih_session) keeps working and is swapped for perri_session", async () => {
  const w = world();
  const server = createServer(createApp(w.d, { distDir: "dist", secureCookies: true })).listen(0);
  const base = `http://localhost:${(server.address() as AddressInfo).port}`;
  try {
    const login = await fetch(base + "/api/auth/google", { method: "POST", headers: { "Content-Type": "application/json", Origin: base }, body: JSON.stringify({ credential: "g1|a@b.co|1" }) });
    const token = (login.headers.get("set-cookie") || "").match(/perri_session=([0-9a-f]{64})/)![1];
    const me = await fetch(base + "/api/auth/me", { headers: { Cookie: "aih_session=" + token } });
    assert.equal((await me.json()).user.email, "a@b.co", "still signed in with the old cookie");
    const set = me.headers.getSetCookie();
    assert.ok(set.some(c => c.startsWith("perri_session=" + token)), "new cookie issued"); assert.ok(set.some(c => /^aih_session=;.*Max-Age=0/.test(c)), "old cookie cleared");
    const out = await fetch(base + "/api/auth/logout", { method: "POST", headers: { "Content-Type": "application/json", Origin: base, Cookie: "aih_session=" + token }, body: "{}" });
    const cleared = out.headers.getSetCookie();
    assert.ok(cleared.some(c => /^perri_session=;/.test(c)) && cleared.some(c => /^aih_session=;/.test(c)), "sign-out clears both");
    assert.equal((await (await fetch(base + "/api/auth/me", { headers: { Cookie: "perri_session=" + token } })).json()).user, null);
  } finally { server.close(); }
});

test("http: a signed-in purchase is always billed to the account's email, whatever email the form sends", async () => {
  const w = world();
  const server = createServer(createApp(w.d, { distDir: "dist", secureCookies: true })).listen(0);
  const base = `http://localhost:${(server.address() as AddressInfo).port}`;
  const post = (path: string, body: unknown, headers: Record<string, string> = {}) => fetch(base + path, { method: "POST", headers: { "Content-Type": "application/json", Origin: base, ...headers }, body: JSON.stringify(body) });
  try {
    const login = await post("/api/auth/google", { credential: "g1|me@b.co|1" });
    const auth = { Cookie: (login.headers.get("set-cookie") || "").split(";")[0] };
    const r = await post("/api/subscribe", { packageId: "starter", name: "Me", email: "someone.else@b.co", phone: "9876543210", currency: "INR" }, auth);
    assert.equal(r.status, 200);
    const { subscriptionId } = await r.json();
    const rec = await w.d.store.get<{ email: string; userId: string }>("sub:" + subscriptionId);
    assert.equal(rec?.email, "me@b.co", "billing email = the signed-in account's email");
    await handleActivate(w.d, { subscriptionId, paymentId: "pay_ACCT0001", signature: hmacHex("rzp_secret", "pay_ACCT0001|" + subscriptionId) });
    const me = { id: rec!.userId, email: "me@b.co" };
    assert.equal((await handleRestore(w.d, { email: "me@b.co", subscriptionId }, "", me)).email, "me@b.co");
    await rejects(handleRestore(w.d, { email: "someone.else@b.co", subscriptionId }, "", me), 404);
    await rejects(handleRestore(w.d, { email: "me@b.co", subscriptionId }, "", { id: "other-user", email: "me@b.co" }), 404); // the plan belongs to an account, not to an email
    assert.equal((await post("/api/restore", { email: "me@b.co", subscriptionId })).status, 401); // signed out
  } finally { server.close(); }
});
