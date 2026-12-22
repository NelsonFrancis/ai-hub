/* Story: the all-in-one editor on the Create page (formerly Episode). A Story is an Episode (lib/episode.ts) plus
   design sheets for its characters, creatures, locations and props. Sheets can be found in the script, generated as
   pictures, and approved or rejected; approved ones join the reference library (@ in prompts) and go into the clip plan.
   Workflows chain the steps (find, generate, approve, plan, render) and can be made or customised. Clips on the
   timeline are the episode's clips, plus any video made or uploaded that is dropped in from Assets. */
import type { Creation, Episode, EpisodeClip, RefElement, StorySheet, StoryWorkflow, WorkflowStep } from "../types";
import { S, emit, save, toast, uid } from "./state";
import { refreshCredits } from "./billing";
import { SEAM_CHECKS } from "./media";
import { putImage, putVideo, forgetUnused } from "./videostore";
import { confirmAsk } from "./ask";
import * as E from "./episode";
import { askClaude, currentImageModel, library, makePicture, ready } from "./create";

export type Panel = "project" | "script" | "breakdown" | "characters" | "world" | "workflows" | "copilot";
export type SourceItem = { type: "creation"; id: string; n?: number } | { type: "sheet"; id: string } | { type: "clip"; id: string };
/** What the editor is showing (not saved). */
export const view = {
  panel: "script" as Panel, assets: "media" as "media" | "sheets", source: null as SourceItem | null,
  /** the clip review screen (seams, takes, blocking) in place of the editor */ detail: false,
  /** a workflow waiting at its Approve step: which one and the step to carry on from */ paused: null as { wf: string; step: number } | null,
  runningWf: null as string | null, finding: false, progress: "", generating: new Set<string>(),
  chat: [] as { role: "user" | "assistant"; text: string }[], asking: false,
};

/* ---------- stories ---------- */
export function current(): Episode | null { return E.findEpisode(E.view.open) || E.episodes()[0] || null; }
/** Open the newest story, or make the first one. */
export function ensureStory() {
  const e = current();
  if (!e) { E.newEpisode(); const n = E.episodes()[0]; if (n) n.title = "Story 1"; save(); return; }
  if (E.view.open !== e.id) { E.view.open = e.id; emit(); }
}
export function newStory() { E.newEpisode(); const n = E.episodes()[0]; if (n) { n.title = `Story ${E.episodes().length}`; save(); } view.source = null; view.paused = null; view.chat = []; emit(); }
export function openStory(id: string) { E.view.open = id; view.source = null; view.paused = null; view.chat = []; view.detail = false; emit(); }
export async function deleteStory(e: Episode) {
  if (!(await confirmAsk({ title: `Delete “${e.title}”?`, message: "Its script, sheets and timeline are removed from this browser. Approved references stay in your library.", ok: "Delete", danger: true }))) return;
  E.deleteEpisode(e.id); ensureStory();
}

/* ---------- sheets ---------- */
export const sheetsOf = (e: Episode) => (e.sheets ||= []);
export const KIND_LABEL: Record<StorySheet["kind"], string> = { character: "Character", creature: "Creature", location: "Location", vehicle: "Vehicle", prop: "Prop", item: "Item" };
const done = () => { save(); emit(); };
export function addSheet(e: Episode, kind: StorySheet["kind"], name = "", desc = "") {
  const s: StorySheet = { id: uid(), kind, name: name || `${KIND_LABEL[kind]} ${sheetsOf(e).filter(x => x.kind === kind).length + 1}`, desc, status: "draft", images: [], createdAt: Date.now() };
  sheetsOf(e).push(s); done(); return s;
}
export function removeSheet(e: Episode, s: StorySheet) { unlink(s); e.sheets = sheetsOf(e).filter(x => x.id !== s.id); if (view.source?.type === "sheet" && view.source.id === s.id) view.source = null; done(); void forgetUnused(s.images || []); }
/** The library entry for an approved sheet (creatures count as characters there). */
function link(s: StorySheet) {
  const kind: RefElement["kind"] = s.kind === "creature" ? "character" : s.kind === "vehicle" || s.kind === "item" ? "prop" : s.kind;
  let el = s.refId ? library().find(x => x.id === s.refId) : undefined;
  if (!el) { el = { id: uid(), kind, name: s.name, desc: "", images: [], createdAt: Date.now() }; library().unshift(el); s.refId = el.id; }
  Object.assign(el, { kind, name: s.name.trim() || el.name, desc: s.desc.trim(), images: s.images.slice(0, 3) });
}
function unlink(s: StorySheet) { if (s.refId) { S().elements = library().filter(x => x.id !== s.refId); delete s.refId; } }
export function approve(e: Episode, s: StorySheet) {
  if (!s.name.trim()) { toast("Give it a name first."); return; }
  if (!s.images.length && !s.desc.trim()) { toast("Add a description or a picture before approving."); return; }
  s.status = "approved"; link(s); done(); continuePaused(e);
}
export function reject(e: Episode, s: StorySheet) { s.status = "rejected"; unlink(s); done(); continuePaused(e); }
export function reopen(s: StorySheet) { s.status = "draft"; unlink(s); done(); }
/** Keep an approved sheet's library entry in step after an edit. */
export function edited(s: StorySheet) { if (s.status === "approved") link(s); done(); }
export async function uploadSheetImage(s: StorySheet, dataUrl: string) {
  const key = `sheet:${s.id}:${uid()}`; await putImage(key, dataUrl);
  s.images.unshift(key); s.images = s.images.slice(0, 6); edited(s);
}

/* ---------- script breakdown (the script-asset-breakdown method) ---------- */
export interface ScriptEpisode { n: number; title: string; text: string }
/** Split a script on "Ep N - Title" lines; a script without them is one episode. */
export function episodesOf(script: string): ScriptEpisode[] {
  const parts = script.split(/\n(?=\s*Ep(?:isode)?\.? ?\d+ ?[-–:])/i).map(x => x.trim()).filter(Boolean);
  const eps = parts.map(t => { const m = /^Ep(?:isode)?\.? ?(\d+) ?[-–:]\s*(.*)/i.exec(t); return m ? { n: +m[1], title: m[2].split("\n")[0].trim(), text: t } : null; });
  if (eps.every(x => x)) return eps as ScriptEpisode[];
  return [{ n: 1, title: "", text: script.trim() }];
}
/** Episodes in chunks the model can read in one go (about 14,000 characters each). */
function chunks(eps: ScriptEpisode[], max = 14000) {
  const out: ScriptEpisode[][] = []; let cur: ScriptEpisode[] = [], size = 0;
  for (const ep of eps) { if (cur.length && size + ep.text.length > max) { out.push(cur); cur = []; size = 0; } cur.push(ep); size += ep.text.length; }
  if (cur.length) out.push(cur); return out;
}
const BREAKDOWN = `You break scripts down into every asset an AI video production needs. Reply with ONLY a JSON array, no other text:
[{"name": string, "type": "character"|"location"|"vehicle"|"prop"|"item"|"creature", "lookOf": string, "aliases": [string], "desc": string, "scale": string, "scaleEstimated": boolean, "mentionedOnly": boolean, "check": string,
  "episodes": [{"ep": number, "status": "on screen"|"mentioned", "why": string}]}]
Find entities in several passes and do not skip any:
1. Capitalised words and phrases, including multi-word titles ("The Luminous Soul").
2. Unnamed speakers and role nouns ("the innkeeper", "the caravan master") — they are characters too.
3. A location pass: in / at / inside / entered / back in + noun. A place described two ways at different times ("his shoebox apartment" vs the named residence later) is two locations.
4. Creatures, vehicles, props and items by their descriptors. Every prop and item is its own row — never inside a character's description.
Rules:
- name: the canonical name. Same name used for different people in different parts = separate rows, told apart in the name ("Andrew (school)").
- aliases: every name, nickname, title, descriptor, alternate spelling and form of address the script uses for it, word for word.
- Dead, historical or only-talked-about people stay as rows with mentionedOnly true. Two names for one creature = one row ("Magma King / Magma Queen (same creature)").
- Age, costume, form or evolution variants of a character are separate rows of type "character" with lookOf = the character's name and a name like "Liam – age 10 (memory)".
- "Earth" used as a magic element (Earth wall, spikes, "four elements") is not a location — skip it.
- desc: one or two plain sentences, under 50 words, of what it looks like (age, build, face, hair, exact wardrobe and colours; layout, materials and light; shape, size, materials). Use the script's details; invent only sensible gaps and keep them consistent.
- scale (creatures only): quote the script's size with its episode ("13 ft (EP 134)"); if none, estimate against a 6 ft hero and set scaleEstimated true.
- episodes: every episode it appears in. "on screen" for characters/creatures who speak, act or are addressed, or are named 3+ times in narration; locations where narration puts someone there (in/at/inside/entered/reached/arrived/stood/walked/returned to); props and items handled in narration (held, drew, placed, wore, opened). "mentioned" for dialogue only, memory, hypothetical, or dead. why = a short quote or reason, under 12 words.
- check: a few words when something needs a human check (estimated scale, unsure identity, carried-over location), else "".`;
type RawAsset = { name?: string; type?: string; lookOf?: string; aliases?: string[]; desc?: string; scale?: string; scaleEstimated?: boolean; mentionedOnly?: boolean; check?: string; episodes?: { ep?: number; status?: string; why?: string }[] };
const KINDS = ["character", "creature", "location", "vehicle", "prop", "item"] as const;
/** Break the script down: every character (and look), creature, location, vehicle, prop and item, with aliases,
    scale and the episodes that need it. New ones are added as drafts; ones already there gain aliases and episodes. */
export async function findSheets(e: Episode, note = "") {
  if (e.script.trim().length < 20) { toast("Add the script first — a few sentences is enough."); return false; }
  if (!ready() || view.finding) return false;
  const eps = episodesOf(e.script), parts = chunks(eps);
  view.finding = true; view.progress = ""; emit();
  let added = 0, updated = 0;
  try {
    for (const [k, part] of parts.entries()) {
      view.progress = parts.length > 1 ? `Reading EP ${part[0].n}–${part[part.length - 1].n} (${k + 1} of ${parts.length})` : "Reading the script"; emit();
      const known = sheetsOf(e).map(x => `${x.kind}: ${x.name}${x.aliases?.length ? ` (${x.aliases.slice(0, 4).join("; ")})` : ""}`).join("\n");
      const ask = `${known ? `Already in the breakdown — reuse these exact names when they appear again:\n${known}\n\n` : ""}${note.trim() ? `Also: ${note.trim()}\n\n` : ""}Script${eps.length > 1 ? ` (episodes ${part[0].n}–${part[part.length - 1].n})` : ""}:\n${part.map(x => x.text).join("\n\n")}`;
      const out = await askClaude(BREAKDOWN, ask, 8000);
      const list = JSON.parse(out.slice(out.indexOf("["), out.lastIndexOf("]") + 1)) as RawAsset[];
      for (const x of list) {
        const kind = KINDS.find(t => t === x.type), name = String(x.name || "").trim().slice(0, 80);
        if (!kind || !name) continue;
        const epsIn = (x.episodes || []).filter(p => Number.isFinite(p.ep)).map(p => ({ ep: Number(p.ep), on: p.status === "on screen", why: String(p.why || "").slice(0, 120) }));
        const aliases = (x.aliases || []).map(a => String(a).trim()).filter(Boolean);
        let s = sheetsOf(e).find(o => o.name.toLowerCase() === name.toLowerCase());
        if (!s) {
          s = addSheet(e, kind, name, String(x.desc || "").trim().slice(0, 400));
          Object.assign(s, { lookOf: x.lookOf?.trim() || undefined, scale: x.scale?.trim() || undefined, scaleEstimated: !!x.scaleEstimated, check: x.check?.trim() || undefined });
          added++;
        } else updated++;
        s.aliases = [...new Set([...(s.aliases || []), ...aliases])];
        const byEp = new Map((s.eps || []).map(p => [p.ep, p]));
        for (const p of epsIn) { const old = byEp.get(p.ep); if (!old || (p.on && !old.on)) byEp.set(p.ep, p); }
        s.eps = [...byEp.values()].sort((a, b) => a.ep - b.ep);
        s.mentionedOnly = s.eps.length ? !s.eps.some(p => p.on) : !!x.mentionedOnly;
        if (x.scale && !s.scale) { s.scale = x.scale.trim(); s.scaleEstimated = !!x.scaleEstimated; }
        if (x.check?.trim() && !s.check) s.check = x.check.trim();
        if (!s.desc && x.desc) s.desc = String(x.desc).trim().slice(0, 400);
      }
      save(); emit();
    }
    refreshCredits();
    toast(added ? `Breakdown done: ${added} new item${added > 1 ? "s" : ""}${updated ? `, ${updated} updated` : ""} — see Breakdown, Characters and World.` : "Nothing new — everything in the script is already in the breakdown.");
    if (added) view.panel = "breakdown";
    return true;
  } catch (err) { toast(err instanceof SyntaxError ? "Couldn't read the breakdown — try again." : (err as Error).message); return false; }
  finally { view.finding = false; view.progress = ""; emit(); }
}
/** The breakdown as CSV (all of it, or what one episode needs), for a sheet or Morphic. */
export function breakdownCsv(e: Episode, ep: number | null) {
  const q = (v: string) => `"${v.replace(/"/g, '""')}"`;
  const rows = [ep == null ? ["Name", "Type", "Names, nicknames, titles & aliases used", "Episodes", "Scale (creatures)", "Status", "Check"] : ["Name", "Type", "Names used", "On screen / mentioned", "Why (from the script)", "Check"]];
  for (const s of ordered(e)) {
    if (s.status === "rejected") continue;
    if (ep == null) rows.push([s.name, typeLabel(s), (s.aliases || []).join("; "), epRanges(s), s.scale ? s.scale + (s.scaleEstimated ? " (estimate)" : "") : "", s.mentionedOnly ? "Mentioned only" : "", s.check || ""]);
    else { const p = s.eps?.find(x => x.ep === ep); if (p) rows.push([s.name, typeLabel(s), (s.aliases || []).join("; "), p.on ? "On screen" : "Mentioned", p.why, s.check || ""]); }
  }
  return rows.map(r => r.map(q).join(",")).join("\n");
}
export const SECTION_ORDER: StorySheet["kind"][] = ["character", "location", "vehicle", "prop", "item", "creature"];
export const typeLabel = (s: StorySheet) => (s.lookOf ? "Costume / look" : KIND_LABEL[s.kind]);
/** In breakdown order: by section, looks right after their character, then by name. */
export function ordered(e: Episode) {
  const all = sheetsOf(e), base = (s: StorySheet) => (s.lookOf ? all.find(x => x.name.toLowerCase() === s.lookOf!.toLowerCase())?.name || s.lookOf : s.name).toLowerCase();
  return [...all].sort((a, b) => SECTION_ORDER.indexOf(a.kind) - SECTION_ORDER.indexOf(b.kind) || base(a).localeCompare(base(b)) || +!!a.lookOf - +!!b.lookOf || a.name.localeCompare(b.name));
}
/** "EP 1–3, 7" */
export function epRanges(s: StorySheet) {
  const ns = [...new Set((s.eps || []).map(p => p.ep))].sort((a, b) => a - b); if (!ns.length) return "";
  const out: string[] = []; let st = ns[0], pr = ns[0];
  for (const n of [...ns.slice(1), NaN]) { if (n === pr + 1) { pr = n; continue; } out.push(st === pr ? `${st}` : `${st}–${pr}`); st = pr = n; }
  return "EP " + out.join(", ");
}

const SHEET_PROMPT: Record<StorySheet["kind"], (s: StorySheet) => string> = {
  character: s => `Character design sheet of ${s.name}: ${s.desc}. Full body front view, side view and back view side by side, plus a close-up of the face. Neutral pose, plain light-grey studio background, even soft light, consistent design across every view, no text.`,
  creature: s => `Creature design sheet of ${s.name}: ${s.desc}. Full body front, side and back views side by side, plus a close-up of the head. Plain light-grey background, even light, consistent design, true scale, no text.`,
  location: s => `Location design sheet of ${s.name}: ${s.desc}. One wide establishing view and two closer angles of the key areas, no people, consistent layout and light, no text.`,
  vehicle: s => `Vehicle design sheet of ${s.name}: ${s.desc}. Front, side, back and three-quarter views on a plain light-grey background, true scale, even light, no text.`,
  item: s => `Item design sheet of ${s.name}: ${s.desc}. The object from the front, side and three-quarter views on a plain light-grey background, true scale, even light, no text.`,
  prop: s => `Prop design sheet of ${s.name}: ${s.desc}. The object from the front, side and three-quarter views on a plain light-grey background, true scale, even light, no text.`,
};
/** Generate a sheet picture with the image model (adds to its pictures, newest first). */
export async function generateSheet(_e: Episode, s: StorySheet, note = "") {
  const m = currentImageModel();
  if (!m) { toast("No image models are available right now."); return false; }
  if (!s.name.trim() || s.desc.trim().length < 8) { toast(`Describe ${s.name || "it"} first, so the picture comes out right.`); return false; }
  if (!ready() || view.generating.has(s.id)) return false;
  view.generating.add(s.id); emit();
  try {
    const prompt = SHEET_PROMPT[s.kind](s) + (note.trim() ? ` ${note.trim()}` : "");
    const url = await makePicture(m, prompt, s.kind === "location" ? "16:9" : "4:3");
    if (!url) throw new Error("The model didn't return a picture — try rewording the description.");
    await uploadSheetImage(s, url);
    if (s.status === "rejected") s.status = "draft";
    refreshCredits(); return true;
  } catch (err) { toast((err as Error).message); return false; }
  finally { view.generating.delete(s.id); emit(); }
}

/* ---------- timeline ---------- */
const blankSeam = () => ({ status: "pending" as const, checks: SEAM_CHECKS.map(() => "" as const), note: "" });
/** Drop a made (or uploaded) video onto the end of the timeline as a finished clip. */
export function addToTimeline(e: Episode, c: Creation) {
  if (c.kind !== "video" || c.status !== "completed" || !c.jobId) { toast("Only finished videos can go on the timeline."); return; }
  const clip: EpisodeClip = { id: uid(), shot: c.prompt, handoff: "", seconds: c.duration || 5, sceneCut: true, seam: blankSeam(), chosen: 0,
    takes: [{ jobId: c.jobId, status: "completed", prompt: c.prompt, fromFrame: false, createdAt: Date.now() }] };
  e.clips.push(clip); done(); toast("Added to the timeline.");
}
/** Upload a video or picture from this computer into Assets. */
export async function uploadAsset(f: File) {
  const id = uid(), isVideo = f.type.startsWith("video/");
  if (!isVideo && !f.type.startsWith("image/")) { toast("Upload a video or a picture."); return; }
  if (f.size > 400 * 1024 * 1024) { toast("That file is too large (over 400 MB)."); return; }
  const c: Creation = { id, kind: isVideo ? "video" : "image", prompt: f.name.replace(/\.[^.]+$/, ""), model: "upload", createdAt: Date.now(), status: "completed" };
  if (isVideo) {
    c.jobId = "upload_" + id; await putVideo(c.jobId, f);
    c.duration = await new Promise<number>(res => { const v = document.createElement("video"); v.preload = "metadata"; v.onloadedmetadata = () => { res(Math.max(1, Math.round(v.duration || 5))); URL.revokeObjectURL(v.src); }; v.onerror = () => res(5); v.src = URL.createObjectURL(f); });
  } else {
    const url = await new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = rej; r.readAsDataURL(f); });
    await putImage(`${id}:0`, url); c.count = 1;
  }
  (S().creations ||= []).unshift(c); done();
}

/* ---------- workflows ---------- */
export const STEP: Record<WorkflowStep["kind"], { label: string; line: string }> = {
  extract: { label: "Break down the script", line: "Every character and look, location, vehicle, prop, item and creature, with aliases and episodes" },
  sheets: { label: "Generate sheets", line: "Makes a design picture for every draft sheet without one" },
  approve: { label: "Approve characters", line: "Waits for you to approve or reject each draft" },
  plan: { label: "Plan clips", line: "Splits the script into clips, using the approved designs" },
  render: { label: "Render clips", line: "Makes every clip, each from the last frame of the one before" },
};
const step = (kind: WorkflowStep["kind"], note = ""): WorkflowStep => ({ id: uid(), kind, note });
export const BUILT_IN: StoryWorkflow[] = [
  { id: "wf-full", name: "Script to finished clips", desc: "The whole pipeline: designs first, then the clips.", builtIn: true, steps: [step("extract"), step("sheets"), step("approve"), step("plan"), step("render")] },
  { id: "wf-assets", name: "Script to assets", desc: "Everything the script needs for production, in one go: characters and looks, locations, vehicles, props, items and creatures.", builtIn: true, steps: [step("extract")] },
  { id: "wf-cast", name: "Character sheets", desc: "Break the script down, then design and approve everything.", builtIn: true, steps: [step("extract"), step("sheets"), step("approve")] },
  { id: "wf-quick", name: "Quick cut", desc: "Straight from script to clips, no design pass.", builtIn: true, steps: [step("plan"), step("render")] },
];
export const customWorkflows = () => (S().storyWorkflows ||= []);
export const allWorkflows = () => [...BUILT_IN, ...customWorkflows()];
export const findWorkflow = (id: string) => allWorkflows().find(w => w.id === id);
export function newWorkflow(from?: StoryWorkflow) {
  const w: StoryWorkflow = { id: uid(), name: from ? `${from.name} (my version)` : "My workflow", desc: from?.desc || "", steps: from ? from.steps.map(s => ({ ...s, id: uid() })) : [step("extract"), step("plan")] };
  customWorkflows().push(w); done(); return w;
}
export function deleteWorkflow(w: StoryWorkflow) { S().storyWorkflows = customWorkflows().filter(x => x.id !== w.id); if (view.paused?.wf === w.id) view.paused = null; done(); }
export function addStep(w: StoryWorkflow, kind: WorkflowStep["kind"]) { w.steps.push(step(kind)); done(); }
export function moveStep(w: StoryWorkflow, i: number, by: -1 | 1) { const j = i + by; if (j < 0 || j >= w.steps.length) return; [w.steps[i], w.steps[j]] = [w.steps[j], w.steps[i]]; done(); }
export function removeStep(w: StoryWorkflow, i: number) { w.steps.splice(i, 1); done(); }

const pending = (e: Episode) => sheetsOf(e).filter(s => s.status === "draft");
/** Run a workflow's steps in order on the open story. It stops at Approve while drafts are waiting, and carries on
    from there once they're all approved or rejected. */
export async function runWorkflow(e: Episode, w: StoryWorkflow, from = 0) {
  if (view.runningWf) return;
  view.runningWf = w.id; view.paused = null; emit();
  try {
    for (let i = from; i < w.steps.length; i++) {
      const s = w.steps[i];
      if (s.kind === "extract") { if (!(await findSheets(e, s.note))) return; }
      else if (s.kind === "sheets") {
        for (const x of sheetsOf(e).filter(x => x.status === "draft" && !x.images.length)) if (!(await generateSheet(e, x, s.note))) return;
      } else if (s.kind === "approve") {
        if (pending(e).length) { view.paused = { wf: w.id, step: i + 1 }; view.panel = pending(e).some(x => x.kind === "character" || x.kind === "creature") ? "characters" : "world"; toast(`Approve or reject the ${pending(e).length} draft${pending(e).length > 1 ? "s" : ""} — “${w.name}” carries on after that.`); return; }
      } else if (s.kind === "plan") { await E.planClips(e, s.note); if (!e.clips.length) return; }
      else if (s.kind === "render") { view.runningWf = null; emit(); await E.run(e); }
    }
    toast(`“${w.name}” is done.`);
  } finally { view.runningWf = null; emit(); }
}
/** After an approve or reject: carry on a paused workflow once nothing is left to review. */
function continuePaused(e: Episode) {
  const p = view.paused; if (!p || pending(e).length) return;
  const w = findWorkflow(p.wf); view.paused = null;
  if (w) { toast(`All reviewed — carrying on with “${w.name}”.`); void runWorkflow(e, w, p.step); }
}

/* ---------- copilot ---------- */
/** Ask about the story: Claude sees the script, the sheets and the clips. */
export async function ask(e: Episode, q: string) {
  q = q.trim(); if (!q || view.asking) return;
  if (!ready()) return;
  view.chat.push({ role: "user", text: q }); view.asking = true; emit();
  try {
    const ctx = [`Story: ${e.title}`, e.script.trim() && `Script:\n${e.script.trim().slice(0, 12000)}`,
      sheetsOf(e).length && "Design sheets:\n" + sheetsOf(e).map(s => `- ${s.kind} ${s.name} (${s.status}): ${s.desc}`).join("\n"),
      e.clips.length && "Clips:\n" + e.clips.map((c, i) => `C${i + 1} (${c.seconds}s): ${c.shot}`).join("\n")].filter(Boolean).join("\n\n");
    const history = view.chat.slice(-8).map(m => `${m.role === "user" ? "Me" : "You"}: ${m.text}`).join("\n\n");
    const out = await askClaude(`You are the copilot inside Perri's Story editor, helping a filmmaker make an AI-generated story. Answer briefly and practically: shot ideas, script notes, continuity problems, prompt wording. Point out errors or inconsistencies in the script, but don't rewrite it unless asked. Plain text, no markdown headers.\n\n${ctx}`, history, 1500);
    view.chat.push({ role: "assistant", text: out || "No answer — try asking another way." }); refreshCredits();
  } catch (err) { view.chat.push({ role: "assistant", text: (err as Error).message }); }
  finally { view.asking = false; emit(); }
}
