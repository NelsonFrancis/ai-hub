/* Video creation through OpenRouter's video API. In chat, Claude Opus 5.5 writes the shot and Alibaba Wan 3.0 renders it;
   the Create page picks from VIDEO_MODELS and can add a first/last frame or reference images.
   Jobs run with the customer's own plan key (decrypted here, never sent to the browser), so the cost comes out of their
   monthly credits like any chat. Rendering takes 1–3 minutes; the app polls GET /api/video/:id, then downloads the MP4
   through GET /api/video/:id/content. */
import { HttpError, decrypt, orGetKey, activeSubOf, loadSub, rateLimit, record, type Deps, type SubRecord } from "./core";
import { isCreditsError, isServiceBalance, userMessage } from "./errors";
import { mediaEnabled, saveVideoFile } from "./media";
import { USD_PER_CREDIT } from "./pricing";
import { MAX_REFERENCES } from "../src/lib/media";

export const VIDEO_MODEL = "alibaba/wan-3.0";
/** Wan 3.0's price per second of video, by quality (OpenRouter pricing_skus). */
export const VIDEO_USD_PER_SECOND = { "480p": 0.05, "720p": 0.1, "1080p": 0.2 } as const;
export type VideoResolution = keyof typeof VIDEO_USD_PER_SECOND;
export const VIDEO_MIN_S = 2, VIDEO_MAX_S = 15, VIDEOS_PER_HOUR = 30;
/** Longest clip any model may offer. Each model's own limit comes from OpenRouter's supported_durations (Seedance 2.5
    and Wan 3.0 go to 30 s, Kling to whatever it lists); this only guards against a bad catalogue entry. VIDEO_MAX_S is
    the fallback Wan 3.0's range when the catalogue can't be read. */
export const VIDEO_LENGTH_CAP = 60; // an episode of 8–12 clips plus retakes fits in an hour; credits still cap the spend
const OR = "https://openrouter.ai/api/v1/videos";

export const videoCostUsd = (seconds: number, res: VideoResolution) => Math.round(seconds * VIDEO_USD_PER_SECOND[res] * 1e4) / 1e4;
export const videoCostCredits = (seconds: number, res: VideoResolution) => Math.ceil(videoCostUsd(seconds, res) / USD_PER_CREDIT);

/** "a, b or c" */
const either = (xs: (string | number)[]) => xs.length < 2 ? String(xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} or ${xs[xs.length - 1]}`;

/* ---------- the models on the Create page ---------- */
/** In menu order. Each one's lengths, qualities, shapes and price come from OpenRouter (GET /videos/models, cached);
    a model whose price can't be worked out up front is left out rather than guessed. Kling models are added by name
    (KLING) as soon as OpenRouter lists them, right after the top picks. */
export const VIDEO_MODELS = ["alibaba/happywan", "alibaba/happywan-prime", "bytedance/seedance-2.5", "bytedance/seedance-2.6",
  "google/gemini-omni-1.2-flash", "google/veo-3.1-fast", "bytedance/seedance-2.5-flash", "alibaba/wan-3.0-prime", "google/veo-3.1", "google/veo-3.1-lite",
  "bytedance/seedance-2.0", "bytedance/seedance-2.0-fast", "bytedance/seedance-2.0-mini",
  "minimax/hailuo-3", "minimax/hailuo-3-max", "black-forest-labs/flux-3-1-video", "black-forest-labs/flux-3-video",
  "x-ai/grok-imagine-video-1.5-lite", "x-ai/grok-imagine-video-1.5", "x-ai/grok-imagine-video", "alibaba/happyhorse-1.1", "alibaba/happyhorse-1.0", "alibaba/wan-3.0"];
/** Marked TOP in the model menu. */
export const TOP_VIDEO_MODELS = ["alibaba/happywan", "alibaba/happywan-prime", "bytedance/seedance-2.5", "bytedance/seedance-2.6"];
/** Top models go first in the menu; any Kling model counts as one. */
export const isTopVideoModel = (id: string, name = "") => TOP_VIDEO_MODELS.includes(id) || /kling/i.test(id + " " + name);
const KLING = /kling/i, NOT_GENERAL = /avatar|edit|upscal|lip-?sync|aleph|^meta\/muse/i, KLING_MAX = 3; // Meta's Muse family isn't offered at all
/** Models documented to take reference images (input_references); every listed model takes first/last frames. */
const REFERENCE_MODELS = new Set(["alibaba/wan-3.0", "minimax/hailuo-3"]);
export interface VideoModelInfo {
  id: string; name: string; provider: string; durations: number[]; resolutions: string[]; aspects: string[]; frames: string[]; references: boolean; audio: boolean;
  /** WIDTHxHEIGHT the model renders (supported_sizes), used to price token-billed models */
  sizes: string[]; skus: Record<string, number>;
  /** when OpenRouter added it (seconds), for the NEW tag */ created?: number;
}
const WAN: VideoModelInfo = { id: VIDEO_MODEL, name: "Wan 3.0", provider: "Alibaba", durations: Array.from({ length: VIDEO_MAX_S - VIDEO_MIN_S + 1 }, (_, i) => VIDEO_MIN_S + i),
  resolutions: ["480p", "720p", "1080p"], aspects: ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"], frames: ["first_frame", "last_frame"], references: true, audio: true, sizes: [],
  skus: { duration_seconds_480p: 0.05, duration_seconds_720p: 0.1, duration_seconds_1080p: 0.2 } };
const RES_ORDER = ["360p", "480p", "540p", "720p", "1080p", "2k", "4k"];
const resRank = (r: string) => { const i = RES_ORDER.indexOf(r.toLowerCase()); return i < 0 ? 99 : i; };
const PROVIDERS: Record<string, string> = { google: "Google", bytedance: "ByteDance", minimax: "MiniMax", alibaba: "Alibaba", "x-ai": "xAI", runway: "Runway", "black-forest-labs": "Black Forest Labs" };
const providerOf = (id: string) => (KLING.test(id) ? "Kling" : PROVIDERS[id.split("/")[0]] || id.split("/")[0].replace(/^\w/, c => c.toUpperCase()));

/** USD per second for this quality, from OpenRouter's pricing_skus ("duration_seconds[_with|_without_audio][_<quality>]").
    The closest key wins: same quality, then the model's default; never the silent rate when the clip has sound. */
export function usdPerSecond(m: Pick<VideoModelInfo, "skus">, resolution: string, audio = true): number | undefined {
  let best: number | undefined, score = -1;
  for (const [k, raw] of Object.entries(m.skus)) {
    if (!Number.isFinite(raw)) continue;
    // per-second families: duration_seconds[_with|_without_audio][_q] (USD), video_output_seconds[_q] (USD),
    // cents_per_video_output_second[_q] and cents_per_second_output[_low|_high][_q] (cents — the high tier, to never estimate low)
    let p = k.match(/^duration_seconds(?:_(with|without)_audio)?(?:_([a-z0-9]+))?$/i), v = raw;
    if (!p) { const q = k.match(/^video_output_seconds(?:_([a-z0-9]+))?$/i); if (q) p = Object.assign([k, undefined, q[1]], { index: 0, input: k }) as unknown as RegExpMatchArray; }
    if (!p) { const q = k.match(/^cents_per_(?:video_output_second|second_output)(?:_(low|high))?(?:_([a-z0-9]+))?$/i); if (q && q[1] !== "low") { p = Object.assign([k, undefined, q[2]], { index: 0, input: k }) as unknown as RegExpMatchArray; v = raw / 100; } }
    if (!p) continue;
    const kr = p[2]?.toLowerCase(); if (kr && kr !== resolution.toLowerCase()) continue;
    if (p[1] === "without" && audio) continue;
    const s = (kr ? 2 : 0) + (p[1] === (audio ? "with" : "without") ? 1 : 0);
    if (s > score || (s === score && v > (best ?? 0))) { best = v; score = s; }
  }
  return best;
}
/** Each quality's nominal picture size (pixels), to sort a model's supported_sizes into qualities. */
const AREA: Record<string, number> = { "360p": 640 * 360, "480p": 854 * 480, "540p": 960 * 540, "720p": 1280 * 720, "1080p": 1920 * 1080, "2k": 2560 * 1440, "4k": 3840 * 2160 };
const ratioOf = (aspect: string) => { const [a, b] = aspect.split(":").map(Number); return a > 0 && b > 0 ? a / b : 0; };
/** The frame size a clip renders at: the listed size of this quality in this shape, else the largest of this quality
    (so the estimate never runs low), else worked out from the quality's area and the shape. */
export function frameSize(m: Pick<VideoModelInfo, "sizes">, resolution: string, aspect: string): [number, number] | undefined {
  const area = AREA[resolution.toLowerCase()], ratio = ratioOf(aspect); if (!area) return undefined;
  const classOf = (w: number, h: number) => Object.entries(AREA).reduce((best, [k, a]) => (Math.abs(Math.log((w * h) / a)) < Math.abs(Math.log((w * h) / AREA[best])) ? k : best), "480p");
  const inClass = m.sizes.map(s => s.split("x").map(Number) as [number, number]).filter(([w, h]) => w > 0 && h > 0 && classOf(w, h) === resolution.toLowerCase());
  const exact = ratio ? inClass.find(([w, h]) => Math.abs(w / h - ratio) / ratio < 0.04) : undefined;
  if (exact) return exact;
  if (inClass.length) return [...inClass].sort((p, q) => q[0] * q[1] - p[0] * p[1])[0];
  if (!ratio) return undefined;
  const w = Math.round(Math.sqrt(area * ratio)); return [w, Math.round(area / w)];
}
/** USD per second for models billed in video tokens: (width × height × 24 fps / 1024) tokens a second × the token rate
    for this quality ("video_tokens[_<quality>][_without_audio]"; video-input rates never apply here). */
export function tokenUsdPerSecond(m: Pick<VideoModelInfo, "skus" | "sizes">, resolution: string, aspect: string, audio = true): number | undefined {
  let rate: number | undefined, score = -1;
  for (const [k, v] of Object.entries(m.skus)) {
    if (!k.startsWith("video_tokens") || /with_video_input/.test(k) || !Number.isFinite(v)) continue;
    const silent = /_without_audio/.test(k), q = k.replace(/^video_tokens/, "").replace(/_without_audio/, "").replace(/^_/, "").toLowerCase();
    if (q && q !== resolution.toLowerCase()) continue;
    if (silent && audio) continue;
    const s = (q ? 2 : 0) + (silent === !audio ? 1 : 0);
    if (s > score || (s === score && v > (rate ?? 0))) { rate = v; score = s; }
  }
  const size = frameSize(m, resolution, aspect);
  return rate != null && size ? (size[0] * size[1] * 24 / 1024) * rate : undefined;
}
/** The per-second rate either way: by the second, or by video tokens. */
export const rateFor = (m: Pick<VideoModelInfo, "skus" | "sizes">, resolution: string, aspect: string, audio = true) => usdPerSecond(m, resolution, audio) ?? tokenUsdPerSecond(m, resolution, aspect, audio);
/** What a clip costs before it's made: seconds × the per-second rate, plus any per-reference-image charge. */
export function estimateVideoUsd(m: VideoModelInfo, seconds: number, resolution: string, aspect: string, audio = true, references = 0) {
  const per = rateFor(m, resolution, aspect, audio); if (per == null) return undefined;
  return Math.round((seconds * per + references * (m.skus.reference_images || 0)) * 1e4) / 1e4;
}

interface OrVideoModel { id?: string; name?: string; created?: number; supported_durations?: number[]; supported_resolutions?: string[]; supported_aspect_ratios?: string[]; supported_sizes?: string[] | null; supported_frame_images?: string[]; generate_audio?: boolean; pricing_skus?: Record<string, string | number> }
/** OpenRouter's catalogue → the curated models (plus up to three newest Kling models), then every other general video model, in menu order, lengths capped at VIDEO_LENGTH_CAP. */
export function parseVideoModels(j: unknown): VideoModelInfo[] {
  const data = ((j as { data?: OrVideoModel[] })?.data || []).filter(x => x && typeof x.id === "string");
  const kling = data.filter(x => (KLING.test(x.id!) || KLING.test(x.name || "")) && !NOT_GENERAL.test(x.id! + " " + (x.name || "")) && !VIDEO_MODELS.includes(x.id!))
    .sort((a, b) => (b.created || 0) - (a.created || 0)).slice(0, KLING_MAX).map(x => x.id!);
  // Kling right after the top picks (newest first: 4.5, then 4.0 …)
  const at = VIDEO_MODELS.indexOf("bytedance/seedance-2.6") + 1, curated = [...VIDEO_MODELS.slice(0, at), ...kling, ...VIDEO_MODELS.slice(at)];
  // every other general video model OpenRouter lists, newest first, after the curated ones
  const rest = data.filter(x => !curated.includes(x.id!) && !NOT_GENERAL.test(x.id! + " " + (x.name || "")) && !x.id!.includes(":") && !KLING.test(x.id! + " " + (x.name || "")))
    .sort((a, b) => (b.created || 0) - (a.created || 0)).map(x => x.id!);
  const ids = [...curated, ...rest];
  return ids.flatMap(id => {
    const x = data.find(e => e.id === id); if (!x) return [];
    const skus = Object.fromEntries(Object.entries(x.pricing_skus || {}).map(([k, v]) => [k, Number(v)]).filter(([, v]) => Number.isFinite(v as number))) as Record<string, number>;
    const provider = providerOf(id), bare = String(x.name || id).replace(/^[^:]+:\s*/, "");
    const m: VideoModelInfo = {
      id, provider, name: bare.length < 7 && !bare.toLowerCase().includes(provider.toLowerCase()) ? `${provider} ${bare}` : bare, // "MiniMax: H3" stays "MiniMax H3", "H3 Max" → "MiniMax H3 Max"
      durations: [...new Set((x.supported_durations || []).filter(n => Number.isInteger(n) && n > 0 && n <= VIDEO_LENGTH_CAP))].sort((a, b) => a - b),
      resolutions: [...(x.supported_resolutions || [])].sort((a, b) => resRank(a) - resRank(b)),
      aspects: x.supported_aspect_ratios || [], frames: (x.supported_frame_images || []).filter(f => f === "first_frame" || f === "last_frame"),
      references: REFERENCE_MODELS.has(id), audio: x.generate_audio === true, sizes: (x.supported_sizes || []).filter(s => /^\d+x\d+$/.test(s)), skus, created: x.created,
    };
    return m.durations.length && m.resolutions.length && m.aspects.length && m.resolutions.every(r => rateFor(m, r, m.aspects[0]) != null) ? [m] : [];
  });
}
/** One line for the model menu: "Up to 15 s · 480p–1080p · start/end frames · sound". */
export function videoModelBlurb(m: Pick<VideoModelInfo, "durations" | "resolutions" | "frames" | "audio" | "references">) {
  const d = m.durations, run = d.every((n, i) => i === 0 || n === d[i - 1] + 1);
  const len = run ? `${d[0] === d[d.length - 1] ? "" : "Up to "}${d[d.length - 1]} s` : `${either(d)} s`;
  const res = m.resolutions.length > 1 ? `${m.resolutions[0]}–${m.resolutions[m.resolutions.length - 1]}` : m.resolutions[0];
  return [len, res, m.frames.includes("last_frame") ? "start/end frames" : m.frames.length ? "start frame" : "", m.references ? "reference images" : "", m.audio ? "sound" : ""].filter(Boolean).join(" · ");
}
const catalogs = new WeakMap<Deps, { at: number; ok: boolean; list: VideoModelInfo[] }>();
/** The curated models, read from OpenRouter at most once an hour (a failed read retries after 5 minutes). Wan 3.0 is always there. */
export async function videoModels(d: Deps): Promise<VideoModelInfo[]> {
  const c = catalogs.get(d); if (c && now(d) - c.at < (c.ok ? 3600_000 : 300_000)) return c.list;
  let list: VideoModelInfo[] = [], ok = false;
  try { const r = await d.fetch(OR + "/models", { headers: { "X-Title": "Perri" } }); if (r.ok) { list = parseVideoModels(await r.json()); ok = list.length > 0; } } catch { /* fall back below */ }
  if (!list.some(m => m.id === VIDEO_MODEL)) list.push(WAN);
  catalogs.set(d, { at: now(d), ok, list }); return list;
}
/** Every quality × shape × sound rate (USD a second, key "1080p|16:9|1"), so the app can show what a clip will cost —
    the same numbers handleCreateVideo checks against. */
export function videoRates(m: VideoModelInfo) {
  const rates: Record<string, number> = {};
  for (const r of m.resolutions) for (const a of m.aspects) for (const s of m.audio ? [1, 0] : [1]) {
    const v = rateFor(m, r, a, s === 1); if (v != null) rates[`${r}|${a}|${s}`] = Math.round(v * 1e6) / 1e6;
  }
  return rates;
}
/** For the app's menus: everything but raw prices and sizes, plus a one-line summary and the rates for the cost estimate. */
export async function videoModelsForApp(d: Deps) {
  return (await videoModels(d)).map(m => { const { skus, sizes: _sizes, ...rest } = m; return { ...rest, top: isTopVideoModel(m.id, m.name), blurb: videoModelBlurb(m), rates: videoRates(m), refUsd: skus.reference_images || 0 }; });
}

type Status = "pending" | "in_progress" | "completed" | "failed" | "cancelled" | "expired";
interface VideoJob { id: string; userId: string; subscriptionId: string; model?: string; prompt: string; duration: number; resolution: string; aspectRatio: string; estUsd?: number;
  status: Status; createdAt: number; updatedAt: number; cost?: number; error?: string; contentUrl?: string; recorded?: boolean;
  /** copied into the account's saved files (media.ts); tries counts failed attempts */ saved?: boolean; saveTries?: number }
const K = { job: (id: string) => "video:" + id };
const now = (d: Deps) => (d.now ? d.now() : Date.now());
const JOB_ID = /^[A-Za-z0-9_-]{4,80}$/;

function keyOf(d: Deps, s: SubRecord) {
  if (!s.keyEnc) throw new HttpError(409, "Your plan isn't ready yet — try again in a moment.");
  return decrypt(d.env.KEY_ENCRYPTION_SECRET, s.keyEnc);
}
async function orJson(d: Deps, url: string, key: string, init: RequestInit = {}) {
  const r = await d.fetch(url, { ...init, headers: { Authorization: "Bearer " + key, "Content-Type": "application/json", "X-Title": "Perri", ...(init.headers || {}) } });
  const j = await r.json().catch(() => ({})) as Record<string, unknown> & { error?: { message?: string } | string };
  if (!r.ok) {
    const raw = (typeof j.error === "string" ? j.error : j.error?.message) || "";
    console.error(`[perri] Video API ${r.status}:`, raw.slice(0, 300)); // the provider's own words stay in our logs, never shown to customers
    const status = isServiceBalance(raw) ? 503 : isCreditsError(raw) || r.status === 402 ? 402 : r.status === 429 ? 429 : r.status >= 500 ? 502 : 400;
    throw new HttpError(status, userMessage(status === 503 ? 0 : status, raw));
  }
  return j;
}

const IMAGE_URL = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/, IMAGE_MAX_CHARS = 4_200_000; // ≈ 3 MB once decoded

function imageArg(v: unknown, what: string) {
  if (v == null || v === "") return undefined;
  if (typeof v !== "string" || !IMAGE_URL.test(v)) throw new HttpError(400, `${what} must be a PNG, JPEG or WebP image.`);
  if (v.length > IMAGE_MAX_CHARS) throw new HttpError(400, `${what} is too large — use an image under 3 MB.`);
  return v;
}

/** Start rendering. Checks the settings against the chosen model, and that the customer has enough credits left for
    this clip, before anything is charged. */
export async function handleCreateVideo(d: Deps, userId: string, body: unknown) {
  const b = (body || {}) as Record<string, unknown>;
  const modelId = typeof b.model === "string" && b.model ? b.model : VIDEO_MODEL;
  const m = (await videoModels(d)).find(x => x.id === modelId);
  if (!m) throw new HttpError(400, "Choose one of the video models on the list.");
  const prompt = typeof b.prompt === "string" ? b.prompt.trim().slice(0, 4000) : "";
  const duration = Math.round(Number(b.duration)), resolution = String(b.resolution ?? ""), aspectRatio = String(b.aspectRatio || "16:9");
  const firstFrame = imageArg(b.firstFrame, "The first frame"), lastFrame = imageArg(b.lastFrame, "The last frame");
  const refsIn = Array.isArray(b.references) ? b.references : [];
  if (refsIn.length > MAX_REFERENCES) throw new HttpError(400, `Add up to ${MAX_REFERENCES} reference images.`);
  const references = refsIn.map((r, i) => imageArg(r, `Reference image ${i + 1}`)).filter((r): r is string => !!r);
  const audio = typeof b.generateAudio === "boolean" && m.audio ? b.generateAudio : undefined;
  if (prompt.length < 10 && !firstFrame) throw new HttpError(400, "Describe the video first.");
  if (!m.durations.includes(duration)) {
    const run = m.durations.every((n, i) => i === 0 || n === m.durations[i - 1] + 1);
    throw new HttpError(400, run ? `Videos can be ${m.durations[0]}–${m.durations[m.durations.length - 1]} seconds long.` : `${m.name} makes ${either(m.durations)} second videos.`);
  }
  if (!m.resolutions.includes(resolution)) throw new HttpError(400, `Choose ${either(m.resolutions)}.`);
  if (!m.aspects.includes(aspectRatio)) throw new HttpError(400, "Choose a supported shape.");
  if ((firstFrame && !m.frames.includes("first_frame")) || (lastFrame && !m.frames.includes("last_frame"))) throw new HttpError(400, `${m.name} can't start or end on a chosen picture.`);
  if (lastFrame && !firstFrame) throw new HttpError(400, "Add a first frame to go with the last frame.");
  if (references.length && !m.references) throw new HttpError(400, `${m.name} doesn't take reference images — use a first frame, or choose Wan 3.0.`);
  if (references.length && firstFrame) throw new HttpError(400, "Use either start/end frames or reference images, not both.");
  const sub = await activeSubOf(d, userId);
  if (!sub?.keyHash) throw new HttpError(409, "Video creation needs an active plan — choose a plan first.");
  await rateLimit(d, userId, "video", VIDEOS_PER_HOUR);
  const k = await orGetKey(d, sub.keyHash);
  const leftUsd = Math.max(0, (k.limit ?? 0) - k.usage), needUsd = estimateVideoUsd(m, duration, resolution, aspectRatio, audio !== false, references.length) ?? Infinity;
  const credits = (usd: number) => Math.ceil(usd / USD_PER_CREDIT);
  if (needUsd > leftUsd) {
    const n = (x: number) => x.toLocaleString("en-IN");
    throw new HttpError(402, `This video needs ≈ ${n(credits(needUsd))} credits; you have ${n(Math.floor(leftUsd / USD_PER_CREDIT))} left this month. Choose a shorter clip or lower quality, or top up on Plans & credits.`);
  }
  const frame = (url: string, frame_type: string) => ({ type: "image_url", image_url: { url }, frame_type });
  const frames = [firstFrame && frame(firstFrame, "first_frame"), lastFrame && frame(lastFrame, "last_frame")].filter(Boolean);
  const j = await orJson(d, OR, keyOf(d, sub), { method: "POST", body: JSON.stringify({
    model: m.id, ...(prompt ? { prompt } : {}), duration, resolution, aspect_ratio: aspectRatio,
    ...(frames.length ? { frame_images: frames } : {}),
    ...(references.length ? { input_references: references.map(url => ({ type: "image_url", image_url: { url } })) } : {}),
    ...(audio !== undefined ? { generate_audio: audio } : {}) }) });
  const id = String(j.id || ""); if (!JOB_ID.test(id)) throw new HttpError(502, "OpenRouter didn't start the video. Please try again.");
  const job: VideoJob = { id, userId, subscriptionId: sub.subscriptionId, model: m.id, prompt, duration, resolution, aspectRatio, estUsd: needUsd, status: (j.status as Status) || "pending", createdAt: now(d), updatedAt: now(d) };
  await d.store.set(K.job(id), job);
  return { jobId: id, status: job.status, estimateCredits: credits(needUsd) };
}

async function ownJob(d: Deps, userId: string, id: string) {
  const job = JOB_ID.test(id) ? await d.store.get<VideoJob>(K.job(id)) : null;
  if (!job || job.userId !== userId) throw new HttpError(404, "We couldn't find this video.");
  return job;
}
async function keyForJob(d: Deps, job: VideoJob) {
  const s = await loadSub(d, job.subscriptionId); if (!s) throw new HttpError(404, "The plan this video was made with is gone.");
  return keyOf(d, s);
}

/** Progress. Finished or failed jobs answer from our record without asking OpenRouter again. */
export async function handleVideoStatus(d: Deps, userId: string, id: string) {
  let job = await ownJob(d, userId, id);
  if (job.status === "pending" || job.status === "in_progress") {
    const j = await orJson(d, `${OR}/${encodeURIComponent(id)}`, await keyForJob(d, job)) as { status?: Status; unsigned_urls?: string[]; usage?: { cost?: number }; error?: { message?: string } | string };
    const rawError = typeof j.error === "string" ? j.error : j.error?.message, error = rawError ? userMessage(0, rawError) : undefined;
    job = { ...job, status: j.status || job.status, updatedAt: now(d), ...(j.unsigned_urls?.[0] ? { contentUrl: j.unsigned_urls[0] } : {}),
      ...(typeof j.usage?.cost === "number" ? { cost: j.usage.cost } : {}), ...(error ? { error } : {}) };
    if (job.status === "completed" && !job.recorded) {
      job.recorded = true;
      await record(d, r => r.videoMade(userId, { seconds: job.duration, costUsd: job.cost ?? job.estUsd ?? videoCostUsd(job.duration, job.resolution as VideoResolution) }));
    }
    await d.store.set(K.job(id), job);
  }
  // keep the finished file in the customer's account (server side, so it's saved even if the app was closed)
  if (job.status === "completed" && !job.saved && (job.saveTries || 0) < 3 && mediaEnabled(d)) {
    try { const ok = await saveVideoFile(d, userId, id, await videoContent(d, userId, id)); job = ok ? { ...job, saved: true } : { ...job, saveTries: 3 }; } // no plan or no room: stop trying
    catch (e) { job = { ...job, saveTries: (job.saveTries || 0) + 1 }; console.error(`[perri] Couldn't save video ${id}:`, (e as Error).message); }
    await d.store.set(K.job(id), job);
  }
  return { jobId: id, status: job.status, ready: job.status === "completed", cost: job.cost, error: job.error ? userMessage(0, job.error) : undefined, // also cleans errors saved before this check
    ...(job.status === "failed" && !job.error ? { error: "The video couldn't be made. You weren't charged — try a different description." } : {}) };
}

/** The finished MP4, fetched from OpenRouter with the plan key and passed straight through. */
export async function videoContent(d: Deps, userId: string, id: string): Promise<Response> {
  const job = await ownJob(d, userId, id);
  if (job.status !== "completed") throw new HttpError(409, "This video isn't ready yet.");
  const url = job.contentUrl || `${OR}/${encodeURIComponent(id)}/content?index=0`;
  if (!/^https:\/\/openrouter\.ai\//.test(url)) throw new HttpError(502, "Unexpected video location.");
  const r = await d.fetch(url, { headers: { Authorization: "Bearer " + (await keyForJob(d, job)) } });
  if (!r.ok || !r.body) throw new HttpError(r.status === 404 ? 410 : 502, r.status === 404 ? "This video is no longer available from the provider." : "Couldn't download the video. Try again.");
  return new Response(r.body, { headers: { "Content-Type": r.headers.get("content-type") || "video/mp4", "Cache-Control": "private, max-age=3600", "Content-Disposition": `inline; filename="perri-video-${id.slice(0, 12)}.mp4"` } });
}
