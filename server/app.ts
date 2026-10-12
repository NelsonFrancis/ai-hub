/* HTTP layer: serves the built app and the /api routes. Shared by the real server (server/index.ts)
   and the local mock server (dev/mock-server.ts), which only swap the dependencies. */
import type { IncomingMessage, ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { join, extname, normalize, sep } from "node:path";
import * as core from "./core";
import * as auth from "./auth";
import { handleSync } from "./sync";
import type { AppDeps, User } from "./auth";

export interface AppOptions {
  distDir: string;
  /** Mark cookies Secure (always true in production, where the site is HTTPS). */
  secureCookies: boolean;
  /** Without an email service, log sign-in codes to the console instead (local development only). */
  devEmail?: boolean;
  health?: () => Promise<unknown>;
  extraRoutes?: Record<string, (req: IncomingMessage, url: URL) => Promise<unknown>>;
}

const COOKIE = "aih_session";
const BODY_LIMIT = 64 * 1024, SYNC_LIMIT = 8 * 1024 * 1024;
const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".webmanifest": "application/manifest+json", ".json": "application/json", ".txt": "text/plain" };
const SECURITY_HEADERS = { "X-Content-Type-Options": "nosniff", "Referrer-Policy": "strict-origin-when-cross-origin", "X-Frame-Options": "DENY", "Permissions-Policy": "camera=(), geolocation=()" };

async function readBody(req: IncomingMessage, limit: number) {
  const chunks: Buffer[] = []; let size = 0;
  for await (const c of req) { size += (c as Buffer).length; if (size > limit) throw new core.HttpError(413, "Request too large."); chunks.push(c as Buffer); }
  return Buffer.concat(chunks).toString("utf8");
}
const parseJson = (raw: string) => { try { return JSON.parse(raw || "{}"); } catch { throw new core.HttpError(400, "Invalid request."); } };
const cookies = (req: IncomingMessage) => Object.fromEntries((req.headers.cookie || "").split(";").map(p => p.trim().split("=")).filter(p => p.length === 2).map(([k, v]) => [k, decodeURIComponent(v)]));
/** Render (and most hosts) put the visitor's address first in X-Forwarded-For. */
const clientIp = (req: IncomingMessage) => String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || req.socket.remoteAddress || "";

async function send(res: ServerResponse, r: Response, extra: Record<string, string> = {}) {
  const headers: Record<string, string | string[]> = { ...SECURITY_HEADERS, ...extra };
  r.headers.forEach((v, k) => { if (k !== "set-cookie") headers[k] = v; });
  const sc = r.headers.getSetCookie?.() || []; if (sc.length) headers["Set-Cookie"] = sc;
  res.writeHead(r.status, headers); res.end(Buffer.from(await r.arrayBuffer()));
}

export function createApp(d: AppDeps, o: AppOptions) {
  const sessionCookie = (token: string, maxAge: number) => `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${o.secureCookies ? "; Secure" : ""}`;
  const deps: AppDeps = o.devEmail && !(d.env.RESEND_API_KEY && d.env.EMAIL_FROM)
    ? { ...d, sendEmail: async (to, subject) => { console.log(`[dev email] to ${to}: ${subject}`); } }
    : d;
  const emailReady = !!(o.devEmail || (d.env.RESEND_API_KEY && d.env.EMAIL_FROM));

  type Ctx = { req: IncomingMessage; url: URL; ip: string; body: () => Promise<unknown>; raw: () => Promise<string>; user: () => Promise<User | null>; setCookie: (c: string) => void };
  const needUser = async (c: Ctx) => { const u = await c.user(); if (!u) throw new core.HttpError(401, "Please sign in first."); return u; };
  const login = async (c: Ctx, s: { token: string; user: unknown }) => { c.setCookie(sessionCookie(s.token, auth.SESSION_DAYS * 86400)); return auth.me(deps, await auth.userFromSession(deps, s.token)); };

  const routes: Record<string, (c: Ctx) => Promise<unknown>> = {
    "GET /api/health": async () => { await o.health?.(); return { ok: true }; },
    "GET /api/config": async () => ({ ...core.handleConfig(d.env), auth: { google: d.env.GOOGLE_CLIENT_ID || null, email: emailReady } }),
    // billing (Razorpay)
    "POST /api/subscribe": async c => core.handleSubscribe(deps, await c.body(), c.ip, (await needUser(c)).id),
    "POST /api/activate": async c => core.handleActivate(deps, await c.body(), c.ip),
    "POST /api/restore": async c => core.handleRestore(deps, await c.body(), c.ip),
    "POST /api/status": async c => core.handleStatus(deps, await c.body()),
    "POST /api/razorpay-webhook": async c => core.handleWebhook(deps, await c.raw(), String(c.req.headers["x-razorpay-signature"] || "")),
    // accounts
    "GET /api/auth/me": async c => auth.me(deps, await c.user()),
    "POST /api/auth/email/start": async c => { if (!emailReady) throw new core.HttpError(503, "Email sign-in isn't set up yet."); return auth.startEmailLogin(deps, await c.body(), c.ip); },
    "POST /api/auth/email/verify": async c => login(c, await auth.verifyEmailLogin(deps, await c.body(), c.ip)),
    "POST /api/auth/google": async c => login(c, await auth.googleLogin(deps, await c.body(), c.ip)),
    "POST /api/auth/logout": async c => { c.setCookie(sessionCookie("", 0)); return auth.logout(deps, cookies(c.req)[COOKIE]); },
    "DELETE /api/account": async c => { const r = await auth.deleteAccount(deps, await needUser(c)); c.setCookie(sessionCookie("", 0)); return r; },
    // sync
    "POST /api/sync": async c => handleSync(deps, (await needUser(c)).id, await c.body()),
  };

  async function serveStatic(res: ServerResponse, pathname: string) {
    let rel: string; try { rel = decodeURIComponent(pathname === "/" ? "/index.html" : pathname); } catch { rel = "/"; }
    const root = normalize(o.distDir), p = normalize(join(root, rel));
    if (!p.startsWith(root + sep)) { res.writeHead(404, SECURITY_HEADERS); res.end("Not found"); return; }
    try {
      const body = await readFile(p);
      const ext = extname(p);
      res.writeHead(200, { ...SECURITY_HEADERS, "Content-Type": TYPES[ext] || "application/octet-stream", "Cache-Control": ext === ".html" || p.endsWith("sw.js") ? "no-cache" : "public, max-age=86400" });
      res.end(body);
    } catch { res.writeHead(404, { ...SECURITY_HEADERS, "Content-Type": "text/plain" }); res.end("Not found"); }
  }

  return async function handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url || "/", "http://local");
    const method = req.method || "GET";
    if (!url.pathname.startsWith("/api/")) {
      if (method !== "GET" && method !== "HEAD") { res.writeHead(405, SECURITY_HEADERS); res.end(); return; }
      return serveStatic(res, url.pathname);
    }
    const extra = o.extraRoutes?.[url.pathname];
    const fn = routes[`${method} ${url.pathname}`];
    const setCookies: string[] = [];
    let raw: string | undefined;
    const c: Ctx = {
      req, url, ip: clientIp(req), setCookie: x => setCookies.push(x),
      raw: async () => (raw ??= await readBody(req, url.pathname === "/api/sync" ? SYNC_LIMIT : BODY_LIMIT)),
      body: async () => parseJson(await c.raw()),
      user: async () => auth.userFromSession(deps, cookies(req)[COOKIE]),
    };
    const r = await core.respond(async () => {
      if (extra) return extra(req, url);
      if (!fn) throw new core.HttpError(404, "Not found");
      // Cookie-authenticated requests must come from this site (blocks cross-site form posts). Razorpay's webhook is signed instead.
      if (method !== "GET" && url.pathname !== "/api/razorpay-webhook") {
        const origin = req.headers.origin;
        if (origin && (() => { try { return new URL(origin).host !== req.headers.host; } catch { return true; } })()) throw new core.HttpError(403, "Cross-site request blocked.");
        if (!String(req.headers["content-type"] || "").startsWith("application/json")) throw new core.HttpError(415, "Send JSON.");
      }
      return fn(c);
    });
    for (const sc of setCookies) r.headers.append("Set-Cookie", sc);
    return send(res, r);
  };
}
