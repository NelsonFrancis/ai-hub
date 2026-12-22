/* Chat & profile sync for logged-in users.
   One round trip: the app uploads what changed on this device, the server answers with what changed elsewhere.
   The server stamps every write with its own clock, so device clocks never matter; the latest upload wins. */
import { HttpError, type Deps } from "./core";

export interface ChatDoc { chatId: string; updated: number; deleted?: boolean; data?: string }
export interface ChatStore {
  put(userId: string, doc: ChatDoc): Promise<void>;
  /** Docs changed after (since, after), oldest first. `after` breaks ties between docs with the same timestamp. */
  page(userId: string, since: number, after: string, limit: number): Promise<ChatDoc[]>;
  removeUser(userId: string): Promise<void>;
  /** How much this user has synced (chats not deleted, total data size), plus the current size of the given chats. */
  usage(userId: string, chatIds: string[]): Promise<{ chats: number; bytes: number; sizes: Record<string, number> }>;
}
export interface SyncDeps extends Deps { chats: ChatStore }

export const LIMITS = { chatBytes: 2_000_000, profileBytes: 1_000_000, /** creations, stories, references and voice-overs (their files are in media.ts) */ workBytes: 4_000_000, chatsPerRequest: 200, pageDocs: 100, pageBytes: 6_000_000,
  /** Per account, so one (free) sign-up can't fill the database. */
  chatsPerUser: 3000, bytesPerUser: 100_000_000 };
const CHAT_ID = /^[a-zA-Z0-9_-]{1,64}$/;
const profileKey = (userId: string) => "profile:" + userId;
const workKey = (userId: string) => "work:" + userId;

/* Unique, increasing stamps even when several writes land in the same millisecond. */
let lastStamp = 0;
const stamp = (d: Deps) => (lastStamp = Math.max(d.now ? d.now() : Date.now(), lastStamp + 1));

const isJsonObject = (s: string) => { try { const v = JSON.parse(s); return !!v && typeof v === "object" && !Array.isArray(v); } catch { return false; } };

export async function handleSync(d: SyncDeps, userId: string, body: unknown) {
  const b = (body || {}) as Record<string, unknown>;
  const since = typeof b.since === "number" && Number.isFinite(b.since) && b.since >= 0 ? b.since : 0;
  const after = typeof b.after === "string" && (b.after === "" || CHAT_ID.test(b.after)) ? b.after : "";
  const chats = Array.isArray(b.chats) ? b.chats : [];
  if (chats.length > LIMITS.chatsPerRequest) throw new HttpError(413, "Too many chats in one upload.");

  // 1. validate everything first, so a bad upload changes nothing
  const writes: { chatId: string; deleted: boolean; data?: string }[] = [];
  for (const raw of chats) {
    const c = (raw || {}) as Record<string, unknown>;
    if (typeof c.id !== "string" || !CHAT_ID.test(c.id)) throw new HttpError(400, "Invalid chat id.");
    if (c.deleted === true) { writes.push({ chatId: c.id, deleted: true }); continue; }
    if (typeof c.data !== "string" || !isJsonObject(c.data)) throw new HttpError(400, "Invalid chat data.");
    if (c.data.length > LIMITS.chatBytes) throw new HttpError(413, "This chat is too large to sync.");
    writes.push({ chatId: c.id, deleted: false, data: c.data });
  }
  let profile: string | undefined;
  if (b.profile !== undefined) {
    if (typeof b.profile !== "string" || !isJsonObject(b.profile)) throw new HttpError(400, "Invalid profile.");
    if (b.profile.length > LIMITS.profileBytes) throw new HttpError(413, "Your bots and settings are too large to sync.");
    profile = b.profile;
  }
  let work: string | undefined;
  if (b.work !== undefined) {
    if (typeof b.work !== "string" || !isJsonObject(b.work)) throw new HttpError(400, "Invalid creations list.");
    if (b.work.length > LIMITS.workBytes) throw new HttpError(413, "Your creations and stories are too large to sync — delete some old ones.");
    work = b.work;
  }

  // 1b. stay inside the account's storage allowance (uploads that make it smaller — deleting, trimming — always go through)
  if (writes.length) {
    const u = await d.chats.usage(userId, writes.map(w => w.chatId));
    let chatsAfter = u.chats, bytesAfter = u.bytes;
    for (const w of writes) {
      const had = u.sizes[w.chatId];
      if (w.deleted) { if (had !== undefined) { chatsAfter--; bytesAfter -= had; } continue; }
      if (had === undefined) chatsAfter++;
      bytesAfter += (w.data?.length || 0) - (had || 0);
    }
    if ((chatsAfter > LIMITS.chatsPerUser && chatsAfter > u.chats) || (bytesAfter > LIMITS.bytesPerUser && bytesAfter > u.bytes))
      throw new HttpError(413, "Your synced chats are full — delete some old chats (or download a backup and clear them) to keep syncing.");
  }

  // 2. save the uploads
  const started = stamp(d);
  for (const w of writes) await d.chats.put(userId, w.deleted ? { chatId: w.chatId, updated: stamp(d), deleted: true } : { chatId: w.chatId, updated: stamp(d), data: w.data });
  if (profile !== undefined) await d.store.set(profileKey(userId), { updated: stamp(d), data: profile });
  if (work !== undefined) await d.store.set(workKey(userId), { updated: stamp(d), data: work });

  // 3. answer with everything changed since the app's last sync (paged, so a first sync of a big account stays small)
  const docs = await d.chats.page(userId, since, after, LIMITS.pageDocs);
  const out: ChatDoc[] = []; let bytes = 0;
  for (const doc of docs) { bytes += doc.data?.length || 0; if (out.length && bytes > LIMITS.pageBytes) break; out.push(doc); }
  const more = out.length < docs.length || docs.length === LIMITS.pageDocs;
  const last = out[out.length - 1];
  // when caught up, step back a few seconds: re-sending a few recent chats is harmless, missing a slow write is not
  const next = more && last ? { since: last.updated, after: last.chatId } : { since: Math.max(0, started - 5000), after: "" };
  const p = await d.store.get<{ updated: number; data: string }>(profileKey(userId)), w = await d.store.get<{ updated: number; data: string }>(workKey(userId));
  return { chats: out, more, next, profile: p && (since === 0 || p.updated > since) ? p.data : null, work: w && (since === 0 || b.workSince === 0 || w.updated > since) ? w.data : null }; // workSince 0: this device has never had the list
}

export async function removeSyncedData(d: SyncDeps, userId: string) {
  await d.chats.removeUser(userId); await d.store.del(profileKey(userId)); await d.store.del(workKey(userId));
}
