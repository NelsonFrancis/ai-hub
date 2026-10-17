/* Video creation: Claude Opus 5.5 writes the shot in chat, Alibaba Wan 3.0 renders it through OpenRouter's video API.
   Jobs run with the customer's own plan key (decrypted here, never sent to the browser), so the cost comes out of their
   monthly credits like any chat. Rendering takes 1–3 minutes; the app polls GET /api/video/:id, then downloads the MP4
   through GET /api/video/:id/content. */
import { HttpError, decrypt, orGetKey, activeSubOf, loadSub, rateLimit, record, type Deps, type SubRecord } from "./core";
import { USD_PER_CREDIT } from "./pricing";

export const VIDEO_MODEL = "alibaba/wan-3.0";
/** Wan 3.0's price per second of video, by quality (OpenRouter pricing_skus). */
export const VIDEO_USD_PER_SECOND = { "480p": 0.05, "720p": 0.1, "1080p": 0.2 } as const;
export type VideoResolution = keyof typeof VIDEO_USD_PER_SECOND;
export const VIDEO_ASPECTS = ["16:9", "9:16", "1:1", "4:3", "3:4"] as const;
export const VIDEO_MIN_S = 2, VIDEO_MAX_S = 15, VIDEOS_PER_HOUR = 10;
const OR = "https://openrouter.ai/api/v1/videos";

export const videoCostUsd = (seconds: number, res: VideoResolution) => Math.round(seconds * VIDEO_USD_PER_SECOND[res] * 1e4) / 1e4;
export const videoCostCredits = (seconds: number, res: VideoResolution) => Math.ceil(videoCostUsd(seconds, res) / USD_PER_CREDIT);

type Status = "pending" | "in_progress" | "completed" | "failed" | "cancelled" | "expired";
interface VideoJob { id: string; userId: string; subscriptionId: string; prompt: string; duration: number; resolution: VideoResolution; aspectRatio: string;
  status: Status; createdAt: number; updatedAt: number; cost?: number; error?: string; contentUrl?: string; recorded?: boolean }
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
    const msg = typeof j.error === "string" ? j.error : j.error?.message || `OpenRouter error ${r.status}`;
    throw new HttpError(r.status === 402 ? 402 : r.status === 429 ? 429 : r.status >= 500 ? 502 : 400, msg);
  }
  return j;
}

/** Start rendering. Checks the customer has enough credits left for this clip before anything is charged. */
export async function handleCreateVideo(d: Deps, userId: string, body: unknown) {
  const b = (body || {}) as Record<string, unknown>;
  const prompt = typeof b.prompt === "string" ? b.prompt.trim().slice(0, 4000) : "";
  const duration = Math.round(Number(b.duration)), resolution = b.resolution as VideoResolution, aspectRatio = String(b.aspectRatio || "16:9");
  if (prompt.length < 10) throw new HttpError(400, "Describe the video first.");
  if (!(duration >= VIDEO_MIN_S && duration <= VIDEO_MAX_S)) throw new HttpError(400, `Videos can be ${VIDEO_MIN_S}–${VIDEO_MAX_S} seconds long.`);
  if (!(resolution in VIDEO_USD_PER_SECOND)) throw new HttpError(400, "Choose 480p, 720p or 1080p.");
  if (!(VIDEO_ASPECTS as readonly string[]).includes(aspectRatio)) throw new HttpError(400, "Choose a supported shape.");
  const sub = await activeSubOf(d, userId);
  if (!sub?.keyHash) throw new HttpError(409, "Video creation needs an active plan — choose a plan first.");
  await rateLimit(d, userId, "video", VIDEOS_PER_HOUR);
  const k = await orGetKey(d, sub.keyHash);
  const leftUsd = Math.max(0, (k.limit ?? 0) - k.usage), needUsd = videoCostUsd(duration, resolution);
  if (needUsd > leftUsd) {
    const n = (x: number) => x.toLocaleString("en-IN");
    throw new HttpError(402, `This video needs ≈ ${n(videoCostCredits(duration, resolution))} credits; you have ${n(Math.floor(leftUsd / USD_PER_CREDIT))} left this month. Choose a shorter clip or lower quality, or top up on Plans & credits.`);
  }
  const j = await orJson(d, OR, keyOf(d, sub), { method: "POST", body: JSON.stringify({ model: VIDEO_MODEL, prompt, duration, resolution, aspect_ratio: aspectRatio }) });
  const id = String(j.id || ""); if (!JOB_ID.test(id)) throw new HttpError(502, "OpenRouter didn't start the video. Please try again.");
  const job: VideoJob = { id, userId, subscriptionId: sub.subscriptionId, prompt, duration, resolution, aspectRatio, status: (j.status as Status) || "pending", createdAt: now(d), updatedAt: now(d) };
  await d.store.set(K.job(id), job);
  return { jobId: id, status: job.status, estimateCredits: videoCostCredits(duration, resolution) };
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
    const error = typeof j.error === "string" ? j.error : j.error?.message;
    job = { ...job, status: j.status || job.status, updatedAt: now(d), ...(j.unsigned_urls?.[0] ? { contentUrl: j.unsigned_urls[0] } : {}),
      ...(typeof j.usage?.cost === "number" ? { cost: j.usage.cost } : {}), ...(error ? { error } : {}) };
    if (job.status === "completed" && !job.recorded) {
      job.recorded = true;
      await record(d, r => r.videoMade(userId, { seconds: job.duration, costUsd: job.cost ?? videoCostUsd(job.duration, job.resolution) }));
    }
    await d.store.set(K.job(id), job);
  }
  return { jobId: id, status: job.status, ready: job.status === "completed", cost: job.cost, error: job.error,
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
