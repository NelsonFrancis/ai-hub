/* Seamless Episode → Blocking: who stands where at the end of each clip, which way they face, the 180° action line,
   the camera side, and locked continuity rules — turned into words for every clip prompt. Pure helpers, unit-tested.
   Map units: x and y run 0–1 across the map (y down); facing is degrees clockwise from up (north). */
import type { CastMember, CastState, Episode, EpisodeClip, EpisodeLocation } from "../types";
import { parseClipPlan, type PlannedClip } from "./media";

export const CAST_COLORS = ["#4C8DFF", "#F28C3B", "#B48CFF", "#3DD68C", "#F472B6", "#FACC15", "#22D3EE", "#F87171"];
const W = 16, H = 11; // the map's shape, so angles and distances aren't squashed
type V = { x: number; y: number };
/** map point → math space (x east, y north) */
const P = (s: { x: number; y: number }): V => ({ x: s.x * W, y: -s.y * H });
const sub = (a: V, b: V): V => ({ x: a.x - b.x, y: a.y - b.y });
const dot = (a: V, b: V) => a.x * b.x + a.y * b.y;
const len = (a: V) => Math.hypot(a.x, a.y) || 1;
const unit = (a: V): V => ({ x: a.x / len(a), y: a.y / len(a) });
const facingVec = (deg: number): V => ({ x: Math.sin((deg * Math.PI) / 180), y: Math.cos((deg * Math.PI) / 180) });

/** Characters on the map at this moment (present ones), in cast order. */
export const presentCast = (cast: CastMember[], state: Record<string, CastState>) => cast.filter(c => state[c.id]?.present);

type Line = { x1: number; y1: number; x2: number; y2: number };
/** Every line points the same general way (west → east, or north → south when upright), so the camera side (1 / -1)
    means the same half of the room however the line was drawn or whoever stands at which end. */
const canon = (l: Line): Line => (l.x2 - l.x1 < -1e-9 || (Math.abs(l.x2 - l.x1) <= 1e-9 && l.y2 < l.y1) ? { x1: l.x2, y1: l.y2, x2: l.x1, y2: l.y1 } : l);
/** The action line: drawn by hand, or else the line between the first two characters on the map, or else across the middle. */
export function actionLine(loc: Pick<EpisodeLocation, "line"> | undefined, cast: CastMember[], state: Record<string, CastState>): Line {
  if (loc?.line) return canon(loc.line);
  const on = presentCast(cast, state);
  if (on.length >= 2) { const a = state[on[0].id], b = state[on[1].id]; if (Math.hypot(a.x - b.x, a.y - b.y) > 0.02) return canon({ x1: a.x, y1: a.y, x2: b.x, y2: b.y }); }
  return { x1: 0.2, y1: 0.5, x2: 0.8, y2: 0.5 };
}
/** The camera's position (on its side of the line) and view: which way is screen-right, and which way is away from camera. */
export function cameraFrame(line: { x1: number; y1: number; x2: number; y2: number }, side: 1 | -1) {
  const a = P({ x: line.x1, y: line.y1 }), b = P({ x: line.x2, y: line.y2 }), mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const d = unit(sub(b, a)), n = { x: -d.y * side, y: d.x * side }; // n: from the line toward the camera
  const view = { x: -n.x, y: -n.y }, right = { x: view.y, y: -view.x };
  const compass = Math.abs(n.x) > Math.abs(n.y) ? (n.x > 0 ? "east" : "west") : (n.y > 0 ? "north" : "south");
  return { mid, view, right, compass };
}
/** Which side a map point is on: 1 or -1 (for clicking the camera side). */
export function sideOf(line: { x1: number; y1: number; x2: number; y2: number }, pt: { x: number; y: number }): 1 | -1 {
  const a = P({ x: line.x1, y: line.y1 }), b = P({ x: line.x2, y: line.y2 }), d = unit(sub(b, a)), n = { x: -d.y, y: d.x };
  return dot(sub(P(pt), a), n) >= 0 ? 1 : -1;
}

/** Positions and facing in camera words — "Kade is screen-left of Mira, close, faces screen-right toward Mira". */
export function describeBlocking(state: Record<string, CastState>, cast: CastMember[], loc: EpisodeLocation | undefined) {
  const on = presentCast(cast, state);
  const line = actionLine(loc, cast, state), cam = cameraFrame(line, loc?.cameraSide ?? 1);
  const pos = Object.fromEntries(on.map(c => [c.id, P(state[c.id])])) as Record<string, V>;
  const depth = (id: string) => dot(sub(pos[id], cam.mid), cam.view); // bigger = further from camera
  const front = Math.min(...on.map(c => depth(c.id)));
  const lines = on.map(c => {
    const s = state[c.id], me = pos[c.id], parts: string[] = [];
    const others = on.filter(o => o.id !== c.id).sort((a, b) => len(sub(pos[a.id], me)) - len(sub(pos[b.id], me)));
    const near = others[0];
    if (near) {
      const gap = len(sub(pos[near.id], me)) / W;
      parts.push(`${c.name} is ${dot(sub(me, pos[near.id]), cam.right) < 0 ? "screen-left" : "screen-right"} of ${near.name}${gap < 0.18 ? ", close" : gap > 0.45 ? ", far apart" : ""}`);
    } else parts.push(`${c.name} is ${Math.abs(dot(sub(me, cam.mid), cam.right)) < 2 ? "centre frame" : dot(sub(me, cam.mid), cam.right) < 0 ? "screen-left" : "screen-right"}`);
    if (on.length > 1 && depth(c.id) - front > 3) parts.push("in the background");
    const f = facingVec(s.facing), toward = others.find(o => dot(unit(sub(pos[o.id], me)), f) > 0.82);
    const fv = dot(f, cam.view), fr = dot(f, cam.right);
    parts.push(fv < -0.7 ? "faces camera" : fv > 0.7 ? "faces away from camera" : fr > 0 ? "faces screen-right" : "faces screen-left");
    if (toward) parts[parts.length - 1] += ` toward ${toward.name}`;
    return parts.join(", ") + (s.note.trim() ? ` — ${s.note.trim().replace(/\.$/, "")}` : "");
  });
  return { lines, line, camera: `Camera on the ${cam.compass} side of the action line` };
}

/** Locked rules that apply to a clip: the whole show, its location (scene), and the clip itself. */
export const rulesFor = (ep: Pick<Episode, "rules">, clip: Pick<EpisodeClip, "id" | "locationId">) =>
  (ep.rules || []).filter(r => r.locked && r.text.trim() && (r.scope === "show" || (r.scope === "scene" && !!r.locationId && r.locationId === clip.locationId) || (r.scope === "clip" && r.clipId === clip.id)));

/** A clip's end-of-clip state card: its own, or the latest earlier one in the same location, or everyone spread across the middle. */
export function stateAt(ep: Pick<Episode, "clips" | "cast">, i: number): Record<string, CastState> {
  for (let k = i; k >= 0; k--) { const c = ep.clips[k]; if (c?.state && (k === i || c.locationId === ep.clips[i]?.locationId)) return c.state; }
  const cast = ep.cast || [];
  return Object.fromEntries(cast.map((c, n) => [c.id, { x: (n + 1) / (cast.length + 1), y: 0.55, facing: 0, present: true, note: "" }]));
}

/** The continuity block added to clip i's prompt, at most maxChars long (least important parts dropped first). */
export function blockingBrief(ep: Episode, i: number, chained: boolean, maxChars = 1800) {
  const clip = ep.clips[i], cast = ep.cast || []; if (!clip || !cast.length) return "";
  const loc = (ep.locations || []).find(l => l.id === clip.locationId);
  const end = stateAt(ep, i), on = presentCast(cast, end);
  const start = chained && i > 0 ? stateAt(ep, i - 1) : null;
  const rules = rulesFor(ep, clip);
  const castLine = on.map(c => `${c.name} — ${c.look.trim() || "as before"}${c.prop.trim() ? `; ${c.prop.trim()} always in ${c.propHand ? `the ${c.propHand.toUpperCase()} hand` : "the same hand"}` : ""}`).join(". ");
  const endWords = describeBlocking(end, cast, loc);
  const parts: [number, string][] = [ // [priority (lower = keep first), text]
    [0, rules.length ? `Locked rules: ${rules.map(r => r.text.trim().replace(/\.$/, "")).join("; ")}.` : ""],
    [1, castLine ? `Cast (keep identical): ${castLine}.` : ""],
    [2, endWords.lines.length ? `By the end of the clip: ${endWords.lines.join("; ")}.` : ""],
    [3, `${endWords.camera}; it never crosses the line.`],
    [4, start ? `At the start (matching the previous clip's last frame): ${describeBlocking(start, cast, loc).lines.join("; ")}.` : ""],
    [5, loc ? `Location: ${loc.name}${loc.desc.trim() ? ` — ${loc.desc.trim()}` : ""}${loc.props.length ? `. Fixed set pieces: ${loc.props.map(p => p.label).join(", ")}` : ""}.` : ""],
  ];
  const keep = new Set<number>(); let total = "Continuity — keep exactly:".length;
  for (const [pr, text] of [...parts].sort((a, b) => a[0] - b[0])) if (text && total + text.length + 1 <= maxChars) { keep.add(pr); total += text.length + 1; }
  const order = [5, 1, 4, 2, 3, 0]; // reading order: where, who, start, end, camera, rules
  const body = order.map(pr => (keep.has(pr) ? parts.find(p => p[0] === pr)![1] : "")).filter(Boolean);
  return body.length ? `Continuity — keep exactly:\n${body.join("\n")}` : "";
}

/* ---------- Claude's episode plan ---------- */
export interface PlannedEpisode {
  clips: (PlannedClip & { location?: string; state?: Record<string, { x: number; y: number; facing: number; note: string }> })[];
  cast: { name: string; look: string; prop: string; propHand: "left" | "right" | "" }[];
  locations: { name: string; desc: string }[];
  rules: { text: string; scope: "show" | "scene" | "clip"; location?: string }[];
}
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const num = (v: unknown, lo: number, hi: number, d: number) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
/** The richer plan ({ cast, locations, rules, clips }) — or the older plain list of clips, or numbered lines (parseClipPlan). */
export function parseEpisodePlan(text: string, defaultSeconds: number): PlannedEpisode {
  const a = text.indexOf("{"), b = text.lastIndexOf("}"), arr = text.indexOf("[");
  if (a >= 0 && b > a && (arr < 0 || a < arr)) {
    try {
      const o = JSON.parse(text.slice(a, b + 1)) as Record<string, unknown>;
      if (Array.isArray(o.clips)) {
        const base = parseClipPlan(JSON.stringify(o.clips), defaultSeconds);
        const raw = (o.clips as Record<string, unknown>[]).filter(c => str(c?.shot));
        const clips = base.map((c, k) => {
          const r = raw[k] || {}, st = (r.state && typeof r.state === "object" ? r.state : {}) as Record<string, Record<string, unknown>>;
          const state = Object.fromEntries(Object.entries(st).filter(([n]) => n.trim()).map(([n, v]) => [n.trim(), { x: num(v?.x, 0.04, 0.96, 0.5), y: num(v?.y, 0.06, 0.94, 0.55), facing: ((num(v?.facing, -720, 720, 0) % 360) + 360) % 360, note: str(v?.note) }]));
          return { ...c, ...(str(r.location) ? { location: str(r.location) } : {}), ...(Object.keys(state).length ? { state } : {}) };
        });
        const list = (k: string) => (Array.isArray(o[k]) ? (o[k] as Record<string, unknown>[]) : []);
        return {
          clips,
          cast: list("cast").filter(c => str(c?.name)).slice(0, 8).map(c => ({ name: str(c.name), look: str(c.look), prop: str(c.prop), propHand: c.propHand === "left" || c.propHand === "right" ? c.propHand : "" })),
          locations: list("locations").filter(l => str(l?.name)).slice(0, 12).map(l => ({ name: str(l.name), desc: str(l.desc) })),
          rules: list("rules").filter(r => str(r?.text)).slice(0, 20).map(r => ({ text: str(r.text), scope: r.scope === "scene" || r.scope === "clip" ? r.scope : "show", ...(str(r.location) ? { location: str(r.location) } : {}) })),
        };
      }
    } catch { /* fall through to the plain forms */ }
  }
  return { clips: parseClipPlan(text, defaultSeconds), cast: [], locations: [], rules: [] };
}

/** The camera's half of the map (the 0–1 square cut by the action line), as polygon corners — for shading it. */
export function cameraHalf(line: { x1: number; y1: number; x2: number; y2: number }, side: 1 | -1) {
  const a = P({ x: line.x1, y: line.y1 }), d = unit(sub(P({ x: line.x2, y: line.y2 }), a)), n = { x: -d.y * side, y: d.x * side };
  const f = (p: { x: number; y: number }) => dot(sub(P(p), a), n); // > 0 on the camera's side
  const box = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }], out: { x: number; y: number }[] = [];
  box.forEach((p, k) => {
    const q = box[(k + 1) % 4], fp = f(p), fq = f(q);
    if (fp >= 0) out.push(p);
    if ((fp >= 0) !== (fq >= 0)) { const t = fp / (fp - fq); out.push({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t }); }
  });
  return out;
}
