/* Client side of paid plans: Razorpay Checkout → server activation → capped key stored automatically. */
import { store, ui, emit, save, toast } from "./state";
import { confirmAsk } from "./ask";
import type { Plan } from "../types";
import { TIERS, CURRENCIES, USD_PER_CREDIT, isCurrency, visibleTiers, type Currency, type Tier } from "../../server/pricing";

export interface PackageInfo { id: string; name: string; credits: number; storageGb?: number; description: string; featured: boolean; comingSoon?: boolean; prices: Record<Currency, number> }
export interface TopupInfo { id: string; credits: number; prices: Record<Currency, number> }
export interface BillingConfig { enabled: boolean; keyId?: string; packages: PackageInfo[]; topups?: TopupInfo[]; auth?: { google: string | null; email: boolean }; unreachable?: boolean; attempts?: number }

/* ---------- packages & currency ---------- */
/** The server's list when it has one, otherwise the built-in price list (so the Plans page works offline too). */
export function packages(): PackageInfo[] {
  if (ui.billing?.packages?.length) return ui.billing.packages;
  return visibleTiers().map(id => { const t = TIERS[id] as Tier; return { id, name: t.name, credits: t.credits, storageGb: t.storageGb ?? 5, description: t.description, featured: !!t.featured, comingSoon: !!t.comingSoon, prices: t.prices }; });
}
export const isComingSoon = (id: string) => !!packages().find(p => p.id === id)?.comingSoon;
export { CURRENCIES };
const EURO = "DE FR IT ES NL BE AT IE PT FI GR LU SK SI EE LV LT MT CY HR".split(" ");
const BY_REGION: Record<string, Currency> = { IN: "INR", US: "USD", GB: "GBP", AE: "AED", SG: "SGD", AU: "AUD", CA: "CAD", ...Object.fromEntries(EURO.map(c => [c, "EUR" as Currency])) };
const EURO_CITIES = /^Europe\/(Berlin|Paris|Madrid|Rome|Amsterdam|Brussels|Vienna|Dublin|Lisbon|Helsinki|Athens|Luxembourg|Bratislava|Ljubljana|Tallinn|Riga|Vilnius|Malta|Nicosia|Zagreb)$/;
/** Best guess of the visitor's currency: time zone first (where they are), then browser language. Anything else pays in USD. */
export function detectCurrency(): Currency {
  const tz = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ""; } catch { return ""; } })();
  if (/^Asia\/(Kolkata|Calcutta)$/.test(tz)) return "INR";
  if (tz === "Europe/London") return "GBP";
  if (tz === "Asia/Dubai") return "AED";
  if (tz === "Asia/Singapore") return "SGD";
  if (tz.startsWith("Australia/")) return "AUD";
  if (/^America\/(Toronto|Vancouver|Edmonton|Winnipeg|Halifax|St_Johns|Regina|Montreal)$/.test(tz)) return "CAD";
  if (EURO_CITIES.test(tz)) return "EUR";
  for (const lang of navigator.languages || [navigator.language]) { const region = (lang || "").split("-")[1]?.toUpperCase(); if (region && BY_REGION[region]) return BY_REGION[region]; }
  return "USD";
}
/** The currency shown on the Plans page: the visitor's own choice, else the detected one. */
export const currentCurrency = (): Currency => (isCurrency(store.S.currency) ? store.S.currency : detectCurrency());
export function setCurrency(c: string) { if (isCurrency(c)) { store.S.currency = c; save(); emit(); } }
export const fmtPrice = (amount: number, c: Currency) =>
  new Intl.NumberFormat(c === "INR" ? "en-IN" : navigator.language || "en-US", { style: "currency", currency: c, maximumFractionDigits: amount % 1 ? 2 : 0 }).format(amount);
export const hosted = () => /^https?:/.test(location.protocol);

export class ApiError extends Error { constructor(public status: number, msg: string) { super(msg); } }
/** JSON call to our own server. GET without a body, POST (or `method`) with one. */
export async function api<T>(path: string, body?: unknown, method = "POST"): Promise<T> {
  const r = await fetch(path, body === undefined ? { cache: "no-store" } : { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), cache: "no-store" });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(r.status, j.error || `Request failed (${r.status})`);
  return j as T;
}

/* If the server can't be reached (it may be restarting, or waking up on Render's free tier), keep trying quietly:
   after 1, 2, 4, 8, 15 s, then every 30 s. The app updates by itself when it answers. */
const RETRY_MS = [1000, 2000, 4000, 8000, 15000], RETRY_LATER_MS = 30000;
let retryTimer: ReturnType<typeof setTimeout> | undefined, attempts = 0, loading = false;
const reconnectListeners = new Set<() => void>();
/** Run `fn` once the server answers again after being unreachable (e.g. to re-check who's signed in). */
export const onServerBack = (fn: () => void) => { reconnectListeners.add(fn); };

/** Ask the server whether purchases are switched on. Without a server (opened as a file) plans stay a preview. */
export async function loadBilling() {
  if (!hosted()) { ui.billing = { enabled: false, packages: [] }; emit(); return; }
  if (loading) return; loading = true; clearTimeout(retryTimer);
  const wasDown = !!ui.billing?.unreachable;
  try {
    ui.billing = await api<BillingConfig>("/api/config"); attempts = 0;
    if (wasDown) { const fns = [...reconnectListeners]; reconnectListeners.clear(); fns.forEach(f => f()); }
  } catch {
    attempts++; ui.billing = { enabled: false, packages: [], unreachable: true, attempts };
    retryTimer = setTimeout(loadBilling, RETRY_MS[attempts - 1] ?? RETRY_LATER_MS);
  } finally { loading = false; }
  emit();
}
/** Retry straight away when it's likely to work now (back online, tab shown again). */
const retryNowIfDown = () => { if (ui.billing?.unreachable && !document.hidden) loadBilling(); };
addEventListener("online", retryNowIfDown);
document.addEventListener("visibilitychange", retryNowIfDown);

/* ---------- Razorpay Checkout (loaded only when someone buys) ---------- */
interface RzpResponse { razorpay_payment_id: string; razorpay_subscription_id?: string; razorpay_order_id?: string; razorpay_signature: string }
interface RzpInstance { open(): void; on(ev: string, fn: (r: { error?: { description?: string } }) => void): void }
type RzpCtor = new (opts: Record<string, unknown>) => RzpInstance;
let checkoutLoading: Promise<RzpCtor> | null = null;
function loadCheckout(): Promise<RzpCtor> {
  const w = window as unknown as { Razorpay?: RzpCtor };
  if (w.Razorpay) return Promise.resolve(w.Razorpay);
  checkoutLoading ||= new Promise((res, rej) => {
    const s = document.createElement("script"); s.src = "https://checkout.razorpay.com/v1/checkout.js"; s.async = true;
    s.onload = () => w.Razorpay ? res(w.Razorpay) : rej(new Error("Checkout failed to load"));
    s.onerror = () => { checkoutLoading = null; rej(new Error("Couldn't load the payment window. Check your connection.")); };
    document.head.appendChild(s);
  });
  return checkoutLoading;
}

export interface ActivateResult { token: string; key: string; packageId: string; packageName: string; credits: number; subscriptionId: string; email: string; status: string; monthsLeft?: number; cancelAtEnd?: boolean; endsAt?: number; renewsAt?: number; bonusCredits?: number; topupCredits?: number }
/** Store a plan (and its capped key) on this device. Without a message it updates quietly, e.g. at start-up. */
export function applyPlan(r: ActivateResult, message?: string) {
  const same = store.S.plan?.subscriptionId === r.subscriptionId && store.S.plan.status === r.status && store.S.apiKey === r.key;
  store.S.plan = { packageId: r.packageId, packageName: r.packageName, credits: r.credits, subscriptionId: r.subscriptionId, token: r.token, email: r.email, status: r.status as Plan["status"], monthsLeft: r.monthsLeft, cancelAtEnd: r.cancelAtEnd, endsAt: r.endsAt, renewsAt: r.renewsAt, bonusCredits: r.bonusCredits, topupCredits: r.topupCredits };
  store.S.apiKey = r.key; if (!same) store.S.offline = false;
  store.S.trialKey = ""; ui.trial = null; // a plan replaces the free trial
  if (message) { ui.dlg.buy = undefined; ui.dlg.restore = undefined; ui.buying = false; }
  save(); emit(); if (message) toast(message); refreshCredits();
}

/** replaces: switching plans — that subscription stops renewing only once this payment succeeds (the server does it). */
export async function buy(packageId: string, name: string, email: string, phone: string, currency: Currency = currentCurrency(), replaces?: string) {
  const cfg = ui.billing; if (!cfg?.enabled) { toast("Purchases aren't available yet."); return; }
  if (isComingSoon(packageId)) { ui.dlg.buy = undefined; emit(); toast("This plan is coming soon — choose another plan for now."); return; }
  if (!ui.account.user) { ui.dlg.buy = undefined; ui.dlg.login = { then: packageId }; emit(); return; }
  if (planRenews() && !replaces) { ui.dlg.buy = undefined; emit(); toast(ONE_PLAN); return; }
  const from = replaces ? store.S.plan?.packageName : undefined;
  ui.buying = true; emit();
  try {
    const sub = await api<{ subscriptionId: string; keyId: string; packageName: string; price: number; currency: Currency }>("/api/subscribe", { packageId, name, email, phone, currency, ...(replaces ? { replaces } : {}) });
    const Razorpay = await loadCheckout();
    const rzp = new Razorpay({
      key: sub.keyId, subscription_id: sub.subscriptionId, name: "Perri", image: new URL("logo.png", location.href).href, description: `${sub.packageName} plan · ${fmtPrice(sub.price, sub.currency)}/month`,
      prefill: { name, email: ui.account.user?.email || email, contact: phone }, theme: { color: getComputedStyle(document.documentElement).getPropertyValue("--accent-fill").trim() || "#0E62F7" },
      modal: { ondismiss: () => { ui.buying = false; ui.dlg.buy = { packageId, replaces }; emit(); } }, // closed without paying: bring the form back (nothing was cancelled)
      handler: async (resp: RzpResponse) => {
        try {
          const r = await api<ActivateResult>("/api/activate", { subscriptionId: sub.subscriptionId, paymentId: resp.razorpay_payment_id, signature: resp.razorpay_signature });
          applyPlan(r, from ? `${r.packageName} plan active — your ${from} plan won't renew. Start chatting!` : `${r.packageName} plan active — ${r.credits.toLocaleString("en-IN")} credits ready. Start chatting!`);
        } catch (e) { ui.buying = false; emit(); toast((e as Error).message + " Your payment is safe — use “Restore purchase” in a minute."); }
      },
    });
    rzp.on("payment.failed", ev => { ui.buying = false; emit(); toast("Payment failed: " + (ev.error?.description || "please try again.")); });
    ui.dlg.buy = undefined; emit(); // hand over to Razorpay's window
    rzp.open();
  } catch (e) {
    ui.buying = false;
    if (e instanceof ApiError && e.status === 401) { ui.account.user = null; ui.dlg.buy = undefined; ui.dlg.login = { then: packageId }; } // session expired
    if (e instanceof ApiError && e.status === 409) { ui.dlg.buy = undefined; void import("./account").then(m => m.loadAccount()); } // they already have a plan (maybe bought on another device): load it
    emit(); toast((e as Error).message);
  }
}

/* ---------- one-time credit top-ups (for an active plan; added to this month, expire at renewal) ---------- */
export const topupPacks = (): TopupInfo[] => ui.billing?.topups || [];
export async function buyTopup(packId: string, currency: Currency = currentCurrency()) {
  if (!ui.billing?.enabled) { toast("Purchases aren't available yet."); return; }
  if (!ui.account.user) { ui.dlg.login = {}; emit(); return; }
  if (!planActive()) { toast("Top-ups are for active plans — choose a plan first."); return; }
  ui.topupBusy = packId; emit();
  try {
    const o = await api<{ orderId: string; keyId: string; amount: number; currency: Currency; credits: number }>("/api/topup/order", { packId, currency });
    const Razorpay = await loadCheckout();
    const credits = o.credits.toLocaleString("en-IN");
    const rzp = new Razorpay({
      key: o.keyId, order_id: o.orderId, amount: Math.round(o.amount * 100), currency: o.currency, name: "Perri", image: new URL("logo.png", location.href).href,
      description: `${credits} credits top-up · ${fmtPrice(o.amount, o.currency)}`,
      prefill: { name: ui.account.user?.name || "", email: ui.account.user?.email || "" }, theme: { color: getComputedStyle(document.documentElement).getPropertyValue("--accent-fill").trim() || "#0E62F7" },
      modal: { ondismiss: () => { ui.topupBusy = undefined; emit(); } },
      handler: async (resp: RzpResponse) => {
        try {
          const r = await api<{ credits: number; topupCredits: number; subscriptionId?: string }>("/api/topup/verify", { orderId: resp.razorpay_order_id || o.orderId, paymentId: resp.razorpay_payment_id, signature: resp.razorpay_signature });
          const p = store.S.plan; if (p && (!r.subscriptionId || r.subscriptionId === p.subscriptionId)) p.topupCredits = r.topupCredits;
          ui.topupBusy = undefined; save(); emit(); refreshCredits(); toast(`${credits} credits added — they count toward this month.`);
        } catch (e) { ui.topupBusy = undefined; emit(); toast((e as Error).message + " Your payment is safe — the credits will appear in a minute."); refreshPlanStatus(); }
      },
    });
    rzp.on("payment.failed", ev => { ui.topupBusy = undefined; emit(); toast("Payment failed: " + (ev.error?.description || "please try again.")); });
    rzp.open();
  } catch (e) { ui.topupBusy = undefined; emit(); toast((e as Error).message); }
}

export async function restore(email: string, subscriptionId: string) {
  try { const r = await api<ActivateResult>("/api/restore", { email, subscriptionId }); applyPlan(r, `${r.packageName} plan restored on this device.`); }
  catch (e) { toast((e as Error).message); }
}

/** Credits left, read straight from the customer's capped key (dollars left ÷ dollars per credit). */
export async function refreshCredits() {
  const p = store.S.plan; if (!p || !store.S.apiKey) { ui.credits = null; emit(); return; }
  try {
    const r = await fetch("https://openrouter.ai/api/v1/key", { headers: { Authorization: "Bearer " + store.S.apiKey } });
    if (!r.ok) { if (r.status === 401 || r.status === 403) { p.status = "halted"; save(); } emit(); return; }
    const j = await r.json(); const d = j.data || j;
    const left = d.limit_remaining != null ? +d.limit_remaining : (d.limit != null ? +d.limit - (+d.usage || 0) : null);
    const total = p.credits + (p.bonusCredits || 0) + (p.topupCredits || 0); // the plan's allowance + this month's referral bonus and top-ups
    ui.credits = left == null ? null : { left: Math.max(0, Math.min(total, Math.round(left / USD_PER_CREDIT))), total };
    emit();
  } catch { /* offline — keep the last value */ }
}

/** Check the plan is still active (renewed / halted / cancelled). */
export async function refreshPlanStatus() {
  const p = store.S.plan; if (!p || !hosted()) return;
  try { const r = await api<{ status: Plan["status"]; monthsLeft?: number; cancelAtEnd?: boolean; endsAt?: number; renewsAt?: number; bonusCredits?: number; topupCredits?: number }>("/api/status", { subscriptionId: p.subscriptionId, token: p.token }); p.status = r.status; p.monthsLeft = r.monthsLeft; p.cancelAtEnd = r.cancelAtEnd; p.endsAt = r.endsAt; p.renewsAt = r.renewsAt; p.bonusCredits = r.bonusCredits; p.topupCredits = r.topupCredits; save(); emit(); } catch { /* keep last known */ }
}

export async function removePlanFromDevice() {
  if (!(await confirmAsk({ title: "Remove your plan from this browser?", message: "You can restore it any time with your email and subscription ID.", ok: "Remove", danger: true }))) return;
  store.S.plan = null; store.S.apiKey = ""; ui.credits = null; save(); emit(); toast("Plan removed from this device");
}
export const planActive = () => !!store.S.plan && store.S.plan.status === "active";
/** Active and will renew next month (a cancelled plan runs out on its own). */
export const planRenews = () => planActive() && !store.S.plan!.cancelAtEnd;
export const ONE_PLAN = "One plan per account. Use “Switch” on a plan to move to it, or cancel yours in Settings.";
export const fmtDate = (ms?: number) => (ms ? new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "the end of this month");

/** Stop renewing: the plan keeps working until the end of the month already paid for. */
async function cancelOnServer(): Promise<boolean> {
  const p = store.S.plan; if (!p) return false;
  try {
    const r = await api<ActivateResult>("/api/plan/cancel", { subscriptionId: p.subscriptionId });
    p.cancelAtEnd = true; p.endsAt = r.endsAt; p.status = r.status as Plan["status"]; save(); emit(); return true;
  } catch (e) { toast((e as Error).message); return false; }
}
export async function cancelPlan() {
  const p = store.S.plan; if (!p || !planRenews()) return;
  if (!(await confirmAsk({ title: `Cancel your ${p.packageName} plan?`, danger: true, ok: "Cancel plan",
    message: `It won't renew. You keep using it until ${fmtDate(p.endsAt)}. You can buy any plan again whenever you like.` }))) return;
  if (await cancelOnServer()) toast(`Cancelled — your plan works until ${fmtDate(store.S.plan?.endsAt)}`);
}
/** Move to another plan. Nothing is cancelled here: the current plan stops renewing only after the new one is paid for. */
export async function switchPlan(packageId: string) {
  const p = store.S.plan, next = packages().find(x => x.id === packageId); if (!p || !next) return;
  if (!(await confirmAsk({ title: `Switch to ${next.name}?`, ok: "Continue",
    message: `${next.name} starts as soon as you pay. Your ${p.packageName} plan then stops renewing — you keep it until the end of the month you've paid for. If you don't finish paying, nothing changes.` }))) return;
  ui.view = "plans"; ui.dlg.buy = { packageId, replaces: p.subscriptionId }; emit();
}
