import { test } from "node:test";
import assert from "node:assert/strict";
import { handleSubscribe, handleActivate, handleWebhook, handleRestore, handleStatus, handleConfig, handleCancel, hmacHex, planForUser, syncSubscription, loadSub, type Deps, type SubRecord, HttpError } from "../core";
import { memoryStore } from "../memory";
import { tierUsd, videoSeconds, TIERS } from "../pricing";

/* ---------- fakes: in-memory storage, OpenRouter and Razorpay ---------- */
const fakeStore = () => memoryStore();
interface OrKey { key: string; hash: string; name: string; limit: number; usage: number; disabled: boolean }
function fakeWorld() {
  const keys = new Map<string, OrKey>(); const subs: string[] = []; const subBodies: Record<string, unknown>[] = []; const cancels: { id: string; body: Record<string, unknown> }[] = []; const calls: string[] = [];
  const plans: { id: string; item: { name: string; amount: number; currency: string } }[] = [];
  let n = 0;
  /** What Razorpay itself says about a subscription (for syncSubscription): set per test. */
  const rzp = new Map<string, { status: string; current_end?: number; ended_at?: number; invoices: { payment_id: string; status: string; amount_paid: number; currency: string; paid_at: number }[] }>();
  const fetchFn = (async (url: string | URL, init?: RequestInit) => {
    const u = String(url), method = init?.method || "GET", body = init?.body ? JSON.parse(String(init.body)) : {};
    calls.push(`${method} ${u.replace(/https:\/\/[^/]+/, "")}`);
    const gs = method === "GET" && u.match(/^https:\/\/api\.razorpay\.com\/v1\/subscriptions\/(sub_\w+)$/);
    if (gs) { const r = rzp.get(gs[1]); return r ? Response.json({ id: gs[1], status: r.status, current_end: r.current_end ?? null, ended_at: r.ended_at ?? null }) : Response.json({ error: { description: "not found" } }, { status: 400 }); }
    const gi = method === "GET" && u.match(/^https:\/\/api\.razorpay\.com\/v1\/invoices\?subscription_id=(sub_\w+)/);
    if (gi) return Response.json({ items: rzp.get(gi[1])?.invoices || [] });
    if (u === "https://api.razorpay.com/v1/plans") { const p = { id: "plan_T" + (++n), ...body }; plans.push(p); return Response.json(p); }
    const cm = u.match(/^https:\/\/api\.razorpay\.com\/v1\/subscriptions\/(sub_\w+)\/cancel$/);
    if (cm) { cancels.push({ id: cm[1], body }); return Response.json({ id: cm[1], status: "active", current_end: 1_800_000_000 }); }
    if (u === "https://api.razorpay.com/v1/subscriptions") { const id = "sub_TEST" + (++n).toString().padStart(4, "0"); subs.push(id); subBodies.push(body); return Response.json({ id, plan_id: body.plan_id }); }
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
  return { deps, keys, subs, subBodies, cancels, calls, store, env, plans, rzp };
}
const buyer = { packageId: "starter", name: "Rahul", email: "Rahul@Example.com", phone: "+91 98765 43210" };
const sign = (secret: string, pay: string, sub: string) => hmacHex(secret, pay + "|" + sub);
const webhook = (w: ReturnType<typeof fakeWorld>, event: string, subId: string, paymentId?: string, currentEnd?: number) => {
  const raw = JSON.stringify({ event, payload: { subscription: { entity: { id: subId, ...(currentEnd ? { current_end: currentEnd } : {}) } }, ...(paymentId ? { payment: { entity: { id: paymentId } } } : {}) } });
  return handleWebhook(w.deps, raw, hmacHex(w.env.RAZORPAY_WEBHOOK_SECRET, raw));
};
const rejects = async (p: Promise<unknown>, status: number) => { await assert.rejects(p, (e: unknown) => e instanceof HttpError && e.status === status); };

test("config: purchases enabled only when every secret is set", () => {
  assert.equal(handleConfig({}).enabled, false);
  const w = fakeWorld(); const c = handleConfig(w.env);
  assert.equal(c.enabled, true); assert.equal(c.keyId, "rzp_test_abc"); assert.deepEqual(c.packages.map(p => p.id), ["starter", "creator", "pro", "studio"]);
  assert.equal(c.packages[0].prices.INR, 1000); assert.equal(c.packages[0].prices.USD, 12); assert.equal(c.packages[0].credits, 5000);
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

test("plans: Starter, Creator, Pro and Studio are on sale; the retired Video and Video Pro are hidden and can't be bought", async () => {
  const w = fakeWorld(); const c = handleConfig(w.env);
  assert.deepEqual(c.packages.filter(p => p.comingSoon).map(p => p.id), []);
  assert.equal(c.packages.find(p => p.featured)?.id, "pro");
  await rejects(handleSubscribe(w.deps, { ...buyer, packageId: "video" }), 400);
  await rejects(handleSubscribe(w.deps, { ...buyer, packageId: "videopro" }), 400);
  assert.equal(w.subs.length, 0, "no Razorpay subscription for a hidden plan");
  assert.match((await handleSubscribe(w.deps, { ...buyer, packageId: "pro" })).subscriptionId, /^sub_TEST/);
  assert.match((await handleSubscribe(w.deps, { ...buyer, packageId: "studio", email: "b@example.com" })).subscriptionId, /^sub_TEST/);
});

test("plans: video seconds per plan at 720p on a value model ($0.10 a second)", () => {
  assert.deepEqual((["starter", "creator", "pro", "studio"] as const).map(id => videoSeconds(TIERS[id].credits)), [58, 156, 348, 928]);
  assert.equal(videoSeconds(TIERS.pro.credits, 0.2), 174);
});

test("activate: rejects forged or unknown payments", async () => {
  const w = fakeWorld(); const { subscriptionId } = await handleSubscribe(w.deps, buyer);
  await rejects(handleActivate(w.deps, { subscriptionId, paymentId: "pay_ABC123", signature: "00".repeat(32) }), 400);
  await rejects(handleActivate(w.deps, { subscriptionId: "sub_UNKNOWN1", paymentId: "pay_ABC123", signature: sign("rzp_secret", "pay_ABC123", "sub_UNKNOWN1") }), 404);
  // signature made with the wrong secret
  await rejects(handleActivate(w.deps, { subscriptionId, paymentId: "pay_ABC123", signature: sign("attacker", "pay_ABC123", subscriptionId) }), 400);
  assert.equal(w.keys.size, 0, "no key may be created for a forged payment");
});

test("activate: creates ONE capped key ($5.80 for Starter) and hands it to the app; repeat calls reuse it", async () => {
  const w = fakeWorld(); const { subscriptionId } = await handleSubscribe(w.deps, buyer);
  const body = { subscriptionId, paymentId: "pay_FIRST01", signature: sign("rzp_secret", "pay_FIRST01", subscriptionId) };
  const a = await handleActivate(w.deps, body);
  assert.match(a.key, /^sk-or-v1-cust/); assert.equal(a.packageName, "Starter"); assert.equal(a.credits, 5000); assert.ok(a.token.length >= 32);
  const [k] = [...w.keys.values()]; assert.equal(k.limit, 5.8); assert.match(k.name, /Starter · rahul@example.com/);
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

test("webhook: rejects bad signatures, and says so in the log (once a minute, without the body or secret)", async () => {
  const w = fakeWorld(); let t = 9e12; w.deps.now = () => t; // far from any earlier test's warning
  const warns: unknown[][] = []; const warn = console.warn; console.warn = (...a: unknown[]) => { warns.push(a); };
  try {
    await rejects(handleWebhook(w.deps, JSON.stringify({ event: "subscription.halted", secret: "body-data" }), "deadbeef"), 400);
    await rejects(handleWebhook(w.deps, JSON.stringify({ event: "subscription.halted" }), ""), 400);
    assert.equal(warns.length, 1, "at most one warning a minute");
    assert.match(String(warns[0][0]), /RAZORPAY_WEBHOOK_SECRET doesn't match/); assert.equal((warns[0][1] as { event: string }).event, "subscription.halted");
    assert.ok(!JSON.stringify(warns).includes("body-data") && !JSON.stringify(warns).includes("wh_secret"), "never logs the body or the secret");
    t += 61_000;
    await rejects(handleWebhook(w.deps, "not json", "deadbeef"), 400);
    assert.equal(warns.length, 2);
  } finally { console.warn = warn; }
});

test("webhook: the first charge is not counted twice (activation + webhook for the same payment)", async () => {
  const w = fakeWorld(); const { subscriptionId } = await handleSubscribe(w.deps, buyer);
  await handleActivate(w.deps, { subscriptionId, paymentId: "pay_FIRST01", signature: sign("rzp_secret", "pay_FIRST01", subscriptionId) });
  const r = await webhook(w, "subscription.charged", subscriptionId, "pay_FIRST01");
  assert.equal((r as { duplicate?: boolean }).duplicate, true);
  const [k] = [...w.keys.values()]; assert.equal(k.limit, 5.8);
});

test("webhook: renewal gives a fresh monthly allowance (no rollover) and re-enables the key", async () => {
  const w = fakeWorld(); const { subscriptionId } = await handleSubscribe(w.deps, buyer);
  await handleActivate(w.deps, { subscriptionId, paymentId: "pay_FIRST01", signature: sign("rzp_secret", "pay_FIRST01", subscriptionId) });
  const [k] = [...w.keys.values()]; k.usage = 5.1; k.disabled = true; // used $5.10 of $5.80 in month 1
  await webhook(w, "subscription.charged", subscriptionId, "pay_RENEW02");
  assert.equal(k.limit, 10.9, "limit = used so far + new month's $5.80"); assert.equal(k.disabled, false);
  await webhook(w, "subscription.charged", subscriptionId, "pay_RENEW02"); // Razorpay retries the same event
  assert.equal(k.limit, 10.9, "a retried webhook must not add credits twice");
});

test("subscriptions run 12 monthly charges (1 year) and report the months left", async () => {
  const w = fakeWorld(); const { subscriptionId } = await handleSubscribe(w.deps, buyer);
  assert.equal(w.subBodies[0].total_count, 12);
  const a = await handleActivate(w.deps, { subscriptionId, paymentId: "pay_FIRST01", signature: sign("rzp_secret", "pay_FIRST01", subscriptionId) });
  assert.equal(a.monthsLeft, 11);
  await webhook(w, "subscription.charged", subscriptionId, "pay_RENEW02");
  assert.equal((await handleStatus(w.deps, { subscriptionId, token: a.token })).monthsLeft, 10);
});

test("webhook: each charge records when the plan renews next (Razorpay's current_end), shown to the customer", async () => {
  const w = fakeWorld(); const { subscriptionId } = await handleSubscribe(w.deps, buyer);
  const a = await handleActivate(w.deps, { subscriptionId, paymentId: "pay_FIRST01", signature: sign("rzp_secret", "pay_FIRST01", subscriptionId) });
  assert.equal(a.renewsAt, undefined, "unknown until Razorpay's webhook says");
  await webhook(w, "subscription.charged", subscriptionId, "pay_FIRST01", 1_800_000_000); // the first payment's webhook (a duplicate)
  assert.equal((await handleStatus(w.deps, { subscriptionId, token: a.token })).renewsAt, 1_800_000_000_000);
  await webhook(w, "subscription.charged", subscriptionId, "pay_RENEW02", 1_802_600_000);
  assert.equal((await handleStatus(w.deps, { subscriptionId, token: a.token })).renewsAt, 1_802_600_000_000);
});

test("sync: a plan cancelled at Razorpay (webhook never arrived) is marked cancelled here and its key switched off", async () => {
  const w = fakeWorld(); const { subscriptionId } = await handleSubscribe(w.deps, buyer);
  const a = await handleActivate(w.deps, { subscriptionId, paymentId: "pay_FIRST01", signature: sign("rzp_secret", "pay_FIRST01", subscriptionId) });
  w.rzp.set(subscriptionId, { status: "cancelled", current_end: 1_800_000_000, ended_at: 1_799_000_000, invoices: [{ payment_id: "pay_FIRST01", status: "paid", amount_paid: 49900, currency: "INR", paid_at: 1_797_000_000 }] });
  const r = await syncSubscription(w.deps, (await loadSub(w.deps, subscriptionId))!);
  assert.deepEqual([r.from.status, r.to.status, r.newPayments], ["active", "cancelled", 0]);
  const [k] = [...w.keys.values()]; assert.equal(k.disabled, true); assert.equal(k.limit, 5.8, "nothing added for a payment already counted");
  const st = await handleStatus(w.deps, { subscriptionId, token: a.token }); assert.equal(st.status, "cancelled"); assert.equal(st.endsAt, 1_799_000_000_000);
});

test("sync: a renewal Razorpay charged but never told us about gives that month's credits — once, however often it runs", async () => {
  const w = fakeWorld(); const { subscriptionId } = await handleSubscribe(w.deps, buyer);
  const a = await handleActivate(w.deps, { subscriptionId, paymentId: "pay_FIRST01", signature: sign("rzp_secret", "pay_FIRST01", subscriptionId) });
  const [k] = [...w.keys.values()]; k.usage = 5.1;
  w.rzp.set(subscriptionId, { status: "active", current_end: 1_802_600_000, invoices: [
    { payment_id: "pay_RENEW02", status: "paid", amount_paid: 49900, currency: "INR", paid_at: 1_800_000_000 },
    { payment_id: "pay_FIRST01", status: "paid", amount_paid: 49900, currency: "INR", paid_at: 1_797_400_000 },
    { payment_id: "pay_NEXT03", status: "issued", amount_paid: 0, currency: "INR", paid_at: 0 }] });
  const r = await syncSubscription(w.deps, (await loadSub(w.deps, subscriptionId))!);
  assert.equal(r.newPayments, 1); assert.equal(r.to.periodsPaid, 2); assert.equal(k.limit, 10.9, "used so far + a fresh month");
  await syncSubscription(w.deps, (await loadSub(w.deps, subscriptionId))!);
  await webhook(w, "subscription.charged", subscriptionId, "pay_RENEW02"); // the late webhook must not count it again either
  assert.equal(k.limit, 10.9); assert.equal(k.disabled, false);
  const st = await handleStatus(w.deps, { subscriptionId, token: a.token }); assert.equal(st.monthsLeft, 10); assert.equal(st.renewsAt, 1_802_600_000_000);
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
  const owner = { id: "u-rahul", email: "rahul@example.com" };
  const r = await handleRestore(w.deps, { email: "RAHUL@example.com ", subscriptionId }, "", owner);
  assert.equal(r.key, a.key);
  await rejects(handleRestore(w.deps, { email: "other@example.com", subscriptionId }, "", owner), 404);
  await rejects(handleRestore(w.deps, { email: "rahul@example.com", subscriptionId: "sub_NOPE1234" }, "", owner), 404);
  // a receipt alone isn't enough: signed out → 401; someone else's account → nothing
  await rejects(handleRestore(w.deps, { email: "rahul@example.com", subscriptionId }, "", null), 401);
  await rejects(handleRestore(w.deps, { email: "rahul@example.com", subscriptionId }, "", { id: "u-mallory", email: "mallory@example.com" }), 404);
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

test("one plan per account: a second purchase is refused while a plan is active, allowed again once it ends", async () => {
  const w = fakeWorld();
  const abandoned = await handleSubscribe(w.deps, buyer, "", "u1");
  assert.match(abandoned.subscriptionId, /^sub_TEST/);
  const { subscriptionId } = await handleSubscribe(w.deps, buyer, "", "u1"); // an unpaid checkout doesn't block
  await handleActivate(w.deps, { subscriptionId, paymentId: "pay_FIRST01", signature: sign("rzp_secret", "pay_FIRST01", subscriptionId) });
  const before = w.subs.length;
  await rejects(handleSubscribe(w.deps, buyer, "", "u1"), 409);
  await rejects(handleSubscribe(w.deps, { ...buyer, packageId: "creator" }, "", "u1"), 409);
  assert.equal(w.subs.length, before, "nothing created at Razorpay");
  assert.match((await handleSubscribe(w.deps, buyer, "", "u2")).subscriptionId, /^sub_TEST/, "other accounts aren't affected");
  for (const ended of ["subscription.cancelled", "subscription.completed"]) {
    await webhook(w, ended, subscriptionId);
    assert.match((await handleSubscribe(w.deps, { ...buyer, packageId: "creator" }, "", "u1")).subscriptionId, /^sub_TEST/, "can buy again after " + ended);
    await webhook(w, "subscription.resumed", subscriptionId); // active again for the next round
  }
  await rejects(handleSubscribe(w.deps, buyer, "", "u1"), 409);
});

test("cancel: only the owner's active plan; stops renewing at Razorpay, keeps working until the month ends, and frees them to buy again", async () => {
  const w = fakeWorld();
  const { subscriptionId } = await handleSubscribe(w.deps, buyer, "", "u1");
  await rejects(handleCancel(w.deps, "u1", { subscriptionId }), 409); // not paid yet
  const a = await handleActivate(w.deps, { subscriptionId, paymentId: "pay_FIRST01", signature: sign("rzp_secret", "pay_FIRST01", subscriptionId) });
  await rejects(handleCancel(w.deps, "u2", { subscriptionId }), 404); // someone else's plan
  await rejects(handleCancel(w.deps, "u1", { subscriptionId: "nope" }), 404);
  const c = await handleCancel(w.deps, "u1", { subscriptionId });
  assert.deepEqual(w.cancels, [{ id: subscriptionId, body: { cancel_at_cycle_end: 1 } }]);
  assert.equal(c.status, "active"); assert.equal(c.cancelAtEnd, true); assert.equal(c.endsAt, 1_800_000_000_000);
  assert.equal(c.key, a.key, "the plan keeps working until the end of the month");
  await handleCancel(w.deps, "u1", { subscriptionId }); assert.equal(w.cancels.length, 1, "cancelling twice doesn't call Razorpay again");
  const st = await handleStatus(w.deps, { subscriptionId, token: a.token }); assert.equal(st.cancelAtEnd, true);

  // switch: buy Creator now; every device gets the new plan; the old one stops at month end
  const next = await handleSubscribe(w.deps, { ...buyer, packageId: "creator" }, "", "u1");
  await handleActivate(w.deps, { subscriptionId: next.subscriptionId, paymentId: "pay_NEXT0001", signature: sign("rzp_secret", "pay_NEXT0001", next.subscriptionId) });
  assert.equal((await planForUser(w.deps, "u1"))?.packageId, "creator");
  await rejects(handleSubscribe(w.deps, buyer, "", "u1"), 409); // Creator renews, so a third plan is refused
  const [oldKey] = [...w.keys.values()];
  await webhook(w, "subscription.cancelled", subscriptionId); // Razorpay at the end of the month
  assert.equal(oldKey.disabled, true); assert.equal((await planForUser(w.deps, "u1"))?.packageId, "creator");
});

test("switch: the old plan keeps renewing until the new one is paid; then it stops renewing (once)", async () => {
  const w = fakeWorld();
  const old = await handleSubscribe(w.deps, buyer, "", "u1");
  await handleActivate(w.deps, { subscriptionId: old.subscriptionId, paymentId: "pay_OLD00001", signature: sign("rzp_secret", "pay_OLD00001", old.subscriptionId) });
  // abandoned switch: allowed to start, nothing cancelled, and a plain second purchase is still refused
  const abandoned = await handleSubscribe(w.deps, { ...buyer, packageId: "creator", replaces: old.subscriptionId }, "", "u1");
  assert.match(abandoned.subscriptionId, /^sub_TEST/); assert.equal(w.cancels.length, 0, "nothing cancelled before payment");
  assert.equal((await planForUser(w.deps, "u1"))?.cancelAtEnd, false, "old plan still renews");
  await rejects(handleSubscribe(w.deps, { ...buyer, packageId: "creator" }, "", "u1"), 409);
  // completed switch
  const next = await handleSubscribe(w.deps, { ...buyer, packageId: "creator", replaces: old.subscriptionId }, "", "u1");
  await handleActivate(w.deps, { subscriptionId: next.subscriptionId, paymentId: "pay_NEW00001", signature: sign("rzp_secret", "pay_NEW00001", next.subscriptionId) });
  assert.deepEqual(w.cancels, [{ id: old.subscriptionId, body: { cancel_at_cycle_end: 1 } }]);
  assert.equal((await w.store.get<SubRecord>("sub:" + old.subscriptionId))?.cancelAtEnd, true);
  assert.equal((await planForUser(w.deps, "u1"))?.packageId, "creator");
  await webhook(w, "subscription.charged", next.subscriptionId, "pay_NEW00001"); // Razorpay's copy of the same payment
  assert.equal(w.cancels.length, 1, "not cancelled twice");
});

test("switch: completes from the webhook alone if the browser closed before activation", async () => {
  const w = fakeWorld();
  const old = await handleSubscribe(w.deps, buyer, "", "u1");
  await handleActivate(w.deps, { subscriptionId: old.subscriptionId, paymentId: "pay_OLD00001", signature: sign("rzp_secret", "pay_OLD00001", old.subscriptionId) });
  const next = await handleSubscribe(w.deps, { ...buyer, packageId: "creator", replaces: old.subscriptionId }, "", "u1");
  await webhook(w, "subscription.charged", next.subscriptionId, "pay_NEW00001");
  assert.deepEqual(w.cancels.map(c => c.id), [old.subscriptionId]);
  assert.equal((await planForUser(w.deps, "u1"))?.packageId, "creator");
});

test("switch: only from your own plan that still renews", async () => {
  const w = fakeWorld();
  const mine = await handleSubscribe(w.deps, buyer, "", "u1");
  await handleActivate(w.deps, { subscriptionId: mine.subscriptionId, paymentId: "pay_MINE0001", signature: sign("rzp_secret", "pay_MINE0001", mine.subscriptionId) });
  await rejects(handleSubscribe(w.deps, { ...buyer, packageId: "creator", replaces: mine.subscriptionId }, "", "u2"), 409); // u2 has no plan to switch from
  await rejects(handleSubscribe(w.deps, { ...buyer, packageId: "creator", replaces: mine.subscriptionId }), 401); // not signed in
  await webhook(w, "subscription.cancelled", mine.subscriptionId);
  await rejects(handleSubscribe(w.deps, { ...buyer, packageId: "creator", replaces: mine.subscriptionId }, "", "u1"), 409); // nothing active to switch from
  assert.equal(w.cancels.length, 0);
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
  assert.deepEqual((["starter", "creator", "video", "videopro", "pro", "studio"] as const).map(tierUsd), [5.8, 15.66, 12.13, 31.97, 34.8, 92.8]);
});

test("plans: each tier + currency gets its own Razorpay plan, created once and reused — even when buyers race", async () => {
  const w = fakeWorld();
  const eur = { ...buyer, packageId: "creator", currency: "EUR" };
  const results = await Promise.all([handleSubscribe(w.deps, eur), handleSubscribe(w.deps, eur), handleSubscribe(w.deps, eur)]);
  assert.equal(w.plans.length, 1, "one plan for Creator in EUR");
  assert.deepEqual(w.plans[0].item, { name: "Perri Creator", amount: 2700, currency: "EUR", description: "13,500 credits every month" });
  assert.deepEqual(results.map(r => [r.price, r.currency]), [[27, "EUR"], [27, "EUR"], [27, "EUR"]]);
  await handleSubscribe(w.deps, { ...buyer, packageId: "creator", currency: "USD" });
  await handleSubscribe(w.deps, { ...buyer, packageId: "creator" }); // no currency: INR
  assert.deepEqual(w.plans.map(p => `${p.item.currency} ${p.item.amount}`), ["EUR 2700", "USD 2900", "INR 249900"]);
  const rec = await w.store.get<SubRecord>("sub:" + results[0].subscriptionId);
  assert.equal(rec?.currency, "EUR"); assert.equal(rec?.price, 27);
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
  const someone = { id: "u-a", email: "a@b.co" };
  for (let i = 0; i < 10; i++) await rejects(handleRestore(w.deps, { email: "a@b.co", subscriptionId: "sub_GUESS" + i + "00" }, "1.2.3.4", someone), 404);
  await rejects(handleRestore(w.deps, { email: "a@b.co", subscriptionId: "sub_GUESS9999" }, "1.2.3.4", someone), 429);
});

test("plans: a subscriber from before the Dec 2026 credit scale keeps their old monthly dollar cap, shown in today's credits", async () => {
  const w = fakeWorld(); const { subscriptionId } = await handleSubscribe(w.deps, { ...buyer, packageId: "creator" });
  const old = (await w.store.get<SubRecord>("sub:" + subscriptionId))!;
  await w.store.set("sub:" + subscriptionId, { ...old, capUsd: undefined, extraScale: undefined, price: 1499 }); // as stored before the change
  const a = await handleActivate(w.deps, { subscriptionId, paymentId: "pay_FIRST01", signature: sign("rzp_secret", "pay_FIRST01", subscriptionId) });
  const [k] = [...w.keys.values()]; assert.equal(k.limit, 4.67, "old Creator cap, not the new $15.66");
  assert.equal(a.credits, 4026, "$4.67 in today's credits");
  k.usage = 4;
  await webhook(w, "subscription.charged", subscriptionId, "pay_RENEW02");
  assert.equal(k.limit, 8.67, "renewal adds the old cap again");
});
