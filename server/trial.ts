/* Free trial: 10 messages on fast models for every signed-in account that has never bought a plan.
   Chats go from the browser straight to OpenRouter, so the trial is a small key with a hard money cap (TRIAL_USD) —
   even someone who pulls the key out of the browser can't spend more. The message count lives here on the server,
   so clearing the browser or switching devices doesn't reset it. One trial per account, per device and 3 per IP a day. */
import { createHash } from "node:crypto";
import { HttpError, rateLimit, orCreateKey, orUpdateKey, encrypt, decrypt, planForUser, record, type Deps, type SubRecord } from "./core";
import { TRIAL_MESSAGES, TRIAL_USD, TRIAL_MODELS } from "./pricing";

interface TrialRec { keyHash: string; keyEnc: string; used: number; startedAt: number; ended?: boolean }
const K = {
  trial: (userId: string) => "trial:" + userId,
  device: (id: string) => "trialdev:" + id,
  ip: (ip: string, day: number) => `trialip:${createHash("sha256").update(ip || "unknown").digest("hex").slice(0, 16)}:${day}`,
  lock: (userId: string) => "triallock:" + userId,
};
const now = (d: Deps) => (d.now ? d.now() : Date.now());
const DEVICE = /^[a-z0-9]{16,64}$/i, PER_IP_PER_DAY = 3;

export type TrialView = { left: number; total: number; key: string; models: string[] } | { available: true; total: number; models: string[] } | null;
const view = (d: Deps, r: TrialRec): TrialView =>
  ({ left: Math.max(0, TRIAL_MESSAGES - r.used), total: TRIAL_MESSAGES, key: decrypt(d.env.KEY_ENCRYPTION_SECRET, r.keyEnc), models: TRIAL_MODELS });

/** What the app should show: the running trial, "you can start one", or nothing (has/had a plan, or the trial ended). */
export async function trialView(d: Deps, userId: string): Promise<TrialView> {
  if (await planForUser(d, userId)) return null;
  const r = await d.store.get<TrialRec>(K.trial(userId));
  if (r) return r.ended ? null : view(d, r);
  return { available: true, total: TRIAL_MESSAGES, models: TRIAL_MODELS };
}

export async function startTrial(d: Deps, user: { id: string; email: string }, body: unknown, ip = "") {
  await rateLimit(d, ip, "trial", 20);
  if (await planForUser(d, user.id)) throw new HttpError(409, "You already have a plan — no trial needed.");
  const have = await d.store.get<TrialRec>(K.trial(user.id));
  if (have) { if (have.ended) throw new HttpError(409, "Your free trial has ended — pick a plan to keep chatting."); return view(d, have); }
  const device = String((body as Record<string, unknown> | null)?.device || "");
  if (!DEVICE.test(device)) throw new HttpError(400, "Couldn't start the free trial. Please reload and try again.");
  if (await d.store.get(K.device(device))) throw new HttpError(409, "This device has already used a free trial. Pick a plan to keep chatting.");
  const day = Math.floor(now(d) / 86_400_000), ipKey = K.ip(ip, day), fromIp = (await d.store.get<number>(ipKey)) || 0;
  if (fromIp >= PER_IP_PER_DAY) throw new HttpError(429, "Too many free trials from this network today. Please try again tomorrow or pick a plan.");
  if (!(await d.store.set(K.lock(user.id), 1, { onlyIfNew: true, ttlSec: 60 }))) throw new HttpError(409, "Your free trial is being set up — try again in a moment.");
  try {
    const again = await d.store.get<TrialRec>(K.trial(user.id)); if (again) return view(d, again);
    const { key, hash } = await orCreateKey(d, `perri-trial-${user.id}`, TRIAL_USD);
    const rec: TrialRec = { keyHash: hash, keyEnc: encrypt(d.env.KEY_ENCRYPTION_SECRET, key), used: 0, startedAt: now(d) };
    await d.store.set(K.trial(user.id), rec);
    await d.store.set(K.device(device), { userId: user.id, at: now(d) });
    await d.store.set(ipKey, fromIp + 1, { ttlSec: 2 * 86_400 });
    await record(d, r => r.trial(user.email, { startedAt: rec.startedAt, used: 0 }));
    return view(d, rec);
  } finally { await d.store.del(K.lock(user.id)); }
}

/** Before each trial reply (n = how many replies: 1, or 2–3 when comparing). */
export async function useTrial(d: Deps, user: { id: string; email: string }, body: unknown) {
  const n = Math.round(Number((body as Record<string, unknown> | null)?.count) || 1);
  if (!(n >= 1 && n <= 3)) throw new HttpError(400, "Invalid request.");
  const r = await d.store.get<TrialRec>(K.trial(user.id));
  if (!r || r.ended) throw new HttpError(409, "There's no free trial on this account. Pick a plan to keep chatting.");
  const left = TRIAL_MESSAGES - r.used;
  if (left <= 0) throw new HttpError(402, `You've used your ${TRIAL_MESSAGES} free messages — pick a plan to keep chatting.`);
  if (n > left) throw new HttpError(402, `You have ${left} free message${left === 1 ? "" : "s"} left — compare fewer models, or pick a plan.`);
  r.used += n; await d.store.set(K.trial(user.id), r);
  await record(d, x => x.trial(user.email, { used: r.used }));
  return { left: TRIAL_MESSAGES - r.used, total: TRIAL_MESSAGES };
}

/** A plan was bought: the trial key stops working and the trial is over. */
export async function endTrial(d: Deps, sub: Pick<SubRecord, "userId">) {
  if (!sub.userId) return;
  const r = await d.store.get<TrialRec>(K.trial(sub.userId)); if (!r || r.ended) return;
  try { await orUpdateKey(d, r.keyHash, { disabled: true }); } catch (e) { console.error("[perri] Couldn't disable a trial key:", (e as Error).message); }
  await d.store.set(K.trial(sub.userId), { ...r, ended: true });
}
