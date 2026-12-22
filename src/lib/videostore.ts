/* Finished videos, created pictures and voice-overs. This browser keeps a copy in its own IndexedDB stores (apart from
   chats), and for a signed-in customer with a plan every file is also saved to their account (server/media.ts, Cloudflare
   R2): each new file is uploaded in the background, and a file missing here (another device, or after signing out and
   back in) is downloaded from the account and kept here again. Without an account or plan it all stays in this browser. */
import type { AppState } from "../types";
import { store, ui, toast } from "./state";
import { api, ApiError } from "./billing";

const DB = "perri-media", STORE = "videos", IMAGES = "images", AUDIO = "audio";
type Store = typeof STORE | typeof IMAGES | typeof AUDIO;
const ALL: Store[] = [STORE, IMAGES, AUDIO];
const db: Promise<IDBDatabase | null> = new Promise(res => {
  try {
    const r = indexedDB.open(DB, 3);
    r.onupgradeneeded = () => { for (const s of ALL) if (!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s); };
    r.onsuccess = () => res(r.result); r.onerror = () => res(null);
  } catch { res(null); }
});
async function put(store: Store, id: string, v: unknown) {
  const d = await db; if (!d) return;
  await new Promise<void>(res => { const t = d.transaction(store, "readwrite"); t.objectStore(store).put(v, id); t.oncomplete = () => res(); t.onerror = () => res(); });
}
async function get<T>(store: Store, id: string): Promise<T | null> {
  const d = await db; if (!d) return null;
  return new Promise(res => { const q = d.transaction(store).objectStore(store).get(id); q.onsuccess = () => res((q.result as T) || null); q.onerror = () => res(null); });
}
async function del(stores: Store[], ids: string[]) {
  const d = await db; if (!d || !ids.length) return;
  await new Promise<void>(res => { const t = d.transaction(stores, "readwrite"); for (const s of stores) for (const id of ids) t.objectStore(s).delete(id); t.oncomplete = () => res(); t.onerror = () => res(); });
}

/* ---------- the account copy ---------- */
const KEY = /^[\w:.\-]{1,160}$/;
let off = false;            // the server has no file storage set up: stop asking until the page reloads
let blockedUntil = 0, backfilledAt = 0; // uploads refused (no plan, or storage full): wait 10 minutes, then try again
const blocked = () => Date.now() < blockedUntil, block = () => { blockedUntil = Date.now() + 10 * 60_000; };
const saved = new Set<string>(); // in the account already (this session)
const missing = new Set<string>(), loading = new Map<string, Promise<unknown>>();
const signedIn = () => !!ui.account.user && !off;

const queue: { store: Store; key: string; tries: number }[] = [];
let uploading = false, fullWarned = false;
function enqueue(store: Store, key: string) {
  if (!signedIn() || blocked() || !KEY.test(key) || queue.some(q => q.key === key)) return;
  queue.push({ store, key, tries: 0 }); missing.delete(key); void pump();
}
const FALLBACK: Record<Store, string> = { videos: "video/mp4", images: "image/png", audio: "audio/mpeg" };
async function toBlob(store: Store, v: unknown): Promise<Blob | null> {
  if (v instanceof Blob) return v.type ? v : new Blob([v], { type: FALLBACK[store] });
  if (typeof v === "string" && v.startsWith("data:")) return (await fetch(v)).blob();
  return null;
}
async function upload(store: Store, key: string) {
  const blob = await toBlob(store, await get(store, key)); if (!blob || !blob.size) return;
  const type = blob.type.split(";")[0] || FALLBACK[store];
  const r = await api<{ exists?: boolean; url?: string }>("/api/media/upload", { key, type, bytes: blob.size });
  if (r.exists || !r.url) return;
  const p = await fetch(r.url, { method: "PUT", headers: { "Content-Type": type }, body: blob });
  if (!p.ok) throw new Error(`Upload failed (${p.status})`);
  await api("/api/media/done", { key, type });
}
async function pump() {
  if (uploading) return; uploading = true;
  try {
    while (queue.length && signedIn() && !blocked()) {
      const job = queue[0];
      try { await upload(job.store, job.key); saved.add(job.key); queue.shift(); }
      catch (e) {
        const s = e instanceof ApiError ? e.status : 0;
        if (s === 503) { off = true; break; }
        if (s === 409 || s === 401) { block(); break; }
        if (s === 413 && /storage is full/i.test((e as Error).message)) {
          block();
          if (!fullWarned) { fullWarned = true; toast((e as Error).message, { label: "Upgrade", fn: () => void import("./actions").then(A => A.goView("plans")) }); }
          break;
        }
        if (s === 400 || s === 413 || ++job.tries >= 4) { queue.shift(); continue; } // this one file can't be saved
        await new Promise(r => setTimeout(r, 2000 * 2 ** job.tries));
      }
    }
  } finally { uploading = false; if (blocked() || off) queue.length = 0; }
}

/** A file not in this browser: download it from the account copy and keep it here. */
function fetchRemote<T>(store: Store, key: string): Promise<T | null> {
  if (!signedIn() || !KEY.test(key) || missing.has(key)) return Promise.resolve(null);
  const busy = loading.get(key); if (busy) return busy as Promise<T | null>;
  const p = (async (): Promise<T | null> => {
    try {
      const { url } = await api<{ url: string; type: string }>("/api/media/file", { key });
      const r = await fetch(url); if (!r.ok) return null;
      const blob = await r.blob();
      const v = store === IMAGES ? await new Promise<string>((res, rej) => { const f = new FileReader(); f.onload = () => res(String(f.result)); f.onerror = () => rej(f.error); f.readAsDataURL(blob); }) : blob;
      await put(store, key, v);
      return v as T;
    } catch (e) {
      if (e instanceof ApiError) { if (e.status === 404) missing.add(key); if (e.status === 503) off = true; }
      return null;
    } finally { loading.delete(key); }
  })();
  loading.set(key, p); return p;
}
const read = async <T>(store: Store, key: string) => (await get<T>(store, key)) ?? fetchRemote<T>(store, key);
const write = async (store: Store, key: string, v: unknown) => { await put(store, key, v); enqueue(store, key); };

export const putVideo = (id: string, blob: Blob) => write(STORE, id, blob);
export const getVideo = (id: string) => read<Blob>(STORE, id);
/** A created picture (a data URL), keyed "<creation id>:<n>". */
export const putImage = (id: string, dataUrl: string) => write(IMAGES, id, dataUrl);
export const getImage = (id: string) => read<string>(IMAGES, id);
/** A made voice-over (MP3), keyed by its id in S().audios. */
export const putAudio = (id: string, blob: Blob) => write(AUDIO, id, blob);
export const getAudio = (id: string) => read<Blob>(AUDIO, id);
export const delAudio = (id: string) => forget([id]);

/** Delete files for good: from this browser and from the account. */
export async function forget(keys: string[]) {
  keys = [...new Set(keys.filter(Boolean))]; if (!keys.length) return;
  for (let i = queue.length - 1; i >= 0; i--) if (keys.includes(queue[i].key)) queue.splice(i, 1);
  await del(ALL, keys);
  if (!signedIn()) return;
  const ok = keys.filter(k => KEY.test(k));
  for (let i = 0; i < ok.length; i += 200) await api("/api/media/delete", { keys: ok.slice(i, i + 200) }).catch(() => {});
}

/** Every media key the app's lists point to: created pictures and videos, story sheets and takes, references,
    voice-overs, chat videos, and the frames drawn from videos. */
export function mediaKeys(S: AppState): string[] {
  const out: string[] = [];
  const job = (id?: string) => { if (id) out.push(id, `frame:${id}:first`, `frame:${id}:last`); };
  for (const c of S.creations || []) { if (c.kind === "image") for (let n = 0; n < Math.max(1, c.count || 1); n++) out.push(`${c.id}:${n}`); job(c.jobId); }
  for (const e of S.elements || []) out.push(...(e.images || []));
  for (const ep of S.episodes || []) { for (const s of ep.sheets || []) out.push(...(s.images || [])); for (const c of ep.clips || []) for (const t of c.takes || []) job(t.jobId); }
  for (const a of S.audios || []) out.push(a.id);
  for (const ch of S.chats || []) for (const m of ch.messages || []) job(m.video?.jobId);
  return out;
}
/** Delete files nothing in the app points to any more (call after removing a creation, story, sheet or reference). */
export function forgetUnused(keys: string[]) {
  const used = new Set(mediaKeys(store.S));
  return forget(keys.filter(k => !used.has(k)));
}

/** After each sync: save to the account whatever of `keys` is only in this browser. Runs once a session, and again
    after uploads were refused (no plan yet, storage full) and the 10-minute wait is over — e.g. a plan was bought. */
export async function backfill(keys: string[]) {
  if (backfilledAt && !(blockedUntil > backfilledAt && !blocked())) return;
  const d = await db; if (!d || !signedIn()) return;
  backfilledAt = Date.now(); fullWarned = false;
  for (const key of new Set(keys)) {
    if (saved.has(key) || !KEY.test(key)) continue;
    for (const s of ALL) {
      const has = await new Promise<boolean>(res => { const q = d.transaction(s).objectStore(s).count(key); q.onsuccess = () => res(q.result > 0); q.onerror = () => res(false); });
      if (has) { enqueue(s, key); break; }
    }
  }
}
/** Before signing out: wait for files still uploading. true when none are left (or none can be uploaded anyway). */
export async function flushUploads(timeoutMs = 20_000) {
  const end = Date.now() + timeoutMs;
  while ((queue.length || uploading) && signedIn() && !blocked() && Date.now() < end) await new Promise(r => setTimeout(r, 250));
  return !queue.length || blocked() || !signedIn();
}
/** Signing out: remove every saved video and picture from this browser (the account copy stays). */
export async function clearVideos() {
  queue.length = 0; missing.clear(); saved.clear(); blockedUntil = 0; backfilledAt = 0;
  const d = await db; if (!d) return;
  await new Promise<void>(res => { const t = d.transaction(ALL, "readwrite"); for (const n of ALL) t.objectStore(n).clear(); t.oncomplete = () => res(); t.onerror = () => res(); });
}
