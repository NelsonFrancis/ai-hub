/* Perri billing core — platform-independent so it can be unit-tested.
   Flow: customer pays (Razorpay Subscription) → we create a capped OpenRouter key →
   app receives it automatically → renewals refresh the allowance → non-payment disables the key. */
import { createHmac, timingSafeEqual, randomBytes, createCipheriv, createDecipheriv, createHash } from "node:crypto";
import { TIERS, TOPUPS, USD_PER_CREDIT, LEGACY_TIER_USD, fromLegacyCredits, isTier, tierUsd, isCurrency, visibleTiers, type TierId, type Currency, type Tier } from "./pricing";
import { subRow, type Records, type PaymentRow } from "./records";
import { referralRewards } from "./referrals";
import { endTrial } from "./trial";
import { creditTopup } from "./topups";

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
export interface Deps {
  store: Store; env: Env; fetch: typeof fetch; now?: () => number; sleep?: (ms: number) => Promise<void>; records?: Records;
  /** Optional here (billing works without it); the app always provides it — used for referral reward emails. */
  sendEmail?(to: string, subject: string, text: string, opts?: { html?: string; headers?: Record<string, string> }): Promise<void>;
}

export type SubStatus = "created" | "active" | "halted" | "cancelled" | "completed" | "paused";
export interface SubRecord {
  subscriptionId: string; packageId: PackageId; name: string; email: string; phone: string; userId?: string;
  currency?: Currency; price?: number; // what the customer pays per month (absent on old records: INR)
  status: SubStatus; createdAt: number; updatedAt: number;
  keyHash?: string; keyEnc?: string; token?: string; periodsPaid: number; payments: string[];
  /** Cancelled by the customer: no more renewals; it keeps working until endsAt (end of the paid month, ms). */
  cancelAtEnd?: boolean; endsAt?: number;
  /** When the paid month ends and Razorpay charges again (ms, from the charge webhook's current_end). */
  renewsAt?: number;
  /** Bought as a switch: this plan replaces that subscription, which stops renewing once this one is paid. */
  replaces?: string;
  /** Referral bonus credits added to this month's allowance; back to 0 at renewal (no rollover). */
  bonusCredits?: number;
  /** Credits bought as one-time top-ups this month; back to 0 at renewal too. */
  topupCredits?: number;
  /** The monthly OpenRouter cap (USD) this subscription was sold with. Unset on subscriptions from before the Dec 2026
      credit scale: they keep their old cap (LEGACY_TIER_USD). */
  capUsd?: number;
  /** 2 once bonusCredits/topupCredits are counted in new-scale credits (older records counted ≈ tokens). */
  extraScale?: 2;
  /** The key's OpenRouter usage (USD) when this billing month started — this month's AI cost = usage − this. */
  periodStartUsage?: number;
}
export class HttpError extends Error { constructor(public status: number, msg: string, public retryAfter?: number) { super(msg); } }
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
  if (!r.ok) { // the provider's words go to our logs; customers (e.g. setting up a plan) get a plain message
    console.error(`[perri] OpenRouter ${init.method || "GET"} ${path} → ${r.status}:`, String(j?.error?.message || "").slice(0, 300));
    throw new HttpError(502, "Our AI service didn't respond — please try again in a minute.");
  }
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

export async function rzpCall(d: Deps, path: string, body: unknown): Promise<Record<string, unknown>> {
  const auth = Buffer.from(d.env.RAZORPAY_KEY_ID + ":" + d.env.RAZORPAY_KEY_SECRET).toString("base64");
  const r = await d.fetch("https://api.razorpay.com/v1" + path, { method: "POST", headers: { Authorization: "Basic " + auth, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.id) throw new HttpError(502, "Razorpay error: " + (j?.error?.description || r.status));
  return j;
}
export async function rzpGet(d: Deps, path: string): Promise<Record<string, unknown>> {
  const auth = Buffer.from(d.env.RAZORPAY_KEY_ID + ":" + d.env.RAZORPAY_KEY_SECRET).toString("base64");
  const r = await d.fetch("https://api.razorpay.com/v1" + path, { headers: { Authorization: "Basic " + auth } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new HttpError(502, "Razorpay error: " + (j?.error?.description || r.status));
  return j;
}
const rzpPost = async (d: Deps, path: string, body: unknown) => (await rzpCall(d, path, body)).id as string;
/** Each subscription runs for 1 year (12 monthly charges); then Razorpay marks it "completed" and the customer buys again. */
export const SUB_MONTHS = 12;
const monthsLeft = (s: SubRecord) => Math.max(0, SUB_MONTHS - s.periodsPaid);
const rzpCreateSubscription = (d: Deps, planId: string, notes: Record<string, string>) =>
  rzpPost(d, "/subscriptions", { plan_id: planId, total_count: SUB_MONTHS, quantity: 1, customer_notify: 1, notes });

/* ---------- storage helpers ---------- */
const subKey = (id: string) => "sub:" + id;
const userSubsKey = (userId: string) => "usersubs:" + userId;
export const loadSub = (d: Deps, id: string) => d.store.get<SubRecord>(subKey(id));
export const saveSub = async (d: Deps, s: SubRecord) => { const rec = { ...s, updatedAt: now(d) }; await d.store.set(subKey(s.subscriptionId), rec); await record(d, r => r.subscription(subRow(rec))); };

/** Update the reporting records (users / subscriptions / payments). Never lets a reporting hiccup break a sign-in or a payment. */
export async function record(d: Deps, write: (r: Records) => Promise<void>) {
  if (!d.records) return;
  try { await write(d.records); } catch (e) { console.error("[perri] Couldn't update the reporting records:", (e as Error).message); }
}
const paymentRow = (d: Deps, s: SubRecord, paymentId: string, kind: PaymentRow["kind"], amount?: number, currency?: string): PaymentRow => ({
  _id: paymentId, subscriptionId: s.subscriptionId, ...(s.userId ? { userId: s.userId } : {}), email: s.email, packageId: s.packageId,
  amount: amount ?? subRow(s).price, currency: (isCurrency(currency) ? currency : subRow(s).currency), kind, paidAt: new Date(now(d)) });

/** Simple rate limit (per hour by default) per IP, user or email, kept in the store so it holds across restarts. */
export async function rateLimit(d: Deps, ip: string, bucket: string, max: number, windowSec = 3600) {
  const w = windowSec * 1000, slot = Math.floor(now(d) / w);
  const k = `rl:${bucket}:${createHash("sha256").update(ip || "unknown").digest("hex").slice(0, 16)}:${windowSec === 3600 ? "" : windowSec + "s:"}${slot}`;
  const n = ((await d.store.get<number>(k)) || 0) + 1; await d.store.set(k, n, { ttlSec: windowSec * 2 });
  if (n > max) throw new HttpError(429, "Too many attempts. Please try again in a while.", Math.max(1, Math.ceil(((slot + 1) * w - now(d)) / 1000)));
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

/** The monthly dollar cap of a subscription, and the credits that buys on today's scale. */
export const subUsd = (s: Pick<SubRecord, "capUsd" | "packageId">) => s.capUsd ?? LEGACY_TIER_USD[s.packageId] ?? tierUsd(s.packageId);
export const subCredits = (s: Pick<SubRecord, "capUsd" | "packageId">) => Math.round(subUsd(s) / USD_PER_CREDIT);
/** This month's bonus and top-up credits on today's scale (older records counted the old, ≈ token credits). */
const extras = (s: SubRecord) => s.extraScale === 2 ? { bonusCredits: s.bonusCredits || 0, topupCredits: s.topupCredits || 0 }
  : { bonusCredits: fromLegacyCredits(s.bonusCredits || 0), topupCredits: fromLegacyCredits(s.topupCredits || 0) };

/** Create the customer's capped key exactly once, even if checkout and the webhook arrive together. */
async function ensureKey(d: Deps, sub: SubRecord): Promise<SubRecord> {
  if (sub.keyHash) return sub;
  const reload = async () => { const s = await loadSub(d, sub.subscriptionId); return s?.keyHash ? s : null; };
  return createOnce(d, "lock:" + sub.subscriptionId, reload, async () => {
    const fresh = (await loadSub(d, sub.subscriptionId)) || sub;
    const { key, hash } = await orCreateKey(d, `Perri · ${tier(fresh.packageId).name} · ${fresh.email}`, subUsd(fresh));
    const updated: SubRecord = { ...fresh, keyHash: hash, keyEnc: encrypt(d.env.KEY_ENCRYPTION_SECRET, key), token: fresh.token || randomBytes(24).toString("hex"), periodStartUsage: 0 };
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
    const planId = await rzpPost(d, "/plans", { period: "monthly", interval: 1, notes: { tier: id, app: "perri" },
      item: { name: `Perri ${t.name}`, amount, currency, description: `${t.credits.toLocaleString("en-US")} credits every month` } });
    await d.store.set(k, planId); return planId;
  }, "Setting up this plan — please try again in a moment.");
}

const customerView = (d: Deps, s: SubRecord) => ({
  token: s.token!, key: decrypt(d.env.KEY_ENCRYPTION_SECRET, s.keyEnc!), packageId: s.packageId, packageName: tier(s.packageId).name,
  credits: subCredits(s), subscriptionId: s.subscriptionId, email: s.email, status: s.status, monthsLeft: monthsLeft(s),
  cancelAtEnd: !!s.cancelAtEnd, endsAt: s.endsAt, renewsAt: s.renewsAt, ...extras(s),
});

/* ================= endpoints ================= */
export function handleConfig(env: Partial<Env>) {
  const enabled = !!(env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET && env.OPENROUTER_MANAGEMENT_KEY && env.KEY_ENCRYPTION_SECRET);
  return { enabled, keyId: enabled ? env.RAZORPAY_KEY_ID : undefined,
    packages: visibleTiers().map(id => { const t = tier(id); return { id, name: t.name, credits: t.credits, storageGb: t.storageGb ?? 5, description: t.description, featured: !!t.featured, comingSoon: !!t.comingSoon, prices: t.prices }; }),
    topups: Object.entries(TOPUPS).map(([id, t]) => ({ id, credits: t.credits, prices: t.prices })) };
}

/** 1. Start a subscription. Returns the Razorpay subscription id for Checkout. userId links it to an account;
    accountEmail (the signed-in account's email) is always the billing email — an email typed in the request is ignored. */
export async function handleSubscribe(d: Deps, body: unknown, ip = "", userId?: string, accountEmail?: string) {
  await rateLimit(d, ip, "subscribe", 20);
  const b = (body || {}) as Record<string, unknown>;
  const packageId = b.packageId, currency = b.currency ?? "INR", name = clean(b.name, 80), email = (accountEmail || clean(b.email, 254)).toLowerCase(), phone = clean(b.phone, 16).replace(/[\s-]/g, "");
  if (!isTier(packageId) || tier(packageId).hidden) throw new HttpError(400, "Choose a package.");
  if (tier(packageId).comingSoon) throw new HttpError(400, "This plan is coming soon — choose another plan for now.");
  if (!isCurrency(currency)) throw new HttpError(400, "That currency isn't supported. Choose another currency on the Plans page.");
  if (!name || !EMAIL.test(email)) throw new HttpError(400, "Enter your name and a valid email.");
  if (!PHONE.test(phone)) throw new HttpError(400, "Enter a valid mobile number.");
  const replaces = clean(b.replaces, 40) || undefined;
  if (userId) { // one renewing plan per account: a second one would charge them twice every month — unless it's a switch away from it
    const current = await renewingPlanOf(d, userId);
    if (current && current.subscriptionId !== replaces) throw new HttpError(409, `You already have an active ${tier(current.packageId).name} plan. To switch, use "Switch" on the Plans page or cancel it in Settings first.`);
    if (replaces && !current) throw new HttpError(409, "The plan you're switching from isn't active any more. Choose a plan to buy instead.");
  } else if (replaces) throw new HttpError(401, "Please sign in first.");
  const planId = await ensureRzpPlan(d, packageId, currency);
  const subscriptionId = await rzpCreateSubscription(d, planId, { packageId, currency, email, app: "perri" });
  const price = tier(packageId).prices[currency];
  const rec: SubRecord = { subscriptionId, packageId, currency, price, name, email, phone, userId, status: "created", createdAt: now(d), updatedAt: now(d), periodsPaid: 0, payments: [], capUsd: tierUsd(packageId), extraScale: 2, ...(replaces ? { replaces } : {}) };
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
  if (!s.payments.includes(paymentId)) {
    s = { ...s, payments: [...s.payments, paymentId].slice(-50), periodsPaid: Math.max(1, s.periodsPaid), status: "active" }; await saveSub(d, s);
    const first = s; await record(d, r => r.payment(paymentRow(d, first, paymentId, "first")));
  }
  s = await ensureKey(d, s);
  await finishSwitch(d, s);
  await referralRewards(d, s); await endTrial(d, s);
  s = (await loadSub(d, s.subscriptionId)) || s; // may now carry referral bonus credits
  return customerView(d, s);
}

/** A paid monthly charge (from the webhook, or found later by syncSubscription). Counted once per payment id:
    the first one turns the plan on; each later one starts a new month with a fresh allowance (no rollover). */
async function applyCharge(d: Deps, s: SubRecord, paymentId: string, o: { amount?: number; currency?: string; currentEnd?: number; paidAt?: number } = {}) {
  const renewsAt = typeof o.currentEnd === "number" && o.currentEnd > 0 ? { renewsAt: o.currentEnd * 1000 } : {}; // seconds: when this paid month ends
  if (paymentId && s.payments.includes(paymentId)) { // already counted (e.g. the first payment, handled at activation)
    if (renewsAt.renewsAt && renewsAt.renewsAt !== s.renewsAt) { s = { ...s, ...renewsAt }; await saveSub(d, s); }
    if (!s.keyHash) s = await ensureKey(d, s);
    await finishSwitch(d, s); // a second chance if it didn't complete at activation
    await referralRewards(d, s); await endTrial(d, s);
    return { s, duplicate: true, renewal: false };
  }
  const renewal = s.periodsPaid >= 1;
  s = { ...s, ...renewsAt, status: "active", periodsPaid: s.periodsPaid + 1, payments: [...s.payments, paymentId].slice(-50), ...(renewal ? { bonusCredits: 0, topupCredits: 0, extraScale: 2 as const } : {}) }; // a new month: last month's bonus and top-ups expire
  await saveSub(d, s);
  const charged = s;
  if (paymentId) await record(d, r => r.payment({ ...paymentRow(d, charged, paymentId, renewal ? "renewal" : "first", o.amount, o.currency), ...(o.paidAt ? { paidAt: new Date(o.paidAt) } : {}) }));
  s = await ensureKey(d, s);
  if (renewal) { // fresh allowance for the new month, no rollover: new limit = what's used so far + this month's allowance
    const k = await orGetKey(d, s.keyHash!);
    await orUpdateKey(d, s.keyHash!, { limit: Math.round((k.usage + subUsd(s)) * 1e6) / 1e6, disabled: false });
    s = { ...s, periodStartUsage: k.usage }; await saveSub(d, s); // this month's AI cost is counted from here (admin panel)
  } else { await orUpdateKey(d, s.keyHash!, { disabled: false }); await finishSwitch(d, s); await referralRewards(d, s); await endTrial(d, s); }
  return { s, duplicate: false, renewal };
}

/** Razorpay's statuses that end access (from webhooks or a sync). */
const ENDED: Partial<Record<string, SubStatus>> = { halted: "halted", cancelled: "cancelled", completed: "completed", paused: "paused" };

/** Bring one subscription in line with Razorpay, for webhooks that never arrived: record paid charges we missed
    (each gives its month's credits, once) and take Razorpay's status — an ended plan's key is switched off. */
export async function syncSubscription(d: Deps, s: SubRecord) {
  const from = { status: s.status, periodsPaid: s.periodsPaid };
  const sub = await rzpGet(d, `/subscriptions/${encodeURIComponent(s.subscriptionId)}`);
  const inv = await rzpGet(d, `/invoices?subscription_id=${encodeURIComponent(s.subscriptionId)}&count=100`);
  const items = (Array.isArray(inv.items) ? inv.items : []) as { payment_id?: string; status?: string; amount_paid?: number; currency?: string; paid_at?: number }[];
  const paid = items.filter(i => i.status === "paid" && i.payment_id && !s.payments.includes(i.payment_id)).sort((a, b) => (a.paid_at || 0) - (b.paid_at || 0));
  for (const i of paid) {
    s = (await applyCharge(d, s, i.payment_id!, { amount: typeof i.amount_paid === "number" ? i.amount_paid / 100 : undefined, currency: i.currency, paidAt: i.paid_at ? i.paid_at * 1000 : undefined })).s;
  }
  const status = String(sub.status || ""), end = Number(sub.current_end), ended = Number(sub.ended_at);
  const patch: Partial<SubRecord> = {};
  if (end > 0 && end * 1000 !== s.renewsAt) patch.renewsAt = end * 1000;
  const to = ENDED[status];
  if (to && s.status !== to) { patch.status = to; if (ended > 0 && !s.endsAt) patch.endsAt = ended * 1000; }
  if (status === "active" && s.status !== "active" && s.periodsPaid >= 1) patch.status = "active";
  if (Object.keys(patch).length) { s = { ...s, ...patch }; await saveSub(d, s); }
  if (s.keyHash && (to || patch.status === "active")) await orUpdateKey(d, s.keyHash, { disabled: !!to });
  return { subscriptionId: s.subscriptionId, razorpay: status, from, to: { status: s.status, periodsPaid: s.periodsPaid }, newPayments: paid.length };
}

/** Sync every subscription that isn't finished yet (the reporting records list them). One at a time, errors skipped. */
export async function syncAllSubscriptions(d: Deps, all = false) {
  const rows = (await d.records?.adminSnapshot())?.subs || [];
  const open = new Set<SubStatus>(["created", "active", "paused", "halted"]);
  const results: Awaited<ReturnType<typeof syncSubscription>>[] = []; let failed = 0;
  for (const row of rows) {
    if (!all && !open.has(row.status)) continue;
    const s = await loadSub(d, row._id); if (!s || (!all && !open.has(s.status))) continue;
    try { results.push(await syncSubscription(d, s)); }
    catch (e) { failed++; console.error(`[perri] Razorpay sync of ${row._id} failed:`, (e as Error).message); }
  }
  return { checked: results.length, failed, changed: results.filter(r => r.newPayments || r.from.status !== r.to.status) };
}

/** Run the sync shortly after start, then every 6 hours: webhooks stay the fast path, this catches what they miss. */
export function startRazorpaySync(d: Deps) {
  if (!d.env.RAZORPAY_KEY_ID || !d.env.RAZORPAY_KEY_SECRET || !d.records) return;
  let running = false;
  const tick = async () => {
    if (running) return; running = true;
    try { const r = await syncAllSubscriptions(d); if (r.changed.length) console.log("[perri] Razorpay sync updated:", r.changed.map(c => `${c.subscriptionId} ${c.from.status}→${c.to.status} +${c.newPayments}`).join(", ")); }
    catch (e) { console.error("[perri] Razorpay sync failed:", (e as Error).message); } finally { running = false; }
  };
  setTimeout(tick, 60_000).unref(); setInterval(tick, 6 * 3600_000).unref();
}

let lastBadSignatureLog = -Infinity;
/** 4. Razorpay webhooks: renewals refresh the allowance, failed/cancelled subscriptions disable the key. */
export async function handleWebhook(d: Deps, rawBody: string, signature: string) {
  if (!d.env.RAZORPAY_WEBHOOK_SECRET) { // not set up yet: say so clearly; Razorpay retries later, so nothing is lost
    console.error("[perri] RAZORPAY_WEBHOOK_SECRET is not set — add it in your host's environment settings (see SETUP.md step 7).");
    throw new HttpError(503, "Webhook isn't configured yet.");
  }
  if (!safeEqualHex(hmacHex(d.env.RAZORPAY_WEBHOOK_SECRET, rawBody), signature || "")) {
    // say so in the logs (at most once a minute): a wrong secret otherwise drops every webhook without a trace
    if (now(d) - lastBadSignatureLog >= 60_000) {
      lastBadSignatureLog = now(d);
      let event = ""; try { event = String((JSON.parse(rawBody) as { event?: unknown }).event || "").slice(0, 60); } catch { /* not JSON */ }
      console.warn("[perri] Razorpay webhook rejected: bad signature — RAZORPAY_WEBHOOK_SECRET doesn't match the secret in Razorpay → Webhooks", { event, length: rawBody.length, signed: !!signature });
    }
    throw new HttpError(400, "Invalid signature");
  }
  const evt = JSON.parse(rawBody) as { event?: string; payload?: { subscription?: { entity?: { id?: string; status?: string; current_end?: number } }; payment?: { entity?: { id?: string; amount?: number; currency?: string } }; order?: { entity?: { id?: string } } } };
  if (evt.event === "order.paid") { // a one-time top-up (also credited at checkout — whichever arrives first wins, once)
    const orderId = evt.payload?.order?.entity?.id, paymentId = evt.payload?.payment?.entity?.id;
    if (!orderId || !paymentId) return { ok: true, ignored: "order without payment" };
    return { ok: true, topup: await creditTopup(d, orderId, paymentId) };
  }
  const subId = evt.payload?.subscription?.entity?.id; if (!subId) return { ok: true, ignored: "no subscription" };
  let s = await loadSub(d, subId); if (!s) return { ok: true, ignored: "unknown subscription" };
  const event = evt.event || "";
  if (event === "subscription.charged") {
    const pay = evt.payload?.payment?.entity;
    const r = await applyCharge(d, s, pay?.id || "", { amount: typeof pay?.amount === "number" ? pay.amount / 100 : undefined, currency: pay?.currency, currentEnd: evt.payload?.subscription?.entity?.current_end });
    return r.duplicate ? { ok: true, duplicate: true } : { ok: true, renewal: r.renewal };
  }
  const disable: Record<string, SubStatus> = { "subscription.halted": "halted", "subscription.cancelled": "cancelled", "subscription.completed": "completed", "subscription.paused": "paused" };
  if (disable[event]) { s = { ...s, status: disable[event] }; await saveSub(d, s); if (s.keyHash) await orUpdateKey(d, s.keyHash, { disabled: true }); return { ok: true, disabled: true }; }
  if (event === "subscription.activated" || event === "subscription.resumed") {
    if (s.periodsPaid >= 1) { s = { ...s, status: "active" }; await saveSub(d, s); if (s.keyHash) await orUpdateKey(d, s.keyHash, { disabled: false }); }
    return { ok: true, enabled: s.status === "active" };
  }
  return { ok: true, ignored: event };
}

/** Use a plan on this device: email + subscription id from the Razorpay receipt. The plan's key is only handed to its
    owner — the signed-in account it was bought with (or, for plans bought before accounts, the account with the same email). */
export async function handleRestore(d: Deps, body: unknown, ip = "", user?: { id: string; email: string } | null) {
  if (!user) throw new HttpError(401, "Please sign in first.");
  await rateLimit(d, ip, "restore", 10);
  const b = (body || {}) as Record<string, unknown>;
  const email = clean(b.email, 254).toLowerCase(), subscriptionId = clean(b.subscriptionId, 40);
  const generic = new HttpError(404, "No active plan matches that email and subscription ID.");
  if (!EMAIL.test(email) || !RZP_ID.test(subscriptionId)) throw generic;
  const s = await loadSub(d, subscriptionId);
  if (!s || s.email !== email || !s.keyHash || s.periodsPaid < 1) throw generic;
  if (s.userId ? s.userId !== user.id : s.email !== user.email.trim().toLowerCase()) throw generic; // someone else's plan: same answer as "not found"
  return customerView(d, s);
}

/** Plan status for the app (active / halted / cancelled). Requires the private token given at activation. */
export async function handleStatus(d: Deps, body: unknown) {
  const b = (body || {}) as Record<string, unknown>; const subscriptionId = clean(b.subscriptionId, 40), token = clean(b.token, 64);
  const s = RZP_ID.test(subscriptionId) ? await loadSub(d, subscriptionId) : null;
  if (!s || !s.token || !safeEqualHex(s.token, token)) throw new HttpError(404, "Not found");
  return { status: s.status, packageId: s.packageId, packageName: tier(s.packageId).name, credits: subCredits(s), monthsLeft: monthsLeft(s), cancelAtEnd: !!s.cancelAtEnd, endsAt: s.endsAt, renewsAt: s.renewsAt, ...extras(s) };
}

/** A user's paid subscriptions (newest last). */
async function paidSubsOf(d: Deps, userId: string) {
  const ids = (await d.store.get<string[]>(userSubsKey(userId))) || [];
  return (await Promise.all(ids.map(id => loadSub(d, id)))).filter((s): s is SubRecord => !!s && s.userId === userId && s.periodsPaid >= 1);
}
/** The active plan that will renew next month (a cancelled one runs out on its own and doesn't count). */
const renewingPlanOf = async (d: Deps, userId: string) => (await paidSubsOf(d, userId)).find(s => s.status === "active" && !s.cancelAtEnd) || null;
/** The plan a user is using right now (the renewing one first), with its key — where bonus credits go. */
export async function activeSubOf(d: Deps, userId: string) {
  const subs = (await paidSubsOf(d, userId)).filter(s => s.status === "active" && !!s.keyHash).reverse();
  return subs.find(s => !s.cancelAtEnd) || subs[0] || null;
}

/** The plan to hand a logged-in user on any device: an active paid one first, otherwise their latest paid one. */
export async function planForUser(d: Deps, userId: string) {
  const subs = (await paidSubsOf(d, userId)).filter(s => !!s.keyHash).reverse(); // newest first
  const best = subs.find(s => s.status === "active" && !s.cancelAtEnd) || subs.find(s => s.status === "active") || subs.sort((a, b) => b.updatedAt - a.updatedAt)[0];
  return best ? customerView(d, best) : null;
}

/** Cancel from inside Perri: no more renewals, the plan keeps working until the end of the month already paid for. */
export async function handleCancel(d: Deps, userId: string, body: unknown) {
  const subscriptionId = clean((body as Record<string, unknown> | null)?.subscriptionId, 40);
  const s = RZP_ID.test(subscriptionId) ? await loadSub(d, subscriptionId) : null;
  if (!s || s.userId !== userId) throw new HttpError(404, "We couldn't find this plan on your account.");
  if (s.status !== "active" || s.periodsPaid < 1) throw new HttpError(409, "This plan isn't active, so there's nothing to cancel.");
  return customerView(d, await cancelAtCycleEnd(d, s));
}

/** Stop renewals at Razorpay; the plan runs until the end of the month already paid for. Safe to call twice. */
export async function cancelAtCycleEnd(d: Deps, s: SubRecord): Promise<SubRecord> {
  if (s.cancelAtEnd) return s;
  const sub = await rzpCall(d, `/subscriptions/${s.subscriptionId}/cancel`, { cancel_at_cycle_end: 1 });
  const end = typeof sub.current_end === "number" ? sub.current_end * 1000 : typeof sub.end_at === "number" ? sub.end_at * 1000 : undefined;
  const updated: SubRecord = { ...s, cancelAtEnd: true, ...(end ? { endsAt: end } : {}) };
  await saveSub(d, updated);
  return updated;
}

/** A switch is paid for: only now does the old plan stop renewing. Runs at activation and again on the charge webhook. */
async function finishSwitch(d: Deps, s: SubRecord) {
  if (!s.replaces || s.periodsPaid < 1) return;
  const old = await loadSub(d, s.replaces);
  if (!old || old.userId !== s.userId || old.status !== "active" || old.cancelAtEnd) return;
  try { await cancelAtCycleEnd(d, old); }
  catch (e) { console.error(`[perri] Switch ${old.subscriptionId} → ${s.subscriptionId}: couldn't stop the old plan renewing yet (will retry on the next webhook):`, (e as Error).message); }
}

/** Add credits to a plan's current month (referral bonus or a top-up): raise its key's limit and note them for the credits display.
    Renewal resets the limit to usage + the plan's allowance, so these expire with the month. */
export async function addExtraCredits(d: Deps, sub: SubRecord, credits: number, kind: "bonus" | "topup") {
  const s = (await loadSub(d, sub.subscriptionId)) || sub; if (!s.keyHash) return s;
  const k = await orGetKey(d, s.keyHash);
  await orUpdateKey(d, s.keyHash, { limit: Math.round(((k.limit ?? 0) + credits * USD_PER_CREDIT) * 1e6) / 1e6, disabled: false });
  const cur = extras(s); // count on today's scale from here on
  const updated: SubRecord = { ...s, ...cur, extraScale: 2, ...(kind === "bonus" ? { bonusCredits: cur.bonusCredits + credits } : { topupCredits: cur.topupCredits + credits }) };
  await saveSub(d, updated);
  return updated;
}

/* ---------- shared HTTP wrapper ---------- */
export async function respond(fn: () => Promise<unknown>) {
  try { return Response.json(await fn(), { headers: { "Cache-Control": "no-store" } }); }
  catch (e) {
    const err = e as HttpError; const status = err instanceof HttpError ? err.status : 500;
    if (status >= 500) console.error("[perri]", err);
    return Response.json({ error: status >= 500 && !(err instanceof HttpError) ? "Something went wrong. Please try again." : err.message }, { status, headers: { "Cache-Control": "no-store", ...(err instanceof HttpError && err.retryAfter ? { "Retry-After": String(err.retryAfter) } : {}) } });
  }
}
