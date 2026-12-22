/* Referrals: every account has a link (perri.in/?ref=CODE). A brand-new account made from that link is tied to
   the sharer; when that friend pays for their first plan, both get REFERRAL_CREDITS added to this month's
   allowance — or, if the sharer has no plan yet, the credits wait in their bank until they start one.
   Bonus credits expire with the month like plan credits (the renewal resets the key's limit). */
import { randomBytes } from "node:crypto";
import { HttpError, record, addExtraCredits, activeSubOf, type Deps, type SubRecord } from "./core";
import { fromLegacyCredits } from "./pricing";
import { referralEmail, siteUrl } from "./emails";

/** Bonus for each side of a referral, on the Dec 2026 credit scale (≈ ₹10 of AI use — about 3 pictures). */
export const REFERRAL_CREDITS = 100;
const K = {
  code: (c: string) => "refcode:" + c,        // code → sharer's user id
  mine: (u: string) => "refmine:" + u,        // user id → their code
  by: (u: string) => "referredBy:" + u,       // friend → sharer (set once, at sign-up)
  friends: (u: string) => "referrals:" + u,   // sharer → friends who signed up
  granted: (u: string) => "refgrant:" + u,    // friend → rewarded already (once ever)
  bank: (u: string) => "refbank2:" + u,       // sharer's credits waiting for their first plan (new-scale credits)
  oldBank: (u: string) => "refbank:" + u,     // the same, counted in old ≈ token credits (before Dec 2026)
  earned: (u: string) => "refearned:" + u,    // sharer's total earned
};
const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"; // no 0/O, 1/I/L
const now = (d: Deps) => (d.now ? d.now() : Date.now());
const userOf = (d: Deps, id: string) => d.store.get<{ id: string; email: string; name: string }>("user:" + id);
export const cleanCode = (v: unknown) => (typeof v === "string" ? v.trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 12) : "");

/** The user's referral code, made the first time it's asked for. */
export async function referralCodeFor(d: Deps, userId: string): Promise<string> {
  const have = await d.store.get<string>(K.mine(userId)); if (have) return have;
  for (let i = 0; i < 6; i++) {
    const code = Array.from(randomBytes(8), b => ALPHABET[b % ALPHABET.length]).join("");
    if (!(await d.store.set(K.code(code), userId, { onlyIfNew: true }))) continue; // taken: try another
    if (await d.store.set(K.mine(userId), code, { onlyIfNew: true })) return code;
    await d.store.del(K.code(code)); // another request made theirs at the same moment
    return (await d.store.get<string>(K.mine(userId)))!;
  }
  throw new HttpError(503, "Please try again.");
}

/** At sign-up of a brand-new account: remember who invited them. Ignores bad codes and self-referrals; never overwrites. */
export async function attachReferral(d: Deps, newUserId: string, code: unknown) {
  const c = cleanCode(code); if (!c) return false;
  const sharer = await d.store.get<string>(K.code(c));
  if (!sharer || sharer === newUserId) return false;
  if (!(await d.store.set(K.by(newUserId), sharer, { onlyIfNew: true }))) return false;
  const friends = (await d.store.get<string[]>(K.friends(sharer))) || [];
  await d.store.set(K.friends(sharer), [...friends, newUserId].slice(-5000));
  const s = await userOf(d, sharer);
  if (s) await record(d, r => r.referral(newUserId, { referredBy: s.email }));
  return true;
}

const addBonus = (d: Deps, sub: SubRecord, credits: number) => addExtraCredits(d, sub, credits, "bonus");

async function tell(d: Deps, userId: string, role: "friend" | "sharer", banked = false) {
  const u = await userOf(d, userId); if (!u || !d.sendEmail) return;
  const m = referralEmail(siteUrl(d.env as { APP_URL?: string }), u.name, role, REFERRAL_CREDITS, banked);
  try { await d.sendEmail(u.email, m.subject, m.text, { html: m.html }); } catch (e) { console.error(`[perri] Referral email to ${u.email} not sent:`, (e as Error).message); }
}

/** A plan was just paid for (first payment of a subscription). Runs at checkout and again from the webhook — safe twice. */
export async function referralRewards(d: Deps, sub: SubRecord) {
  if (!sub.userId || sub.periodsPaid < 1 || !sub.keyHash) return;
  try { await applyBank(d, sub); } catch (e) { console.error("[perri] Couldn't add banked referral credits:", (e as Error).message); }
  try { await grant(d, sub); } catch (e) { console.error("[perri] Referral reward failed:", (e as Error).message); }
}

/** The sharer starts a plan: credits that were waiting go into it now. */
async function applyBank(d: Deps, sub: SubRecord) {
  const old = (await d.store.get<number>(K.oldBank(sub.userId!))) || 0;
  const waiting = ((await d.store.get<number>(K.bank(sub.userId!))) || 0) + fromLegacyCredits(old); if (!waiting) return;
  await d.store.del(K.bank(sub.userId!)); if (old) await d.store.del(K.oldBank(sub.userId!));
  await addBonus(d, sub, waiting);
}

/** The friend's first paid plan: both get the reward, once per friend ever. */
async function grant(d: Deps, sub: SubRecord) {
  const friend = sub.userId!, sharer = await d.store.get<string>(K.by(friend)); if (!sharer) return;
  if (!(await d.store.set(K.granted(friend), { at: now(d), subscriptionId: sub.subscriptionId }, { onlyIfNew: true }))) return; // already rewarded
  await addBonus(d, sub, REFERRAL_CREDITS);
  const sharerSub = await activeSubOf(d, sharer);
  if (sharerSub) await addBonus(d, sharerSub, REFERRAL_CREDITS);
  else await d.store.set(K.bank(sharer), ((await d.store.get<number>(K.bank(sharer))) || 0) + REFERRAL_CREDITS);
  await d.store.set(K.earned(sharer), ((await d.store.get<number>(K.earned(sharer))) || 0) + REFERRAL_CREDITS);
  await record(d, r => r.referral(sharer, { earned: REFERRAL_CREDITS }));
  await tell(d, friend, "friend");
  await tell(d, sharer, "sharer", !sharerSub);
}

/** For "Invite friends": the link and how it's going. */
export async function handleReferralStatus(d: Deps, userId: string) {
  const code = await referralCodeFor(d, userId);
  const friends = (await d.store.get<string[]>(K.friends(userId))) || [];
  const bought = (await Promise.all(friends.map(f => d.store.get(K.granted(f))))).filter(Boolean).length;
  return {
    code, link: `${siteUrl(d.env as { APP_URL?: string })}/?ref=${code}`, credits: REFERRAL_CREDITS,
    joined: friends.length, bought,
    earned: (await d.store.get<number>(K.earned(userId))) || 0, banked: ((await d.store.get<number>(K.bank(userId))) || 0) + fromLegacyCredits((await d.store.get<number>(K.oldBank(userId))) || 0),
  };
}
