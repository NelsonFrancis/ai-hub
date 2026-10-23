/* HTTP layer: serves the built app and the /api routes. Shared by the real server (server/index.ts)
   and the local mock server (dev/mock-server.ts), which only swap the dependencies. */
import type { IncomingMessage, ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { join, extname, normalize, sep } from "node:path";
import * as core from "./core";
import * as auth from "./auth";
import { handleSync } from "./sync";
import { validUnsubscribe } from "./nudges";
import { handleReferralStatus } from "./referrals";
import { handleTopupOrder, handleTopupVerify } from "./topups";
import { handleCreateVideo, handleVideoStatus, videoContent } from "./videos";
import { adminRequest, adminAction } from "./admin";
import { startTrial, useTrial } from "./trial";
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

const COOKIE = "perri_session";
const OLD_COOKIE = "aih_session"; // name before the rebrand: still accepted, and swapped for the new one on the next request
const BODY_LIMIT = 64 * 1024, SYNC_LIMIT = 8 * 1024 * 1024;
const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".webp": "image/webp", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".webmanifest": "application/manifest+json", ".json": "application/json", ".txt": "text/plain; charset=utf-8", ".xml": "application/xml; charset=utf-8" };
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
  const sessionCookie = (token: string, maxAge: number, name = COOKIE) => `${name}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${o.secureCookies ? "; Secure" : ""}`;
  const sessionToken = (req: IncomingMessage) => { const k = cookies(req); return k[COOKIE] || k[OLD_COOKIE]; };
  const signOutCookies = (c: { setCookie: (x: string) => void }) => { c.setCookie(sessionCookie("", 0)); c.setCookie(sessionCookie("", 0, OLD_COOKIE)); };
  const deps: AppDeps = o.devEmail && !(d.env.RESEND_API_KEY && d.env.EMAIL_FROM)
    ? { ...d, sendEmail: async (to, subject) => { console.log(`[dev email] to ${to}: ${subject}`); } }
    : d;
  const emailReady = !!(o.devEmail || (d.env.RESEND_API_KEY && d.env.EMAIL_FROM));

  /** param: the id in /api/video/:id · stream: a route's binary answer (sent as is, not as JSON) */
  type Ctx = { req: IncomingMessage; url: URL; ip: string; body: () => Promise<unknown>; raw: () => Promise<string>; user: () => Promise<User | null>; setCookie: (c: string) => void; param: string; stream?: Response };
  const needUser = async (c: Ctx) => { const u = await c.user(); if (!u) throw new core.HttpError(401, "Please sign in first."); return u; };
  const login = async (c: Ctx, s: { token: string; user: unknown }) => { c.setCookie(sessionCookie(s.token, auth.SESSION_DAYS * 86400)); return auth.me(deps, await auth.userFromSession(deps, s.token)); };

  const routes: Record<string, (c: Ctx) => Promise<unknown>> = {
    "GET /api/health": async () => { await o.health?.(); return { ok: true }; },
    "GET /api/config": async () => ({ ...core.handleConfig(d.env), auth: { google: d.env.GOOGLE_CLIENT_ID || null, facebook: d.env.FACEBOOK_APP_ID && (d.env.FACEBOOK_APP_SECRET || d.verifyFacebook) ? d.env.FACEBOOK_APP_ID : null, email: emailReady } }),
    // billing (Razorpay)
    // video (Claude Opus 5.5 writes the shot in chat, Wan 3.0 renders it)
    "POST /api/video": async c => handleCreateVideo(deps, (await needUser(c)).id, await c.body()),
    "GET /api/video/:id": async c => handleVideoStatus(deps, (await needUser(c)).id, c.param),
    "GET /api/video/:id/content": async c => { c.stream = await videoContent(deps, (await needUser(c)).id, c.param); return null; },
    "POST /api/topup/order": async c => handleTopupOrder(deps, (await needUser(c)).id, await c.body(), c.ip),
    "POST /api/topup/verify": async c => handleTopupVerify(deps, (await needUser(c)).id, await c.body()),
    "GET /api/referral": async c => handleReferralStatus(deps, (await needUser(c)).id),
    "POST /api/plan/cancel": async c => core.handleCancel(deps, (await needUser(c)).id, await c.body()),
    "POST /api/subscribe": async c => { const u = await needUser(c); return core.handleSubscribe(deps, await c.body(), c.ip, u.id, u.email); },
    "POST /api/activate": async c => core.handleActivate(deps, await c.body(), c.ip),
    "POST /api/restore": async c => core.handleRestore(deps, await c.body(), c.ip),
    "POST /api/status": async c => core.handleStatus(deps, await c.body()),
    "POST /api/razorpay-webhook": async c => core.handleWebhook(deps, await c.raw(), String(c.req.headers["x-razorpay-signature"] || "")),
    // accounts
    "GET /api/auth/me": async c => auth.me(deps, await c.user()),
    "POST /api/auth/email/start": async c => { if (!emailReady) throw new core.HttpError(503, "Email sign-in isn't set up yet."); return auth.startEmailLogin(deps, await c.body(), c.ip); },
    "POST /api/auth/email/verify": async c => login(c, await auth.verifyEmailLogin(deps, await c.body(), c.ip)),
    "POST /api/auth/google": async c => login(c, await auth.googleLogin(deps, await c.body(), c.ip)),
    "POST /api/trial/start": async c => { const u = await c.user(); if (!u) throw new core.HttpError(401, "Please sign in first."); return startTrial(deps, u, await c.body(), c.ip); },
    "POST /api/trial/use": async c => { const u = await c.user(); if (!u) throw new core.HttpError(401, "Please sign in first."); return useTrial(deps, u, await c.body()); },
    "POST /api/auth/facebook": async c => login(c, await auth.facebookLogin(deps, await c.body(), c.ip)),
    "POST /api/auth/logout": async c => { signOutCookies(c); return auth.logout(deps, sessionToken(c.req)); },
    "DELETE /api/account": async c => { const r = await auth.deleteAccount(deps, await needUser(c)); signOutCookies(c); return r; },
    // sync
    "POST /api/sync": async c => handleSync(deps, (await needUser(c)).id, await c.body()),
  };

  async function serveStatic(res: ServerResponse, pathname: string) {
    const admin = pathname === "/admin" || pathname === "/admin/"; // the admin panel is part of the same single-page app
    let rel: string; try { rel = decodeURIComponent(pathname === "/" || admin ? "/index.html" : pathname.replace(/(.)\/+$/, "$1")); } catch { rel = "/"; }
    const root = normalize(o.distDir), p = normalize(join(root, rel));
    if (!p.startsWith(root + sep)) { res.writeHead(404, SECURITY_HEADERS); res.end("Not found"); return; }
    // clean URLs: /pricing serves pricing.html (server/seo.ts pages)
    for (const file of extname(p) ? [p] : [p + ".html", p]) {
      let body: Buffer; try { body = await readFile(file); } catch { continue; }
      const ext = extname(file);
      res.writeHead(200, { ...SECURITY_HEADERS, "Content-Type": TYPES[ext] || "application/octet-stream", "Cache-Control": ext === ".html" || file.endsWith("sw.js") ? "no-cache" : "public, max-age=86400", ...(admin ? { "X-Robots-Tag": "noindex, nofollow" } : {}) });
      res.end(body); return;
    }
    const page = await readFile(join(root, "404.html")).catch(() => null); // styled, noindex
    res.writeHead(404, { ...SECURITY_HEADERS, "Content-Type": page ? TYPES[".html"] : "text/plain", "X-Robots-Tag": "noindex" }); res.end(page || "Not found");
  }

  /** Unsubscribe from reminder emails. The link carries an HMAC of the address, so it can't be forged; no sign-in needed. */
  async function unsubscribe(req: IncomingMessage, res: ServerResponse, url: URL) {
    const email = (url.searchParams.get("e") || "").trim().toLowerCase(), ok = validUnsubscribe(deps, email, url.searchParams.get("t") || "");
    if (ok) { try { await deps.records?.unsubscribe(email); } catch (e) { console.error("[perri] Unsubscribe failed:", (e as Error).message); res.writeHead(503, SECURITY_HEADERS); res.end("Please try again in a moment."); return; } }
    if (req.method === "POST") { res.writeHead(ok ? 200 : 400, { ...SECURITY_HEADERS, "Content-Type": "text/plain" }); res.end(ok ? "Unsubscribed" : "Invalid link"); return; }
    if (req.method !== "GET") { res.writeHead(405, SECURITY_HEADERS); res.end(); return; }
    const esc = (s: string) => s.replace(/[&<>"]/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);
    const msg = ok ? `<h1>You're unsubscribed</h1><p>We won't send plan reminders to <strong>${esc(email)}</strong> any more. Sign-in codes and receipts still arrive as usual.</p>`
      : "<h1>This link doesn't work</h1><p>It may be incomplete. Use the unsubscribe link in the latest email, or write to <a href=\"mailto:info@perri.in\">info@perri.in</a>.</p>";
    res.writeHead(ok ? 200 : 400, { ...SECURITY_HEADERS, "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Perri · Email preferences</title><meta name="robots" content="noindex">` +
      `<link rel="icon" type="image/png" sizes="32x32" href="/icons/favicon-32.png"><link href="https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600;700&display=swap" rel="stylesheet"><link rel="stylesheet" href="/legal.css"></head><body><div class="wrap">` +
      `<header class="top"><a class="brand" href="/"><img src="/logo.png" alt="" width="38" height="38">Perri</a><a class="btn" href="/">← Back to Perri</a></header>` +
      `<section class="hero"><div class="kicker">Email preferences</div></section><main class="card">${msg}</main></div></body></html>`);
  }

  return async function handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url || "/", "http://local");
    const method = req.method || "GET";
    if (!url.pathname.startsWith("/api/")) {
      if (method !== "GET" && method !== "HEAD") { res.writeHead(405, SECURITY_HEADERS); res.end(); return; }
      return serveStatic(res, url.pathname);
    }
    if (url.pathname === "/api/email/unsubscribe") return unsubscribe(req, res, url); // signed link from an email (and Gmail's one-click POST)
    if (url.pathname.startsWith("/api/admin/")) { // admin panel: signed-in + ADMIN_EMAILS + recent sign-in (server/admin.ts)
      const k = cookies(req), token = k[COOKIE] || k[OLD_COOKIE];
      const action = url.pathname.match(/^\/api\/admin\/actions\/([a-z-]+)$/)?.[1];
      if (action && method === "POST") { // audited actions: same-site JSON only, like every other write
        return send(res, await core.respond(async () => {
          const origin = req.headers.origin;
          if (origin && (() => { try { return new URL(origin).host !== req.headers.host; } catch { return true; } })()) throw new core.HttpError(403, "Cross-site request blocked.");
          if (!String(req.headers["content-type"] || "").startsWith("application/json")) throw new core.HttpError(415, "Send JSON.");
          return adminAction(deps, token, action, parseJson(await readBody(req, BODY_LIMIT)));
        }), { "X-Robots-Tag": "noindex" });
      }
      if (method !== "GET") { res.writeHead(405, SECURITY_HEADERS); res.end(); return; }
      let out: unknown = null;
      const r = await core.respond(async () => { out = await adminRequest(deps, token, url.pathname.slice("/api/admin/".length), url.searchParams); const o2 = out as { csv?: unknown }; return o2?.csv ? null : out; });
      const file = (out as { csv?: { name: string; body: string } } | null)?.csv;
      if (file && r.ok) { res.writeHead(200, { ...SECURITY_HEADERS, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${file.name}"`, "Cache-Control": "no-store" }); res.end("﻿" + file.body); return; }
      return send(res, r, { "X-Robots-Tag": "noindex" });
    }
    const extra = o.extraRoutes?.[url.pathname];
    const vm = url.pathname.match(/^\/api\/video\/([A-Za-z0-9_-]{4,80})(\/content)?$/);
    const fn = routes[vm ? `${method} /api/video/:id${vm[2] ? "/content" : ""}` : `${method} ${url.pathname}`];
    const setCookies: string[] = [];
    let raw: string | undefined;
    const c: Ctx = {
      req, url, ip: clientIp(req), setCookie: x => setCookies.push(x), param: vm?.[1] || "",
      raw: async () => (raw ??= await readBody(req, url.pathname === "/api/sync" ? SYNC_LIMIT : BODY_LIMIT)),
      body: async () => parseJson(await c.raw()),
      user: async () => {
        const k = cookies(req), token = k[COOKIE] || k[OLD_COOKIE], u = await auth.userFromSession(deps, token);
        if (u && !k[COOKIE] && k[OLD_COOKIE]) { c.setCookie(sessionCookie(token, auth.SESSION_DAYS * 86400)); c.setCookie(sessionCookie("", 0, OLD_COOKIE)); } // keep them signed in under the new name
        return u;
      },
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
    const out = c.stream && r.ok ? c.stream : r; // a video file goes out as bytes
    for (const sc of setCookies) out.headers.append("Set-Cookie", sc);
    return send(res, out);
  };
}
