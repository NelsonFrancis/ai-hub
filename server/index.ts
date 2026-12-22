/* Production entry point (Render, Railway or any Node host): MongoDB + Google + Resend + the HTTP app.
   Local: `npm run dev` (reads .env if there is one — without MONGODB_URI it uses temporary in-memory storage).
   Hosted: `npm start` with the variables set in the dashboard. */
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { createGoogleVerifier } from "./google";
import { connectMongo } from "./mongo";
import { memoryStore, memoryChats } from "./memory";
import { memoryRecords } from "./records";
import { createApp } from "./app";
import { startNudgeTimer } from "./nudges";
import { startBalanceWatch } from "./balance";
import { HttpError, startRazorpaySync } from "./core";
import { startMediaCleanup } from "./media";
import { indexNowOnStart } from "./seo";
import type { AppDeps, AppEnv } from "./auth";

// Render sets RENDER=true: treat it as production even if NODE_ENV was forgotten (Secure cookies, HSTS, real secrets)
const production = process.env.NODE_ENV === "production" || process.env.RENDER === "true";
if (!production) { try { process.loadEnvFile(".env"); } catch { /* no .env yet — fine for local development */ } }
const env = process.env as unknown as AppEnv & { MONGODB_URI?: string; MONGODB_DB?: string; PORT?: string };

if (production) {
  const missing = ["MONGODB_URI", "SESSION_SECRET"].filter(k => !(env as unknown as Record<string, string | undefined>)[k]);
  if (missing.length) { console.error("[perri] Missing environment variables: " + missing.join(", ") + " — set them in your host's dashboard (see .env.example)"); process.exit(1); }
} else if (!env.SESSION_SECRET) {
  env.SESSION_SECRET = randomBytes(32).toString("hex"); // dev only: sign-ins last until the server restarts
}

const inMemory = () => ({ store: memoryStore(), chats: memoryChats(), records: memoryRecords(), ping: async () => undefined, close: async () => undefined });
/** Plain-language reason for a failed MongoDB connection (the driver's own error is hundreds of lines long). */
function explainMongoError(e: unknown) {
  const msg = String((e as Error)?.message || e);
  if (/alert number 80|tlsv1 alert internal error|ReplicaSetNoPrimary|Server selection timed out/i.test(msg))
    return "MongoDB Atlas refused the connection. Most likely this computer's IP address isn't allowed:\n" +
      "         Atlas → Network Access → Add IP Address → \"Add current IP address\" (or 0.0.0.0/0 for Render), wait ~1 minute, restart.";
  if (/bad auth|authentication failed/i.test(msg)) return "MongoDB rejected the username or password in MONGODB_URI (Atlas → Database Access).";
  if (/ENOTFOUND|querySrv/i.test(msg)) return "Couldn't find the MongoDB cluster — check the host name in MONGODB_URI and your internet connection.";
  return "Couldn't connect to MongoDB: " + msg.split("\n")[0];
}
let db: Awaited<ReturnType<typeof connectMongo>> | ReturnType<typeof inMemory>;
if (!env.MONGODB_URI) {
  console.warn("[perri] No MONGODB_URI — using temporary in-memory storage. Accounts and synced chats are lost when the server stops.\n" +
    "         To use MongoDB: copy .env.example to .env and fill in MONGODB_URI (see SETUP.md).");
  db = inMemory();
} else {
  console.log("[perri] Connecting to MongoDB…");
  try { db = await connectMongo(env.MONGODB_URI, env.MONGODB_DB || "aihub"); console.log("[perri] MongoDB connected."); }
  catch (e) {
    console.error("[perri] " + explainMongoError(e));
    if (production) process.exit(1);
    console.warn("[perri] Continuing with temporary in-memory storage so you can keep working (development only).");
    db = inMemory();
  }
}
if (!production && !env.GOOGLE_CLIENT_ID) console.warn("[perri] Google sign-in off (no GOOGLE_CLIENT_ID in .env) — only email codes are offered. See SETUP.md step 2.");
const verifyGoogleIdToken = createGoogleVerifier(fetch);

/** Resend's refusal in plain words, with the usual fix (the raw reply is kept at the end). */
function explainResendError(status: number, body: string) {
  let msg = body; try { msg = (JSON.parse(body) as { message?: string }).message || body; } catch { /* not JSON */ }
  const from = env.EMAIL_FROM || "(EMAIL_FROM is empty)";
  if (status === 401 || /api key/i.test(msg)) return `Resend rejected RESEND_API_KEY (${status}). Create a new key at resend.com/api-keys. Resend said: ${msg}`;
  if (/domain.*not verified|verify a domain|testing emails|own email address/i.test(msg))
    return `Resend won't send from ${from} because its domain isn't verified (${status}). Verify perri.in at resend.com/domains and set EMAIL_FROM to e.g. "Perri <login@perri.in>". Resend said: ${msg}`;
  if (/from/i.test(msg) && /invalid/i.test(msg)) return `EMAIL_FROM looks invalid: ${from} (${status}). Use the form "Perri <login@perri.in>". Resend said: ${msg}`;
  return `Resend error ${status}: ${msg}`;
}

const deps: AppDeps = {
  store: db.store, chats: db.chats, records: db.records, env, fetch,
  verifyGoogle: idToken => verifyGoogleIdToken(idToken, env.GOOGLE_CLIENT_ID),
  sendEmail: async (to, subject, text, opts) => {
    if (!production) console.log(`[dev email] to ${to}: ${subject}`); // local: the code is always in the terminal too
    let problem = "";
    try {
      const r = await fetch("https://api.resend.com/emails", { method: "POST", headers: { Authorization: "Bearer " + env.RESEND_API_KEY, "Content-Type": "application/json" },
        body: JSON.stringify({ from: env.EMAIL_FROM, to: [to], subject, text, ...(opts?.html ? { html: opts.html } : {}), ...(opts?.headers ? { headers: opts.headers } : {}) }) });
      if (!r.ok) problem = explainResendError(r.status, await r.text().catch(() => ""));
    } catch (e) { problem = "Couldn't reach Resend: " + (e as Error).message; }
    if (!problem) return;
    console.error("[perri] Email not sent — " + problem);
    if (!production) { console.warn("[perri] (development) Continuing anyway: use the code printed above."); return; }
    throw new HttpError(502, "We couldn't send the email right now. Please try again, or continue with Google.");
  },
};

const distDir = process.env.DIST_DIR || "dist";
const app = createApp(deps, { distDir, secureCookies: production, trustProxy: production, devEmail: !production, health: db.ping });
const port = Number(env.PORT) || 8080;
const server = createServer((req, res) => { app(req, res).catch(e => { console.error("[perri]", e); if (!res.headersSent) res.writeHead(500); res.end(); }); });
server.on("error", (e: NodeJS.ErrnoException) => {
  console.error(e.code === "EADDRINUSE" ? `[perri] Port ${port} is already in use — is another copy of the server running? Close it, or set PORT in .env.` : e);
  process.exit(1);
});
server.listen(port, () => console.log(`[perri] API listening on http://localhost:${port}${production ? "" : " (development)"}`));
startNudgeTimer(deps); // "pick a plan" reminder emails (see nudges.ts)
startBalanceWatch(deps); // warns when the shared OpenRouter balance runs low (see balance.ts)
if (production) startRazorpaySync(deps); // catches Razorpay webhooks that never arrived: missed renewals, cancellations (see core.ts)
if (production) startMediaCleanup(deps); // deletes saved files 30 days after a plan ends (see media.ts)
if (production) void indexNowOnStart(deps, distDir); // tells Bing & co. about the pages, once per build (see seo.ts)

const stop = () => { server.close(() => db.close().finally(() => process.exit(0))); setTimeout(() => process.exit(0), 8000).unref(); };
process.on("SIGTERM", stop); process.on("SIGINT", stop);
