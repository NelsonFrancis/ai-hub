/* Perri billing core — platform-independent so it can be unit-tested.
   Flow: customer pays (Razorpay Subscription) → we create a capped OpenRouter key →
   app receives it automatically → renewals refresh the allowance → non-payment disables the key. */
import { createHmac, timingSafeEqual, randomBytes, createCipheriv, createDecipheriv, createHash } from "node:crypto";
import { TIERS, isTier, tierUsd, isCurrency, visibleTiers, type TierId, type Currency, type Tier } from "./pricing";

/* ---------- packages: prices and credits live in pricing.ts ---------- */
export type PackageId = TierId;
const tier = (id: PackageId) => TIERS[id] as Tier;

/* ---------- dependencies (injected so tests can fake them) ---------- */
export interface Store {
  get<T>(key: string): Promise<T | null>;
  /** false if onlyIfNew and the key exists (and hasn't expired). ttlSec makes the entry disappear on its own. */
  set(key: string, value: unknown, opts?: { onlyIfNew?: boolean; ttlSec?: number }): Promise<boolean>;
  del(key: string): Promise<void>;
}
export interface Env {
  OPENROUTER_MANAGEMENT_KEY: string; RAZORPAY_KEY_ID: string; RAZORPAY_KEY_SECRET: string; RAZORPAY_WEBHOOK_SECRET: string;
  KEY_ENCRYPTION_SECRET: string;
}
export interface Deps { store: Store; env: Env; fetch: typeof fetch; now?: () => number; sleep?: (ms: number) => Promise<void> }

export type SubStatus = "created" | "active" | "halted" | "cancelled" | "completed" | "paused";
export interface SubRecord {
  subscriptionId: string; packageId: PackageId; name: string; email: string; phone: string; userId?: string;
  currency?: Currency; price?: number; // what the customer pays per month (absent on old records: INR)
  status: SubStatus; createdAt: number; updatedAt: number;
  keyHash?: string; keyEnc?: string; token?: string; periodsPaid: number; payments: string[];
}
export class HttpError extends Error { constructor(public status: number, msg: string) { super(msg); } }
const now = (d: Deps) => (d.now ? d.now() : Date.now());

/* ---------- crypto helpers ---------- */
export const hmacHex = (secret: string, data: string) => createHmac("sha256", secret).update(data).digest("hex");
export function safeEqualHex(a: string, b: string) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length || !/^[0-9a-f]+$/i.test(a)) return false;
  return timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
}
/** Customer keys are stored encrypted (AES-256-GCM) so a storage leak doesn't expose them. */
function aesKey(secret: string) { if (!secret || secret.length < 32) throw new HttpError(500, "KEY_ENCRYPTION_SECRET must be at least 32 characters"); return createHash("sha256").update(secret).digest(); }
export function encrypt(secret: string, plain: string) {
  const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", aesKey(secret), iv);
  const enc = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return [iv, c.getAuthTag(), enc].map(b => b.toString("base64")).join(".");
}
export function decrypt(secret: string, blob: string) {
  const [iv, tag, enc] = blob.split(".").map(s => Buffer.from(s, "base64"));
  const d = createDecipheriv("aes-256-gcm", aesKey(secret), iv); d.setAuthTag(tag);
  return Buffer.concat([d.update(enc), d.final()]).toString("utf8");
}

/* ---------- input validation ---------- */
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,24}$/;
const PHONE = /^\+?[0-9]{10,13}$/;
const RZP_ID = /^[A-Za-z0-9_]{6,40}$/;
const clean = (s: unknown, max: number) => (typeof s === "string" ? s.trim().slice(0, max) : "");

/* ---------- external APIs ---------- */
const OR = "https://openrouter.ai/api/v1";
async function orFetch(d: Deps, path: string, init: RequestInit = {}) {
  const r = await d.fetch(OR + path, { ...init, headers: { Authorization: "Bearer " + d.env.OPENROUTER_MANAGEMENT_KEY, "Content-Type": "application/json" } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new HttpError(502, "OpenRouter error: " + (j?.error?.message || r.status));
  return j;
}
export async function orCreateKey(d: Deps, name: string, limitUsd: number) {
  const j = await orFetch(d, "/keys", { method: "POST", body: JSON.stringify({ name, limit: limitUsd, include_byok_in_limit: true }) });
  const key: string | undefined = j.key ?? j.data?.key; const hash: string | undefined = j.data?.hash ?? j.hash;
  if (!key || !hash) throw new HttpError(502, "OpenRouter did not return a key");
  return { key, hash };
}
export async function orGetKey(d: Deps, hash: string): Promise<{ usage: number; limit: number | null; disabled: boolean }> {
  const j = await orFetch(d, "/keys/" + encodeURIComponent(hash)); const k = j.data ?? j;
  return { usage: Number(k.usage) || 0, limit: k.limit ?? null, disabled: !!k.disabled };
}
export const orUpdateKey = (d: Deps, hash: string, patch: { limit?: number; disabled?: boolean }) =>
  orFetch(d, "/keys/" + encodeURIComponent(hash), { method: "PATCH", body: JSON.stringify(patch) });

async function rzpPost(d: Deps, path: string, body: unknown): Promise<string> {
  const auth = Buffer.from(d.env.RAZORPAY_KEY_ID + ":" + d.env.RAZORPAY_KEY_SECRET).toString("base64");
  const r = await d.fetch("https://api.razorpay.com/v1" + path, { method: "POST", headers: { Authorization: "Basic " + auth, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.id) throw new HttpError(502, "Razorpay error: " + (j?.error?.description || r.status));
  return j.id as string;
}
const rzpCreateSubscription = (d: Deps, planId: string, notes: Record<string, string>) =>
  rzpPost(d, "/subscriptions", { plan_id: planId, total_count: 120, quantity: 1, customer_notify: 1, notes });

/* ---------- storage helpers ---------- */
const subKey = (id: string) => "sub:" + id;
const userSubsKey = (userId: string) => "usersubs:" + userId;
const loadSub = (d: Deps, id: string) => d.store.get<SubRecord>(subKey(id));
const saveSub = (d: Deps, s: SubRecord) => d.store.set(subKey(s.subscriptionId), { ...s, updatedAt: now(d) });

/** Simple per-IP rate limit (per hour) to slow down abuse of public endpoints. */
export async function rateLimit(d: Deps, ip: string, bucket: string, max: number) {
  const k = `rl:${bucket}:${createHash("sha256").update(ip || "unknown").digest("hex").slice(0, 16)}:${Math.floor(now(d) / 3_600_000)}`;
  const n = ((await d.store.get<number>(k)) || 0) + 1; await d.store.set(k, n, { ttlSec: 7200 });
  if (n > max) throw new HttpError(429, "Too many attempts. Please try again in a while.");
}

/** Run `create` exactly once across concurrent requests: others wait for `existing` to appear.
    The lock expires so a crash or an outage mid-creation can't block anyone forever. */
async function createOnce<T>(d: Deps, lockKey: string, existing: () => Promise<T | null | undefined>, create: () => Promise<T>, busy: string): Promise<T> {
  const got = await d.store.set(lockKey, { at: now(d) }, { onlyIfNew: true, ttlSec: 30 });
  if (!got) { // someone else is creating it — wait for them
    for (let i = 0; i < 20; i++) { await (d.sleep ? d.sleep(250) : new Promise(r => setTimeout(r, 250))); const v = await existing(); if (v) return v; }
    throw new HttpError(503, busy);
  }
  try { return (await existing()) || (await create()); } finally { await d.store.del(lockKey); }
}

/** Create the customer's capped key exactly once, even if checkout and the webhook arrive together. */
async function ensureKey(d: Deps, sub: SubRecord): Promise<SubRecord> {
  if (sub.keyHash) return sub;
  const reload = async () => { const s = await loadSub(d, sub.subscriptionId); return s?.keyHash ? s : null; };
  return createOnce(d, "lock:" + sub.subscriptionId, reload, async () => {
    const fresh = (await loadSub(d, sub.subscriptionId)) || sub;
    const { key, hash } = await orCreateKey(d, `Perri · ${tier(fresh.packageId).name} · ${fresh.email}`, tierUsd(fresh.packageId));
    const updated: SubRecord = { ...fresh, keyHash: hash, keyEnc: encrypt(d.env.KEY_ENCRYPTION_SECRET, key), token: fresh.token || randomBytes(24).toString("hex") };
    await saveSub(d, updated); return updated;
  }, "Activation is still in progress. Please try again in a moment.");
}

/** The Razorpay plan for a tier in a currency, created through the API the first time anyone buys it.
    The amount is part of the key, so changing a price in pricing.ts makes a new plan; old subscribers keep theirs. */
async function ensureRzpPlan(d: Deps, id: PackageId, currency: Currency): Promise<string> {
  const t = tier(id), amount = Math.round(t.prices[currency] * 100); // all supported currencies have 2 decimals
  const k = `rzpplan:${id}:${currency}:${amount}`;
  const existing = await d.store.get<string>(k); if (existing) return existing;
  return createOnce(d, "lock:" + k, () => d.store.get<string>(k), async () => {
    const planId = await rzpPost(d, "/plans", { period: "monthly", interval: 1, notes: { tier: id, app: "ai-hub" },
      item: { name: `Perri ${t.name}`, amount, currency, description: `${t.credits.toLocaleString("en-US")} credits every month` } });
    await d.store.set(k, planId); return planId;
  }, "Setting up this plan — please try again in a moment.");
}

const customerView = (d: Deps, s: SubRecord) => ({
  token: s.token!, key: decrypt(d.env.KEY_ENCRYPTION_SECRET, s.keyEnc!), packageId: s.packageId, packageName: tier(s.packageId).name,
  credits: tier(s.packageId).credits, subscriptionId: s.subscriptionId, email: s.email, status: s.status,
});

/* ================= endpoints ================= */
export function handleConfig(env: Partial<Env>) {
  const enabled = !!(env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET && env.OPENROUTER_MANAGEMENT_KEY && env.KEY_ENCRYPTION_SECRET);
  return { enabled, keyId: enabled ? env.RAZORPAY_KEY_ID : undefined,
    packages: visibleTiers().map(id => { const t = tier(id); return { id, name: t.name, credits: t.credits, description: t.description, featured: !!t.featured, prices: t.prices }; }) };
}

/** 1. Start a subscription. Returns the Razorpay subscription id for Checkout. userId links it to an account. */
export async function handleSubscribe(d: Deps, body: unknown, ip = "", userId?: string) {
  await rateLimit(d, ip, "subscribe", 20);
  const b = (body || {}) as Record<string, unknown>;
  const packageId = b.packageId, currency = b.currency ?? "INR", name = clean(b.name, 80), email = clean(b.email, 254).toLowerCase(), phone = clean(b.phone, 16).replace(/[\s-]/g, "");
  if (!isTier(packageId) || tier(packageId).hidden) throw new HttpError(400, "Choose a package.");
  if (!isCurrency(currency)) throw new HttpError(400, "That currency isn't supported. Choose another currency on the Plans page.");
  if (!name || !EMAIL.test(email)) throw new HttpError(400, "Enter your name and a valid email.");
  if (!PHONE.test(phone)) throw new HttpError(400, "Enter a valid mobile number.");
  const planId = await ensureRzpPlan(d, packageId, currency);
  const subscriptionId = await rzpCreateSubscription(d, planId, { packageId, currency, email, app: "ai-hub" });
  const price = tier(packageId).prices[currency];
  const rec: SubRecord = { subscriptionId, packageId, currency, price, name, email, phone, userId, status: "created", createdAt: now(d), updatedAt: now(d), periodsPaid: 0, payments: [] };
  await saveSub(d, rec);
  if (userId) { const ids = (await d.store.get<string[]>(userSubsKey(userId))) || []; await d.store.set(userSubsKey(userId), [...ids, subscriptionId].slice(-20)); }
  return { subscriptionId, keyId: d.env.RAZORPAY_KEY_ID, packageName: tier(packageId).name, price, currency };
}

/** 2+3. After Checkout: verify the payment, create the capped key, hand it to the app. */
export async function handleActivate(d: Deps, body: unknown, ip = "") {
  await rateLimit(d, ip, "activate", 30);
  const b = (body || {}) as Record<string, unknown>;
  const subscriptionId = clean(b.subscriptionId, 40), paymentId = clean(b.paymentId, 40), signature = clean(b.signature, 128);
  if (!RZP_ID.test(subscriptionId) || !RZP_ID.test(paymentId)) throw new HttpError(400, "Invalid payment details.");
  const sub = await loadSub(d, subscriptionId); // use OUR stored subscription id, never the one from the browser alone
  if (!sub) throw new HttpError(404, "We couldn't find this purchase.");
  if (!safeEqualHex(hmacHex(d.env.RAZORPAY_KEY_SECRET, paymentId + "|" + sub.subscriptionId), signature)) throw new HttpError(400, "Payment verification failed.");
  let s = sub;
  if (!s.payments.includes(paymentId)) { s = { ...s, payments: [...s.payments, paymentId].slice(-50), periodsPaid: Math.max(1, s.periodsPaid), status: "active" }; await saveSub(d, s); }
  s = await ensureKey(d, s);
  return customerView(d, s);
}

/** 4. Razorpay webhooks: renewals refresh the allowance, failed/cancelled subscriptions disable the key. */
export async function handleWebhook(d: Deps, rawBody: string, signature: string) {
  if (!d.env.RAZORPAY_WEBHOOK_SECRET) { // not set up yet: say so clearly; Razorpay retries later, so nothing is lost
    console.error("[perri] RAZORPAY_WEBHOOK_SECRET is not set — add it in your host's environment settings (see SETUP.md step 7).");
    throw new HttpError(503, "Webhook isn't configured yet.");
  }
  if (!safeEqualHex(hmacHex(d.env.RAZORPAY_WEBHOOK_SECRET, rawBody), signature || "")) throw new HttpError(400, "Invalid signature");
  const evt = JSON.parse(rawBody) as { event?: string; payload?: { subscription?: { entity?: { id?: string; status?: string } }; payment?: { entity?: { id?: string } } } };
  const subId = evt.payload?.subscription?.entity?.id; if (!subId) return { ok: true, ignored: "no subscription" };
  let s = await loadSub(d, subId); if (!s) return { ok: true, ignored: "unknown subscription" };
  const event = evt.event || "";
  if (event === "subscription.charged") {
    const paymentId = evt.payload?.payment?.entity?.id || "";
    if (paymentId && s.payments.includes(paymentId)) { // already counted (e.g. the first payment, handled at activation)
      if (!s.keyHash) s = await ensureKey(d, s);
      return { ok: true, duplicate: true };
    }
    const renewal = s.periodsPaid >= 1;
    s = { ...s, status: "active", periodsPaid: s.periodsPaid + 1, payments: [...s.payments, paymentId].slice(-50) };
    await saveSub(d, s);
    s = await ensureKey(d, s);
    if (renewal) { // fresh allowance for the new month, no rollover: new limit = what's used so far + this month's allowance
      const k = await orGetKey(d, s.keyHash!);
      await orUpdateKey(d, s.keyHash!, { limit: Math.round((k.usage + tierUsd(s.packageId)) * 1e6) / 1e6, disabled: false });
    } else await orUpdateKey(d, s.keyHash!, { disabled: false });
    return { ok: true, renewal };
  }
  const disable: Record<string, SubStatus> = { "subscription.halted": "halted", "subscription.cancelled": "cancelled", "subscription.completed": "completed", "subscription.paused": "paused" };
  if (disable[event]) { s = { ...s, status: disable[event] }; await saveSub(d, s); if (s.keyHash) await orUpdateKey(d, s.keyHash, { disabled: true }); return { ok: true, disabled: true }; }
  if (event === "subscription.activated" || event === "subscription.resumed") {
    if (s.periodsPaid >= 1) { s = { ...s, status: "active" }; await saveSub(d, s); if (s.keyHash) await orUpdateKey(d, s.keyHash, { disabled: false }); }
    return { ok: true, enabled: s.status === "active" };
  }
  return { ok: true, ignored: event };
}

/** Use the plan on another device: email + subscription id from the Razorpay receipt. */
export async function handleRestore(d: Deps, body: unknown, ip = "") {
  await rateLimit(d, ip, "restore", 10);
  const b = (body || {}) as Record<string, unknown>;
  const email = clean(b.email, 254).toLowerCase(), subscriptionId = clean(b.subscriptionId, 40);
  const generic = new HttpError(404, "No active plan matches that email and subscription ID.");
  if (!EMAIL.test(email) || !RZP_ID.test(subscriptionId)) throw generic;
  const s = await loadSub(d, subscriptionId);
  if (!s || s.email !== email || !s.keyHash || s.periodsPaid < 1) throw generic;
  return customerView(d, s);
}

/** Plan status for the app (active / halted / cancelled). Requires the private token given at activation. */
export async function handleStatus(d: Deps, body: unknown) {
  const b = (body || {}) as Record<string, unknown>; const subscriptionId = clean(b.subscriptionId, 40), token = clean(b.token, 64);
  const s = RZP_ID.test(subscriptionId) ? await loadSub(d, subscriptionId) : null;
  if (!s || !s.token || !safeEqualHex(s.token, token)) throw new HttpError(404, "Not found");
  return { status: s.status, packageId: s.packageId, packageName: tier(s.packageId).name, credits: tier(s.packageId).credits };
}

/** The plan to hand a logged-in user on any device: an active paid one first, otherwise their latest paid one. */
export async function planForUser(d: Deps, userId: string) {
  const ids = (await d.store.get<string[]>(userSubsKey(userId))) || [];
  const subs = (await Promise.all(ids.map(id => loadSub(d, id)))).filter((s): s is SubRecord => !!s && s.userId === userId && !!s.keyHash && s.periodsPaid >= 1);
  const best = subs.find(s => s.status === "active") || subs.sort((a, b) => b.updatedAt - a.updatedAt)[0];
  return best ? customerView(d, best) : null;
}

/* ---------- shared HTTP wrapper ---------- */
export async function respond(fn: () => Promise<unknown>) {
  try { return Response.json(await fn(), { headers: { "Cache-Control": "no-store" } }); }
  catch (e) {
    const err = e as HttpError; const status = err instanceof HttpError ? err.status : 500;
    if (status >= 500) console.error("[perri]", err);
    return Response.json({ error: status >= 500 && !(err instanceof HttpError) ? "Something went wrong. Please try again." : err.message }, { status, headers: { "Cache-Control": "no-store" } });
  }
}
