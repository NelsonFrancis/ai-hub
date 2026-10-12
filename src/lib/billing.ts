/* Client side of paid plans: Razorpay Checkout → server activation → capped key stored automatically. */
import { store, ui, emit, save, toast } from "./state";
import type { Plan } from "../types";

export interface BillingConfig { enabled: boolean; keyId?: string; packages: { id: string; name: string; priceInr: number; credits: number }[]; auth?: { google: string | null; email: boolean } }
export const hosted = () => /^https?:/.test(location.protocol);

export class ApiError extends Error { constructor(public status: number, msg: string) { super(msg); } }
/** JSON call to our own server. GET without a body, POST (or `method`) with one. */
export async function api<T>(path: string, body?: unknown, method = "POST"): Promise<T> {
  const r = await fetch(path, body === undefined ? { cache: "no-store" } : { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), cache: "no-store" });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(r.status, j.error || `Request failed (${r.status})`);
  return j as T;
}

/** Ask the server whether purchases are switched on. Without a server (opened as a file) plans stay a preview. */
export async function loadBilling() {
  if (!hosted()) { ui.billing = { enabled: false, packages: [] }; emit(); return; }
  try { ui.billing = await api<BillingConfig>("/api/config"); } catch { ui.billing = { enabled: false, packages: [] }; }
  emit();
}

/* ---------- Razorpay Checkout (loaded only when someone buys) ---------- */
interface RzpResponse { razorpay_payment_id: string; razorpay_subscription_id: string; razorpay_signature: string }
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

export interface ActivateResult { token: string; key: string; packageId: string; packageName: string; credits: number; subscriptionId: string; email: string; status: string }
/** Store a plan (and its capped key) on this device. Without a message it updates quietly, e.g. at start-up. */
export function applyPlan(r: ActivateResult, message?: string) {
  const same = store.S.plan?.subscriptionId === r.subscriptionId && store.S.plan.status === r.status && store.S.apiKey === r.key;
  store.S.plan = { packageId: r.packageId, packageName: r.packageName, credits: r.credits, subscriptionId: r.subscriptionId, token: r.token, email: r.email, status: r.status as Plan["status"] };
  store.S.apiKey = r.key; if (!same) store.S.offline = false;
  if (message) { ui.dlg.buy = undefined; ui.dlg.restore = undefined; ui.buying = false; }
  save(); emit(); if (message) toast(message); refreshCredits();
}

export async function buy(packageId: string, name: string, email: string, phone: string) {
  const cfg = ui.billing; if (!cfg?.enabled) { toast("Purchases aren't available yet."); return; }
  if (!ui.account.user) { ui.dlg.buy = undefined; ui.dlg.login = { then: packageId }; emit(); return; }
  ui.buying = true; emit();
  try {
    const sub = await api<{ subscriptionId: string; keyId: string; packageName: string; priceInr: number }>("/api/subscribe", { packageId, name, email, phone });
    const Razorpay = await loadCheckout();
    const rzp = new Razorpay({
      key: sub.keyId, subscription_id: sub.subscriptionId, name: "AI Hub", description: `${sub.packageName} plan · ₹${sub.priceInr.toLocaleString("en-IN")}/month`,
      prefill: { name, email, contact: phone }, theme: { color: getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() || "#3F51B5" },
      modal: { ondismiss: () => { ui.buying = false; emit(); } },
      handler: async (resp: RzpResponse) => {
        try {
          const r = await api<ActivateResult>("/api/activate", { subscriptionId: sub.subscriptionId, paymentId: resp.razorpay_payment_id, signature: resp.razorpay_signature });
          applyPlan(r, `${r.packageName} plan active — ${r.credits.toLocaleString("en-IN")} credits ready. Start chatting!`);
        } catch (e) { ui.buying = false; emit(); toast((e as Error).message + " Your payment is safe — use “Restore purchase” in a minute."); }
      },
    });
    rzp.on("payment.failed", ev => { ui.buying = false; emit(); toast("Payment failed: " + (ev.error?.description || "please try again.")); });
    rzp.open();
  } catch (e) {
    ui.buying = false;
    if (e instanceof ApiError && e.status === 401) { ui.account.user = null; ui.dlg.buy = undefined; ui.dlg.login = { then: packageId }; } // session expired
    emit(); toast((e as Error).message);
  }
}

export async function restore(email: string, subscriptionId: string) {
  try { const r = await api<ActivateResult>("/api/restore", { email, subscriptionId }); applyPlan(r, `${r.packageName} plan restored on this device.`); }
  catch (e) { toast((e as Error).message); }
}

/** Credits left, read straight from the customer's capped key (1 credit = $0.001). */
export async function refreshCredits() {
  const p = store.S.plan; if (!p || !store.S.apiKey) { ui.credits = null; emit(); return; }
  try {
    const r = await fetch("https://openrouter.ai/api/v1/key", { headers: { Authorization: "Bearer " + store.S.apiKey } });
    if (!r.ok) { if (r.status === 401 || r.status === 403) { p.status = "halted"; save(); } emit(); return; }
    const j = await r.json(); const d = j.data || j;
    const left = d.limit_remaining != null ? +d.limit_remaining : (d.limit != null ? +d.limit - (+d.usage || 0) : null);
    ui.credits = left == null ? null : { left: Math.max(0, Math.round(left * 1000)), total: p.credits };
    emit();
  } catch { /* offline — keep the last value */ }
}

/** Check the plan is still active (renewed / halted / cancelled). */
export async function refreshPlanStatus() {
  const p = store.S.plan; if (!p || !hosted()) return;
  try { const r = await api<{ status: Plan["status"] }>("/api/status", { subscriptionId: p.subscriptionId, token: p.token }); p.status = r.status; save(); emit(); } catch { /* keep last known */ }
}

export function removePlanFromDevice() {
  if (!confirm("Remove your plan from this browser? You can restore it any time with your email and subscription ID.")) return;
  store.S.plan = null; store.S.apiKey = ""; ui.credits = null; save(); emit(); toast("Plan removed from this device");
}
export const planActive = () => !!store.S.plan && store.S.plan.status === "active";
