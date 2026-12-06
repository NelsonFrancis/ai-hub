/* Local test server: serves the built app AND runs the REAL server code (server/app.ts) with in-memory storage
   and fake Razorpay, OpenRouter, Google and email. For testing only — never deploy this.
   Sign-in codes are printed in this terminal. Fake Google sign-in: POST /api/auth/google { credential: "test:you@example.com" }. */
import { createServer } from "node:http";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import * as core from "../server/core";
import { createApp } from "../server/app";
import { memoryStore, memoryChats } from "../server/memory";
import { memoryRecords } from "../server/records";
import type { AppDeps, AppEnv } from "../server/auth";

const DIST = process.argv[2] || "dist", PORT = +(process.argv[3] || 8095);
export const keys = new Map<string, { key: string; hash: string; limit: number; usage: number; disabled: boolean; name: string }>();
export const plans: { id: string; item: { name: string; amount: number; currency: string } }[] = [];
let n = 0;
const videoJobs = new Map<string, { checks: number; body: Record<string, unknown> }>();
const MOCK_VIDEO_MODELS = [
  { id: "google/gemini-omni-1.2-flash", name: "Google: Gemini Omni 1.2 Flash", supported_resolutions: ["720p", "1080p", "4K", "360p"], supported_aspect_ratios: ["16:9", "9:16"], supported_durations: [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15], supported_frame_images: ["first_frame", "last_frame"], generate_audio: true, pricing_skus: { duration_seconds_with_audio: "0.104256", duration_seconds_with_audio_4k: "0.208512", duration_seconds_with_audio_360p: "0.023172", duration_seconds_with_audio_720p: "0.069504" } },
  { id: "google/veo-3.1-fast", name: "Google: Veo 3.1 Fast", supported_resolutions: ["720p", "1080p", "4K"], supported_aspect_ratios: ["16:9", "9:16"], supported_durations: [4, 6, 8], supported_frame_images: ["first_frame", "last_frame"], generate_audio: true, pricing_skus: { duration_seconds_with_audio: "0.12", duration_seconds_without_audio: "0.10", duration_seconds_with_audio_720p: "0.10", duration_seconds_without_audio_720p: "0.08", duration_seconds_with_audio_4k: "0.30", duration_seconds_without_audio_4k: "0.25" } },
  { id: "bytedance/seedance-2.5", name: "ByteDance: Seedance 2.5", supported_resolutions: ["480p", "720p", "1080p"], supported_aspect_ratios: ["16:9", "4:3", "1:1", "3:4", "9:16", "21:9"], supported_sizes: ["854x480", "752x560", "640x640", "560x752", "480x854", "992x432", "1280x720", "1112x834", "960x960", "834x1112", "720x1280", "1470x630", "1920x1080", "1440x1080", "1080x1080", "1080x1440", "1080x1920", "2520x1080"], supported_durations: [-1, ...Array.from({ length: 27 }, (_, i) => i + 4)], supported_frame_images: ["first_frame", "last_frame"], generate_audio: true, pricing_skus: { video_tokens: "0.0000107", video_tokens_1080p: "0.0000117", video_tokens_without_audio: "0.0000107" } },
  { id: "bytedance/seedance-2.0-fast", name: "ByteDance: Seedance 2.0 Fast", supported_resolutions: ["480p", "720p"], supported_aspect_ratios: ["1:1", "3:4", "9:16", "4:3", "16:9", "21:9", "9:21"], supported_sizes: ["480x480", "480x640", "480x854", "640x480", "854x480", "1120x480", "720x720", "720x960", "720x1280", "720x1680", "960x720", "1280x720", "1680x720"], supported_durations: Array.from({ length: 12 }, (_, i) => i + 4), supported_frame_images: ["first_frame", "last_frame"], generate_audio: true, pricing_skus: { video_tokens: "0.0000056", video_tokens_without_audio: "0.0000056" } },
  { id: "minimax/hailuo-3", name: "MiniMax: H3", supported_resolutions: ["2K"], supported_aspect_ratios: ["21:9", "16:9", "4:3", "1:1", "3:4", "9:16"], supported_durations: [5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15], supported_frame_images: ["first_frame", "last_frame"], generate_audio: true, pricing_skus: { duration_seconds: "0.13", reference_images: "0.04" } },
  { id: "alibaba/wan-3.0", name: "Alibaba: Wan 3.0", supported_resolutions: ["480p", "720p", "1080p"], supported_aspect_ratios: ["16:9", "4:3", "1:1", "3:4", "9:16", "21:9"], supported_durations: Array.from({ length: 29 }, (_, i) => i + 2), supported_frame_images: ["first_frame", "last_frame"], generate_audio: true, pricing_skus: { duration_seconds_480p: "0.05", duration_seconds_720p: "0.1", duration_seconds_1080p: "0.2" } },
];
const fakeFetch = (async (url: string | URL, init?: RequestInit) => {
  const u = String(url), m = init?.method || "GET", body = init?.body ? JSON.parse(String(init.body)) : {};
  if (u === "https://api.razorpay.com/v1/plans") { const p = { id: "plan_MOCK" + (++n), ...body }; plans.push(p); return Response.json(p); }
  if (u === "https://api.razorpay.com/v1/subscriptions") return Response.json({ id: "sub_MOCK" + (++n).toString().padStart(6, "0") });
  if (u === "https://openrouter.ai/api/v1/keys" && m === "POST") { const k = { key: "sk-or-v1-cust" + (++n), hash: "h" + n, limit: body.limit, usage: 0, disabled: false, name: body.name }; keys.set(k.hash, k); return Response.json({ data: { hash: k.hash }, key: k.key }); }
  const mm = u.match(/\/api\/v1\/keys\/(.+)$/);
  if (mm) { const k = keys.get(mm[1]); if (!k) return Response.json({}, { status: 404 }); if (m === "PATCH") Object.assign(k, body); return Response.json({ data: k }); }
  // videos: a small catalogue, and jobs that finish on the second check
  if (u === "https://openrouter.ai/api/v1/videos/models") return Response.json({ data: MOCK_VIDEO_MODELS });
  if (u === "https://openrouter.ai/api/v1/videos" && m === "POST") { const id = "vid_mock" + (++n); videoJobs.set(id, { checks: 0, body }); console.log(`[mock video] ${id}`, { ...body, frame_images: body.frame_images?.length, input_references: body.input_references?.length }); return Response.json({ id, status: "pending" }, { status: 202 }); }
  const vm = u.match(/\/api\/v1\/videos\/(vid_mock\d+)(\/content)?/);
  if (vm) {
    const j = videoJobs.get(vm[1]); if (!j) return Response.json({ error: { message: "not found" } }, { status: 404 });
    if (vm[2]) { // MOCK_VIDEO_DIR: real clips to hand out in turn (so frames can be read); otherwise a few placeholder bytes
      const files = process.env.MOCK_VIDEO_DIR ? readdirSync(process.env.MOCK_VIDEO_DIR).filter(x => /\.(mp4|webm)$/.test(x)).sort() : [];
      if (files.length) { const name = files[(+vm[1].replace(/\D/g, "") || 0) % files.length]; return new Response(readFileSync(join(process.env.MOCK_VIDEO_DIR!, name)), { headers: { "content-type": name.endsWith(".webm") ? "video/webm" : "video/mp4" } }); }
      return new Response(new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112]), { headers: { "content-type": "video/mp4" } });
    }
    const done = ++j.checks >= 2;
    return Response.json({ id: vm[1], status: done ? "completed" : "in_progress", ...(done ? { unsigned_urls: [`https://openrouter.ai/api/v1/videos/${vm[1]}/content?index=0`], usage: { cost: 0.3 } } : {}) });
  }
  return Response.json({ error: { message: "unexpected " + u } }, { status: 500 });
}) as typeof fetch;
const env: AppEnv = { OPENROUTER_MANAGEMENT_KEY: "mgmt", RAZORPAY_KEY_ID: "rzp_test_mock", RAZORPAY_KEY_SECRET: "rzp_secret", RAZORPAY_WEBHOOK_SECRET: "wh_secret", KEY_ENCRYPTION_SECRET: "k".repeat(40), SESSION_SECRET: "s".repeat(40), GOOGLE_CLIENT_ID: "mock-client-id", ADMIN_EMAILS: process.env.ADMIN_EMAILS || "admin@example.com" } as AppEnv; // /admin: sign in as admin@example.com
const deps: AppDeps = {
  store: memoryStore(), chats: memoryChats(), records: memoryRecords(), env, fetch: fakeFetch,
  verifyGoogle: async t => { const email = t.replace(/^test:/, ""); return { sub: "g-" + email, email, emailVerified: true, name: email.split("@")[0] }; },
  sendEmail: async (to, subject) => { console.log(`[mock email] to ${to}: ${subject}`); },
};

const app = createApp(deps, { distDir: DIST, secureCookies: false, devEmail: true, extraRoutes: {
  // test helpers: what Razorpay would sign / send
  "/api/__test/sign": async (_r, url) => ({ signature: core.hmacHex(env.RAZORPAY_KEY_SECRET, url.searchParams.get("pay") + "|" + url.searchParams.get("sub")) }),
  "/api/__test/webhook": async (_r, url) => { const b = JSON.stringify({ event: url.searchParams.get("event"), payload: { subscription: { entity: { id: url.searchParams.get("sub") } }, payment: { entity: { id: url.searchParams.get("pay") || undefined } } } }); return core.handleWebhook(deps, b, core.hmacHex(env.RAZORPAY_WEBHOOK_SECRET, b)); },
  "/api/__test/keys": async () => [...keys.values()],
  "/api/__test/plans": async () => plans,
  "/api/__test/usage": async (_r, url) => { const k = [...keys.values()].pop(); if (k) k.usage = +(url.searchParams.get("usd") || 0); return k; },
} });
// helpers live under /api/__test/… so they pass through the same handler
createServer((req, res) => {
  const u = new URL(req.url || "/", "http://x");
  if (u.pathname.startsWith("/__test/")) req.url = "/api" + req.url;
  app(req, res).catch(e => { console.error(e); res.writeHead(500); res.end(); });
}).listen(PORT, () => console.log("mock server on http://localhost:" + PORT));
