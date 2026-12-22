/* Admin panel API (perri.in/admin). Read-only. Who may use it: a normal Perri sign-in whose email is in ADMIN_EMAILS,
   signed in within the last 12 hours. Every request is written to the admin_log collection.
   Figures are computed here from the reporting collections (users / subscriptions / payments) — one place, unit-tested. */
import { HttpError, loadSub, saveSub, orGetKey, orUpdateKey, addExtraCredits, cancelAtCycleEnd, activeSubOf, rzpCall, syncSubscription, syncAllSubscriptions, type SubRecord } from "./core";
import { sessionInfo, type AppDeps } from "./auth";
import { USD_PER_CREDIT, TRIAL_MESSAGES } from "./pricing";
import { readBalance } from "./balance";
import type { UserRow, SubRow, PaymentRow } from "./records";

export const ADMIN_SESSION_MAX_MS = 12 * 3600_000;
const PAGE = 50, DAY = 86_400_000;
type Snap = { users: UserRow[]; subs: SubRow[]; payments: PaymentRow[] };
type Money = Record<string, number>;

export const adminEmails = (env: { ADMIN_EMAILS?: string }) => (env.ADMIN_EMAILS || "").split(",").map(s => s.trim().toLowerCase()).filter(Boolean);

/** Signed in + listed + recent sign-in, or a clear refusal. */
export async function needAdmin(d: AppDeps, token: string | undefined, now: number) {
  const s = await sessionInfo(d, token);
  if (!s) throw new HttpError(401, "Please sign in to open the admin panel.");
  if (!adminEmails(d.env as { ADMIN_EMAILS?: string }).includes(s.user.email.toLowerCase())) throw new HttpError(403, "You don't have access to this page.");
  if (now - s.createdAt > ADMIN_SESSION_MAX_MS) throw new HttpError(401, "Please sign in again to open the admin panel (admin access needs a sign-in within the last 12 hours).");
  return s.user;
}

/* ---------- helpers ---------- */
const t = (x?: Date | string | number) => (x ? new Date(x).getTime() : 0);
const add = (m: Money, cur: string, v: number) => { m[cur] = Math.round(((m[cur] || 0) + v) * 100) / 100; };
const monthStart = (ms: number, back = 0) => { const d = new Date(ms); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - back, 1); };
const weekStart = (ms: number) => { const d = new Date(ms); const day = (d.getUTCDay() + 6) % 7; return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day); };
const monthKey = (ms: number) => new Date(ms).toISOString().slice(0, 7);
const renewing = (s: SubRow) => s.status === "active" && !s.cancelAtEnd;

/* ---------- revenue per day for one month (UTC days, like every other figure here) ---------- */
export function revenueDaily(snap: Snap, now: number, month?: string | null) {
  const cur = monthKey(now), first = snap.payments.reduce((a, p) => Math.min(a, t(p.paidAt) || a), now);
  const key = month && /^\d{4}-(0[1-9]|1[0-2])$/.test(month) && month <= cur ? month : cur;
  const [y, m] = key.split("-").map(Number), start = Date.UTC(y, m - 1, 1), daysIn = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const days = Array.from({ length: daysIn }, (_, k) => ({ day: new Date(start + k * DAY).toISOString().slice(0, 10), byCurrency: {} as Money }));
  const total: Money = {};
  for (const p of snap.payments) {
    const at = t(p.paidAt); if (at < start || at >= start + daysIn * DAY) continue;
    const net = p.amount - (p.refunded?.amount || 0), d = days[Math.floor((at - start) / DAY)];
    add(d.byCurrency, p.currency, net); add(total, p.currency, net);
  }
  // months to choose from: the first month with a payment (or 12 months back, whichever is earlier) up to this month, newest first
  const months: string[] = [];
  for (let k = 0, from = Math.min(monthStart(first), monthStart(now, 11)); ; k++) { const ms = monthStart(now, k); if (ms < from || k > 120) break; months.push(monthKey(ms)); }
  return { month: key, days, total, months };
}

/* ---------- overview ---------- */
export function overview(snap: Snap, now: number) {
  const live = snap.users.filter(u => !u.deletedAt);
  const since = (ms: number) => live.filter(u => t(u.createdAt) >= ms).length;
  const everPaid = snap.users.filter(u => u.plan).length;
  const active = snap.subs.filter(s => s.status === "active");
  const planSplit: Record<string, number> = {}; for (const s of active) planSplit[s.packageName] = (planSplit[s.packageName] || 0) + 1;
  const mrr: Money = {}; for (const s of active.filter(renewing)) add(mrr, s.currency, s.price);
  const thisM = monthStart(now), lastM = monthStart(now, 1);
  // revenue is net of refunds (a refund reduces the payment it belongs to); refunds are also listed on their own
  const rev = { thisMonth: {} as Money, lastMonth: {} as Money, allTime: {} as Money, byKind: { first: {} as Money, renewal: {} as Money, topup: {} as Money }, refundsThisMonth: {} as Money, refundsAllTime: {} as Money };
  for (const p of snap.payments) {
    const at = t(p.paidAt), net = p.amount - (p.refunded?.amount || 0);
    add(rev.allTime, p.currency, net); add(rev.byKind[p.kind] || (rev.byKind[p.kind] = {}), p.currency, net);
    if (at >= thisM) add(rev.thisMonth, p.currency, net); else if (at >= lastM) add(rev.lastMonth, p.currency, net);
    if (p.refunded?.amount) { add(rev.refundsAllTime, p.currency, p.refunded.amount); if (t(p.refunded.at) >= thisM) add(rev.refundsThisMonth, p.currency, p.refunded.amount); }
  }
  const weeks = Array.from({ length: 12 }, (_, k) => weekStart(now) - (11 - k) * 7 * DAY);
  const signupsWeekly = weeks.map(w => ({ week: new Date(w).toISOString().slice(0, 10), count: snap.users.filter(u => { const c = t(u.createdAt); return c >= w && c < w + 7 * DAY; }).length }));
  const months = Array.from({ length: 12 }, (_, k) => monthStart(now, 11 - k));
  const revenueMonthly = months.map((m, k) => { const end = k < 11 ? months[k + 1] : Infinity; const byCur: Money = {};
    for (const p of snap.payments) { const at = t(p.paidAt); if (at >= m && at < end) add(byCur, p.currency, p.amount - (p.refunded?.amount || 0)); }
    return { month: monthKey(m), byCurrency: byCur }; });
  const videos = live.reduce((a, u) => ({ count: a.count + (u.videos?.count || 0), seconds: a.seconds + (u.videos?.seconds || 0), costUsd: Math.round((a.costUsd + (u.videos?.costUsd || 0)) * 100) / 100 }), { count: 0, seconds: 0, costUsd: 0 });
  return {
    users: { total: live.length, new24h: since(now - DAY), new7d: since(now - 7 * DAY), new30d: since(now - 30 * DAY),
      paying: live.filter(u => u.plan?.status === "active").length, endedPlans: live.filter(u => u.plan && u.plan.status !== "active").length,
      neverPaid: live.filter(u => !u.plan).length, deleted: snap.users.length - live.length, unsubscribed: live.filter(u => u.unsubscribed).length },
    conversionPct: snap.users.length ? Math.round((everPaid / snap.users.length) * 1000) / 10 : 0,
    subscriptions: { active: active.length, renewing: active.filter(renewing).length, cancelling: active.filter(s => s.cancelAtEnd).length,
      halted: snap.subs.filter(s => s.status === "halted").length, cancelled: snap.subs.filter(s => s.status === "cancelled").length,
      completed: snap.subs.filter(s => s.status === "completed").length, unpaidCheckouts: snap.subs.filter(s => s.status === "created").length, planSplit },
    mrr, revenue: rev, signupsWeekly, revenueMonthly,
    referrals: { friendsJoined: snap.users.filter(u => u.referredBy).length, creditsEarnedBySharers: snap.users.reduce((a, u) => a + (u.referralEarned || 0), 0) },
    videos,
  };
}

/* ---------- lists ---------- */
const userView = (u: UserRow) => ({ id: u.userId, email: u.email, name: u.name, google: u.google, phone: u.phone, createdAt: u.createdAt, lastLoginAt: u.lastLoginAt, lastSignIn: u.lastSignIn,
  plan: u.plan, deletedAt: u.deletedAt, unsubscribed: !!u.unsubscribed, referredBy: u.referredBy, referralEarned: u.referralEarned || 0, videos: u.videos, reminders: u.nudges || 0 });
const page = <T,>(rows: T[], p: number) => ({ total: rows.length, page: p, pages: Math.max(1, Math.ceil(rows.length / PAGE)), rows: rows.slice((p - 1) * PAGE, p * PAGE) });
const pageNo = (q: URLSearchParams) => Math.max(1, Math.floor(+(q.get("page") || 1)) || 1);

export function listUsers(snap: Snap, q: URLSearchParams) {
  const f = q.get("filter") || "all", s = (q.get("q") || "").trim().toLowerCase();
  const rows = snap.users.filter(u =>
    (f === "all" ? !u.deletedAt : f === "paying" ? !u.deletedAt && u.plan?.status === "active" : f === "free" ? !u.deletedAt && !u.plan
      : f === "ended" ? !u.deletedAt && !!u.plan && u.plan.status !== "active" : f === "deleted" ? !!u.deletedAt : f === "unsubscribed" ? !!u.unsubscribed : true)
    && (!s || u.email.toLowerCase().includes(s) || (u.name || "").toLowerCase().includes(s)))
    .sort((a, b) => t(b.createdAt) - t(a.createdAt)).map(userView);
  return page(rows, pageNo(q));
}

export function listSubs(snap: Snap, q: URLSearchParams) {
  const f = q.get("filter") || "all";
  const match = (s: SubRow) => f === "all" ? true : f === "active" ? renewing(s) : f === "cancelling" ? s.status === "active" && !!s.cancelAtEnd
    : f === "ending" ? s.status === "active" && (!!s.cancelAtEnd || s.monthsPaid >= 11) : s.status === f;
  return page(snap.subs.filter(match).sort((a, b) => t(b.createdAt) - t(a.createdAt)), pageNo(q));
}

export function listPayments(snap: Snap, q: URLSearchParams) {
  const kind = q.get("kind"), from = q.get("from") ? t(q.get("from")!) : 0, to = q.get("to") ? t(q.get("to")!) + DAY : Infinity;
  const rows = snap.payments.filter(p => (!kind || kind === "all" || p.kind === kind) && t(p.paidAt) >= from && t(p.paidAt) < to).sort((a, b) => t(b.paidAt) - t(a.paidAt));
  const totals: Money = {}; for (const p of rows) add(totals, p.currency, p.amount - (p.refunded?.amount || 0));
  return { ...page(rows, pageNo(q)), totals };
}

/** One customer, with this month's real usage read live from their OpenRouter key. */
export async function userDetail(d: AppDeps, snap: Snap, id: string) {
  const u = snap.users.find(x => x.userId === id); if (!u) throw new HttpError(404, "No such user.");
  const subs = snap.subs.filter(s => s.userId === id).sort((a, b) => t(b.createdAt) - t(a.createdAt));
  const payments = snap.payments.filter(p => p.userId === id).sort((a, b) => t(b.paidAt) - t(a.paidAt));
  let usage: { usedCredits: number; limitCredits: number | null; disabled: boolean } | null = null;
  const current = subs.find(s => s.status === "active");
  if (current) {
    try {
      const rec = await loadSub(d, current._id);
      if (rec?.keyHash) { const k = await orGetKey(d, rec.keyHash); usage = { usedCredits: Math.round(k.usage / USD_PER_CREDIT), limitCredits: k.limit == null ? null : Math.round(k.limit / USD_PER_CREDIT), disabled: k.disabled }; }
    } catch { usage = null; } // OpenRouter unreachable: show the rest
  }
  return { user: userView(u), subscriptions: subs, payments, usage };
}

/* ---------- costs & usage (live from OpenRouter) ---------- */
interface KeyInfo { hash: string; usage: number; limit: number | null; disabled: boolean }
/** Every key on the account, from OpenRouter's management API (paged). */
async function orKeys(d: AppDeps): Promise<Map<string, KeyInfo> | null> {
  if (!d.env.OPENROUTER_MANAGEMENT_KEY) return null;
  const out = new Map<string, KeyInfo>();
  try {
    for (let offset = 0, pages = 0; pages < 100; pages++) {
      const r = await d.fetch(`https://openrouter.ai/api/v1/keys?offset=${offset}`, { headers: { Authorization: "Bearer " + d.env.OPENROUTER_MANAGEMENT_KEY } });
      if (!r.ok) return out.size ? out : null;
      const list = ((await r.json()) as { data?: KeyInfo[] }).data || [];
      for (const k of list) if (k?.hash) out.set(k.hash, { hash: k.hash, usage: +k.usage || 0, limit: k.limit == null ? null : +k.limit, disabled: !!k.disabled });
      if (list.length === 0) break;
      offset += list.length;
    }
  } catch { return out.size ? out : null; }
  return out;
}
export interface UsageRow { subscriptionId: string; userId?: string; email: string; packageName: string; usedUsd: number; allowanceUsd: number; pct: number; sinceStart: boolean }
/** This month's AI use per active plan: key usage since the billing month started. */
export async function usageRows(d: AppDeps, snap: Snap): Promise<UsageRow[] | null> {
  const keys = await orKeys(d); if (!keys) return null;
  const rows: UsageRow[] = [];
  for (const s of snap.subs.filter(x => x.status === "active")) {
    const rec = await loadSub(d, s._id); const k = rec?.keyHash ? keys.get(rec.keyHash) : undefined; if (!rec || !k) continue;
    const start = rec.periodStartUsage, used = Math.max(0, k.usage - (start ?? 0)), allowance = Math.max(0.0001, (k.limit ?? 0) - (start ?? 0));
    rows.push({ subscriptionId: s._id, userId: s.userId, email: s.email, packageName: s.packageName, usedUsd: Math.round(used * 1e4) / 1e4,
      allowanceUsd: Math.round(allowance * 1e4) / 1e4, pct: Math.round((used / allowance) * 1000) / 10, sinceStart: start == null });
  }
  return rows;
}
export function costs(snap: Snap, rows: UsageRow[] | null, now: number) {
  const thisM = monthStart(now);
  const byPlan: Record<string, { customers: number; spendUsd: number; avgSpendUsd: number; avgPct: number }> = {};
  for (const r of rows || []) { const b = (byPlan[r.packageName] ||= { customers: 0, spendUsd: 0, avgSpendUsd: 0, avgPct: 0 }); b.customers++; b.spendUsd += r.usedUsd; b.avgPct += r.pct; }
  for (const b of Object.values(byPlan)) { b.avgSpendUsd = Math.round((b.spendUsd / b.customers) * 1e4) / 1e4; b.avgPct = Math.round((b.avgPct / b.customers) * 10) / 10; b.spendUsd = Math.round(b.spendUsd * 1e4) / 1e4; }
  const spend = (rows || []).reduce((a, r) => a + r.usedUsd, 0);
  const revenue: Money = {}; for (const p of snap.payments) if (t(p.paidAt) >= thisM) add(revenue, p.currency, p.amount - (p.refunded?.amount || 0));
  return {
    available: !!rows, aiSpendThisMonthUsd: Math.round(spend * 100) / 100, payingCustomers: rows?.length || 0,
    avgSpendPerCustomerUsd: rows?.length ? Math.round((spend / rows.length) * 1e4) / 1e4 : 0, byPlan, revenueThisMonth: revenue,
    heaviest: [...(rows || [])].sort((a, b) => b.pct - a.pct || b.usedUsd - a.usedUsd).slice(0, 20),
    videos: snap.users.reduce((a, u) => ({ count: a.count + (u.videos?.count || 0), costUsd: Math.round((a.costUsd + (u.videos?.costUsd || 0)) * 100) / 100 }), { count: 0, costUsd: 0 }),
    topupCreditsSoldThisMonth: snap.payments.filter(p => p.kind === "topup" && t(p.paidAt) >= thisM).reduce((a, p) => a + (p.credits || 0), 0),
    partial: (rows || []).some(r => r.sinceStart),
  };
}

/* ---------- growth ---------- */
export function growth(snap: Snap, now: number) {
  const all = snap.users, paid = all.filter(u => u.plan), renewed = paid.filter(u => (u.plan?.monthsPaid || 0) >= 2), still = paid.filter(u => u.plan?.status === "active");
  const pct = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : 0);
  const sharers = new Map<string, { email: string; friends: number; friendsPaid: number; creditsEarned: number }>();
  const sharer = (email: string) => { let s = sharers.get(email); if (!s) { s = { email, friends: 0, friendsPaid: 0, creditsEarned: 0 }; sharers.set(email, s); } return s; };
  for (const u of all) if (u.referredBy) { const s = sharer(u.referredBy); s.friends++; if (u.plan) s.friendsPaid++; }
  for (const u of all) if (u.referralEarned) sharer(u.email).creditsEarned = u.referralEarned;
  const reminded = all.filter(u => (u.nudges || 0) > 0), unsub = all.filter(u => u.unsubscribed).length;
  const weeks = Array.from({ length: 12 }, (_, k) => weekStart(now) - (11 - k) * 7 * DAY);
  return {
    funnel: { signedUp: all.length, bought: paid.length, renewed: renewed.length, stillPaying: still.length,
      boughtPct: pct(paid.length, all.length), renewedPct: pct(renewed.length, paid.length), stillPayingPct: pct(still.length, paid.length) },
    trials: { started: all.filter(u => u.trialAt).length, usedUp: all.filter(u => (u.trialUsed || 0) >= TRIAL_MESSAGES).length, boughtAfter: all.filter(u => u.trialAt && u.plan).length },
    signIn: { google: all.filter(u => u.google).length, email: all.filter(u => !u.google).length },
    referrals: [...sharers.values()].sort((a, b) => b.friendsPaid - a.friendsPaid || b.friends - a.friends || b.creditsEarned - a.creditsEarned).slice(0, 20),
    reminders: { reminded: reminded.length, one: reminded.filter(u => u.nudges === 1).length, two: reminded.filter(u => u.nudges === 2).length, threePlus: reminded.filter(u => (u.nudges || 0) >= 3).length,
      boughtAfter: reminded.filter(u => !!u.plan).length, unsubscribed: unsub, unsubscribePct: pct(unsub, reminded.length) },
    cohorts: weeks.map(w => { const c = all.filter(u => { const x = t(u.createdAt); return x >= w && x < w + 7 * DAY; }); return { week: new Date(w).toISOString().slice(0, 10), signedUp: c.length, paidPct: pct(c.filter(u => u.plan).length, c.length) }; }),
  };
}

/* ---------- actions (audited; the panel asks for confirmation and a reason) ---------- */
export async function adminAction(d: AppDeps, token: string | undefined, action: string, body: unknown) {
  const now = d.now ? d.now() : Date.now();
  const admin = await needAdmin(d, token, now);
  const b = (body || {}) as Record<string, unknown>;
  const reason = typeof b.reason === "string" ? b.reason.trim().slice(0, 500) : "";
  if (reason.length < 3) throw new HttpError(400, "Write a short reason — it goes in the admin log.");
  const log = (target: string, details: Record<string, unknown>) =>
    d.records?.adminLog({ at: new Date(now), admin: admin.email, path: "actions/" + action, query: "", action, target, details, reason }).catch(() => undefined);
  const sub = async (id: unknown) => { const s = typeof id === "string" ? await loadSub(d, id) : null; if (!s) throw new HttpError(404, "No such subscription."); return s; };

  if (action === "bonus") {
    const credits = Math.round(Number(b.credits)), userId = String(b.userId || "");
    if (!(credits >= 10 && credits <= 100_000)) throw new HttpError(400, "Bonus credits must be between 10 and 1,00,000.");
    const s = await activeSubOf(d, userId); if (!s) throw new HttpError(409, "This customer has no active plan to add credits to.");
    const updated = await addExtraCredits(d, s, credits, "bonus");
    await log(s.subscriptionId, { userId, credits });
    return { ok: true, bonusCredits: updated.bonusCredits || credits };
  }
  if (action === "cancel") {
    const s = await sub(b.subscriptionId); if (s.status !== "active") throw new HttpError(409, "This plan isn't active.");
    const updated = await cancelAtCycleEnd(d, s);
    await log(s.subscriptionId, { endsAt: updated.endsAt });
    return { ok: true, cancelAtEnd: true, endsAt: updated.endsAt };
  }
  if (action === "cancel-now") {
    const s = await sub(b.subscriptionId); if (s.status !== "active") throw new HttpError(409, "This plan isn't active.");
    await rzpCall(d, `/subscriptions/${s.subscriptionId}/cancel`, { cancel_at_cycle_end: 0 });
    const updated: SubRecord = { ...s, status: "cancelled" }; await saveSub(d, updated);
    if (s.keyHash) await orUpdateKey(d, s.keyHash, { disabled: true });
    await log(s.subscriptionId, {});
    return { ok: true, status: "cancelled" };
  }
  if (action === "sync") { // check with Razorpay: missed renewals, cancellations made outside Perri
    if (b.subscriptionId) { const r = await syncSubscription(d, await sub(b.subscriptionId)); await log(r.subscriptionId, r); return { ok: true, ...r }; }
    const r = await syncAllSubscriptions(d, true);
    await log("all", { checked: r.checked, failed: r.failed, changed: r.changed.map(c => c.subscriptionId) });
    return { ok: true, ...r };
  }
  if (action === "refund") {
    const paymentId = String(b.paymentId || "");
    const p = (await d.records?.adminSnapshot())?.payments.find(x => x._id === paymentId);
    if (!p) throw new HttpError(404, "No such payment.");
    const left = Math.round((p.amount - (p.refunded?.amount || 0)) * 100) / 100;
    const amount = b.amount == null || b.amount === "" ? left : Math.round(Number(b.amount) * 100) / 100;
    if (!(amount > 0)) throw new HttpError(400, "Enter an amount to refund.");
    if (amount > left) throw new HttpError(400, `At most ${left} ${p.currency} can still be refunded on this payment.`);
    const r = await rzpCall(d, `/payments/${encodeURIComponent(paymentId)}/refund`, { amount: Math.round(amount * 100), notes: { reason: reason.slice(0, 250), by: "perri-admin" } });
    await d.records?.markRefunded(paymentId, { amount, at: new Date(now), refundId: String(r.id) });
    await log(paymentId, { amount, currency: p.currency, refundId: r.id });
    return { ok: true, refunded: amount, currency: p.currency, refundId: r.id };
  }
  throw new HttpError(404, "Unknown action.");
}

/* ---------- CSV ---------- */
const csvCell = (v: unknown) => { const s = v == null ? "" : v instanceof Date ? v.toISOString() : String(v); return /[",\n\r]/.test(s) || /^[=+\-@]/.test(s) ? `"${s.replace(/^([=+\-@])/, "'$1").replace(/"/g, '""')}"` : s; };
const csv = (head: string[], rows: unknown[][]) => [head, ...rows].map(r => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
export function exportCsv(snap: Snap, type: string) {
  if (type === "users") return { name: "perri-users.csv", body: csv(
    ["email", "name", "phone", "signed_up", "last_sign_in", "sign_in_method", "plan", "plan_status", "currency", "price", "months_paid", "deleted", "unsubscribed", "referred_by", "referral_credits_earned", "videos"],
    snap.users.map(u => [u.email, u.name, u.phone, u.createdAt, u.lastLoginAt, u.lastSignIn, u.plan?.packageName, u.plan?.status, u.plan?.currency, u.plan?.price, u.plan?.monthsPaid, u.deletedAt ? "yes" : "", u.unsubscribed ? "yes" : "", u.referredBy, u.referralEarned, u.videos?.count])) };
  if (type === "payments") return { name: "perri-payments.csv", body: csv(
    ["date", "payment_id", "email", "type", "plan", "amount", "currency", "subscription_id", "credits"],
    [...snap.payments].sort((a, b) => t(b.paidAt) - t(a.paidAt)).map(p => [p.paidAt, p._id, p.email, p.kind, p.packageId, p.amount, p.currency, p.subscriptionId, p.credits])) };
  throw new HttpError(400, "Export users or payments.");
}

/* ---------- router ---------- */
/** Answer /api/admin/<path>. Returns JSON data, or { csv } for a download. */
export async function adminRequest(d: AppDeps, token: string | undefined, path: string, q: URLSearchParams): Promise<unknown | { csv: { name: string; body: string } }> {
  const now = d.now ? d.now() : Date.now();
  const admin = await needAdmin(d, token, now);
  if (!d.records) throw new HttpError(503, "Reporting data isn't available (no database).");
  await d.records.adminLog({ at: new Date(now), admin: admin.email, path, query: q.toString().slice(0, 300) }).catch(() => undefined);
  const snap = await d.records.adminSnapshot();
  if (path === "me") return { email: admin.email };
  if (path === "overview") return { ...overview(snap, now), openRouterBalanceUsd: await readBalance(d) };
  if (path === "users" && q.get("filter") === "heavy") { // over 80% of this month's allowance (live from OpenRouter)
    const heavy = new Set((await usageRows(d, snap) || []).filter(r => r.pct >= 80).map(r => r.userId));
    const s = (q.get("q") || "").trim().toLowerCase();
    return listUsers({ ...snap, users: snap.users.filter(u => heavy.has(u.userId) && (!s || u.email.toLowerCase().includes(s) || (u.name || "").toLowerCase().includes(s))) }, new URLSearchParams({ page: q.get("page") || "1" }));
  }
  if (path === "users") return listUsers(snap, q);
  if (path === "costs") return { ...costs(snap, await usageRows(d, snap), now), openRouterBalanceUsd: await readBalance(d) };
  if (path === "growth") return growth(snap, now);
  if (path === "revenue-daily") return revenueDaily(snap, now, q.get("month"));
  if (path.startsWith("users/")) return userDetail(d, snap, decodeURIComponent(path.slice(6)));
  if (path === "subscriptions") return listSubs(snap, q);
  if (path === "payments") return listPayments(snap, q);
  if (path === "export") return { csv: exportCsv(snap, q.get("type") || "") };
  throw new HttpError(404, "Not found");
}
