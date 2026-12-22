/* Lasting storage for what customers make (pictures, videos, voice-overs) in Cloudflare R2.
   The browser keeps its own copy (src/lib/videostore.ts) and uploads straight to R2 with a short-lived signed URL, so
   big files never pass through this server; finished videos are copied here by the server itself. Each account may keep
   what its plan allows (pricing.ts storageGb); after a plan ends the files stay readable for 30 days, then are deleted.
   Without the R2 settings this is all off and the app keeps files in the browser only, as before. */
import { createHash, createHmac } from "node:crypto";
import { HttpError, activeSubOf, type Deps } from "./core";
import { TIERS, type Tier } from "./pricing";

export interface MediaEnv { R2_ACCOUNT_ID?: string; R2_ACCESS_KEY_ID?: string; R2_SECRET_ACCESS_KEY?: string; R2_BUCKET?: string }
type MDeps = Deps & { env: Deps["env"] & MediaEnv };
interface FileInfo { bytes: number; type: string; at: number }
interface MediaIndex { files: Record<string, FileInfo>; bytes: number; endedAt?: number }

export const KEEP_AFTER_PLAN_MS = 30 * 864e5;
const MAX_FILE = 300 * 1024 * 1024, GB = 1024 ** 3;
/** The videostore keys the app uses: "<id>:<n>", "sheet:…", "el:…", job ids, "upload_…". */
const FILE_KEY = /^[\w:.\-]{1,160}$/;
const TYPE = /^(?:image\/(?:png|jpeg|webp|gif)|video\/(?:mp4|webm|quicktime)|audio\/(?:mpeg|mp3|wav|webm|ogg|mp4))$/;
const K = { index: (u: string) => "media:" + u, users: "mediausers", lock: (u: string) => "medialock:" + u };
const now = (d: Deps) => (d.now ? d.now() : Date.now());

export const mediaEnabled = (d: MDeps) => !!(d.env.R2_ACCOUNT_ID && d.env.R2_ACCESS_KEY_ID && d.env.R2_SECRET_ACCESS_KEY && d.env.R2_BUCKET);
const need = (d: MDeps) => { if (!mediaEnabled(d)) throw new HttpError(503, "Saving files to your account isn't set up yet."); };
const objectKey = (userId: string, key: string) => `u/${userId.replace(/[^\w-]/g, "")}/${createHash("sha256").update(key).digest("hex")}`;
const validKey = (k: unknown) => { if (typeof k !== "string" || !FILE_KEY.test(k)) throw new HttpError(400, "Invalid file."); return k; };

/* ---------- R2 (S3 API) with presigned URLs: AWS Signature V4, query-string form ---------- */
const enc = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, c => "%" + c.charCodeAt(0).toString(16).toUpperCase());
const hmac = (k: Buffer | string, s: string) => createHmac("sha256", k).update(s).digest();
/** A URL R2 accepts for `method` on this object for `expires` seconds. contentLength pins an upload's exact size. */
export function presign(d: MDeps, method: "GET" | "PUT" | "HEAD" | "DELETE", key: string, expires: number, contentLength?: number) {
  const e = d.env, host = `${e.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`, path = `/${enc(e.R2_BUCKET!)}/${key.split("/").map(enc).join("/")}`;
  const t = new Date(now(d)).toISOString().replace(/[-:]|\.\d{3}/g, ""), day = t.slice(0, 8), scope = `${day}/auto/s3/aws4_request`;
  const signed = contentLength != null ? "content-length;host" : "host";
  const q: Record<string, string> = { "X-Amz-Algorithm": "AWS4-HMAC-SHA256", "X-Amz-Credential": `${e.R2_ACCESS_KEY_ID}/${scope}`, "X-Amz-Date": t, "X-Amz-Expires": String(expires), "X-Amz-SignedHeaders": signed };
  const query = Object.keys(q).sort().map(k => `${enc(k)}=${enc(q[k])}`).join("&");
  const headers = (contentLength != null ? `content-length:${contentLength}\n` : "") + `host:${host}\n`;
  const canonical = [method, path, query, headers, signed, "UNSIGNED-PAYLOAD"].join("\n");
  const toSign = ["AWS4-HMAC-SHA256", t, scope, createHash("sha256").update(canonical).digest("hex")].join("\n");
  const key4 = ["auto", "s3", "aws4_request"].reduce((k, s) => hmac(k, s), hmac("AWS4" + e.R2_SECRET_ACCESS_KEY, day));
  return `https://${host}${path}?${query}&X-Amz-Signature=${createHmac("sha256", key4).update(toSign).digest("hex")}`;
}
async function r2(d: MDeps, method: "HEAD" | "DELETE" | "PUT", key: string, body?: ArrayBuffer, type?: string) {
  const r = await d.fetch(presign(d, method, key, 300), { method, ...(body ? { body, headers: { "Content-Type": type || "application/octet-stream" } } : {}) });
  if (!r.ok && !(method === "DELETE" && r.status === 404) && !(method === "HEAD" && r.status === 404)) throw new HttpError(502, "Couldn't reach file storage — please try again.");
  return r;
}

/* ---------- the per-account index (sizes for the quota, list for cleanup), changed under a short lock ---------- */
const load = async (d: Deps, userId: string) => (await d.store.get<MediaIndex>(K.index(userId))) || { files: {}, bytes: 0 };
async function update<T>(d: Deps, userId: string, fn: (ix: MediaIndex) => T): Promise<T> {
  for (let i = 0; i < 40; i++) {
    if (await d.store.set(K.lock(userId), 1, { onlyIfNew: true, ttlSec: 15 })) {
      try {
        const ix = await load(d, userId); const out = fn(ix);
        ix.bytes = Object.values(ix.files).reduce((n, f) => n + f.bytes, 0);
        if (Object.keys(ix.files).length || ix.endedAt) await d.store.set(K.index(userId), ix); else await d.store.del(K.index(userId));
        return out;
      } finally { await d.store.del(K.lock(userId)); }
    }
    await (d.sleep ? d.sleep(50) : new Promise(r => setTimeout(r, 50)));
  }
  throw new HttpError(503, "Busy saving your files — try again in a moment.");
}
async function remember(d: Deps, userId: string) {
  const all = (await d.store.get<string[]>(K.users)) || [];
  if (!all.includes(userId)) await d.store.set(K.users, [...all, userId]);
}

/** Bytes this account may keep: its active plan's allowance; 0 without a plan (files already saved stay readable). */
export async function storageLimit(d: Deps, userId: string) {
  const s = await activeSubOf(d, userId);
  return s ? ((TIERS[s.packageId] as Tier).storageGb ?? 5) * GB : 0;
}

/* ---------- endpoints ---------- */
/** 1. Ask to upload a file: a URL to PUT exactly `bytes` to (10 min), or { exists } when it's already saved. */
export async function handleMediaUpload(d: MDeps, userId: string, body: unknown) {
  need(d); const b = (body || {}) as Record<string, unknown>;
  const key = validKey(b.key), type = String(b.type || ""), bytes = Number(b.bytes);
  if (!TYPE.test(type)) throw new HttpError(400, "That kind of file can't be saved.");
  if (!(Number.isInteger(bytes) && bytes > 0 && bytes <= MAX_FILE)) throw new HttpError(413, "That file is too large to save.");
  const ix = await load(d, userId);
  if (ix.files[key]) return { exists: true };
  const limit = await storageLimit(d, userId);
  if (!limit) throw new HttpError(409, "Saving files to your account comes with a plan.");
  if (ix.bytes + bytes > limit) throw new HttpError(413, `Your storage is full (${gb(ix.bytes)} of ${gb(limit)}) — delete old creations or upgrade your plan.`);
  return { url: presign(d, "PUT", objectKey(userId, key), 600, bytes) };
}
/** 2. The upload finished: check it really is there (and its real size), then count it. */
export async function handleMediaDone(d: MDeps, userId: string, body: unknown) {
  need(d); const b = (body || {}) as Record<string, unknown>;
  const key = validKey(b.key), type = TYPE.test(String(b.type || "")) ? String(b.type) : "application/octet-stream";
  const h = await r2(d, "HEAD", objectKey(userId, key));
  if (h.status === 404) throw new HttpError(404, "The upload didn't arrive — please try again.");
  const bytes = Number(h.headers.get("content-length") || 0);
  await update(d, userId, ix => { ix.files[key] = { bytes, type, at: now(d) }; });
  await remember(d, userId);
  return { ok: true, bytes };
}
/** A short-lived link to one of the account's own files. */
export async function handleMediaFile(d: MDeps, userId: string, body: unknown) {
  need(d); const key = validKey(((body || {}) as Record<string, unknown>).key);
  const ix = await load(d, userId); if (!ix.files[key]) throw new HttpError(404, "Not saved in your account.");
  return { url: presign(d, "GET", objectKey(userId, key), 3600), type: ix.files[key].type };
}
export async function handleMediaDelete(d: MDeps, userId: string, body: unknown) {
  need(d); const raw = ((body || {}) as Record<string, unknown>).keys;
  const keys = (Array.isArray(raw) ? raw : []).slice(0, 200).map(validKey);
  const ix = await load(d, userId), gone = keys.filter(k => ix.files[k]);
  for (const k of gone) await r2(d, "DELETE", objectKey(userId, k));
  await update(d, userId, x => { for (const k of gone) delete x.files[k]; });
  return { ok: true, deleted: gone.length };
}
export async function handleMediaUsage(d: MDeps, userId: string): Promise<{ enabled: boolean; bytes: number; limitBytes: number; files: number; readOnly: boolean; deleteAt?: number }> {
  if (!mediaEnabled(d)) return { enabled: false, bytes: 0, limitBytes: 0, files: 0, readOnly: false };
  const ix = await load(d, userId), limit = await storageLimit(d, userId);
  return { enabled: true, bytes: ix.bytes, limitBytes: limit, files: Object.keys(ix.files).length, readOnly: !limit,
    ...(ix.endedAt && !limit ? { deleteAt: ix.endedAt + KEEP_AFTER_PLAN_MS } : {}) };
}
const gb = (n: number) => `${(n / GB).toFixed(n < GB ? 2 : 1)} GB`;

/** A finished video, saved by the server (not the browser): copied from the provider once. False when it can't be kept
    (storage off, no plan, or no room) — the app then still has its own copy and the provider's for a while. */
export async function saveVideoFile(d: MDeps, userId: string, key: string, file: Response) {
  if (!mediaEnabled(d)) return false;
  const ix = await load(d, userId); if (ix.files[key]) return true;
  const limit = await storageLimit(d, userId); if (!limit) return false;
  const buf = await file.arrayBuffer(), type = (file.headers.get("content-type") || "video/mp4").split(";")[0];
  if (ix.bytes + buf.byteLength > limit) return false;
  await r2(d, "PUT", objectKey(userId, key), buf, type);
  await update(d, userId, x => { x.files[key] = { bytes: buf.byteLength, type, at: now(d) }; });
  await remember(d, userId);
  return true;
}

/** Account deleted: every saved file goes too. */
export async function removeMedia(d: MDeps, userId: string) {
  const ix = await d.store.get<MediaIndex>(K.index(userId)); if (!ix) return;
  if (mediaEnabled(d)) for (const k of Object.keys(ix.files)) await r2(d, "DELETE", objectKey(userId, k));
  await d.store.del(K.index(userId));
  await d.store.set(K.users, ((await d.store.get<string[]>(K.users)) || []).filter(u => u !== userId));
}

/** Plans that ended: mark when, and 30 days later delete the files. A new plan stops the countdown. */
export async function cleanupMedia(d: MDeps) {
  const users = (await d.store.get<string[]>(K.users)) || []; let deleted = 0;
  for (const userId of users) {
    try {
      const ix = await d.store.get<MediaIndex>(K.index(userId));
      if (!ix) { await d.store.set(K.users, ((await d.store.get<string[]>(K.users)) || []).filter(u => u !== userId)); continue; }
      const live = (await storageLimit(d, userId)) > 0;
      if (live && ix.endedAt) await update(d, userId, x => { delete x.endedAt; });
      else if (!live && !ix.endedAt) await update(d, userId, x => { x.endedAt = now(d); });
      else if (!live && ix.endedAt && now(d) - ix.endedAt >= KEEP_AFTER_PLAN_MS) { await removeMedia(d, userId); deleted++; }
    } catch (e) { console.error(`[perri] Media cleanup for ${userId} failed:`, (e as Error).message); }
  }
  return { checked: users.length, deleted };
}
export function startMediaCleanup(d: MDeps) {
  if (!mediaEnabled(d)) return;
  const tick = () => cleanupMedia(d).then(r => { if (r.deleted) console.log(`[perri] Deleted saved files of ${r.deleted} account(s) whose plan ended over 30 days ago`); }).catch(e => console.error("[perri] Media cleanup failed:", (e as Error).message));
  setTimeout(tick, 5 * 60_000).unref(); setInterval(tick, 6 * 3600_000).unref();
}
