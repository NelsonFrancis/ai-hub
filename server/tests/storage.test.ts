/* Files saved to the customer's account (Cloudflare R2): signed uploads within the plan's storage, owner-only reads,
   finished videos copied by the server, deleting, the 30-day cleanup after a plan ends, and the "work" list sync. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { hmacHex, handleSubscribe, handleActivate, HttpError, type SubRecord } from "../core";
import { handleCreateVideo, handleVideoStatus } from "../videos";
import { startEmailLogin, verifyEmailLogin, type AppDeps } from "../auth";
import { memoryStore, memoryChats } from "../memory";
import { memoryRecords } from "../records";
import { handleMediaUpload, handleMediaDone, handleMediaFile, handleMediaDelete, handleMediaUsage, cleanupMedia, removeMedia, KEEP_AFTER_PLAN_MS } from "../media";
import { handleSync, LIMITS } from "../sync";

const GB = 1024 ** 3;
interface Key { hash: string; key: string; limit: number; usage: number; disabled: boolean }
function world() {
  const keys = new Map<string, Key>(), jobs = new Map<string, { status: string }>(); let n = 0;
  /** What R2 holds: object path → size. */
  const r2 = new Map<string, number>(); const r2calls: { method: string; path: string }[] = [];
  let clock = Date.UTC(2026, 11, 1);
  const fetchFn = (async (url: string | URL, init?: RequestInit) => {
    const u = String(url), method = init?.method || "GET";
    if (u.startsWith("https://acct.r2.cloudflarestorage.com/")) {
      const path = new URL(u).pathname; r2calls.push({ method, path });
      assert.match(u, /X-Amz-Signature=[0-9a-f]{64}/);
      if (method === "PUT") { r2.set(path, (init!.body as ArrayBuffer).byteLength); return new Response(null, { status: 200 }); }
      if (method === "HEAD") return r2.has(path) ? new Response(null, { status: 200, headers: { "content-length": String(r2.get(path)) } }) : new Response(null, { status: 404 });
      if (method === "DELETE") { r2.delete(path); return new Response(null, { status: 204 }); }
    }
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    if (u.endsWith("/v1/plans")) return Response.json({ id: "plan_T" + (++n) });
    if (u.endsWith("/v1/subscriptions")) return Response.json({ id: "sub_TEST" + (++n).toString().padStart(4, "0") });
    if (u.endsWith("/api/v1/keys") && method === "POST") { const k: Key = { hash: "h" + (++n), key: "sk-or-v1-cust" + n, limit: body.limit, usage: 0, disabled: false }; keys.set(k.hash, k); return Response.json({ data: { hash: k.hash }, key: k.key }); }
    const km = u.match(/\/api\/v1\/keys\/(.+)$/);
    if (km) { const k = keys.get(decodeURIComponent(km[1]))!; if (method === "PATCH") Object.assign(k, body); return Response.json({ data: { ...k } }); }
    if (u === "https://openrouter.ai/api/v1/videos" && method === "POST") { const id = "vid_" + (++n); jobs.set(id, { status: "pending" }); return Response.json({ id, polling_url: u + "/" + id, status: "pending" }, { status: 202 }); }
    const vm = u.match(/^https:\/\/openrouter\.ai\/api\/v1\/videos\/(vid_\d+)(\/content.*)?$/);
    if (vm) {
      const j = jobs.get(vm[1])!;
      if (vm[2]) return new Response(new Uint8Array(1000), { headers: { "content-type": "video/mp4" } });
      return Response.json({ id: vm[1], status: j.status, ...(j.status === "completed" ? { unsigned_urls: [`https://openrouter.ai/api/v1/videos/${vm[1]}/content?index=0`], usage: { cost: 0.25 } } : {}) });
    }
    return Response.json({ error: { message: "unexpected " + u } }, { status: 500 });
  }) as typeof fetch;
  const codes: string[] = [];
  const d: AppDeps = {
    store: memoryStore(), chats: memoryChats(), records: memoryRecords(), fetch: fetchFn, sleep: async () => undefined, now: () => clock,
    env: { OPENROUTER_MANAGEMENT_KEY: "m", RAZORPAY_KEY_ID: "rzp_test_x", RAZORPAY_KEY_SECRET: "rzp_secret", RAZORPAY_WEBHOOK_SECRET: "wh", KEY_ENCRYPTION_SECRET: "e".repeat(40), SESSION_SECRET: "s".repeat(40),
      R2_ACCOUNT_ID: "acct", R2_ACCESS_KEY_ID: "AKID", R2_SECRET_ACCESS_KEY: "secret", R2_BUCKET: "perri-media" },
    verifyGoogle: async () => { throw new Error("not used"); },
    sendEmail: async (_to, subject) => { if (/sign-in code$/.test(subject)) codes.push(subject.slice(0, 6)); },
  };
  const signUp = async (email: string) => { await startEmailLogin(d, { email }); return (await verifyEmailLogin(d, { email, code: codes[codes.length - 1] })).user; };
  const plan = async (userId: string, packageId = "starter") => {
    const { subscriptionId } = await handleSubscribe(d, { packageId, name: "A", phone: "9876543210", currency: "INR" }, "", userId, "a@b.co");
    await handleActivate(d, { subscriptionId, paymentId: "pay_P0000001", signature: hmacHex("rzp_secret", "pay_P0000001|" + subscriptionId) });
    return subscriptionId;
  };
  const endPlan = async (subscriptionId: string) => { const s = (await d.store.get<SubRecord>("sub:" + subscriptionId))!; await d.store.set("sub:" + subscriptionId, { ...s, status: "cancelled" }); };
  /** The browser's part: ask, PUT to the signed URL, confirm. */
  const upload = async (userId: string, key: string, bytes: number, type = "image/png") => {
    const r = await handleMediaUpload(d, userId, { key, type, bytes });
    if ("exists" in r) return r;
    const put = await fetchFn(r.url!, { method: "PUT", body: new ArrayBuffer(bytes) }); assert.equal(put.status, 200);
    return handleMediaDone(d, userId, { key, type });
  };
  return { d, r2, r2calls, jobs, signUp, plan, endPlan, upload, tick: (ms: number) => { clock += ms; } };
}
const status = async (p: Promise<unknown>) => { try { await p; return 0; } catch (e) { assert.ok(e instanceof HttpError, String(e)); return e.status; } };

test("storage: a signed upload within the plan's storage is counted at its real size", async () => {
  const w = world(); const u = await w.signUp("a@b.co"); await w.plan(u.id);
  const r = await handleMediaUpload(w.d, u.id, { key: "c1:0", type: "image/png", bytes: 1234 });
  assert.ok("url" in r && r.url!.startsWith("https://acct.r2.cloudflarestorage.com/perri-media/u/"), "a presigned R2 URL");
  assert.match(r.url!, /X-Amz-SignedHeaders=content-length%3Bhost/, "the size is pinned");
  assert.ok(!r.url!.includes("c1"), "the object name doesn't reveal the key");
  await w.d.fetch(r.url!, { method: "PUT", body: new ArrayBuffer(1300) });
  assert.deepEqual(await handleMediaDone(w.d, u.id, { key: "c1:0", type: "image/png" }), { ok: true, bytes: 1300 });
  const use = await handleMediaUsage(w.d, u.id);
  assert.deepEqual([use.enabled, use.bytes, use.limitBytes, use.files, use.readOnly], [true, 1300, 5 * GB, 1, false]);
  assert.deepEqual(await handleMediaUpload(w.d, u.id, { key: "c1:0", type: "image/png", bytes: 1234 }), { exists: true }, "saved already: no second upload");
});

test("storage: refused without a plan (409), when full (413), for odd keys and types (400), and when it isn't set up (503)", async () => {
  const w = world(); const u = await w.signUp("a@b.co");
  assert.equal(await status(handleMediaUpload(w.d, u.id, { key: "c1:0", type: "image/png", bytes: 10 })), 409);
  await w.plan(u.id);
  assert.equal(await status(handleMediaUpload(w.d, u.id, { key: "c1:0", type: "image/png", bytes: 5 * GB + 1 })), 413);
  await w.upload(u.id, "big", 200 * 1024 ** 2, "video/mp4");
  const ix = (await w.d.store.get<{ files: Record<string, { bytes: number }>; bytes: number }>("media:" + u.id))!;
  ix.files.big.bytes = ix.bytes = 5 * GB - 100; await w.d.store.set("media:" + u.id, ix); // nearly full
  assert.equal(await status(handleMediaUpload(w.d, u.id, { key: "c2:0", type: "image/png", bytes: 101 })), 413);
  assert.equal(await status(handleMediaUpload(w.d, u.id, { key: "../x", type: "image/png", bytes: 1 })), 400);
  assert.equal(await status(handleMediaUpload(w.d, u.id, { key: "c3", type: "text/html", bytes: 1 })), 400);
  assert.equal(await status(handleMediaDone(w.d, u.id, { key: "never-uploaded" })), 404);
  const off = { ...w.d, env: { ...w.d.env, R2_BUCKET: "" } };
  assert.equal(await status(handleMediaUpload(off, u.id, { key: "c1:0", type: "image/png", bytes: 10 })), 503);
  assert.equal((await handleMediaUsage(off, u.id)).enabled, false);
});

test("storage: bigger plans get more room", async () => {
  const w = world(); const u = await w.signUp("a@b.co"); await w.plan(u.id, "pro");
  assert.equal((await handleMediaUsage(w.d, u.id)).limitBytes, 40 * GB);
});

test("storage: only the owner can open a file", async () => {
  const w = world(); const a = await w.signUp("a@b.co"), b = await w.signUp("b@b.co"); await w.plan(a.id);
  await w.upload(a.id, "c1:0", 50);
  const r = await handleMediaFile(w.d, a.id, { key: "c1:0" });
  assert.ok(r.url.includes(`/u/${a.id}/`) && r.url.includes("X-Amz-Expires=3600")); assert.equal(r.type, "image/png");
  assert.equal(await status(handleMediaFile(w.d, b.id, { key: "c1:0" })), 404);
});

test("storage: a finished video is copied to the account once", async () => {
  const w = world(); const u = await w.signUp("a@b.co"); await w.plan(u.id);
  const { jobId } = await handleCreateVideo(w.d, u.id, { prompt: "An old man in a grey coat walks to his office through light rain, slow tracking shot, warm streetlights.", duration: 5, resolution: "480p", aspectRatio: "16:9" });
  w.jobs.get(jobId)!.status = "completed";
  await handleVideoStatus(w.d, u.id, jobId); await handleVideoStatus(w.d, u.id, jobId);
  assert.equal(w.r2calls.filter(c => c.method === "PUT").length, 1);
  assert.equal((await handleMediaUsage(w.d, u.id)).bytes, 1000);
  assert.deepEqual(await handleMediaUpload(w.d, u.id, { key: jobId, type: "video/mp4", bytes: 1000 }), { exists: true }, "the browser needn't upload it again");
});

test("storage: deleting frees the room", async () => {
  const w = world(); const u = await w.signUp("a@b.co"); await w.plan(u.id);
  await w.upload(u.id, "c1:0", 100); await w.upload(u.id, "c1:1", 200);
  assert.deepEqual(await handleMediaDelete(w.d, u.id, { keys: ["c1:0", "unknown"] }), { ok: true, deleted: 1 });
  assert.equal((await handleMediaUsage(w.d, u.id)).bytes, 200);
  assert.equal(w.r2.size, 1);
});

test("storage: after a plan ends files stay readable for 30 days, then go; a new plan stops the countdown", async () => {
  const w = world(); const u = await w.signUp("a@b.co"); const sub = await w.plan(u.id);
  await w.upload(u.id, "c1:0", 100);
  await cleanupMedia(w.d); assert.equal((await handleMediaUsage(w.d, u.id)).readOnly, false);
  await w.endPlan(sub);
  await cleanupMedia(w.d);
  const use = await handleMediaUsage(w.d, u.id);
  assert.equal(use.readOnly, true); assert.equal(use.deleteAt, w.d.now!() + KEEP_AFTER_PLAN_MS);
  assert.ok((await handleMediaFile(w.d, u.id, { key: "c1:0" })).url, "still readable");
  assert.equal(await status(handleMediaUpload(w.d, u.id, { key: "c2:0", type: "image/png", bytes: 10 })), 409, "but nothing new");
  w.tick(KEEP_AFTER_PLAN_MS - 1000); assert.equal((await cleanupMedia(w.d)).deleted, 0);
  // buying again in time keeps everything
  await w.plan(u.id); await cleanupMedia(w.d);
  assert.equal((await handleMediaUsage(w.d, u.id)).deleteAt, undefined);
  w.tick(2000); assert.equal((await cleanupMedia(w.d)).deleted, 0); assert.equal(w.r2.size, 1);
});

test("storage: 30 days after a plan ends the files are deleted", async () => {
  const w = world(); const u = await w.signUp("a@b.co"); const sub = await w.plan(u.id);
  await w.upload(u.id, "c1:0", 100); await w.endPlan(sub);
  await cleanupMedia(w.d); w.tick(KEEP_AFTER_PLAN_MS);
  assert.equal((await cleanupMedia(w.d)).deleted, 1);
  assert.equal(w.r2.size, 0); assert.equal((await handleMediaUsage(w.d, u.id)).files, 0);
});

test("storage: deleting the account deletes its files", async () => {
  const w = world(); const u = await w.signUp("a@b.co"); await w.plan(u.id);
  await w.upload(u.id, "c1:0", 100); await w.upload(u.id, "el:x:0", 100);
  await removeMedia(w.d, u.id);
  assert.equal(w.r2.size, 0); assert.equal(await w.d.store.get("media:" + u.id), null);
});

test("sync: the creations list round-trips, the latest wins, and it has a size limit", async () => {
  const w = world();
  const r1 = await handleSync(w.d, "u1", { since: 0, chats: [], work: JSON.stringify({ creations: [{ id: "c1" }] }) });
  assert.equal(r1.work, JSON.stringify({ creations: [{ id: "c1" }] }));
  w.tick(10_000);
  const r2 = await handleSync(w.d, "u1", { since: r1.next.since, chats: [] }); // (sync windows overlap by a few seconds)
  w.tick(10_000);
  const later = await handleSync(w.d, "u1", { since: r2.next.since, chats: [] });
  assert.equal(later.work, null, "unchanged since the last sync: not sent again");
  assert.equal((await handleSync(w.d, "u1", { since: r2.next.since, chats: [], workSince: 0 })).work, JSON.stringify({ creations: [{ id: "c1" }] }), "a device that never had it gets it");
  await handleSync(w.d, "u1", { since: 0, chats: [], work: JSON.stringify({ creations: [{ id: "c2" }] }) });
  assert.equal((await handleSync(w.d, "u1", { since: 0, chats: [] })).work, JSON.stringify({ creations: [{ id: "c2" }] }));
  assert.equal(await status(handleSync(w.d, "u1", { since: 0, chats: [], work: JSON.stringify({ x: "y".repeat(LIMITS.workBytes) }) })), 413);
  assert.equal(await status(handleSync(w.d, "u1", { since: 0, chats: [], work: "[1]" })), 400);
  assert.equal((await handleSync(w.d, "u2", { since: 0, chats: [] })).work, null, "each account has its own");
});
