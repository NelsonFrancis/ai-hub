/* Story editor: one story = an Episode (script, clips, takes, seams, blocking) plus its breakdown — design sheets for
   every character and look, location, vehicle, prop, item and creature the script needs. Approved sheets join the
   reference library, so @ mentions and planned clips describe them the same way every time. Ready-made and custom
   workflows chain the steps (break down → sheets → approve → plan → render). Everything runs in the browser with the
   plan key, like the rest of Create. */
import type { Creation, Episode, EpisodeClip, RefElement, SheetKind, StorySheet, StoryWorkflow, WorkflowStepKind } from "../types";
import { S, emit, save, toast, uid } from "./state";
import { refreshCredits } from "./billing";
import { putImage, putVideo } from "./videostore";
import { confirmAsk } from "./ask";
import { askClaude, library, loadVideoModels, makeImage, ready } from "./create";
import { SEAM_CHECKS } from "./media";
import * as E from "./episode";
import { BREAKDOWN, CHARACTER_KINDS, KIND_NAME, batches, mergeBreakdown, sheetsOf, splitEpisodes, type FoundRow } from "./breakdown";
export * from "./breakdown";

/* ---------- what the editor is showing (not saved) ---------- */
export type Panel = "project" | "script" | "breakdown" | "characters" | "world" | "workflows" | "copilot";
export type Source = { type: "creation"; id: string; n?: number } | { type: "sheet"; id: string } | { type: "clip"; id: string } | null;
export const st = {
  panel: "script" as Panel, assets: "media" as "media" | "sheets", source: null as Source, detail: false,
  paused: null as { wf: string; step: number } | null, runningWf: null as string | null,
  finding: false, progress: "", generating: new Set<string>(),
  chat: [] as { role: "user" | "assistant"; text: string }[], asking: false,
};
const done = () => { save(); emit(); };

/* ---------- stories ---------- */
export const current = () => E.findEpisode(E.view.open) || E.episodes()[0] || null;
/** Open the story shown last, or start the first one. */
export function ensureStory() {
  const e = current();
  if (!e) { E.newEpisode(); const f = E.episodes()[0]; if (f) f.title = "Story 1"; save(); return; }
  if (E.view.open !== e.id) { E.view.open = e.id; emit(); }
}
export function newStory() {
  E.newEpisode(); const e = E.episodes()[0]; if (e) { e.title = `Story ${E.episodes().length}`; save(); }
  st.source = null; st.paused = null; st.chat = []; emit();
}
export function openStory(id: string) { E.view.open = id; st.source = null; st.paused = null; st.chat = []; st.detail = false; emit(); }
export async function deleteStory(e: Episode) {
  if (!(await confirmAsk({ title: `Delete “${e.title}”?`, message: "Its script, sheets and timeline are removed from this browser. Approved references stay in your library.", ok: "Delete", danger: true }))) return;
  E.deleteEpisode(e.id); ensureStory();
}

/* ---------- design sheets ---------- */
/** The reference-library kind a sheet becomes when approved. */
const refKind = (k: SheetKind): RefElement["kind"] => (k === "creature" ? "character" : k === "vehicle" || k === "item" ? "prop" : k);

export function addSheet(e: Episode, kind: SheetKind, name = "", desc = ""): StorySheet {
  const s: StorySheet = { id: uid(), kind, name: name || `${KIND_NAME[kind]} ${sheetsOf(e).filter(x => x.kind === kind).length + 1}`, desc, status: "draft", images: [], createdAt: Date.now() };
  sheetsOf(e).push(s); done(); return s;
}
export function removeSheet(e: Episode, s: StorySheet) {
  unlinkRef(s); e.sheets = sheetsOf(e).filter(x => x.id !== s.id);
  if (st.source?.type === "sheet" && st.source.id === s.id) st.source = null;
  done();
}
/** Copy an approved sheet into the reference library (one library entry per sheet, kept in step). */
function linkRef(s: StorySheet) {
  let el = s.refId ? library().find(x => x.id === s.refId) : undefined;
  if (!el) { el = { id: uid(), kind: refKind(s.kind), name: s.name, desc: "", images: [], createdAt: Date.now() }; library().unshift(el); s.refId = el.id; }
  Object.assign(el, { kind: refKind(s.kind), name: s.name.trim() || el.name, desc: s.desc.trim(), images: s.images.slice(0, 3) });
}
function unlinkRef(s: StorySheet) { if (s.refId) { S().elements = library().filter(x => x.id !== s.refId); delete s.refId; } }
export function approve(e: Episode, s: StorySheet) {
  if (!s.name.trim()) { toast("Give it a name first."); return; }
  if (!s.images.length && !s.desc.trim()) { toast("Add a description or a picture before approving."); return; }
  s.status = "approved"; linkRef(s); done(); resumeIfReviewed(e);
}
export function reject(e: Episode, s: StorySheet) { s.status = "rejected"; unlinkRef(s); done(); resumeIfReviewed(e); }
export function undoReview(s: StorySheet) { s.status = "draft"; unlinkRef(s); done(); }
/** After an edit: an approved sheet's library entry follows it. */
export function sheetChanged(s: StorySheet) { if (s.status === "approved") linkRef(s); done(); }
export async function addSheetImage(s: StorySheet, dataUrl: string) {
  const key = `sheet:${s.id}:${uid()}`; await putImage(key, dataUrl);
  s.images.unshift(key); s.images = s.images.slice(0, 6); sheetChanged(s);
}

/* ---------- break down the script ---------- */
export async function breakDown(e: Episode, extra = ""): Promise<boolean> {
  if (e.script.trim().length < 20) { toast("Add the script first — a few sentences is enough."); return false; }
  if (!ready() || st.finding) return false;
  const eps = splitEpisodes(e.script), parts = batches(eps);
  st.finding = true; st.progress = ""; emit();
  let added = 0, updated = 0;
  try {
    for (const [i, part] of parts.entries()) {
      st.progress = parts.length > 1 ? `Reading EP ${part[0].n}–${part[part.length - 1].n} (${i + 1} of ${parts.length})` : "Reading the script"; emit();
      const known = sheetsOf(e).map(s => `${s.kind}: ${s.name}${s.aliases?.length ? ` (${s.aliases.slice(0, 4).join("; ")})` : ""}`).join("\n");
      const user = `${known ? `Already in the breakdown — reuse these exact names when they appear again:\n${known}\n\n` : ""}${extra.trim() ? `Also: ${extra.trim()}\n\n` : ""}Script${eps.length > 1 ? ` (episodes ${part[0].n}–${part[part.length - 1].n})` : ""}:\n${part.map(p => p.text).join("\n\n")}`;
      const reply = await askClaude(BREAKDOWN, user, 8000);
      const rows = JSON.parse(reply.slice(reply.indexOf("["), reply.lastIndexOf("]") + 1)) as FoundRow[];
      const r = mergeBreakdown(e, Array.isArray(rows) ? rows : []); added += r.added; updated += r.updated; done();
    }
    refreshCredits();
    toast(added ? `Breakdown done: ${added} new item${added > 1 ? "s" : ""}${updated ? `, ${updated} updated` : ""} — see Breakdown, Characters and World.` : "Nothing new — everything in the script is already in the breakdown.");
    if (added) st.panel = "breakdown";
    return true;
  } catch (err) { toast(err instanceof SyntaxError ? "Couldn't read the breakdown — try again." : (err as Error).message); return false; }
  finally { st.finding = false; st.progress = ""; emit(); }
}

/* ---------- design pictures ---------- */
const SHEET_PROMPT: Record<SheetKind, (s: StorySheet) => string> = {
  character: s => `Character design sheet of ${s.name}: ${s.desc}. Full body front view, side view and back view side by side, plus a close-up of the face. Neutral pose, plain light-grey studio background, even soft light, consistent design across every view, no text.`,
  creature: s => `Creature design sheet of ${s.name}: ${s.desc}. Full body front, side and back views side by side, plus a close-up of the head. Plain light-grey background, even light, consistent design, true scale, no text.`,
  location: s => `Location design sheet of ${s.name}: ${s.desc}. One wide establishing view and two closer angles of the key areas, no people, consistent layout and light, no text.`,
  vehicle: s => `Vehicle design sheet of ${s.name}: ${s.desc}. Front, side, back and three-quarter views on a plain light-grey background, true scale, even light, no text.`,
  item: s => `Item design sheet of ${s.name}: ${s.desc}. The object from the front, side and three-quarter views on a plain light-grey background, true scale, even light, no text.`,
  prop: s => `Prop design sheet of ${s.name}: ${s.desc}. The object from the front, side and three-quarter views on a plain light-grey background, true scale, even light, no text.`,
};
export async function generateSheet(s: StorySheet, note = ""): Promise<boolean> {
  if (!s.name.trim() || s.desc.trim().length < 8) { toast(`Describe ${s.name || "it"} first, so the picture comes out right.`); return false; }
  if (!ready() || st.generating.has(s.id)) return false;
  st.generating.add(s.id); emit();
  try {
    const url = await makeImage(SHEET_PROMPT[s.kind](s) + (note.trim() ? ` ${note.trim()}` : ""), s.kind === "location" ? "16:9" : "4:3");
    if (!url) throw new Error("The model didn't return a picture — try rewording the description.");
    await addSheetImage(s, url); if (s.status === "rejected") s.status = "draft";
    done(); return true;
  } catch (err) { toast((err as Error).message); return false; }
  finally { st.generating.delete(s.id); emit(); }
}

/* ---------- the timeline and media ---------- */
const creations = () => (S().creations ||= []);
/** A finished video from Assets goes on the end of the timeline as its own scene. */
export function addToTimeline(e: Episode, c: Creation) {
  if (c.kind !== "video" || c.status !== "completed" || !c.jobId) { toast("Only finished videos can go on the timeline."); return; }
  const clip: EpisodeClip = { id: uid(), shot: c.prompt, handoff: "", seconds: c.duration || 5, sceneCut: true, chosen: 0,
    seam: { status: "pending", checks: SEAM_CHECKS.map(() => "" as const), note: "" },
    takes: [{ jobId: c.jobId, status: "completed", prompt: c.prompt, fromFrame: false, createdAt: Date.now() }] };
  e.clips.push(clip); done(); toast("Added to the timeline.");
}
const asDataURL = (f: File) => new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = rej; r.readAsDataURL(f); });
/** Your own video or picture, kept in this browser like anything made on Image and Video. */
export async function uploadAsset(f: File) {
  const id = uid(), isVideo = f.type.startsWith("video/");
  if (!isVideo && !f.type.startsWith("image/")) { toast("Upload a video or a picture."); return; }
  if (f.size > 400 * 1024 * 1024) { toast("That file is too large (over 400 MB)."); return; }
  const c: Creation = { id, kind: isVideo ? "video" : "image", prompt: f.name.replace(/\.[^.]+$/, ""), model: "upload", createdAt: Date.now(), status: "completed" };
  if (isVideo) {
    c.jobId = "upload_" + id; await putVideo(c.jobId, f);
    c.duration = await new Promise<number>(res => { const v = document.createElement("video"); v.preload = "metadata";
      v.onloadedmetadata = () => { res(Math.max(1, Math.round(v.duration || 5))); URL.revokeObjectURL(v.src); }; v.onerror = () => res(5); v.src = URL.createObjectURL(f); });
  } else { await putImage(`${id}:0`, await asDataURL(f)); c.count = 1; }
  creations().unshift(c); done();
}
/** "0:07", "1:05". */
export const clock = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;

/* ---------- workflows ---------- */
export const STEP_INFO: Record<WorkflowStepKind, { label: string; line: string }> = {
  extract: { label: "Break down the script", line: "Every character and look, location, vehicle, prop, item and creature, with aliases and episodes" },
  sheets: { label: "Generate sheets", line: "Makes a design picture for every draft sheet without one" },
  approve: { label: "Approve characters", line: "Waits for you to approve or reject each draft" },
  plan: { label: "Plan clips", line: "Splits the script into clips, using the approved designs" },
  render: { label: "Render clips", line: "Makes every clip, each from the last frame of the one before" },
};
const step = (kind: WorkflowStepKind, note = "") => ({ id: uid(), kind, note });
export const BUILT_IN: StoryWorkflow[] = [
  { id: "wf-full", name: "Script to finished clips", desc: "The whole pipeline: designs first, then the clips.", builtIn: true, steps: [step("extract"), step("sheets"), step("approve"), step("plan"), step("render")] },
  { id: "wf-assets", name: "Script to assets", desc: "Everything the script needs for production, in one go: characters and looks, locations, vehicles, props, items and creatures.", builtIn: true, steps: [step("extract")] },
  { id: "wf-cast", name: "Character sheets", desc: "Break the script down, then design and approve everything.", builtIn: true, steps: [step("extract"), step("sheets"), step("approve")] },
  { id: "wf-quick", name: "Quick cut", desc: "Straight from script to clips, no design pass.", builtIn: true, steps: [step("plan"), step("render")] },
];
export const myWorkflows = () => (S().storyWorkflows ||= []);
export const allWorkflows = () => [...BUILT_IN, ...myWorkflows()];
export const workflowById = (id: string) => allWorkflows().find(w => w.id === id);
/** A new workflow, or your own copy of a ready-made one. */
export function copyWorkflow(from?: StoryWorkflow) {
  const w: StoryWorkflow = { id: uid(), name: from ? `${from.name} (my version)` : "My workflow", desc: from?.desc || "", steps: from ? from.steps.map(s => ({ ...s, id: uid() })) : [step("extract"), step("plan")] };
  myWorkflows().push(w); done(); return w;
}
export function deleteWorkflow(w: StoryWorkflow) { S().storyWorkflows = myWorkflows().filter(x => x.id !== w.id); if (st.paused?.wf === w.id) st.paused = null; done(); }
export function addStep(w: StoryWorkflow, kind: WorkflowStepKind) { w.steps.push(step(kind)); done(); }
export function moveStep(w: StoryWorkflow, i: number, by: -1 | 1) { const j = i + by; if (j < 0 || j >= w.steps.length) return; [w.steps[i], w.steps[j]] = [w.steps[j], w.steps[i]]; done(); }
export function removeStep(w: StoryWorkflow, i: number) { w.steps.splice(i, 1); done(); }
export const drafts = (e: Episode) => sheetsOf(e).filter(s => s.status === "draft");
/** Run a workflow on the story from a step. "Approve" waits for you; approving the last draft carries on. */
export async function runWorkflow(e: Episode, w: StoryWorkflow, from = 0) {
  if (st.runningWf) return;
  st.runningWf = w.id; st.paused = null; emit();
  try {
    for (let i = from; i < w.steps.length; i++) {
      const s = w.steps[i];
      if (s.kind === "extract") { if (!(await breakDown(e, s.note))) return; }
      else if (s.kind === "sheets") { for (const sh of drafts(e).filter(x => !x.images.length)) if (!(await generateSheet(sh, s.note))) return; }
      else if (s.kind === "approve") {
        const left = drafts(e);
        if (left.length) {
          st.paused = { wf: w.id, step: i + 1 };
          st.panel = left.some(x => CHARACTER_KINDS.includes(x.kind)) ? "characters" : "world";
          toast(`Approve or reject the ${left.length} draft${left.length > 1 ? "s" : ""} — “${w.name}” carries on after that.`); return;
        }
      }
      else if (s.kind === "plan") { await E.planClips(e, s.note); if (!e.clips.length) return; }
      else if (s.kind === "render") { st.runningWf = null; emit(); await E.run(e); }
    }
    toast(`“${w.name}” is done.`);
  } finally { st.runningWf = null; emit(); }
}
export function resumeIfReviewed(e: Episode) {
  const p = st.paused; if (!p || drafts(e).length) return;
  const w = workflowById(p.wf); st.paused = null;
  if (w) { toast(`All reviewed — carrying on with “${w.name}”.`); void runWorkflow(e, w, p.step); }
}

/* ---------- copilot ---------- */
export async function ask(e: Episode, text: string) {
  text = text.trim(); if (!text || st.asking || !ready()) return;
  st.chat.push({ role: "user", text }); st.asking = true; emit();
  try {
    const ctx = [`Story: ${e.title}`, e.script.trim() && `Script:\n${e.script.trim().slice(0, 12_000)}`,
      sheetsOf(e).length && "Design sheets:\n" + sheetsOf(e).map(s => `- ${s.kind} ${s.name} (${s.status}): ${s.desc}`).join("\n"),
      e.clips.length && "Clips:\n" + e.clips.map((c, i) => `C${i + 1} (${c.seconds}s): ${c.shot}`).join("\n")].filter(Boolean).join("\n\n");
    const talk = st.chat.slice(-8).map(m => `${m.role === "user" ? "Me" : "You"}: ${m.text}`).join("\n\n");
    const reply = await askClaude(`You are the copilot inside Perri's Story editor, helping a filmmaker make an AI-generated story. Answer briefly and practically: shot ideas, script notes, continuity problems, prompt wording. Point out errors or inconsistencies in the script, but don't rewrite it unless asked. Plain text, no markdown headers.\n\n${ctx}`, talk, 1500);
    st.chat.push({ role: "assistant", text: reply || "No answer — try asking another way." }); refreshCredits();
  } catch (err) { st.chat.push({ role: "assistant", text: (err as Error).message }); }
  finally { st.asking = false; emit(); }
}

export const warmUp = () => { void loadVideoModels(); ensureStory(); };
