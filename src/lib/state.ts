/* Central app state. Components subscribe with useStore(); any change calls emit(). */
import { useSyncExternalStore } from "react";
import type { AppState, Attachment, Chat } from "../types";
import { DEFAULT_BOTS } from "../data";

export const blank = (): AppState => ({
  lastMode: "general", voiceLang: "en-IN", apiKey: "", theme: "system", palette: "sand", sysExtra: "",
  lastBot: "", favorites: [], recent: [], bots: DEFAULT_BOTS.map(b => ({ ...b, starters: [...b.starters] })), skills: [],
  chats: [], current: null, memory: [], useMem: true, autoMem: false, spend: {},
  localOn: false, localUrl: "http://localhost:11434", offline: false, plan: null, currency: "",
});

export type View = "chat" | "explore" | "plans";
export type PickMode = "switch" | "compare" | "retry";
export interface ToastAction { label: string; fn: () => void }
export interface RouteRec { model: string; mode: string; alt?: string; why: string }

export interface UiState {
  view: View; busy: boolean; input: string; pendingAtts: Attachment[]; compareSet: string[]; mentionTarget: string | null;
  editingMessage: { chatId: string; index: number } | null;
  catalogState: "loading" | "ready" | "cached" | "unavailable";
  exTab: string; exQuery: string; chatQuery: string; sideOpen: boolean;
  toast: { text: string; action?: ToastAction; on: boolean; seq: number };
  ctx: { chatId: string; x: number; y: number } | null;
  mention: { open: boolean; opts: { ref: string; handle: string }[]; idx: number };
  route: { state: "hide" | "load" | "show"; rec: RouteRec | null };
  local: { state: "off" | "checking" | "ready" | "empty" | "down"; msg: string };
  dlg: {
    pick?: { mode: PickMode; sel: string[]; retry: number | null; q: string };
    mode?: { q: string; sector: string };
    bot?: { id: string | null }; skill?: { id: string | null };
    mem?: boolean; settings?: boolean; appearance?: boolean; guide?: boolean;
    palette?: { q: string; idx: number }; pkg?: string; buy?: { packageId: string }; restore?: boolean;
    /** then: continue buying this package after sign-in · resume: send the message that was waiting */
    login?: { then?: string; resume?: "send"; error?: string }; account?: boolean;
  };
  drop: boolean; rec: boolean; speaking: number | null;
  billing: import("./billing").BillingConfig | null;
  credits: { left: number; total: number } | null; buying: boolean;
  account: { user: AccountUser | null; checked: boolean };
  sync: { state: "off" | "syncing" | "ok" | "error" | "paused"; at: number; msg?: string };
}
export interface AccountUser { id: string; email: string; name: string; google: boolean }

export const ui: UiState = {
  view: "chat", busy: false, input: "", pendingAtts: [], compareSet: [], mentionTarget: null, editingMessage: null,
  catalogState: "loading", exTab: "all", exQuery: "", chatQuery: "", sideOpen: false,
  toast: { text: "", on: false, seq: 0 }, ctx: null,
  mention: { open: false, opts: [], idx: 0 }, route: { state: "hide", rec: null },
  local: { state: "off", msg: "" }, dlg: {}, drop: false, rec: false, speaking: null,
  billing: null, credits: null, buying: false,
  account: { user: null, checked: false }, sync: { state: "off", at: 0 },
};

export const store = { S: blank() };
export const S = () => store.S;

let version = 0;
const listeners = new Set<() => void>();
export function emit() { version++; listeners.forEach(l => l()); }
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
/** Re-render the calling component whenever state changes. */
export function useStore() { useSyncExternalStore(subscribe, () => version); return { S: store.S, ui }; }

export const chat = (): Chat | null => store.S.chats.find(c => c.id === store.S.current) || null;

/* ---------- small utilities ---------- */
export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
export const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string));
export const isMac = /Mac|iPhone|iPad/.test(navigator.platform || "");
export const monthKey = () => new Date().toISOString().slice(0, 7);
export const addSpend = (n: number) => { if (Number.isFinite(n) && n > 0) { const k = monthKey(); store.S.spend[k] = (store.S.spend[k] || 0) + n; } };
export const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T | null;
export const focusInput = () => setTimeout(() => el<HTMLTextAreaElement>("input")?.focus(), 0);
export function ago(t: number) {
  const s = (Date.now() - t) / 1000;
  if (s < 60) return "just now"; if (s < 3600) return Math.floor(s / 60) + "m ago"; if (s < 86400) return Math.floor(s / 3600) + "h ago";
  if (s < 604800) return Math.floor(s / 86400) + "d ago"; return new Date(t).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}
export function download(name: string, text: string, type: string) {
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
}

/* ---------- toast ---------- */
let toastTimer: ReturnType<typeof setTimeout> | undefined;
export function toast(text: string, action?: ToastAction) {
  ui.toast = { text, action, on: true, seq: ui.toast.seq + 1 }; emit();
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { ui.toast = { ...ui.toast, on: false }; emit(); }, action ? 5000 : 2600);
}

/* ---------- storage: IndexedDB with localStorage fallback ---------- */
const DBN = "ai-hub-pro", ST = "kv";
const idb: Promise<IDBDatabase | null> = new Promise(res => {
  try { const r = indexedDB.open(DBN, 1); r.onupgradeneeded = () => r.result.createObjectStore(ST); r.onsuccess = () => res(r.result); r.onerror = () => res(null); }
  catch { res(null); }
});
export async function kvGet<T>(k: string): Promise<T | null> {
  const db = await idb;
  if (!db) { try { return JSON.parse(localStorage.getItem(DBN + k) || "null"); } catch { return null; } }
  return new Promise(res => { const q = db.transaction(ST).objectStore(ST).get(k); q.onsuccess = () => res((q.result ?? null) as T | null); q.onerror = () => res(null); });
}
export async function kvSet(k: string, v: unknown): Promise<void> {
  const db = await idb;
  if (!db) { try { localStorage.setItem(DBN + k, JSON.stringify(v)); } catch { toast("Storage full — download a backup and delete old chats"); } return; }
  return new Promise(res => {
    // structuredClone strips anything that isn't plain data
    const t = db.transaction(ST, "readwrite"); t.objectStore(ST).put(JSON.parse(JSON.stringify(v)), k);
    t.oncomplete = () => res(); t.onerror = () => { toast("Couldn't save — storage may be full"); res(); };
  });
}
/** Called after every save — chat sync listens here. */
export const saveListeners = new Set<() => void>();
export const save = () => { const p = kvSet("state", store.S); saveListeners.forEach(l => l()); return p; };
