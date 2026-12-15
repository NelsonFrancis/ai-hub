/* Finished videos and created pictures are kept in this browser (their own IndexedDB stores, apart from chats — MP4s and
   full-size pictures are far too big to sync). Another device shows the video card with a "Load video" button that fetches
   it again while the provider still has it. */
const DB = "perri-media", STORE = "videos", IMAGES = "images", AUDIO = "audio";
const db: Promise<IDBDatabase | null> = new Promise(res => {
  try {
    const r = indexedDB.open(DB, 3);
    r.onupgradeneeded = () => { for (const s of [STORE, IMAGES, AUDIO]) if (!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s); };
    r.onsuccess = () => res(r.result); r.onerror = () => res(null);
  } catch { res(null); }
});
async function put(store: string, id: string, v: unknown) {
  const d = await db; if (!d) return;
  await new Promise<void>(res => { const t = d.transaction(store, "readwrite"); t.objectStore(store).put(v, id); t.oncomplete = () => res(); t.onerror = () => res(); });
}
async function get<T>(store: string, id: string): Promise<T | null> {
  const d = await db; if (!d) return null;
  return new Promise(res => { const q = d.transaction(store).objectStore(store).get(id); q.onsuccess = () => res((q.result as T) || null); q.onerror = () => res(null); });
}
export const putVideo = (id: string, blob: Blob) => put(STORE, id, blob);
export const getVideo = (id: string) => get<Blob>(STORE, id);
/** A created picture (a data URL), keyed "<creation id>:<n>". */
export const putImage = (id: string, dataUrl: string) => put(IMAGES, id, dataUrl);
export const getImage = (id: string) => get<string>(IMAGES, id);
/** A made voice-over (MP3), keyed by its id in S().audios. */
export const putAudio = (id: string, blob: Blob) => put(AUDIO, id, blob);
export const getAudio = (id: string) => get<Blob>(AUDIO, id);
export async function delAudio(id: string) {
  const d = await db; if (!d) return;
  await new Promise<void>(res => { const t = d.transaction(AUDIO, "readwrite"); t.objectStore(AUDIO).delete(id); t.oncomplete = () => res(); t.onerror = () => res(); });
}
/** Signing out: remove every saved video and picture from this browser. */
export async function clearVideos() {
  const d = await db; if (!d) return;
  await new Promise<void>(res => { const t = d.transaction([STORE, IMAGES, AUDIO], "readwrite"); for (const n of [STORE, IMAGES, AUDIO]) t.objectStore(n).clear(); t.oncomplete = () => res(); t.onerror = () => res(); });
}
