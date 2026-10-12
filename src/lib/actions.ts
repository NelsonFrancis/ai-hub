/* All app behaviour. Components call these; each mutates state then emit()s. */
import type { Attachment, Chat, Message, MultiItem, Resolved, Version, Skill } from "../types";
import { PALETTES, MODES } from "../data";
import { store, ui, emit, chat, uid, toast, save, kvSet, el, focusInput, addSpend, blank, download, type PickMode, type View } from "./state";
import { API, MODEL_MAP, MODELS, LOCAL, labOf, resolve, defaultModel, newestOf, modeOf, sectorOf, isLocal, localBase, cheapModel, counterpart, routeCandidates, heuristicRoute, LAB_STRENGTH, price, loadLocal, handleOf } from "./catalog";
import { cleanBackup, validBackup, parseSkill, skillToMd, skillFileName } from "./content";
import { loadBilling, refreshCredits, refreshPlanStatus } from "./billing";
import { loadAccount } from "./account";

const S = () => store.S;

/* ================= theme ================= */
export function applyTheme() {
  const dark = S().theme === "dark" || (S().theme === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
  const p = PALETTES.find(x => x.id === S().palette) || PALETTES[0];
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  document.documentElement.dataset.palette = p.id;
  const meta = document.getElementById("themeColor") as HTMLMetaElement | null; if (meta) meta.content = p[dark ? "dark" : "light"][0];
}
export function selectPalette(id: string) { if (!PALETTES.some(p => p.id === id)) return; S().palette = id; applyTheme(); save(); emit(); }
export function setTheme(t: "system" | "light" | "dark") { S().theme = t; applyTheme(); save(); emit(); }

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
  if (S().useMem && S().memory.length) s += `\n\n# What the user wants every assistant to remember\n` + S().memory.map(m => `- ${m.text}`).join("\n");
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
async function stream(model: string, messages: ApiMsg[], target: Target, onUpdate: () => void) {
  const ac = new AbortController(); aborters.push(ac); const t0 = performance.now(); const local = isLocal(model);
  try {
    if (!local && S().offline) throw new Error("Offline mode is on. Pick a model under “On this device”, or turn offline mode off in Settings.");
    const res = local
      ? await fetch(localBase() + "/v1/chat/completions", { method: "POST", signal: ac.signal, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ model: model.slice(6), stream: true, messages }) })
      : await fetch(API + "/chat/completions", { method: "POST", signal: ac.signal, headers: { Authorization: "Bearer " + S().apiKey, "Content-Type": "application/json", "X-Title": "AI Hub" }, body: JSON.stringify({ model, stream: true, usage: { include: true }, messages }) });
    if (!res.ok) {
      let t = ""; try { const j = await res.json(); t = j.error?.message || (typeof j.error === "string" ? j.error : "") || ""; } catch { /* no body */ }
      if (local) throw new Error(res.status === 404 || /not found/i.test(t) ? `That model isn't installed on this computer. In Terminal run: ollama pull ${model.slice(6)}` : (t || `Your local AI returned an error (${res.status}).`));
      if (S().plan && (res.status === 401 || res.status === 403)) { S().plan!.status = "halted"; save(); throw new Error("Your AI Hub plan isn't active right now — the payment may be pending or the plan was cancelled. Open Plans & credits to renew."); }
      if (S().plan && res.status === 402) throw new Error("You've used all of this month's credits. They refresh on your next renewal — or upgrade on Plans & credits.");
      throw new Error(res.status === 401 || res.status === 402 ? "Cloud AI isn't available on this device right now. Open Plans & credits to check your plan." : res.status === 429 ? "Rate limited — wait a moment and retry." : (t || `Request failed (${res.status}).`));
    }
    const reader = res.body!.getReader(), dec = new TextDecoder(); let buf = "";
    for (;;) {
      const { value, done } = await reader.read(); if (done) break; buf += dec.decode(value, { stream: true });
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
        if (!line.startsWith("data:")) continue; const data = line.slice(5).trim(); if (data === "[DONE]") continue;
        let j: { error?: { message?: string }; choices?: { delta?: { content?: string } }[]; usage?: { cost?: number } };
        try { j = JSON.parse(data); } catch { continue; }
        if (j.error) throw new Error(j.error.message || "The model returned an error.");
        const d = j.choices?.[0]?.delta?.content; if (d) { target.content += d; target.rev = (target.rev || 0) + 1; onUpdate(); }
        if (j.usage?.cost != null) target.cost = +j.usage.cost;
      }
    }
    if (!target.content) target.content = "_No reply came back. Try again or pick another AI._";
  } catch (e) {
    const err = e as Error;
    if (err.name === "AbortError") target.content += target.content ? "\n\n_Stopped._" : "_Stopped._";
    else {
      target.error = true; const net = e instanceof TypeError || /failed to fetch|network/i.test(err.message || "");
      target.content = net ? (local ? `Couldn't reach your local AI at ${localBase()}. Open the Ollama app (or LM Studio's server) and try again. First time? Open Settings → Local AI → setup guide.` : "Couldn't reach OpenRouter. Check your internet connection and try again.") : (err.message || "Something went wrong.");
    }
  } finally {
    target.streaming = false; target.ms = Math.round(performance.now() - t0); target.rev = (target.rev || 0) + 1;
    if (target.cost) addSpend(target.cost);
    aborters = aborters.filter(a => a !== ac);
  }
}
const liveUpdater = () => { let raf = 0; return () => { if (raf) return; raf = requestAnimationFrame(() => { raf = 0; emit(); scrollEnd(); }); }; };

/* ================= sending ================= */
export async function send() {
  const text = ui.input.trim(); if (ui.busy) return;
  if (!text && !ui.pendingAtts.length) return;
  if (/^\/remember\s+/i.test(text)) {
    const t = text.replace(/^\/remember\s+/i, ""); if (addMemory(t)) chat()?.messages.push({ role: "note", content: "Saved to memory · " + t });
    ui.input = ""; captureDraft(); save(); emit(); return;
  }
  let c = chat(); if (!c) { newChat(); c = chat()!; }
  const targets = ui.compareSet.length > 1 ? ui.compareSet.slice() : ui.mentionTarget ? [ui.mentionTarget] : [c.bot];
  if (targets.some(t => !resolve(t).model)) { toast(S().offline ? "Offline mode: choose a model under “On this device”." : "Choose an available AI model first."); openPicker("switch"); return; }
  const cloud = targets.filter(t => !isLocal(resolve(t).model));
  if (cloud.length && S().offline) { toast("Offline mode is on — pick a model under “On this device”."); openPicker("switch"); return; }
  // cloud models come only with a plan (its capped key is stored in S().apiKey automatically)
  // signed out: sign in first — an existing plan then comes back with the account (and the message is sent)
  const canSignIn = !!(ui.billing?.auth?.google || ui.billing?.auth?.email);
  if (cloud.length && !S().apiKey && !ui.account.user && canSignIn) { ui.dlg.login = { resume: "send" }; emit(); return; }
  if (cloud.length && !S().apiKey) { goView("plans"); toast(LOCAL.length ? "Choose a plan to use cloud models — or pick a free local model." : "Choose a plan to use cloud models — or set up free local AI in Settings."); return; }
  if (ui.pendingAtts.some(a => a.kind === "image") && targets.some(t => MODEL_MAP.get(resolve(t).model)?.img === false)) { toast("Choose a model with image support for this attachment."); return; }
  if (ui.editingMessage?.chatId === c.id) { c.messages = c.messages.slice(0, ui.editingMessage.index); ui.editingMessage = null; }
  const userMsg: Message = { role: "user", content: text, atts: ui.pendingAtts.slice() };
  if (ui.compareSet.length > 1 || (ui.mentionTarget && ui.mentionTarget !== c.bot)) userMsg.to = targets;
  c.messages.push(userMsg);
  if (c.title === "New chat") c.title = (text || ui.pendingAtts[0]?.name || "Attachment").slice(0, 70);
  ui.input = ""; ui.pendingAtts = []; ui.mentionTarget = null; ui.mention.open = false; c.draft = ""; c.draftAtts = [];
  c.updated = Date.now(); S().chats = [c, ...S().chats.filter(x => x !== c)];
  targets.forEach(touchRecent); if (targets.length === 1) S().lastBot = c.bot;
  await runTargets(c, c.messages.length, targets);
  if (S().autoMem && S().useMem && text) learn(text, c.id);
}
async function runTargets(c: Chat, upto: number, targets: string[]) {
  ui.busy = true; emit();
  if (targets.length === 1) {
    const r = resolve(targets[0]);
    const m: Message = { role: "assistant", bot: r.ref, model: r.model, mode: c.mode, content: "", streaming: true, rev: 0 };
    c.messages.splice(upto, 0, m); emit(); scrollEnd(true);
    await stream(r.model, [{ role: "system", content: systemPrompt(r, c) }, ...apiMessages(c, upto, r.model)], m, liveUpdater());
  } else {
    const g: Message = { role: "multi", content: "", chosen: 0, rev: 0, items: targets.map(t => { const r = resolve(t); return { bot: r.ref, model: r.model, content: "", streaming: true, rev: 0 }; }) };
    c.messages.splice(upto, 0, g); emit(); scrollEnd(true);
    const tick = liveUpdater();
    await Promise.all(g.items!.map(it => { const r = resolve(it.bot); return stream(r.model, [{ role: "system", content: systemPrompt(r, c) }, ...apiMessages(c, upto, r.model)], it, () => { g.rev = (g.rev || 0) + 1; tick(); }); }));
    g.rev = (g.rev || 0) + 1; ui.compareSet = [];
  }
  ui.busy = false; c.updated = Date.now(); save(); emit(); if (S().plan) refreshCredits();
}
const snap = (m: Message): Version => ({ bot: m.bot || "", model: m.model || "", mode: m.mode, content: m.content, cost: m.cost, error: !!m.error, ms: m.ms });
export async function retryWith(i: number, ref?: string) {
  const c = chat(); if (!c || ui.busy) return; const m = c.messages[i]; if (!m || m.role !== "assistant") return;
  const r = resolve(ref || m.bot);
  if (!m.versions) { m.versions = [snap(m)]; m.vi = 0; }
  Object.assign(m, { bot: r.ref, model: r.model, mode: c.mode, content: "", cost: 0, error: false, streaming: true, rev: (m.rev || 0) + 1 });
  ui.busy = true; emit();
  await stream(r.model, [{ role: "system", content: systemPrompt(r, c) }, ...apiMessages(c, i, r.model)], m, liveUpdater());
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

/* ================= memory ================= */
const mkey = (s: string) => s.toLowerCase().replace(/[^a-z0-9\u0900-\u097f]+/g, " ").trim();
export function addMemory(text: string, quiet?: boolean) {
  text = (text || "").trim(); if (!text) return null;
  if (S().memory.some(m => mkey(m.text) === mkey(text))) { if (!quiet) toast("Already in memory"); return null; }
  S().memory.push({ id: uid(), text, added: Date.now() }); save(); if (!quiet) toast("Saved to memory"); emit(); return text;
}
export function importMemories(raw: string) {
  const lines = raw.split(/\r?\n/).map(l => l.replace(/^\s*(?:[-*•–·]|\d+[.)])\s*/, "").replace(/\*\*/g, "").trim()).filter(l => l.length > 3 && !/:$/.test(l) && !/^#/.test(l));
  const n = lines.map(l => addMemory(l, true)).filter(Boolean).length; toast(n ? `${n} memories added` : "Nothing new to add"); emit();
}
async function learn(text: string, chatId: string) {
  if (S().offline || !S().apiKey) return;
  const model = cheapModel(); if (!model || text.length < 15) return;
  try {
    const r = await fetch(API + "/chat/completions", { method: "POST", headers: { Authorization: "Bearer " + S().apiKey, "Content-Type": "application/json", "X-Title": "AI Hub" },
      body: JSON.stringify({ model, usage: { include: true }, messages: [{ role: "system", content: `You keep a short memory about a user for their AI assistants. From the user's message, extract only NEW lasting facts or preferences worth remembering in future chats: their work, projects, tools, people, and how they like answers. Skip one-off questions, temporary tasks, and anything already listed. Never save health, money, passwords, ID numbers or other sensitive details. Reply with only a JSON array of short first-person statements ("I…"), or [] if nothing.\n\nAlready remembered:\n${S().memory.map(m => "- " + m.text).join("\n") || "(nothing yet)"}` }, { role: "user", content: text }] }) });
    if (!r.ok) return; const j = await r.json(); if (j.usage?.cost) addSpend(+j.usage.cost);
    const raw = String(j.choices?.[0]?.message?.content || "").replace(/```json|```/g, "");
    const arr: unknown = JSON.parse(raw.slice(raw.indexOf("["), raw.lastIndexOf("]") + 1) || "[]");
    const added = (Array.isArray(arr) ? arr : []).filter((x): x is string => typeof x === "string").map(x => addMemory(x, true)).filter(Boolean);
    if (added.length) { S().chats.find(x => x.id === chatId)?.messages.push({ role: "note", content: "Remembered · " + added.join(" · ") }); save(); emit(); }
  } catch { /* learning is best-effort */ }
}

/* ================= bots & skills ================= */
export function saveBot(id: string | null, data: { emoji: string; name: string; desc: string; model: string; prompt: string; starters: string[] }) {
  if (id) Object.assign(S().bots.find(b => b.id === id)!, data); else S().bots.push({ id: "bot_" + uid(), ...data });
  ui.dlg.bot = undefined; save(); emit(); toast(`${data.name} saved — call it with @${handleOf(data.name)}`);
}
export function deleteBot(id: string) { const b = S().bots.find(x => x.id === id); if (!b || !confirm(`Delete ${b.name}?`)) return; S().bots = S().bots.filter(x => x.id !== id); S().favorites = S().favorites.filter(f => f !== id); ui.dlg.bot = undefined; save(); emit(); }
export function saveSkill(id: string | null, data: Omit<Skill, "id">) {
  let sid = id; if (sid) Object.assign(S().skills.find(x => x.id === sid)!, data); else { sid = "skill_" + uid(); S().skills.push({ id: sid, ...data }); }
  ui.dlg.skill = undefined; setMode(sid); save(); toast(`${data.name} saved — works on every model`);
}
export function deleteSkill(id: string) {
  const k = S().skills.find(x => x.id === id); if (!k || !confirm(`Delete ${k.name}?`)) return;
  S().skills = S().skills.filter(x => x.id !== id); S().chats.forEach(c => { if (c.mode === id) c.mode = "general"; }); if (S().lastMode === id) S().lastMode = "general";
  ui.dlg.skill = undefined; save(); emit();
}
export function exportSkill(id: string) { const k = S().skills.find(x => x.id === id); if (!k) return; download(skillFileName(k), skillToMd(k), "text/markdown"); toast("Skill exported — it also works as a Claude skill file"); }
export async function importSkill(f: File) {
  try { const k = parseSkill(await f.text(), f.name); if (!k.steps) throw 0; const id = "skill_" + uid(); S().skills.push({ id, ...k }); save(); ui.dlg.mode = undefined; setMode(id); toast(`Imported “${k.name}” — now portable across every model`); }
  catch { toast("Couldn't read that file as a skill"); }
}
export function setMode(id: string) {
  if (!navigationReady()) return; let c = chat(); if (!c) { newChat(); c = chat()!; }
  c.mode = id; S().lastMode = id; save(); emit();
  const m = modeOf(id), best = m.best ? newestOf(m.best) : null, curLab = labOf(resolve(c.bot).model);
  if (best && curLab !== m.best && !S().offline) toast(`${m.name} is on`, { label: `Use ${best.name}`, fn: () => setChatBot(best.id) });
  else toast(`${m.icon} ${m.name} is on`);
  focusInput();
}
export function toggleFav(ref: string) { S().favorites = S().favorites.includes(ref) ? S().favorites.filter(x => x !== ref) : [...S().favorites, ref]; save(); emit(); }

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
    const res = await fetch(API + "/chat/completions", { method: "POST", headers: { Authorization: "Bearer " + S().apiKey, "Content-Type": "application/json", "X-Title": "AI Hub" },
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
  S().bots.forEach(b => { const h = handleOf(b.name); if (!q || h.includes(q) || b.name.toLowerCase().includes(q)) out.push({ ref: b.id, handle: h }); });
  Object.entries({ gpt: "openai", claude: "anthropic", gemini: "google", grok: "x-ai", deepseek: "deepseek", perplexity: "perplexity" }).forEach(([h, lab]) => {
    const fav = S().favorites.find(f => labOf(f) === lab && MODEL_MAP.has(f)); const m = fav ? MODEL_MAP.get(fav) : newestOf(lab);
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
async function shrinkImage(f: File) {
  const url = await asDataURL(f);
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
  if (a === "rename") { const t = prompt("Rename chat", c.title); if (t && t.trim()) { c.title = t.trim().slice(0, 80); save(); emit(); } }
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
export function backup() { download(`ai-hub-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify({ ...S(), apiKey: "", plan: null }), "application/json"); toast("Backup downloaded (your plan isn't included — it comes back when you sign in)"); }
export async function restore(f: File) {
  try {
    const d: unknown = JSON.parse(await f.text()); if (!validBackup(d)) throw 0;
    if (!confirm("Replace everything in this browser with this backup?")) return;
    const key = S().apiKey, plan = S().plan; store.S = Object.assign(blank(), cleanBackup(d), { apiKey: key, plan }); save(); ui.dlg.settings = undefined;
    if (!chat()) newChat(); else { restoreDraft(); emit(); } applyTheme(); toast("Backup restored");
  } catch { toast("That file isn't an AI Hub backup"); }
}
export async function wipe() { if (!confirm(ui.account.user ? "Delete all chats, bots and memory from this browser AND from your synced account? This can't be undone." : "Delete all chats, bots and memory from this browser?")) return; store.S = blank(); await kvSet("state", store.S); ui.dlg.settings = undefined; newChat(); applyTheme(); toast("All data deleted"); }

/* ================= share ================= */
export const SITE_URL = "https://aihub-kapil.netlify.app/";
export function shareApp() {
  const url = /^https?:/.test(location.protocol) && !/^(localhost|127\.)/.test(location.hostname) ? location.origin + location.pathname.replace(/index\.html$/, "") : SITE_URL;
  const text = "Try AI Hub — ChatGPT, Claude, Gemini and free offline AI (Llama, Qwen) in one app. Compare answers and get a second opinion in one tap.";
  const nav = navigator as Navigator & { share?: (d: ShareData) => Promise<void> };
  if (nav.share && /Android|iPhone|iPad/i.test(navigator.userAgent)) nav.share({ title: "AI Hub", text, url }).catch(() => undefined);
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
  const saved = await kvGet<AppState>("state");
  if (saved && Array.isArray(saved.chats)) {
    store.S = Object.assign(blank(), saved);
    if (!store.S.plan) store.S.apiKey = ""; // only plan keys are used now; drop any key typed in older versions
    store.S.chats.forEach(c => { c.draftAtts = c.draftAtts || []; c.draft = c.draft || ""; c.messages.forEach(m => { delete m.streaming; }); });
  }
  applyTheme();
  const cached = await kvGet<{ list: Model[] }>("models"); if (cached?.list) setCachedModels(cached.list);
  if (!chat()) { const first = S().chats[0]; if (first) S().current = first.id; else newChat(); }
  restoreDraft(); emit();
  loadBilling(); loadAccount(); if (S().plan) { refreshPlanStatus(); refreshCredits(); }
  if (S().localOn) await loadLocal();
  if (!S().offline) await loadModels();
  // Keep saved choices: an unavailable catalogue or a closed Ollama must not erase them.
  S().chats.forEach(c => { if (c.bot && !c.bot.startsWith("bot_") && !isLocal(c.bot) && MODELS.length && !MODEL_MAP.has(c.bot)) c.bot = defaultModel(); });
  if (!S().lastBot || (!S().lastBot.startsWith("bot_") && !isLocal(S().lastBot) && !MODEL_MAP.has(S().lastBot))) S().lastBot = defaultModel();
  const c = chat(); if (c && !c.messages.length && (!c.bot || (!c.bot.startsWith("bot_") && !isLocal(c.bot) && !MODEL_MAP.has(c.bot)))) c.bot = S().lastBot;
  save(); emit();
}
