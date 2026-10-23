/* In-memory storage with the same behaviour as MongoDB — for tests and the local mock server. Never deploy. */
import type { Store } from "./core";
import type { ChatDoc, ChatStore } from "./sync";

export function memoryStore(now: () => number = Date.now): Store & { data: Map<string, unknown> } {
  const data = new Map<string, unknown>(), expires = new Map<string, number>();
  const alive = (k: string) => data.has(k) && (!expires.has(k) || expires.get(k)! > now());
  return { data,
    get: async <T>(k: string) => (alive(k) ? JSON.parse(JSON.stringify(data.get(k))) as T : null),
    set: async (k, v, o) => {
      if (o?.onlyIfNew && alive(k)) return false;
      data.set(k, JSON.parse(JSON.stringify(v)));
      if (o?.ttlSec) expires.set(k, now() + o.ttlSec * 1000); else expires.delete(k);
      return true;
    },
    del: async k => { data.delete(k); expires.delete(k); },
  };
}

export function memoryChats(): ChatStore & { docs: Map<string, ChatDoc & { userId: string }> } {
  const docs = new Map<string, ChatDoc & { userId: string }>();
  return { docs,
    put: async (userId, doc) => { docs.set(userId + "/" + doc.chatId, { ...doc, userId }); },
    page: async (userId, since, after, limit) => [...docs.values()]
      .filter(d => d.userId === userId && (d.updated > since || (d.updated === since && d.chatId > after)))
      .sort((a, b) => a.updated - b.updated || (a.chatId < b.chatId ? -1 : 1)).slice(0, limit)
      .map(d => ({ chatId: d.chatId, updated: d.updated, ...(d.deleted ? { deleted: true } : { data: d.data }) })),
    removeUser: async userId => { for (const [k, d] of docs) if (d.userId === userId) docs.delete(k); },
    usage: async (userId, ids) => {
      let chats = 0, bytes = 0; const sizes: Record<string, number> = {};
      for (const d of docs.values()) if (d.userId === userId && !d.deleted) { chats++; bytes += d.data?.length || 0; if (ids.includes(d.chatId)) sizes[d.chatId] = d.data?.length || 0; }
      return { chats, bytes, sizes };
    },
  };
}
