/* Finished videos are kept in this browser (their own IndexedDB store, apart from chats — MP4s are far too big to sync).
   Another device shows the video card with a "Load video" button that fetches it again while the provider still has it. */
const DB = "perri-media", STORE = "videos";
const db: Promise<IDBDatabase | null> = new Promise(res => {
  try { const r = indexedDB.open(DB, 1); r.onupgradeneeded = () => r.result.createObjectStore(STORE); r.onsuccess = () => res(r.result); r.onerror = () => res(null); }
  catch { res(null); }
});
export async function putVideo(id: string, blob: Blob) {
  const d = await db; if (!d) return;
  await new Promise<void>(res => { const t = d.transaction(STORE, "readwrite"); t.objectStore(STORE).put(blob, id); t.oncomplete = () => res(); t.onerror = () => res(); });
}
/** Signing out: remove every saved video from this browser. */
export async function clearVideos() {
  const d = await db; if (!d) return;
  await new Promise<void>(res => { const t = d.transaction(STORE, "readwrite"); t.objectStore(STORE).clear(); t.oncomplete = () => res(); t.onerror = () => res(); });
}
export async function getVideo(id: string): Promise<Blob | null> {
  const d = await db; if (!d) return null;
  return new Promise(res => { const q = d.transaction(STORE).objectStore(STORE).get(id); q.onsuccess = () => res((q.result as Blob) || null); q.onerror = () => res(null); });
}
