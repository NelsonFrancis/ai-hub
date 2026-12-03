/* Seamless Episode → Blocking (the "Blocking — top-down map, rules, moves per clip" board): locations and cast on the
   left, the top-down map of a location at the end of each clip in the middle (move, turn, action line, camera side,
   set pieces), the state card and continuity rules on the right, and who moved where underneath. Everything here is
   written into every clip prompt (lib/blocking.ts → blockingBrief). */
import { useRef, useState, type PointerEvent as RPointerEvent, type KeyboardEvent as RKeyboardEvent } from "react";
import type { Episode, EpisodeLocation, CastState } from "../types";
import { emit, save, uid } from "../lib/state";
import * as E from "../lib/episode";
import { actionLine, cameraHalf, describeBlocking, sideOf, stateAt } from "../lib/blocking";
import { ask } from "../lib/ask";

type Tool = "move" | "rotate" | "line" | "camera" | "prop";
const TOOLS: [Tool, string][] = [["move", "Move"], ["rotate", "Rotate facing"], ["line", "Action line"], ["camera", "Camera side"], ["prop", "Add seat / prop"]];
const MW = 640, MH = 440; // the map's drawing size (16:11, as lib/blocking.ts measures it)
const cid = (i: number) => "C" + String(i + 1).padStart(2, "0");
const clampU = (v: number) => Math.min(0.97, Math.max(0.03, v));
const range = (idx: number[]) => !idx.length ? "no clips yet" : `${cid(idx[0])}${idx.length > 1 ? `–${cid(idx[idx.length - 1])}` : ""} · ${idx.length} clip${idx.length > 1 ? "s" : ""}`;
/** Where someone stands, in two words, for the who-moved-where grid. */
const where = (s: CastState) => !s.present ? "Not here" : `${s.x < 0.36 ? "Left" : s.x > 0.64 ? "Right" : "Centre"}, ${s.y < 0.36 ? "back" : s.y > 0.64 ? "front" : "middle"}`;
const moved = (a?: CastState, b?: CastState) => !a || !b ? !!a !== !!b : a.present !== b.present || Math.hypot(a.x - b.x, a.y - b.y) > 0.04 || Math.abs(((a.facing - b.facing + 540) % 360) - 180) > 20 || a.note !== b.note;

function MapView({ e, loc, i, tool, sel, setSel }: { e: Episode; loc: EpisodeLocation; i: number; tool: Tool; sel: string | null; setSel: (s: string | null) => void }) {
  const svg = useRef<SVGSVGElement>(null);
  const drag = useRef<{ kind: "cast" | "prop" | "line"; id?: string; dx?: number; dy?: number; x1?: number; y1?: number } | null>(null);
  const [draft, setDraft] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  const cast = E.castOf(e), state = stateAt(e, i), line = actionLine(loc, cast, state);
  const half = cameraHalf(line, loc.cameraSide).map(p => `${p.x * MW},${p.y * MH}`).join(" ");
  const at = (ev: { clientX: number; clientY: number }) => { const r = svg.current!.getBoundingClientRect(); return { x: (ev.clientX - r.left) / r.width, y: (ev.clientY - r.top) / r.height }; };
  // line drawn across the whole map, and the camera label on the camera's side
  const dx = (line.x2 - line.x1) * MW, dy = (line.y2 - line.y1) * MH, L = Math.hypot(dx, dy) || 1, ux = dx / L, uy = dy / L;
  const mx = ((line.x1 + line.x2) / 2) * MW, my = ((line.y1 + line.y2) / 2) * MH;
  let nx = -uy, ny = ux; if (sideOf(line, { x: (mx + nx * 20) / MW, y: (my + ny * 20) / MH }) !== loc.cameraSide) { nx = -nx; ny = -ny; }
  const camX = Math.min(MW - 110, Math.max(110, mx + nx * 1000)), camY = Math.min(MH - 22, Math.max(22, my + ny * 1000)); // at the map edge on the camera side
  const facingTo = (s: CastState, p: { x: number; y: number }) => ((Math.atan2((p.x - s.x) * 16, -(p.y - s.y) * 11) * 180) / Math.PI + 360) % 360;

  const down = async (ev: RPointerEvent<SVGSVGElement>) => {
    const p = at(ev), target = (ev.target as Element).closest("[data-cast],[data-prop]") as HTMLElement | null;
    const castId = target?.getAttribute("data-cast") || null, propId = target?.getAttribute("data-prop") || null;
    if (tool === "camera") { loc.cameraSide = sideOf(line, p); save(); emit(); return; }
    if (tool === "prop" && !castId && !propId) {
      const label = (await ask({ title: "Add a seat or prop", ok: "Add", input: { label: "What is it? (e.g. Iron gate, Bench, Stair down)" } }))?.trim();
      if (label) { const id = uid(); loc.props.push({ id, label: label.slice(0, 40), x: clampU(p.x - 0.07), y: clampU(p.y - 0.04), w: 0.14, h: 0.08 }); setSel(id); save(); emit(); }
      return;
    }
    if (tool === "line") { drag.current = { kind: "line", x1: p.x, y1: p.y }; setDraft({ x1: p.x, y1: p.y, x2: p.x, y2: p.y }); svg.current!.setPointerCapture(ev.pointerId); return; }
    if (castId) {
      setSel(castId); E.ownState(e, i);
      if (tool === "rotate") { E.ownState(e, i)[castId].facing = Math.round(facingTo(E.ownState(e, i)[castId], p)); emit(); }
      drag.current = { kind: "cast", id: castId }; svg.current!.setPointerCapture(ev.pointerId); return;
    }
    if (propId) { const pr = loc.props.find(x => x.id === propId)!; setSel(propId); drag.current = { kind: "prop", id: propId, dx: p.x - pr.x, dy: p.y - pr.y }; svg.current!.setPointerCapture(ev.pointerId); return; }
    setSel(null);
  };
  const move = (ev: RPointerEvent<SVGSVGElement>) => {
    const d = drag.current; if (!d) return; const p = at(ev);
    if (d.kind === "line") { setDraft({ x1: d.x1!, y1: d.y1!, x2: p.x, y2: p.y }); return; }
    if (d.kind === "cast") { const s = E.ownState(e, i)[d.id!]; if (tool === "rotate") s.facing = Math.round(facingTo(s, p)); else { s.x = clampU(p.x); s.y = clampU(p.y); s.present = true; } emit(); return; }
    const pr = loc.props.find(x => x.id === d.id); if (pr) { pr.x = clampU(p.x - d.dx!); pr.y = clampU(p.y - d.dy!); emit(); }
  };
  const up = () => {
    const d = drag.current; drag.current = null;
    if (d?.kind === "line" && draft) { if (Math.hypot(draft.x2 - draft.x1, draft.y2 - draft.y1) > 0.04) loc.line = draft; setDraft(null); }
    if (d) { save(); emit(); }
  };
  const key = (ev: RKeyboardEvent, kind: "cast" | "prop", id: string) => {
    const step = ev.shiftKey ? 0.06 : 0.02, mv = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[ev.key];
    if (kind === "cast") {
      const s = E.ownState(e, i)[id];
      if (mv) { s.x = clampU(s.x + mv[0]); s.y = clampU(s.y + mv[1]); s.present = true; }
      else if (ev.key === "[" || ev.key === "]") s.facing = (s.facing + (ev.key === "]" ? 15 : 345)) % 360;
      else return;
    } else {
      const pr = loc.props.find(x => x.id === id); if (!pr) return;
      if (mv) { pr.x = clampU(pr.x + mv[0]); pr.y = clampU(pr.y + mv[1]); }
      else if (ev.key === "Delete" || ev.key === "Backspace") { loc.props = loc.props.filter(x => x.id !== id); setSel(null); }
      else return;
    }
    ev.preventDefault(); save(); emit();
  };
  const ln = draft || line;
  return (
    <svg ref={svg} className={"bk-map tool-" + tool} viewBox={`0 0 ${MW} ${MH}`} role="application" aria-label={`Top-down map of ${loc.name} at the end of ${cid(i)}. Select a character or set piece, then use the arrow keys to move it and [ ] to turn it.`}
      onPointerDown={ev => void down(ev)} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
      <rect className="bk-floor" x="0" y="0" width={MW} height={MH} rx="12" />
      <polygon className="bk-camzone" points={half} />
      {loc.props.map(pr => (
        <g key={pr.id} data-prop={pr.id} tabIndex={0} role="button" aria-label={`${pr.label} (set piece)`} className={"bk-prop" + (sel === pr.id ? " sel" : "")} onKeyDown={ev => key(ev, "prop", pr.id)} onFocus={() => setSel(pr.id)}>
          <rect x={pr.x * MW} y={pr.y * MH} width={pr.w * MW} height={pr.h * MH} rx="5" />
          <text x={(pr.x + pr.w / 2) * MW} y={(pr.y + pr.h / 2) * MH + 6} textAnchor="middle">{pr.label}</text>
        </g>))}
      <line className="bk-line" x1={((ln.x1 + ln.x2) / 2) * MW - ux * 2000} y1={((ln.y1 + ln.y2) / 2) * MH - uy * 2000} x2={((ln.x1 + ln.x2) / 2) * MW + ux * 2000} y2={((ln.y1 + ln.y2) / 2) * MH + uy * 2000} />
      {draft && <line className="bk-line draft" x1={draft.x1 * MW} y1={draft.y1 * MH} x2={draft.x2 * MW} y2={draft.y2 * MH} />}
      {cast.filter(c => state[c.id]?.present).map(c => { const s = state[c.id]; const x = s.x * MW, y = s.y * MH; return (
        <g key={c.id} data-cast={c.id} tabIndex={0} role="button" aria-label={`${c.name}, facing ${Math.round(s.facing)} degrees`} className={"bk-token" + (sel === c.id ? " sel" : "")}
          onKeyDown={ev => key(ev, "cast", c.id)} onFocus={() => setSel(c.id)}>
          <g transform={`rotate(${s.facing} ${x} ${y})`}><path d={`M ${x - 9} ${y - 24} L ${x} ${y - 39} L ${x + 9} ${y - 24} Z`} fill={c.color} /></g>
          <circle cx={x} cy={y} r="23" fill={c.color} />
          <text x={x} y={y + 7} textAnchor="middle" className="bk-initial">{c.name.trim().charAt(0).toUpperCase() || "?"}</text>
          <text x={x} y={y + 46} textAnchor="middle" className="bk-name">{c.name}</text>
        </g>); })}
      <g className="bk-cam" transform={`translate(${camX - 100} ${camY - 10})`}>
        <path d="M0 4h16v13H0zM16 8l8-4v13l-8-4" />
        <text x="30" y="16">Camera · {describeBlocking(state, cast, loc).camera.replace(/^Camera on the | of the action line$/g, "")}</text>
      </g>
    </svg>
  );
}

export function BlockingPanel({ e }: { e: Episode }) {
  const locs = E.locationsOf(e), cast = E.castOf(e), rules = E.rulesOf(e);
  const [locId, setLocId] = useState<string | null>(null), [tool, setTool] = useState<Tool>("move"), [sel, setSel] = useState<string | null>(null);
  const [clipSel, setClipSel] = useState<number | null>(null), [editCast, setEditCast] = useState<string | null>(null), [ruleScope, setRuleScope] = useState<"show" | "scene" | "clip">("scene");
  const loc = locs.find(l => l.id === locId) || locs[0];
  const idx = loc ? e.clips.map((c, k) => (c.locationId === loc.id ? k : -1)).filter(k => k >= 0) : [];
  const i = clipSel != null && idx.includes(clipSel) ? clipSel : idx[0] ?? -1, clip = e.clips[i];
  const unplaced = e.clips.map((c, k) => (!c.locationId || !locs.some(l => l.id === c.locationId) ? k : -1)).filter(k => k >= 0);
  const state = i >= 0 ? stateAt(e, i) : {}, words = loc && i >= 0 ? describeBlocking(state, cast, loc) : null;
  const ec = cast.find(c => c.id === editCast);
  const change = (f: () => void) => { f(); save(); emit(); };
  if (!locs.length) return (
    <div className="bk-empty">
      <p><strong>No locations yet.</strong> Plan the clips (Claude fills in the cast, locations, rules and positions), or add a location to start blocking by hand.</p>
      <button type="button" className="btn primary" onClick={() => { const id = E.addLocation(e); e.clips.forEach(c => { c.locationId ||= id; }); setLocId(id); save(); emit(); }}>Add a location</button>
    </div>);
  return (
    <div className="bk">
      <aside className="bk-left">
        <div><div className="ep-cap">Locations</div>
          <div className="bk-locs">{locs.map(l => { const n = e.clips.map((c, k) => (c.locationId === l.id ? k : -1)).filter(k => k >= 0); return (
            <button key={l.id} type="button" className={"bk-loc" + (l.id === loc?.id ? " on" : "")} aria-pressed={l.id === loc?.id} onClick={() => { setLocId(l.id); setClipSel(null); setSel(null); }}><strong>{l.name}</strong><span>{range(n)}</span></button>); })}
            <button type="button" className="bk-add" onClick={() => setLocId(E.addLocation(e))}>+ Add location</button></div>
          {loc && <div className="bk-locedit">
            <input aria-label="Location name" value={loc.name} onChange={ev => change(() => { loc.name = ev.target.value; })} />
            <textarea aria-label="Location layout" rows={2} placeholder="Fixed layout: doors, stairs, furniture" value={loc.desc} onChange={ev => change(() => { loc.desc = ev.target.value; })} />
            <button type="button" className="ep-link" onClick={() => { E.removeLocation(e, loc.id); setLocId(null); }}>Delete location</button>
          </div>}
          {unplaced.length > 0 && <p className="ep-sub">No location yet: {unplaced.map(cid).join(", ")}. <button type="button" className="ep-link" onClick={() => change(() => { unplaced.forEach(k => { e.clips[k].locationId = loc.id; }); })}>Put them in {loc.name}</button></p>}
        </div>
        <div><div className="ep-cap">Cast</div>
          <div className="bk-cast">{cast.map(c => (
            <button key={c.id} type="button" className={"bk-person" + (editCast === c.id ? " on" : "")} onClick={() => setEditCast(editCast === c.id ? null : c.id)}>
              <span className="bk-dot" style={{ background: c.color }}>{c.name.charAt(0).toUpperCase()}</span>
              <span><strong>{c.name}</strong><span>{c.prop ? `${c.prop}: ${c.propHand || "either"} hand` : c.look ? "look set" : "add a look"}</span></span></button>))}
            <button type="button" className="bk-add" onClick={() => setEditCast(E.addCast(e))}>+ Add character</button></div>
          {ec && <div className="bk-castedit">
            <input aria-label="Name" value={ec.name} onChange={ev => change(() => { ec.name = ev.target.value; })} />
            <textarea aria-label="Look" rows={2} placeholder="Look: face, hair, age, build, wardrobe — sent with every clip" value={ec.look} onChange={ev => change(() => { ec.look = ev.target.value; })} />
            <div className="bk-row"><input aria-label="Prop" placeholder="Prop (e.g. torch)" value={ec.prop} onChange={ev => change(() => { ec.prop = ev.target.value; })} />
              <select aria-label="Prop hand" value={ec.propHand} onChange={ev => change(() => { ec.propHand = ev.target.value as typeof ec.propHand; })}><option value="">Either hand</option><option value="right">Right hand</option><option value="left">Left hand</option></select></div>
            <button type="button" className="ep-link" onClick={() => { E.removeCast(e, ec.id); setEditCast(null); }}>Remove {ec.name}</button>
          </div>}
        </div>
        <div><div className="ep-cap">Map tools</div>
          <div className="bk-tools" role="radiogroup" aria-label="Map tool">{TOOLS.map(([t, n]) => <button key={t} type="button" role="radio" aria-checked={tool === t} onClick={() => setTool(t)}>{n}</button>)}
            {loc?.line && <button type="button" onClick={() => change(() => { delete loc.line; })}>Auto line</button>}
            {sel && loc?.props.some(p => p.id === sel) && <button type="button" onClick={() => { change(() => { loc.props = loc.props.filter(p => p.id !== sel); }); setSel(null); }}>Delete set piece</button>}</div>
          <p className="ep-sub">{{ move: "Drag people and set pieces. Arrow keys move the selected one.", rotate: "Drag from a person toward where they should face. [ and ] turn the selected one.", line: "Drag across the map to draw the 180° line. Auto puts it between the first two people.", camera: "Click the side of the line the camera must stay on.", prop: "Click the map to place a seat, door or prop." }[tool]}</p>
        </div>
      </aside>

      <section className="bk-centre">
        <div className="bk-centre-head"><div><strong>{loc?.name} · top-down · end of {i >= 0 ? cid(i) : "—"}</strong><p className="ep-sub">{clip ? (clip.handoff || clip.shot).slice(0, 110) : "Set clips to this location in Script & clips, or with the button on the left."}</p></div>
          <div className="bk-tabs">{idx.map(k => <button key={k} type="button" aria-pressed={k === i} onClick={() => setClipSel(k)}>{cid(k)}</button>)}</div></div>
        {loc && i >= 0 ? <MapView e={e} loc={loc} i={i} tool={tool} sel={sel} setSel={setSel} /> : <div className="cr-ph">No clips in this location yet.</div>}
        <div className="bk-legend"><span>▲ Triangle = facing</span><span>Dashed line = action line (180°)</span><span>Blue zone = camera side</span></div>
      </section>

      <aside className="bk-right">
        {i >= 0 && <div>
          <div className="bk-head-row"><span className="ep-cap">State at end of {cid(i)}</span>{i > 0 && <button type="button" className="ep-link" onClick={() => E.copyPrevState(e, i)}>Copy from {cid(i - 1)}</button>}</div>
          {!e.clips[i].state && <p className="ep-sub">Carried over from an earlier clip — change anything to give {cid(i)} its own.</p>}
          <div className="bk-states">{cast.map(c => { const s = state[c.id]; const line = words?.lines.find(l => l.startsWith(c.name + " ")); return (
            <div key={c.id} className="bk-state">
              <label className="bk-present"><input type="checkbox" checked={!!s?.present} onChange={ev => E.setCastState(e, i, c.id, { present: ev.target.checked })} /><strong style={{ color: c.color }}>{c.name}</strong></label>
              {s?.present && <><input aria-label={`${c.name} note`} placeholder="Pose, what's in hand…" value={s.note} onChange={ev => E.setCastState(e, i, c.id, { note: ev.target.value })} />
                {line && <span className="bk-words">{line}</span>}</>}
            </div>); })}</div>
          {words && <p className="bk-words">{words.camera}.</p>}
        </div>}
        <div>
          <div className="ep-cap">Continuity rules</div>
          <div className="bk-rules">{rules.filter(r => r.scope === "show" || (r.scope === "scene" && r.locationId === loc?.id) || (r.scope === "clip" && r.clipId === clip?.id)).map(r => (
            <div key={r.id} className={"bk-rule" + (r.locked ? " locked" : "")}>
              <textarea aria-label="Rule" rows={1} value={r.text} placeholder="e.g. Kade stays on Mira's left while they face the gate" onChange={ev => change(() => { r.text = ev.target.value; })} />
              <div className="bk-rule-meta"><span>{r.scope === "show" ? "Whole show" : r.scope === "scene" ? `Scene · ${loc?.name}` : `Clip ${cid(e.clips.findIndex(c => c.id === r.clipId))}`}</span>
                <button type="button" className="ep-link" aria-pressed={r.locked} onClick={() => change(() => { r.locked = !r.locked; })}>{r.locked ? "Locked · used in prompts" : "Unlocked · not used"}</button>
                <button type="button" className="ep-link" onClick={() => E.removeRule(e, r.id)}>Remove</button></div>
            </div>))}</div>
          <div className="bk-addrule"><select aria-label="Rule scope" value={ruleScope} onChange={ev => setRuleScope(ev.target.value as typeof ruleScope)}><option value="clip">This clip</option><option value="scene">This scene</option><option value="show">Whole show</option></select>
            <button type="button" className="bk-add" disabled={ruleScope !== "show" && !clip} onClick={() => E.addRule(e, ruleScope, clip)}>+ Add rule</button></div>
        </div>
      </aside>

      {idx.length > 0 && cast.length > 0 && <section className="bk-moves" aria-label="Who moved where, clip by clip">
        <strong>Who moved where, clip by clip</strong>
        <div className="ep-tl-scroll"><table><thead><tr><th scope="col"><span className="sr">Character</span></th>{idx.map(k => <th key={k} scope="col" className={k === i ? "on" : ""}>{cid(k)}</th>)}</tr></thead>
          <tbody>{cast.map(c => <tr key={c.id}><th scope="row" style={{ color: c.color }}>{c.name}</th>{idx.map((k, n) => { const s = stateAt(e, k)[c.id], prev = n > 0 ? stateAt(e, idx[n - 1])[c.id] : undefined, ch = n > 0 && moved(prev, s); return (
            <td key={k} className={(k === i ? "on " : "") + (ch ? "changed" : "")}><button type="button" onClick={() => setClipSel(k)}>{s ? (s.present ? s.note || where(s) : "Not here") : "—"}</button></td>); })}</tr>)}</tbody></table></div>
      </section>}
    </div>
  );
}
