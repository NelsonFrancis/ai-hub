/* Audio page: text to speech, voice change and translate. Like pictures, it goes straight from the browser to OpenRouter
   with the plan key (POST /audio/speech returns the MP3; /audio/transcriptions turns a recording into text). The list is
   S().audios; the MP3s stay in this browser (videostore). */
import type { AudioItem } from "../types";
import { S, emit, save, toast, uid } from "./state";
import { API } from "./catalog";
import { refreshCredits } from "./billing";
import { askClaude, friendly, orError, ready } from "./create";
import { putAudio, delAudio } from "./videostore";
import { USD_PER_CREDIT } from "../../server/pricing";

export interface VoiceModel { id: string; name: string; voices: string[]; perChar: number; instructions: boolean }
export const LANGS = [["en", "English"], ["hi", "Hindi"], ["mr", "Marathi"], ["ta", "Tamil"], ["te", "Telugu"], ["bn", "Bengali"], ["es", "Spanish"], ["ja", "Japanese"]] as const;
export type Lang = typeof LANGS[number][0];
export const langName = (l?: string) => LANGS.find(x => x[0] === l)?.[1] || "";
export type Mode = AudioItem["mode"];

/** What's being written on the page — kept while switching tabs, not saved. */
export const draft = {
  mode: "tts" as Mode, text: "", notes: "", model: "auto", voice: "", lang: "hi" as Lang, count: 1,
  /** Advanced settings: the language the script is in ("auto" = guess from the script) */ spoken: "auto" as "auto" | Lang,
  file: null as File | null, busy: false,
};

/* ---------- voice models: voices from /audio/speech/models, prices from /models ---------- */
export const voiceModels: { list: VoiceModel[]; state: "idle" | "loading" | "ready" | "error" } = { list: [], state: "idle" };
interface SpeechModel { id: string; name?: string; output_modalities?: { type: string; supported_parameters?: Record<string, { values?: string[] } | undefined> }[] }
interface PricedModel { id: string; pricing?: { prompt?: string; completion?: string } }
export async function loadVoiceModels() {
  if (voiceModels.state === "loading" || voiceModels.state === "ready") return;
  voiceModels.state = "loading"; emit();
  try {
    const [a, b] = await Promise.all([fetch(API + "/audio/speech/models"), fetch(API + "/models?output_modalities=speech")]);
    if (!a.ok || !b.ok) throw new Error("models");
    const speech = (await a.json() as { data: SpeechModel[] }).data, priced = (await b.json() as { data: PricedModel[] }).data;
    voiceModels.list = curate(speech, priced); voiceModels.state = voiceModels.list.length ? "ready" : "error";
    // no automatic choice in the menu: start on the first featured model (else the first one listed)
    if (draft.model === "auto" || !voiceModels.list.some(m => m.id === draft.model)) { const { featured, rest } = pickerModels(), m = featured[0] || rest[0]; if (m) pickModel(m.id); }
  } catch { voiceModels.state = "error"; }
  emit();
}
/** Keep models that make MP3, have named voices and are priced per character (not free test models, not ones billed by
    audio length, whose cost can't be shown before making it). Cheapest first. */
export function curate(speech: SpeechModel[], priced: PricedModel[]): VoiceModel[] {
  const price = new Map(priced.map(p => [p.id, p.pricing]));
  return speech.flatMap(m => {
    const out = m.output_modalities?.find(o => o.type === "speech")?.supported_parameters || {};
    const voices = out.voice?.values || [], formats = out.response_format?.values || [], p = price.get(m.id);
    const perChar = Number(p?.prompt || 0);
    if (isSfx({ id: m.id, name: m.name || "" }) || m.id.endsWith(":free") || !voices.length || !formats.includes("mp3") || !(perChar > 0) || Number(p?.completion || 0) > 0) return [];
    return [{ id: m.id, name: (m.name || m.id).replace(/^[^:]+:\s*/, ""), voices, perChar, instructions: !!out.instructions }];
  }).sort((a, b) => a.perChar - b.perChar);
}
/** Featured voice models, in this order, when OpenRouter has them (matched on id and name). Sound-effect models are
    left out of the Audio page altogether. */
const FEATURED: RegExp[] = [/seed[\s_-]*audio[\s_-]*1\.5/i, /seed[\s_-]*audio[\s_-]*1(\.0)?\b(?!\.5)/i, /eleven\w*[\s_-]*v4(?![\s_-]*turbo)/i, /eleven\w*[\s_-]*v4[\s_-]*turbo/i,
  /eleven\w*[\s_-]*v3/i, /qwen[\s\w.-]*(audio|tts)/i, /minimax[\s\w.-]*speech[\s_-]*2\.8[\s_-]*hd/i, /seed[\s_-]*speech/i];
export const isSfx = (m: { id: string; name: string }) => /\bsfx\b|sound[\s_-]*effect|mirelo/i.test(m.id + " " + m.name);
/** The models for the picker: featured first (in FEATURED order), then the rest; no sound-effect models. */
export function pickerModels() {
  const list = voiceModels.list.filter(m => !isSfx(m)), rank = (m: VoiceModel) => { const i = FEATURED.findIndex(re => re.test(m.id + " " + m.name)); return i < 0 ? 99 : i; };
  const featured = list.filter(m => rank(m) < 99).sort((a, b) => rank(a) - rank(b));
  return { featured, rest: list.filter(m => rank(m) === 99) };
}
/** "af_heart" → "Heart · US", "hi-IN-Kavya:MAI-Voice-2.1" → "Kavya · hi-IN", "george" → "George". */
export function voiceLabel(v: string) {
  const k = /^([abehijpz])([fm])_(\w+)$/.exec(v);
  if (k) return `${cap(k[3])} · ${({ a: "US", b: "UK", e: "Spanish", h: "Hindi", i: "Italian", j: "Japanese", p: "Portuguese", z: "Chinese" } as Record<string, string>)[k[1]]} ${k[2] === "f" ? "female" : "male"}`;
  const m = /^([a-z]{2}-[A-Z]{2})-([^:]+)/.exec(v);
  if (m) return `${m[2]} · ${m[1]}`;
  return cap(v.replace(/[_-]+/g, " "));
}
const cap = (s: string) => s.replace(/^\w/, c => c.toUpperCase());

/* ---------- Perri picks: plain rules by language ---------- */
const SCRIPTS: [RegExp, Lang][] = [[/[஀-௿]/, "ta"], [/[ఀ-౿]/, "te"], [/[ঀ-৿]/, "bn"], [/[぀-ヿ]/, "ja"], [/[ऀ-ॿ]/, "hi"]];
/** The language of the words that will be read: the chosen one when translating, else guessed from the script. */
export function spokenLang(text = draft.text): Lang { if (draft.mode === "translate") return draft.lang; if (draft.spoken !== "auto") return draft.spoken; return SCRIPTS.find(([re]) => re.test(text))?.[1] || "en"; }
/** English → Kokoro (very low cost); Hindi and Spanish → MAI Voice (native voices); Marathi, Tamil, Telugu, Bengali and
    Japanese → Eleven v3 (speaks them well); anything missing → the cheapest model. */
export function autoPick(lang: Lang = spokenLang()): { model: VoiceModel; voice: string; why: string } | null {
  const list = voiceModels.list; if (!list.length) return null;
  const by = (id: string) => list.find(m => m.id === id);
  if (lang === "en") { const m = by("hexgrad/kokoro-82m"); if (m) return { model: m, voice: m.voices.includes("af_heart") ? "af_heart" : m.voices[0], why: "clear English at the lowest cost" }; }
  if (lang === "hi" || lang === "es") {
    const m = by("microsoft/mai-voice-2.1-flash") || by("microsoft/mai-voice-2.1"), v = m?.voices.find(x => x.startsWith(lang === "hi" ? "hi-IN-Kavya" : "es-MX-Valeria")) || m?.voices.find(x => x.startsWith(lang === "hi" ? "hi-IN" : "es-"));
    if (m && v) return { model: m, voice: v, why: `a native ${langName(lang)} voice` };
  }
  if (lang !== "en") { const m = by("elevenlabs/eleven-v3") || by("elevenlabs/eleven-multilingual-v2"); if (m) return { model: m, voice: m.voices.includes("sarah") ? "sarah" : m.voices[0], why: `speaks ${langName(lang)} naturally` }; }
  return { model: list[0], voice: list[0].voices[0], why: "lowest cost per character" };
}
/** The model and voice that Generate will use. */
export function current(): { model: VoiceModel; voice: string } | null {
  if (draft.model === "auto") return autoPick();
  const m = voiceModels.list.find(x => x.id === draft.model); if (!m) return autoPick();
  return { model: m, voice: m.voices.includes(draft.voice) ? draft.voice : m.voices[0] };
}
export function pickModel(id: string) { draft.model = id; const m = voiceModels.list.find(x => x.id === id); if (m && !m.voices.includes(draft.voice)) draft.voice = m.voices[0]; emit(); }
export function pickVoice(v: string) {
  if (draft.model === "auto") { const c = autoPick(); if (c) draft.model = c.model.id; }
  draft.voice = v; emit();
}

/** About how many credits Generate will use (text modes only — a recording's length isn't known until it is heard). */
export function credits(text = draft.text): number | null {
  const c = current(); if (!c) return null;
  const chars = draft.mode === "change" ? 0 : text.trim().length; if (!chars) return null;
  return Math.max(1, Math.ceil(chars * c.model.perChar / USD_PER_CREDIT)) * (draft.mode === "translate" ? 1 : draft.count);
}

export const perThousand = (m: VoiceModel) => Math.ceil(1000 * m.perChar / USD_PER_CREDIT);

/* ---------- making audio ---------- */
const audios = () => (S().audios ||= []);
const headers = () => ({ Authorization: "Bearer " + S().apiKey, "Content-Type": "application/json", "X-Title": "Perri" });
/** Text → MP3 with OpenRouter text to speech. */
export async function speak(model: VoiceModel, voice: string, input: string, notes = ""): Promise<Blob> {
  const body: Record<string, string> = { model: model.id, input, voice, response_format: "mp3" };
  if (notes.trim() && model.instructions) body.instructions = notes.trim();
  const r = await fetch(API + "/audio/speech", { method: "POST", headers: headers(), body: JSON.stringify(body) });
  if (!r.ok) throw new Error(friendly(r.status, await orError(r)));
  const b = await r.blob(); if (!b.size) throw new Error("No audio came back. Please try again.");
  return b.type ? b : new Blob([b], { type: "audio/mpeg" });
}
const FORMATS = ["mp3", "wav", "webm", "m4a", "ogg", "flac", "mp4", "aac"];
export const MAX_UPLOAD = 25 * 1024 * 1024;
/** A recording → its words, with OpenRouter speech to text. */
export async function transcribe(file: File): Promise<string> {
  if (file.size > MAX_UPLOAD) throw new Error("That recording is over 25 MB — try a shorter one.");
  const ext = (file.name.split(".").pop() || "").toLowerCase(), fromType = file.type.split("/")[1]?.replace("mpeg", "mp3").replace("x-m4a", "m4a").replace(/;.*/, "") || "";
  const format = FORMATS.includes(ext) ? ext : FORMATS.includes(fromType) ? fromType : "mp3";
  const data = await toBase64(file);
  const r = await fetch(API + "/audio/transcriptions", { method: "POST", headers: headers(), body: JSON.stringify({ model: "openai/whisper-large-v3-turbo", input_audio: { data, format } }) });
  if (!r.ok) throw new Error(friendly(r.status, await orError(r)));
  const text = ((await r.json()) as { text?: string }).text?.trim();
  if (!text) throw new Error("No words were heard in that recording.");
  return text;
}
async function toBase64(f: Blob): Promise<string> {
  const bytes = new Uint8Array(await f.arrayBuffer()); let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
export async function translate(text: string, lang: Lang): Promise<string> {
  const out = await askClaude(`Translate the user's text into ${langName(lang)} for a voice-over. Keep the meaning, tone and names; use natural spoken ${langName(lang)} in its own script. Reply with the translation only.`, text, 4000);
  if (!out) throw new Error("The translation came back empty. Please try again.");
  return out;
}

/** Generate: make one (or a batch of) voice-overs from the page. */
export async function generate() {
  if (draft.busy || !ready()) return;
  const d = draft, c = current();
  if (!c) { toast(voiceModels.state === "error" ? "Couldn't load voices — check your connection." : "Voices are still loading…"); return; }
  const needsFile = d.mode === "change" || (!d.text.trim() && !!d.file);
  if (d.mode === "change" && !d.file) { toast("Add a recording to change its voice."); return; }
  if (!needsFile && !d.text.trim()) { toast("Write what the voice should say."); return; }
  if (d.text.length > 20000) { toast("That's over 20,000 characters — split it into parts."); return; }
  const n = d.mode === "tts" ? d.count : 1;
  const items: AudioItem[] = Array.from({ length: n }, () => ({ id: uid(), mode: d.mode, text: d.text.trim() || d.file?.name || "", model: c.model.id, voice: c.voice, lang: d.mode === "translate" ? d.lang : undefined, status: "busy", createdAt: Date.now() }));
  audios().unshift(...items); d.busy = true; save(); emit();
  try {
    let text = d.text.trim();
    if (needsFile && d.file) { text = await transcribe(d.file); }
    // translating picks its voice for the target language, so the reader matches the words
    let pick = c;
    if (d.mode === "translate") { text = await translate(text, d.lang); if (d.model === "auto") pick = autoPick(d.lang) || c; }
    for (const it of items) { it.text = text; it.model = pick.model.id; it.voice = pick.voice; }
    emit();
    await Promise.all(items.map(async it => {
      try { await putAudio(it.id, await speak(pick.model, pick.voice, text, d.notes)); it.status = "ready"; }
      catch (e) { it.status = "failed"; it.error = (e as Error).message; }
    }));
    const ok = items.filter(i => i.status === "ready").length;
    toast(ok ? (ok > 1 ? `${ok} voice-overs ready` : "Your voice-over is ready") : items[0].error || "Couldn't make the audio.");
  } catch (e) {
    for (const it of items) { it.status = "failed"; it.error = (e as Error).message; }
    toast((e as Error).message);
  } finally { d.busy = false; save(); emit(); refreshCredits(); }
}
export function toggleLike(a: AudioItem) { a.liked = !a.liked; save(); emit(); }
export function removeAudio(id: string) { const l = audios(), i = l.findIndex(a => a.id === id); if (i >= 0) l.splice(i, 1); void delAudio(id); save(); emit(); }
/** Put a past voice-over's words and voice back on the page. */
export function reuse(a: AudioItem) { draft.mode = "tts"; draft.text = a.text; draft.model = a.model; draft.voice = a.voice; emit(); }
/** On load: anything left "busy" by a closed tab didn't finish. */
let settled = false;
export function settle() { if (settled) return; settled = true; let n = 0; for (const a of audios()) if (a.status === "busy") { a.status = "failed"; a.error = "Stopped before it finished"; n++; } if (n) save(); }
