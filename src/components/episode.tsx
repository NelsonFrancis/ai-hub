/* Seamless Episode (Create page → Episode): the episode list, and the run screen laid out like the Workflows design —
   stage strip, seam viewer with a seam-loop player, the seam inspector (Seam / Clip / Takes), and the timeline.
   Logic lives in lib/episode.ts. */
import { useEffect, useRef, useState } from "react";
import type { Episode, EpisodeClip } from "../types";
import { useStore, emit, save, ui } from "../lib/state";
import * as E from "../lib/episode";
import { videoModels } from "../lib/create";
import { getVideo } from "../lib/videostore";
import { seamState, SEAM_CHECKS, clock, type SeamState } from "../lib/media";
import { rulesFor } from "../lib/blocking";
import { BlockingPanel } from "./blocking";

const SEAM_COLOR: Record<SeamState, string> = { pass: "#3DD68C", flag: "#F2A93B", scene: "#9B7BFF", pending: "#4A5263" };
const SEAM_TEXT: Record<SeamState, string> = { pass: "Passed", flag: "Flagged", scene: "Scene cut", pending: "Pending" };
const cid = (i: number) => "C" + String(i + 1).padStart(2, "0");

/** A finished take's MP4 as an object URL (null until loaded, or when it isn't in this browser). */
function useVideoUrl(jobId?: string) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let u: string | null = null, live = true; setUrl(null);
    if (jobId) void getVideo(jobId).then(b => { if (live && b) { u = URL.createObjectURL(b); setUrl(u); } });
    return () => { live = false; if (u) URL.revokeObjectURL(u); };
  }, [jobId]);
  return url;
}
function useFrame(jobId: string | undefined, which: "first" | "last") {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => { let live = true; setSrc(null); if (jobId) void E.grabFrame(jobId, which).then(s => { if (live) setSrc(s); }); return () => { live = false; }; }, [jobId, which]);
  return src;
}
const readyJob = (c?: EpisodeClip) => (c && E.clipReady(c) ? E.chosenTake(c)?.jobId : undefined);
function seamOf(e: Episode, i: number): SeamState { const a = e.clips[i], b = e.clips[i + 1]; return b ? seamState(b, a.seam, E.clipReady(a) && E.clipReady(b) && !b.stale) : "pending"; }

/* ---------- list ---------- */
function EpisodeList() {
  const list = E.episodes();
  return (
    <section className="ep-list">
      <div className="ep-list-head"><div><h2>Seamless episodes</h2><p>Turn a script into a chain of clips. Each clip starts from the last frame of the one before, so the cuts stay seamless.</p></div>
        <button type="button" className="btn primary" id="epNew" onClick={E.newEpisode}>New episode</button></div>
      {list.length ? <div className="ep-cards">{list.map(e => {
        const made = e.clips.filter(E.clipReady).length;
        return (
          <article key={e.id} className="ep-card">
            <button type="button" className="ep-card-open" onClick={() => E.openEpisode(e.id)}>
              <strong>{e.title}</strong>
              <span>{e.clips.length ? `${made} of ${e.clips.length} clips made · ${clock(E.timeline(e).total)}` : "Not planned yet"}</span>
              <span className="ep-card-model">{videoModels.list.find(m => m.id === e.model)?.name || e.model} · {e.resolution} · {e.aspect}</span>
            </button>
            <button type="button" className="cr-x ep-card-del" aria-label={`Delete ${e.title}`} onClick={() => E.deleteEpisode(e.id)}>✕</button>
          </article>);
      })}</div> : <p className="cr-empty">No episodes yet. Episodes are kept in this browser.</p>}
    </section>
  );
}

/* ---------- plan: script, settings, editable clips ---------- */
function Planner({ e }: { e: Episode }) {
  const m = videoModels.list.find(x => x.id === e.model) || videoModels.list[0];
  const busy = E.planning.has(e.id), running = E.isRunning(e.id);
  const set = (f: () => void) => { f(); save(); emit(); };
  return (
    <div className="ep-plan">
      <label className="ep-label" htmlFor="epScript">Script or idea</label>
      <textarea id="epScript" className="ep-script" rows={5} placeholder="Paste the episode script — scenes, action, dialogue — or describe the story in a few sentences." value={e.script} onChange={ev => set(() => { e.script = ev.target.value; })} />
      <div className="cr-bar">
        {m ? <>
          <label className="cr-pick"><span className="sr">Model</span><select aria-label="Model" value={m.id} onChange={ev => E.setEpisodeModel(e, ev.target.value)}>{videoModels.list.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
          <label className="cr-pick"><span className="sr">Quality</span><select aria-label="Quality" value={e.resolution} onChange={ev => set(() => { e.resolution = ev.target.value; })}>{m.resolutions.map(r => <option key={r}>{r}</option>)}</select></label>
          <label className="cr-pick"><span className="sr">Shape</span><select aria-label="Shape" value={e.aspect} onChange={ev => set(() => { e.aspect = ev.target.value; })}>{m.aspects.map(r => <option key={r}>{r}</option>)}</select></label>
          <label className="cr-pick"><span className="sr">Clip length</span><select aria-label="Clip length" value={e.seconds} onChange={ev => set(() => { e.seconds = +ev.target.value; })}>{m.durations.map(n => <option key={n} value={n}>{n} sec clips</option>)}</select></label>
        </> : <span className="cr-pick ro">{videoModels.state === "error" ? "Couldn't load video models" : "Loading models…"}</span>}
        <span className="spacer" />
        <button type="button" className="btn primary" id="epPlan" disabled={busy || running} onClick={() => void E.planClips(e)}>{busy ? "Planning…" : e.clips.length ? "Plan again" : "Plan clips"}</button>
      </div>
      {e.clips.length > 0 && <ol className="ep-clips" aria-label="Clips">
        {e.clips.map((c, i) => {
          const t = E.chosenTake(c);
          return (
            <li key={c.id} className={"ep-clip" + (c.stale ? " stale" : "")}>
              <div className="ep-clip-head">
                <strong>{cid(i)}</strong>
                {i > 0 && <button type="button" className={"ep-chip" + (c.sceneCut ? " scene" : "")} title="Chained clips start from the previous clip's last frame" onClick={() => set(() => { c.sceneCut = !c.sceneCut; if (!c.sceneCut && E.clipReady(c)) c.stale = true; })}>{c.sceneCut ? "New scene" : "Chained"}</button>}
                {E.locationsOf(e).length > 0 && <select aria-label={`${cid(i)} location`} value={c.locationId || ""} onChange={ev => set(() => { c.locationId = ev.target.value || undefined; })}><option value="">No location</option>{E.locationsOf(e).map(l => <option key={l.id} value={l.id}>{l.name}</option>)}</select>}
                <select aria-label={`${cid(i)} length`} value={c.seconds} onChange={ev => set(() => { c.seconds = +ev.target.value; })}>{(m?.durations || [c.seconds]).map(n => <option key={n} value={n}>{n}s</option>)}</select>
                <span className={"ep-status " + (c.stale ? "stale" : t?.status || "none")}>{c.stale ? "Out of date" : t ? { pending: "Queued", in_progress: "Rendering…", completed: "Made", failed: "Failed" }[t.status] : "Not made"}</span>
                <span className="spacer" />
                <button type="button" className="ep-mini" aria-label={`Move ${cid(i)} up`} disabled={i === 0} onClick={() => E.moveClip(e, i, -1)}>↑</button>
                <button type="button" className="ep-mini" aria-label={`Move ${cid(i)} down`} disabled={i === e.clips.length - 1} onClick={() => E.moveClip(e, i, 1)}>↓</button>
                <button type="button" className="ep-mini" aria-label={`Remove ${cid(i)}`} onClick={() => E.removeClip(e, i)}>✕</button>
              </div>
              <textarea aria-label={`${cid(i)} shot`} rows={2} value={c.shot} placeholder="What happens in this clip — characters, action, setting, camera, light, sound" onChange={ev => set(() => { c.shot = ev.target.value; })} />
              <input aria-label={`${cid(i)} handoff`} value={c.handoff} placeholder="Handoff: the action still moving at the end, which the next clip continues" onChange={ev => set(() => { c.handoff = ev.target.value; })} />
            </li>);
        })}
      </ol>}
      {e.clips.length > 0 && <button type="button" className="btn ep-add" onClick={() => E.addClip(e)}>+ Add clip</button>}
      {!e.clips.length && <p className="cr-note">Or <button type="button" className="ep-link" onClick={() => E.addClip(e)}>write the clips yourself</button>.</p>}
    </div>
  );
}

/* ---------- seam viewer ---------- */
/** Seam loop: the last 2 s of the outgoing clip, then the first 2 s of the incoming one, over and over. */
function SeamLoop({ outId, inId, playing }: { outId?: string; inId?: string; playing: boolean }) {
  const a = useVideoUrl(outId), b = useVideoUrl(inId);
  const va = useRef<HTMLVideoElement>(null), vb = useRef<HTMLVideoElement>(null);
  const [side, setSide] = useState<"out" | "in">("out");
  useEffect(() => {
    const A = va.current, B = vb.current; if (!A || !B || !a || !b) return;
    if (!playing) { A.pause(); B.pause(); return; }
    let phase: "out" | "in" = "out";
    const startOut = () => { phase = "out"; setSide("out"); B.pause(); A.currentTime = Math.max(0, (A.duration || 2) - 2); void A.play().catch(() => undefined); };
    const startIn = () => { phase = "in"; setSide("in"); A.pause(); B.currentTime = 0; void B.play().catch(() => undefined); };
    const ta = () => { if (phase === "out" && A.duration && A.currentTime >= A.duration - 0.06) startIn(); };
    const tb = () => { if (phase === "in" && B.currentTime >= Math.min(2, (B.duration || 2) - 0.06)) startOut(); };
    A.addEventListener("timeupdate", ta); A.addEventListener("ended", startIn); B.addEventListener("timeupdate", tb); B.addEventListener("ended", startOut);
    if (A.readyState >= 1) startOut(); else A.addEventListener("loadedmetadata", startOut, { once: true });
    return () => { A.removeEventListener("timeupdate", ta); A.removeEventListener("ended", startIn); B.removeEventListener("timeupdate", tb); B.removeEventListener("ended", startOut); A.pause(); B.pause(); };
  }, [a, b, playing]);
  if (!playing) return null;
  return (
    <div className="ep-loop" aria-label="Seam loop">
      {a && b ? <><video ref={va} src={a} muted playsInline hidden={side !== "out"} /><video ref={vb} src={b} muted playsInline hidden={side !== "in"} />
        <span className="ep-loop-tag">{side === "out" ? "Outgoing · last 2 s" : "Incoming · first 2 s"}</span></>
        : <div className="cr-ph">Both clips need to be made and kept on this device.</div>}
    </div>
  );
}
function Frame({ jobId, which, label, title, accent }: { jobId?: string; which: "first" | "last"; label: string; title: string; accent?: string }) {
  const src = useFrame(jobId, which);
  return (
    <figure className="ep-frame" style={accent ? { borderColor: accent } : undefined}>
      {src ? <img src={src} alt={`${title} — ${label}`} /> : <div className="cr-ph">{jobId ? "Loading frame…" : "Not made yet"}</div>}
      <figcaption><span>{label}</span><strong>{title}</strong></figcaption>
    </figure>
  );
}
function SeamView({ e }: { e: Episode }) {
  const s = Math.min(E.view.seam, Math.max(0, e.clips.length - 2)), a = e.clips[s], b = e.clips[s + 1];
  const [loop, setLoop] = useState(false);
  useEffect(() => setLoop(false), [s]);
  const st = seamOf(e, s), { starts } = E.timeline(e);
  if (!b) return <div className="ep-seam"><p className="cr-note">An episode needs two clips or more to have seams. {a && E.clipReady(a) ? "Your clip is made — open the review cut to watch it." : ""}</p></div>;
  return (
    <div className="ep-seam">
      <div className="ep-seam-head"><div><strong>Seam loop · {cid(s)} → {cid(s + 1)}</strong><p>The last frame of the outgoing clip next to the first frame of the incoming clip{b.sceneCut ? " — a scene cut, so they aren't chained." : "."}</p></div><span className="ep-mono">{clock(starts[s + 1])}</span></div>
      {loop ? <SeamLoop outId={readyJob(a)} inId={readyJob(b)} playing={loop} />
        : <div className="ep-frames">
          <Frame jobId={readyJob(a)} which="last" label="Outgoing · last frame" title={cid(s)} />
          <div className="ep-cut" aria-hidden="true"><svg viewBox="0 0 24 24" width="22" height="22"><path d="M5 12h14M13 6l6 6-6 6" fill="none" stroke="currentColor" strokeWidth="1.8" /></svg><span className="ep-mono">{b.sceneCut ? "scene cut" : "chained"}</span></div>
          <Frame jobId={readyJob(b)} which="first" label="Incoming · first frame" title={cid(s + 1)} accent={SEAM_COLOR[st]} />
        </div>}
      <div className="ep-seam-nav">
        <button type="button" className="ep-mini big" aria-label="Previous seam" disabled={s === 0} onClick={() => { E.view.seam = s - 1; emit(); }}>‹</button>
        <button type="button" className="ep-play" aria-label={loop ? "Stop seam loop" : "Play seam loop"} aria-pressed={loop} onClick={() => setLoop(!loop)}>{loop ? "■" : "▶"}</button>
        <button type="button" className="ep-mini big" aria-label="Next seam" disabled={s >= e.clips.length - 2} onClick={() => { E.view.seam = s + 1; emit(); }}>›</button>
        <span className="ep-hint">Shortcuts: ← → seams · R regenerate · A accept</span>
      </div>
    </div>
  );
}

/* ---------- inspector ---------- */
function Inspector({ e }: { e: Episode }) {
  const s = Math.min(E.view.seam, Math.max(0, e.clips.length - 2)), a = e.clips[s], b = e.clips[s + 1] || a, bi = e.clips[s + 1] ? s + 1 : s;
  const st = seamOf(e, s), running = E.isRunning(e.id), tab = E.view.tab;
  const setTab = (t: typeof E.view.tab) => { E.view.tab = t; emit(); };
  const regen = () => void E.regenerate(e, bi, E.view.correction);
  return (
    <aside className="ep-insp" aria-label="Seam inspector">
      <div className="ep-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === "seam"} onClick={() => setTab("seam")}>Seam</button>
        <button type="button" role="tab" aria-selected={tab === "clip"} onClick={() => setTab("clip")}>Clip {cid(bi)}</button>
        <button type="button" role="tab" aria-selected={tab === "takes"} onClick={() => setTab("takes")}>Takes ({b.takes.length})</button>
      </div>
      {tab === "seam" && e.clips[s + 1] && <>
        <div><div className="ep-insp-title"><strong>Seam {cid(s)} → {cid(s + 1)}</strong><span className="ep-pill" style={{ color: SEAM_COLOR[st], background: SEAM_COLOR[st] + "22" }}>{SEAM_TEXT[st]}</span></div>
          <p className="ep-sub">{b.sceneCut ? "Scene cut — the next clip starts fresh" : "Chained — the next clip starts from this clip's last frame"}</p></div>
        <div className="ep-box"><span className="ep-cap">Handoff action</span><div>{a.handoff || <em>None written</em>}</div></div>
        <div className="ep-checks"><span className="ep-cap">Seam check — click to mark ✓ or !</span>
          {SEAM_CHECKS.map((name, k) => { const v = a.seam.checks[k] || ""; return (
            <button key={k} type="button" className={"ep-check " + (v || "none")} aria-label={`${name}: ${v === "ok" ? "fine" : v === "flag" ? "problem" : "not checked"}`} onClick={() => E.cycleCheck(e, s, k)}>
              <span className="ep-mark">{v === "ok" ? "✓" : v === "flag" ? "!" : "·"}</span>{name}</button>); })}
        </div>
        {rulesFor(e, b).length > 0 && <div className="ep-box"><span className="ep-cap">Locked rules (sent with every clip)</span>
          <ul className="ep-rules">{rulesFor(e, b).map(r => <li key={r.id}>{r.text}</li>)}</ul></div>}
        <div className="ep-acts">
          <button type="button" className="btn primary" id="epRegen" disabled={running} onClick={regen}>{running ? "Working…" : `Regenerate ${cid(bi)} fresh`}</button>
          {s + 1 < e.clips.length && <button type="button" className="btn" onClick={() => { b.sceneCut = !b.sceneCut; if (!b.sceneCut && E.clipReady(b)) b.stale = true; save(); emit(); }}>{b.sceneCut ? "Chain these" : "Make it a scene cut"}</button>}
          <button type="button" className="btn" id="epAccept" onClick={() => E.setSeam(e, s, "passed")}>{st === "flag" ? "Accept anyway" : "Accept"}</button>
          {st !== "flag" && <button type="button" className="btn" onClick={() => E.setSeam(e, s, "flagged")}>Flag</button>}
        </div>
        <label className="ep-cap" htmlFor="epFix">Correction for this seam</label>
        <div className="ep-fix"><input id="epFix" placeholder="e.g. Kade stays on Mira's left, keep the torch in his right hand" value={E.view.correction} onChange={ev => { E.view.correction = ev.target.value; emit(); }} onKeyDown={ev => { if (ev.key === "Enter" && E.view.correction.trim()) regen(); }} />
          <button type="button" className="btn" disabled={running || !E.view.correction.trim()} onClick={regen}>Send</button></div>
        <p className="ep-sub">Sending makes a new take of {cid(bi)} with your correction. Clips after it are marked out of date.</p>
      </>}
      {tab === "seam" && !e.clips[s + 1] && <p className="ep-sub">Add a second clip to review a seam.</p>}
      {tab === "clip" && <>
        <label className="ep-cap" htmlFor="epShot">{cid(bi)} · what happens</label>
        <textarea id="epShot" rows={5} className="ep-script" value={b.shot} onChange={ev => { b.shot = ev.target.value; save(); emit(); }} />
        <label className="ep-cap" htmlFor="epHand">Handoff into the next clip</label>
        <input id="epHand" className="ep-input" value={b.handoff} onChange={ev => { b.handoff = ev.target.value; save(); emit(); }} />
        {E.chosenTake(b) && <details className="ep-box"><summary className="ep-cap">Prompt sent for the chosen take</summary><p className="ep-prompt">{E.chosenTake(b)!.prompt}</p></details>}
        <div className="ep-acts"><button type="button" className="btn" disabled={running} onClick={() => E.regenerateFrom(e, bi)}>Regenerate from here</button></div>
      </>}
      {tab === "takes" && (b.takes.length ? <ul className="ep-takes">{b.takes.map((t, k) => (
        <li key={k} className={k === b.chosen ? "on" : ""}>
          <span>Take {k + 1}</span><span className={"ep-status " + t.status}>{{ pending: "Queued", in_progress: "Rendering…", completed: "Made", failed: "Failed" }[t.status]}</span>
          {t.error && <span className="ep-err">{t.error}</span>}
          <span className="spacer" />
          {t.status === "completed" && (k === b.chosen ? <strong className="ep-sub">In use</strong> : <button type="button" className="btn" onClick={() => E.chooseTake(e, bi, k)}>Use this take</button>)}
        </li>))}</ul> : <p className="ep-sub">No takes yet — press Run.</p>)}
    </aside>
  );
}

/* ---------- timeline ---------- */
function Timeline({ e }: { e: Episode }) {
  const { total } = E.timeline(e), marks = [0, 0.25, 0.5, 0.75, 1].map(f => clock(total * f));
  return (
    <section className="ep-tl" aria-label="Timeline">
      <div className="ep-tl-head"><strong>Timeline · {clock(total)} · {e.clips.length} clips · {Math.max(0, e.clips.length - 1)} seams</strong>
        <div className="ep-legend">{(["pass", "flag", "scene", "pending"] as SeamState[]).map(k => <span key={k}><i style={{ background: SEAM_COLOR[k] }} />{SEAM_TEXT[k]}</span>)}</div></div>
      <div className="ep-tl-scroll"><div className="ep-tl-grid">
        <span /><div className="ep-ruler ep-mono">{marks.map((m, i) => <span key={i}>{m}</span>)}</div>
        <span className="ep-row">Clips</span>
        <div className="ep-track">{e.clips.map((c, i) => (
          <div key={c.id} className="ep-seg" style={{ flex: `${c.seconds} 1 0` }}>
            <div className={"ep-block" + (c.stale ? " stale" : E.clipReady(c) ? " made" : "")}><strong>{cid(i)}</strong><span className="ep-mono">{c.seconds}s</span></div>
            {i < e.clips.length - 1 && <button type="button" className="ep-seam-mark" aria-label={`Seam ${cid(i)} to ${cid(i + 1)}: ${SEAM_TEXT[seamOf(e, i)]}`} aria-current={i === E.view.seam}
              style={{ background: SEAM_COLOR[seamOf(e, i)] }} onClick={() => { E.view.seam = i; E.view.tab = "seam"; emit(); }} />}
          </div>))}</div>
        <span className="ep-row">Narration</span><div className="ep-lane soon">Narration track — coming in a later update</div>
        <span className="ep-row">Dialogue + SFX</span><div className="ep-lane soon dlg">One sound pass across every seam — coming in a later update</div>
        <span className="ep-row">Music bed</span><div className="ep-lane soon music">One continuous music bed — coming in a later update</div>
      </div></div>
    </section>
  );
}

/* ---------- review cut ---------- */
/** The chosen takes back to back: two players, the next one loaded while the current one plays. */
function ReviewCut({ e }: { e: Episode }) {
  const ids = e.clips.map(c => readyJob(c)).filter((x): x is string => !!x);
  const [i, setI] = useState(0), [urls, setUrls] = useState<string[]>([]);
  const refs = [useRef<HTMLVideoElement>(null), useRef<HTMLVideoElement>(null)];
  useEffect(() => {
    let live = true; const made: string[] = [];
    void Promise.all(ids.map(id => getVideo(id))).then(bs => { if (!live) return; bs.forEach(b => made.push(b ? URL.createObjectURL(b) : "")); setUrls(made); });
    return () => { live = false; made.forEach(u => u && URL.revokeObjectURL(u)); };
  }, [ids.join(",")]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const v = refs[i % 2].current; if (v && urls[i]) { v.currentTime = 0; void v.play().catch(() => undefined); } }, [i, urls]); // eslint-disable-line react-hooks/exhaustive-deps
  const close = () => { E.view.review = false; emit(); };
  return (
    <div className="ep-review" role="dialog" aria-modal="true" aria-label="Review cut">
      <div className="ep-review-head"><strong>Review cut · {e.title}</strong><span className="ep-sub">Clip {Math.min(i + 1, ids.length)} of {ids.length}</span><span className="spacer" /><button type="button" className="btn" onClick={close}>Close</button></div>
      {ids.length ? <div className="ep-review-stage" style={{ aspectRatio: e.aspect.replace(":", " / ") }}>
        {[0, 1].map(k => { const n = i % 2 === k ? i : i + 1; return <video key={k} ref={refs[k]} src={urls[n] || undefined} playsInline controls={i % 2 === k} hidden={i % 2 !== k} preload="auto"
          onEnded={() => { if (i % 2 === k) setI(n + 1 < ids.length ? n + 1 : 0); }} />; })}
      </div> : <p className="cr-note">No clips are made yet.</p>}
      <div className="ep-review-list">{ids.map((id, k) => <button key={id} type="button" className={"ep-chip" + (k === i ? " scene" : "")} onClick={() => setI(k)}>{cid(e.clips.findIndex(c => readyJob(c) === id))}</button>)}
        {urls.map((u, k) => u && <a key={"d" + k} className="ep-link" href={u} download={`${e.title.replace(/[^\w-]+/g, "-")}-${k + 1}.mp4`}>Download {k + 1}</a>)}</div>
      <p className="ep-sub">Clips play back to back. Joining them into one file comes in a later update — for now each clip downloads on its own.</p>
    </div>
  );
}

/* ---------- run screen ---------- */
function RunScreen({ e }: { e: Episode }) {
  const running = E.isRunning(e.id), pausing = E.isPausing(e.id), planning = E.planning.has(e.id);
  const made = e.clips.filter(c => E.clipReady(c) && !c.stale).length, all = e.clips.length > 0 && made === e.clips.length;
  const seams = Array.from({ length: Math.max(0, e.clips.length - 1) }, (_, i) => seamOf(e, i));
  const reviewed = seams.length > 0 && seams.every(s => s === "pass" || s === "scene");
  const [panel, setPanel] = useState<"plan" | "blocking" | "seams">(made > 0 ? "seams" : "plan");
  useEffect(() => { if (made > 0 && panel === "plan" && running) setPanel("seams"); }, [made > 0, running]); // eslint-disable-line react-hooks/exhaustive-deps
  // keyboard: ← → seams · R regenerate · A accept (not while typing)
  useEffect(() => {
    const k = (ev: KeyboardEvent) => {
      const t = ev.target as HTMLElement; if (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable || ev.metaKey || ev.ctrlKey || ev.altKey || panel !== "seams" || document.querySelector("dialog[open]")) return;
      const s = Math.min(E.view.seam, Math.max(0, e.clips.length - 2));
      if (ev.key === "ArrowLeft" && s > 0) { E.view.seam = s - 1; emit(); }
      else if (ev.key === "ArrowRight" && s < e.clips.length - 2) { E.view.seam = s + 1; emit(); }
      else if (ev.key.toLowerCase() === "r" && e.clips[s + 1] && !E.isRunning(e.id)) void E.regenerate(e, s + 1, E.view.correction);
      else if (ev.key.toLowerCase() === "a" && e.clips[s + 1]) E.setSeam(e, s, "passed");
      else return;
      ev.preventDefault();
    };
    document.addEventListener("keydown", k); return () => document.removeEventListener("keydown", k);
  }, [e, panel]);
  const stages: [string, "done" | "run" | "todo" | "soon"][] = [
    ["Plan clips", e.clips.length ? "done" : planning ? "run" : "todo"],
    ["Generate", all ? "done" : running ? "run" : "todo"],
    ["Seam review", reviewed ? "done" : all ? "run" : "todo"],
    ["Review cut", reviewed ? "run" : "todo"],
    ["AI seam QC", "soon"], ["Assembly", "soon"], ["Sound", "soon"],
  ];
  const status = planning ? "Planning clips" : running ? (pausing ? "Pausing…" : `Running · clip ${Math.min(made + 1, e.clips.length)} of ${e.clips.length}`) : all ? (reviewed ? "Ready" : "Seam review") : e.clips.length ? "Ready to run" : "Plan";
  const left = ui.credits?.left;
  return (
    <div className="ep-run">
      <header className="ep-head">
        <nav className="ep-crumbs" aria-label="Breadcrumb"><button type="button" className="ep-link" onClick={() => E.openEpisode(null)}>Episodes</button><span>/</span><span>Seamless Episode</span><span>/</span>
          <input aria-label="Episode title" className="ep-title" value={e.title} onChange={ev => { e.title = ev.target.value; save(); emit(); }} /></nav>
        <span className={"ep-pill run" + (running || planning ? " live" : "")}><i />{status}</span>
        <span className="spacer" />
        <div className="ep-credits"><div><span>Credits used</span><span className="ep-mono">≈ {E.spent(e).toLocaleString("en-IN")}{left != null ? ` · ${left.toLocaleString("en-IN")} left` : ""}</span></div>
          {ui.credits && <div className="ep-bar"><div style={{ width: `${Math.min(100, Math.round((ui.credits.left / Math.max(1, ui.credits.total)) * 100))}%` }} /></div>}</div>
        {running ? <button type="button" className="btn" id="epPause" disabled={pausing} onClick={() => E.pause(e)}>{pausing ? "Pausing…" : "Pause"}</button>
          : <button type="button" className="btn" id="epRun" disabled={!e.clips.length || planning} onClick={() => { setPanel("seams"); void E.run(e); }}>{made ? (all ? "Run again" : "Resume") : "Run"}</button>}
        <button type="button" className="btn primary" id="epReview" disabled={!made} onClick={() => { E.view.review = true; emit(); }}>Open review cut</button>
      </header>
      <div className="ep-stages">{stages.map(([n, s], i) => <span key={n} className={"ep-stage " + s}><i />{s === "soon" ? `${n} · soon` : `${i + 1} ${n}`}</span>)}</div>
      <div className="ep-panels" role="tablist" aria-label="Episode panels">
        <button type="button" role="tab" aria-selected={panel === "plan"} onClick={() => setPanel("plan")}>Script &amp; clips</button>
        <button type="button" role="tab" aria-selected={panel === "blocking"} id="epBlockingTab" onClick={() => setPanel("blocking")}>Blocking</button>
        <button type="button" role="tab" aria-selected={panel === "seams"} disabled={!e.clips.length} onClick={() => setPanel("seams")}>Seams</button>
      </div>
      {panel === "plan" ? <Planner e={e} /> : panel === "blocking" ? <BlockingPanel e={e} /> : <main className="ep-main"><SeamView e={e} /><Inspector e={e} /></main>}
      {e.clips.length > 0 && <Timeline e={e} />}
      {E.view.review && <ReviewCut e={e} />}
    </div>
  );
}

export function EpisodeTab() {
  useStore();
  const e = E.findEpisode(E.view.open);
  return e ? <RunScreen key={e.id} e={e} /> : <EpisodeList />;
}
