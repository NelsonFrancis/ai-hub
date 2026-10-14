import { test } from "node:test";
import assert from "node:assert/strict";
import { handleSubscribe, handleActivate, handleWebhook, handleRestore, handleStatus, handleConfig, hmacHex, planForUser, type Deps, type SubRecord, HttpError } from "../core";
import { memoryStore } from "../memory";
import { tierUsd } from "../pricing";

/* ---------- fakes: in-memory storage, OpenRouter and Razorpay ---------- */
const fakeStore = () => memoryStore();
interface OrKey { key: string; hash: string; name: string; limit: number; usage: number; disabled: boolean }
function fakeWorld() {
  const keys = new Map<string, OrKey>(); const subs: string[] = []; const calls: string[] = [];
  const plans: { id: string; item: { name: string; amount: number; currency: string } }[] = [];
  let n = 0;
  const fetchFn = (async (url: string | URL, init?: RequestInit) => {
    const u = String(url), method = init?.method || "GET", body = init?.body ? JSON.parse(String(init.body)) : {};
    calls.push(`${method} ${u.replace(/https:\/\/[^/]+/, "")}`);
    if (u === "https://api.razorpay.com/v1/plans") { const p = { id: "plan_T" + (++n), ...body }; plans.push(p); return Response.json(p); }
    if (u === "https://api.razorpay.com/v1/subscriptions") { const id = "sub_TEST" + (++n).toString().padStart(4, "0"); subs.push(id); return Response.json({ id, plan_id: body.plan_id }); }
    if (u === "https://openrouter.ai/api/v1/keys" && method === "POST") {
      const k: OrKey = { key: "sk-or-v1-cust" + (++n), hash: "h" + n, name: body.name, limit: body.limit, usage: 0, disabled: false }; keys.set(k.hash, k);
      return Response.json({ data: { hash: k.hash, name: k.name, limit: k.limit, disabled: false }, key: k.key });
    }
    const m = u.match(/^https:\/\/openrouter\.ai\/api\/v1\/keys\/(.+)$/);
    if (m) { const k = keys.get(decodeURIComponent(m[1])); if (!k) return Response.json({ error: { message: "nf" } }, { status: 404 });
      if (method === "PATCH") Object.assign(k, body); return Response.json({ data: { hash: k.hash, limit: k.limit, usage: k.usage, disabled: k.disabled } }); }
    return Response.json({ error: { message: "unexpected " + u } }, { status: 500 });
  }) as typeof fetch;
  const env = { OPENROUTER_MANAGEMENT_KEY: "mgmt", RAZORPAY_KEY_ID: "rzp_test_abc", RAZORPAY_KEY_SECRET: "rzp_secret", RAZORPAY_WEBHOOK_SECRET: "wh_secret", KEY_ENCRYPTION_SECRET: "x".repeat(40) };
  const store = fakeStore();
  const deps: Deps = { store, env, fetch: fetchFn, sleep: async () => undefined };
  return { deps, keys, subs, calls, store, env, plans };
}
const buyer = { packageId: "starter", name: "Rahul", email: "Rahul@Example.com", phone: "+91 98765 43210" };
const sign = (secret: string, pay: string, sub: string) => hmacHex(secret, pay + "|" + sub);
const webhook = (w: ReturnType<typeof fakeWorld>, event: string, subId: string, paymentId?: string) => {
  const raw = JSON.stringify({ event, payload: { subscription: { entity: { id: subId } }, ...(paymentId ? { payment: { entity: { id: paymentId } } } : {}) } });
  return handleWebhook(w.deps, raw, hmacHex(w.env.RAZORPAY_WEBHOOK_SECRET, raw));
};
const rejects = async (p: Promise<unknown>, status: number) => { await assert.rejects(p, (e: unknown) => e instanceof HttpError && e.status === status); };

test("config: purchases enabled only when every secret is set", () => {
  assert.equal(handleConfig({}).enabled, false);
  const w = fakeWorld(); const c = handleConfig(w.env);
  assert.equal(c.enabled, true); assert.equal(c.keyId, "rzp_test_abc"); assert.deepEqual(c.packages.map(p => p.id), ["starter", "creator", "pro", "studio"]);
  assert.equal(c.packages[0].prices.INR, 499); assert.equal(c.packages[0].prices.USD, 8); assert.equal(c.packages[0].credits, 300_000);
});

test("subscribe: validates input and creates a Razorpay subscription on the right plan", async () => {
  const w = fakeWorld();
  await rejects(handleSubscribe(w.deps, { ...buyer, packageId: "gold" }), 400);
  await rejects(handleSubscribe(w.deps, { ...buyer, email: "nope" }), 400);
  await rejects(handleSubscribe(w.deps, { ...buyer, phone: "12" }), 400);
  const r = await handleSubscribe(w.deps, buyer);
  assert.match(r.subscriptionId, /^sub_TEST/); assert.equal(r.keyId, "rzp_test_abc");
  const rec = await w.store.get<SubRecord>("sub:" + r.subscriptionId);
  assert.equal(rec?.email, "rahul@example.com"); assert.equal(rec?.phone, "+919876543210"); assert.equal(rec?.status, "created");
});

test("activate: rejects forged or unknown payments", async () => {
  const w = fakeWorld(); const { subscriptionId } = await handleSubscribe(w.deps, buyer);
  await rejects(handleActivate(w.deps, { subscriptionId, paymentId: "pay_ABC123", signature: "00".repeat(32) }), 400);
  await rejects(handleActivate(w.deps, { subscriptionId: "sub_UNKNOWN1", paymentId: "pay_ABC123", signature: sign("rzp_secret", "pay_ABC123", "sub_UNKNOWN1") }), 404);
  // signature made with the wrong secret
  await rejects(handleActivate(w.deps, { subscriptionId, paymentId: "pay_ABC123", signature: sign("attacker", "pay_ABC123", subscriptionId) }), 400);
  assert.equal(w.keys.size, 0, "no key may be created for a forged payment");
});

test("activate: creates ONE capped key ($1.40 for Starter) and hands it to the app; repeat calls reuse it", async () => {
  const w = fakeWorld(); const { subscriptionId } = await handleSubscribe(w.deps, buyer);
  const body = { subscriptionId, paymentId: "pay_FIRST01", signature: sign("rzp_secret", "pay_FIRST01", subscriptionId) };
  const a = await handleActivate(w.deps, body);
  assert.match(a.key, /^sk-or-v1-cust/); assert.equal(a.packageName, "Starter"); assert.equal(a.credits, 300_000); assert.ok(a.token.length >= 32);
  const [k] = [...w.keys.values()]; assert.equal(k.limit, 1.4); assert.match(k.name, /Starter · rahul@example.com/);
  const b = await handleActivate(w.deps, body);
  assert.equal(b.key, a.key); assert.equal(w.keys.size, 1, "second activation must not create a second key");
});

test("security: customer keys are stored encrypted, never in plain text", async () => {
  const w = fakeWorld(); const { subscriptionId } = await handleSubscribe(w.deps, buyer);
  const a = await handleActivate(w.deps, { subscriptionId, paymentId: "pay_FIRST01", signature: sign("rzp_secret", "pay_FIRST01", subscriptionId) });
  assert.ok(!JSON.stringify([...w.store.data.values()]).includes(a.key));
});

test("webhook: a missing webhook secret gives a clear 503 (Razorpay retries), not a crash", async () => {
  const w = fakeWorld(); w.env.RAZORPAY_WEBHOOK_SECRET = "";
  const log = console.error; console.error = () => undefined; // keep test output clean
  try { await rejects(handleWebhook(w.deps, JSON.stringify({ event: "subscription.charged" }), "abc"), 503); }
  finally { console.error = log; }
});

test("webhook: rejects bad signatures", async () => {
  const w = fakeWorld();
  await rejects(handleWebhook(w.deps, JSON.stringify({ event: "subscription.halted" }), "deadbeef"), 400);
  await rejects(handleWebhook(w.deps, JSON.stringify({ event: "subscription.halted" }), ""), 400);
});

test("webhook: the first charge is not counted twice (activation + webhook for the same payment)", async () => {
  const w = fakeWorld(); const { subscriptionId } = await handleSubscribe(w.deps, buyer);
  await handleActivate(w.deps, { subscriptionId, paymentId: "pay_FIRST01", signature: sign("rzp_secret", "pay_FIRST01", subscriptionId) });
  const r = await webhook(w, "subscription.charged", subscriptionId, "pay_FIRST01");
  assert.equal((r as { duplicate?: boolean }).duplicate, true);
  const [k] = [...w.keys.values()]; assert.equal(k.limit, 1.4);
});

test("webhook: renewal gives a fresh monthly allowance (no rollover) and re-enables the key", async () => {
  const w = fakeWorld(); const { subscriptionId } = await handleSubscribe(w.deps, buyer);
  await handleActivate(w.deps, { subscriptionId, paymentId: "pay_FIRST01", signature: sign("rzp_secret", "pay_FIRST01", subscriptionId) });
  const [k] = [...w.keys.values()]; k.usage = 1.1; k.disabled = true; // used $1.10 of $1.40 in month 1
  await webhook(w, "subscription.charged", subscriptionId, "pay_RENEW02");
  assert.equal(k.limit, 2.5, "limit = used so far + new month's $1.40"); assert.equal(k.disabled, false);
  await webhook(w, "subscription.charged", subscriptionId, "pay_RENEW02"); // Razorpay retries the same event
  assert.equal(k.limit, 2.5, "a retried webhook must not add credits twice");
});

test("webhook: halted / cancelled / completed / paused disable the key; activated or resumed re-enables it", async () => {
  const w = fakeWorld(); const { subscriptionId } = await handleSubscribe(w.deps, buyer);
  await handleActivate(w.deps, { subscriptionId, paymentId: "pay_FIRST01", signature: sign("rzp_secret", "pay_FIRST01", subscriptionId) });
  const [k] = [...w.keys.values()];
  for (const ev of ["subscription.halted", "subscription.cancelled", "subscription.completed", "subscription.paused"]) {
    k.disabled = false; await webhook(w, ev, subscriptionId); assert.equal(k.disabled, true, ev + " should disable");
  }
  await webhook(w, "subscription.resumed", subscriptionId); assert.equal(k.disabled, false);
  assert.equal((await w.store.get<SubRecord>("sub:" + subscriptionId))?.status, "active");
});

test("webhook: if the customer closes the browser before activation, the charge webhook still creates their key", async () => {
  const w = fakeWorld(); const { subscriptionId } = await handleSubscribe(w.deps, buyer);
  await webhook(w, "subscription.charged", subscriptionId, "pay_FIRST01");
  assert.equal(w.keys.size, 1);
  const a = await handleActivate(w.deps, { subscriptionId, paymentId: "pay_FIRST01", signature: sign("rzp_secret", "pay_FIRST01", subscriptionId) });
  assert.equal(w.keys.size, 1); assert.equal(a.key, [...w.keys.values()][0].key);
});

test("race: checkout and webhook arriving together create only one key", async () => {
  const w = fakeWorld(); const { subscriptionId } = await handleSubscribe(w.deps, buyer);
  const body = { subscriptionId, paymentId: "pay_FIRST01", signature: sign("rzp_secret", "pay_FIRST01", subscriptionId) };
  const results = await Promise.allSettled([handleActivate(w.deps, body), webhook(w, "subscription.charged", subscriptionId, "pay_FIRST01"), handleActivate(w.deps, body)]);
  assert.ok(results.every(r => r.status === "fulfilled"), JSON.stringify(results));
  assert.equal(w.keys.size, 1);
});

test("unknown subscriptions and other events are ignored safely", async () => {
  const w = fakeWorld();
  const r = await webhook(w, "subscription.charged", "sub_SOMEONEELSE", "pay_X1234567");
  assert.equal((r as { ignored?: string }).ignored, "unknown subscription"); assert.equal(w.keys.size, 0);
});

test("restore: works with the buyer's email + subscription id, reveals nothing otherwise", async () => {
  const w = fakeWorld(); const { subscriptionId } = await handleSubscribe(w.deps, buyer);
  const a = await handleActivate(w.deps, { subscriptionId, paymentId: "pay_FIRST01", signature: sign("rzp_secret", "pay_FIRST01", subscriptionId) });
  const r = await handleRestore(w.deps, { email: "RAHUL@example.com ", subscriptionId });
  assert.equal(r.key, a.key);
  await rejects(handleRestore(w.deps, { email: "other@example.com", subscriptionId }), 404);
  await rejects(handleRestore(w.deps, { email: "rahul@example.com", subscriptionId: "sub_NOPE1234" }), 404);
});

test("status: needs the private token", async () => {
  const w = fakeWorld(); const { subscriptionId } = await handleSubscribe(w.deps, buyer);
  const a = await handleActivate(w.deps, { subscriptionId, paymentId: "pay_FIRST01", signature: sign("rzp_secret", "pay_FIRST01", subscriptionId) });
  assert.equal((await handleStatus(w.deps, { subscriptionId, token: a.token })).status, "active");
  await rejects(handleStatus(w.deps, { subscriptionId, token: "0".repeat(48) }), 404);
});

test("accounts: a plan bought while signed in follows the user; unpaid or other users' plans don't", async () => {
  const w = fakeWorld();
  assert.equal(await planForUser(w.deps, "u1"), null);
  const unpaid = await handleSubscribe(w.deps, buyer, "", "u1");
  assert.equal(await planForUser(w.deps, "u1"), null, "an unpaid checkout is not a plan");
  const { subscriptionId } = await handleSubscribe(w.deps, buyer, "", "u1");
  const a = await handleActivate(w.deps, { subscriptionId, paymentId: "pay_FIRST01", signature: sign("rzp_secret", "pay_FIRST01", subscriptionId) });
  const p = await planForUser(w.deps, "u1");
  assert.equal(p?.key, a.key); assert.equal(p?.subscriptionId, subscriptionId); assert.notEqual(p?.subscriptionId, unpaid.subscriptionId);
  assert.equal(await planForUser(w.deps, "u2"), null);
});

test("lock: a failed key creation doesn't block the customer from activating later", async () => {
  const w = fakeWorld(); const { subscriptionId } = await handleSubscribe(w.deps, buyer);
  const body = { subscriptionId, paymentId: "pay_FIRST01", signature: sign("rzp_secret", "pay_FIRST01", subscriptionId) };
  const realFetch = w.deps.fetch;
  w.deps.fetch = (async () => Response.json({ error: { message: "down" } }, { status: 503 })) as typeof fetch; // OpenRouter outage
  await rejects(handleActivate(w.deps, body), 502);
  w.deps.fetch = realFetch;
  const a = await handleActivate(w.deps, body);
  assert.match(a.key, /^sk-or-v1-cust/);
});

test("tiers: each plan's monthly key cap matches its credits (fee excluded)", () => {
  assert.deepEqual((["starter", "creator", "pro", "studio"] as const).map(tierUsd), [1.4, 4.67, 14, 56]);
});

test("plans: each tier + currency gets its own Razorpay plan, created once and reused — even when buyers race", async () => {
  const w = fakeWorld();
  const eur = { ...buyer, packageId: "pro", currency: "EUR" };
  const results = await Promise.all([handleSubscribe(w.deps, eur), handleSubscribe(w.deps, eur), handleSubscribe(w.deps, eur)]);
  assert.equal(w.plans.length, 1, "one plan for Pro in EUR");
  assert.deepEqual(w.plans[0].item, { name: "Perri Pro", amount: 5500, currency: "EUR", description: "3,000,000 credits every month" });
  assert.deepEqual(results.map(r => [r.price, r.currency]), [[55, "EUR"], [55, "EUR"], [55, "EUR"]]);
  await handleSubscribe(w.deps, { ...buyer, packageId: "pro", currency: "USD" });
  await handleSubscribe(w.deps, { ...buyer, packageId: "pro" }); // no currency: INR
  assert.deepEqual(w.plans.map(p => `${p.item.currency} ${p.item.amount}`), ["EUR 5500", "USD 5900", "INR 499900"]);
  const rec = await w.store.get<SubRecord>("sub:" + results[0].subscriptionId);
  assert.equal(rec?.currency, "EUR"); assert.equal(rec?.price, 55);
});

test("plans: unsupported currencies and retired tiers can't be bought", async () => {
  const w = fakeWorld();
  await rejects(handleSubscribe(w.deps, { ...buyer, currency: "JPY" }), 400);
  await rejects(handleSubscribe(w.deps, { ...buyer, packageId: "basic" }), 400);
  assert.equal(w.plans.length + w.subs.length, 0);
});

test("legacy: an existing Basic subscriber still gets a $2 key and renews correctly", async () => {
  const w = fakeWorld();
  await w.store.set("sub:sub_OLDBASIC1", { subscriptionId: "sub_OLDBASIC1", packageId: "basic", name: "Old", email: "old@example.com", phone: "9876543210", status: "created", createdAt: 1, updatedAt: 1, periodsPaid: 0, payments: [] });
  await webhook(w, "subscription.charged", "sub_OLDBASIC1", "pay_OLD00001");
  const [k] = [...w.keys.values()]; assert.equal(k.limit, 2);
  k.usage = 2; await webhook(w, "subscription.charged", "sub_OLDBASIC1", "pay_OLD00002");
  assert.equal(k.limit, 4);
});

test("rate limit: restore is limited to 10 tries per hour per IP", async () => {
  const w = fakeWorld();
  for (let i = 0; i < 10; i++) await rejects(handleRestore(w.deps, { email: "a@b.co", subscriptionId: "sub_GUESS" + i + "00" }, "1.2.3.4"), 404);
  await rejects(handleRestore(w.deps, { email: "a@b.co", subscriptionId: "sub_GUESS9999" }, "1.2.3.4"), 429);
});
