/* Admin panel part 2: AI costs per customer, growth figures, and the audited actions (bonus, cancel, cancel now, refund). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hmacHex, handleSubscribe, handleActivate, handleWebhook, type SubRecord } from "../core";
import type { AppDeps } from "../auth";
import { memoryStore, memoryChats } from "../memory";
import { memoryRecords } from "../records";
import { overview, growth } from "../admin";
import { USD_PER_CREDIT } from "../pricing";
import { createApp } from "../app";

const H = 3600_000;
interface Key { hash: string; limit: number; usage: number; disabled: boolean }
function world() {
  let t = Date.UTC(2026, 9, 10, 10); const clock = { now: () => t, advance: (ms: number) => { t += ms; } };
  const keys = new Map<string, Key>(), rzp: { url: string; body: Record<string, unknown> }[] = []; let n = 0;
  const fetchFn = (async (url: string | URL, init?: RequestInit) => {
    const u = String(url), method = init?.method || "GET", body = init?.body ? JSON.parse(String(init.body)) : {};
    if (u.includes("api.razorpay.com")) rzp.push({ url: u.replace("https://api.razorpay.com/v1", ""), body });
    if (u.endsWith("/v1/plans")) return Response.json({ id: "plan_T" + (++n) });
    if (u.endsWith("/v1/subscriptions")) return Response.json({ id: "sub_TEST" + (++n).toString().padStart(4, "0") });
    if (/\/v1\/subscriptions\/sub_\w+\/cancel$/.test(u)) return Response.json({ id: "x", status: body.cancel_at_cycle_end ? "active" : "cancelled", current_end: Math.floor((t + 20 * 24 * H) / 1000) });
    if (/\/v1\/payments\/pay_\w+\/refund$/.test(u)) return Response.json({ id: "rfnd_" + (++n), amount: body.amount });
    if (u.endsWith("/api/v1/credits")) return Response.json({ data: { total_credits: 40, total_usage: 3 } });
    if (/\/api\/v1\/keys\?offset=\d+$/.test(u)) { const off = +u.split("=")[1]; return Response.json({ data: off ? [] : [...keys.values()] }); }
    if (u.endsWith("/api/v1/keys") && method === "POST") { const k: Key = { hash: "h" + (++n), limit: body.limit, usage: 0, disabled: false }; keys.set(k.hash, k); return Response.json({ data: { hash: k.hash }, key: "sk-or-v1-k" + n }); }
    const km = u.match(/\/api\/v1\/keys\/(.+)$/);
    if (km) { const k = keys.get(decodeURIComponent(km[1]))!; if (method === "PATCH") Object.assign(k, body); return Response.json({ data: { ...k } }); }
    return Response.json({ error: { message: "unexpected " + u } }, { status: 500 });
  }) as typeof fetch;
  const records = memoryRecords();
  const d: AppDeps = {
    store: memoryStore(clock.now), chats: memoryChats(), records, fetch: fetchFn, now: clock.now, sleep: async () => undefined,
    env: { OPENROUTER_MANAGEMENT_KEY: "m", RAZORPAY_KEY_ID: "rzp_test_x", RAZORPAY_KEY_SECRET: "rzp_secret", RAZORPAY_WEBHOOK_SECRET: "wh", KEY_ENCRYPTION_SECRET: "e".repeat(40),
      SESSION_SECRET: "s".repeat(40), GOOGLE_CLIENT_ID: "cid", ADMIN_EMAILS: "boss@perri.in" } as AppDeps["env"],
    verifyGoogle: async tok => { const [sub, email] = tok.split("|"); return { sub, email, emailVerified: true, name: email.split("@")[0] }; },
    sendEmail: async () => undefined,
  };
  const dist = mkdtempSync(join(tmpdir(), "perri-admin2-")); writeFileSync(join(dist, "index.html"), "<!doctype html>");
  const server = createServer(createApp(d, { distDir: dist, secureCookies: true })).listen(0);
  const base = `http://localhost:${(server.address() as AddressInfo).port}`;
  const login = async (email: string) => { const r = await fetch(base + "/api/auth/google", { method: "POST", headers: { "Content-Type": "application/json", Origin: base }, body: JSON.stringify({ credential: "g-" + email + "|" + email }) });
    return { cookie: (r.headers.get("set-cookie") || "").split(";")[0], id: (await r.json()).user.id as string }; };
  const get = async (path: string, cookie: string) => (await fetch(base + "/api/admin/" + path, { headers: { Cookie: cookie } })).json();
  const action = (name: string, body: unknown, cookie: string, origin = base) => fetch(base + "/api/admin/actions/" + name, { method: "POST", headers: { "Content-Type": "application/json", Origin: origin, Cookie: cookie }, body: JSON.stringify(body) });
  let pays = 0;
  const buy = async (userId: string, email: string, packageId = "starter") => {
    const { subscriptionId } = await handleSubscribe(d, { packageId, name: "N", phone: "9876543210", currency: "INR" }, "", userId, email);
    const paymentId = "pay_P" + String(++pays).padStart(7, "0");
    await handleActivate(d, { subscriptionId, paymentId, signature: hmacHex("rzp_secret", paymentId + "|" + subscriptionId) });
    const s = (await d.store.get<SubRecord>("sub:" + subscriptionId))!;
    return { subscriptionId, paymentId, key: keys.get(s.keyHash!)! };
  };
  const renew = (subId: string, paymentId: string) => { const raw = JSON.stringify({ event: "subscription.charged", payload: { subscription: { entity: { id: subId } }, payment: { entity: { id: paymentId, amount: 49900, currency: "INR" } } } }); return handleWebhook(d, raw, hmacHex("wh", raw)); };
  return { d, clock, records, keys, rzp, login, get, action, buy, renew, close: () => server.close() };
}
const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;

test("costs: this month's AI spend per customer counts from the renewal; heaviest first; averages per plan", async () => {
  const w = world();
  try {
    const boss = await w.login("boss@perri.in");
    const a = await w.login("a@b.co"), b = await w.login("b@b.co");
    const pa = await w.buy(a.id, "a@b.co"), pb = await w.buy(b.id, "b@b.co", "creator");
    pa.key.usage = 1.2; pb.key.usage = 0.9;                          // month 1
    await w.renew(pa.subscriptionId, "pay_RENEW001");                // a renews: their month restarts at $1.20
    assert.equal((await w.d.store.get<SubRecord>("sub:" + pa.subscriptionId))!.periodStartUsage, 1.2);
    pa.key.usage = 1.2 + 0.7;                                        // month 2 so far: $0.70 of $1.40 = 50%
    const c = await w.get("costs", boss.cookie);
    assert.equal(c.available, true); assert.equal(c.payingCustomers, 2);
    assert.ok(near(c.aiSpendThisMonthUsd, 1.6)); // 0.70 + 0.90
    assert.deepEqual(c.heaviest.map((r: { email: string; pct: number }) => [r.email, r.pct]), [["a@b.co", 50], ["b@b.co", 19.3]]);
    assert.equal(c.byPlan.Starter.customers, 1); assert.ok(near(c.byPlan.Creator.spendUsd, 0.9));
    assert.equal(c.openRouterBalanceUsd, 37);
    pb.key.usage = 4.0; // 86% of Creator's $4.67
    const heavy = await w.get("users?filter=heavy", boss.cookie);
    assert.deepEqual(heavy.rows.map((r: { email: string }) => r.email), ["b@b.co"]);
  } finally { w.close(); }
});

test("growth: funnel, sign-in method, inviters and reminder results", async () => {
  const w = world();
  try {
    const a = await w.login("a@b.co"); await w.login("b@b.co"); await w.login("c@b.co");
    const p = await w.buy(a.id, "a@b.co"); await w.renew(p.subscriptionId, "pay_RENEW001");
    const snap = await w.records.adminSnapshot();
    const g = growth(snap, w.clock.now());
    assert.deepEqual(g.funnel, { signedUp: 3, bought: 1, renewed: 1, stillPaying: 1, boughtPct: 33.3, renewedPct: 100, stillPayingPct: 100 });
    assert.deepEqual(g.signIn, { google: 3, facebook: 0, email: 0 });
    assert.equal(g.cohorts.length, 12); assert.equal(g.cohorts[11].signedUp, 3);
  } finally { w.close(); }
});

test("actions: bonus credits, cancel at month end, cancel now — admin only, reason required, all logged", async () => {
  const w = world();
  try {
    const boss = await w.login("boss@perri.in"), cust = await w.login("a@b.co"), other = await w.login("x@b.co");
    const p = await w.buy(cust.id, "a@b.co");
    assert.equal((await w.action("bonus", { userId: cust.id, credits: 50_000, reason: "sorry" }, other.cookie)).status, 403, "not an admin");
    assert.equal((await w.action("bonus", { userId: cust.id, credits: 50_000 }, boss.cookie)).status, 400, "reason required");
    assert.equal((await w.action("bonus", { userId: cust.id, credits: 5, reason: "too small" }, boss.cookie)).status, 400);
    assert.equal((await w.action("bonus", { userId: cust.id, credits: 50_000, reason: "sorry" }, boss.cookie, "https://evil.example")).status, 403, "cross-site blocked");
    const r = await w.action("bonus", { userId: cust.id, credits: 50_000, reason: "Reply failed twice" }, boss.cookie);
    assert.equal(r.status, 200); assert.ok(near(p.key.limit, 1.4 + 50_000 * USD_PER_CREDIT));
    assert.equal((await w.action("cancel", { subscriptionId: p.subscriptionId, reason: "Asked by email" }, boss.cookie)).status, 200);
    assert.equal((await w.d.store.get<SubRecord>("sub:" + p.subscriptionId))!.cancelAtEnd, true);
    assert.deepEqual(w.rzp.filter(x => x.url.endsWith("/cancel")).map(x => x.body), [{ cancel_at_cycle_end: 1 }]);
    assert.equal((await w.action("cancel-now", { subscriptionId: p.subscriptionId, reason: "Fraud report" }, boss.cookie)).status, 200);
    assert.deepEqual(w.rzp.filter(x => x.url.endsWith("/cancel")).map(x => x.body)[1], { cancel_at_cycle_end: 0 });
    assert.equal((await w.d.store.get<SubRecord>("sub:" + p.subscriptionId))!.status, "cancelled"); assert.equal(p.key.disabled, true);
    const logged = w.records.log.filter(l => l.action).map(l => [l.action, l.reason]);
    assert.deepEqual(logged, [["bonus", "Reply failed twice"], ["cancel", "Asked by email"], ["cancel-now", "Fraud report"]]);
    w.clock.advance(13 * H);
    assert.equal((await w.action("bonus", { userId: cust.id, credits: 50_000, reason: "late" }, boss.cookie)).status, 401, "stale admin sign-in");
  } finally { w.close(); }
});

test("actions: refunds — full or partial, never more than paid; revenue becomes net", async () => {
  const w = world();
  try {
    const boss = await w.login("boss@perri.in"), cust = await w.login("a@b.co");
    const p = await w.buy(cust.id, "a@b.co");
    assert.equal((await w.action("refund", { paymentId: p.paymentId, amount: 200, reason: "Partial goodwill" }, boss.cookie)).status, 200);
    assert.deepEqual(w.rzp.find(x => x.url.endsWith("/refund"))!.body, { amount: 20000, notes: { reason: "Partial goodwill", by: "perri-admin" } });
    const over = await w.action("refund", { paymentId: p.paymentId, amount: 300, reason: "Too much" }, boss.cookie);
    assert.equal(over.status, 400); assert.match((await over.json()).error, /At most 299 INR/);
    assert.equal((await w.action("refund", { paymentId: p.paymentId, reason: "Rest of it" }, boss.cookie)).status, 200, "no amount = the rest");
    const pay = w.records.payments.get(p.paymentId)!; assert.equal(pay.refunded!.amount, 499); assert.equal(pay.refunded!.refundIds.length, 2);
    assert.equal((await w.action("refund", { paymentId: p.paymentId, reason: "Again" }, boss.cookie)).status, 400, "nothing left to refund");
    const ov = overview(await w.records.adminSnapshot(), w.clock.now());
    assert.deepEqual(ov.revenue.thisMonth, { INR: 0 }); assert.deepEqual(ov.revenue.refundsThisMonth, { INR: 499 });
    assert.deepEqual((await w.get("payments", boss.cookie)).totals, { INR: 0 });
  } finally { w.close(); }
});
