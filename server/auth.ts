/* Accounts: sign in with Google or a one-time email code. Platform-independent so it can be unit-tested.
   Sessions are random tokens kept in an httpOnly cookie; only their SHA-256 hash is stored. */
import { createHash, randomBytes, randomInt } from "node:crypto";
import { HttpError, hmacHex, safeEqualHex, rateLimit, planForUser, record, type Env } from "./core";
import { trialView } from "./trial";
import type { SignIn } from "./records";
import { signInCodeEmail, welcomeEmail, siteUrl } from "./emails";
import { attachReferral } from "./referrals";
import { removeSyncedData, type SyncDeps } from "./sync";
import { removeMedia, type MediaEnv } from "./media";

export interface AppEnv extends Env, MediaEnv { SESSION_SECRET: string; GOOGLE_CLIENT_ID?: string; RESEND_API_KEY?: string; EMAIL_FROM?: string; /** links in emails; default https://perri.in */ APP_URL?: string }
export interface GoogleProfile { sub: string; email: string; emailVerified: boolean; name: string }
export interface AppDeps extends SyncDeps {
  env: AppEnv;
  verifyGoogle(idToken: string): Promise<GoogleProfile>;
  sendEmail(to: string, subject: string, text: string, opts?: { html?: string; headers?: Record<string, string> }): Promise<void>;
}
export interface User { id: string; email: string; name: string; googleSub?: string; createdAt: number }

export const SESSION_DAYS = 30;
const OTP_MINUTES = 10, OTP_TRIES = 5;
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,24}$/;
const now = (d: AppDeps) => (d.now ? d.now() : Date.now());
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const cleanEmail = (v: unknown) => (typeof v === "string" ? v.trim().toLowerCase().slice(0, 254) : "");
const K = { user: (id: string) => "user:" + id, email: (e: string) => "email:" + e, google: (s: string) => "google:" + s, session: (h: string) => "session:" + h, otp: (e: string) => "otp:" + e };
const publicUser = (u: User) => ({ id: u.id, email: u.email, name: u.name, google: !!u.googleSub });

function secret(d: AppDeps) { const s = d.env.SESSION_SECRET; if (!s || s.length < 32) throw new HttpError(500, "SESSION_SECRET must be at least 32 characters"); return s; }

/* ---------- users ---------- */
async function findOrCreateUser(d: AppDeps, email: string, name: string, googleSub?: string): Promise<{ user: User; created: boolean }> {
  if (googleSub) { const id = await d.store.get<string>(K.google(googleSub)); const u = id && await d.store.get<User>(K.user(id)); if (u) return { user: u, created: false }; }
  let created = false;
  const existingId = await d.store.get<string>(K.email(email));
  let user = existingId ? await d.store.get<User>(K.user(existingId)) : null;
  if (!user) {
    const fresh: User = { id: randomBytes(12).toString("hex"), email, name: name.slice(0, 80) || email.split("@")[0], createdAt: now(d) };
    await d.store.set(K.user(fresh.id), fresh);
    // a leftover email entry pointing at a deleted account is simply replaced
    if (await d.store.set(K.email(email), fresh.id, existingId ? undefined : { onlyIfNew: true })) { user = fresh; created = true; }
    else { // two sign-ins raced; keep the account that won
      await d.store.del(K.user(fresh.id));
      user = await d.store.get<User>(K.user((await d.store.get<string>(K.email(email)))!));
      if (!user) throw new HttpError(503, "Please try again.");
    }
  }
  if (googleSub && user.googleSub !== googleSub) { user = { ...user, googleSub }; await d.store.set(K.user(user.id), user); await d.store.set(K.google(googleSub), user.id); }
  return { user, created };
}

/** ref: a referral code the person arrived with — it only counts for a brand-new account. */
async function createSession(d: AppDeps, { user, created }: { user: User; created: boolean }, signIn: SignIn, ref?: unknown) {
  const token = randomBytes(32).toString("hex");
  await d.store.set(K.session(sha(token)), { userId: user.id, createdAt: now(d) }, { ttlSec: SESSION_DAYS * 86400 });
  // a brand-new account gets Welcome — or Welcome back if this email had an account before and deleted it (the records remember)
  let seen = (created ? "new" : "existing") as "new" | "returning" | "existing";
  await record(d, async r => { const s = await r.user(user, signIn, now(d)); if (created) seen = s; });
  if (seen === "new" && ref) { try { await attachReferral(d, user.id, ref); } catch (e) { console.error("[perri] Referral not recorded:", (e as Error).message); } }
  if (seen !== "existing") {
    const m = welcomeEmail(siteUrl(d.env), user.name, seen === "returning");
    try { await d.sendEmail(user.email, m.subject, m.text, { html: m.html }); }
    catch (e) { console.error(`[perri] Welcome email to ${user.email} not sent:`, (e as Error).message); } // never blocks sign-in
  }
  return { token, user: publicUser(user) };
}

/** The signed-in user and when they signed in (the admin panel wants a recent sign-in). */
export async function sessionInfo(d: AppDeps, token: string | undefined): Promise<{ user: User; createdAt: number } | null> {
  if (!token || !/^[0-9a-f]{64}$/.test(token)) return null;
  const s = await d.store.get<{ userId: string; createdAt: number }>(K.session(sha(token)));
  const user = s ? await d.store.get<User>(K.user(s.userId)) : null;
  return user && s ? { user, createdAt: s.createdAt } : null;
}

/** The signed-in user for a session cookie, or null. Deleted accounts lose their sessions automatically. */
export async function userFromSession(d: AppDeps, token: string | undefined): Promise<User | null> {
  if (!token || !/^[0-9a-f]{64}$/.test(token)) return null;
  const s = await d.store.get<{ userId: string }>(K.session(sha(token)));
  return s ? d.store.get<User>(K.user(s.userId)) : null;
}

/* ---------- email one-time code ---------- */
export async function startEmailLogin(d: AppDeps, body: unknown, ip = "") {
  const email = cleanEmail((body as Record<string, unknown> | null)?.email);
  if (!EMAIL.test(email)) throw new HttpError(400, "Enter a valid email address.");
  await rateLimit(d, ip, "otp-ip", 20);
  await rateLimit(d, email, "otp-email", 5);
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  await d.store.set(K.otp(email), { hash: hmacHex(secret(d), email + ":" + code), tries: 0 }, { ttlSec: OTP_MINUTES * 60 });
  const m = signInCodeEmail(siteUrl(d.env), code, OTP_MINUTES);
  await d.sendEmail(email, m.subject, m.text, { html: m.html });
  return { sent: true };
}

export async function verifyEmailLogin(d: AppDeps, body: unknown, ip = "") {
  const b = (body || {}) as Record<string, unknown>;
  const email = cleanEmail(b.email), code = typeof b.code === "string" ? b.code.replace(/\s/g, "") : "";
  await rateLimit(d, ip, "otp-verify", 40);
  const wrong = new HttpError(400, "That code is wrong or has expired. Ask for a new one.");
  if (!EMAIL.test(email) || !/^\d{6}$/.test(code)) throw wrong;
  const otp = await d.store.get<{ hash: string; tries: number }>(K.otp(email));
  if (!otp) throw wrong;
  if (!safeEqualHex(hmacHex(secret(d), email + ":" + code), otp.hash)) {
    if (otp.tries + 1 >= OTP_TRIES) await d.store.del(K.otp(email)); // too many guesses: the code stops working
    else await d.store.set(K.otp(email), { ...otp, tries: otp.tries + 1 }, { ttlSec: OTP_MINUTES * 60 });
    throw wrong;
  }
  await d.store.del(K.otp(email)); // one use only
  return createSession(d, await findOrCreateUser(d, email, ""), "email", b.ref);
}

/* ---------- Google ---------- */
export async function googleLogin(d: AppDeps, body: unknown, ip = "") {
  await rateLimit(d, ip, "google", 60);
  if (!d.env.GOOGLE_CLIENT_ID) throw new HttpError(503, "Google sign-in isn't set up yet.");
  const credential = (body as Record<string, unknown> | null)?.credential;
  if (typeof credential !== "string" || credential.length > 4096) throw new HttpError(400, "Google sign-in failed. Please try again.");
  let g: GoogleProfile;
  try { g = await d.verifyGoogle(credential); } catch { throw new HttpError(401, "Google sign-in failed. Please try again."); }
  const email = cleanEmail(g.email);
  if (!g.emailVerified || !EMAIL.test(email)) throw new HttpError(401, "Your Google account's email isn't verified.");
  return createSession(d, await findOrCreateUser(d, email, g.name || "", g.sub), "google", (body as Record<string, unknown> | null)?.ref);
}

/* ---------- session & account ---------- */
export async function logout(d: AppDeps, token: string | undefined) { if (token && /^[0-9a-f]{64}$/.test(token)) await d.store.del(K.session(sha(token))); return { ok: true }; }

export async function me(d: AppDeps, user: User | null) {
  if (!user) return { user: null, plan: null, trial: null };
  const plan = await planForUser(d, user.id);
  return { user: publicUser(user), plan, trial: plan ? null : await trialView(d, user.id) };
}

/** Removes the sign-in, synced chats and profile. The user's record is kept, marked deleted, along with billing records (tax and refunds). */
export async function deleteAccount(d: AppDeps, user: User) {
  const plan = await planForUser(d, user.id);
  if (plan?.status === "active") throw new HttpError(409, "Cancel your plan first (use the link in your Razorpay email), then delete your account.");
  await removeSyncedData(d, user.id);
  await removeMedia(d, user.id); // saved pictures and videos
  await d.store.del(K.email(user.email));
  if (user.googleSub) await d.store.del(K.google(user.googleSub));
  await d.store.del(K.user(user.id));
  await record(d, r => r.markDeleted(user.id, now(d)));
  return { ok: true };
}
