/* Free trial in the app: started automatically after sign-in for accounts without a plan (server/trial.ts).
   The trial key (capped at TRIAL_USD) is kept in S().trialKey and used only when there's no plan key.
   Every trial reply is counted on the server first, so the count is the same on every device. */
import { store, ui, emit, save, toast, chat } from "./state";
import { api, ApiError } from "./billing";
import { confirmAsk } from "./ask";
import { MODEL_MAP, shortName } from "./catalog";
import { TRIAL_MODELS, TRIAL_MESSAGES } from "../../server/pricing";

export type TrialInfo = { left: number; total: number; key: string; models: string[] } | { available: true; total: number; models: string[] } | null;
const DEVICE = "perri_device";

/** A random id for this browser, so one device gets one trial (kept in localStorage). */
function deviceId() {
  const fresh = () => (crypto.randomUUID?.() || Math.random().toString(36).slice(2) + Date.now().toString(36) + Math.random().toString(36).slice(2)).replace(/-/g, "");
  try { let id = localStorage.getItem(DEVICE); if (!id || !/^[a-z0-9]{16,64}$/i.test(id)) { id = fresh(); localStorage.setItem(DEVICE, id); } return id; } catch { return fresh(); }
}

export const isTrialModel = (model?: string) => !!model && TRIAL_MODELS.includes(model);
/** No plan, but a trial on this account (used up or not). */
export const trialMode = () => !store.S.apiKey && !!ui.trial;
/** The trial models available in the catalogue right now, in TRIAL_MODELS order. */
export const trialModels = () => TRIAL_MODELS.filter(m => MODEL_MAP.has(m));

/** After sign-in (or at start-up): show the running trial, or start one if this account can have it. */
export async function applyTrial(t: TrialInfo | undefined, announce: boolean) {
  if (!t || store.S.plan) { clearTrial(); return; }
  if ("available" in t) {
    try { setTrial(await api<{ left: number; total: number; key: string }>("/api/trial/start", { device: deviceId() }), true); }
    catch (e) { clearTrial(); if (announce && e instanceof ApiError && e.status !== 401) toast((e as Error).message, { label: "See plans", fn: seePlans }); }
    return;
  }
  setTrial(t, announce && t.left > 0);
}
function setTrial(t: { left: number; total: number; key: string }, announce: boolean) {
  const changed = store.S.trialKey !== t.key;
  store.S.trialKey = t.key; ui.trial = { left: t.left, total: t.total };
  // a fresh chat starts on a trial model (Claude Haiku first) instead of one that needs a plan
  const c = chat(), first = trialModels()[0] || TRIAL_MODELS[0]; // the catalogue may not have loaded yet
  if (first && c && !c.messages.length && !isTrialModel(c.bot)) { c.bot = first; store.S.lastBot = first; }
  if (changed) save();
  emit();
  if (announce) toast(`🎁 You have ${t.left} free messages — try Claude Haiku, GPT-6 Luna, Gemini, DeepSeek and more.`, { label: "See plans", fn: seePlans });
}
export function clearTrial() {
  if (store.S.trialKey) { store.S.trialKey = ""; save(); }
  if (ui.trial) { ui.trial = null; emit(); }
}
function seePlans() { ui.view = "plans"; ui.sideOpen = false; emit(); }

/** You've used them all: a friendly nudge to the plans. */
export async function trialUsedUp() {
  if (await confirmAsk({ title: `You've used your ${TRIAL_MESSAGES} free messages`, ok: "See plans",
    message: "Pick a plan to keep chatting with every model — ChatGPT, Claude, Gemini and more, plus images, video and web search. Plans start at ₹499 / $8 a month." })) seePlans();
}

/** Before sending (or retrying) on the trial: only trial models, and the server counts the replies. false = don't send. */
export async function spendTrial(models: string[]): Promise<boolean> {
  if (store.S.apiKey) return true;
  if (!ui.trial || !store.S.trialKey) return false;
  const bad = models.find(m => !isTrialModel(m));
  if (bad) {
    const alt = trialModels()[0] || TRIAL_MODELS[0];
    toast(`${shortName(bad)} comes with a plan. Your free trial includes ${trialModels().slice(0, 4).map(m => shortName(m)).join(", ")} and more.`,
      { label: `Use ${shortName(alt)}`, fn: () => { const c = chat(); if (c) { c.bot = alt; store.S.lastBot = alt; save(); emit(); } } });
    return false;
  }
  if (ui.trial.left <= 0) { void trialUsedUp(); return false; }
  try { const r = await api<{ left: number; total: number }>("/api/trial/use", { count: models.length }); ui.trial = { left: r.left, total: r.total }; emit(); return true; }
  catch (e) {
    if (e instanceof ApiError && e.status === 402 && /used your/.test(e.message)) { ui.trial = { ...ui.trial, left: 0 }; emit(); void trialUsedUp(); }
    else toast((e as Error).message, { label: "See plans", fn: seePlans });
    return false;
  }
}
