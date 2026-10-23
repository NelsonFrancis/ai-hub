/* Facebook sign-in: the token is checked with Facebook (for OUR app), the email finds or creates the Perri account. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { facebookLogin, type AppDeps } from "../auth";
import { memoryStore, memoryChats } from "../memory";
import { memoryRecords } from "../records";

const APP = "1234567890", SECRET = "fb-secret";
type Fake = { valid?: boolean; appId?: string; userId?: string; email?: string | null; name?: string };
function world(fake: Fake = {}) {
  const calls: string[] = [];
  const fetch = (async (url: string) => {
    calls.push(url);
    const u = new URL(url);
    if (u.pathname.endsWith("/debug_token")) {
      assert.equal(u.searchParams.get("access_token"), `${APP}|${SECRET}`);
      return Response.json({ data: { is_valid: fake.valid ?? true, app_id: fake.appId ?? APP, user_id: fake.userId ?? "fb-1" } });
    }
    if (u.pathname.endsWith("/me")) {
      const token = u.searchParams.get("access_token") || "";
      assert.equal(u.searchParams.get("appsecret_proof"), createHmac("sha256", SECRET).update(token).digest("hex"));
      return Response.json({ id: "fb-1", name: fake.name ?? "Asha Rao", ...(fake.email === null ? {} : { email: fake.email ?? "Asha@Example.com" }) });
    }
    return new Response("not found", { status: 404 });
  }) as unknown as typeof globalThis.fetch;
  const emails: string[] = [];
  const d = {
    store: memoryStore(), chats: memoryChats(), records: memoryRecords(), fetch,
    env: { SESSION_SECRET: "s".repeat(40), FACEBOOK_APP_ID: APP, FACEBOOK_APP_SECRET: SECRET, APP_URL: "https://perri.in" },
    verifyGoogle: async () => { throw new Error("no"); },
    sendEmail: async (to: string, subject: string) => { emails.push(`${to}: ${subject}`); },
  } as unknown as AppDeps;
  return { d, calls, emails };
}

test("facebook: a valid token for our app signs in and creates the account by email", async () => {
  const w = world();
  const s = await facebookLogin(w.d, { accessToken: "tok-1" }, "1.1.1.1") as { token: string; user: { email: string; name: string } };
  assert.match(s.token, /^[0-9a-f]{64}$/);
  assert.equal(s.user.email, "asha@example.com"); assert.equal(s.user.name, "Asha Rao");
  assert.equal(w.calls.length, 2);
  const again = await facebookLogin(w.d, { accessToken: "tok-2" }, "1.1.1.1") as { user: { id: string } };
  assert.equal(again.user.id, (s.user as unknown as { id: string }).id, "same email → same account");
});

test("facebook: tokens from another app, invalid tokens and missing emails are refused", async () => {
  await assert.rejects(facebookLogin(world({ appId: "999" }).d, { accessToken: "t" }), (e: { status: number }) => e.status === 401);
  await assert.rejects(facebookLogin(world({ valid: false }).d, { accessToken: "t" }), (e: { status: number }) => e.status === 401);
  await assert.rejects(facebookLogin(world({ userId: "someone-else" }).d, { accessToken: "t" }), (e: { status: number }) => e.status === 401);
  await assert.rejects(facebookLogin(world({ email: null }).d, { accessToken: "t" }), (e: { status: number; message: string }) => e.status === 400 && /didn't share an email/.test(e.message));
  await assert.rejects(facebookLogin(world().d, {}), (e: { status: number }) => e.status === 400);
});

test("facebook: off until the app is set up, and rate-limited", async () => {
  const w = world(); (w.d.env as { FACEBOOK_APP_ID?: string }).FACEBOOK_APP_ID = undefined;
  await assert.rejects(facebookLogin(w.d, { accessToken: "t" }), (e: { status: number }) => e.status === 503);
  const r = world();
  for (let i = 0; i < 60; i++) await facebookLogin(r.d, { accessToken: "t" + i }, "9.9.9.9");
  await assert.rejects(facebookLogin(r.d, { accessToken: "t" }, "9.9.9.9"), (e: { status: number }) => e.status === 429);
});
