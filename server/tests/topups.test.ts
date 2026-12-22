/* One-time credit top-ups: added to the current month of an active plan, credited once, expire at renewal. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { hmacHex, handleSubscribe, handleActivate, handleWebhook, handleConfig, planForUser, type Deps, type SubRecord } from "../core";
import { handleTopupOrder, handleTopupVerify } from "../topups";
import { memoryStore, memoryChats } from "../memory";
import { memoryRecords } from "../records";
import { USD_PER_CREDIT } from "../pricing";
import { referralCodeFor } from "../referrals";
import { startEmailLogin, verifyEmailLogin, type AppDeps } from "../auth";
import { createApp } from "../app";

interface Key { hash: string; limit: number; usage: number; disabled: boolean }
function world() {
  const keys = new Map<string, Key>(), orders: Record<string, unknown>[] = []; let n = 0;
  const fetchFn = (async (url: string | URL, init?: RequestInit) => {
    const u = String(url), method = init?.method || "GET", body = init?.body ? JSON.parse(String(init.body)) : {};
    if (u.endsWith("/v1/plans")) return Response.json({ id: "plan_T" + (++n) });
    if (u.endsWith("/v1/subscriptions")) return Response.json({ id: "sub_TEST" + (++n).toString().padStart(4, "0") });
    if (u.endsWith("/v1/orders")) { orders.push(body); return Response.json({ id: "order_T" + (++n).toString().padStart(6, "0"), ...body }); }
    if (u.endsWith("/api/v1/keys") && method === "POST") { const k: Key = { hash: "h" + (++n), limit: body.limit, usage: 0, disabled: false }; keys.set(k.hash, k); return Response.json({ data: { hash: k.hash }, key: "sk-or-v1-k" + n }); }
    const km = u.match(/\/api\/v1\/keys\/(.+)$/);
    if (km) { const k = keys.get(decodeURIComponent(km[1]))!; if (method === "PATCH") Object.assign(k, body); return Response.json({ data: { ...k } }); }
    return Response.json({ error: { message: "unexpected " + u } }, { status: 500 });
  }) as typeof fetch;
  const records = memoryRecords(); const codes: string[] = [];
  const d: AppDeps = {
    store: memoryStore(), chats: memoryChats(), records, fetch: fetchFn, sleep: async () => undefined,
    env: { OPENROUTER_MANAGEMENT_KEY: "m", RAZORPAY_KEY_ID: "rzp_test_x", RAZORPAY_KEY_SECRET: "rzp_secret", RAZORPAY_WEBHOOK_SECRET: "wh", KEY_ENCRYPTION_SECRET: "e".repeat(40), SESSION_SECRET: "s".repeat(40), GOOGLE_CLIENT_ID: "cid" },
    verifyGoogle: async tok => { const [sub, email] = tok.split("|"); return { sub, email, emailVerified: true, name: "G" }; },
    sendEmail: async (_to, subject) => { if (/sign-in code$/.test(subject)) codes.push(subject.slice(0, 6)); },
  };
  let pays = 0;
  const signUp = async (email: string, ref?: string) => { await startEmailLogin(d, { email }); return (await verifyEmailLogin(d, { email, code: codes[codes.length - 1], ref })).user; };
  const plan = async (userId: string, email = "a@b.co") => {
    const { subscriptionId } = await handleSubscribe(d, { packageId: "starter", name: "A", phone: "9876543210", currency: "INR" }, "", userId, email);
    const paymentId = "pay_P" + String(++pays).padStart(7, "0");
    await handleActivate(d, { subscriptionId, paymentId, signature: hmacHex("rzp_secret", paymentId + "|" + subscriptionId) });
    return { subscriptionId, paymentId };
  };
  const sign = (orderId: string, paymentId: string) => hmacHex("rzp_secret", orderId + "|" + paymentId);
  const webhook = (event: string, payload: Record<string, unknown>) => { const raw = JSON.stringify({ event, payload }); return handleWebhook(d, raw, hmacHex("wh", raw)); };
  const keyOf = async (subId: string) => keys.get((await d.store.get<SubRecord>("sub:" + subId))!.keyHash!)!;
  return { d: d as AppDeps & Deps, records, orders, signUp, plan, sign, webhook, keyOf };
}
const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;

test("topups: the config lists the 3 packs with a price in every currency", () => {
  const c = handleConfig({ RAZORPAY_KEY_ID: "x", RAZORPAY_KEY_SECRET: "y", OPENROUTER_MANAGEMENT_KEY: "z", KEY_ENCRYPTION_SECRET: "k".repeat(40) });
  assert.deepEqual(c.topups.map(t => [t.id, t.credits, t.prices.INR, t.prices.USD]), [["t2k", 2000, 449, 5], ["t6k", 6000, 1249, 14], ["t20k", 20_000, 3999, 45]]);
});

test("topups: buy a pack → credits added to this month, recorded as revenue, credited only once", async () => {
  const w = world();
  const { subscriptionId } = await w.plan("u1");
  const o = await handleTopupOrder(w.d, "u1", { packId: "t2k", currency: "INR" });
  assert.equal(o.amount, 449); assert.equal(o.credits, 2000);
  assert.equal(w.orders[0].amount, 44900); assert.equal(w.orders[0].currency, "INR");
  const r = await handleTopupVerify(w.d, "u1", { orderId: o.orderId, paymentId: "pay_TOPUP0001", signature: w.sign(o.orderId, "pay_TOPUP0001") });
  assert.equal(r.topupCredits, 2000);
  assert.ok(near((await w.keyOf(subscriptionId)).limit, 5.8 + 2000 * USD_PER_CREDIT));
  assert.equal((await planForUser(w.d, "u1"))?.topupCredits, 2000);
  await w.webhook("order.paid", { order: { entity: { id: o.orderId } }, payment: { entity: { id: "pay_TOPUP0001" } } }); // Razorpay's copy
  await handleTopupVerify(w.d, "u1", { orderId: o.orderId, paymentId: "pay_TOPUP0001", signature: w.sign(o.orderId, "pay_TOPUP0001") }); // a double click
  assert.ok(near((await w.keyOf(subscriptionId)).limit, 5.8 + 2000 * USD_PER_CREDIT), "credited once");
  const pay = w.records.payments.get("pay_TOPUP0001")!;
  assert.deepEqual([pay.kind, pay.amount, pay.currency, pay.credits, pay.orderId], ["topup", 449, "INR", 2000, o.orderId]);
});

test("topups: credited from the webhook alone if the browser closed; prices follow the chosen currency", async () => {
  const w = world();
  const { subscriptionId } = await w.plan("u1");
  const o = await handleTopupOrder(w.d, "u1", { packId: "t20k", currency: "USD" });
  assert.equal(w.orders[0].amount, 4500); assert.equal(w.orders[0].currency, "USD");
  await w.webhook("order.paid", { order: { entity: { id: o.orderId } }, payment: { entity: { id: "pay_TOPUP0002" } } });
  assert.ok(near((await w.keyOf(subscriptionId)).limit, 5.8 + 20_000 * USD_PER_CREDIT));
  assert.equal((await planForUser(w.d, "u1"))?.topupCredits, 20_000);
});

test("topups: refused without an active plan, for unknown packs, forged signatures and other people's orders", async () => {
  const w = world();
  await assert.rejects(handleTopupOrder(w.d, "u1", { packId: "t2k" }), /active plans/);
  await w.plan("u1");
  await assert.rejects(handleTopupOrder(w.d, "u1", { packId: "huge" }), /pack/);
  await assert.rejects(handleTopupOrder(w.d, "u1", { packId: "t2k", currency: "JPY" }), /currency/);
  const o = await handleTopupOrder(w.d, "u1", { packId: "t2k" });
  await assert.rejects(handleTopupVerify(w.d, "u1", { orderId: o.orderId, paymentId: "pay_TOPUP0003", signature: "00".repeat(32) }), /verification/);
  await assert.rejects(handleTopupVerify(w.d, "u2", { orderId: o.orderId, paymentId: "pay_TOPUP0003", signature: w.sign(o.orderId, "pay_TOPUP0003") }), /couldn't find/);
  assert.equal((await planForUser(w.d, "u1"))?.topupCredits, 0);
  const r = await w.webhook("order.paid", { order: { entity: { id: "order_UNKNOWN1" } }, payment: { entity: { id: "pay_X0000001" } } });
  assert.equal((r as { topup: unknown }).topup, null, "someone else's order (e.g. made outside Perri) is ignored");
});

test("topups: top-up and referral bonus stack this month, and both expire at renewal", async () => {
  const w = world();
  const sharer = await w.signUp("sharer@b.co");
  const { subscriptionId } = await w.plan(sharer.id, "sharer@b.co");
  const friend = await w.signUp("friend@b.co", await referralCodeFor(w.d, sharer.id));
  await w.plan(friend.id, "friend@b.co"); // sharer earns 10 bonus credits
  const o = await handleTopupOrder(w.d, sharer.id, { packId: "t6k" });
  await handleTopupVerify(w.d, sharer.id, { orderId: o.orderId, paymentId: "pay_TOPUP0004", signature: w.sign(o.orderId, "pay_TOPUP0004") });
  const p = (await planForUser(w.d, sharer.id))!;
  assert.deepEqual([p.bonusCredits, p.topupCredits], [100, 6000]);
  const k = await w.keyOf(subscriptionId);
  assert.ok(near(k.limit, 5.8 + 6100 * USD_PER_CREDIT));
  k.usage = 2;
  await w.webhook("subscription.charged", { subscription: { entity: { id: subscriptionId } }, payment: { entity: { id: "pay_RENEW0001", amount: 100000, currency: "INR" } } });
  assert.ok(near(k.limit, 2 + 5.8), "renewal: usage + the plan's allowance — last month's extras are gone");
  const after = (await planForUser(w.d, sharer.id))!; assert.deepEqual([after.bonusCredits, after.topupCredits], [0, 0]);
});

test("topups: the HTTP routes need sign-in", async () => {
  const w = world();
  const server = createServer(createApp(w.d, { distDir: "dist", secureCookies: true })).listen(0);
  try {
    const base = `http://localhost:${(server.address() as AddressInfo).port}`;
    for (const path of ["/api/topup/order", "/api/topup/verify"])
      assert.equal((await fetch(base + path, { method: "POST", headers: { "Content-Type": "application/json", Origin: base }, body: "{}" })).status, 401, path);
  } finally { server.close(); }
});

test("topups: an order paid before the Dec 2026 credit scale is converted to today's credits", async () => {
  const w = world(); const { subscriptionId } = await w.plan("u1");
  const o = await handleTopupOrder(w.d, "u1", { packId: "t2k" });
  // the same order as it was stored before the new scale: old ≈ token credits, no scale mark
  const rec = await w.d.store.get<Record<string, unknown>>("topup:" + o.orderId);
  await w.d.store.set("topup:" + o.orderId, { ...rec, packId: "small", credits: 100_000, scale: undefined });
  await handleTopupVerify(w.d, "u1", { orderId: o.orderId, paymentId: "pay_TOPUP0009", signature: w.sign(o.orderId, "pay_TOPUP0009") });
  assert.equal((await planForUser(w.d, "u1"))?.topupCredits, 402, "100,000 old credits ≈ $0.47 ≈ 402 new credits");
  assert.ok(near((await w.keyOf(subscriptionId)).limit, 5.8 + 402 * USD_PER_CREDIT));
});
