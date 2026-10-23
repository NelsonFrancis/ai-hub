/* MongoDB adapter: the key-value Store used by billing/accounts, the per-user chat collection used by sync,
   and the reporting collections (users / subscriptions / payments) for an admin panel. */
import { MongoClient, MongoServerError, type Collection } from "mongodb";
import type { Store, SubRecord } from "./core";
import { subRow, planSummary, isEnded, NUDGE_FIRST_MS, NUDGE_EVERY_MS, type Records, type UserRow, type SubRow, type PaymentRow, type NudgeTarget, type AdminLogRow } from "./records";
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
    usage: async (userId, ids) => {
      const size = { $strLenCP: { $ifNull: ["$data", ""] } }, live = { userId, deleted: { $ne: true } };
      const [tot] = await chats.aggregate<{ n: number; b: number }>([{ $match: live }, { $group: { _id: null, n: { $sum: 1 }, b: { $sum: size } } }]).toArray();
      const rows = ids.length ? await chats.aggregate<{ chatId: string; s: number }>([{ $match: { ...live, chatId: { $in: ids } } }, { $project: { _id: 0, chatId: 1, s: size } }]).toArray() : [];
      return { chats: tot?.n || 0, bytes: tot?.b || 0, sizes: Object.fromEntries(rows.map(r => [r.chatId, r.s])) };
    },
  };

  const adminLog: Collection<AdminLogRow> = db.collection("admin_log");
  const users: Collection<UserRow> = db.collection("users"), subs: Collection<SubRow> = db.collection("subscriptions"), payments: Collection<PaymentRow> = db.collection("payments");
  await users.createIndex({ userId: 1 }); await users.createIndex({ createdAt: -1 }); await users.createIndex({ "plan.status": 1 }); await users.createIndex({ deletedAt: 1 }); await users.createIndex({ plan: 1, lastNudgeAt: 1 });
  await subs.createIndex({ userId: 1 }); await subs.createIndex({ status: 1 }); await subs.createIndex({ createdAt: -1 });
  await payments.createIndex({ paidAt: -1 }); await payments.createIndex({ userId: 1 }); await payments.createIndex({ subscriptionId: 1 });

  const records: Records = {
    user: async (u, signIn, at) => { // keyed by email: the same person signing in again updates their row
      const write = () => users.findOneAndUpdate({ _id: u.email }, {
        $set: { userId: u.id, email: u.email, name: u.name, google: !!u.googleSub, ...(signIn ? { lastSignIn: signIn, lastLoginAt: new Date(at ?? Date.now()) } : {}) },
        $unset: { deletedAt: "" }, // an account in use is never marked deleted (e.g. the same email signed up again)
        $setOnInsert: { createdAt: new Date(u.createdAt) } }, { upsert: true, returnDocument: "before" });
      let before: UserRow | null;
      try { before = await write(); } catch (e) { if (!isDuplicate(e)) throw e; before = await write(); } // two sign-ins at once: the second becomes an update
      return !before ? "new" : before.deletedAt ? "returning" : "existing";
    },
    subscription: async r => {
      const { _id, ...fields } = r, ended = isEnded(r.status);
      const firsts = { ...(r.monthsPaid >= 1 ? { activatedAt: r.updatedAt } : {}), ...(ended ? { endedAt: r.updatedAt } : {}) }; // keep the earliest date
      await subs.updateOne({ _id }, { $set: fields, ...(Object.keys(firsts).length ? { $min: firsts } : {}), ...(ended ? {} : { $unset: { endedAt: "" } }) }, { upsert: true });
      if (!r.userId) return;
      await users.updateOne({ userId: r.userId }, { $set: { phone: r.phone } });
      // the user's current plan: any active subscription, or a status change on the one already shown (never an unpaid checkout)
      await users.updateOne(r.status === "active" ? { userId: r.userId } : { userId: r.userId, "plan.subscriptionId": _id }, { $set: { plan: planSummary(r) } });
    },
    payment: async p => { await payments.updateOne({ _id: p._id }, { $setOnInsert: p }, { upsert: true }); },
    markDeleted: async (id, at) => { await users.updateMany({ userId: id }, { $set: { deletedAt: new Date(at) } }); },
    claimNudges: async (now, limit) => {
      const due = { plan: { $exists: false }, deletedAt: { $exists: false }, unsubscribed: { $ne: true }, createdAt: { $lte: new Date(now - NUDGE_FIRST_MS) },
        $or: [{ lastNudgeAt: { $exists: false } }, { lastNudgeAt: { $lte: new Date(now - NUDGE_EVERY_MS) } }] };
      const out: NudgeTarget[] = [];
      for (let i = 0; i < limit; i++) { // one atomic find-and-stamp per user: a parallel run can't pick the same person
        const u = await users.findOneAndUpdate(due, { $set: { lastNudgeAt: new Date(now) }, $inc: { nudges: 1 } }, { returnDocument: "after", sort: { createdAt: 1 } });
        if (!u) break;
        out.push({ userId: u.userId, email: u.email, name: u.name, nudges: u.nudges ?? 1 });
      }
      return out;
    },
    unsubscribe: async email => (await users.updateOne({ _id: email }, { $set: { unsubscribed: true } })).matchedCount > 0,
    adminSnapshot: async () => ({ users: await users.find().toArray(), subs: await subs.find().toArray(), payments: await payments.find().toArray() }),
    adminLog: async e => { await adminLog.insertOne(e); },
    markRefunded: async (id, r) => { await payments.updateOne({ _id: id }, { $inc: { "refunded.amount": r.amount }, $set: { "refunded.at": r.at }, $push: { "refunded.refundIds": r.refundId } }); },
    trial: async (email, t) => { await users.updateOne({ _id: email }, { $set: { ...(t.startedAt ? { trialAt: new Date(t.startedAt) } : {}), ...(t.used != null ? { trialUsed: t.used } : {}) } }); },
    videoMade: async (id, v) => { await users.updateMany({ userId: id }, { $inc: { "videos.count": 1, "videos.seconds": v.seconds, "videos.costUsd": v.costUsd } }); },
    referral: async (id, patch) => {
      await users.updateMany({ userId: id }, { ...(patch.referredBy ? { $set: { referredBy: patch.referredBy } } : {}), ...(patch.earned ? { $inc: { referralEarned: patch.earned } } : {}) });
    },
  };

  /** Copy accounts and subscriptions that existed before the reporting collections (safe to run on every start). */
  const backfill = async () => {
    await users.deleteMany({ userId: { $exists: false } }); // rows from the first version (one per account id, not per email) are rebuilt below
    for await (const doc of kv.find({ _id: { $regex: "^user:" } })) {
      const u = doc.v as { id: string; email: string; name: string; googleSub?: string; createdAt: number };
      if (u?.id) await records.user(u);
    }
    for await (const doc of kv.find({ _id: { $regex: "^sub:" } })) {
      const s = doc.v as SubRecord; if (!s?.subscriptionId) continue;
      const row = subRow(s); await records.subscription(row);
      for (const [i, id] of (s.payments || []).entries()) if (id) await records.payment({ _id: id, subscriptionId: row._id, ...(row.userId ? { userId: row.userId } : {}),
        email: row.email, packageId: row.packageId, amount: row.price, currency: row.currency, kind: i === 0 ? "first" : "renewal", paidAt: row.updatedAt, backfilled: true });
    }
  };
  await backfill().catch(e => console.error("[perri] Couldn't copy existing accounts into the reporting collections:", (e as Error).message));

  return { store, chats: chatStore, records, ping: () => db.command({ ping: 1 }), close: () => client.close() };
}
