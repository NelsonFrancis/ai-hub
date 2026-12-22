/* Model catalogue (OpenRouter + local Ollama/LM Studio), bots, work modes and portable skills. */
import type { Model, Resolved, ResolvedMode, Mode, Skill } from "../types";
import { MODES, SECTORS } from "../data";
import { store, ui, emit, kvGet, kvSet } from "./state";

export const API = "https://openrouter.ai/api/v1";
export const LABS: Record<string, string> = { local: "On this device", openai: "OpenAI", anthropic: "Anthropic", google: "Google", "x-ai": "xAI", deepseek: "DeepSeek", perplexity: "Perplexity", "meta-llama": "Meta", mistralai: "Mistral" };
export const labOf = (id?: string) => (id || "").split("/")[0];
export const labColor = (lab: string) => `var(--c-${LABS[lab] ? lab : "other"})`;
const cleanName = (n: string) => (n || "").replace(/^[^:]+:\s*/, "").replace(/\s*\(.*?\)\s*$/, "");

export let MODELS: Model[] = [];
export let LOCAL: Model[] = [];
export let MODEL_MAP = new Map<string, Model>();
function rebuild(cloud: Model[]) { MODELS = [...LOCAL, ...cloud.filter(m => !m.local)]; MODEL_MAP = new Map(MODELS.map(m => [m.id, m])); }
export const setCachedModels = (list: Model[]) => rebuild(list);
export const isLocal = (id?: string) => (id || "").startsWith("local/");

export const newestOf = (lab: string, re?: RegExp) =>
  MODELS.filter(m => labOf(m.id) === lab && !m.id.includes(":") && (!re || re.test(m.id))).sort((a, b) => b.created - a.created)[0];
export function defaultModel(): string {
  if (store.S.offline) return LOCAL[0]?.id || "";
  return (newestOf("anthropic", /sonnet/i) || newestOf("openai", /gpt/i) || newestOf("google", /gemini/i) || MODELS.find(m => !m.local) || MODELS[0])?.id || "";
}
export const price = (p: number) => !p ? "Free" : "$" + (p * 1e6 < 1 ? (p * 1e6).toFixed(2) : (p * 1e6).toFixed(p * 1e6 < 10 ? 2 : 0));
export const handleOf = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
export const shortName = (id?: string) => MODEL_MAP.get(id || "")?.name || (id || "").split("/").pop() || "";

export function resolve(ref?: string | null): Resolved {
  let r = ref || "";
  if (r.startsWith("bot_")) {
    const b = store.S.bots.find(x => x.id === r);
    if (b) {
      const model = b.model && (MODEL_MAP.has(b.model) || !MODELS.length) ? b.model : defaultModel();
      return { ref: r, kind: "bot", name: b.name, emoji: b.emoji || "🤖", color: "var(--c-bot)", model, prompt: b.prompt || "", desc: b.desc || "", starters: b.starters || [], sub: `Bot · runs on ${shortName(model)}` };
    }
    r = defaultModel();
  }
  const m = MODEL_MAP.get(r), lab = labOf(r);
  return {
    ref: r, kind: "model", name: m ? m.name : r.split("/").pop() || "Choose a model", emoji: "", color: labColor(lab), model: r, prompt: "", desc: m?.desc || "", starters: [],
    sub: m?.local ? "On this device · free · works offline" : (LABS[lab] || ""),
  };
}

/* ---------- OpenRouter catalogue ---------- */
let refreshing = false;
interface RawModel { id?: string; name?: string; created?: number; pricing?: { prompt?: string; completion?: string; image_output?: string }; context_length?: number; top_provider?: { max_completion_tokens?: number | null }; description?: string; architecture?: { input_modalities?: string[]; output_modalities?: string[] } }
export async function loadModels() {
  if (refreshing) return; refreshing = true; ui.catalogState = "loading"; emit();
  const ac = new AbortController(); const timer = setTimeout(() => ac.abort(), 12000);
  try {
    const r = await fetch(API + "/models", { signal: ac.signal });
    if (!r.ok) throw new Error("Catalogue unavailable");
    const j: { data?: RawModel[] } = await r.json();
    if (!Array.isArray(j.data) || !j.data.length) throw new Error("Empty catalogue");
    // the routing provider's own entries (openrouter/auto, …) would show its name in the picker: leave them out
    const models: Model[] = j.data.filter(m => m.id && !m.id.startsWith("openrouter/") && (m.architecture?.output_modalities || ["text"]).includes("text")).map(m => ({
      id: m.id!, name: cleanName(m.name || m.id!), created: m.created || 0, pin: +(m.pricing?.prompt || 0), pout: +(m.pricing?.completion || 0), ctx: m.context_length || 0, maxOut: m.top_provider?.max_completion_tokens || undefined, imgOut: (m.architecture?.output_modalities || []).includes("image"), pimg: +(m.pricing?.image_output || 0) || undefined,
      img: (m.architecture?.input_modalities || []).includes("image"), file: (m.architecture?.input_modalities || []).includes("file"),
      desc: (m.description || "").replace(/\s+/g, " ").slice(0, 160),
    }));
    if (!models.length) throw new Error("No text models");
    rebuild(models); ui.catalogState = "ready"; await kvSet("models", { at: Date.now(), list: models });
  } catch {
    if (!MODELS.some(m => !m.local)) { const c = await kvGet<{ list: Model[] }>("models"); if (c?.list?.length) rebuild(c.list); }
    ui.catalogState = MODELS.some(m => !m.local) ? "cached" : "unavailable";
  } finally { clearTimeout(timer); refreshing = false; emit(); }
}

/* ---------- Local AI: Ollama / LM Studio (OpenAI-compatible API) ---------- */
export const localBase = () => (store.S.localUrl || "http://localhost:11434").trim().replace(/\/+$/, "").replace(/\/v1$/, "");
const prettyLocal = (id: string) => {
  const [n, tag] = id.split(":");
  const base = (n.split("/").pop() || n).replace(/[-_]/g, " ").replace(/\b([a-z])/g, c => c.toUpperCase()).replace(/(\d)\s(\d)/g, "$1.$2").replace(/([a-z])(\d)/gi, "$1 $2");
  return tag && tag !== "latest" ? `${base} (${tag.toUpperCase()})` : base;
};
export async function loadLocal(): Promise<UiStateLocal> {
  if (!store.S.localOn) { LOCAL = []; ui.local = { state: "off", msg: "" }; }
  else {
    ui.local = { state: "checking", msg: "" }; emit();
    const ac = new AbortController(); const t = setTimeout(() => ac.abort(), 4000);
    try {
      const r = await fetch(localBase() + "/v1/models", { signal: ac.signal });
      if (!r.ok) throw new Error("status " + r.status);
      const j: { data?: { id?: string; name?: string }[]; models?: { id?: string; name?: string }[] } = await r.json();
      const list = (j.data || j.models || []).map(m => m.id || m.name).filter((x): x is string => !!x);
      LOCAL = list.map((id, i) => ({ id: "local/" + id, name: prettyLocal(id), created: 9e9 - i, pin: 0, pout: 0, ctx: 0, local: true, file: false,
        img: /llava|vision|-vl|vl:|bakllava|moondream|minicpm-v|gemma3|qwen2\.5vl|llama4/i.test(id), desc: "Open-source model running on your computer. Free, private and works offline." }));
      ui.local = LOCAL.length ? { state: "ready", msg: `Connected — ${LOCAL.length} model${LOCAL.length > 1 ? "s" : ""} ready` } : { state: "empty", msg: "Connected, but no models yet. Run: ollama pull llama3.2" };
    } catch { LOCAL = []; ui.local = { state: "down", msg: `Can't reach ${localBase()}. Is Ollama open? See the setup guide.` }; }
    finally { clearTimeout(t); }
  }
  rebuild(MODELS); emit();
  return ui.local.state;
}
type UiStateLocal = typeof ui.local.state;

/* ---------- work modes, portable skills ---------- */
export const sectorOf = (id: string) => SECTORS.find(x => x[0] === id) || SECTORS.find(x => x[0] === "general")!;
export function skillPrompt(m: { steps?: string; check?: string; out?: string }) {
  return [m.steps || "", m.check ? "\n## Before you answer, check:\n" + m.check.split("\n").filter(Boolean).map(x => "- " + x).join("\n") : "", m.out ? "\n## Output format\n" + m.out : ""].join("\n").trim();
}
export function modeOf(id?: string | null): ResolvedMode {
  if (id && id.startsWith("skill_")) {
    const k = store.S.skills.find(x => x.id === id);
    if (k) return { ...k, sector: "mine", portable: true, icon: k.icon || "🧩", desc: k.desc || "Your portable skill", prompt: skillPrompt(k), starters: k.starters || [], color: "#4F46E5", custom: true };
  }
  if (id && id.startsWith("bot_")) {
    const b = store.S.bots.find(x => x.id === id);
    if (b) return { id, sector: "mine", icon: b.emoji || "🤖", name: b.name, desc: b.desc || "Your custom mode", prompt: b.prompt || "", starters: b.starters || [], color: "var(--c-bot)" };
  }
  const m: Mode = MODES.find(x => x.id === id) || MODES.find(x => x.id === "general")!;
  return { ...m, prompt: m.portable ? skillPrompt(m) : (m.prompt || ""), color: sectorOf(m.sector)[3] };
}
export const allSkills = (): Skill[] => store.S.skills;

/* ---------- helpers for routing & second opinions ---------- */
export function cheapModel() {
  const c = MODELS.filter(m => !m.id.includes(":") && m.pin > 0 && /(flash-lite|flash|mini|nano|haiku)/i.test(m.id) && ["google", "openai", "anthropic"].includes(labOf(m.id)));
  c.sort((a, b) => (a.pin + a.pout) - (b.pin + b.pout) || b.created - a.created); return c[0]?.id;
}
export function counterpart(ref?: string) {
  const cur = resolve(ref).model;
  if (store.S.offline || (isLocal(cur) && !store.S.apiKey)) return LOCAL.find(m => m.id !== cur)?.id;
  const pickLab = (l: string) => (l === "anthropic" ? (newestOf("anthropic", /sonnet/i) || newestOf("anthropic")) : (newestOf("openai", /gpt/i) || newestOf("openai")))?.id;
  return labOf(cur) === "anthropic" ? pickLab("openai") : pickLab("anthropic");
}
export const LAB_STRENGTH: Record<string, string> = { anthropic: "long-form writing, nuance, scripts and dialogue, careful reasoning, coding", openai: "step-by-step reasoning, maths, broad general knowledge, structured analysis", google: "very long documents, images and video understanding, fast and cheap", "x-ai": "current events, blunt opinions, humour", deepseek: "low-cost coding and maths", perplexity: "web research with sources", local: "private, offline, free" };
export function routeCandidates(): Model[] {
  if (store.S.offline || (!store.S.apiKey && LOCAL.length)) return LOCAL.slice(0, 6);
  return ["anthropic", "openai", "google", "x-ai", "deepseek", "perplexity"].map(l => newestOf(l)).filter((m): m is Model => !!m);
}
export function heuristicRoute(task: string): { model?: string; mode: string; why: string } {
  const t = task.toLowerCase();
  const pick = (lab: string, mode: string, why: string) => ({ model: (routeCandidates().find(m => labOf(m.id) === lab) || routeCandidates()[0])?.id, mode, why });
  if (/scene|script|dialogue|screenplay|beat/.test(t)) return pick("anthropic", "script", "Strong at scripts and dialogue.");
  if (/idea|startup|pitch|business|worth building|validate/.test(t)) return pick("anthropic", "general", "Good at candid, structured critique.");
  if (/shot|seedance|kling|camera|prompt for video/.test(t)) return pick("anthropic", "shot", "Precise with cinematic prompt detail.");
  if (/code|bug|script that|python|javascript|sql|excel formula/.test(t)) return pick("anthropic", /bug|error|fix/.test(t) ? "debug" : "code", "Reliable at writing and fixing code.");
  if (/math|calculate|gst|tax|invoice|budget/.test(t)) return pick("openai", /gst|invoice/.test(t) ? "accounting" : "personalfin", "Strong at step-by-step calculations.");
  if (/news|latest|today|current/.test(t)) return pick("perplexity", "general", "Searches the web with sources.");
  if (/pdf|long document|summari[sz]e|transcript/.test(t)) return pick("google", "general", "Handles very long documents cheaply.");
  return pick("anthropic", "general", "A strong all-rounder for this.");
}
