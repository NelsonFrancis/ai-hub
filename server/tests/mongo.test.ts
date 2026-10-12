/* The MongoDB adapter must behave exactly like the in-memory store the other tests use.
   Runs against a throwaway MongoDB (mongodb-memory-server); skipped if it can't start. */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { connectMongo } from "../mongo";
import { handleSync } from "../sync";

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
  await db!.chats.removeUser("u1");
  assert.equal((await handleSync(d, "u1", { since: 0 })).chats.length, 0);
});
