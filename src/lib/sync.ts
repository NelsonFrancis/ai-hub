/* Chat & profile sync for signed-in users. The browser copy stays the working copy (the app works offline);
   changes are uploaded a moment after each save and other devices' changes are fetched every minute.
   Never synced: the plan key, spending, local-AI settings. Large attachments stay on this device. */
import type { AppState, Attachment, Chat, Message } from "../types";
import { store, ui, emit, save, saveListeners, kvGet, kvSet, chat } from "./state";
import { validBackup, cleanBackup } from "./content";
import { api, ApiError } from "./billing";
import { newChat, restoreDraft } from "./actions";
import { backfill, mediaKeys } from "./videostore";

interface SyncMeta { userId: string; since: number; after: string; hashes: Record<string, string>; profileHash: string; first: boolean; /** undefined: this device hasn't had the creations list yet */ workHash?: string }
interface RemoteChat { chatId: string; updated: number; deleted?: boolean; data?: string }
interface SyncResponse { chats: RemoteChat[]; more: boolean; next: { since: number; after: string }; profile: string | null; work?: string | null }

const MAX_WORK = 3_900_000, MAX_ATT = 1_000_000, MAX_CHAT = 1_900_000, MAX_REQUEST = 3_000_000, PULL_EVERY = 60_000;
const CHAT_ID = /^[a-zA-Z0-9_-]{1,64}$/;
const PROFILE_KEYS = ["memory", "bots", "skills", "favorites", "recent", "theme", "palette", "sysExtra", "voiceLang", "lastMode", "lastBot", "useMem", "autoMem"] as const;

/** What was made in the app: creations, stories, references, voice-overs (their files are saved by videostore.ts). */
const WORK_KEYS = ["creations", "episodes", "elements", "audios", "storyWorkflows"] as const;
type Item = { id: string; status?: string };
type Work = Partial<Record<(typeof WORK_KEYS)[number], Item[]>>;

let meta: SyncMeta | null = null;
let running = false, again = false, applying = false, lastPull = 0, debounce: ReturnType<typeof setTimeout> | undefined, timer: ReturnType<typeof setInterval> | undefined;

/* ---------- what gets uploaded ---------- */
/** Short fingerprint of a string (two FNV-1a hashes), to notice what changed since the last sync. */
function hash(s: string) {
  let a = 0x811c9dc5, b = 0x01000193 ^ s.length;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193); b = Math.imul(b ^ c, 0x5bd1e995); }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36) + s.length.toString(36);
}
const placeholder = (a: Attachment): Attachment => ({ kind: "text", name: a.name, data: `[“${a.name}” was too large to sync. It's only on the device where it was added.]` });
const slim = (atts?: Attachment[]) => atts?.map(a => (a.data.length > MAX_ATT ? placeholder(a) : a));
/** Shrink a message's attachments (uploads and created images, also in side-by-side replies) with fn. */
const eachAtts = (m: Message, fn: (atts: Attachment[]) => Attachment[]): Message => ({ ...m, ...(m.atts ? { atts: fn(m.atts) } : {}), ...(m.items ? { items: m.items.map(it => (it.atts ? { ...it, atts: fn(it.atts) } : it)) } : {}) });
function chatJson(c: Chat) {
  const copy: Chat = { ...c, draftAtts: slim(c.draftAtts) || [], messages: c.messages.map(m => eachAtts(m, x => slim(x)!)) };
  let s = JSON.stringify(copy);
  if (s.length > MAX_CHAT) s = JSON.stringify({ ...copy, draftAtts: [], messages: copy.messages.map(m => eachAtts(m, x => x.map(placeholder))) });
  return s.length > MAX_CHAT ? null : s; // still too big: keep it on this device only
}
const syncable = (c: Chat) => CHAT_ID.test(c.id) && (c.messages.length > 0 || !!c.draft?.trim()) && !c.messages.some(m => m.streaming);
const profileJson = () => { const S = store.S as unknown as Record<string, unknown>; return JSON.stringify(Object.fromEntries(PROFILE_KEYS.map(k => [k, S[k]]))); };

const workJson = () => { const S = store.S as unknown as Record<string, unknown>; return JSON.stringify(Object.fromEntries(WORK_KEYS.map(k => [k, S[k] || []]))); };

/* ---------- applying what other devices changed ---------- */
function parseWork(data: string): Work | null {
  try {
    const w = JSON.parse(data); if (!w || typeof w !== "object" || Array.isArray(w)) return null;
    const out: Work = {};
    for (const k of WORK_KEYS) if (Array.isArray(w[k])) out[k] = w[k].filter((x: unknown): x is Item => !!x && typeof x === "object" && typeof (x as Item).id === "string");
    return out;
  } catch { return null; }
}
/** Still being made on this device: keep this device's copy (it's polling the job and will upload the result). */
const busy = (x: Item) => x.status === "pending" || x.status === "in_progress" || x.status === "busy";
/** Take the account's lists. merge (this device's first time): also keep what only this device has. */
function applyWork(remote: Work, merge: boolean) {
  const S = store.S as unknown as Record<string, Item[] | undefined>;
  for (const k of WORK_KEYS) {
    const mine = S[k] || [], theirs = remote[k]; if (!theirs) continue;
    const list = theirs.map(x => { const m = mine.find(y => y.id === x.id); return m && busy(m) ? m : x; });
    for (const m of mine) if (!theirs.some(x => x.id === m.id) && (merge || busy(m))) list.push(m);
    S[k] = list;
  }
}
function parseChat(data: string): Chat | null {
  try { const c = JSON.parse(data); return validBackup({ chats: [c] }) ? (cleanBackup({ chats: [c] }).chats?.[0] ?? null) : null; } catch { return null; }
}
function parseProfile(data: string): Partial<AppState> | null {
  try { const p = JSON.parse(data); if (!validBackup({ ...p, chats: [] })) return null; const out = cleanBackup({ ...p, chats: [] }); delete out.chats; return out; } catch { return null; }
}
/** First sign-in on a device: keep both devices' memory, bots and skills; settings come from the account. */
function mergeProfile(remote: Partial<AppState>) {
  const S = store.S;
  const union = <T extends { id: string }>(a: T[] = [], b: T[] = []) => [...a, ...b.filter(x => !a.some(y => y.id === x.id))];
  Object.assign(S, remote, {
    memory: union(remote.memory, S.memory), bots: union(remote.bots, S.bots), skills: union(remote.skills, S.skills),
    favorites: [...new Set([...(remote.favorites || []), ...S.favorites])], recent: [...new Set([...(remote.recent || []), ...S.recent])].slice(0, 8),
  });
}

function applyRemote(r: SyncResponse, m: SyncMeta) {
  const S = store.S; let changed = false;
  for (const doc of r.chats) {
    const i = S.chats.findIndex(c => c.id === doc.chatId), local = i >= 0 ? S.chats[i] : null;
    const localJson = local ? chatJson(local) : null, localHash = localJson ? hash(localJson) : undefined;
    const dirty = !!local && localHash !== m.hashes[doc.chatId];
    if (dirty || (local && ui.busy && S.current === local.id)) continue; // this device's newer edit will be uploaded and win
    if (doc.deleted) { if (local) { S.chats.splice(i, 1); changed = true; } delete m.hashes[doc.chatId]; continue; }
    const h = hash(doc.data || "");
    if (h === localHash) { m.hashes[doc.chatId] = h; continue; }
    const c = parseChat(doc.data || ""); if (!c || c.id !== doc.chatId) continue;
    if (local) S.chats[i] = c; else S.chats.push(c);
    m.hashes[doc.chatId] = h; changed = true;
  }
  if (r.profile) {
    const p = parseProfile(r.profile), rh = hash(r.profile);
    if (p && m.first) { mergeProfile(p); m.profileHash = rh; changed = true; } // merged result differs, so it uploads next round
    else if (p && rh !== m.profileHash && hash(profileJson()) === m.profileHash) { Object.assign(S, p); m.profileHash = rh; changed = true; }
  }
  if (m.workHash === undefined || r.work) {
    const w = r.work ? parseWork(r.work) : null, rh = r.work ? hash(r.work) : "";
    if (m.workHash === undefined) { if (w) { applyWork(w, true); changed = true; } m.workHash = rh; } // merged result differs, so it uploads next round
    else if (w && rh !== m.workHash && hash(workJson()) === m.workHash) { applyWork(w, false); m.workHash = rh; changed = true; }
  }
  if (changed) {
    S.chats.sort((a, b) => b.updated - a.updated);
    if (!chat()) { S.current = S.chats[0]?.id ?? null; if (S.current) restoreDraft(); else newChat(); } // the open chat was deleted on another device
  }
  return changed;
}

/* ---------- the sync loop ---------- */
async function syncNow(force = false) {
  const m = meta; if (!m) return;
  if (store.S.offline) { ui.sync = { state: "paused", at: ui.sync.at, msg: "Paused in offline mode" }; emit(); return; }
  if (navigator.onLine === false) return;
  if (running) { again = true; return; }
  running = true; ui.sync = { ...ui.sync, state: "syncing" }; emit();
  try {
    for (let round = 0; round < 50; round++) {
      // 1. collect local changes
      const local = store.S.chats.filter(syncable);
      const ups: { id: string; data?: string; deleted?: boolean; h?: string }[] = [];
      for (const c of local) { const j = chatJson(c); if (!j) continue; const h = hash(j); if (m.hashes[c.id] !== h) ups.push({ id: c.id, data: j, h }); }
      const present = new Set(store.S.chats.map(c => c.id));
      for (const id of Object.keys(m.hashes)) if (!present.has(id)) ups.push({ id, deleted: true });
      const pj = m.first ? undefined : profileJson(), ph = pj && hash(pj);
      const sendProfile = !!pj && ph !== m.profileHash;
      const wj = m.workHash === undefined ? undefined : workJson(), wh = wj && hash(wj);
      const sendWork = !!wj && wh !== m.workHash && wj.length <= MAX_WORK;
      if (!ups.length && !sendProfile && !sendWork && !force && Date.now() - lastPull < PULL_EVERY / 2 && round === 0) break;
      // 2. upload a batch and receive other devices' changes in the same call
      const batch: typeof ups = []; let size = 0;
      for (const u of ups) { size += u.data?.length || 0; if (batch.length && (size > MAX_REQUEST || batch.length >= 150)) break; batch.push(u); }
      const r = await api<SyncResponse>("/api/sync", { since: m.since, after: m.after, chats: batch.map(({ id, data, deleted }) => (deleted ? { id, deleted } : { id, data })), ...(sendProfile ? { profile: pj } : {}), ...(sendWork ? { work: wj } : {}), ...(m.workHash === undefined ? { workSince: 0 } : {}) });
      if (meta !== m) return; // signed out meanwhile
      for (const u of batch) { if (u.deleted) delete m.hashes[u.id]; else m.hashes[u.id] = u.h!; }
      if (sendProfile) m.profileHash = ph!;
      if (sendWork) m.workHash = wh!;
      const changed = applyRemote(r, m);
      m.first = false; m.since = r.next.since; m.after = r.next.after; lastPull = Date.now();
      await kvSet("sync", m);
      if (changed) { applying = true; try { await save(); } finally { applying = false; } emit(); }
      if (!r.more && batch.length === ups.length && m.profileHash === hash(profileJson()) && (m.workHash === hash(workJson()) || workJson().length > MAX_WORK)) break;
      force = false;
    }
    ui.sync = { state: "ok", at: Date.now() };
    void backfill(mediaKeys(store.S)); // files made before they were saved to the account
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) { stopSync(); ui.account.user = null; ui.sync = { state: "error", at: 0, msg: "Signed out — sign in again to keep syncing" }; }
    else ui.sync = { state: "error", at: ui.sync.at, msg: e instanceof TypeError ? "Can't reach the server — will try again" : (e as Error).message }; // fetch network errors are TypeErrors
  } finally {
    running = false; emit();
    if (again && meta) { again = false; setTimeout(() => syncNow(), 500); }
  }
}

const onSave = () => { if (!meta || applying) return; clearTimeout(debounce); debounce = setTimeout(() => syncNow(), 2500); };
const onWake = () => { if (!document.hidden) syncNow(); };

/** Start syncing for this user. A different account than last time starts from scratch (nothing is mixed up). */
export async function startSync(userId: string) {
  const saved = await kvGet<SyncMeta>("sync");
  meta = saved && saved.userId === userId ? saved : { userId, since: 0, after: "", hashes: {}, profileHash: "", first: true };
  saveListeners.add(onSave);
  clearInterval(timer); timer = setInterval(() => { if (!document.hidden) syncNow(true); }, PULL_EVERY);
  addEventListener("online", onWake); document.addEventListener("visibilitychange", onWake);
  await syncNow(true);
}
/** Stop syncing (sign-out or account deleted). Chats stay in this browser. */
export function stopSync() {
  meta = null; saveListeners.delete(onSave); clearInterval(timer); clearTimeout(debounce);
  removeEventListener("online", onWake); document.removeEventListener("visibilitychange", onWake);
  kvSet("sync", null); ui.sync = { state: "off", at: 0 };
}
export const syncNowManual = () => syncNow(true);
/** Before signing out: upload everything now. true when it all reached the server (false offline, on errors or after the timeout). */
export async function flushSync(timeoutMs = 10_000) {
  if (!meta) return true;
  if (navigator.onLine === false || store.S.offline) return false;
  const done = (async () => {
    clearTimeout(debounce);
    for (let t = 0; running && t < 100; t++) await new Promise(r => setTimeout(r, 100)); // a sync already under way
    await syncNow(true);
    return ui.sync.state === "ok";
  })();
  return Promise.race([done, new Promise<boolean>(r => setTimeout(() => r(false), timeoutMs))]);
}
