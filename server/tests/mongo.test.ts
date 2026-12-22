/* The MongoDB adapter must behave exactly like the in-memory store the other tests use.
   Runs against a throwaway MongoDB (mongodb-memory-server); skipped if it can't start. */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { connectMongo } from "../mongo";
import { handleSync } from "../sync";
import { TIERS } from "../pricing";

let server: { getUri(): string; stop(): Promise<boolean> } | null = null;
let db: Awaited<ReturnType<typeof connectMongo>> | null = null;
try {
  const { MongoMemoryServer } = await import("mongodb-memory-server");
  server = await MongoMemoryServer.create();
  db = await connectMongo(server.getUri(), "aihub_test");
} catch (e) { console.warn("[mongo.test] skipped — couldn't start a test MongoDB:", (e as Error).message); }
after(async () => { await db?.close(); await server?.stop(); });
const skip = !db;

test("mongo store: get / set / delete round-trip plain JSON", { skip }, async () => {
  const s = db!.store;
  assert.equal(await s.get("missing"), null);
  await s.set("a", { x: 1, list: ["y"], "dotted.key": true });
  assert.deepEqual(await s.get("a"), { x: 1, list: ["y"], "dotted.key": true });
  await s.set("a", 5); assert.equal(await s.get("a"), 5);
  await s.del("a"); assert.equal(await s.get("a"), null);
});

test("mongo store: onlyIfNew is a real lock, also under concurrency", { skip }, async () => {
  const s = db!.store;
  assert.equal(await s.set("lock1", 1, { onlyIfNew: true }), true);
  assert.equal(await s.set("lock1", 2, { onlyIfNew: true }), false);
  assert.equal(await s.get("lock1"), 1);
  const wins = await Promise.all(Array.from({ length: 10 }, (_, i) => s.set("lock2", i, { onlyIfNew: true, ttlSec: 30 })));
  assert.equal(wins.filter(Boolean).length, 1, "exactly one concurrent caller gets the lock");
});

test("mongo store: expired entries read as missing and can be taken over", { skip }, async () => {
  const s = db!.store;
  await s.set("temp", "v", { ttlSec: 1 });
  assert.equal(await s.get("temp"), "v");
  await new Promise(r => setTimeout(r, 1200));
  assert.equal(await s.get("temp"), null, "expired before MongoDB's cleanup runs");
  assert.equal(await s.set("temp", "w", { onlyIfNew: true }), true, "an expired lock can be re-taken");
  assert.equal(await s.get("temp"), "w");
  await s.set("temp", "x"); assert.equal(await s.get("temp"), "x", "a plain set removes the expiry");
});

test("mongo chats: sync pages through every chat and keeps users apart", { skip }, async () => {
  const d = { store: db!.store, chats: db!.chats, env: {} as never, fetch };
  for (let i = 0; i < 3; i++) await handleSync(d, "u1", { chats: Array.from({ length: 80 }, (_, k) => ({ id: `c${i}_${k}`, data: JSON.stringify({ n: k }) })) });
  await handleSync(d, "u2", { chats: [{ id: "other", data: "{}" }] });
  await handleSync(d, "u1", { chats: [{ id: "c0_0", deleted: true }] });
  const seen = new Map<string, boolean>(); let cur = { since: 0, after: "" };
  for (let p = 0; p < 20; p++) { const r = await handleSync(d, "u1", cur); r.chats.forEach(c => seen.set(c.chatId, !!c.deleted)); cur = r.next; if (!r.more) break; }
  assert.equal(seen.size, 240); assert.equal(seen.get("c0_0"), true); assert.ok(!seen.has("other"));
  const u = await db!.chats.usage("u1", ["c0_0", "c0_1", "nope"]);
  assert.equal(u.chats, 239); assert.ok(u.bytes > 0); assert.deepEqual(Object.keys(u.sizes), ["c0_1"]); // deleted and unknown chats don't count
  assert.equal(u.sizes.c0_1, JSON.stringify({ n: 1 }).length);
  await db!.chats.removeUser("u1");
  assert.equal((await handleSync(d, "u1", { since: 0 })).chats.length, 0);
});

test("mongo records: users / subscriptions / payments upsert correctly, and old accounts are copied on start", { skip }, async () => {
  const r = db!.records, d0 = new Date(1_700_000_000_000);
  await r.user({ id: "u1", email: "a@b.co", name: "A", createdAt: d0.getTime() }, "email", d0.getTime() + 5000);
  await r.user({ id: "u1", email: "a@b.co", name: "A", googleSub: "g", createdAt: 9 }, "google", d0.getTime() + 9000);
  const row = { _id: "sub_M1", userId: "u1", email: "a@b.co", name: "A", phone: "+91999", packageId: "starter", packageName: "Starter", currency: "INR" as const, price: 499,
    status: "active" as const, monthsPaid: 1, createdAt: d0, updatedAt: new Date(d0.getTime() + 1000) };
  await r.subscription(row);
  await r.subscription({ ...row, monthsPaid: 2, updatedAt: new Date(d0.getTime() + 2000) });
  await r.subscription({ ...row, status: "cancelled", monthsPaid: 2, updatedAt: new Date(d0.getTime() + 3000) });
  await r.subscription({ ...row, _id: "sub_M2", status: "created", monthsPaid: 0 }); // unpaid checkout
  const pay = { _id: "pay_M1", subscriptionId: "sub_M1", email: "a@b.co", packageId: "starter", amount: 499, currency: "INR" as const, kind: "first" as const, paidAt: d0 };
  await r.payment(pay); await r.payment({ ...pay, amount: 1 }); // a retry never changes or duplicates it

  const raw = new (await import("mongodb")).MongoClient(server!.getUri()); const m = raw.db("aihub_test");
  try {
    const u = await m.collection("users").findOne({ _id: "a@b.co" as never });
    assert.equal(u?.createdAt.getTime(), d0.getTime(), "sign-up date kept"); assert.equal(u?.lastSignIn, "google"); assert.equal(u?.google, true);
    assert.equal(u?.phone, "+91999"); assert.equal(u?.plan.subscriptionId, "sub_M1"); assert.equal(u?.plan.status, "cancelled");
    const s = await m.collection("subscriptions").findOne({ _id: "sub_M1" as never });
    assert.equal(s?.monthsPaid, 2); assert.equal(s?.activatedAt.getTime(), d0.getTime() + 1000, "first activation date kept"); assert.equal(s?.endedAt.getTime(), d0.getTime() + 3000);
    const p = await m.collection("payments").find().toArray();
    assert.equal(p.length, 1); assert.equal(p[0].amount, 499);

    // an account and a paid subscription saved before the reporting collections existed
    await db!.store.set("user:old1", { id: "old1", email: "old@b.co", name: "Old", createdAt: d0.getTime() });
    await db!.store.set("sub:sub_OLD1", { subscriptionId: "sub_OLD1", packageId: "starter", name: "Old", email: "old@b.co", phone: "+91888", userId: "old1",
      status: "active", createdAt: d0.getTime(), updatedAt: d0.getTime(), keyEnc: "secret", periodsPaid: 2, payments: ["pay_O1", "pay_O2"] });
    const again = await connectMongo(server!.getUri(), "aihub_test"); await again.close();
    const old = await m.collection("users").findOne({ _id: "old@b.co" as never });
    assert.equal(old?.email, "old@b.co"); assert.equal(old?.plan.packageName, "Starter"); assert.equal(old?.plan.price, TIERS.starter.prices.INR, "no saved price: today's Starter price");
    assert.equal(await m.collection("payments").countDocuments({ subscriptionId: "sub_OLD1" }), 2);
    assert.ok(!JSON.stringify(await m.collection("subscriptions").findOne({ _id: "sub_OLD1" as never })).includes("secret"), "keys are never copied");
  } finally { await raw.close(); }
});

test("mongo records: signing in again (also many at once, or with a new account id) never adds a second row for the same email", { skip }, async () => {
  const r = db!.records;
  const raw = new (await import("mongodb")).MongoClient(server!.getUri()); const users = raw.db("aihub_test").collection("users");
  try {
    await users.insertOne({ _id: "6b8cd2f04d2622bbb401724b" as never, email: "dup@b.co", name: "D", createdAt: new Date(1) }); // a row from the first version
    await Promise.all(Array.from({ length: 8 }, (_, i) => r.user({ id: "id" + (i % 2), email: "dup@b.co", name: "D", createdAt: 1000 }, "google", 2000 + i)));
    assert.equal(await users.countDocuments({ email: "dup@b.co", userId: { $exists: true } }), 1);
    const again = await connectMongo(server!.getUri(), "aihub_test"); await again.close(); // a restart cleans up old-version rows
    assert.equal(await users.countDocuments({ email: "dup@b.co" }), 1);
  } finally { await raw.close(); }
});

test("mongo records: deleting an account keeps the row marked deleted; the same email signing up again clears it", { skip }, async () => {
  const r = db!.records;
  const raw = new (await import("mongodb")).MongoClient(server!.getUri()); const users = raw.db("aihub_test").collection("users");
  try {
    await r.user({ id: "del1", email: "gone@b.co", name: "G", createdAt: 1000 }, "email", 2000);
    await r.markDeleted("del1", 3000);
    const kept = await users.findOne({ _id: "gone@b.co" as never });
    assert.equal(kept?.deletedAt.getTime(), 3000); assert.equal(kept?.email, "gone@b.co");
    const again = await connectMongo(server!.getUri(), "aihub_test"); await again.close(); // a restart's backfill must not drop or revive it
    assert.ok((await users.findOne({ _id: "gone@b.co" as never }))?.deletedAt);
    await r.user({ id: "del2", email: "gone@b.co", name: "G", createdAt: 5000 }, "google", 6000);
    const back = await users.findOne({ _id: "gone@b.co" as never });
    assert.equal(back?.deletedAt, undefined); assert.equal(back?.userId, "del2"); assert.equal(back?.createdAt.getTime(), 1000);
  } finally { await raw.close(); }
});

test("mongo records: reminder claims are atomic and follow the 24 h / weekly rules", { skip }, async () => {
  const r = db!.records, t0 = 1_900_000_000_000, DAY = 86_400_000;
  const mine = <T extends { email: string }>(l: T[]) => l.filter(u => /^nudge\d@/.test(u.email));
  for (const id of ["nudge1", "nudge2", "nudge3"]) await r.user({ id, email: id + "@b.co", name: id, createdAt: t0 }, "email", t0);
  await r.unsubscribe("nudge3@b.co");
  assert.equal(mine(await r.claimNudges(t0 + DAY - 1, 50)).length, 0, "not before 24 h");
  const [a, b] = await Promise.all([r.claimNudges(t0 + DAY + 1, 50), r.claimNudges(t0 + DAY + 1, 50)]);
  assert.deepEqual(mine([...a, ...b]).map(u => u.email).sort(), ["nudge1@b.co", "nudge2@b.co"], "each due person exactly once; unsubscribed skipped");
  assert.equal(mine(await r.claimNudges(t0 + 3 * DAY, 50)).length, 0, "not again within a week");
  assert.deepEqual(mine(await r.claimNudges(t0 + 9 * DAY, 50)).map(u => u.nudges), [2, 2]);
  assert.equal(await r.unsubscribe("nobody@b.co"), false);
});

test("mongo records: user() tells a new email, a known one and one coming back after deleting their account apart", { skip }, async () => {
  const r = db!.records;
  assert.equal(await r.user({ id: "w1", email: "welcome@b.co", name: "W", createdAt: 1 }, "email", 1), "new");
  assert.equal(await r.user({ id: "w1", email: "welcome@b.co", name: "W", createdAt: 1 }, "email", 2), "existing");
  await r.markDeleted("w1", 3);
  assert.equal(await r.user({ id: "w2", email: "welcome@b.co", name: "W", createdAt: 4 }, "google", 5), "returning");
  assert.equal(await r.user({ id: "w2", email: "welcome@b.co", name: "W", createdAt: 4 }, "google", 6), "existing");
});
