/* Referrals: a friend who signs up through someone's link and buys a plan earns both of them 10,000 bonus credits. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { hmacHex, handleSubscribe, handleActivate, handleWebhook, handleStatus, planForUser, type SubRecord } from "../core";
import { startEmailLogin, verifyEmailLogin, googleLogin, deleteAccount, userFromSession, type AppDeps } from "../auth";
import { memoryStore, memoryChats } from "../memory";
import { memoryRecords } from "../records";
import { handleReferralStatus, referralCodeFor, REFERRAL_CREDITS } from "../referrals";
import { USD_PER_CREDIT } from "../pricing";
import { createApp } from "../app";

const BONUS_USD = REFERRAL_CREDITS * USD_PER_CREDIT; // ≈ $0.116
interface Key { hash: string; limit: number; usage: number; disabled: boolean }
function world() {
  let t = 1_700_000_000_000; const clock = { now: () => t, advance: (ms: number) => { t += ms; } };
  const keys = new Map<string, Key>(); const mail: { to: string; subject: string; text: string }[] = []; const codes: string[] = []; let n = 0;
  const fetchFn = (async (url: string | URL, init?: RequestInit) => {
    const u = String(url), method = init?.method || "GET", body = init?.body ? JSON.parse(String(init.body)) : {};
    if (u.endsWith("/v1/plans")) return Response.json({ id: "plan_T" + (++n) });
    if (u.endsWith("/v1/subscriptions")) return Response.json({ id: "sub_TEST" + (++n).toString().padStart(4, "0") });
    const cm = u.match(/\/v1\/subscriptions\/(sub_\w+)\/cancel$/); if (cm) return Response.json({ id: cm[1], status: "active", current_end: 1_800_000_000 });
    if (u.endsWith("/api/v1/keys") && method === "POST") { const k: Key = { hash: "h" + (++n), limit: body.limit, usage: 0, disabled: false }; keys.set(k.hash, k); return Response.json({ data: { hash: k.hash }, key: "sk-or-v1-k" + n }); }
    const km = u.match(/\/api\/v1\/keys\/(.+)$/);
    if (km) { const k = keys.get(decodeURIComponent(km[1]))!; if (method === "PATCH") Object.assign(k, body); return Response.json({ data: { ...k } }); }
    return Response.json({ error: { message: "unexpected " + u } }, { status: 500 });
  }) as typeof fetch;
  const records = memoryRecords();
  const d: AppDeps = {
    store: memoryStore(clock.now), chats: memoryChats(), records, fetch: fetchFn, now: clock.now, sleep: async () => undefined,
    env: { OPENROUTER_MANAGEMENT_KEY: "m", RAZORPAY_KEY_ID: "rzp_test_x", RAZORPAY_KEY_SECRET: "rzp_secret", RAZORPAY_WEBHOOK_SECRET: "wh", KEY_ENCRYPTION_SECRET: "e".repeat(40), SESSION_SECRET: "s".repeat(40), GOOGLE_CLIENT_ID: "cid" },
    verifyGoogle: async tok => { const [sub, email] = tok.split("|"); return { sub, email, emailVerified: true, name: "G" }; },
    sendEmail: async (to, subject, text) => { if (/sign-in code$/.test(subject)) codes.push(subject.slice(0, 6)); else mail.push({ to, subject, text }); },
  };
  const signUp = async (email: string, ref?: string) => { await startEmailLogin(d, { email }); return (await verifyEmailLogin(d, { email, code: codes[codes.length - 1], ref })).user; };
  let pays = 0;
  const pay = async (userId: string, email: string, packageId = "starter", replaces?: string) => {
    const { subscriptionId } = await handleSubscribe(d, { packageId, name: "N", phone: "9876543210", currency: "INR", ...(replaces ? { replaces } : {}) }, "", userId, email);
    const paymentId = "pay_P" + String(++pays).padStart(7, "0");
    const r = await handleActivate(d, { subscriptionId, paymentId, signature: hmacHex("rzp_secret", paymentId + "|" + subscriptionId) });
    return { subscriptionId, paymentId, view: r };
  };
  const webhook = (event: string, subId: string, paymentId?: string) => {
    const raw = JSON.stringify({ event, payload: { subscription: { entity: { id: subId } }, ...(paymentId ? { payment: { entity: { id: paymentId, amount: 100000, currency: "INR" } } } : {}) } });
    return handleWebhook(d, raw, hmacHex("wh", raw));
  };
  const keyOf = async (subId: string) => keys.get((await d.store.get<SubRecord>("sub:" + subId))!.keyHash!)!;
  const rewardMails = () => mail.filter(m => /bonus credits/.test(m.subject));
  return { d, clock, records, signUp, pay, webhook, keyOf, mail, rewardMails };
}
const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;

test("referrals: the friend buys their first plan → both get 100 credits on this month's allowance, and an email", async () => {
  const w = world();
  const sharer = await w.signUp("sharer@b.co");
  const sharerPlan = await w.pay(sharer.id, "sharer@b.co");
  const code = await referralCodeFor(w.d, sharer.id);
  assert.match(code, /^[2-9A-Z]{8}$/); assert.equal(await referralCodeFor(w.d, sharer.id), code, "the code is stable");
  const friend = await w.signUp("friend@b.co", code.toLowerCase()); // codes are case-insensitive
  assert.equal(w.records.users.get("friend@b.co")!.referredBy, "sharer@b.co");
  const friendPlan = await w.pay(friend.id, "friend@b.co");
  assert.ok(near((await w.keyOf(friendPlan.subscriptionId)).limit, 5.8 + BONUS_USD), "friend's limit");
  assert.ok(near((await w.keyOf(sharerPlan.subscriptionId)).limit, 5.8 + BONUS_USD), "sharer's limit");
  assert.equal(friendPlan.view.bonusCredits, REFERRAL_CREDITS, "the app sees the friend's bonus straight away");
  assert.equal((await planForUser(w.d, sharer.id))?.bonusCredits, REFERRAL_CREDITS);
  assert.deepEqual(w.rewardMails().map(m => m.to).sort(), ["friend@b.co", "sharer@b.co"]);
  const st = await handleReferralStatus(w.d, sharer.id);
  assert.deepEqual({ joined: st.joined, bought: st.bought, earned: st.earned, banked: st.banked }, { joined: 1, bought: 1, earned: 100, banked: 0 });
  assert.equal(st.link, `https://perri.in/?ref=${code}`);
  assert.equal(w.records.users.get("sharer@b.co")!.referralEarned, 100);
});

test("referrals: a sharer without a plan has the credits banked, then added when they start one", async () => {
  const w = world();
  const sharer = await w.signUp("sharer@b.co");
  const friend = await w.signUp("friend@b.co", await referralCodeFor(w.d, sharer.id));
  await w.pay(friend.id, "friend@b.co");
  assert.equal((await handleReferralStatus(w.d, sharer.id)).banked, 100);
  assert.match(w.rewardMails().find(m => m.to === "sharer@b.co")!.text, /as soon as you start a plan/);
  const p = await w.pay(sharer.id, "sharer@b.co");
  assert.ok(near((await w.keyOf(p.subscriptionId)).limit, 5.8 + BONUS_USD));
  assert.equal(p.view.bonusCredits, 100);
  assert.equal((await handleReferralStatus(w.d, sharer.id)).banked, 0, "the bank is emptied");
  await w.webhook("subscription.charged", p.subscriptionId, p.paymentId); // Razorpay's copy of the same payment
  assert.ok(near((await w.keyOf(p.subscriptionId)).limit, 5.8 + BONUS_USD), "not added twice");
});

test("referrals: paid once per friend — not again for webhook retries, plan switches or renewals; bonus expires at renewal", async () => {
  const w = world();
  const sharer = await w.signUp("sharer@b.co"); const sp = await w.pay(sharer.id, "sharer@b.co");
  const friend = await w.signUp("friend@b.co", await referralCodeFor(w.d, sharer.id));
  const fp = await w.pay(friend.id, "friend@b.co");
  await w.webhook("subscription.charged", fp.subscriptionId, fp.paymentId); // retry of the first payment
  const fk = await w.keyOf(fp.subscriptionId); fk.usage = 0.5;
  await w.webhook("subscription.charged", fp.subscriptionId, "pay_RENEW0001"); // next month
  assert.ok(near(fk.limit, 0.5 + 5.8), "renewal: usage + the plan's allowance — last month's bonus is gone");
  assert.equal((await w.d.store.get<SubRecord>("sub:" + fp.subscriptionId))!.bonusCredits, 0);
  const sw = await w.pay(friend.id, "friend@b.co", "creator", fp.subscriptionId); // friend switches plan
  assert.ok(near((await w.keyOf(sw.subscriptionId)).limit, 15.66), "no second reward on a switch");
  assert.ok(near((await w.keyOf(sp.subscriptionId)).limit, 5.8 + BONUS_USD), "sharer rewarded once");
  assert.equal(w.rewardMails().length, 2);
  const st = await handleStatus(w.d, { subscriptionId: fp.subscriptionId, token: fp.view.token }); assert.equal(st.bonusCredits, 0);
});

test("referrals: no reward for own code, unknown codes, existing or returning accounts, or friends who never pay", async () => {
  const w = world();
  const sharer = await w.signUp("sharer@b.co"); await w.pay(sharer.id, "sharer@b.co");
  const code = await referralCodeFor(w.d, sharer.id);
  await w.signUp("sharer@b.co", code); // the sharer signing in again with their own link
  await w.signUp("nobody@b.co", "ZZZZZZZZ"); // unknown code
  const old = await w.signUp("old@b.co"); // signed up without a link, then uses one later
  await w.signUp("old@b.co", code);
  const gone = await w.signUp("gone@b.co");
  await deleteAccount(w.d, (await userFromSession(w.d, (await googleLogin(w.d, { credential: "g-gone|gone@b.co" })).token))!);
  await w.signUp("gone@b.co", code); // returning after deleting their account
  await w.signUp("lurker@b.co", code); // joins through the link but never pays
  assert.equal((await handleReferralStatus(w.d, sharer.id)).joined, 1, "only the lurker is a new account through the link");
  await w.pay(old.id, "old@b.co");
  assert.equal(w.rewardMails().length, 0); assert.equal((await handleReferralStatus(w.d, sharer.id)).earned, 0);
  assert.ok(gone.id);
});

test("referrals: no limit — 12 friends earn 1,200", async () => {
  const w = world();
  const sharer = await w.signUp("sharer@b.co"); await w.pay(sharer.id, "sharer@b.co");
  const code = await referralCodeFor(w.d, sharer.id);
  for (let i = 0; i < 12; i++) { const f = await w.signUp(`f${i}@b.co`, code); await w.pay(f.id, `f${i}@b.co`); }
  const st = await handleReferralStatus(w.d, sharer.id);
  assert.deepEqual([st.joined, st.bought, st.earned], [12, 12, 1200]);
  assert.equal((await planForUser(w.d, sharer.id))?.bonusCredits, 1200);
});

test("referrals: Google sign-up carries the code too; /api/referral needs sign-in", async () => {
  const w = world();
  const sharer = await w.signUp("sharer@b.co"); const code = await referralCodeFor(w.d, sharer.id);
  await googleLogin(w.d, { credential: "g9|gfriend@b.co", ref: code });
  assert.equal((await handleReferralStatus(w.d, sharer.id)).joined, 1);
  const server = createServer(createApp(w.d, { distDir: "dist", secureCookies: true })).listen(0);
  try {
    const base = `http://localhost:${(server.address() as AddressInfo).port}`;
    assert.equal((await fetch(base + "/api/referral")).status, 401);
    const login = await fetch(base + "/api/auth/google", { method: "POST", headers: { "Content-Type": "application/json", Origin: base }, body: JSON.stringify({ credential: "g9|gfriend@b.co" }) });
    const r = await fetch(base + "/api/referral", { headers: { Cookie: (login.headers.get("set-cookie") || "").split(";")[0] } });
    assert.equal(r.status, 200); assert.match((await r.json()).link, /\/\?ref=[2-9A-Z]{8}$/);
  } finally { server.close(); }
});

test("referrals: credits banked before the Dec 2026 credit scale are converted when the sharer starts a plan", async () => {
  const w = world();
  const sharer = await w.signUp("old@b.co");
  await w.d.store.set("refbank:" + sharer.id, 20_000); // two old referrals, counted in old ≈ token credits
  assert.equal((await handleReferralStatus(w.d, sharer.id)).banked, 80);
  const p = await w.pay(sharer.id, "old@b.co");
  assert.equal(p.view.bonusCredits, 80);
  assert.ok(!(await w.d.store.get("refbank:" + sharer.id)), "the old bank is emptied");
});
