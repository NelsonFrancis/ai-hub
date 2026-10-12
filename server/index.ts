/* Production entry point (Render, Railway or any Node host): MongoDB + Google + Resend + the HTTP app.
   Local: `npm run dev` (reads .env if there is one — without MONGODB_URI it uses temporary in-memory storage).
   Hosted: `npm start` with the variables set in the dashboard. */
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { OAuth2Client } from "google-auth-library";
import { connectMongo } from "./mongo";
import { memoryStore, memoryChats } from "./memory";
import { createApp } from "./app";
import { HttpError } from "./core";
import type { AppDeps, AppEnv } from "./auth";

const production = process.env.NODE_ENV === "production";
if (!production) { try { process.loadEnvFile(".env"); } catch { /* no .env yet — fine for local development */ } }
const env = process.env as unknown as AppEnv & { MONGODB_URI?: string; MONGODB_DB?: string; PORT?: string };

if (production) {
  const missing = ["MONGODB_URI", "SESSION_SECRET"].filter(k => !(env as unknown as Record<string, string | undefined>)[k]);
  if (missing.length) { console.error("[ai-hub] Missing environment variables: " + missing.join(", ") + " — set them in your host's dashboard (see .env.example)"); process.exit(1); }
} else if (!env.SESSION_SECRET) {
  env.SESSION_SECRET = randomBytes(32).toString("hex"); // dev only: sign-ins last until the server restarts
}

const inMemory = () => ({ store: memoryStore(), chats: memoryChats(), ping: async () => undefined, close: async () => undefined });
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
  console.warn("[ai-hub] No MONGODB_URI — using temporary in-memory storage. Accounts and synced chats are lost when the server stops.\n" +
    "         To use MongoDB: copy .env.example to .env and fill in MONGODB_URI (see SETUP.md).");
  db = inMemory();
} else {
  console.log("[ai-hub] Connecting to MongoDB…");
  try { db = await connectMongo(env.MONGODB_URI, env.MONGODB_DB || "aihub"); console.log("[ai-hub] MongoDB connected."); }
  catch (e) {
    console.error("[ai-hub] " + explainMongoError(e));
    if (production) process.exit(1);
    console.warn("[ai-hub] Continuing with temporary in-memory storage so you can keep working (development only).");
    db = inMemory();
  }
}
if (!production && !env.GOOGLE_CLIENT_ID) console.warn("[ai-hub] Google sign-in off (no GOOGLE_CLIENT_ID in .env) — only email codes are offered. See SETUP.md step 2.");
const google = new OAuth2Client();

const deps: AppDeps = {
  store: db.store, chats: db.chats, env, fetch,
  verifyGoogle: async idToken => {
    const t = await google.verifyIdToken({ idToken, audience: env.GOOGLE_CLIENT_ID });
    const p = t.getPayload(); if (!p?.sub || !p.email) throw new Error("no profile");
    return { sub: p.sub, email: p.email, emailVerified: !!p.email_verified, name: p.name || "" };
  },
  sendEmail: async (to, subject, text) => {
    const r = await fetch("https://api.resend.com/emails", { method: "POST", headers: { Authorization: "Bearer " + env.RESEND_API_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({ from: env.EMAIL_FROM, to: [to], subject, text }) });
    if (!r.ok) { console.error("[ai-hub] email failed", r.status, await r.text().catch(() => "")); throw new HttpError(502, "We couldn't send the email. Please try again."); }
  },
};

const app = createApp(deps, { distDir: process.env.DIST_DIR || "dist", secureCookies: production, devEmail: !production, health: db.ping });
const port = Number(env.PORT) || 8080;
const server = createServer((req, res) => { app(req, res).catch(e => { console.error("[ai-hub]", e); if (!res.headersSent) res.writeHead(500); res.end(); }); });
server.on("error", (e: NodeJS.ErrnoException) => {
  console.error(e.code === "EADDRINUSE" ? `[ai-hub] Port ${port} is already in use — is another copy of the server running? Close it, or set PORT in .env.` : e);
  process.exit(1);
});
server.listen(port, () => console.log(`[ai-hub] API listening on http://localhost:${port}${production ? "" : " (development)"}`));

const stop = () => { server.close(() => db.close().finally(() => process.exit(0))); setTimeout(() => process.exit(0), 8000).unref(); };
process.on("SIGTERM", stop); process.on("SIGINT", stop);
