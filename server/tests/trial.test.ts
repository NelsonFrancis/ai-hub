/* Free trial: one per account / device / (3 per) network a day, a capped key, counted on the server, ended by a plan. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { startTrial, useTrial, endTrial, trialView } from "../trial";
import { HttpError, encrypt, type Deps } from "../core";
import { me, type AppDeps } from "../auth";
import { memoryStore } from "../memory";
import { memoryRecords } from "../records";
import { TRIAL_MESSAGES, TRIAL_USD, TRIAL_MODELS } from "../pricing";

function world() {
  const keys: { limit: number; name: string }[] = [], patches: { hash: string; body: unknown }[] = [];
  const fetchFn = (async (url: string | URL, init?: RequestInit) => {
    const u = String(url), body = init?.body ? JSON.parse(String(init.body)) : {};
    if (u.endsWith("/api/v1/keys") && init?.method === "POST") { keys.push(body); return Response.json({ data: { hash: "h" + keys.length }, key: "sk-or-v1-trial" + keys.length }); }
    if (/\/api\/v1\/keys\//.test(u) && init?.method === "PATCH") { patches.push({ hash: u.split("/").pop()!, body }); return Response.json({ data: {} }); }
    return Response.json({ data: {} });
  }) as typeof fetch;
  const records = memoryRecords();
  const d = {
    store: memoryStore(), fetch: fetchFn, records, sleep: async () => undefined,
    env: { OPENROUTER_MANAGEMENT_KEY: "m", RAZORPAY_KEY_ID: "k", RAZORPAY_KEY_SECRET: "s", RAZORPAY_WEBHOOK_SECRET: "w", KEY_ENCRYPTION_SECRET: "e".repeat(40), SESSION_SECRET: "s".repeat(40) },
  } as unknown as Deps & AppDeps;
  return { d, keys, patches };
}
const asha = { id: "u1", email: "asha@example.com" }, ravi = { id: "u2", email: "ravi@example.com" };
const dev = (n: number) => "device" + String(n).padStart(12, "0");
const rejects = (p: Promise<unknown>, status: number, re?: RegExp) => assert.rejects(p, (e: unknown) => e instanceof HttpError && e.status === status && (!re || re.test(e.message)));

test("trial: a new account gets a key capped at the trial amount and 10 messages", async () => {
  const w = world();
  assert.deepEqual(await trialView(w.d, asha.id), { available: true, total: TRIAL_MESSAGES, models: TRIAL_MODELS });
  const t = await startTrial(w.d, asha, { device: dev(1) }, "1.1.1.1") as { left: number; key: string; models: string[] };
  assert.equal(t.left, TRIAL_MESSAGES); assert.equal(t.key, "sk-or-v1-trial1"); assert.deepEqual(t.models, TRIAL_MODELS);
  assert.equal(w.keys.length, 1); assert.equal(w.keys[0].limit, TRIAL_USD); assert.match(w.keys[0].name, /^perri-trial-u1$/);
  // starting again (another tab, another device) returns the same trial — no second key
  assert.equal((await startTrial(w.d, asha, { device: dev(2) }, "1.1.1.1") as { key: string }).key, "sk-or-v1-trial1");
  assert.equal(w.keys.length, 1);
  assert.equal(TRIAL_USD, 0.1);
});

test("trial: one per device, three per network a day", async () => {
  const w = world();
  await startTrial(w.d, asha, { device: dev(1) }, "2.2.2.2");
  await rejects(startTrial(w.d, ravi, { device: dev(1) }, "3.3.3.3"), 409, /device/);
  await startTrial(w.d, ravi, { device: dev(2) }, "2.2.2.2");
  await startTrial(w.d, { id: "u3", email: "c@x.com" }, { device: dev(3) }, "2.2.2.2");
  await rejects(startTrial(w.d, { id: "u4", email: "d@x.com" }, { device: dev(4) }, "2.2.2.2"), 429, /network/);
  await rejects(startTrial(w.d, { id: "u5", email: "e@x.com" }, { device: "bad" }, "4.4.4.4"), 400);
});

test("trial: replies are counted on the server; at 10 it stops", async () => {
  const w = world();
  await startTrial(w.d, asha, { device: dev(1) }, "5.5.5.5");
  assert.equal((await useTrial(w.d, asha, {})).left, 9);
  assert.equal((await useTrial(w.d, asha, { count: 3 })).left, 6); // comparing three models
  for (let i = 0; i < 5; i++) await useTrial(w.d, asha, {});
  await rejects(useTrial(w.d, asha, { count: 2 }), 402, /1 free message left/);
  assert.equal((await useTrial(w.d, asha, {})).left, 0);
  await rejects(useTrial(w.d, asha, {}), 402, /used your 10 free messages/);
  assert.equal((await trialView(w.d, asha.id) as { left: number }).left, 0); // still shown (used up), so the app can say so
  await rejects(useTrial(w.d, ravi, {}), 409); // never started
});

test("trial: buying a plan disables the trial key; paying customers get no trial", async () => {
  const w = world();
  await startTrial(w.d, asha, { device: dev(1) }, "6.6.6.6");
  await endTrial(w.d, { userId: asha.id });
  assert.deepEqual(w.patches, [{ hash: "h1", body: { disabled: true } }]);
  assert.equal(await trialView(w.d, asha.id), null);
  await rejects(useTrial(w.d, asha, {}), 409);
  // someone with a paid plan
  await w.d.store.set("usersubs:" + ravi.id, ["sub_R1"]);
  await w.d.store.set("sub:sub_R1", { subscriptionId: "sub_R1", packageId: "starter", name: "Ravi", email: ravi.email, phone: "", userId: ravi.id, status: "active", createdAt: 1, updatedAt: 1,
    keyHash: "hp", keyEnc: encrypt("e".repeat(40), "sk-or-v1-plan"), token: "t", periodsPaid: 1, payments: [] });
  assert.equal(await trialView(w.d, ravi.id), null);
  await rejects(startTrial(w.d, ravi, { device: dev(9) }, "7.7.7.7"), 409, /already have a plan/);
  const m = await me(w.d, { id: ravi.id, email: ravi.email, name: "Ravi", createdAt: 1 }) as { trial: unknown; plan: unknown };
  assert.equal(m.trial, null); assert.ok(m.plan);
});

test("trial: /api/auth/me tells the app about the trial", async () => {
  const w = world();
  const before = await me(w.d, { id: asha.id, email: asha.email, name: "Asha", createdAt: 1 }) as { trial: { available?: boolean } };
  assert.equal(before.trial.available, true);
  await startTrial(w.d, asha, { device: dev(1) }, "8.8.8.8"); await useTrial(w.d, asha, {});
  const after = await me(w.d, { id: asha.id, email: asha.email, name: "Asha", createdAt: 1 }) as { trial: { left: number; key: string } };
  assert.equal(after.trial.left, 9); assert.equal(after.trial.key, "sk-or-v1-trial1");
});
