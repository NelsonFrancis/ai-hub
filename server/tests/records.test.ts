/* Reporting records (users / subscriptions / payments) stay in step with sign-ins, purchases, renewals and cancellations. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { hmacHex, handleSubscribe, handleActivate, handleWebhook } from "../core";
import { startEmailLogin, verifyEmailLogin, googleLogin, deleteAccount, userFromSession, type AppDeps } from "../auth";
import { memoryStore, memoryChats } from "../memory";
import { memoryRecords, type Records } from "../records";

function world(records: Records = memoryRecords()) {
  let t = 1_700_000_000_000; const clock = { now: () => t, advance: (ms: number) => { t += ms; } };
  const mail: string[] = []; let n = 0;
  const fetchFn = (async (url: string | URL, init?: RequestInit) => {
    const u = String(url);
    if (u.endsWith("/v1/plans")) return Response.json({ id: "plan_T" + (++n) });
    if (u.endsWith("/v1/subscriptions")) return Response.json({ id: "sub_TEST" + (++n).toString().padStart(4, "0") });
    if (u.endsWith("/api/v1/keys") && init?.method === "POST") return Response.json({ data: { hash: "h" + (++n) }, key: "sk-or-v1-k" + n });
    return Response.json({ data: { usage: 0 } });
  }) as typeof fetch;
  const d: AppDeps = {
    store: memoryStore(clock.now), chats: memoryChats(), records, fetch: fetchFn, now: clock.now, sleep: async () => undefined,
    env: { OPENROUTER_MANAGEMENT_KEY: "m", RAZORPAY_KEY_ID: "rzp_test_x", RAZORPAY_KEY_SECRET: "rzp_secret", RAZORPAY_WEBHOOK_SECRET: "wh", KEY_ENCRYPTION_SECRET: "e".repeat(40), SESSION_SECRET: "s".repeat(40), GOOGLE_CLIENT_ID: "cid" },
    verifyGoogle: async tok => { const [sub, email] = tok.split("|"); return { sub, email, emailVerified: true, name: "Asha" }; },
    sendEmail: async (_to, subject) => { mail.push(subject.slice(0, 6)); },
  };
  const login = async (email: string) => { await startEmailLogin(d, { email }); return verifyEmailLogin(d, { email, code: mail[mail.length - 1] }); };
  const webhook = (event: string, subId: string, payment?: { id: string; amount: number; currency: string }) => {
    const raw = JSON.stringify({ event, payload: { subscription: { entity: { id: subId } }, ...(payment ? { payment: { entity: payment } } : {}) } });
    return handleWebhook(d, raw, hmacHex("wh", raw));
  };
  const buy = async (userId: string, email: string) => {
    const { subscriptionId } = await handleSubscribe(d, { packageId: "starter", name: "Asha", email, phone: "+91 98765 43210", currency: "INR" }, "", userId);
    await handleActivate(d, { subscriptionId, paymentId: "pay_FIRST01", signature: hmacHex("rzp_secret", "pay_FIRST01|" + subscriptionId) });
    return subscriptionId;
  };
  return { d, clock, login, webhook, buy };
}

test("records: sign-up creates a user row; later sign-ins update the time and method", async () => {
  const r = memoryRecords(), w = world(r);
  const s = await w.login("asha@example.com");
  const u = r.users.get("asha@example.com")!; assert.equal(u.userId, s.user.id);
  assert.equal(u.email, "asha@example.com"); assert.equal(u.lastSignIn, "email"); assert.equal(u.google, false);
  assert.equal(u.createdAt.getTime(), 1_700_000_000_000);
  w.clock.advance(86_400_000);
  await googleLogin(w.d, { credential: "g123|asha@example.com" });
  const again = r.users.get("asha@example.com")!;
  assert.equal(r.users.size, 1, "same email = same account");
  assert.equal(again.lastSignIn, "google"); assert.equal(again.google, true);
  assert.equal(again.lastLoginAt!.getTime(), 1_700_086_400_000); assert.equal(again.createdAt.getTime(), 1_700_000_000_000, "sign-up date never changes");
});

test("records: a purchase stores the subscription, the payment and the user's phone + current plan", async () => {
  const r = memoryRecords(), w = world(r);
  const { user } = await w.login("asha@example.com");
  const subId = await w.buy(user.id, "asha@example.com");
  const sub = r.subs.get(subId)!;
  assert.equal(sub.status, "active"); assert.equal(sub.packageName, "Starter"); assert.equal(sub.price, 1000); assert.equal(sub.currency, "INR"); assert.equal(sub.monthsPaid, 1);
  assert.ok(sub.activatedAt); assert.equal(sub.userId, user.id);
  assert.deepEqual([...r.payments.values()].map(p => [p._id, p.amount, p.currency, p.kind]), [["pay_FIRST01", 1000, "INR", "first"]]);
  const u = r.users.get("asha@example.com")!;
  assert.equal(u.phone, "+919876543210"); assert.equal(u.plan?.status, "active"); assert.equal(u.plan?.subscriptionId, subId);
  const json = JSON.stringify([...r.subs.values(), ...r.payments.values(), ...r.users.values()]);
  assert.ok(!/sk-or-v1|keyEnc|keyHash|token/.test(json), "no keys or tokens in the reporting records");
});

test("records: renewals add a payment once (webhook retries don't double revenue); cancelling updates the plan", async () => {
  const r = memoryRecords(), w = world(r);
  const { user } = await w.login("asha@example.com");
  const subId = await w.buy(user.id, "asha@example.com");
  await w.webhook("subscription.charged", subId, { id: "pay_FIRST01", amount: 100000, currency: "INR" }); // the first charge, already counted
  await w.webhook("subscription.charged", subId, { id: "pay_RENEW02", amount: 100000, currency: "INR" });
  await w.webhook("subscription.charged", subId, { id: "pay_RENEW02", amount: 100000, currency: "INR" }); // Razorpay retry
  assert.deepEqual([...r.payments.values()].map(p => [p._id, p.amount, p.kind]), [["pay_FIRST01", 1000, "first"], ["pay_RENEW02", 1000, "renewal"]]);
  assert.equal(r.subs.get(subId)!.monthsPaid, 2);
  await w.webhook("subscription.cancelled", subId);
  assert.equal(r.subs.get(subId)!.status, "cancelled"); assert.ok(r.subs.get(subId)!.endedAt);
  assert.equal(r.users.get("asha@example.com")!.plan?.status, "cancelled");
});

test("records: an unpaid checkout doesn't replace the user's current plan", async () => {
  const r = memoryRecords(), w = world(r);
  const { user } = await w.login("asha@example.com");
  await handleSubscribe(w.d, { packageId: "creator", name: "Asha", email: "asha@example.com", phone: "+91 98765 43210", currency: "INR" }, "", user.id); // abandoned
  const paid = await w.buy(user.id, "asha@example.com");
  await w.webhook("subscription.charged", paid, { id: "pay_RENEW02", amount: 100000, currency: "INR" });
  assert.equal(r.users.get("asha@example.com")!.plan?.subscriptionId, paid);
  assert.equal([...r.subs.values()].filter(s => s.status === "created").length, 1, "the abandoned checkout is still listed");
});

test("records: deleting the account keeps the user's row (marked deleted), subscriptions and payments; signing up again revives the same row", async () => {
  const r = memoryRecords(), w = world(r);
  const { user, token } = await w.login("asha@example.com");
  const subId = await w.buy(user.id, "asha@example.com");
  await w.webhook("subscription.cancelled", subId);
  await deleteAccount(w.d, (await userFromSession(w.d, token))!);
  assert.equal(r.users.size, 1); assert.equal(r.subs.size, 1); assert.equal(r.payments.size, 1);
  const kept = r.users.get("asha@example.com")!;
  assert.ok(kept.deletedAt); assert.equal(kept.phone, "+919876543210"); assert.equal(kept.plan?.subscriptionId, subId);
  assert.equal(await userFromSession(w.d, token), null, "the old sign-in no longer works");
  w.clock.advance(60_000);
  const again = await w.login("asha@example.com");
  const row = r.users.get("asha@example.com")!;
  assert.equal(r.users.size, 1); assert.equal(row.deletedAt, undefined); assert.equal(row.userId, again.user.id); assert.notEqual(again.user.id, user.id);
  assert.equal(row.createdAt.getTime(), kept.createdAt.getTime(), "original sign-up date kept");
});

test("records: a reporting failure never breaks sign-in or payment", async () => {
  const broken: Records = { user: async () => { throw new Error("db down"); }, subscription: async () => { throw new Error("db down"); }, payment: async () => { throw new Error("db down"); }, markDeleted: async () => { throw new Error("db down"); }, trial: async () => { throw new Error("db down"); }, claimNudges: async () => { throw new Error("db down"); }, unsubscribe: async () => { throw new Error("db down"); }, referral: async () => { throw new Error("db down"); }, videoMade: async () => { throw new Error("db down"); }, adminSnapshot: async () => { throw new Error("db down"); }, adminLog: async () => { throw new Error("db down"); }, markRefunded: async () => { throw new Error("db down"); } };
  const w = world(broken);
  const log = console.error; console.error = () => undefined;
  try {
    const { user } = await w.login("asha@example.com");
    const subId = await w.buy(user.id, "asha@example.com");
    assert.match(subId, /^sub_TEST/);
  } finally { console.error = log; }
});

test("records: one row per email, even when the same email gets a new account id", async () => {
  const r = memoryRecords();
  await r.user({ id: "old", email: "a@b.co", name: "A", createdAt: 1000 }, "google", 2000);
  await r.user({ id: "new", email: "a@b.co", name: "A", createdAt: 5000 }, "google", 6000);
  assert.equal(r.users.size, 1); const u = r.users.get("a@b.co")!;
  assert.equal(u.userId, "new"); assert.equal(u.createdAt.getTime(), 1000, "first sign-up date kept"); assert.equal(u.lastLoginAt!.getTime(), 6000);
});
