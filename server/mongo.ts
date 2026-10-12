/* MongoDB adapter: the key-value Store used by billing/accounts, and the per-user chat collection used by sync. */
import { MongoClient, MongoServerError, type Collection } from "mongodb";
import type { Store } from "./core";
import type { ChatDoc, ChatStore } from "./sync";

interface KvDoc { _id: string; v: unknown; expiresAt?: Date }
interface ChatRow extends ChatDoc { userId: string }
const isDuplicate = (e: unknown) => e instanceof MongoServerError && e.code === 11000;

export async function connectMongo(uri: string, dbName = "aihub") {
  const client = new MongoClient(uri, { maxPoolSize: 20, serverSelectionTimeoutMS: 10_000 });
  try { await client.connect(); } catch (e) { await client.close().catch(() => undefined); throw e; } // stop background retries
  const db = client.db(dbName);
  const kv: Collection<KvDoc> = db.collection("kv");
  const chats: Collection<ChatRow> = db.collection("chats");
  // MongoDB deletes expired entries on its own (about once a minute); reads below also ignore anything already expired.
  await kv.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
  await chats.createIndex({ userId: 1, chatId: 1 }, { unique: true });
  await chats.createIndex({ userId: 1, updated: 1, chatId: 1 });

  const live = () => ({ $or: [{ expiresAt: { $exists: false } }, { expiresAt: { $gt: new Date() } }] });
  const store: Store = {
    get: async <T>(key: string) => ((await kv.findOne({ _id: key, ...live() }))?.v ?? null) as T | null,
    set: async (key, value, opts) => {
      const doc: KvDoc = { _id: key, v: value, ...(opts?.ttlSec ? { expiresAt: new Date(Date.now() + opts.ttlSec * 1000) } : {}) };
      if (!opts?.onlyIfNew) { await kv.replaceOne({ _id: key }, doc, { upsert: true }); return true; }
      try { await kv.insertOne(doc); return true; }
      catch (e) {
        if (!isDuplicate(e)) throw e;
        // the existing entry may have expired but not been cleaned up yet — take it over only in that case
        const r = await kv.replaceOne({ _id: key, expiresAt: { $lte: new Date() } }, doc);
        return r.modifiedCount === 1;
      }
    },
    del: async key => { await kv.deleteOne({ _id: key }); },
  };

  const chatStore: ChatStore = {
    put: async (userId, doc) => { await chats.replaceOne({ userId, chatId: doc.chatId }, { userId, ...doc }, { upsert: true }); },
    page: async (userId, since, after, limit) => (await chats
      .find({ userId, $or: [{ updated: { $gt: since } }, { updated: since, chatId: { $gt: after } }] }, { projection: { _id: 0, userId: 0 } })
      .sort({ updated: 1, chatId: 1 }).limit(limit).toArray()) as ChatDoc[],
    removeUser: async userId => { await chats.deleteMany({ userId }); },
  };

  return { store, chats: chatStore, ping: () => db.command({ ping: 1 }), close: () => client.close() };
}
