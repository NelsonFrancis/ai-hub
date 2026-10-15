/* Branded email templates, and Welcome / Welcome back on sign-up. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { signInCodeEmail, welcomeEmail, reminderEmail, type Email } from "../emails";
import { startEmailLogin, verifyEmailLogin, googleLogin, deleteAccount, userFromSession, type AppDeps } from "../auth";
import { memoryStore, memoryChats } from "../memory";
import { memoryRecords, type Records } from "../records";

const SITE = "https://perri.in";
const all = (): [string, Email][] => [
  ["code", signInCodeEmail(SITE, "042917", 10)],
  ["welcome", welcomeEmail(SITE, "Asha Rao")],
  ["welcome back", welcomeEmail(SITE, "Asha Rao", true)],
  ["reminder day 1", reminderEmail(SITE, "Asha", true, SITE + "/api/email/unsubscribe?e=a%40b.co&t=" + "a".repeat(64))],
  ["reminder weekly", reminderEmail(SITE, "Asha", false, SITE + "/api/email/unsubscribe?e=a%40b.co&t=" + "a".repeat(64))],
];

test("emails: every template is branded (logo, Perri blue, footer) and has a plain-text version and inbox preview", () => {
  for (const [name, m] of all()) {
    assert.ok(m.subject && m.text.length > 40, name + ": subject and text");
    assert.match(m.html, /^<!doctype html>/i, name);
    assert.ok(m.html.includes(`src="${SITE}/logo.png"`), name + ": logo");
    assert.ok(m.html.includes("#0E62F7"), name + ": brand blue");
    assert.match(m.html, /© \d{4} Perri/, name + ": footer");
    assert.match(m.html, /display:none;max-height:0/, name + ": inbox preview text");
    assert.ok(!/<style|<link|<script/i.test(m.html), name + ": inline styles only");
  }
});

test("emails: the code is shown big; reminders carry the unsubscribe link and headers; welcome links to the app and plans", () => {
  const [code, welcome, back, day1, weekly] = all().map(x => x[1]);
  assert.match(code.html, /0 4 2 9 1 7/); assert.match(code.text, /042917/); assert.equal(code.subject, "042917 is your Perri sign-in code");
  for (const r of [day1, weekly]) {
    assert.match(r.html, /Unsubscribe<\/a>/); assert.match(r.text, /Unsubscribe: https:\/\/perri\.in\/api\/email\/unsubscribe/);
    assert.equal(r.headers?.["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click");
    assert.ok(r.html.includes(`href="${SITE}/?plans"`));
  }
  assert.notEqual(day1.subject, weekly.subject);
  assert.equal(welcome.subject, "Welcome to Perri"); assert.match(welcome.html, /Welcome to Perri, Asha/); assert.match(welcome.html, />Start chatting</);
  assert.equal(back.subject, "Welcome back to Perri"); assert.match(back.html, /Welcome back, Asha/); assert.match(back.text, /fresh start/);
  assert.equal(welcome.headers, undefined, "welcome isn't a marketing email");
});

test("emails: names are escaped in HTML", () => {
  const m = welcomeEmail(SITE, `<script>alert(1)</script>`);
  assert.ok(!m.html.includes("<script>")); assert.match(m.html, /&lt;script&gt;/);
});

/* ---------- Welcome / Welcome back on sign-up ---------- */
function world(records?: Records) {
  let t = 1_700_000_000_000; const clock = { now: () => t, advance: (ms: number) => { t += ms; } };
  const sent: { to: string; subject: string; html?: string }[] = []; const codes: string[] = []; let failWelcome = false;
  const d: AppDeps = {
    store: memoryStore(clock.now), chats: memoryChats(), ...(records ? { records } : {}), fetch, now: clock.now, sleep: async () => undefined,
    env: { OPENROUTER_MANAGEMENT_KEY: "m", RAZORPAY_KEY_ID: "rzp_test_x", RAZORPAY_KEY_SECRET: "s", RAZORPAY_WEBHOOK_SECRET: "wh", KEY_ENCRYPTION_SECRET: "e".repeat(40), SESSION_SECRET: "s".repeat(40), GOOGLE_CLIENT_ID: "cid" },
    verifyGoogle: async tok => { const [sub, email] = tok.split("|"); return { sub, email, emailVerified: true, name: "Asha Rao" }; },
    sendEmail: async (to, subject, _text, opts) => {
      if (/sign-in code$/.test(subject)) { codes.push(subject.slice(0, 6)); return; }
      if (failWelcome) throw new Error("Resend down");
      sent.push({ to, subject, html: opts?.html });
    },
  };
  const login = async (email: string) => { await startEmailLogin(d, { email }); return verifyEmailLogin(d, { email, code: codes[codes.length - 1] }); };
  return { d, clock, sent, codes, login, failWelcome: (v: boolean) => { failWelcome = v; } };
}

test("welcome: once on the first sign-up (email code or Google), never on later sign-ins", async () => {
  const w = world(memoryRecords());
  await w.login("asha@b.co");
  assert.deepEqual(w.sent.map(m => [m.to, m.subject]), [["asha@b.co", "Welcome to Perri"]]);
  assert.match(w.sent[0].html || "", /logo\.png/);
  w.clock.advance(3_600_000); await w.login("asha@b.co");
  await googleLogin(w.d, { credential: "g1|asha@b.co" }); // same email via Google: same account
  assert.equal(w.sent.length, 1);
  await googleLogin(w.d, { credential: "g2|ravi@b.co" });
  assert.deepEqual(w.sent.map(m => m.to), ["asha@b.co", "ravi@b.co"]);
});

test("welcome back: signing up again after deleting the account", async () => {
  const w = world(memoryRecords());
  const first = await w.login("asha@b.co");
  await deleteAccount(w.d, (await userFromSession(w.d, first.token))!);
  w.clock.advance(86_400_000); await w.login("asha@b.co");
  assert.deepEqual(w.sent.map(m => m.subject), ["Welcome to Perri", "Welcome back to Perri"]);
  await w.login("asha@b.co");
  assert.equal(w.sent.length, 2, "only once");
});

test("welcome: works without reporting records, and a failed send never blocks sign-in", async () => {
  const plain = world();
  await plain.login("x@b.co"); await plain.login("x@b.co");
  assert.deepEqual(plain.sent.map(m => m.subject), ["Welcome to Perri"]);
  const w = world(memoryRecords()); w.failWelcome(true);
  const log = console.error; console.error = () => undefined;
  try { const s = await w.login("y@b.co"); assert.equal(s.user.email, "y@b.co"); assert.equal(s.token.length, 64); }
  finally { console.error = log; }
});
