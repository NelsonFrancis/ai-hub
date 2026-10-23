/* Reporting records: users, subscriptions and payments in their own collections, ready for an admin panel
   (user list, subscribers, revenue). The app itself keeps working from the key-value store; these are a
   readable copy kept up to date at every sign-in, purchase, renewal and status change.
   Never stored here: card details (Razorpay keeps those), OpenRouter keys, tokens. */
import type { SubRecord, SubStatus } from "./core";
import { TIERS, type Currency, type Tier } from "./pricing";

const tier = (id: SubRecord["packageId"]) => TIERS[id] as Tier;

export type SignIn = "google" | "email" | "facebook";
export interface PlanSummary { subscriptionId: string; packageId: string; packageName: string; status: SubStatus; currency: Currency; price: number; monthsPaid: number; updatedAt: Date; cancelAtEnd?: boolean; endsAt?: Date }
/** One row per email address (the email is the key), so signing in again never adds a second row. */
export interface UserRow {
  _id: string; userId: string; email: string; name: string; google: boolean; phone?: string;
  createdAt: Date; lastLoginAt?: Date; lastSignIn?: SignIn; plan?: PlanSummary;
  /** Set when the person deleted their account; the row is kept for our records. Cleared if they sign up again. */
  deletedAt?: Date;
  /** "Pick a plan" reminder emails: when the last one went out, how many so far, and whether they opted out. */
  lastNudgeAt?: Date; nudges?: number; unsubscribed?: boolean;
  /** Referrals: who invited them (the sharer's email) and the bonus credits they've earned by inviting others. */
  referredBy?: string; referralEarned?: number;
  /** Videos made (Wan 3.0): how many, total seconds, total cost in USD. */
  videos?: { count: number; seconds: number; costUsd: number };
  /** Free trial: when it started and how many of its messages are used. */
  trialAt?: Date; trialUsed?: number;
}
export interface SubRow {
  _id: string; userId?: string; email: string; name: string; phone: string;
  packageId: string; packageName: string; currency: Currency; price: number; status: SubStatus; monthsPaid: number;
  createdAt: Date; updatedAt: Date; activatedAt?: Date; endedAt?: Date;
  /** Customer cancelled: no more renewals, runs until endsAt. */
  cancelAtEnd?: boolean; endsAt?: Date;
}
export interface PaymentRow {
  _id: string; subscriptionId: string; userId?: string; email: string; packageId: string;
  amount: number; currency: Currency; kind: "first" | "renewal" | "topup"; paidAt: Date; backfilled?: boolean;
  /** Top-ups: the Razorpay order and the credits bought. */
  orderId?: string; credits?: number;
  /** Refunded by an admin (total so far, the last refund's time, Razorpay refund ids). */
  refunded?: { amount: number; at: Date; refundIds: string[] };
}
/** Reminder emails for people who signed up but never bought a plan: first after a day, then weekly. */
export const NUDGE_FIRST_MS = 24 * 3600_000, NUDGE_EVERY_MS = 7 * 24 * 3600_000;
export interface NudgeTarget { userId: string; email: string; name: string; nudges: number }
/** Due for a reminder: signed up over a day ago, never paid, not deleted or unsubscribed, not reminded in the last week. */
export const nudgeDue = (u: UserRow, now: number) => !u.plan && !u.deletedAt && !u.unsubscribed && u.createdAt.getTime() <= now - NUDGE_FIRST_MS
  && (!u.lastNudgeAt || u.lastNudgeAt.getTime() <= now - NUDGE_EVERY_MS);

export interface Records {
  /** Create or refresh a user's profile; a sign-in also stamps the time and method. */
  user(u: { id: string; email: string; name: string; googleSub?: string; createdAt: number }, signIn?: SignIn, at?: number): Promise<"new" | "returning" | "existing">;
  /** Create or refresh a subscription, and mirror it onto its user (current plan + phone). */
  subscription(s: SubRow): Promise<void>;
  /** Record a successful charge once (the payment id is the key, so retries can't double-count revenue). */
  payment(p: PaymentRow): Promise<void>;
  /** Account deleted: keep the row (and all subscriptions and payments) but mark it deleted. */
  markDeleted(userId: string, at: number): Promise<void>;
  /** Pick up to `limit` users due for a reminder and stamp them as reminded — atomically, so overlapping runs never email someone twice. */
  claimNudges(now: number, limit: number): Promise<NudgeTarget[]>;
  /** Stop reminder emails for this address. false if there's no such user. */
  unsubscribe(email: string): Promise<boolean>;
  /** Referral details on a user's row: who invited them, and/or credits earned by inviting (added up). */
  referral(userId: string, patch: { referredBy?: string; earned?: number }): Promise<void>;
  /** A video finished: add it to the user's video usage. */
  videoMade(userId: string, v: { seconds: number; costUsd: number }): Promise<void>;
  /** Free trial started (startedAt) and/or messages used so far. */
  trial(email: string, t: { startedAt?: number; used?: number }): Promise<void>;
  /** Admin panel: every reporting row (no secrets live in these collections). Fine up to tens of thousands of rows. */
  adminSnapshot(): Promise<{ users: UserRow[]; subs: SubRow[]; payments: PaymentRow[] }>;
  /** Admin panel audit trail: who looked at what, and when. */
  adminLog(entry: AdminLogRow): Promise<void>;
  /** A refund went through: add it to the payment's refunded total. */
  markRefunded(paymentId: string, r: { amount: number; at: Date; refundId: string }): Promise<void>;
}
export interface AdminLogRow { at: Date; admin: string; path: string; query: string; action?: string; target?: string; details?: Record<string, unknown>; reason?: string }

const ENDED: SubStatus[] = ["halted", "cancelled", "completed", "paused"];
export const isEnded = (s: SubStatus) => ENDED.includes(s);

export function subRow(s: SubRecord): SubRow {
  const currency = s.currency || "INR";
  return { _id: s.subscriptionId, ...(s.userId ? { userId: s.userId } : {}), email: s.email, name: s.name, phone: s.phone,
    packageId: s.packageId, packageName: tier(s.packageId).name, currency, price: s.price ?? tier(s.packageId).prices[currency],
    status: s.status, monthsPaid: s.periodsPaid, createdAt: new Date(s.createdAt), updatedAt: new Date(s.updatedAt),
    ...(s.cancelAtEnd ? { cancelAtEnd: true } : {}), ...(s.endsAt ? { endsAt: new Date(s.endsAt) } : {}) };
}
export const planSummary = (r: SubRow): PlanSummary => ({ subscriptionId: r._id, packageId: r.packageId, packageName: r.packageName,
  status: r.status, currency: r.currency, price: r.price, monthsPaid: r.monthsPaid, updatedAt: r.updatedAt,
  ...(r.cancelAtEnd ? { cancelAtEnd: true } : {}), ...(r.endsAt ? { endsAt: r.endsAt } : {}) });

/** In-memory version with the same rules as MongoDB — for tests and local development without a database. */
export function memoryRecords(): Records & { users: Map<string, UserRow>; subs: Map<string, SubRow>; payments: Map<string, PaymentRow>; log: AdminLogRow[] } {
  const users = new Map<string, UserRow>(), subs = new Map<string, SubRow>(), payments = new Map<string, PaymentRow>();
  const log: AdminLogRow[] = [];
  return { users, subs, payments, log,
    adminSnapshot: async () => ({ users: [...users.values()], subs: [...subs.values()], payments: [...payments.values()] }),
    adminLog: async e => { log.push(e); },
    markRefunded: async (id, r) => { const p = payments.get(id); if (!p) return; const o = p.refunded; payments.set(id, { ...p, refunded: { amount: Math.round(((o?.amount || 0) + r.amount) * 100) / 100, at: r.at, refundIds: [...(o?.refundIds || []), r.refundId] } }); },
    user: async (u, signIn, at) => {
      const before = users.get(u.email);
      const { deletedAt: _wasDeleted, ...old } = before || ({} as Partial<UserRow>); // an account in use is never marked deleted
      users.set(u.email, { ...old, _id: u.email, userId: u.id, email: u.email, name: u.name, google: !!u.googleSub, createdAt: old.createdAt || new Date(u.createdAt),
        ...(signIn ? { lastSignIn: signIn, lastLoginAt: new Date(at ?? Date.now()) } : {}) });
      return !before ? "new" : before.deletedAt ? "returning" : "existing";
    },
    subscription: async r => {
      const old = subs.get(r._id);
      const activatedAt = old?.activatedAt || (r.monthsPaid >= 1 ? r.updatedAt : undefined);
      const endedAt = isEnded(r.status) ? old?.endedAt || r.updatedAt : undefined;
      subs.set(r._id, { ...r, ...(activatedAt ? { activatedAt } : {}), ...(endedAt ? { endedAt } : {}) });
      const u = r.userId ? [...users.values()].find(x => x.userId === r.userId) : undefined;
      if (u) users.set(u._id, { ...u, phone: r.phone, ...(r.status === "active" || u.plan?.subscriptionId === r._id ? { plan: planSummary(r) } : {}) });
    },
    payment: async p => { if (!payments.has(p._id)) payments.set(p._id, p); },
    markDeleted: async (id, at) => { for (const [k, u] of users) if (u.userId === id) users.set(k, { ...u, deletedAt: new Date(at) }); },
    claimNudges: async (now, limit) => {
      const due = [...users.values()].filter(u => nudgeDue(u, now)).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime()).slice(0, limit);
      return due.map(u => { const n = (u.nudges || 0) + 1; users.set(u._id, { ...u, lastNudgeAt: new Date(now), nudges: n }); return { userId: u.userId, email: u.email, name: u.name, nudges: n }; });
    },
    unsubscribe: async email => { const u = users.get(email); if (!u) return false; users.set(email, { ...u, unsubscribed: true }); return true; },
    trial: async (email, t) => { const u = users.get(email); if (!u) return; users.set(email, { ...u, ...(t.startedAt ? { trialAt: new Date(t.startedAt) } : {}), ...(t.used != null ? { trialUsed: t.used } : {}) }); },
    videoMade: async (id, v) => {
      for (const [k, u] of users) if (u.userId === id) { const o = u.videos || { count: 0, seconds: 0, costUsd: 0 }; users.set(k, { ...u, videos: { count: o.count + 1, seconds: o.seconds + v.seconds, costUsd: Math.round((o.costUsd + v.costUsd) * 1e4) / 1e4 } }); }
    },
    referral: async (id, patch) => {
      for (const [k, u] of users) if (u.userId === id) users.set(k, { ...u, ...(patch.referredBy ? { referredBy: patch.referredBy } : {}), ...(patch.earned ? { referralEarned: (u.referralEarned || 0) + patch.earned } : {}) });
    },
  };
}
