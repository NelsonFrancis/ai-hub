/* Create page: pictures and videos made outside a chat.
   Videos go through our server (POST /api/video, the customer's plan key stays there); pictures go straight to OpenRouter
   with the plan key, like a chat reply from an image model. What was made is listed in S().creations; the files themselves
   stay in this browser (videostore). */
import type { Creation, RefElement } from "../types";
import { S, ui, emit, save, toast, uid } from "./state";
import { API, MODELS, newestOf } from "./catalog";
import { api, refreshCredits } from "./billing";
import { imagesIn, multiShotPrompt, nearestLength, pickReferences, referencesBrief, stripMentions, MAX_REFERENCES, VIDEO_WRITER, type Shot } from "./media";
import { putVideo, putImage, getImage } from "./videostore";
import { CINEMATIC_PROMPT } from "../skills/cinematic-prompt";
import { styleLines, withStyle, type StylePicks } from "./styles";
import { USD_PER_CREDIT } from "../../server/pricing";

/** A video model as GET /api/video/models describes it (server/videos.ts). */
export interface VideoModel { id: string; name: string; provider: string; blurb: string; durations: number[]; resolutions: string[]; aspects: string[]; frames: string[]; references: boolean; audio: boolean;
  /** USD a second by "quality|shape|sound" (1/0), and per reference picture — for the cost on Generate */ rates?: Record<string, number>; refUsd?: number }

/** What's being written in the composer — kept while switching tabs and pages, not saved. */
export const draft = {
  prompt: "", multi: false, shots: [{ text: "", seconds: 3 }, { text: "", seconds: 3 }] as Shot[],
  model: "", duration: 5, resolution: "", aspect: "16:9", audio: true,
  /** Perri picks: the model follows the prompt and references (see autoPick) until the user chooses one */ auto: true,
  /** references on the current video / picture (ids in the library) */
  elements: [] as string[], imgElements: [] as string[],
  imgPrompt: "", imgModel: "", imgAspect: "1:1", imgCount: 1,
  /** style tiles (Auto when unset) and how many videos one Generate makes */
  style: {} as StylePicks, imgStyle: {} as StylePicks, count: 1,
  busy: false, enhancing: false,
};
export const tab = () => S().createTab || "video";
export function setTab(t: "image" | "video" | "episode") { S().createTab = t; save(); emit(); }
const creations = () => (S().creations ||= []);

/* ---------- video models ---------- */
export const videoModels: { list: VideoModel[]; state: "idle" | "loading" | "ready" | "error" } = { list: [], state: "idle" };
export async function loadVideoModels() {
  if (videoModels.state === "loading" || videoModels.state === "ready") return;
  videoModels.state = "loading"; emit();
  try { videoModels.list = (await api<{ models: VideoModel[] }>("/api/video/models")).models; videoModels.state = "ready"; if (draft.auto) { draft.resolution ||= "720p"; pickVideoModel(autoPick()?.model.id, true); } else pickVideoModel(draft.model || videoModels.list[0]?.id); }
  catch { videoModels.state = "error"; }
  emit();
}
/** USD a second at 720p (or the model's cheapest rate) — for choosing good-value models. */
const valueRate = (m: VideoModel) => { const r = m.rates || {}; return r["720p|16:9|1"] ?? r["720p|16:9|0"] ?? (Object.values(r).length ? Math.min(...Object.values(r)) : Infinity); };
const cheapest = (ms: VideoModel[]) => [...ms].sort((a, b) => valueRate(a) - valueRate(b))[0];
const SPEECH = /\b(says?|said|saying|speaks?|speaking|talks?|talking|dialogue|dialog|voice|narrat\w*|sings?|singing|song|music|sound|whispers?|shouts?)\b|["“]/i;
/** Perri picks: plain rules, no extra AI call. References → a model that sees pictures; speech or sound → a model with
    audio (Veo 3.1 Fast first); otherwise the cheaper of Seedance 2.5 Flash and Wan 3.0. */
export function autoPick(prompt = draft.prompt, refs = draft.elements.length): { model: VideoModel; why: string } | null {
  const list = videoModels.list; if (!list.length) return null;
  const by = (id: string) => list.find(m => m.id === id);
  if (refs) { const m = cheapest(list.filter(x => x.references)); if (m) return { model: m, why: "sees your reference pictures" }; }
  if (SPEECH.test(prompt)) { const m = by("google/veo-3.1-fast") || cheapest(list.filter(x => x.audio)); if (m) return { model: m, why: "speech and sound in one take" }; }
  const m = cheapest([by("bytedance/seedance-2.5-flash"), by("alibaba/wan-3.0")].filter((x): x is VideoModel => !!x)) || list[0];
  return { model: m, why: "best value for everyday clips" };
}
/** Keep the chosen model in step with Perri picks (call after the prompt or references change). */
export function syncAuto() { if (!draft.auto) return; const p = autoPick(); if (p && p.model.id !== draft.model) pickVideoModel(p.model.id, true); }
export function setAuto() { draft.auto = true; syncAuto(); emit(); }
export const currentVideoModel = () => videoModels.list.find(m => m.id === draft.model) || videoModels.list[0];
/** Switch model and keep every setting valid for it (nearest length, same quality and shape when it has them). */
export function pickVideoModel(id?: string, auto = false) {
  const m = videoModels.list.find(x => x.id === id) || videoModels.list[0]; if (!m) return;
  draft.model = m.id; draft.auto = auto;
  draft.duration = nearestLength(m.durations, draft.duration);
  if (!m.resolutions.includes(draft.resolution)) draft.resolution = m.resolutions.includes("720p") ? "720p" : m.resolutions[0];
  if (!m.aspects.includes(draft.aspect)) draft.aspect = m.aspects[0];
  emit();
}

/* ---------- references: the library of named characters, locations and props ---------- */
export const library = () => (S().elements ||= []);
export const elementsOf = (ids: string[]) => ids.map(id => library().find(e => e.id === id)).filter((e): e is RefElement => !!e);
/** What the add/edit window is showing (not saved): pictures as data URLs until saved. */
export const refDlg: { open: boolean; id: string | null; kind: RefElement["kind"]; name: string; desc: string; images: string[]; target: "video" | "image"; describing: boolean } =
  { open: false, id: null, kind: "character", name: "", desc: "", images: [], target: "video", describing: false };
export async function openRef(target: "video" | "image", kind: RefElement["kind"], id: string | null = null) {
  const el = id ? library().find(e => e.id === id) : undefined;
  Object.assign(refDlg, { open: true, id: el?.id || null, kind: el?.kind || kind, name: el?.name || "", desc: el?.desc || "", images: [], target, describing: false });
  emit();
  if (el) { refDlg.images = (await Promise.all(el.images.map(k => getImage(k)))).filter((x): x is string => !!x); emit(); }
}
export function closeRef() { refDlg.open = false; emit(); }
const onDraft = (target: "video" | "image") => (target === "video" ? draft.elements : draft.imgElements);
export async function saveRef() {
  const name = refDlg.name.trim();
  if (!name) { toast("Give it a name, like Mira or Gate hall."); return; }
  if (!refDlg.images.length && !refDlg.desc.trim()) { toast("Add a picture or a description."); return; }
  let el = refDlg.id ? library().find(e => e.id === refDlg.id) : undefined;
  if (!el) { el = { id: uid(), kind: refDlg.kind, name, desc: "", images: [], createdAt: Date.now() }; library().unshift(el); }
  const keys = refDlg.images.slice(0, 3).map((_, n) => `el:${el!.id}:${n}`);
  await Promise.all(refDlg.images.slice(0, 3).map((img, n) => putImage(keys[n], img)));
  Object.assign(el, { kind: refDlg.kind, name, desc: refDlg.desc.trim(), images: keys });
  const ids = onDraft(refDlg.target); if (!ids.includes(el.id)) ids.push(el.id);
  refDlg.open = false; save(); emit();
}
export function addRef(target: "video" | "image", id: string) { const ids = onDraft(target); if (!ids.includes(id)) { ids.push(id); emit(); } }
export function dropRef(target: "video" | "image", id: string) { const ids = onDraft(target); const k = ids.indexOf(id); if (k >= 0) { ids.splice(k, 1); emit(); } }
export function deleteRef(id: string) {
  S().elements = library().filter(e => e.id !== id); dropRef("video", id); dropRef("image", id);
  refDlg.open = false; save(); emit();
}
/** Describe with AI: one short look at the pictures, so models that can't take pictures still get it right. */
export async function describeRef() {
  if (!refDlg.images.length) { toast("Add a picture first."); return; }
  if (!ready() || refDlg.describing) return;
  refDlg.describing = true; emit();
  try {
    const what = { character: "a character: apparent age, build, face, hair, skin, and exact wardrobe with colours and materials, plus anything distinctive", location: "a location: the kind of place, its layout and fixed features, materials, colours and the light", prop: "a prop: what it is, its shape, size, materials, colours and distinctive marks" }[refDlg.kind];
    const out = await askClaude(`You write reference descriptions for AI video and image models. Describe ${what}. One or two plain sentences, under 60 words, no names, no preamble — only what is visible.`,
      [{ type: "text" as const, text: `Describe this ${refDlg.kind}${refDlg.name.trim() ? ` (called ${refDlg.name.trim()})` : ""}.` }, ...refDlg.images.map(url => ({ type: "image_url" as const, image_url: { url } }))], 300);
    if (out) refDlg.desc = out.replace(/^["']|["']$/g, "");
    refreshCredits();
  } catch (e) { toast((e as Error).message); }
  finally { refDlg.describing = false; emit(); }
}
/** The references on a video or picture, ready to send: which pictures (as data URLs) and the words for the prompt. */
async function referencesFor(ids: string[], prompt: string, maxPictures: number) {
  const els = elementsOf(ids), { ordered, pictures } = pickReferences(els, prompt, maxPictures);
  const urls = await Promise.all(pictures.map(p => getImage(p.key)));
  const sent = pictures.filter((_, k) => !!urls[k]);
  return { images: urls.filter((u): u is string => !!u), brief: referencesBrief(ordered, sent), clean: stripMentions(prompt, els) };
}
/** How the current video model will use the references (for the line under them). */
export function referenceNote(target: "video" | "image") {
  const n = onDraft(target).length; if (!n) return "";
  if (target === "image") return "Their pictures and descriptions go with your prompt.";
  const m = currentVideoModel(); if (!m) return "";
  return m.references ? `${m.name} sees ${n > MAX_REFERENCES ? `up to ${MAX_REFERENCES} pictures` : "their pictures"} plus the descriptions.`
    : `${m.name} can't take reference pictures, so Perri sends their descriptions.`;
}
/** Multi Shot: the length is the shots' total, rounded to what the model allows. */
export function videoPrompt() {
  if (!draft.multi) return { prompt: draft.prompt.trim(), seconds: draft.duration };
  const r = multiShotPrompt(draft.shots), m = currentVideoModel();
  return { prompt: r.prompt, seconds: m ? nearestLength(m.durations, r.seconds) : r.seconds };
}
/** About how many credits Generate will use: each video's estimate (the server's rates) × how many. Null when the
    model can't be priced up front. Reference pictures count only where the model takes them. */
export function videoCredits(): number | null {
  const m = currentVideoModel(); if (!m?.rates) return null;
  const rate = m.rates[`${draft.resolution}|${draft.aspect}|${m.audio && draft.audio ? 1 : 0}`] ?? m.rates[`${draft.resolution}|${draft.aspect}|1`];
  if (rate == null) return null;
  const pictures = m.references ? Math.min(MAX_REFERENCES, elementsOf(draft.elements).reduce((n, e) => n + e.images.length, 0)) : 0;
  const usd = videoPrompt().seconds * rate + pictures * (m.refUsd || 0);
  return Math.ceil(usd / USD_PER_CREDIT) * draft.count;
}

/* ---------- image models ---------- */
/** Models that draw pictures, Google's (Nano Banana) first, newest first. */
export function imageModels() {
  const can = MODELS.filter(m => m.imgOut && !m.id.includes(":") && !m.id.startsWith("openrouter/"));
  return can.sort((a, b) => (+b.id.startsWith("google/") - +a.id.startsWith("google/")) || b.created - a.created);
}
export const currentImageModel = () => imageModels().find(m => m.id === draft.imgModel) || imageModels()[0];

/* ---------- who can create ---------- */
/** Signed out → sign in (then carry on); no plan → Plans. Images and videos aren't part of the free trial. */
export function ready(): boolean {
  const canSignIn = !!(ui.billing?.auth?.google || ui.billing?.auth?.email);
  if (!ui.account.user && canSignIn) { ui.dlg.login = { resume: "create" }; emit(); return false; }
  if (!S().apiKey) { ui.view = "plans"; emit(); toast("Images and videos come with a plan — pick one to start creating."); return false; }
  return true;
}
export const orError = async (r: Response) => { try { const j = await r.json(); return j.error?.message || (typeof j.error === "string" ? j.error : ""); } catch { return ""; } };
export const friendly = (status: number, msg: string) => status === 402 ? "Not enough credits left this month — top up on Plans & credits." : msg || `Something went wrong (${status}). Please try again.`;

type Part = { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } };
/** One answer from Claude (Sonnet) on the plan key: enhancing a prompt, planning an episode, describing a reference. */
export async function askClaude(system: string, user: string | Part[], maxTokens = 2500) {
  const model = newestOf("anthropic", /sonnet/i)?.id || VIDEO_WRITER;
  const r = await fetch(API + "/chat/completions", { method: "POST", headers: { Authorization: "Bearer " + S().apiKey, "Content-Type": "application/json", "X-Title": "Perri" },
    body: JSON.stringify({ model, max_tokens: maxTokens, messages: [{ role: "system", content: system }, { role: "user", content: user }] }) });
  if (!r.ok) throw new Error(friendly(r.status, await orError(r)));
  const j = await r.json() as { choices?: { message?: { content?: string } }[] };
  return (j.choices?.[0]?.message?.content || "").trim();
}

/** What's sent: the prompt, then the style lines, then the references brief — all within the server's 4000 characters. */
const composePrompt = (prompt: string, style: string, brief: string) =>
  brief ? `${withStyle(prompt, style, Math.max(400, 4000 - brief.length - 2))}\n\n${brief}` : withStyle(prompt, style);

/** Generate whatever the open tab is set up for (also called again after signing in). */
export function generate() { return tab() === "image" ? generateImages() : tab() === "video" ? generateVideo() : undefined; }

/* ---------- video ---------- */
async function generateVideo() {
  const m = currentVideoModel(), { prompt, seconds } = videoPrompt();
  if (!m) { toast("Video models are still loading — try again in a moment."); void loadVideoModels(); return; }
  if (prompt.length < 10) { toast(draft.multi ? "Describe at least one shot." : "Describe your video first."); return; }
  if (!ready() || draft.busy) return;
  draft.busy = true; emit();
  try {
    // references: pictures only where the model takes them; words always
    const refs = await referencesFor(draft.elements, prompt, m.references ? MAX_REFERENCES : 0);
    const full = composePrompt(refs.clean, styleLines(draft.style, "video"), refs.brief);
    const want = Math.min(4, Math.max(1, draft.count));
    let started = 0, error = "";
    for (let k = 0; k < want; k++) { // one render each; the server checks credits for every one
      try {
        const r = await api<{ jobId: string; status: string }>("/api/video", {
          model: m.id, prompt: full, duration: seconds, resolution: draft.resolution, aspectRatio: draft.aspect,
          ...(m.audio ? { generateAudio: draft.audio } : {}),
          ...(refs.images.length ? { references: refs.images } : {}),
        });
        const c: Creation = { id: uid(), kind: "video", prompt, model: m.id, createdAt: Date.now(), status: r.status === "in_progress" ? "in_progress" : "pending",
          duration: seconds, resolution: draft.resolution, aspectRatio: draft.aspect, audio: m.audio ? draft.audio : undefined, jobId: r.jobId };
        creations().unshift(c); save(); emit(); started++;
        void follow(c.id);
      } catch (e) { error = (e as Error).message; break; }
    }
    if (started === want) toast(want > 1 ? `Your ${want} videos are on their way — they take a minute or two.` : "Your video is on its way — it takes a minute or two.");
    else toast(started ? `Started ${started} of ${want} — ${error}` : error);
  } catch (e) { toast((e as Error).message); }
  finally { draft.busy = false; emit(); }
}
const following = new Set<string>();
/** Ask every 10 s until the video is done, then keep the file in this browser. */
async function follow(id: string) {
  if (following.has(id)) return; following.add(id);
  const find = () => creations().find(c => c.id === id);
  try {
    for (let tries = 0; tries < 90; tries++) { // up to ~15 minutes
      const c = find(); if (!c?.jobId) return;
      const r = await api<{ status: string; ready: boolean; error?: string }>(`/api/video/${encodeURIComponent(c.jobId)}`).catch(() => null);
      if (r?.ready) { await fetchCreation(id); refreshCredits(); toast("Your video is ready"); return; }
      if (r && (r.status === "failed" || r.status === "cancelled" || r.status === "expired")) { c.status = "failed"; c.error = r.error || "The video couldn't be made. You weren't charged."; save(); emit(); return; }
      if (r) { const st = r.status === "in_progress" ? "in_progress" : "pending"; if (c.status !== st) { c.status = st; save(); emit(); } }
      await new Promise(res => setTimeout(res, 10_000));
    }
  } finally { following.delete(id); }
}
/** Download the finished MP4 into this browser (also "Load video" on another device, while the provider still has it). */
export async function fetchCreation(id: string) {
  const c = creations().find(x => x.id === id); if (!c?.jobId) return false;
  const err = await downloadVideo(c.jobId);
  if (err) { toast(err); return false; }
  c.status = "completed"; save(); emit(); return true;
}
/** Keep a finished render's MP4 in this browser. Returns an error message, or null when it's saved. */
export async function downloadVideo(jobId: string): Promise<string | null> {
  try {
    const r = await fetch(`/api/video/${encodeURIComponent(jobId)}/content`, { credentials: "same-origin" });
    if (!r.ok) { const j = await r.json().catch(() => ({})); return (j as { error?: string }).error || "Couldn't download the video."; }
    await putVideo(jobId, await r.blob()); return null;
  } catch { return "Couldn't download the video. Check your connection and try again."; }
}
/** After a reload: keep following videos that were still rendering. */
export function resumeCreations() {
  for (const c of S().creations || []) if (c.kind === "video" && c.jobId && (c.status === "pending" || c.status === "in_progress")) void follow(c.id);
}

/** Enhance: turn a rough idea (or the shots) into one production-ready video prompt, with Claude and Perri's
    video-prompt skill. Runs on the plan key like a chat message. */
export async function enhance() {
  const m = currentVideoModel(), { prompt, seconds } = videoPrompt();
  if (prompt.length < 3) { toast("Write a rough idea first, then enhance it."); return; }
  if (!ready() || draft.enhancing) return;
  draft.enhancing = true; emit();
  try {
    const refs = await referencesFor(draft.elements, prompt, 0);
    const brief = `# This request\nRewrite the user's idea as ONE paste-ready prompt for ${m?.name || "the video model"}: ${seconds} seconds, ${draft.aspect}. Follow the template, but drop the dialogue and lip-sync blocks unless the idea has lines.${refs.brief ? " Keep every reference's name exactly as written (Perri adds their pictures and descriptions when it sends the prompt), and write @ before each name the first time it appears." : ""} Reply with the prompt text only: no code fence, no attachment line, no flags or notes.`;
    const style = styleLines(draft.style, "video");
    const ask = [prompt, style && `Chosen style — follow it in the prompt:\n${style}`, refs.brief].filter(Boolean).join("\n\n");
    const out = (await askClaude(CINEMATIC_PROMPT + "\n\n" + brief, ask)).replace(/^```\w*\n?|```$/g, "").trim();
    if (!out) throw new Error("Couldn't enhance this one — try again.");
    draft.prompt = out; draft.multi = false; // the shots are now inside one timecoded prompt
    if (m && draft.duration !== seconds) draft.duration = nearestLength(m.durations, seconds);
    refreshCredits(); toast("Prompt enhanced — edit it as you like, then Generate.");
  } catch (e) { toast((e as Error).message); }
  finally { draft.enhancing = false; emit(); }
}

/* ---------- pictures ---------- */
async function generateImages() {
  const m = currentImageModel(), prompt = draft.imgPrompt.trim();
  if (!m) { toast("No image models are available right now."); return; }
  if (prompt.length < 3) { toast("Describe the picture first."); return; }
  if (!ready() || draft.busy) return;
  draft.busy = true; emit();
  const c: Creation = { id: uid(), kind: "image", prompt, model: m.id, createdAt: Date.now(), status: "pending", aspectRatio: draft.imgAspect, count: 0 };
  creations().unshift(c); save(); emit();
  const refs = await referencesFor(draft.imgElements, prompt, 4);
  const text = composePrompt(refs.clean, styleLines(draft.imgStyle, "image"), refs.brief);
  const content = refs.images.length ? [{ type: "text", text }, ...refs.images.map(url => ({ type: "image_url", image_url: { url } }))] : text;
  const one = async () => {
    const r = await fetch(API + "/chat/completions", { method: "POST", headers: { Authorization: "Bearer " + S().apiKey, "Content-Type": "application/json", "X-Title": "Perri" },
      body: JSON.stringify({ model: m.id, modalities: ["image", "text"], image_config: { aspect_ratio: draft.imgAspect }, messages: [{ role: "user", content }] }) });
    if (!r.ok) throw new Error(friendly(r.status, await orError(r)));
    return imagesIn(await r.json());
  };
  try {
    const got = await Promise.allSettled(Array.from({ length: Math.min(4, Math.max(1, draft.imgCount)) }, one));
    const urls = got.flatMap(g => (g.status === "fulfilled" ? g.value : []));
    for (const [i, u] of urls.entries()) await putImage(`${c.id}:${i}`, u);
    c.count = urls.length;
    if (urls.length) c.status = "completed";
    else { c.status = "failed"; const err = got.find(g => g.status === "rejected") as PromiseRejectedResult | undefined; c.error = (err?.reason as Error)?.message || "The model didn't return a picture — try rewording it."; }
    refreshCredits();
  } catch (e) { c.status = "failed"; c.error = (e as Error).message; }
  finally { draft.busy = false; save(); emit(); }
}

/** One picture from a prompt with the current image model (used by Story design sheets). Returns a data URL or null. */
export async function makeImage(prompt: string, aspect: string): Promise<string | null> {
  const m = currentImageModel(); if (!m) throw new Error("No image models are available right now.");
  const r = await fetch(API + "/chat/completions", { method: "POST", headers: { Authorization: "Bearer " + S().apiKey, "Content-Type": "application/json", "X-Title": "Perri" },
    body: JSON.stringify({ model: m.id, modalities: ["image", "text"], image_config: { aspect_ratio: aspect }, messages: [{ role: "user", content: prompt }] }) });
  if (!r.ok) throw new Error(friendly(r.status, await orError(r)));
  refreshCredits();
  return imagesIn(await r.json())[0] || null;
}

/* ---------- the list ---------- */
export function removeCreation(id: string) { S().creations = creations().filter(c => c.id !== id); save(); emit(); }
/** Reuse: put a creation's prompt and settings back in the composer. */
export function reuse(c: Creation) {
  setTab(c.kind);
  if (c.kind === "image") { draft.imgPrompt = c.prompt; draft.imgModel = c.model; if (c.aspectRatio) draft.imgAspect = c.aspectRatio; }
  else { draft.multi = false; draft.prompt = c.prompt; pickVideoModel(c.model); if (c.duration) draft.duration = c.duration; if (c.resolution) draft.resolution = c.resolution; if (c.aspectRatio) draft.aspect = c.aspectRatio; pickVideoModel(c.model); }
  emit(); window.scrollTo?.({ top: 0, behavior: "smooth" });
}
/** "Make a video" from a created picture: it joins the library as a reference and goes on the next video. */
export async function toVideoReference(dataUrl: string, prompt: string) {
  const el: RefElement = { id: uid(), kind: "prop", name: `Picture ${library().length + 1}`, desc: prompt.trim().slice(0, 200), images: [], createdAt: Date.now() };
  el.images = [`el:${el.id}:0`]; await putImage(el.images[0], dataUrl);
  library().unshift(el); if (!draft.elements.includes(el.id)) draft.elements.push(el.id);
  setTab("video"); save(); emit();
  toast(`Added to your video as a reference, “${el.name}” — rename it or change its type by clicking it.`);
}
