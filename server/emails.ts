/* Perri's emails: one branded layout (logo, theme, footer) and every template, each with a plain-text version.
   Email apps ignore stylesheets and web fonts, so this is table layout with inline styles only. */
import { TIERS, TRIAL_MESSAGES } from "./pricing";

/** Base address for links and the logo in emails (APP_URL, default https://perri.in). */
export const siteUrl = (env: { APP_URL?: string }) => (env.APP_URL || "https://perri.in").replace(/\/+$/, "");

export interface Email { subject: string; text: string; html: string; headers?: Record<string, string> }

/* the app's light theme (public/legal.css) with the logo's blue */
const C = { bg: "#FAF8F5", card: "#FFFFFF", ink: "#292621", muted: "#716A62", line: "#E5DFD6", soft: "#F1EDE7", accent: "#0E62F7", accentSoft: "#EAF1FF" };
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
export const esc = (s: string) => s.replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);
const firstName = (name?: string) => (name || "").trim().split(/\s+/)[0] || "there";
const starterFrom = () => `₹${TIERS.starter.prices.INR.toLocaleString("en-IN")} / $${TIERS.starter.prices.USD} a month`;

const p = (html: string, extra = "") => `<p style="margin:0 0 16px;font:16px/1.6 ${FONT};color:${C.ink};${extra}">${html}</p>`;
const h1 = (html: string) => `<h1 style="margin:0 0 14px;font:700 24px/1.3 ${FONT};color:${C.ink};letter-spacing:-.3px">${html}</h1>`;
const button = (href: string, label: string, last = false) =>
  `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 ${last ? 0 : 22}px"><tr><td style="border-radius:10px;background:${C.accent}">` +
  `<a href="${esc(href)}" style="display:inline-block;padding:13px 24px;font:600 15px/1 ${FONT};color:#FFFFFF;text-decoration:none;border-radius:10px">${esc(label)}</a></td></tr></table>`;
const points = (items: [string, string][]) =>
  `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:4px 0 22px">` +
  items.map(([icon, text]) => `<tr><td width="36" valign="top" style="padding:6px 0;font:18px/1.4 ${FONT}">${icon}</td><td style="padding:6px 0;font:15px/1.55 ${FONT};color:${C.ink}">${text}</td></tr>`).join("") + `</table>`;

/** The shared frame: logo header, white card, footer. preview = the snippet inbox apps show next to the subject. */
function layout(site: string, o: { preview: string; body: string; footerNote?: string; unsubscribe?: string }) {
  const year = new Date().getFullYear();
  const footer = [
    o.footerNote ? esc(o.footerNote) : "",
    o.unsubscribe ? `Don't want these emails? <a href="${esc(o.unsubscribe)}" style="color:${C.muted};text-decoration:underline">Unsubscribe</a>.` : "",
    `© ${year} Perri · <a href="${esc(site)}" style="color:${C.muted};text-decoration:none">perri.in</a> · <a href="mailto:info@perri.in" style="color:${C.muted};text-decoration:none">info@perri.in</a>`,
  ].filter(Boolean).map(line => `<p style="margin:0 0 6px;font:12px/1.6 ${FONT};color:${C.muted}">${line}</p>`).join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>Perri</title></head>` +
    `<body style="margin:0;padding:0;background:${C.bg}">` +
    `<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${esc(o.preview)}&#8199;&#65279;&#847;&#8199;&#65279;&#847;</div>` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${C.bg}"><tr><td align="center" style="padding:32px 16px">` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px">` +
    `<tr><td style="padding:0 4px 18px"><a href="${esc(site)}" style="text-decoration:none;color:${C.ink}"><img src="${esc(site)}/logo.png" width="36" height="36" alt="" style="vertical-align:middle;border:0">` +
    `<span style="vertical-align:middle;margin-left:10px;font:700 20px/1 ${FONT};color:${C.ink};letter-spacing:-.4px">Perri</span></a></td></tr>` +
    `<tr><td style="background:${C.card};border:1px solid ${C.line};border-radius:16px;padding:32px 30px">${o.body}</td></tr>` +
    `<tr><td style="padding:20px 6px 0">${footer}</td></tr>` +
    `</table></td></tr></table></body></html>`;
}

/* ---------------- templates ---------------- */
export function signInCodeEmail(site: string, code: string, minutes: number): Email {
  const spaced = code.split("").join(" ");
  return {
    subject: `${code} is your Perri sign-in code`,
    text: `Your Perri sign-in code is ${code}\n\nIt works for ${minutes} minutes. If you didn't ask for it, you can ignore this email.`,
    html: layout(site, {
      preview: `Your sign-in code is ${code}. It works for ${minutes} minutes.`,
      footerNote: "You're getting this because someone asked to sign in to Perri with this email address.",
      body: h1("Your sign-in code") + p("Enter this code in Perri to sign in:") +
        `<div style="margin:6px 0 22px;padding:18px 0;background:${C.accentSoft};border-radius:12px;text-align:center;font:700 32px/1 'SFMono-Regular',Consolas,'Liberation Mono',Menlo,monospace;letter-spacing:6px;color:${C.accent}">${esc(spaced)}</div>` +
        p(`It works for ${minutes} minutes. If you didn't ask for it, you can safely ignore this email.`, `color:${C.muted};font-size:14px;margin:0`),
    }),
  };
}

const welcomePoints = (): [string, string][] => [
  ["💬", "<b>Chat with ChatGPT, Claude, Gemini and more</b> — all in one place, no API keys or setup."],
  ["⚖️", "<b>Compare answers side by side</b> and keep the best one."],
  ["🔄", "<b>Your chats sync</b> across your devices whenever you're signed in."],
];
export function welcomeEmail(site: string, name: string, returning = false): Email {
  const who = firstName(name), plans = `${site}/?plans`;
  const intro = returning
    ? `Your Perri account is ready again. Chats from before were removed when you deleted your account, so this is a fresh start.`
    : `Thanks for joining Perri — one place to use the world's best AI models.`;
  return {
    subject: returning ? "Welcome back to Perri" : "Welcome to Perri",
    text: `Hi ${who},\n\n${intro}\n\n- Chat with ChatGPT, Claude, Gemini and more — all in one place, no API keys or setup.\n- Compare answers side by side and keep the best one.\n- Your chats sync across your devices whenever you're signed in.\n\nStart chatting: ${site}\nSee plans (from ${starterFrom()}): ${plans}\n\n— The Perri team`,
    html: layout(site, {
      preview: returning ? "Your account is ready again — pick up where you like." : "One place for ChatGPT, Claude, Gemini and more.",
      footerNote: "You're getting this because you created a Perri account.",
      body: h1(returning ? `Welcome back, ${esc(who)}` : `Welcome to Perri, ${esc(who)}`) + p(esc(intro)) + points(welcomePoints()) +
        button(site, "Start chatting") +
        p(`Plans start at ${esc(starterFrom())}. <a href="${esc(plans)}" style="color:${C.accent}">See plans</a>`, `color:${C.muted};font-size:14px;margin:0`),
    }),
  };
}

/** Referral reward. friend = joined through a link and bought; sharer = their friend bought. banked = sharer has no plan yet. */
export function referralEmail(site: string, name: string, role: "friend" | "sharer", credits: number, banked = false): Email {
  const who = firstName(name), n = credits.toLocaleString("en-IN");
  const intro = role === "friend"
    ? `Thanks for joining Perri through a friend's invite. We've added ${n} bonus credits to this month's allowance.`
    : banked
      ? `A friend you invited just bought a Perri plan. You've earned ${n} bonus credits — they'll be added to your allowance as soon as you start a plan.`
      : `A friend you invited just bought a Perri plan, so we've added ${n} bonus credits to this month's allowance.`;
  const note = "Bonus credits count toward the month they're added and don't carry over.";
  const cta = role === "sharer" && banked ? { href: `${site}/?plans`, label: "See plans" } : { href: site, label: "Start chatting" };
  return {
    subject: `You earned ${n} bonus credits`,
    text: `Hi ${who},\n\n${intro}\n\n${note}\n\n${cta.label}: ${cta.href}\n\nInvite more friends from Your account → Invite friends — you both get ${n} credits each time.\n\n— The Perri team`,
    html: layout(site, {
      preview: `${n} bonus credits ${banked ? "are waiting for you" : "added to your Perri allowance"}.`,
      footerNote: "You're getting this because of Perri's invite-a-friend programme.",
      body: h1(`You earned ${esc(n)} bonus credits`) + p(`Hi ${esc(who)},`) + p(esc(intro)) +
        `<div style="margin:2px 0 20px;padding:16px 0;background:${C.accentSoft};border-radius:12px;text-align:center;font:700 26px/1 ${FONT};color:${C.accent}">+${esc(n)} credits</div>` +
        p(esc(note), `color:${C.muted};font-size:14px`) + button(cta.href, cta.label) +
        p(`Invite more friends from <b>Your account → Invite friends</b> — you both get ${esc(n)} credits each time.`, `color:${C.muted};font-size:14px;margin:0`),
    }),
  };
}

/** "Pick a plan" reminders: first = a day after sign-up, otherwise the weekly one. */
export function reminderEmail(site: string, name: string, first: boolean, unsubscribe: string): Email {
  const who = firstName(name), plans = `${site}/?plans`;
  const offer = `Plans start at ${starterFrom()} (Starter), with a monthly credit allowance you can use across every model. Cancel any time.`;
  const trial = `Not sure yet? Every account gets ${TRIAL_MESSAGES} free messages on fast models like Claude Haiku and GPT-6 Luna — just open Perri and start chatting.`;
  const intro = first
    ? "Thanks for signing up to Perri. To start chatting with ChatGPT, Claude, Gemini and more, pick a plan — no API keys or setup needed."
    : "Just a reminder: with a Perri plan you can use ChatGPT, Claude, Gemini and more in one place, compare their answers side by side, and keep your chats in sync across your devices.";
  return {
    subject: first ? "Your Perri account is ready — pick a plan to start" : "Still thinking it over? Your Perri plan is one click away",
    text: `Hi ${who},\n\n${intro}\n\n${trial}\n\n${offer}\n\nSee plans: ${plans}\n\n— The Perri team\n${site}\n\nDon't want these emails? Unsubscribe: ${unsubscribe}`,
    html: layout(site, {
      preview: first ? `Pick a plan and start chatting — from ${starterFrom()}.` : `Your plan is one click away — from ${starterFrom()}.`,
      unsubscribe,
      body: h1(first ? "Your account is ready" : "Still thinking it over?") + p(`Hi ${esc(who)},`) + p(esc(intro)) + p(esc(trial)) + p(esc(offer)) + button(plans, "See plans", true),
    }),
    // lets Gmail / Yahoo show their own one-click "Unsubscribe" button
    headers: { "List-Unsubscribe": `<${unsubscribe}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
  };
}
