/* Admin panel API (perri.in/admin). Read-only. Who may use it: a normal Perri sign-in whose email is in ADMIN_EMAILS,
   signed in within the last 12 hours. Every request is written to the admin_log collection.
   Figures are computed here from the reporting collections (users / subscriptions / payments) — one place, unit-tested. */
import { HttpError, loadSub, orGetKey } from "./core";
import { sessionInfo, type AppDeps } from "./auth";
import { USD_PER_CREDIT } from "./pricing";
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

/* ---------- overview ---------- */
export function overview(snap: Snap, now: number) {
  const live = snap.users.filter(u => !u.deletedAt);
  const since = (ms: number) => live.filter(u => t(u.createdAt) >= ms).length;
  const everPaid = snap.users.filter(u => u.plan).length;
  const active = snap.subs.filter(s => s.status === "active");
  const planSplit: Record<string, number> = {}; for (const s of active) planSplit[s.packageName] = (planSplit[s.packageName] || 0) + 1;
  const mrr: Money = {}; for (const s of active.filter(renewing)) add(mrr, s.currency, s.price);
  const thisM = monthStart(now), lastM = monthStart(now, 1);
  const rev = { thisMonth: {} as Money, lastMonth: {} as Money, allTime: {} as Money, byKind: { first: {} as Money, renewal: {} as Money, topup: {} as Money } };
  for (const p of snap.payments) {
    const at = t(p.paidAt);
    add(rev.allTime, p.currency, p.amount); add(rev.byKind[p.kind] || (rev.byKind[p.kind] = {}), p.currency, p.amount);
    if (at >= thisM) add(rev.thisMonth, p.currency, p.amount); else if (at >= lastM) add(rev.lastMonth, p.currency, p.amount);
  }
  const weeks = Array.from({ length: 12 }, (_, k) => weekStart(now) - (11 - k) * 7 * DAY);
  const signupsWeekly = weeks.map(w => ({ week: new Date(w).toISOString().slice(0, 10), count: snap.users.filter(u => { const c = t(u.createdAt); return c >= w && c < w + 7 * DAY; }).length }));
  const months = Array.from({ length: 12 }, (_, k) => monthStart(now, 11 - k));
  const revenueMonthly = months.map((m, k) => { const end = k < 11 ? months[k + 1] : Infinity; const byCur: Money = {};
    for (const p of snap.payments) { const at = t(p.paidAt); if (at >= m && at < end) add(byCur, p.currency, p.amount); }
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
  const totals: Money = {}; for (const p of rows) add(totals, p.currency, p.amount);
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
  if (path === "users") return listUsers(snap, q);
  if (path.startsWith("users/")) return userDetail(d, snap, decodeURIComponent(path.slice(6)));
  if (path === "subscriptions") return listSubs(snap, q);
  if (path === "payments") return listPayments(snap, q);
  if (path === "export") return { csv: exportCsv(snap, q.get("type") || "") };
  throw new HttpError(404, "Not found");
}
