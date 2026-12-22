/* All app behaviour. Components call these; each mutates state then emit()s. */
import type { Attachment, Chat, Message, MultiItem, Resolved, Version, Skill } from "../types";
import { PALETTES, MODES } from "../data";
import { store, ui, emit, chat, uid, toast, save, kvSet, el, focusInput, addSpend, blank, download, type PickMode, type View } from "./state";
import { API, MODEL_MAP, MODELS, LOCAL, labOf, resolve, defaultModel, newestOf, modeOf, sectorOf, isLocal, localBase, cheapModel, counterpart, routeCandidates, heuristicRoute, LAB_STRENGTH, price, loadLocal, handleOf } from "./catalog";
import { cleanBackup, validBackup, skillToMd, skillFileName } from "./content";
import { loadBilling, refreshCredits, refreshPlanStatus, api } from "./billing";
import { USD_PER_CREDIT } from "../../server/pricing";
import { affordableMaxTokens, classifyPaymentError, MIN_REPLY } from "./budget";
import { imagesIn, mediaRequest, parseVideoPlan, VIDEO_BRIEF, VIDEO_WRITER } from "./media";
import { putVideo, clearVideos } from "./videostore";
import { resumeCreations } from "./create";
import { spendTrial, trialMode } from "./trial";
import { userMessage } from "../../server/errors";
import { TRIAL_REPLY_TOKENS } from "../../server/pricing";
import { appVisible } from "./gate";
import { wantsWeb, sourcesIn, mergeSources, WEB_BRIEF } from "./web";
import { loadAccount, rememberRef } from "./account";
import { ask, confirmAsk } from "./ask";
import { startReveal } from "./reveal";

const S = () => store.S;

/* ================= theme ================= */
export function applyTheme() {
  const dark = S().theme === "dark" || (S().theme === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
  // One theme only: Perri Blue, in light or dark. Older saves that picked another palette move to it.
  const p = PALETTES[0]; if (S().palette !== p.id) S().palette = p.id;
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  document.documentElement.dataset.palette = p.id;
  const meta = document.getElementById("themeColor") as HTMLMetaElement | null; if (meta) meta.content = p[dark ? "dark" : "light"][0];
}
export const isDark = () => document.documentElement.dataset.theme === "dark";
/** The sun / moon button: flip between light and dark (until the first click, the device's setting is followed). */
export function toggleTheme() { S().theme = isDark() ? "light" : "dark"; applyTheme(); save(); emit(); }

/* ================= navigation & chats ================= */
export function navigationReady() { if (!ui.busy) return true; toast("Wait for the reply, or press Stop first."); return false; }
export function captureDraft() { const c = chat(); if (c && !ui.editingMessage) { c.draft = ui.input; c.draftAtts = ui.pendingAtts.slice(); save(); } }
export function restoreDraft() { ui.editingMessage = null; const c = chat(); ui.input = c?.draft || ""; ui.pendingAtts = (c?.draftAtts || []).slice(); ui.mention.open = false; }
export const closeSide = () => { ui.sideOpen = false; emit(); };
export function newChat(ref?: string) {
  if (!navigationReady()) return;
  captureDraft();
  S().chats = S().chats.filter(c => c.messages.length || c.draft?.trim() || c.draftAtts?.length);
  const c: Chat = { id: uid(), title: "New chat", bot: ref || S().lastBot || defaultModel(), mode: S().lastMode || "general", messages: [], updated: Date.now(), draft: "", draftAtts: [] };
  S().chats.unshift(c); S().current = c.id; ui.view = "chat"; ui.compareSet = []; ui.mentionTarget = null; ui.route = { state: "hide", rec: null };
  restoreDraft(); save(); ui.sideOpen = false; emit();
  if (matchMedia("(pointer:fine)").matches) focusInput();
}
export function touchRecent(ref: string) { S().recent = [ref, ...S().recent.filter(x => x !== ref)].slice(0, 8); S().lastBot = ref; }
export const isLocalRef = (ref?: string) => !!ref && isLocal(resolve(ref).model);
export function setChatBot(ref: string) {
  if (!navigationReady()) return; const c = chat(); if (!c) return newChat(ref);
  const prev = c.bot; c.bot = ref; touchRecent(ref); save(); emit();
  if (prev !== ref && c.messages.length) toast(`Now chatting with ${resolve(ref).name} — it has the whole conversation`);
}
export function openChat(id: string) {
  if (!navigationReady() || !S().chats.some(c => c.id === id)) return;
  captureDraft(); S().current = id; ui.view = "chat"; ui.compareSet = []; ui.mentionTarget = null; ui.route = { state: "hide", rec: null };
  save(); restoreDraft(); ui.sideOpen = false; emit(); scrollEnd(true);
}
export function goView(v: View) { if (!navigationReady()) return; captureDraft(); ui.view = v; if (v === "explore") ui.exQuery = ""; ui.sideOpen = false; emit(); requestAnimationFrame(() => { const s = el("scroller"); if (s) s.scrollTop = 0; }); }
export function backToChat() { ui.view = "chat"; emit(); focusInput(); }

/* ================= scrolling ================= */
let scrollPending = false;
export function scrollEnd(force?: boolean) {
  const s = el("scroller"); if (!s) return;
  const near = s.scrollHeight - s.scrollTop - s.clientHeight < 160;
  if (!force && !near && ui.busy) return; if (scrollPending) return; scrollPending = true;
  requestAnimationFrame(() => { s.scrollTop = s.scrollHeight; scrollPending = false; });
}

/* ================= prompts & API ================= */
export function systemPrompt(r: Resolved, c: Chat | null = chat()) {
  let s = "You are an assistant inside the user's personal multi-AI app. The user can switch between AI models at any point, so earlier assistant turns may come from other models — treat them as the conversation so far and continue naturally without commenting on the switch unless asked. Use Markdown when it helps.";
  if (r.prompt) s += `\n\n# Your role\n${r.prompt}`;
  const md = modeOf(c?.mode); if (md.prompt && md.id !== r.ref) s += `\n\n# Speciality for this chat: ${md.name} (${md.sector === "mine" ? "custom" : sectorOf(md.sector)[1]})\n${md.prompt}`;
  if (S().sysExtra.trim()) s += `\n\n# The user's standing instructions\n${S().sysExtra.trim()}`;
  return s;
}
type Part = { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } } | { type: "file"; file: { filename: string; file_data: string } };
type ApiMsg = { role: "system" | "user" | "assistant"; content: string | Part[] };
export function apiMessages(c: Chat, upto: number, model: string): ApiMsg[] {
  const info = MODEL_MAP.get(model); const out: ApiMsg[] = []; const msgs = c.messages.slice(0, upto);
  const lastUser = msgs.map(m => m.role).lastIndexOf("user");
  msgs.forEach((m, i) => {
    if (m.role === "user") {
      const parts: Part[] = [{ type: "text", text: m.content || "(see attachment)" }];
      for (const a of m.atts || []) {
        if (a.kind === "text") parts.push({ type: "text", text: `\n\n[File: ${a.name}]\n${a.data}` });
        else if (a.kind === "image") { if (!info || info.img !== false) parts.push({ type: "image_url", image_url: { url: a.data } }); else if (i === lastUser) parts.push({ type: "text", text: `[An image "${a.name}" was attached but this model can't view images.]` }); }
        else if (a.kind === "pdf") { if (isLocal(model)) { if (i === lastUser) parts.push({ type: "text", text: `[A PDF "${a.name}" was attached, but local models can't read PDFs. Paste the text instead.]` }); } else parts.push({ type: "file", file: { filename: a.name, file_data: a.data } }); }
      }
      out.push({ role: "user", content: parts.length === 1 ? (parts[0] as { text: string }).text : parts });
    } else if (m.role === "assistant" && !m.error && m.content) out.push({ role: "assistant", content: m.content });
    else if (m.role === "multi") { const it = m.items?.[m.chosen ?? 0]; if (it && !it.error && it.content) out.push({ role: "assistant", content: it.content }); }
  });
  return out;
}
let aborters: AbortController[] = [];
export const stopAll = () => aborters.forEach(a => a.abort());
type Target = Message | MultiItem;
/** web: search the internet first (OpenRouter's web plugin) — cloud models only; the fee comes out of the same plan key. */
async function stream(model: string, messages: ApiMsg[], target: Target, onUpdate: () => void, web = false) {
  const ac = new AbortController(); aborters.push(ac); const t0 = performance.now(); const local = isLocal(model);
  web = web && !local;
  if (web) { target.web = true; target.sources = []; if (messages[0]?.role === "system") messages = [{ ...messages[0], content: messages[0].content + "\n\n" + WEB_BRIEF }, ...messages.slice(1)]; }
  try {
    if (!local && S().offline) throw new Error("Offline mode is on. Pick a model under “On this device”, or turn offline mode off in Settings.");
    const cloud = (maxTokens: number) => fetch(API + "/chat/completions", { method: "POST", signal: ac.signal, headers: { Authorization: "Bearer " + (S().apiKey || S().trialKey || ""), "Content-Type": "application/json", "X-Title": "Perri" },
      body: JSON.stringify({ model, stream: true, usage: { include: true }, max_tokens: maxTokens, ...(MODEL_MAP.get(model)?.imgOut ? { modalities: ["image", "text"] } : {}), ...(web ? { plugins: [{ id: "web", max_results: 5 }] } : {}), messages }) });
    const errText = async (r: Response) => { try { const j = await r.json(); return j.error?.message || (typeof j.error === "string" ? j.error : "") || ""; } catch { return ""; } };
    const m = MODEL_MAP.get(model);
    const leftUsd = S().plan && ui.credits ? Math.max(0, ui.credits.left * USD_PER_CREDIT - (web ? 0.03 : 0)) : null; // only for plan keys (keeping room for the search fee)
    let res = local
      ? await fetch(localBase() + "/v1/chat/completions", { method: "POST", signal: ac.signal, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ model: model.slice(6), stream: true, messages }) })
      : await cloud(S().apiKey ? Math.max(MIN_REPLY, affordableMaxTokens({ pin: m?.pin || 0, pout: m?.pout || 0, maxOut: m?.maxOut, promptChars: JSON.stringify(messages).length, leftUsd })) : TRIAL_REPLY_TOKENS);
    let t = "";
    if (!res.ok && !local && (res.status === 402 || res.status === 403)) {
      t = await errText(res); const p = classifyPaymentError(t);
      if (p.kind === "afford" && p.tokens - 100 >= MIN_REPLY) { res = await cloud(p.tokens - 100); t = ""; } // the plan can pay for a shorter reply: ask for that
    }
    if (!res.ok) {
      t ||= await errText(res);
      if (local) throw new Error(res.status === 404 || /not found/i.test(t) ? `That model isn't installed on this computer. In Terminal run: ollama pull ${model.slice(6)}` : (t || `Your local AI returned an error (${res.status}).`));
      const p = res.status === 402 || res.status === 403 ? classifyPaymentError(t) : null;
      if (S().plan && p && /limit|afford|credits|balance|max_tokens/i.test(t)) {
        // "can't afford" while this plan still has real credits left = Perri's own OpenRouter balance is empty, not the customer's
        if (p.kind === "service" || (p.kind === "afford" && leftUsd != null && leftUsd > 0.02)) throw new Error("Perri's AI service is briefly unavailable — please try again in a few minutes. Your credits are safe.");
        if (p.kind === "afford") throw new Error("You're nearly out of credits this month — top up on Plans & credits, or wait for your renewal.");
        throw new Error("You've used all of this month's credits. They refresh on your next renewal — or top up on Plans & credits.");
      }
      if (S().plan && (res.status === 401 || res.status === 403)) { S().plan!.status = "halted"; save(); throw new Error("Your Perri plan isn't active right now — the payment may be pending or the plan was cancelled. Open Plans & credits to renew."); }
      throw new Error(res.status === 401 || res.status === 402 ? "Cloud AI isn't available on this device right now. Open Plans & credits to check your plan." : userMessage(res.status, t));
    }
    const reader = res.body!.getReader(), dec = new TextDecoder(); let buf = "";
    for (;;) {
      const { value, done } = await reader.read(); if (done) break; buf += dec.decode(value, { stream: true });
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
        if (!line.startsWith("data:")) continue; const data = line.slice(5).trim(); if (data === "[DONE]") continue;
        let j: { error?: { message?: string }; choices?: { delta?: { content?: string; images?: { image_url?: { url?: string } }[] }; message?: { images?: { image_url?: { url?: string } }[] } }[]; usage?: { cost?: number } };
        try { j = JSON.parse(data); } catch { continue; }
        if (j.error) throw new Error(j.error.message ? userMessage(0, j.error.message) : "The model returned an error.");
        const d = j.choices?.[0]?.delta?.content; if (d) { target.content += d; target.rev = (target.rev || 0) + 1; onUpdate(); }
        const found = web ? sourcesIn(j) : []; if (found.length) { target.sources = mergeSources(target.sources, found); target.rev = (target.rev || 0) + 1; onUpdate(); }
        for (const url of imagesIn(j)) { // a created picture (image models): keep it with the reply
          const atts = (target.atts ||= []); if (atts.some(a => a.data === url)) continue;
          atts.push({ kind: "image", name: `perri-image-${atts.length + 1}.${/^data:image\/jpe?g/.test(url) ? "jpg" : "png"}`, data: url }); target.rev = (target.rev || 0) + 1; onUpdate();
        }
        if (j.usage?.cost != null) target.cost = +j.usage.cost;
      }
    }
    if (!target.content && !target.atts?.length) target.content = "_No reply came back. Try again or pick another AI._";
  } catch (e) {
    const err = e as Error;
    if (err.name === "AbortError") target.content += target.content ? "\n\n_Stopped._" : "_Stopped._";
    else {
      target.error = true; const net = e instanceof TypeError || /failed to fetch|network/i.test(err.message || "");
      target.content = net ? (local ? `Couldn't reach your local AI at ${localBase()}. Open the Ollama app (or LM Studio's server) and try again. First time? Open Settings → Local AI → setup guide.` : "Couldn't reach Perri's AI service. Check your internet connection and try again.") : (err.message || "Something went wrong.");
    }
  } finally {
    target.streaming = false; target.ms = Math.round(performance.now() - t0); target.rev = (target.rev || 0) + 1;
    if (target.cost) addSpend(target.cost);
    aborters = aborters.filter(a => a !== ac);
  }
}
const liveUpdater = () => { let raf = 0; return () => { if (raf) return; raf = requestAnimationFrame(() => { raf = 0; emit(); scrollEnd(); }); }; };

/* ================= sending ================= */
/* ---------- videos (server/videos.ts renders them with Wan 3.0, paid from the plan's credits) ---------- */
const findVideoMsg = (chatId: string, at: number) => { const c = S().chats.find(x => x.id === chatId); const m = c?.messages[at]; return c && m?.video ? { c, m, v: m.video } : null; };
const polling = new Set<string>();
/** Update a video's settings while it's still a draft (length, quality, shape, prompt). */
export function setVideo(chatId: string, at: number, patch: Partial<{ prompt: string; duration: number; resolution: string; aspectRatio: string }>) {
  const f = findVideoMsg(chatId, at); if (!f || f.v.status !== "draft") return;
  Object.assign(f.v, patch); f.m.rev = (f.m.rev || 0) + 1; save(); emit();
}
/** Start rendering (the server checks the credits first), then follow it until the file is here. */
export async function createVideo(chatId: string, at: number) {
  const f = findVideoMsg(chatId, at); if (!f || (f.v.status !== "draft" && f.v.status !== "failed")) return;
  const { prompt, duration, resolution, aspectRatio } = f.v;
  f.v.status = "pending"; f.v.error = undefined; f.m.rev = (f.m.rev || 0) + 1; save(); emit();
  try {
    const r = await api<{ jobId: string; status: string }>("/api/video", { prompt, duration, resolution, aspectRatio });
    f.v.jobId = r.jobId; save(); emit();
    void followVideo(chatId, at);
  } catch (e) { f.v.status = "draft"; f.m.rev = (f.m.rev || 0) + 1; save(); emit(); toast((e as Error).message); }
}
/** Ask every 10 s until it's done; then download the MP4 into this browser. */
export async function followVideo(chatId: string, at: number) {
  const id = findVideoMsg(chatId, at)?.v.jobId; if (!id || polling.has(id)) return;
  polling.add(id);
  const bump = () => { const f = findVideoMsg(chatId, at); if (f) { f.m.rev = (f.m.rev || 0) + 1; save(); emit(); } };
  try {
    for (let tries = 0; tries < 90; tries++) { // up to ~15 minutes
      const r = await api<{ status: string; ready: boolean; cost?: number; error?: string }>(`/api/video/${encodeURIComponent(id)}`).catch(() => null);
      const f = findVideoMsg(chatId, at); if (!f || f.v.jobId !== id) return; // chat or reply gone (looked up fresh each time: sync may replace it)
      if (r) {
        if (r.ready) { if (r.cost != null) { f.v.cost = r.cost; f.m.cost = (f.m.cost || 0) + r.cost; } await fetchVideo(chatId, at); refreshCredits(); toast("Your video is ready"); return; }
        if (r.status === "failed" || r.status === "cancelled" || r.status === "expired") { f.v.status = "failed"; f.v.error = r.error || "The video couldn't be made. You weren't charged."; return; }
        const st = r.status === "in_progress" ? "in_progress" : "pending"; if (f.v.status !== st) { f.v.status = st; bump(); }
      }
      await new Promise(res => setTimeout(res, 10_000));
    }
  } finally { polling.delete(id); bump(); }
}
/** Download the finished file into this browser's video store. */
export async function fetchVideo(chatId: string, at: number) {
  const f = findVideoMsg(chatId, at); const id = f?.v.jobId; if (!f || !id) return false;
  try {
    const r = await fetch(`/api/video/${encodeURIComponent(id)}/content`, { credentials: "same-origin" });
    if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error((j as { error?: string }).error || "Couldn't download the video."); }
    await putVideo(id, await r.blob());
    f.v.status = "completed"; f.m.rev = (f.m.rev || 0) + 1; save(); emit(); return true;
  } catch (e) { toast((e as Error).message); return false; }
}
/** After a reload: keep following videos that were still rendering. */
export function resumeVideos() {
  for (const c of S().chats) c.messages.forEach((m, i) => { if (m.video?.jobId && (m.video.status === "pending" || m.video.status === "in_progress")) void followVideo(c.id, i); });
}

/** The message we last showed an image/video hint for — sending it again goes ahead as typed. */
let mediaHintFor = "";
/** The newest model that can create images, Google's first (Nano Banana). */
function imageModel() {
  const can = MODELS.filter(m => m.imgOut && !m.id.includes(":") && !m.id.startsWith("openrouter/"));
  return can.filter(m => m.id.startsWith("google/")).sort((a, b) => b.created - a.created)[0] || can.sort((a, b) => b.created - a.created)[0];
}
export async function send() {
  const text = ui.input.trim(); if (ui.busy) return;
  if (!text && !ui.pendingAtts.length) return;
  let c = chat(); if (!c) { newChat(); c = chat()!; }
  const targets = ui.compareSet.length > 1 ? ui.compareSet.slice() : ui.mentionTarget ? [ui.mentionTarget] : [c.bot];
  if (targets.some(t => !resolve(t).model)) { toast(S().offline ? "Offline mode: choose a model under “On this device”." : "Choose an available AI model first."); openPicker("switch"); return; }
  const cloud = targets.filter(t => !isLocal(resolve(t).model));
  if (cloud.length && S().offline) { toast("Offline mode is on — pick a model under “On this device”."); openPicker("switch"); return; }
  // cloud models come only with a plan (its capped key is stored in S().apiKey automatically)
  // signed out: sign in first — an existing plan then comes back with the account (and the message is sent)
  const canSignIn = !!(ui.billing?.auth?.google || ui.billing?.auth?.email);
  if (cloud.length && !S().apiKey && !ui.account.user && canSignIn) { ui.dlg.login = { resume: "send" }; emit(); return; }
  if (cloud.length && !S().apiKey && !trialMode()) { goView("plans"); toast(LOCAL.length ? "Choose a plan to use cloud models — or pick a free local model." : "Choose a plan to use cloud models — or set up free local AI in Settings."); return; }
  if (ui.pendingAtts.some(a => a.kind === "image") && targets.some(t => MODEL_MAP.get(resolve(t).model)?.img === false)) { toast("Choose a model with image support for this attachment."); return; }
  // asking a text-only model to create a picture: offer an image model first (pressing Send again sends anyway)
  const wants = mediaRequest(text);
  if (wants === "image" && targets.length === 1 && !isLocal(resolve(targets[0]).model) && !MODEL_MAP.get(resolve(targets[0]).model)?.imgOut && mediaHintFor !== text) {
    const pick = imageModel(); mediaHintFor = text;
    if (pick) { toast(`${resolve(targets[0]).name} can't create images — switch to ${pick.name}?`, { label: "Switch", fn: () => { setChatBot(pick.id); void send(); } }); return; }
  }
  // videos: Claude Opus 5.5 plans the shot, then Perri renders it — with any other model, offer to switch
  const videoTurn = wants === "video" && targets.length === 1 && resolve(targets[0]).model === VIDEO_WRITER;
  if (wants === "video" && !videoTurn && mediaHintFor !== text) {
    mediaHintFor = text;
    if (MODEL_MAP.has(VIDEO_WRITER) && targets.length === 1) { toast(`Video creation works with Claude Opus 5.5 — switch?`, { label: "Switch", fn: () => { setChatBot(VIDEO_WRITER); void send(); } }); return; }
  }
  if (cloud.length && !S().apiKey && !(await spendTrial(cloud.map(t => resolve(t).model)))) return; // free trial: trial models only, counted on the server
  if (ui.editingMessage?.chatId === c.id) { c.messages = c.messages.slice(0, ui.editingMessage.index); ui.editingMessage = null; }
  const userMsg: Message = { role: "user", content: text, atts: ui.pendingAtts.slice() };
  if (ui.compareSet.length > 1 || (ui.mentionTarget && ui.mentionTarget !== c.bot)) userMsg.to = targets;
  c.messages.push(userMsg);
  if (c.title === "New chat") c.title = (text || ui.pendingAtts[0]?.name || "Attachment").slice(0, 70);
  ui.input = ""; ui.pendingAtts = []; ui.mentionTarget = null; ui.mention.open = false; c.draft = ""; c.draftAtts = [];
  c.updated = Date.now(); S().chats = [c, ...S().chats.filter(x => x !== c)];
  targets.forEach(touchRecent); if (targets.length === 1) S().lastBot = c.bot;
  await runTargets(c, c.messages.length, targets, videoTurn);
}
async function runTargets(c: Chat, upto: number, targets: string[], videoTurn = false) {
  ui.busy = true; emit();
  const web = !!S().apiKey && wantsWeb(c.messages[upto - 1]?.content || ""); // searches only when the message needs fresh information (each search costs credits; not on the free trial)
  if (targets.length === 1) {
    const r = resolve(targets[0]);
    const m: Message = { role: "assistant", bot: r.ref, model: r.model, mode: c.mode, content: "", streaming: true, rev: 0 };
    c.messages.splice(upto, 0, m); emit(); scrollEnd(true);
    await stream(r.model, [{ role: "system", content: systemPrompt(r, c) + (videoTurn ? "\n\n" + VIDEO_BRIEF : "") }, ...apiMessages(c, upto, r.model)], m, liveUpdater(), web && !videoTurn);
    if (videoTurn && !m.error && m.content) { const p = parseVideoPlan(m.content); m.video = { status: "draft", prompt: p.prompt, duration: p.duration || 5, resolution: "480p", aspectRatio: p.aspectRatio || "16:9" }; }
  } else {
    const g: Message = { role: "multi", content: "", chosen: 0, rev: 0, items: targets.map(t => { const r = resolve(t); return { bot: r.ref, model: r.model, content: "", streaming: true, rev: 0 }; }) };
    c.messages.splice(upto, 0, g); emit(); scrollEnd(true);
    const tick = liveUpdater();
    await Promise.all(g.items!.map(it => { const r = resolve(it.bot); return stream(r.model, [{ role: "system", content: systemPrompt(r, c) }, ...apiMessages(c, upto, r.model)], it, () => { g.rev = (g.rev || 0) + 1; tick(); }, web); }));
    g.rev = (g.rev || 0) + 1; ui.compareSet = [];
  }
  ui.busy = false; c.updated = Date.now(); save(); emit(); if (S().plan) refreshCredits();
}
const snap = (m: Message): Version => ({ bot: m.bot || "", model: m.model || "", mode: m.mode, content: m.content, cost: m.cost, error: !!m.error, ms: m.ms });
export async function retryWith(i: number, ref?: string) {
  const c = chat(); if (!c || ui.busy) return; const m = c.messages[i]; if (!m || m.role !== "assistant") return;
  const r = resolve(ref || m.bot);
  if (!isLocal(r.model) && !S().apiKey && !(await spendTrial([r.model]))) return;
  if (!m.versions) { m.versions = [snap(m)]; m.vi = 0; }
  const web = !!S().apiKey && (!!m.web || wantsWeb(c.messages[i - 1]?.content || ""));
  Object.assign(m, { bot: r.ref, model: r.model, mode: c.mode, content: "", cost: 0, error: false, streaming: true, rev: (m.rev || 0) + 1, web: false, sources: undefined });
  ui.busy = true; emit();
  await stream(r.model, [{ role: "system", content: systemPrompt(r, c) }, ...apiMessages(c, i, r.model)], m, liveUpdater(), web);
  m.versions.push(snap(m)); m.vi = m.versions.length - 1; touchRecent(r.ref);
  ui.busy = false; c.updated = Date.now(); save(); emit();
}
export function showVersion(i: number, d: number) {
  const c = chat(); if (!c || ui.busy) return; const m = c.messages[i]; if (!m?.versions) return;
  m.vi = Math.max(0, Math.min(m.versions.length - 1, (m.vi || 0) + d)); Object.assign(m, m.versions[m.vi]); m.rev = (m.rev || 0) + 1;
  c.bot = m.bot || c.bot; save(); emit();
}
export async function secondOpinion(i: number) {
  const c = chat(); if (!c || ui.busy) return; const cp = counterpart(c.messages[i]?.bot); if (!cp) return;
  c.bot = cp; touchRecent(cp); await retryWith(i, cp); toast("Compare with ‹ › — both answers are kept");
}
export function chooseItem(i: number, j: number) {
  const c = chat(); const m = c?.messages[i]; if (!c || !m?.items || ui.busy) return;
  m.chosen = j; m.rev = (m.rev || 0) + 1; c.bot = m.items[j].bot; touchRecent(c.bot); save(); emit(); toast(`Continuing with ${resolve(c.bot).name}`);
}
export function editMessage(i: number) {
  const c = chat(); if (!c || ui.busy) return; captureDraft();
  const m = c.messages[i]; ui.editingMessage = { chatId: c.id, index: i }; ui.input = m.content; ui.pendingAtts = (m.atts || []).slice(); emit(); focusInput();
}
export function cancelEdit() { restoreDraft(); emit(); }

/* ================= skills ================= */
export function saveSkill(id: string | null, data: Omit<Skill, "id">) {
  let sid = id; if (sid) Object.assign(S().skills.find(x => x.id === sid)!, data); else { sid = "skill_" + uid(); S().skills.push({ id: sid, ...data }); }
  ui.dlg.skill = undefined; setMode(sid); save(); toast(`${data.name} saved — works on every model`);
}
export async function deleteSkill(id: string) {
  const k = S().skills.find(x => x.id === id); if (!k || !(await confirmAsk({ title: `Delete ${k.name}?`, ok: "Delete", danger: true }))) return;
  S().skills = S().skills.filter(x => x.id !== id); S().chats.forEach(c => { if (c.mode === id) c.mode = "general"; }); if (S().lastMode === id) S().lastMode = "general";
  ui.dlg.skill = undefined; save(); emit();
}
export function exportSkill(id: string) { const k = S().skills.find(x => x.id === id); if (!k) return; download(skillFileName(k), skillToMd(k), "text/markdown"); toast("Skill exported — it also works as a Claude skill file"); }
export function setMode(id: string) {
  if (!navigationReady()) return; let c = chat(); if (!c) { newChat(); c = chat()!; }
  c.mode = id; S().lastMode = id; save(); emit();
  const m = modeOf(id), best = m.best ? newestOf(m.best) : null, curLab = labOf(resolve(c.bot).model);
  if (best && curLab !== m.best && !S().offline) toast(`${m.name} is on`, { label: `Use ${best.name}`, fn: () => setChatBot(best.id) });
  else toast(`${m.icon} ${m.name} is on`);
  focusInput();
}

/* ================= pickers ================= */
export function openPicker(mode: PickMode, retry?: number) {
  if (!navigationReady()) return;
  const sel = mode === "compare" ? [...new Set((ui.compareSet.length ? ui.compareSet : [chat()?.bot].filter((x): x is string => !!x)).map(r => resolve(r).model).filter(id => MODEL_MAP.has(id)))].slice(0, 3) : [];
  ui.dlg.pick = { mode, sel, retry: retry ?? null, q: "" }; emit();
}
export function pickRef(ref: string) {
  const p = ui.dlg.pick; if (!p) return;
  if (p.mode === "compare") {
    if (p.sel.includes(ref)) p.sel = p.sel.filter(x => x !== ref); else if (p.sel.length < 3) p.sel = [...p.sel, ref]; else toast("Up to 3 at a time");
    emit(); return;
  }
  ui.dlg.pick = undefined; emit();
  if (p.mode === "retry" && p.retry != null) { retryWith(p.retry, ref); return; }
  if (ui.view === "explore") { newChat(ref); touchRecent(ref); return; }
  setChatBot(ref);
}
export function confirmCompare() { const p = ui.dlg.pick; if (!p) return; ui.compareSet = p.sel.slice(0, 3); ui.dlg.pick = undefined; emit(); focusInput(); }
export function toggleCompare() { if (ui.view !== "chat") ui.view = "chat"; if (ui.compareSet.length > 1) { ui.compareSet = []; emit(); } else openPicker("compare"); }

/* ================= ✦ describe the task → right AI + skill ================= */
export async function routeTask() {
  const task = ui.input.trim();
  if (!task) { toast("Describe your task first, then tap ✦"); focusInput(); return; }
  ui.route = { state: "load", rec: null }; emit();
  const cands = routeCandidates();
  const skills = [...MODES.map(m => modeOf(m.id)), ...S().skills.map(k => modeOf(k.id))];
  let rec: { model: string; mode: string; alt?: string; why: string } | null = null;
  try {
    if (S().offline || !S().apiKey) throw 0; // offline: built-in rules, nothing leaves the device
    const model = cheapModel(); if (!model || !cands.length) throw 0;
    const sys = `You route a user's task to the best AI model and the best skill. Pick ONE model id and ONE skill id from the lists. Prefer quality, but choose a cheaper model when the task is simple. Reply with only JSON: {"model":"<id>","skill":"<id>","alt":"<a different model id worth trying for a second perspective>","why":"<one short sentence a non-technical person understands>"}\n\nModels:\n`
      + cands.map(m => `- ${m.id} (${m.name}) — strengths: ${LAB_STRENGTH[labOf(m.id)] || "general"}; price ${price(m.pin)}/${price(m.pout)} per 1M tokens`).join("\n")
      + `\n\nSkills:\n` + skills.map(m => `- ${m.id}: ${m.name} — ${m.desc}`).join("\n");
    const res = await fetch(API + "/chat/completions", { method: "POST", headers: { Authorization: "Bearer " + S().apiKey, "Content-Type": "application/json", "X-Title": "Perri" },
      body: JSON.stringify({ model, usage: { include: true }, messages: [{ role: "system", content: sys }, { role: "user", content: task.slice(0, 4000) }] }) });
    if (!res.ok) throw 0; const j = await res.json(); if (j.usage?.cost) addSpend(+j.usage.cost);
    const raw = String(j.choices?.[0]?.message?.content || ""); const o = JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1));
    if (MODEL_MAP.has(o.model) && skills.some(m => m.id === o.skill)) rec = { model: o.model, mode: o.skill, alt: o.alt, why: String(o.why || "").slice(0, 200) };
  } catch { /* fall through to rules */ }
  if (!rec) { const h = heuristicRoute(task); if (h.model) rec = { model: h.model, mode: h.mode, why: h.why, alt: cands.find(m => labOf(m.id) !== labOf(h.model))?.id }; }
  if (!rec) { ui.route = { state: "hide", rec: null }; emit(); toast("Models are still loading — try again in a moment"); return; }
  ui.route = { state: "show", rec }; emit();
}
export function applyRoute(action: "use" | "alt" | "apply" | "close") {
  const rec = ui.route.rec; if (action === "close" || !rec) { ui.route = { state: "hide", rec: null }; emit(); return; }
  const c = chat(); const model = action === "alt" && rec.alt ? rec.alt : rec.model;
  if (c) { c.bot = model; c.mode = rec.mode; } S().lastMode = rec.mode; touchRecent(model); ui.route = { state: "hide", rec: null }; save(); emit();
  if (action === "apply") { toast(`Switched to ${resolve(model).name} + ${modeOf(rec.mode).name}`); focusInput(); return; }
  send();
}

/* ================= mentions ================= */
export function mentionCandidates(q: string) {
  q = q.toLowerCase(); const out: { ref: string; handle: string }[] = [];
  Object.entries({ gpt: "openai", claude: "anthropic", gemini: "google", grok: "x-ai", deepseek: "deepseek", perplexity: "perplexity" }).forEach(([h, lab]) => {
    const m = newestOf(lab);
    if (m && (!q || h.startsWith(q) || m.name.toLowerCase().includes(q))) out.push({ ref: m.id, handle: h });
  });
  LOCAL.forEach(m => { const h = handleOf(m.name); if (!q || h.includes(q)) out.push({ ref: m.id, handle: h }); });
  if (q.length >= 2) MODELS.filter(m => !m.id.includes(":") && (m.id + " " + m.name).toLowerCase().includes(q) && !out.some(o => o.ref === m.id)).sort((a, b) => b.created - a.created).slice(0, 6).forEach(m => out.push({ ref: m.id, handle: handleOf(m.name) }));
  return out.slice(0, 9);
}
export function checkMention(t: HTMLTextAreaElement) {
  const mm = t.value.slice(0, t.selectionStart).match(/(^|\s)@([\w.-]*)$/);
  if (!mm) { ui.mention.open = false; return; }
  const opts = mentionCandidates(mm[2]); ui.mention = { open: opts.length > 0, opts, idx: 0 };
}
export function pickMention(i: number) {
  const o = ui.mention.opts[i]; const t = el<HTMLTextAreaElement>("input"); if (!o || !t) return; const pos = t.selectionStart;
  const before = t.value.slice(0, pos).replace(/(^|\s)@[\w.-]*$/, "$1"), after = t.value.slice(pos);
  ui.input = (before + after).replace(/^\s+/, ""); ui.mentionTarget = o.ref; ui.compareSet = []; ui.mention.open = false; captureDraft(); emit();
  requestAnimationFrame(() => { t.focus(); t.setSelectionRange(before.length, before.length); });
}

/* ================= attachments ================= */
const asDataURL = (f: File) => new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = rej; r.readAsDataURL(f); });
/** A picture (file or data URL) as a JPEG no larger than 1600px. */
export async function shrinkImage(f: File | string) {
  const url = typeof f === "string" ? f : await asDataURL(f);
  return new Promise<string>(res => { const img = new Image(); img.onload = () => {
    const k = Math.min(1, 1600 / Math.max(img.width, img.height)); const cv = document.createElement("canvas"); cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k);
    cv.getContext("2d")!.drawImage(img, 0, 0, cv.width, cv.height); res(cv.toDataURL("image/jpeg", .85)); }; img.onerror = () => res(url); img.src = url; });
}
export async function addFiles(files: File[]) {
  const target = chat()?.id; const added: Attachment[] = [];
  for (const f of files) {
    try {
      if (f.size > 20e6) { toast(`${f.name} is over 20 MB`); continue; }
      if (f.type.startsWith("image/")) added.push({ kind: "image", name: f.name || "image.jpg", data: await shrinkImage(f) });
      else if (f.type === "application/pdf" || /\.pdf$/i.test(f.name)) { if (f.size > 12e6) { toast(`${f.name} is over 12 MB`); continue; } added.push({ kind: "pdf", name: f.name, data: await asDataURL(f) }); }
      else { if (f.size > 2e6) { toast(`${f.name} is too large for a text file`); continue; } added.push({ kind: "text", name: f.name, data: await f.text() }); }
    } catch { toast(`Couldn't read ${f.name}`); }
  }
  const c = S().chats.find(x => x.id === target); if (!c) return;
  if (S().current === target) { ui.pendingAtts.push(...added); captureDraft(); emit(); focusInput(); }
  else { c.draftAtts = [...(c.draftAtts || []), ...added]; save(); emit(); toast("Files added to the original chat draft."); }
}

/* ================= chat menu ================= */
export function chatMenuAction(a: string) {
  const id = ui.ctx?.chatId; ui.ctx = null; const c = S().chats.find(x => x.id === id); emit(); if (!c) return;
  if (a === "pin") { c.pinned = !c.pinned; save(); emit(); toast(c.pinned ? "Pinned" : "Unpinned"); }
  if (a === "rename") void ask({ title: "Rename chat", ok: "Rename", input: { label: "Chat name", value: c.title } }).then(t => { if (t) { c.title = t.slice(0, 80); save(); emit(); } });
  if (a === "export") {
    const md = `# ${c.title}\n\n` + c.messages.map(m => m.role === "user" ? `**You:** ${m.content}` : m.role === "assistant" ? `**${resolve(m.bot).name}:**\n\n${m.content}` : m.role === "multi" ? (m.items || []).map(it => `**${resolve(it.bot).name}:**\n\n${it.content}`).join("\n\n---\n\n") : `_${m.content}_`).join("\n\n");
    download((c.title.replace(/[^\w\- ]+/g, "").slice(0, 50) || "chat") + ".md", md, "text/markdown");
  }
  if (a === "delete") {
    const idx = S().chats.indexOf(c); S().chats.splice(idx, 1); const wasCur = S().current === c.id;
    if (wasCur) S().current = S().chats.find(x => x.messages.length)?.id || null; save();
    if (!chat()) newChat(); else { restoreDraft(); emit(); }
    toast("Chat deleted", { label: "Undo", fn: () => { S().chats.splice(idx, 0, c); if (wasCur) { S().current = c.id; restoreDraft(); } save(); emit(); } });
  }
}

/* ================= settings, local AI, backup ================= */
export function openSettings() { ui.dlg.settings = true; ui.sideOpen = false; emit(); }
export function saveSettings(sysExtra: string, voiceLang: string) {
  S().sysExtra = sysExtra; S().voiceLang = voiceLang; save(); ui.dlg.settings = undefined; emit(); toast("Settings saved");
}
export async function testLocal(url: string) {
  S().localOn = true; S().localUrl = url; const st = await loadLocal(); save(); emit();
  toast(st === "ready" ? `Local AI connected — ${LOCAL.length} model${LOCAL.length > 1 ? "s" : ""}` : st === "empty" ? "Connected, but no models installed yet" : "Couldn't reach your local AI");
  return st;
}
export async function setLocalOn(on: boolean, url: string) { S().localOn = on; S().localUrl = url; if (!on) S().offline = false; await loadLocal(); save(); emit(); }
export async function setOffline(on: boolean, url: string) {
  if (on) {
    if (!S().localOn) { S().localOn = true; S().localUrl = url; await loadLocal(); }
    if (!LOCAL.length) { toast("Connect a local model first — see the setup guide"); emit(); return false; }
    S().offline = true; const c = chat(); if (c && !isLocal(resolve(c.bot).model)) c.bot = LOCAL[0].id; S().lastBot = LOCAL[0].id; ui.compareSet = [];
    toast("Offline mode on — everything stays on this computer");
  } else { S().offline = false; toast("Offline mode off"); }
  save(); emit(); return true;
}
export function startLocalChat(alsoOffline: boolean) {
  const first = LOCAL[0]?.id; if (!first) return;
  if (alsoOffline) { S().offline = true; toast("Offline mode on — everything stays on this computer"); }
  const c = chat(); if (c && !c.messages.length) c.bot = first; else newChat(first);
  S().lastBot = first; ui.dlg.guide = undefined; ui.dlg.settings = undefined; save(); emit();
}
export function backup() { download(`perri-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify({ ...S(), apiKey: "", plan: null }), "application/json"); toast("Backup downloaded (your plan isn't included — it comes back when you sign in)"); }
export async function restore(f: File) {
  try {
    const d: unknown = JSON.parse(await f.text()); if (!validBackup(d)) throw 0;
    if (!(await confirmAsk({ title: "Restore this backup?", message: "It replaces every chat and setting in this browser.", ok: "Replace", danger: true }))) return;
    const key = S().apiKey, plan = S().plan; store.S = Object.assign(blank(), cleanBackup(d), { apiKey: key, plan }); save(); ui.dlg.settings = undefined;
    if (!chat()) newChat(); else { restoreDraft(); emit(); } applyTheme(); toast("Backup restored");
  } catch { toast("That file isn't a Perri backup"); }
}
export async function wipe() {
  if (!(await confirmAsk({ title: "Delete all data?", ok: "Delete everything", danger: true,
    message: ui.account.user ? "This deletes all chats and settings from this browser and from your synced account. It can't be undone." : "This deletes all chats and settings from this browser. It can't be undone." }))) return;
  store.S = blank(); await kvSet("state", store.S); ui.dlg.settings = undefined; newChat(); applyTheme(); toast("All data deleted"); }

/** Signing out: this account's chats and settings leave the browser (they're kept in the account). Appearance stays. */
export async function clearLocalData() {
  const { theme, palette } = S();
  store.S = Object.assign(blank(), { theme, palette });
  await kvSet("state", store.S); await kvSet("sync", null); await clearVideos();
  ui.view = "chat"; ui.sideOpen = false; newChat(); applyTheme(); emit();
}

/* ================= share ================= */
export const SITE_URL = "https://perri.in/";
export function shareApp() {
  const url = /^https?:/.test(location.protocol) && !/^(localhost|127\.)/.test(location.hostname) ? location.origin + location.pathname.replace(/index\.html$/, "") : SITE_URL;
  const text = "Try Perri — ChatGPT, Claude, Gemini and free offline AI (Llama, Qwen) in one app. Compare answers and get a second opinion in one tap.";
  const nav = navigator as Navigator & { share?: (d: ShareData) => Promise<void> };
  if (nav.share && /Android|iPhone|iPad/i.test(navigator.userAgent)) nav.share({ title: "Perri", text, url }).catch(() => undefined);
  else window.open("https://wa.me/?text=" + encodeURIComponent(text + "\n" + url), "_blank", "noopener");
}

/* ================= voice & read aloud ================= */
type SR = { lang: string; interimResults: boolean; continuous: boolean; start(): void; stop(): void; onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null; onerror: ((e: { error: string }) => void) | null; onend: (() => void) | null };
const SRCtor = (window as unknown as { SpeechRecognition?: new () => SR; webkitSpeechRecognition?: new () => SR }).SpeechRecognition || (window as unknown as { webkitSpeechRecognition?: new () => SR }).webkitSpeechRecognition;
export const canDictate = !!SRCtor;
let rec: SR | null = null;
export function toggleDictation() {
  if (rec) { rec.stop(); return; } if (!SRCtor) return;
  rec = new SRCtor(); rec.lang = S().voiceLang || "en-IN"; rec.interimResults = true; rec.continuous = true;
  const base = ui.input ? ui.input.replace(/\s*$/, " ") : "";
  rec.onresult = ev => { let t = ""; for (const r of Array.from(ev.results)) t += r[0].transcript; ui.input = base + t; captureDraft(); emit(); };
  rec.onerror = ev => { if (ev.error === "not-allowed") toast("Allow microphone access to dictate"); };
  rec.onend = () => { rec = null; ui.rec = false; emit(); focusInput(); };
  rec.start(); ui.rec = true; emit(); toast("Listening… tap the mic again to stop");
}
export function speak(text: string, i: number) {
  speechSynthesis.cancel(); if (ui.speaking === i) { ui.speaking = null; return; }
  const plain = text.replace(/```[\s\S]*?```/g, " (code) ").replace(/[*_#>`|-]+/g, " ").replace(/\[(.*?)\]\(.*?\)/g, "$1");
  const u = new SpeechSynthesisUtterance(plain); u.lang = /[\u0900-\u097f]/.test(plain) ? "hi-IN" : (S().voiceLang === "hi-IN" ? "en-IN" : S().voiceLang || "en-IN");
  u.onend = () => { ui.speaking = null; }; ui.speaking = i; speechSynthesis.speak(u);
}

export const usesBest = (id: string) => MODES.find(m => m.id === id)?.best;
export const chatList = () => S().chats;
export const isCompareRef = (ref: string) => ui.compareSet.includes(ref);
export { price };

/* ================= catalogue refresh & startup ================= */
import { loadModels, setCachedModels } from "./catalog";
import { kvGet } from "./state";
import type { AppState, Model } from "../types";
export async function refreshCatalog() {
  await loadModels();
  const c = chat(); if (c && !c.bot && MODELS.length) { c.bot = defaultModel(); S().lastBot = c.bot; save(); }
  emit();
}
export function flushState() { captureDraft(); kvSet("state", S()); }
export async function boot() {
  startReveal();
  const saved = await kvGet<AppState>("state");
  if (saved && Array.isArray(saved.chats)) {
    store.S = Object.assign(blank(), saved);
    if (!store.S.plan) store.S.apiKey = ""; // only plan keys are used now; drop any key typed in older versions
    store.S.chats.forEach(c => { c.draftAtts = c.draftAtts || []; c.draft = c.draft || ""; c.messages.forEach(m => { delete m.streaming; }); });
  }
  applyTheme();
  const cached = await kvGet<{ list: Model[] }>("models"); if (cached?.list) setCachedModels(cached.list);
  if (!chat()) { const first = S().chats[0]; if (first) S().current = first.id; else newChat(); }
  restoreDraft();
  const q = new URLSearchParams(location.search), ref = (q.get("ref") || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 12);
  // Perri is video-first: the app opens on Video (a reminder email's link opens Plans)
  if (q.has("plans")) ui.view = "plans"; else { ui.view = "create"; S().createTab = "video"; }
  if (ref) rememberRef(ref); // invite link: counted when they sign up
  if (q.has("plans") || q.has("ref") || q.has("start")) history.replaceState(null, "", location.pathname + location.hash);
  if ((ref || q.has("start")) && !appVisible()) ui.dlg.login = {}; // invite or "Open Perri" link while signed out: straight to sign-in (the window mentions the invite)
  emit();
  loadBilling(); loadAccount(); setTimeout(() => { resumeVideos(); resumeCreations(); }, 3000); if (S().plan) { refreshPlanStatus(); refreshCredits(); }
  if (S().localOn) await loadLocal();
  if (!S().offline) await loadModels();
  // Keep saved choices: an unavailable catalogue or a closed Ollama must not erase them.
  S().chats.forEach(c => { if (c.bot && !c.bot.startsWith("bot_") && !isLocal(c.bot) && MODELS.length && !MODEL_MAP.has(c.bot)) c.bot = defaultModel(); });
  // bots are no longer offered: a new chat always starts on a real model (old chats with a bot still work)
  if (!S().lastBot || S().lastBot.startsWith("bot_") || (!isLocal(S().lastBot) && !MODEL_MAP.has(S().lastBot))) S().lastBot = defaultModel();
  const c = chat(); if (c && !c.messages.length && (!c.bot || c.bot.startsWith("bot_") || (!isLocal(c.bot) && !MODEL_MAP.has(c.bot)))) c.bot = S().lastBot;
  save(); emit();
}
