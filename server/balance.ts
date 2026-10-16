/* OpenRouter balance watchdog. Every customer key spends from Perri's one prepaid OpenRouter balance; if it runs dry,
   nobody can chat. Hourly (and at start) we read the balance — read-only — log it, and email the owner at most once a
   day when it's low. Set ALERT_EMAIL to change where the warning goes (default info@perri.in). */
import type { AppDeps } from "./auth";

export const LOW_BALANCE_USD = 5;
const RUN_EVERY_MS = 3600_000, FIRST_RUN_MS = 20_000;

/** What's left to spend (total bought − total used), in USD; null if OpenRouter couldn't be asked. */
export async function readBalance(d: AppDeps): Promise<number | null> {
  if (!d.env.OPENROUTER_MANAGEMENT_KEY) return null;
  try {
    const r = await d.fetch("https://openrouter.ai/api/v1/credits", { headers: { Authorization: "Bearer " + d.env.OPENROUTER_MANAGEMENT_KEY } });
    if (!r.ok) return null;
    const j = (await r.json()) as { data?: { total_credits?: number; total_usage?: number } };
    return Math.round(((j.data?.total_credits ?? 0) - (j.data?.total_usage ?? 0)) * 100) / 100;
  } catch { return null; }
}

/** One check: log the balance; when it's low, email the owner (once per day — the day's key is a lock). */
export async function checkBalance(d: AppDeps, now = d.now ? d.now() : Date.now()) {
  const left = await readBalance(d);
  if (left == null) return { left, alerted: false };
  const low = left < LOW_BALANCE_USD;
  console[low ? "warn" : "log"](`[perri] OpenRouter balance: $${left.toFixed(2)}${low ? " — LOW: top up at https://openrouter.ai/settings/credits or customers can't chat" : ""}`);
  if (!low) return { left, alerted: false };
  const day = new Date(now).toISOString().slice(0, 10);
  if (!(await d.store.set("balancealert:" + day, { left }, { onlyIfNew: true, ttlSec: 2 * 86400 }))) return { left, alerted: false };
  const to = (d.env as { ALERT_EMAIL?: string }).ALERT_EMAIL || "info@perri.in";
  try {
    await d.sendEmail(to, `Perri: OpenRouter balance is low ($${left.toFixed(2)})`,
      `Your OpenRouter balance is $${left.toFixed(2)}.\n\nEvery Perri plan spends from this balance. If it reaches $0, customers get an error when they chat.\n\nTop up now: https://openrouter.ai/settings/credits\n(Tip: turn on Auto Top-Up there so this doesn't happen again.)\n\n— Perri server`);
  } catch (e) { console.error("[perri] Low-balance alert email not sent:", (e as Error).message); }
  return { left, alerted: true };
}

export function startBalanceWatch(d: AppDeps) {
  const tick = () => { checkBalance(d).catch(e => console.error("[perri] Balance check failed:", (e as Error).message)); };
  setTimeout(tick, FIRST_RUN_MS).unref();
  setInterval(tick, RUN_EVERY_MS).unref();
}
