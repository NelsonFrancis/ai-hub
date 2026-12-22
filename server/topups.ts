/* One-time credit top-ups: a customer with an active plan buys a pack (Razorpay Order, UPI or card, no mandate);
   the credits are added to this month's allowance and expire at the next renewal, like plan and bonus credits.
   Credited when checkout reports success or when Razorpay's order.paid webhook arrives — once, whichever is first. */
import { HttpError, hmacHex, safeEqualHex, record, rateLimit, addExtraCredits, activeSubOf, loadSub, type Deps } from "./core";
import { TOPUPS, isTopup, isCurrency, fromLegacyCredits, type Currency, type TopupId } from "./pricing";

interface TopupRecord { orderId: string; userId: string; subscriptionId: string; packId: TopupId; credits: number; currency: Currency; price: number; createdAt: number; paymentId?: string; creditedAt?: number;
  /** 2 = credits on the Dec 2026 scale; older orders counted the old ≈ token credits */ scale?: 2 }
/** An order's credits on today's scale. */
const creditsOf = (rec: TopupRecord) => (rec.scale === 2 ? rec.credits : fromLegacyCredits(rec.credits));
const K = { order: (id: string) => "topup:" + id, done: (id: string) => "topupdone:" + id };
const RZP_ID = /^[A-Za-z0-9_]{6,40}$/;
const now = (d: Deps) => (d.now ? d.now() : Date.now());
const clean = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

async function rzpOrder(d: Deps, body: unknown) {
  const auth = Buffer.from(d.env.RAZORPAY_KEY_ID + ":" + d.env.RAZORPAY_KEY_SECRET).toString("base64");
  const r = await d.fetch("https://api.razorpay.com/v1/orders", { method: "POST", headers: { Authorization: "Basic " + auth, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.id) throw new HttpError(502, "Razorpay error: " + (j?.error?.description || r.status));
  return j.id as string;
}

/** Step 1: create the Razorpay order for a pack. Only for someone whose plan is active. */
export async function handleTopupOrder(d: Deps, userId: string, body: unknown, ip = "") {
  await rateLimit(d, ip, "topup", 30);
  const b = (body || {}) as Record<string, unknown>;
  const packId = b.packId, currency = b.currency ?? "INR";
  if (!isTopup(packId)) throw new HttpError(400, "Choose a top-up pack.");
  if (!isCurrency(currency)) throw new HttpError(400, "That currency isn't supported.");
  const sub = await activeSubOf(d, userId);
  if (!sub) throw new HttpError(409, "Top-ups are for active plans — choose a plan first.");
  const pack = TOPUPS[packId], price = pack.prices[currency];
  const orderId = await rzpOrder(d, { amount: Math.round(price * 100), currency, receipt: `topup_${now(d)}`.slice(0, 40), payment_capture: 1,
    notes: { app: "perri", kind: "topup", pack: packId, userId, subscriptionId: sub.subscriptionId } });
  const rec: TopupRecord = { orderId, userId, subscriptionId: sub.subscriptionId, packId, credits: pack.credits, currency, price, createdAt: now(d), scale: 2 };
  await d.store.set(K.order(orderId), rec);
  return { orderId, keyId: d.env.RAZORPAY_KEY_ID, amount: price, currency, credits: pack.credits };
}

/** Step 2 (checkout succeeded): check Razorpay's signature, then credit. */
export async function handleTopupVerify(d: Deps, userId: string, body: unknown) {
  const b = (body || {}) as Record<string, unknown>;
  const orderId = clean(b.orderId, 40), paymentId = clean(b.paymentId, 40), signature = clean(b.signature, 128);
  if (!RZP_ID.test(orderId) || !RZP_ID.test(paymentId)) throw new HttpError(400, "Invalid payment details.");
  const rec = await d.store.get<TopupRecord>(K.order(orderId));
  if (!rec || rec.userId !== userId) throw new HttpError(404, "We couldn't find this top-up.");
  if (!safeEqualHex(hmacHex(d.env.RAZORPAY_KEY_SECRET, orderId + "|" + paymentId), signature)) throw new HttpError(400, "Payment verification failed.");
  const credited = await creditTopup(d, orderId, paymentId);
  const sub = await loadSub(d, credited?.subscriptionId || rec.subscriptionId);
  return { credits: creditsOf(rec), topupCredits: sub ? (sub.extraScale === 2 ? sub.topupCredits || 0 : fromLegacyCredits(sub.topupCredits || 0)) : 0, subscriptionId: sub?.subscriptionId };
}

/** Add the pack's credits — once per order, however many times we're told it was paid. */
export async function creditTopup(d: Deps, orderId: string, paymentId: string) {
  const rec = await d.store.get<TopupRecord>(K.order(orderId)); if (!rec) return null; // not one of our top-ups
  if (!(await d.store.set(K.done(orderId), { at: now(d), paymentId }, { onlyIfNew: true }))) return { subscriptionId: rec.subscriptionId, duplicate: true };
  const original = await loadSub(d, rec.subscriptionId);
  const target = original && original.status === "active" && original.keyHash ? original : await activeSubOf(d, rec.userId); // plan ended meanwhile → their current one
  if (!target) { console.error(`[perri] Top-up ${orderId} paid but ${rec.userId} has no active plan — refund or credit it by hand.`); return null; }
  await addExtraCredits(d, target, creditsOf(rec), "topup");
  await d.store.set(K.order(orderId), { ...rec, paymentId, creditedAt: now(d), subscriptionId: target.subscriptionId });
  await record(d, r => r.payment({ _id: paymentId, subscriptionId: target.subscriptionId, userId: rec.userId, email: target.email, packageId: target.packageId,
    amount: rec.price, currency: rec.currency, kind: "topup", orderId, credits: creditsOf(rec), paidAt: new Date(now(d)) }));
  return { subscriptionId: target.subscriptionId };
}
