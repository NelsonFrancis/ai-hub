/* Video creation: cost maths, the budget check, submitting with the customer's own key, polling and the file download. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { hmacHex, handleSubscribe, handleActivate, HttpError, type SubRecord } from "../core";
import { handleCreateVideo, handleVideoStatus, videoContent, videoCostCredits, videoCostUsd, VIDEO_MODEL, parseVideoModels, usdPerSecond, estimateVideoUsd, videoModels, tokenUsdPerSecond, frameSize, rateFor, videoModelBlurb } from "../videos";
import { startEmailLogin, verifyEmailLogin, type AppDeps } from "../auth";
import { memoryStore, memoryChats } from "../memory";
import { memoryRecords } from "../records";
import { parseVideoPlan, VIDEO_USD_PER_SECOND } from "../../src/lib/media";
import { createApp } from "../app";
import { USD_PER_CREDIT } from "../pricing";

interface Key { hash: string; key: string; limit: number; usage: number; disabled: boolean }
function world(catalog?: unknown) {
  const keys = new Map<string, Key>(), jobs = new Map<string, { status: string; body: Record<string, unknown>; auth: string }>(); let n = 0;
  const calls: { url: string; auth: string; body?: Record<string, unknown> }[] = [];
  /** Set to make the provider refuse the next video submissions with this status and message. */
  const refuse: { status?: number; message?: string } = {};
  const fetchFn = (async (url: string | URL, init?: RequestInit) => {
    const u = String(url), method = init?.method || "GET", body = init?.body ? JSON.parse(String(init.body)) : undefined;
    const auth = String((init?.headers as Record<string, string> | undefined)?.Authorization || "");
    calls.push({ url: u, auth, body });
    if (u === "https://openrouter.ai/api/v1/videos/models") return catalog ? Response.json(catalog) : Response.json({ error: { message: "down" } }, { status: 500 });
    if (u.endsWith("/v1/plans")) return Response.json({ id: "plan_T" + (++n) });
    if (u.endsWith("/v1/subscriptions")) return Response.json({ id: "sub_TEST" + (++n).toString().padStart(4, "0") });
    if (u.endsWith("/api/v1/keys") && method === "POST") { const k: Key = { hash: "h" + (++n), key: "sk-or-v1-cust" + n, limit: body.limit, usage: 0, disabled: false }; keys.set(k.hash, k); return Response.json({ data: { hash: k.hash }, key: k.key }); }
    const km = u.match(/\/api\/v1\/keys\/(.+)$/);
    if (km) { const k = keys.get(decodeURIComponent(km[1]))!; if (method === "PATCH") Object.assign(k, body); return Response.json({ data: { ...k } }); }
    if (u === "https://openrouter.ai/api/v1/videos" && method === "POST" && refuse.status) return Response.json({ error: { message: refuse.message } }, { status: refuse.status });
    if (u === "https://openrouter.ai/api/v1/videos" && method === "POST") { const id = "vid_" + (++n); jobs.set(id, { status: "pending", body, auth }); return Response.json({ id, polling_url: u + "/" + id, status: "pending" }, { status: 202 }); }
    const vm = u.match(/^https:\/\/openrouter\.ai\/api\/v1\/videos\/(vid_\d+)(\/content.*)?$/);
    if (vm) {
      const j = jobs.get(vm[1]); if (!j) return Response.json({ error: { message: "nf" } }, { status: 404 });
      if (vm[2]) return new Response(new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112]), { headers: { "content-type": "video/mp4" } });
      return Response.json({ id: vm[1], status: j.status, ...(j.status === "completed" ? { unsigned_urls: [`https://openrouter.ai/api/v1/videos/${vm[1]}/content?index=0`], usage: { cost: 0.25 } } : {}), ...(j.status === "failed" ? { error: "content policy" } : {}) });
    }
    return Response.json({ error: { message: "unexpected " + u } }, { status: 500 });
  }) as typeof fetch;
  const records = memoryRecords(); const codes: string[] = [];
  const d: AppDeps = {
    store: memoryStore(), chats: memoryChats(), records, fetch: fetchFn, sleep: async () => undefined,
    env: { OPENROUTER_MANAGEMENT_KEY: "m", RAZORPAY_KEY_ID: "rzp_test_x", RAZORPAY_KEY_SECRET: "rzp_secret", RAZORPAY_WEBHOOK_SECRET: "wh", KEY_ENCRYPTION_SECRET: "e".repeat(40), SESSION_SECRET: "s".repeat(40), GOOGLE_CLIENT_ID: "cid" },
    verifyGoogle: async tok => { const [sub, email] = tok.split("|"); return { sub, email, emailVerified: true, name: "G" }; },
    sendEmail: async (_to, subject) => { if (/sign-in code$/.test(subject)) codes.push(subject.slice(0, 6)); },
  };
  const signUp = async (email: string) => { await startEmailLogin(d, { email }); return (await verifyEmailLogin(d, { email, code: codes[codes.length - 1] })).user; };
  const plan = async (userId: string) => {
    const { subscriptionId } = await handleSubscribe(d, { packageId: "starter", name: "A", phone: "9876543210", currency: "INR" }, "", userId, "a@b.co");
    await handleActivate(d, { subscriptionId, paymentId: "pay_P0000001", signature: hmacHex("rzp_secret", "pay_P0000001|" + subscriptionId) });
    const s = (await d.store.get<SubRecord>("sub:" + subscriptionId))!; return { s, key: [...keys.values()].find(k => k.hash === s.keyHash)! };
  };
  return { d, records, keys, jobs, calls, signUp, plan, refuse };
}
const PROMPT = "An old man in a grey coat walks to his office through light rain, slow tracking shot, warm streetlights, soft ambient city sound.";

test("videos: the cost is per second by quality, in USD and in credits (client and server agree)", () => {
  assert.equal(videoCostUsd(5, "480p"), 0.25); assert.equal(videoCostUsd(15, "720p"), 1.5); assert.equal(videoCostUsd(10, "1080p"), 2);
  assert.equal(videoCostCredits(5, "480p"), 216);
  assert.deepEqual(VIDEO_USD_PER_SECOND, { "480p": 0.05, "720p": 0.1, "1080p": 0.2 });
});

test("videos: Opus's reply is turned into the shot, length and shape", () => {
  const p = parseVideoPlan("A rainy walk to work.\n\n```video\n" + PROMPT + "\n```\n\nLength: 8 s · Shape: 9:16");
  assert.deepEqual(p, { prompt: PROMPT, duration: 10, aspectRatio: "9:16" });
  assert.deepEqual(parseVideoPlan("Just a description with no block"), { prompt: "Just a description with no block" });
});

test("videos: created with the customer's own plan key, followed to the end, and the file comes through", async () => {
  const w = world(); const u = await w.signUp("a@b.co"); const { key } = await w.plan(u.id);
  const r = await handleCreateVideo(w.d, u.id, { prompt: PROMPT, duration: 5, resolution: "480p", aspectRatio: "16:9" });
  assert.equal(r.estimateCredits, 216);
  const sent = w.calls.find(c => c.url === "https://openrouter.ai/api/v1/videos")!;
  assert.deepEqual(sent.body, { model: VIDEO_MODEL, prompt: PROMPT, duration: 5, resolution: "480p", aspect_ratio: "16:9" });
  assert.equal(sent.auth, "Bearer " + key.key, "the customer's key, so the cost comes out of their credits");
  assert.equal((await handleVideoStatus(w.d, u.id, r.jobId)).status, "pending");
  w.jobs.get(r.jobId)!.status = "completed";
  const st = await handleVideoStatus(w.d, u.id, r.jobId);
  assert.deepEqual([st.status, st.ready, st.cost], ["completed", true, 0.25]);
  await handleVideoStatus(w.d, u.id, r.jobId); // asked again: answered from our record, usage not counted twice
  assert.deepEqual(w.records.users.get("a@b.co")!.videos, { count: 1, seconds: 5, costUsd: 0.25 });
  const file = await videoContent(w.d, u.id, r.jobId);
  assert.equal(file.headers.get("content-type"), "video/mp4"); assert.equal(new Uint8Array(await file.arrayBuffer()).length, 8);
});

test("videos: refused without a plan, over budget, with bad settings, or for someone else's job; a failed render says why", async () => {
  const w = world(); const u = await w.signUp("a@b.co");
  await assert.rejects(handleCreateVideo(w.d, u.id, { prompt: PROMPT, duration: 5, resolution: "480p" }), /active plan/);
  const { key } = await w.plan(u.id);
  await assert.rejects(handleCreateVideo(w.d, u.id, { prompt: PROMPT, duration: 16, resolution: "480p" }), /2–15 seconds/);
  await assert.rejects(handleCreateVideo(w.d, u.id, { prompt: PROMPT, duration: 5, resolution: "4K" }), /480p, 720p or 1080p/);
  await assert.rejects(handleCreateVideo(w.d, u.id, { prompt: "hi", duration: 5, resolution: "480p" }), /Describe/);
  key.usage = 4.5;
  await assert.rejects(handleCreateVideo(w.d, u.id, { prompt: PROMPT, duration: 15, resolution: "720p" }), /needs ≈ 1,294 credits; you have 1,120 left/); // $1.50 > the $1.30 left of $5.80
  key.usage = 5.7;
  await assert.rejects(handleCreateVideo(w.d, u.id, { prompt: PROMPT, duration: 5, resolution: "480p" }), /needs/);
  key.usage = 0;
  const r = await handleCreateVideo(w.d, u.id, { prompt: PROMPT, duration: 5, resolution: "480p", aspectRatio: "1:1" });
  const other = await w.signUp("b@b.co");
  await assert.rejects(handleVideoStatus(w.d, other.id, r.jobId), /couldn't find/);
  await assert.rejects(videoContent(w.d, u.id, r.jobId), /isn't ready/);
  w.jobs.get(r.jobId)!.status = "failed";
  const st = await handleVideoStatus(w.d, u.id, r.jobId); assert.equal(st.status, "failed"); assert.equal(st.error, "content policy");
});

test("videos: the provider's own refusals never reach the customer — over its limit it's a plain 'not enough credits' (402)", async () => {
  const w = world(); const u = await w.signUp("a@b.co"); await w.plan(u.id);
  const log = console.error; console.error = () => undefined; // the raw message is logged for us; keep test output clean
  try {
    w.refuse.status = 403; w.refuse.message = "Key limit exceeded (total limit). Manage it using https://openrouter.ai/workspaces/default/keys/ba7e96f6d532 $5.07 of $4.67 used; does not reset. Limit: Per-API key limit.";
    const e = await handleCreateVideo(w.d, u.id, { prompt: PROMPT, duration: 5, resolution: "480p" }).catch(x => x as HttpError);
    assert.ok(e instanceof HttpError); assert.equal(e.status, 402); assert.match(e.message, /^Not enough credits/);
    assert.doesNotMatch(e.message, /openrouter|https?:|\$/i);
    w.refuse.status = 400; w.refuse.message = "Bad request, see https://openrouter.ai/docs";
    const g = await handleCreateVideo(w.d, u.id, { prompt: PROMPT, duration: 5, resolution: "480p" }).catch(x => x as HttpError);
    assert.equal(g.status, 400); assert.doesNotMatch(g.message, /openrouter|https?:/i);
    w.refuse.status = 402; w.refuse.message = "Insufficient balance: add more credits to your account";
    const s = await handleCreateVideo(w.d, u.id, { prompt: PROMPT, duration: 5, resolution: "480p" }).catch(x => x as HttpError);
    assert.equal(s.status, 503, "Perri's own balance is empty: not the customer's credits"); assert.match(s.message, /briefly unavailable/);
  } finally { console.error = log; }
});

test("videos: at most 30 a hour per person", async () => {
  const w = world(); const u = await w.signUp("a@b.co"); await w.plan(u.id);
  for (let k = 0; k < 30; k++) await handleCreateVideo(w.d, u.id, { prompt: PROMPT, duration: 2, resolution: "480p" });
  await assert.rejects(handleCreateVideo(w.d, u.id, { prompt: PROMPT, duration: 2, resolution: "480p" }), /Too many/);
});

test("videos: the HTTP routes need sign-in and stream the file as video", async () => {
  const w = world();
  const server = createServer(createApp(w.d, { distDir: "dist", secureCookies: true })).listen(0);
  try {
    const base = `http://localhost:${(server.address() as AddressInfo).port}`;
    assert.equal((await fetch(base + "/api/video", { method: "POST", headers: { "Content-Type": "application/json", Origin: base }, body: "{}" })).status, 401);
    assert.equal((await fetch(base + "/api/video/vid_1")).status, 401);
    const login = await fetch(base + "/api/auth/google", { method: "POST", headers: { "Content-Type": "application/json", Origin: base }, body: JSON.stringify({ credential: "g1|a@b.co" }) });
    const cookie = { Cookie: (login.headers.get("set-cookie") || "").split(";")[0] };
    const me = (await login.json()).user.id as string; await w.plan(me);
    const created = await (await fetch(base + "/api/video", { method: "POST", headers: { "Content-Type": "application/json", Origin: base, ...cookie }, body: JSON.stringify({ prompt: PROMPT, duration: 5, resolution: "480p" }) })).json();
    w.jobs.get(created.jobId)!.status = "completed";
    assert.equal((await (await fetch(`${base}/api/video/${created.jobId}`, { headers: cookie })).json()).ready, true);
    const file = await fetch(`${base}/api/video/${created.jobId}/content`, { headers: cookie });
    assert.equal(file.status, 200); assert.equal(file.headers.get("content-type"), "video/mp4");
  } finally { server.close(); }
});

/* ---------- the Create page's models (entries as OpenRouter's GET /api/v1/videos/models returns them, trimmed) ---------- */
const CATALOG = { data: [
  { id: "google/gemini-omni-1.2-flash", name: "Google: Gemini Omni 1.2 Flash", supported_resolutions: ["720p", "1080p", "4K", "360p"], supported_aspect_ratios: ["16:9", "9:16"], supported_durations: [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15], supported_frame_images: ["first_frame", "last_frame"], generate_audio: true,
    pricing_skus: { duration_seconds_with_audio: "0.104256", duration_seconds_with_audio_4k: "0.208512", duration_seconds_with_audio_360p: "0.023172", duration_seconds_with_audio_720p: "0.069504" } },
  { id: "google/veo-3.1-fast", name: "Google: Veo 3.1 Fast", supported_resolutions: ["720p", "1080p", "4K"], supported_aspect_ratios: ["16:9", "9:16"], supported_durations: [4, 6, 8], supported_frame_images: ["first_frame", "last_frame"], generate_audio: true,
    pricing_skus: { duration_seconds_with_audio: "0.12", duration_seconds_with_audio_4k: "0.30", duration_seconds_without_audio: "0.10", duration_seconds_with_audio_720p: "0.10", duration_seconds_without_audio_4k: "0.25", duration_seconds_without_audio_720p: "0.08" } },
  { id: "bytedance/seedance-2.5", name: "ByteDance: Seedance 2.5", supported_resolutions: ["480p", "720p", "1080p"], supported_aspect_ratios: ["16:9", "4:3", "1:1", "3:4", "9:16", "21:9"],
    supported_sizes: ["854x480", "752x560", "640x640", "560x752", "480x854", "992x432", "1280x720", "1112x834", "960x960", "834x1112", "720x1280", "1470x630", "1920x1080", "1440x1080", "1080x1080", "1080x1440", "1080x1920", "2520x1080"],
    supported_durations: [-1, ...Array.from({ length: 27 }, (_, i) => i + 4)], supported_frame_images: ["first_frame", "last_frame"], generate_audio: true,
    pricing_skus: { video_tokens: "0.0000107", video_tokens_1080p: "0.0000117", video_tokens_without_audio: "0.0000107", video_tokens_with_video_input: "0.0000064", video_tokens_1080p_with_video_input: "0.000007" } },
  { id: "bytedance/seedance-2.0", name: "ByteDance: Seedance 2.0", supported_resolutions: ["480p", "720p", "1080p", "4K"], supported_aspect_ratios: ["1:1", "3:4", "9:16", "4:3", "16:9", "21:9", "9:21"],
    supported_sizes: ["480x480", "480x640", "480x854", "640x480", "854x480", "1120x480", "720x720", "720x960", "720x1280", "720x1680", "960x720", "1280x720", "1680x720", "1080x1080", "1080x1440", "1080x1920", "1440x1080", "1920x1080", "2520x1080", "3840x2160", "2160x3840", "2160x2160", "2880x2160", "2160x2880", "5040x2160"],
    supported_durations: Array.from({ length: 12 }, (_, i) => i + 4), supported_frame_images: ["first_frame", "last_frame"], generate_audio: true,
    pricing_skus: { video_tokens: "0.000007", video_tokens_4k: "0.000004", video_tokens_1080p: "0.0000077", video_tokens_without_audio: "0.000007", video_tokens_with_video_input: "0.0000043" } },
  { id: "bytedance/seedance-2.0-mini", name: "ByteDance: Seedance 2.0 Mini", supported_resolutions: ["480p"], supported_aspect_ratios: ["16:9"], supported_durations: [4, 5], pricing_skus: { video_tokens_with_video_input: "0.0000021" } },
  { id: "kwaivgi/kling-v3", name: "Kling: Kling 3.0", created: 2, supported_resolutions: ["720p", "1080p"], supported_aspect_ratios: ["16:9", "9:16", "1:1"], supported_durations: [5, 10], supported_frame_images: ["first_frame"], generate_audio: false, pricing_skus: { duration_seconds: "0.07" } },
  { id: "kwaivgi/kling-avatar-2", name: "Kling: Avatar 2", created: 3, supported_resolutions: ["720p"], supported_aspect_ratios: ["16:9"], supported_durations: [5], pricing_skus: { duration_seconds: "0.1" } },
  { id: "minimax/hailuo-3", name: "MiniMax: H3", supported_resolutions: ["2K"], supported_aspect_ratios: ["21:9", "16:9", "4:3", "1:1", "3:4", "9:16"], supported_durations: [5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15], supported_frame_images: ["first_frame", "last_frame"], generate_audio: true,
    pricing_skus: { duration_seconds: "0.13", reference_images: "0.04" } },
  { id: "alibaba/wan-3.0", name: "Alibaba: Wan 3.0", supported_resolutions: ["480p", "720p", "1080p"], supported_aspect_ratios: ["16:9", "4:3", "1:1", "3:4", "9:16", "21:9"], supported_durations: Array.from({ length: 29 }, (_, i) => i + 2), supported_frame_images: ["first_frame", "last_frame"], generate_audio: true,
    pricing_skus: { duration_seconds_480p: "0.05", duration_seconds_720p: "0.1", duration_seconds_1080p: "0.2" } },
  { id: "heygen/avatar-iv", name: "HeyGen: Avatar IV", supported_resolutions: ["720p"], supported_aspect_ratios: ["16:9"], supported_durations: [5], pricing_skus: { duration_seconds: "0.5" } },
] };
const PNG = "data:image/png;base64," + "iVBORw0KGgo".repeat(10);

const IDS = ["bytedance/seedance-2.5", "kwaivgi/kling-v3", "google/gemini-omni-1.2-flash", "google/veo-3.1-fast", "bytedance/seedance-2.0", "minimax/hailuo-3", "alibaba/wan-3.0"];
test("video models: the curated list in menu order (top picks, then any Kling), each model keeps its own length limit (Seedance 2.5 up to 30 s), unpriceable and avatar models left out", () => {
  const ms = parseVideoModels(CATALOG);
  assert.deepEqual(ms.map(m => m.id), IDS);
  assert.deepEqual(ms.map(m => m.provider), ["ByteDance", "Kling", "Google", "Google", "ByteDance", "MiniMax", "Alibaba"]);
  assert.deepEqual(ms.map(m => m.name), ["Seedance 2.5", "Kling 3.0", "Gemini Omni 1.2 Flash", "Veo 3.1 Fast", "Seedance 2.0", "MiniMax H3", "Wan 3.0"]);
  assert.deepEqual(ms[2].resolutions, ["360p", "720p", "1080p", "4K"], "sorted low to high");
  const s25 = ms[0]; assert.equal(s25.durations[0], 4, "Seedance's -1 (auto) is skipped"); assert.equal(s25.durations.at(-1), 30);
  assert.deepEqual(ms.map(m => m.references), [false, false, false, false, false, true, true]);
  assert.equal(videoModelBlurb(s25), "Up to 30 s · 480p–1080p · start/end frames · sound");
  assert.equal(videoModelBlurb(ms[3]), "4, 6 or 8 s · 720p–4K · start/end frames · sound");
  assert.equal(videoModelBlurb(ms[1]), "5 or 10 s · 720p–1080p · start frame");
});

test("video models: the per-second price picks the matching quality and never the silent rate for a clip with sound", () => {
  const [, , g, veo, , h, wan] = parseVideoModels(CATALOG);
  assert.equal(usdPerSecond(g, "1080p"), 0.104256); assert.equal(usdPerSecond(g, "4K"), 0.208512); assert.equal(usdPerSecond(g, "720p"), 0.069504);
  assert.equal(usdPerSecond(veo, "1080p", true), 0.12); assert.equal(usdPerSecond(veo, "1080p", false), 0.1); assert.equal(usdPerSecond(veo, "4K", false), 0.25);
  assert.equal(usdPerSecond(wan, "720p"), 0.1);
  assert.equal(estimateVideoUsd(h, 5, "2K", "16:9", true, 2), 0.73, "5 s × 0.13 + 2 references × 0.04");
});

test("video models: Seedance is priced in video tokens — width × height × 24 fps / 1024 a second, at the rate for that quality", () => {
  const ms = parseVideoModels(CATALOG), s25 = ms[0], s20 = ms[4];
  const r4 = (n?: number) => Math.round((n ?? NaN) * 1e4) / 1e4;
  assert.equal(r4(tokenUsdPerSecond(s25, "480p", "16:9")), 0.1028, "OpenRouter's listed 'from $0.1028/second'");
  assert.deepEqual(frameSize(s25, "480p", "4:3"), [752, 560]); assert.deepEqual(frameSize(s25, "1080p", "21:9"), [2520, 1080]);
  assert.equal(r4(tokenUsdPerSecond(s25, "1080p", "16:9")), r4(1920 * 1080 * 24 / 1024 * 0.0000117), "the 1080p token rate");
  assert.equal(r4(tokenUsdPerSecond(s20, "4K", "16:9")), r4(3840 * 2160 * 24 / 1024 * 0.000004), "the 4K token rate");
  assert.equal(r4(tokenUsdPerSecond(s20, "720p", "9:21")), r4(720 * 1680 * 24 / 1024 * 0.000007));
  assert.equal(r4(rateFor(s25, "720p", "16:9", false)), r4(1280 * 720 * 24 / 1024 * 0.0000107), "sound off: the silent token rate");
  assert.equal(estimateVideoUsd(s20, 5, "4K", "16:9"), 3.888);
});

test("video models: read from OpenRouter once and cached; without it, Wan 3.0 still works", async () => {
  const w = world(CATALOG);
  assert.equal((await videoModels(w.d)).length, IDS.length); await videoModels(w.d);
  assert.equal(w.calls.filter(c => c.url.endsWith("/videos/models")).length, 1);
  const down = world();
  assert.deepEqual((await videoModels(down.d)).map(m => m.id), ["alibaba/wan-3.0"]);
});

test("videos: the chosen model's own lengths, qualities and shapes are enforced", async () => {
  const w = world(CATALOG); const u = await w.signUp("a@b.co"); const { key } = await w.plan(u.id);
  const veo = { prompt: PROMPT, model: "google/veo-3.1-fast" };
  await assert.rejects(handleCreateVideo(w.d, u.id, { ...veo, duration: 5, resolution: "720p" }), /makes 4, 6 or 8 second videos/);
  await assert.rejects(handleCreateVideo(w.d, u.id, { ...veo, duration: 4, resolution: "480p" }), /Choose 720p, 1080p or 4K/);
  await assert.rejects(handleCreateVideo(w.d, u.id, { ...veo, duration: 4, resolution: "720p", aspectRatio: "1:1" }), /supported shape/);
  await assert.rejects(handleCreateVideo(w.d, u.id, { prompt: PROMPT, model: "bytedance/seedance-2.0-mini", duration: 5, resolution: "480p" }), /models on the list/);
  key.usage = 3;
  await assert.rejects(handleCreateVideo(w.d, u.id, { prompt: PROMPT, model: "bytedance/seedance-2.0", duration: 5, resolution: "4K" }), /needs ≈ .* credits/, "Seedance 4K: $3.89 is over the $2.80 left of a Starter plan");
  key.usage = 0;
  await handleCreateVideo(w.d, u.id, { prompt: PROMPT, model: "bytedance/seedance-2.5", duration: 4, resolution: "480p", aspectRatio: "9:16" });
  assert.equal(w.calls.filter(c => c.url === "https://openrouter.ai/api/v1/videos").at(-1)!.body!.model, "bytedance/seedance-2.5");
  await assert.rejects(handleCreateVideo(w.d, u.id, { prompt: PROMPT, model: "heygen/avatar-iv", duration: 5, resolution: "720p" }), /models on the list/);
  const r = await handleCreateVideo(w.d, u.id, { ...veo, duration: 4, resolution: "720p", aspectRatio: "9:16", generateAudio: false });
  assert.equal(r.estimateCredits, Math.ceil(0.32 / USD_PER_CREDIT), "4 s × the 720p silent rate (0.08)");
  assert.deepEqual(w.calls.filter(c => c.url === "https://openrouter.ai/api/v1/videos").at(-1)!.body,
    { model: "google/veo-3.1-fast", prompt: PROMPT, duration: 4, resolution: "720p", aspect_ratio: "9:16", generate_audio: false });
});

test("videos: first/last frames and reference images go to OpenRouter in its own format, and bad images are refused", async () => {
  const w = world(CATALOG); const u = await w.signUp("a@b.co"); await w.plan(u.id);
  const sent = () => w.calls.filter(c => c.url === "https://openrouter.ai/api/v1/videos").at(-1)!.body!;
  await handleCreateVideo(w.d, u.id, { prompt: "", model: "google/gemini-omni-1.2-flash", duration: 5, resolution: "720p", firstFrame: PNG, lastFrame: PNG });
  assert.deepEqual(sent(), { model: "google/gemini-omni-1.2-flash", duration: 5, resolution: "720p", aspect_ratio: "16:9", frame_images: [
    { type: "image_url", image_url: { url: PNG }, frame_type: "first_frame" }, { type: "image_url", image_url: { url: PNG }, frame_type: "last_frame" }] }, "a first frame alone needs no description");
  await handleCreateVideo(w.d, u.id, { prompt: PROMPT, duration: 5, resolution: "480p", references: [PNG, PNG] });
  assert.deepEqual(sent().input_references, [{ type: "image_url", image_url: { url: PNG } }, { type: "image_url", image_url: { url: PNG } }]);
  const base = { prompt: PROMPT, duration: 5, resolution: "480p" };
  await assert.rejects(handleCreateVideo(w.d, u.id, { ...base, references: [PNG], firstFrame: PNG }), /not both/);
  await assert.rejects(handleCreateVideo(w.d, u.id, { ...base, lastFrame: PNG }), /first frame to go with/);
  await assert.rejects(handleCreateVideo(w.d, u.id, { ...base, references: [PNG, PNG, PNG, PNG, PNG] }), /up to 4/);
  await assert.rejects(handleCreateVideo(w.d, u.id, { ...base, firstFrame: "https://evil.example/x.png" }), /PNG, JPEG or WebP/);
  await assert.rejects(handleCreateVideo(w.d, u.id, { ...base, firstFrame: "data:image/svg+xml;base64,PHN2Zz4=" }), /PNG, JPEG or WebP/);
  await assert.rejects(handleCreateVideo(w.d, u.id, { ...base, firstFrame: "data:image/png;base64," + "A".repeat(4_300_000) }), /under 3 MB/);
  await assert.rejects(handleCreateVideo(w.d, u.id, { prompt: PROMPT, model: "google/veo-3.1-fast", duration: 4, resolution: "720p", references: [PNG] }), /doesn't take reference images/);
});

test("videos: GET /api/video/models answers without sign-in, with per-second rates but no raw price list", async () => {
  const w = world(CATALOG);
  const server = createServer(createApp(w.d, { distDir: "dist", secureCookies: true })).listen(0);
  try {
    const r = await fetch(`http://localhost:${(server.address() as AddressInfo).port}/api/video/models`);
    assert.equal(r.status, 200);
    const j = await r.json() as { models: Record<string, unknown>[] };
    assert.deepEqual(j.models.map(m => m.id), IDS);
    assert.ok(j.models.every(m => !("skus" in m) && !("sizes" in m)));
    assert.equal(j.models[0].provider, "ByteDance"); assert.equal(j.models[0].blurb, "Up to 30 s · 480p–1080p · start/end frames · sound");
    // the rates give the same estimate the server checks credits against (Seedance: token-billed, depends on the shape)
    const full = await videoModels(w.d);
    for (const m of full) for (const r of m.resolutions) for (const a of m.aspects) {
      const app = j.models.find(x => x.id === m.id) as { rates: Record<string, number>; refUsd: number };
      assert.ok(Math.abs(5 * app.rates[`${r}|${a}|1`] - estimateVideoUsd(m, 5, r, a, true)!) < 1e-3, `${m.id} ${r} ${a}`);
    }
    const seed = j.models.find(x => x.id === "bytedance/seedance-2.5") as { rates: Record<string, number> };
    assert.notEqual(seed.rates["1080p|16:9|1"], seed.rates["1080p|1:1|1"]);
  } finally { server.close(); }
});

test("video models: every general model is listed (newest after the curated ones), with per-second prices in cents or seconds", () => {
  const cat = { data: [
    { id: "alibaba/happywan", name: "Alibaba: HappyWan", created: 30, supported_resolutions: ["480p", "720p", "1080p"], supported_aspect_ratios: ["16:9"], supported_durations: Array.from({ length: 44 }, (_, i) => i + 2), generate_audio: true, pricing_skus: { duration_seconds_720p: "0.12", duration_seconds_1080p: "0.24", duration_seconds_480p: "0.06" } },
    { id: "meta/muse-video-2", name: "Meta: Muse Video 2", created: 29, supported_resolutions: ["720p"], supported_aspect_ratios: ["16:9"], supported_durations: [4, 30], generate_audio: true, pricing_skus: { video_input_seconds: "0.01", video_output_seconds_720p: "0.08" } },
    { id: "black-forest-labs/flux-3-1-video", name: "Black Forest Labs: FLUX 3.1 Video", created: 28, supported_resolutions: ["720p", "1080p"], supported_aspect_ratios: ["16:9"], supported_durations: [5, 10, 20], generate_audio: true, pricing_skus: { cents_per_second_output_low_720p: "5", cents_per_second_output_high_720p: "9", cents_per_second_output_low_1080p: "10", cents_per_second_output_high_1080p: "15" } },
    { id: "x-ai/grok-imagine-video-1.5", name: "SpaceXSI: Grok Imagine Video 1.5", created: 27, supported_resolutions: ["720p"], supported_aspect_ratios: ["16:9"], supported_durations: [1, 15], generate_audio: true, pricing_skus: { cents_per_image_input: "1", cents_per_video_output_second_720p: "7" } },
    { id: "tbc/mischief-1", name: "TBC: mischief 1", created: 40, supported_resolutions: ["480p"], supported_aspect_ratios: ["16:9"], supported_durations: [3, 5], generate_audio: false, pricing_skus: { cents_per_video_output_second_480p: "3" } },
    { id: "heygen/heygen-avatar-6", name: "HeyGen: Avatar 6", created: 41, supported_resolutions: ["1080p"], supported_aspect_ratios: ["16:9"], supported_durations: [5], pricing_skus: { duration_seconds_1080p: "1" } },
    { id: "black-forest-labs/flux-video-edit", name: "Black Forest Labs: FLUX Video Edit", created: 42, supported_resolutions: ["1080p"], supported_aspect_ratios: ["16:9"], supported_durations: [5], pricing_skus: { cents_per_second_output: "10" } },
  ] };
  const ms = parseVideoModels(cat), by = (id: string) => ms.find(m => m.id === id)!;
  assert.deepEqual(ms.map(m => m.id), ["alibaba/happywan", "black-forest-labs/flux-3-1-video", "x-ai/grok-imagine-video-1.5", "tbc/mischief-1"], "curated first, then the rest; avatar, edit and Meta Muse models left out");
  assert.equal(by("alibaba/happywan").durations.at(-1), 45, "HappyWan keeps its 45 s");
  assert.equal(usdPerSecond(by("black-forest-labs/flux-3-1-video"), "1080p"), 0.15, "the high tier, in dollars");
  assert.equal(usdPerSecond(by("x-ai/grok-imagine-video-1.5"), "720p"), 0.07);
  assert.equal(usdPerSecond(by("tbc/mischief-1"), "480p"), 0.03);
});
