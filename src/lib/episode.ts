/* Seamless Episode: an episode made of clips. Claude splits the script into clips; Run renders them one after another,
   each starting from the previous clip's last frame (grabbed in this browser) and carrying its handoff action on; every
   seam is then reviewed — regenerate a clip with a correction, choose between takes, accept. Clips render through
   POST /api/video like the Create page, so the plan key, credit check and per-model rules all apply.
   Phase 1: no AI checks, no single exported file, no sound pass (see the plan). */
import type { AppState, CastState, Episode, EpisodeClip, EpisodeLocation, EpisodeTake } from "../types";
import { S, emit, save, toast, uid } from "./state";
import { api, refreshCredits } from "./billing";
import { chainPrompt, nearestLength, SEAM_CHECKS, MAX_CLIPS, type PlannedClip } from "./media";
import { blockingBrief, parseEpisodePlan, stateAt, CAST_COLORS, type PlannedEpisode } from "./blocking";
import { getVideo, putImage, getImage, mediaKeys, forgetUnused } from "./videostore";
import { confirmAsk } from "./ask";
import { videoModels, loadVideoModels, ready, askClaude, downloadVideo, draft as createDraft } from "./create";

export const episodes = () => (S().episodes ||= []);
export const findEpisode = (id: string | null) => episodes().find(e => e.id === id) || null;

/** What the episode screen is showing (not saved). */
export const view = { open: null as string | null, seam: 0, tab: "seam" as "seam" | "clip" | "takes", review: false, correction: "" };
/** Episodes with a run in progress, and the ones asked to pause after the clip that's rendering. */
const running = new Set<string>(), pausing = new Set<string>();
export const isRunning = (id: string) => running.has(id);
export const isPausing = (id: string) => pausing.has(id);
export const planning = new Set<string>();

const blankSeam = () => ({ status: "pending" as const, checks: SEAM_CHECKS.map(() => "" as const), note: "" });
const clipOf = (p: PlannedClip): EpisodeClip => ({ id: uid(), ...p, takes: [], chosen: -1, seam: blankSeam() });
export const chosenTake = (c: EpisodeClip): EpisodeTake | undefined => c.takes[c.chosen];
export const clipReady = (c: EpisodeClip) => chosenTake(c)?.status === "completed";
const modelOf = (e: Episode) => videoModels.list.find(m => m.id === e.model) || videoModels.list[0];

/* ---------- episodes ---------- */
export function newEpisode() {
  void loadVideoModels();
  const m = videoModels.list.find(x => x.id === createDraft.model) || videoModels.list[0];
  const e: Episode = { id: uid(), title: `Episode ${episodes().length + 1}`, script: "", model: m?.id || "", resolution: m?.resolutions.includes("720p") ? "720p" : m?.resolutions[0] || "720p",
    aspect: m?.aspects.includes("9:16") ? "9:16" : m?.aspects[0] || "16:9", seconds: m ? nearestLength(m.durations, 6) : 6, clips: [], createdAt: Date.now() };
  episodes().unshift(e); save(); openEpisode(e.id);
}
export function openEpisode(id: string | null) { view.open = id; view.seam = 0; view.tab = "seam"; view.review = false; view.correction = ""; emit(); }
export function deleteEpisode(id: string) {
  const gone = mediaKeys({ episodes: episodes().filter(e => e.id === id) } as AppState);
  S().episodes = episodes().filter(e => e.id !== id); if (view.open === id) view.open = null; save(); emit(); void forgetUnused(gone);
}
/** Change the episode's model and keep its settings valid for it. */
export function setEpisodeModel(e: Episode, id: string) {
  const m = videoModels.list.find(x => x.id === id); if (!m) return;
  e.model = m.id; e.seconds = nearestLength(m.durations, e.seconds);
  if (!m.resolutions.includes(e.resolution)) e.resolution = m.resolutions.includes("720p") ? "720p" : m.resolutions[0];
  if (!m.aspects.includes(e.aspect)) e.aspect = m.aspects[0];
  e.clips.forEach(c => { c.seconds = nearestLength(m.durations, c.seconds); });
  save(); emit();
}
export function addClip(e: Episode, at = e.clips.length) {
  if (e.clips.length >= MAX_CLIPS) { toast(`An episode can have up to ${MAX_CLIPS} clips.`); return; }
  e.clips.splice(at, 0, clipOf({ shot: "", handoff: "", seconds: e.seconds, sceneCut: false })); save(); emit();
}
export function removeClip(e: Episode, i: number) { e.clips.splice(i, 1); if (e.clips[0]) e.clips[0].sceneCut = false; markChanged(e, i - 1); save(); emit(); }
export function moveClip(e: Episode, i: number, by: -1 | 1) {
  const j = i + by; if (j < 0 || j >= e.clips.length) return;
  [e.clips[i], e.clips[j]] = [e.clips[j], e.clips[i]]; e.clips[0].sceneCut = false; markChanged(e, Math.min(i, j) - 1); save(); emit();
}

/** Plan: Claude splits the script into clips of the model's lengths, each a self-contained shot with its handoff. */
/** Approved Story sheets, as words for the planner, so every clip describes them the same way. */
export function sheetsBrief(e: Episode) {
  const ok = (e.sheets || []).filter(x => x.status === "approved" && (x.desc.trim() || x.name.trim()));
  return ok.length ? "Approved designs — describe them exactly like this in every clip:\n" + ok.map(x => `- ${x.kind} ${x.name}: ${x.desc.trim()}`).join("\n") : "";
}
export async function planClips(e: Episode, extra = "") {
  const m = modelOf(e);
  if (e.script.trim().length < 20) { toast("Paste the episode script or describe it in a few sentences first."); return; }
  if (!m) { toast("Video models are still loading — try again in a moment."); void loadVideoModels(); return; }
  if (e.clips.some(c => c.takes.length) && !(await confirmAsk({ title: "Plan the clips again?", message: "This replaces the clips you have, including the takes already made.", ok: "Plan again", danger: true }))) return;
  if (!ready() || planning.has(e.id)) return;
  planning.add(e.id); emit();
  try {
    const system = `You plan AI-generated episodes as a chain of video clips for ${m.name}. Each clip is ${m.durations.length > 1 ? `${m.durations[0]}–${m.durations[m.durations.length - 1]}` : m.durations[0]} seconds (usually ${e.seconds}), shape ${e.aspect}.
Every clip after the first starts from the previous clip's LAST FRAME, so the action must flow straight on.
Reply with ONLY one JSON object, no other text:
{"cast": [{"name": string, "look": string, "prop": string, "propHand": "left"|"right"|""}],
 "locations": [{"name": string, "desc": string}],
 "rules": [{"text": string, "scope": "show"|"scene", "location": string}],
 "clips": [{"shot": string, "handoff": string, "seconds": number, "sceneCut": boolean, "location": string,
   "state": {"<cast name>": {"x": number, "y": number, "facing": number, "note": string}}}]}
- cast: every character who appears; look = face, hair, age, build and wardrobe in one line; prop = what they carry (and propHand which hand).
- locations: each place, with a short description of its fixed layout (doors, stairs, furniture).
- rules: 3–8 continuity rules that must never break — which hand holds each prop, who stays on whose side, which side of the action the camera stays on. scope "scene" rules name their location.
- clips[].shot: a self-contained video prompt, 40–110 words, present tense, ONE continuous camera move with its speed: who (describe each character fully every time; never rely on names alone), the action, the setting, lens and camera, light, sound. Keep any written dialogue word for word.
- clips[].handoff: the action still in motion in the clip's final second that the next clip continues. Empty for the last clip.
- clips[].seconds: one of ${m.durations.join(", ")}. clips[].sceneCut: true only when the clip starts a new location or time.
- clips[].state: where each character on screen is at the END of the clip, on a top-down map of the location: x and y from 0 to 1 (y = 0 is the north/back wall; the camera looks in from the south unless a rule says otherwise), facing in degrees clockwise from north (0 = north, 90 = east), note = a few words (pose, what's in hand). Leave out characters who aren't there.
Keep wardrobe, props, which hand holds what, and screen direction consistent across clips. At most ${MAX_CLIPS} clips.`;
    const plan = parseEpisodePlan(await askClaude(system, [e.script.trim(), sheetsBrief(e), extra.trim()].filter(Boolean).join("\n\n"), 6000), e.seconds);
    if (!plan.clips.length) throw new Error("Couldn't plan clips from that — try adding more detail to the script.");
    applyPlan(e, plan, m.durations);
    save(); refreshCredits(); toast(`Planned ${plan.clips.length} clips${plan.cast.length ? `, ${plan.cast.length} characters and ${plan.rules.length} rules` : ""} — check them, then press Run.`);
  } catch (err) { toast((err as Error).message); }
  finally { planning.delete(e.id); emit(); }
}

/** Claude's plan → the episode's cast, locations, rules and clips (state cards keyed by cast id). */
function applyPlan(e: Episode, plan: PlannedEpisode, durations: number[]) {
  if (plan.cast.length) e.cast = plan.cast.map((c, n) => ({ id: uid(), ...c, color: CAST_COLORS[n % CAST_COLORS.length] }));
  const cast = e.cast || [];
  const locs = new Map<string, EpisodeLocation>();
  const locOf = (name?: string) => {
    if (!name) return undefined; const k = name.toLowerCase();
    if (!locs.has(k)) { const found = plan.locations.find(l => l.name.toLowerCase() === k); locs.set(k, { id: uid(), name, desc: found?.desc || "", props: [], cameraSide: -1 }); }
    return locs.get(k)!;
  };
  plan.locations.forEach(l => locOf(l.name));
  e.clips = plan.clips.map(p => {
    const c = clipOf({ shot: p.shot, handoff: p.handoff, seconds: nearestLength(durations, p.seconds), sceneCut: p.sceneCut });
    const loc = locOf(p.location); if (loc) c.locationId = loc.id;
    if (p.state) c.state = Object.fromEntries(cast.map(m => { const s = Object.entries(p.state!).find(([n]) => n.toLowerCase() === m.name.toLowerCase())?.[1];
      return [m.id, s ? { ...s, present: true } : { x: 0.5, y: 0.5, facing: 0, present: false, note: "" }]; }));
    return c;
  });
  if (plan.locations.length || locs.size) e.locations = [...locs.values()];
  if (plan.rules.length) e.rules = plan.rules.map(r => ({ id: uid(), text: r.text, scope: r.scope, locked: true, ...(r.scope === "scene" && r.location ? { locationId: locOf(r.location)?.id } : {}) }));
}

/* ---------- blocking: cast, locations, rules, state cards, the map ---------- */
const PROMPT_MAX = 4000; // the server keeps the first 4,000 characters of a prompt
export const castOf = (e: Episode) => (e.cast ||= []);
export const locationsOf = (e: Episode) => (e.locations ||= []);
export const rulesOf = (e: Episode) => (e.rules ||= []);
const done = () => { save(); emit(); };
export function addCast(e: Episode) {
  const cast = castOf(e), id = uid();
  cast.push({ id, name: `Character ${cast.length + 1}`, look: "", prop: "", propHand: "", color: CAST_COLORS[cast.length % CAST_COLORS.length] });
  e.clips.forEach(c => { if (c.state) c.state[id] = { x: 0.5, y: 0.6, facing: 0, present: false, note: "" }; });
  done(); return id;
}
export function removeCast(e: Episode, id: string) { e.cast = castOf(e).filter(c => c.id !== id); e.clips.forEach(c => { if (c.state) delete c.state[id]; }); done(); }
export function addLocation(e: Episode, name = `Location ${locationsOf(e).length + 1}`) {
  const l: EpisodeLocation = { id: uid(), name, desc: "", props: [], cameraSide: -1 }; // -1: the south (front) side, looking at the back wall
  locationsOf(e).push(l); done(); return l.id;
}
export function removeLocation(e: Episode, id: string) {
  e.locations = locationsOf(e).filter(l => l.id !== id); e.clips.forEach(c => { if (c.locationId === id) delete c.locationId; });
  e.rules = rulesOf(e).filter(r => !(r.scope === "scene" && r.locationId === id)); done();
}
export function addRule(e: Episode, scope: "show" | "scene" | "clip", clip?: EpisodeClip) {
  rulesOf(e).push({ id: uid(), text: "", scope, locked: true, ...(scope === "scene" && clip?.locationId ? { locationId: clip.locationId } : {}), ...(scope === "clip" && clip ? { clipId: clip.id } : {}) }); done();
}
export function removeRule(e: Episode, id: string) { e.rules = rulesOf(e).filter(r => r.id !== id); done(); }
/** The clip's own state card, created from the one it was carrying (so editing a clip never changes an earlier one). */
export function ownState(e: Episode, i: number) {
  const c = e.clips[i]; if (!c.state) c.state = structuredClone(stateAt(e, i));
  castOf(e).forEach(m => { c.state![m.id] ||= { x: 0.5, y: 0.6, facing: 0, present: false, note: "" }; });
  return c.state;
}
export function setCastState(e: Episode, i: number, castId: string, patch: Partial<CastState>) { Object.assign(ownState(e, i)[castId], patch); done(); }
export function copyPrevState(e: Episode, i: number) { if (i > 0) { e.clips[i].state = structuredClone(stateAt(e, i - 1)); done(); } }

/* ---------- frames ---------- */
/** The first or last frame of a finished clip, as a JPEG data URL (drawn from the MP4 kept in this browser). */
export async function grabFrame(jobId: string, which: "first" | "last"): Promise<string | null> {
  const key = `frame:${jobId}:${which}`;
  const cached = await getImage(key); if (cached) return cached;
  const blob = await getVideo(jobId); if (!blob) return null;
  const url = URL.createObjectURL(blob);
  try {
    const v = document.createElement("video"); v.muted = true; v.preload = "auto"; v.playsInline = true; v.src = url;
    const once = (ev: string) => new Promise<void>((res, rej) => { const t = setTimeout(() => rej(new Error("timeout")), 15_000); v.addEventListener(ev, () => { clearTimeout(t); res(); }, { once: true }); v.addEventListener("error", () => { clearTimeout(t); rej(new Error("decode")); }, { once: true }); });
    await once("loadeddata");
    if (which === "last" && !Number.isFinite(v.duration)) { v.currentTime = 1e9; await once("seeked"); } // some files only learn their length by seeking to the end
    const at = which === "first" ? 0.04 : Math.max(0, (Number.isFinite(v.duration) ? v.duration : v.currentTime) - 0.05);
    if (Math.abs(v.currentTime - at) > 0.01) { v.currentTime = at; await once("seeked"); }
    const k = Math.min(1, 1600 / Math.max(v.videoWidth || 1, v.videoHeight || 1));
    const cv = document.createElement("canvas"); cv.width = Math.max(1, Math.round(v.videoWidth * k)); cv.height = Math.max(1, Math.round(v.videoHeight * k));
    cv.getContext("2d")!.drawImage(v, 0, 0, cv.width, cv.height);
    const out = cv.toDataURL("image/jpeg", 0.9);
    await putImage(key, out); return out;
  } catch { return null; }
  finally { URL.revokeObjectURL(url); }
}

/* ---------- rendering ---------- */
/** A clip's start frame no longer matches when the clip before it changes: flag the next chained clip. */
function markChanged(e: Episode, i: number) {
  const next = e.clips[i + 1];
  if (i >= 0 && e.clips[i]) e.clips[i].seam = blankSeam();
  if (next && !next.sceneCut && next.takes.some(t => t.status === "completed")) next.stale = true;
  if (i - 1 >= 0 && e.clips[i - 1]) e.clips[i - 1].seam = blankSeam();
}
/** Render one clip (a new take), chained to the previous clip's last frame unless it starts a scene. */
async function renderClip(e: Episode, i: number, correction = ""): Promise<boolean> {
  const c = e.clips[i], prev = e.clips[i - 1], m = modelOf(e);
  if (!m) { toast("Video models are still loading — try again in a moment."); return false; }
  if (c.shot.trim().length < 10) { toast(`Clip ${i + 1} needs a description first.`); return false; }
  let firstFrame: string | undefined;
  if (i > 0 && !c.sceneCut) {
    const pt = prev && chosenTake(prev);
    if (!pt?.jobId || pt.status !== "completed") { toast(`Clip ${i} has to be made first — clip ${i + 1} starts from its last frame.`); return false; }
    firstFrame = (await grabFrame(pt.jobId, "last")) || undefined;
    if (!firstFrame) { toast(`Couldn't read the last frame of clip ${i}. Load it on this device, then try again.`); return false; }
    if (!m.frames.includes("first_frame")) { toast(`${m.name} can't start from a frame — choose another model for chained clips.`); return false; }
  }
  const base = chainPrompt(c.shot, prev?.handoff || "", !!firstFrame, correction);
  const brief = blockingBrief(e, i, !!firstFrame, Math.max(0, PROMPT_MAX - base.length - 2)); // cast, positions, camera side, locked rules
  const prompt = brief ? `${base}\n\n${brief}` : base;
  const take: EpisodeTake = { status: "pending", prompt, fromFrame: !!firstFrame, createdAt: Date.now() };
  c.takes.push(take); c.chosen = c.takes.length - 1; c.stale = false; markChanged(e, i); save(); emit();
  try {
    const r = await api<{ jobId: string; status: string; estimateCredits?: number }>("/api/video", {
      model: m.id, prompt, duration: nearestLength(m.durations, c.seconds), resolution: e.resolution, aspectRatio: e.aspect, ...(firstFrame ? { firstFrame } : {}) });
    take.jobId = r.jobId; take.estCredits = r.estimateCredits; take.status = r.status === "in_progress" ? "in_progress" : "pending"; save(); emit();
    for (let tries = 0; tries < 90; tries++) { // up to ~15 minutes
      await new Promise(res => setTimeout(res, tries ? 10_000 : 4_000));
      const s = await api<{ status: string; ready: boolean; error?: string }>(`/api/video/${encodeURIComponent(r.jobId)}`).catch(() => null);
      if (s?.ready) {
        const err = await downloadVideo(r.jobId); if (err) throw new Error(err);
        take.status = "completed"; save(); emit(); refreshCredits(); return true;
      }
      if (s && (s.status === "failed" || s.status === "cancelled" || s.status === "expired")) throw new Error(s.error || "The clip couldn't be made. You weren't charged.");
      if (s) { const st = s.status === "in_progress" ? "in_progress" : "pending"; if (take.status !== st) { take.status = st; save(); emit(); } }
    }
    throw new Error("This clip is taking too long. Try again in a few minutes.");
  } catch (err) { take.status = "failed"; take.error = (err as Error).message; save(); emit(); toast(`Clip ${i + 1}: ${take.error}`); return false; }
}
/** Run: render every clip that has no finished take yet, or whose start frame changed, in order. Stops at a failure or a pause. */
export async function run(e: Episode, from = 0) {
  if (!e.clips.length) { toast("Plan the clips first."); return; }
  if (running.has(e.id) || !ready()) return;
  running.add(e.id); pausing.delete(e.id); emit();
  try {
    for (let i = from; i < e.clips.length; i++) {
      if (pausing.has(e.id)) { toast("Paused. Press Run to carry on."); break; }
      const c = e.clips[i];
      if (clipReady(c) && !c.stale) continue;
      if (!(await renderClip(e, i))) break;
    }
    if (e.clips.every(c => clipReady(c) && !c.stale)) toast("All clips are made — review the seams, then open the review cut.");
  } finally { running.delete(e.id); pausing.delete(e.id); emit(); }
}
export function pause(e: Episode) { if (running.has(e.id)) { pausing.add(e.id); emit(); toast("Pausing after the clip that's rendering now."); } }
/** Regenerate fresh: a new take of this clip with the correction added; the next clip is then out of date. */
export async function regenerate(e: Episode, i: number, correction: string) {
  if (running.has(e.id) || !ready()) return;
  running.add(e.id); emit();
  try { if (await renderClip(e, i, correction)) { view.correction = ""; toast(`New take of clip ${i + 1} is ready.`); } }
  finally { running.delete(e.id); emit(); }
}
/** Regenerate from here: this clip and every chained clip after it. */
export function regenerateFrom(e: Episode, i: number) { e.clips[i].stale = true; save(); void run(e, i); }
export function chooseTake(e: Episode, i: number, k: number) {
  const c = e.clips[i]; if (!c.takes[k] || c.chosen === k) return;
  c.chosen = k; markChanged(e, i); save(); emit();
}

/* ---------- seam review ---------- */
export function setSeam(e: Episode, i: number, status: "passed" | "flagged" | "pending") { const c = e.clips[i]; if (!c) return; c.seam.status = status; save(); emit(); }
export function cycleCheck(e: Episode, i: number, k: number) {
  const s = e.clips[i]?.seam; if (!s) return;
  s.checks[k] = s.checks[k] === "" ? "ok" : s.checks[k] === "ok" ? "flag" : "";
  if (s.checks.some(x => x === "flag")) s.status = "flagged";
  save(); emit();
}
/** Total length of the chosen clips, and when each one starts. */
export function timeline(e: Episode) {
  let t = 0; const starts = e.clips.map(c => { const s = t; t += c.seconds; return s; });
  return { starts, total: t };
}
/** Credits this episode has used (the server's estimate for each take started). */
export const spent = (e: Episode) => e.clips.reduce((n, c) => n + c.takes.reduce((m, t) => m + (t.status === "failed" ? 0 : t.estCredits || 0), 0), 0);
