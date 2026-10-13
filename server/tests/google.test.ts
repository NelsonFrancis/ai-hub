import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign, createHmac, type KeyObject } from "node:crypto";
import { createGoogleVerifier, GOOGLE_CERTS_URL } from "../google";

/* ---------- a fake "Google": key pairs, a JWKS endpoint, and a token signer ---------- */
const NOW = 1_800_000_000_000, nowSec = Math.floor(NOW / 1000), CLIENT = "123-abc.apps.googleusercontent.com";
const makeKey = (kid: string) => { const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 }); return { kid, publicKey, privateKey }; };
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
function token(privateKey: KeyObject, kid: string, claims: Record<string, unknown> = {}, header: Record<string, unknown> = {}) {
  const h = b64({ alg: "RS256", kid, typ: "JWT", ...header });
  const p = b64({ iss: "https://accounts.google.com", aud: CLIENT, sub: "1098", email: "asha@gmail.com", email_verified: true, name: "Asha", iat: nowSec - 10, exp: nowSec + 3600, ...claims });
  return `${h}.${p}.${sign("RSA-SHA256", Buffer.from(h + "." + p), privateKey).toString("base64url")}`;
}
function google(initial: ReturnType<typeof makeKey>[]) {
  let published = initial, fetches = 0;
  const fetchFn = (async (url: string | URL) => {
    assert.equal(String(url), GOOGLE_CERTS_URL); fetches++;
    return Response.json({ keys: published.map(k => ({ ...k.publicKey.export({ format: "jwk" }), kid: k.kid, alg: "RS256", use: "sig" })) }, { headers: { "cache-control": "public, max-age=19000" } });
  }) as typeof fetch;
  return { fetchFn, publish: (ks: ReturnType<typeof makeKey>[]) => { published = ks; }, fetches: () => fetches };
}
const rejects = (p: Promise<unknown>, re: RegExp) => assert.rejects(p, (e: Error) => re.test(e.message));

test("google token: a genuine token for our app is accepted", async () => {
  const k = makeKey("k1"), g = google([k]), verify = createGoogleVerifier(g.fetchFn, () => NOW);
  assert.deepEqual(await verify(token(k.privateKey, "k1"), CLIENT), { sub: "1098", email: "asha@gmail.com", emailVerified: true, name: "Asha" });
  await verify(token(k.privateKey, "k1"), CLIENT);
  assert.equal(g.fetches(), 1, "Google's keys are cached");
});

test("google token: forged, tampered, wrong-app, wrong-issuer and expired tokens are rejected", async () => {
  const k = makeKey("k1"), attacker = makeKey("k1"), verify = createGoogleVerifier(google([k]).fetchFn, () => NOW);
  await rejects(verify(token(attacker.privateKey, "k1"), CLIENT), /signature/);                    // signed by someone else
  const [h, , s] = token(k.privateKey, "k1").split(".");
  await rejects(verify(`${h}.${b64({ iss: "accounts.google.com", aud: CLIENT, sub: "1", email: "evil@x.com", exp: nowSec + 99 })}.${s}`, CLIENT), /signature/); // edited payload
  await rejects(verify(token(k.privateKey, "k1", { aud: "someone-else.apps.googleusercontent.com" }), CLIENT), /different app/);
  await rejects(verify(token(k.privateKey, "k1", { iss: "https://evil.example" }), CLIENT), /issuer/);
  await rejects(verify(token(k.privateKey, "k1", { exp: nowSec - 3600 }), CLIENT), /expired/);
  await rejects(verify(token(k.privateKey, "k1", { iat: nowSec + 3600 }), CLIENT), /future/);
  await rejects(verify("not-a-token", CLIENT), /Malformed/);
  await rejects(verify(token(k.privateKey, "k1"), undefined), /configured/);
});

test("google token: 'none' and HMAC algorithm tricks are rejected", async () => {
  const k = makeKey("k1"), verify = createGoogleVerifier(google([k]).fetchFn, () => NOW);
  const payload = b64({ iss: "accounts.google.com", aud: CLIENT, sub: "1", email: "a@b.co", exp: nowSec + 99 });
  await rejects(verify(`${b64({ alg: "none", kid: "k1" })}.${payload}.`, CLIENT), /algorithm/);
  const hs = b64({ alg: "HS256", kid: "k1" });
  await rejects(verify(`${hs}.${payload}.${createHmac("sha256", "guess").update(hs + "." + payload).digest("base64url")}`, CLIENT), /algorithm/);
});

test("google token: when Google rotates its keys, the new key is fetched once and works", async () => {
  const oldKey = makeKey("old"), newKey = makeKey("new"), g = google([oldKey]), verify = createGoogleVerifier(g.fetchFn, () => NOW);
  await verify(token(oldKey.privateKey, "old"), CLIENT);
  g.publish([oldKey, newKey]);
  await verify(token(newKey.privateKey, "new"), CLIENT);
  assert.equal(g.fetches(), 2, "refetched once for the unknown key");
  await rejects(verify(token(newKey.privateKey, "nobody"), CLIENT), /Unknown signing key/);
});
