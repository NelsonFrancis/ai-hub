/* Reply-length budget for plan keys, how OpenRouter's payment errors are read, and the low-balance watchdog. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { affordableMaxTokens, classifyPaymentError, REPLY_CAP } from "../../src/lib/budget";
import { checkBalance } from "../balance";
import { memoryStore, memoryChats } from "../memory";
import type { AppDeps } from "../auth";

const SONNET = { pin: 0.000003, pout: 0.00001, maxOut: 128_000 }; // $3 / $10 per million tokens

test("budget: a full Starter month asks for a normal long reply, never the model's whole 128k", () => {
  assert.equal(affordableMaxTokens({ ...SONNET, promptChars: 2_000, leftUsd: 1.4 }), REPLY_CAP);
  assert.equal(affordableMaxTokens({ ...SONNET, promptChars: 2_000, leftUsd: null }), REPLY_CAP, "credits not loaded yet: just the cap");
  assert.equal(affordableMaxTokens({ pin: 0, pout: 0, maxOut: 4_096, promptChars: 9_999, leftUsd: 0.001 }), 4_096, "free models: only their own limit");
});

test("budget: a nearly used month asks only for what it can pay for", () => {
  const n = affordableMaxTokens({ ...SONNET, promptChars: 3_500, leftUsd: 0.02 }); // ≈ (0.019 − 0.003) / 0.00001
  assert.ok(n > 1_000 && n < 2_000, String(n));
  assert.equal(affordableMaxTokens({ ...SONNET, promptChars: 350_000, leftUsd: 0.05 }), 0, "a huge prompt alone uses it all");
});

test("budget: OpenRouter's payment errors are told apart", () => {
  assert.deepEqual(classifyPaymentError("This request requires more credits, or fewer max_tokens. You requested up to 8192 tokens, but can only afford 1834."), { kind: "afford", tokens: 1834 });
  assert.deepEqual(classifyPaymentError("Requires more credits, or fewer max_tokens"), { kind: "afford", tokens: 0 });
  assert.deepEqual(classifyPaymentError("Key limit exceeded (monthly limit). Manage it using https://openrouter.ai/settings/keys"), { kind: "limit" });
  assert.deepEqual(classifyPaymentError("Insufficient credits. Add more using https://openrouter.ai/settings/credits"), { kind: "service" });
  assert.deepEqual(classifyPaymentError("This account never purchased credits."), { kind: "service" });
});

function world(balance: { total_credits: number; total_usage: number } | "down") {
  const mail: { to: string; subject: string }[] = []; let t = Date.UTC(2026, 9, 16, 9);
  const d = {
    store: memoryStore(() => t), chats: memoryChats(), now: () => t,
    env: { OPENROUTER_MANAGEMENT_KEY: "mgmt", SESSION_SECRET: "s".repeat(40) } as AppDeps["env"],
    fetch: (async (url: string | URL) => balance === "down" ? new Response("", { status: 503 }) : (String(url).endsWith("/api/v1/credits") ? Response.json({ data: balance }) : new Response("", { status: 404 }))) as typeof fetch,
    verifyGoogle: async () => { throw new Error("unused"); },
    sendEmail: async (to: string, subject: string) => { mail.push({ to, subject }); },
  } as AppDeps;
  return { d, mail, advance: (ms: number) => { t += ms; } };
}
const quiet = async <T,>(fn: () => Promise<T>) => { const l = console.log, w = console.warn; console.log = console.warn = () => undefined; try { return await fn(); } finally { console.log = l; console.warn = w; } };

test("balance: a low balance emails the owner once a day; a healthy one or an unreachable OpenRouter sends nothing", async () => {
  const low = world({ total_credits: 20, total_usage: 17.5 });
  assert.deepEqual(await quiet(() => checkBalance(low.d)), { left: 2.5, alerted: true });
  assert.equal(low.mail[0].to, "info@perri.in"); assert.match(low.mail[0].subject, /\$2\.50/);
  low.advance(3600_000); await quiet(() => checkBalance(low.d));
  assert.equal(low.mail.length, 1, "not again the same day");
  low.advance(24 * 3600_000); await quiet(() => checkBalance(low.d));
  assert.equal(low.mail.length, 2, "again the next day if still low");
  const ok = world({ total_credits: 50, total_usage: 10 });
  assert.deepEqual(await quiet(() => checkBalance(ok.d)), { left: 40, alerted: false }); assert.equal(ok.mail.length, 0);
  const down = world("down");
  assert.deepEqual(await quiet(() => checkBalance(down.d)), { left: null, alerted: false });
});
