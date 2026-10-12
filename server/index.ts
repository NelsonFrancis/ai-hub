/* Production entry point (Render, Railway or any Node host): MongoDB + Google + Resend + the HTTP app.
   Local: `npm run dev:server` (reads .env). Hosted: `npm start` with the variables set in the dashboard. */
import { createServer } from "node:http";
import { OAuth2Client } from "google-auth-library";
import { connectMongo } from "./mongo";
import { createApp } from "./app";
import { HttpError } from "./core";
import type { AppDeps, AppEnv } from "./auth";

const env = process.env as unknown as AppEnv & { MONGODB_URI?: string; MONGODB_DB?: string; PORT?: string; NODE_ENV?: string };
const production = env.NODE_ENV === "production";
const missing = ["MONGODB_URI", "SESSION_SECRET"].filter(k => !(env as unknown as Record<string, string | undefined>)[k]);
if (missing.length) { console.error("[ai-hub] Missing environment variables: " + missing.join(", ") + " — see .env.example"); process.exit(1); }

const db = await connectMongo(env.MONGODB_URI!, env.MONGODB_DB || "aihub");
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
server.listen(port, () => console.log(`[ai-hub] listening on http://localhost:${port}${production ? "" : " (development)"}`));

const stop = () => { server.close(() => db.close().finally(() => process.exit(0))); setTimeout(() => process.exit(0), 8000).unref(); };
process.on("SIGTERM", stop); process.on("SIGINT", stop);
