/* Admin panel: who gets in, the figures it shows, the lists, CSV export and the audit log. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hmacHex, handleSubscribe, handleActivate, handleWebhook, handleCancel } from "../core";
import { handleTopupOrder, handleTopupVerify } from "../topups";
import { deleteAccount, userFromSession, type AppDeps } from "../auth";
import { memoryStore, memoryChats } from "../memory";
import { memoryRecords } from "../records";
import { overview, adminEmails } from "../admin";
import { createApp } from "../app";

const H = 3600_000, DAY = 24 * H;
function world() {
  let t = Date.UTC(2026, 9, 10, 10); const clock = { now: () => t, advance: (ms: number) => { t += ms; } };
  const keys = new Map<string, { limit: number; usage: number; disabled: boolean }>(); let n = 0;
  const fetchFn = (async (url: string | URL, init?: RequestInit) => {
    const u = String(url), method = init?.method || "GET", body = init?.body ? JSON.parse(String(init.body)) : {};
    if (u.endsWith("/v1/plans")) return Response.json({ id: "plan_T" + (++n) });
    if (u.endsWith("/v1/subscriptions")) return Response.json({ id: "sub_TEST" + (++n).toString().padStart(4, "0") });
    if (u.endsWith("/v1/orders")) return Response.json({ id: "order_T" + (++n).toString().padStart(6, "0") });
    if (/\/v1\/subscriptions\/sub_\w+\/cancel$/.test(u)) return Response.json({ id: "x", status: "active", current_end: Math.floor((t + 20 * DAY) / 1000) });
    if (u.endsWith("/api/v1/credits")) return Response.json({ data: { total_credits: 50, total_usage: 12.5 } });
    if (u.endsWith("/api/v1/keys") && method === "POST") { const h = "h" + (++n); keys.set(h, { limit: body.limit, usage: 0, disabled: false }); return Response.json({ data: { hash: h }, key: "sk-or-v1-k" + n }); }
    const km = u.match(/\/api\/v1\/keys\/(.+)$/);
    if (km) { const k = keys.get(decodeURIComponent(km[1]))!; if (method === "PATCH") Object.assign(k, body); return Response.json({ data: { ...k } }); }
    return Response.json({ error: { message: "unexpected " + u } }, { status: 500 });
  }) as typeof fetch;
  const records = memoryRecords();
  const d: AppDeps = {
    store: memoryStore(clock.now), chats: memoryChats(), records, fetch: fetchFn, now: clock.now, sleep: async () => undefined,
    env: { OPENROUTER_MANAGEMENT_KEY: "m", RAZORPAY_KEY_ID: "rzp_test_x", RAZORPAY_KEY_SECRET: "rzp_secret", RAZORPAY_WEBHOOK_SECRET: "wh", KEY_ENCRYPTION_SECRET: "e".repeat(40),
      SESSION_SECRET: "s".repeat(40), GOOGLE_CLIENT_ID: "cid", ADMIN_EMAILS: " Boss@Perri.in , ops@perri.in" } as AppDeps["env"],
    verifyGoogle: async tok => { const [sub, email] = tok.split("|"); return { sub, email, emailVerified: true, name: email.split("@")[0] }; },
    sendEmail: async () => undefined,
  };
  const dist = mkdtempSync(join(tmpdir(), "perri-admin-")); writeFileSync(join(dist, "index.html"), "<!doctype html><div id=root></div>");
  const server = createServer(createApp(d, { distDir: dist, secureCookies: true })).listen(0);
  const base = `http://localhost:${(server.address() as AddressInfo).port}`;
  const login = async (email: string) => { const r = await fetch(base + "/api/auth/google", { method: "POST", headers: { "Content-Type": "application/json", Origin: base }, body: JSON.stringify({ credential: "g-" + email + "|" + email }) });
    const cookie = (r.headers.get("set-cookie") || "").split(";")[0]; return { cookie, id: (await r.json()).user.id as string }; };
  const admin = (path: string, cookie?: string) => fetch(base + "/api/admin/" + path, { headers: cookie ? { Cookie: cookie } : {} });
  let pays = 0;
  const buy = async (userId: string, email: string, packageId = "starter", currency = "INR") => {
    const { subscriptionId } = await handleSubscribe(d, { packageId, name: "N", phone: "9876543210", currency }, "", userId, email);
    const paymentId = "pay_P" + String(++pays).padStart(7, "0");
    await handleActivate(d, { subscriptionId, paymentId, signature: hmacHex("rzp_secret", paymentId + "|" + subscriptionId) });
    return subscriptionId;
  };
  const webhook = (event: string, subId: string, paymentId?: string) => { const raw = JSON.stringify({ event, payload: { subscription: { entity: { id: subId } }, ...(paymentId ? { payment: { entity: { id: paymentId, amount: 100000, currency: "INR" } } } : {}) } }); return handleWebhook(d, raw, hmacHex("wh", raw)); };
  return { d, clock, records, keys, login, admin, buy, webhook, close: () => server.close(), base };
}

test("admin: ADMIN_EMAILS is read loosely (spaces, case)", () => {
  assert.deepEqual(adminEmails({ ADMIN_EMAILS: " Boss@Perri.in , ops@perri.in,," }), ["boss@perri.in", "ops@perri.in"]);
  assert.deepEqual(adminEmails({}), []);
});

test("admin: only listed emails with a recent sign-in get in; every request is logged", async () => {
  const w = world();
  try {
    assert.equal((await w.admin("me")).status, 401, "not signed in");
    const user = await w.login("someone@b.co");
    assert.equal((await w.admin("overview", user.cookie)).status, 403, "signed in but not an admin");
    const boss = await w.login("boss@perri.in");
    const me = await w.admin("me", boss.cookie); assert.equal(me.status, 200); assert.equal((await me.json()).email, "boss@perri.in");
    w.clock.advance(13 * H);
    const stale = await w.admin("overview", boss.cookie); assert.equal(stale.status, 401); assert.match((await stale.json()).error, /sign in again/i);
    const fresh = await w.login("boss@perri.in"); assert.equal((await w.admin("overview", fresh.cookie)).status, 200);
    assert.deepEqual(w.records.log.map(l => [l.admin, l.path]), [["boss@perri.in", "me"], ["boss@perri.in", "overview"]], "refused requests aren't logged; allowed ones are");
    assert.equal((await fetch(w.base + "/api/admin/overview", { method: "POST", headers: { Cookie: fresh.cookie } })).status, 405, "read-only");
    const page = await fetch(w.base + "/admin"); assert.equal(page.status, 200); assert.equal(page.headers.get("x-robots-tag"), "noindex, nofollow");
  } finally { w.close(); }
});

test("admin: overview figures — users, conversion, MRR, revenue by type and month, plans, referrals", async () => {
  const w = world();
  try {
    const a = await w.login("a@b.co"), b = await w.login("b@b.co"), c = await w.login("c@b.co"); await w.login("d@b.co");
    const subA = await w.buy(a.id, "a@b.co"); await w.buy(b.id, "b@b.co", "creator", "USD"); const subC = await w.buy(c.id, "c@b.co");
    await w.webhook("subscription.charged", subA, "pay_RENEW001");                       // a renews
    await handleCancel(w.d, c.id, { subscriptionId: subC });                              // c cancels (still running)
    const o = await handleTopupOrder(w.d, a.id, { packId: "t2k", currency: "INR" });    // a tops up
    await handleTopupVerify(w.d, a.id, { orderId: o.orderId, paymentId: "pay_TOP00001", signature: hmacHex("rzp_secret", o.orderId + "|pay_TOP00001") });
    const gone = await w.login("e@b.co");
    await deleteAccount(w.d, (await userFromSession(w.d, gone.cookie.split("=")[1]))!);
    const snap = await w.records.adminSnapshot();
    const ov = overview(snap, w.clock.now());
    assert.deepEqual(ov.users, { total: 4, new24h: 4, new7d: 4, new30d: 4, paying: 3, endedPlans: 0, neverPaid: 1, deleted: 1, unsubscribed: 0 });
    assert.equal(ov.conversionPct, 60); // 3 of 5 ever paid
    assert.deepEqual(ov.mrr, { INR: 1000, USD: 29 }, "c is cancelling, so not recurring");
    assert.deepEqual(ov.subscriptions.planSplit, { Starter: 2, Creator: 1 });
    assert.equal(ov.subscriptions.cancelling, 1);
    assert.deepEqual(ov.revenue.thisMonth, { INR: 1000 + 1000 + 1000 + 449, USD: 29 });
    assert.deepEqual(ov.revenue.byKind, { first: { INR: 2000, USD: 29 }, renewal: { INR: 1000 }, topup: { INR: 449 } });
    assert.equal(ov.revenueMonthly.length, 12); assert.deepEqual(ov.revenueMonthly[11], { month: "2026-10", byCurrency: { INR: 3449, USD: 29 } });
    assert.equal(ov.signupsWeekly.reduce((s, x) => s + x.count, 0), 5);
    const viaHttp = await (await w.admin("overview", (await w.login("ops@perri.in")).cookie)).json();
    assert.equal(viaHttp.openRouterBalanceUsd, 37.5);
  } finally { w.close(); }
});

test("admin: user, subscription and payment lists filter, search and page; user detail shows live credits; CSV has no secrets", async () => {
  const w = world();
  try {
    const boss = await w.login("boss@perri.in");
    const a = await w.login("asha@b.co"); await w.login("ravi@b.co");
    const subA = await w.buy(a.id, "asha@b.co");
    for (let k = 0; k < 55; k++) await w.login(`u${k}@b.co`);
    const get = async (p: string) => (await w.admin(p, boss.cookie)).json();
    const all = await get("users"); assert.equal(all.total, 58); assert.equal(all.rows.length, 50); assert.equal(all.pages, 2);
    assert.equal((await get("users?page=2")).rows.length, 8);
    assert.deepEqual((await get("users?filter=paying")).rows.map((r: { email: string }) => r.email), ["asha@b.co"]);
    assert.deepEqual((await get("users?q=RAVI")).rows.map((r: { email: string }) => r.email), ["ravi@b.co"]);
    const det = await get("users/" + a.id);
    assert.equal(det.user.email, "asha@b.co"); assert.equal(det.payments.length, 1); assert.equal(det.subscriptions[0]._id, subA);
    assert.deepEqual(det.usage, { usedCredits: 0, limitCredits: 5000, disabled: false });
    assert.equal((await get("subscriptions?filter=active")).total, 1); assert.equal((await get("subscriptions?filter=halted")).total, 0);
    const pays = await get("payments?kind=first"); assert.deepEqual(pays.totals, { INR: 1000 });
    const csv = await w.admin("export?type=users", boss.cookie);
    assert.match(csv.headers.get("content-type") || "", /text\/csv/); assert.match(csv.headers.get("content-disposition") || "", /perri-users\.csv/);
    const text = await csv.text();
    assert.match(text, /^﻿?email,name,phone,signed_up/); assert.match(text, /asha@b\.co/);
    assert.ok(!/sk-or-v1|keyHash|keyEnc|token/.test(text));
    assert.match(await (await w.admin("export?type=payments", boss.cookie)).text(), /pay_P0000001/);
  } finally { w.close(); }
});

test("revenue per day: every day of the chosen month, net of refunds, with the months to pick from", async () => {
  const { revenueDaily } = await import("../admin");
  const pay = (id: string, at: string, amount: number, currency: "INR" | "USD" = "INR", refunded?: number) =>
    ({ _id: id, subscriptionId: "s" + id, email: "a@b.c", packageId: "starter", amount, currency, kind: "first" as const, paidAt: new Date(at), ...(refunded ? { refunded: { amount: refunded, at: new Date(at), refundIds: ["r"] } } : {}) });
  const snap = { users: [], subs: [], payments: [pay("1", "2026-10-03T10:00:00Z", 499), pay("2", "2026-10-03T23:59:00Z", 1499, "INR", 499), pay("3", "2026-10-31T05:00:00Z", 8, "USD"), pay("4", "2026-09-15T00:00:00Z", 499)] };
  const now = Date.parse("2026-10-22T12:00:00Z");
  const oct = revenueDaily(snap, now);
  assert.equal(oct.month, "2026-10"); assert.equal(oct.days.length, 31);
  assert.deepEqual(oct.days[2], { day: "2026-10-03", byCurrency: { INR: 1499 } }); // 499 + (1499 − 499 refunded)
  assert.deepEqual(oct.days[30].byCurrency, { USD: 8 });
  assert.deepEqual(oct.total, { INR: 1499, USD: 8 });
  assert.equal(oct.months[0], "2026-10"); assert.ok(oct.months.includes("2025-11"));
  const sep = revenueDaily(snap, now, "2026-09");
  assert.equal(sep.days.length, 30); assert.deepEqual(sep.total, { INR: 499 });
  assert.equal(revenueDaily(snap, now, "2027-01").month, "2026-10"); // future or junk → this month
  assert.equal(revenueDaily(snap, now, "nope").month, "2026-10");
  assert.equal(revenueDaily(snap, now, "2026-02").days.length, 28);
});
