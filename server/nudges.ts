/* "Pick a plan" reminder emails for people who signed up but never bought one:
   the first a day after sign-up, then one a week, until they buy, unsubscribe or delete their account.
   Who is due is decided by the reporting records (records.ts); every email carries a signed unsubscribe link. */
import { hmacHex, safeEqualHex } from "./core";
import { reminderEmail, siteUrl } from "./emails";
import type { AppDeps } from "./auth";

const RUN_EVERY_MS = 3600_000, FIRST_RUN_MS = 60_000, PER_RUN = 50;

/** Signature for an unsubscribe link: proves the link came from us without storing anything. */
export const unsubscribeSig = (d: AppDeps, email: string) => hmacHex(d.env.SESSION_SECRET, "unsubscribe:" + email.toLowerCase());
export const unsubscribeLink = (d: AppDeps, email: string) => `${siteUrl(d.env)}/api/email/unsubscribe?e=${encodeURIComponent(email)}&t=${unsubscribeSig(d, email)}`;
export const validUnsubscribe = (d: AppDeps, email: string, sig: string) => !!email && /^[0-9a-f]{64}$/.test(sig) && safeEqualHex(unsubscribeSig(d, email), sig);

/** The day-1 email for the first reminder, the weekly one after that (templates in emails.ts). */
export const nudgeEmail = (d: AppDeps, to: { email: string; name: string; nudges: number }) =>
  reminderEmail(siteUrl(d.env), to.name, to.nudges <= 1, unsubscribeLink(d, to.email));

/** Email everyone who is due. Each person is stamped before sending, so a failed send is retried next week, not every hour. */
export async function runNudges(d: AppDeps, now = d.now ? d.now() : Date.now()) {
  if (!d.records) return 0;
  const due = await d.records.claimNudges(now, PER_RUN);
  let sent = 0;
  for (const u of due) {
    const m = nudgeEmail(d, u);
    try { await d.sendEmail(u.email, m.subject, m.text, { html: m.html, headers: m.headers }); sent++; }
    catch (e) { console.error(`[perri] Reminder email to ${u.email} not sent:`, (e as Error).message); }
  }
  if (due.length) console.log(`[perri] Plan reminders: ${sent} of ${due.length} sent.`);
  return sent;
}

/** Hourly in-process job (plus one shortly after start). Never keeps the process alive on its own. */
export function startNudgeTimer(d: AppDeps) {
  let running = false;
  const tick = async () => { if (running) return; running = true; try { await runNudges(d); } catch (e) { console.error("[perri] Plan reminders failed:", (e as Error).message); } finally { running = false; } };
  setTimeout(tick, FIRST_RUN_MS).unref();
  setInterval(tick, RUN_EVERY_MS).unref();
}
