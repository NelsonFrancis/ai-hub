/* "Pick a plan" reminder emails: a day after sign-up, then weekly — only for people who never bought a plan. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { hmacHex, handleSubscribe, handleActivate, handleWebhook } from "../core";
import { startEmailLogin, verifyEmailLogin, deleteAccount, userFromSession, type AppDeps } from "../auth";
import { memoryStore, memoryChats } from "../memory";
import { memoryRecords, type Records } from "../records";
import { runNudges, unsubscribeLink } from "../nudges";
import { createApp } from "../app";

const H = 3600_000, DAY = 24 * H;
function world(records: Records = memoryRecords()) {
  let t = 1_700_000_000_000; const clock = { now: () => t, advance: (ms: number) => { t += ms; } };
  const mail: { to: string; subject: string; text: string; html?: string; headers?: Record<string, string> }[] = []; let n = 0; let failFor = "";
  const fetchFn = (async (url: string | URL, init?: RequestInit) => {
    const u = String(url);
    if (u.endsWith("/v1/plans")) return Response.json({ id: "plan_T" + (++n) });
    if (u.endsWith("/v1/subscriptions")) return Response.json({ id: "sub_TEST" + (++n).toString().padStart(4, "0") });
    if (u.endsWith("/api/v1/keys") && init?.method === "POST") return Response.json({ data: { hash: "h" + (++n) }, key: "sk-or-v1-k" + n });
    return Response.json({ data: { usage: 0 } });
  }) as typeof fetch;
  const codes: string[] = [];
  const d: AppDeps = {
    store: memoryStore(clock.now), chats: memoryChats(), records, fetch: fetchFn, now: clock.now, sleep: async () => undefined,
    env: { OPENROUTER_MANAGEMENT_KEY: "m", RAZORPAY_KEY_ID: "rzp_test_x", RAZORPAY_KEY_SECRET: "rzp_secret", RAZORPAY_WEBHOOK_SECRET: "wh", KEY_ENCRYPTION_SECRET: "e".repeat(40), SESSION_SECRET: "s".repeat(40) },
    verifyGoogle: async () => { throw new Error("unused"); },
    sendEmail: async (to, subject, text, opts) => {
      if (/sign-in code$/.test(subject)) { codes.push(subject.slice(0, 6)); return; }
      if (/^Welcome/.test(subject)) return; // welcome emails are tested in emails.test.ts
      if (to === failFor) throw new Error("mailbox down");
      mail.push({ to, subject, text, html: opts?.html, headers: opts?.headers });
    },
  };
  const login = async (email: string) => { await startEmailLogin(d, { email }); return verifyEmailLogin(d, { email, code: codes[codes.length - 1] }); };
  const run = () => runNudges(d, clock.now());
  return { d, clock, login, run, mail, failOn: (e: string) => { failFor = e; } };
}
const quiet = async <T,>(fn: () => Promise<T>) => { const e = console.error, l = console.log; console.error = console.log = () => undefined; try { return await fn(); } finally { console.error = e; console.log = l; } };

test("nudges: first a day after sign-up, then weekly", async () => {
  const w = world();
  await w.login("new@b.co");
  w.clock.advance(23 * H); assert.equal(await quiet(w.run), 0, "not before 24 h");
  w.clock.advance(2 * H); assert.equal(await quiet(w.run), 1);
  assert.match(w.mail[0].subject, /account is ready/); assert.match(w.mail[0].text, /https:\/\/perri\.in\/\?plans/); assert.match(w.mail[0].text, /₹1,000/);
  assert.equal(await quiet(w.run), 0, "running again the same hour sends nothing");
  w.clock.advance(2 * DAY); assert.equal(await quiet(w.run), 0, "not again within a week");
  w.clock.advance(5 * DAY); assert.equal(await quiet(w.run), 1);
  assert.match(w.mail[1].subject, /Still thinking it over/);
  w.clock.advance(7 * DAY); assert.equal(await quiet(w.run), 1);
  assert.equal(w.mail.filter(m => m.to === "new@b.co").length, 3);
});

test("nudges: never for buyers (even after their plan ends), deleted accounts or unsubscribed people", async () => {
  const r = memoryRecords(), w = world(r);
  const buyer = await w.login("buyer@b.co");
  const { subscriptionId } = await handleSubscribe(w.d, { packageId: "starter", name: "B", phone: "9876543210", currency: "INR" }, "", buyer.user.id, "buyer@b.co");
  await handleActivate(w.d, { subscriptionId, paymentId: "pay_BUY00001", signature: hmacHex("rzp_secret", "pay_BUY00001|" + subscriptionId) });
  const raw = JSON.stringify({ event: "subscription.cancelled", payload: { subscription: { entity: { id: subscriptionId } } } });
  await handleWebhook(w.d, raw, hmacHex("wh", raw));
  const gone = await w.login("gone@b.co");
  await deleteAccount(w.d, (await userFromSession(w.d, gone.token))!);
  await w.login("optout@b.co"); await r.unsubscribe("optout@b.co");
  await w.login("still@b.co");
  w.clock.advance(2 * DAY); await quiet(w.run);
  assert.deepEqual(w.mail.map(m => m.to), ["still@b.co"]);
});

test("nudges: every email has a working, unforgeable unsubscribe link (also Gmail's one-click)", async () => {
  const r = memoryRecords(), w = world(r);
  await w.login("a@b.co"); await w.login("c@b.co");
  w.clock.advance(2 * DAY); await quiet(w.run);
  const m = w.mail.find(x => x.to === "a@b.co")!;
  const link = unsubscribeLink(w.d, "a@b.co");
  assert.ok(m.text.includes(link)); assert.equal(m.headers?.["List-Unsubscribe"], `<${link}>`); assert.equal(m.headers?.["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click");
  const server = createServer(createApp(w.d, { distDir: "dist", secureCookies: true })).listen(0);
  const base = `http://localhost:${(server.address() as AddressInfo).port}`, path = link.replace("https://perri.in", "");
  try {
    const forged = await fetch(base + path.replace(/t=[0-9a-f]+/, "t=" + "0".repeat(64)));
    assert.equal(forged.status, 400); assert.equal(r.users.get("a@b.co")!.unsubscribed, undefined);
    const other = await fetch(base + path.replace("a%40b.co", "c%40b.co")); // someone else's address with a@b.co's signature
    assert.equal(other.status, 400); assert.equal(r.users.get("c@b.co")!.unsubscribed, undefined);
    const ok = await fetch(base + path); assert.equal(ok.status, 200); assert.match(await ok.text(), /You're unsubscribed/);
    assert.equal(r.users.get("a@b.co")!.unsubscribed, true);
    const oneClick = await fetch(base + unsubscribeLink(w.d, "c@b.co").replace("https://perri.in", ""), { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: "List-Unsubscribe=One-Click" });
    assert.equal(oneClick.status, 200); assert.equal(r.users.get("c@b.co")!.unsubscribed, true);
  } finally { server.close(); }
  w.clock.advance(8 * DAY); assert.equal(await quiet(w.run), 0, "no more reminders after unsubscribing");
});

test("nudges: overlapping runs email each person once; a failed send doesn't stop the others and waits a week", async () => {
  const w = world();
  await w.login("x@b.co"); await w.login("y@b.co"); await w.login("z@b.co");
  w.clock.advance(2 * DAY); w.failOn("y@b.co");
  await quiet(() => Promise.all([w.run(), w.run()]));
  assert.deepEqual(w.mail.map(m => m.to).sort(), ["x@b.co", "z@b.co"]);
  w.failOn("");
  w.clock.advance(H); assert.equal(await quiet(w.run), 0, "y is not retried every hour");
  w.clock.advance(7 * DAY); assert.equal(await quiet(w.run), 3);
});
