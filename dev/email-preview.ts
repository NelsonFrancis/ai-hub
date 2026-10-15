/* Writes every email template with sample data to email-previews/*.html, to open in a browser.
   Run: npm run emails:preview */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { signInCodeEmail, welcomeEmail, reminderEmail, referralEmail } from "../server/emails";

const site = "https://perri.in", out = "email-previews", unsub = `${site}/api/email/unsubscribe?e=asha%40example.com&t=${"0".repeat(64)}`;
const emails = {
  "1-sign-in-code": signInCodeEmail(site, "042917", 10),
  "2-welcome": welcomeEmail(site, "Asha Rao"),
  "3-welcome-back": welcomeEmail(site, "Asha Rao", true),
  "4-reminder-day-1": reminderEmail(site, "Asha Rao", true, unsub),
  "5-reminder-weekly": reminderEmail(site, "Asha Rao", false, unsub),
  "6-referral-friend": referralEmail(site, "Asha Rao", "friend", 10_000),
  "7-referral-sharer": referralEmail(site, "Asha Rao", "sharer", 10_000),
  "8-referral-sharer-banked": referralEmail(site, "Asha Rao", "sharer", 10_000, true),
};
mkdirSync(out, { recursive: true });
for (const [name, m] of Object.entries(emails)) {
  writeFileSync(join(out, name + ".html"), m.html);
  writeFileSync(join(out, name + ".txt"), `Subject: ${m.subject}\n\n${m.text}\n`);
}
console.log(`Wrote ${Object.keys(emails).length} emails to ${out}/ (open the .html files in a browser).`);
