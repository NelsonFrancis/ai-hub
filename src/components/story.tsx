/* Story (Create page): the all-in-one editor. Source and Assets on the left, the Program monitor and Timeline in the
   middle, and the production panel on the right — Project, Script, Characters, World, Workflows and Copilot.
   The detailed clip review (seams, takes, blocking) opens in place from the Project panel. Logic: lib/story.ts. */
import { useEffect, useRef, useState } from "react";
import type { Creation, Episode, StorySheet, StoryWorkflow, WorkflowStep } from "../types";
import { useStore, emit, save, ui } from "../lib/state";
import * as St from "../lib/story";
import * as E from "../lib/episode";
import { videoModels, loadVideoModels } from "../lib/create";
import { getImage, getVideo } from "../lib/videostore";
import { clock } from "../lib/media";
import { shrinkImage } from "../lib/actions";
import { fmtCredits } from "../lib/credits";
import { Icon } from "./ui";
import { Menu, Pick, videoModelItems } from "./menu";
import { EpisodeTab } from "./episode";

/* ---------- media hooks ---------- */
function useVideoUrl(jobId?: string) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let u: string | null = null, live = true; setUrl(null);
    if (jobId) void getVideo(jobId).then(b => { if (live && b) { u = URL.createObjectURL(b); setUrl(u); } });
    return () => { live = false; if (u) URL.revokeObjectURL(u); };
  }, [jobId]);
  return url;
}
function useImage(key?: string) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => { let live = true; setSrc(null); if (key) void getImage(key).then(u => { if (live) setSrc(u); }); return () => { live = false; }; }, [key]);
  return src;
}
const clipJob = (e: Episode, id: string) => { const c = e.clips.find(x => x.id === id); return c && E.clipReady(c) ? E.chosenTake(c)?.jobId : undefined; };

/* ---------- top bar ---------- */
function TopBar({ e }: { e: Episode }) {
  const list = E.episodes();
  return (
    <header className="st-top">
      <div className="st-crumbs">
        <Icon n="layers" />
        <Menu label="Story" value={e.id} display={e.title} wide items={list.map(x => ({ value: x.id, label: x.title, sub: `${x.clips.length} clips · ${(x.sheets || []).length} sheets` }))} onChange={id => St.openStory(id)} />
        <button type="button" className="st-mini" onClick={St.newStory}><Icon n="plus" />New story</button>
      </div>
      <input className="st-title" aria-label="Story title" value={e.title} onChange={ev => { e.title = ev.target.value; save(); emit(); }} />
      <span className="spacer" />
      {E.isRunning(e.id) ? <button type="button" className="btn" disabled={E.isPausing(e.id)} onClick={() => E.pause(e)}>{E.isPausing(e.id) ? "Pausing…" : "Pause render"}</button>
        : <button type="button" className="btn" disabled={!e.clips.length} onClick={() => void E.run(e)}><Icon n="play" />Render clips</button>}
      <button type="button" className="btn primary" disabled={!e.clips.some(E.clipReady)} onClick={() => { St.view.detail = true; E.view.review = true; emit(); }}><Icon n="film" />Review cut</button>
    </header>
  );
}

/* ---------- monitors ---------- */
function SourceMonitor({ e }: { e: Episode }) {
  const { S } = useStore(); const src = St.view.source;
  const cr = src?.type === "creation" ? (S.creations || []).find(c => c.id === src.id) : undefined;
  const sh = src?.type === "sheet" ? St.sheetsOf(e).find(s => s.id === src.id) : undefined;
  const job = cr?.kind === "video" ? cr.jobId : src?.type === "clip" ? clipJob(e, src.id) : undefined;
  const vid = useVideoUrl(job), img = useImage(cr?.kind === "image" ? `${cr.id}:${src?.type === "creation" ? src.n || 0 : 0}` : sh?.images[0]);
  return (
    <section className="st-mon st-source" aria-label="Source">
      <div className="st-mon-head"><b>Source</b><span className="st-sub">{cr ? cr.prompt.slice(0, 60) : sh ? sh.name : src?.type === "clip" ? "Timeline clip" : ""}</span>
        {cr?.kind === "video" && cr.status === "completed" && <button type="button" className="st-mini" onClick={() => St.addToTimeline(e, cr)}><Icon n="plus" />Add to timeline</button>}</div>
      <div className="st-screen">
        {vid ? <video src={vid} controls playsInline /> : img ? <img src={img} alt="" />
          : <p className="st-hint">Select something in Assets to preview it here, then add it to the timeline.</p>}
      </div>
    </section>
  );
}
/** Program: the timeline's finished clips back to back, the next one loaded while the current one plays. */
function ProgramMonitor({ e }: { e: Episode }) {
  const jobs = e.clips.map(c => (E.clipReady(c) ? E.chosenTake(c)?.jobId : undefined));
  const ids = jobs.filter((x): x is string => !!x);
  const [i, setI] = useState(0), [urls, setUrls] = useState<string[]>([]), [t, setT] = useState(0);
  const refs = [useRef<HTMLVideoElement>(null), useRef<HTMLVideoElement>(null)];
  useEffect(() => {
    let live = true; const made: string[] = [];
    void Promise.all(ids.map(id => getVideo(id))).then(bs => { if (!live) return; bs.forEach(b => made.push(b ? URL.createObjectURL(b) : "")); setUrls(made); });
    return () => { live = false; made.forEach(u => u && URL.revokeObjectURL(u)); };
  }, [ids.join(",")]); // eslint-disable-line react-hooks/exhaustive-deps
  const before = e.clips.filter(c => E.clipReady(c)).slice(0, i).reduce((n, c) => n + c.seconds, 0);
  const total = E.timeline(e).total;
  const play = (n: number) => { setI(n); const v = refs[n % 2].current; if (v && urls[n]) { v.currentTime = 0; void v.play().catch(() => undefined); } };
  return (
    <section className="st-mon st-program" aria-label="Program">
      <div className="st-mon-head"><b>Program</b><span className="st-sub">{ids.length ? `Clip ${Math.min(i + 1, ids.length)} of ${ids.length}` : "Nothing on the timeline yet"}</span></div>
      <div className="st-screen" style={{ aspectRatio: e.aspect.replace(":", " / ") }}>
        {ids.length ? [0, 1].map(k => { const n = i % 2 === k ? i : i + 1; return <video key={k} ref={refs[k]} src={urls[n] || undefined} playsInline hidden={i % 2 !== k} preload="auto"
          onTimeUpdate={ev => { if (i % 2 === k) setT(ev.currentTarget.currentTime); }}
          onEnded={() => { if (i % 2 === k && n + 1 < ids.length) play(n + 1); }} />; }) : <span className="st-black" />}
      </div>
      <div className="st-transport">
        <span className="st-tc">{clock(before + t)} / {clock(total)}</span>
        <button type="button" aria-label="Previous clip" disabled={i === 0} onClick={() => play(Math.max(0, i - 1))}>⏮</button>
        <button type="button" aria-label="Play" disabled={!ids.length} onClick={() => { const v = refs[i % 2].current; if (v) void (v.paused ? v.play() : (v.pause(), Promise.resolve())); }}><Icon n="play" /></button>
        <button type="button" aria-label="Next clip" disabled={i >= ids.length - 1} onClick={() => play(Math.min(ids.length - 1, i + 1))}>⏭</button>
        {urls[i] && <a className="st-mini" href={urls[i]} download={`${e.title.replace(/[^\w-]+/g, "-")}-${i + 1}.mp4`}>Download clip</a>}
      </div>
    </section>
  );
}

/* ---------- assets ---------- */
function Thumb({ c }: { c: Creation }) {
  const img = useImage(c.kind === "image" && c.status === "completed" ? `${c.id}:0` : undefined);
  return <span className="st-thumb">{img ? <img src={img} alt="" /> : <Icon n={c.kind === "video" ? "film" : "image"} />}{c.duration ? <i>{clock(c.duration)}</i> : null}</span>;
}
function SheetThumb({ s }: { s: StorySheet }) {
  const img = useImage(s.images[0]);
  return <span className={"st-thumb sheet " + s.kind}>{img ? <img src={img} alt="" /> : <span className="st-initial">{s.name.trim()[0]?.toUpperCase() || "?"}</span>}</span>;
}
function Assets({ e }: { e: Episode }) {
  const { S } = useStore(); const inp = useRef<HTMLInputElement>(null);
  const media = (S.creations || []).filter(c => c.status === "completed"), sheets = St.sheetsOf(e).filter(s => s.status !== "rejected");
  const sel = St.view.source;
  return (
    <section className="st-assets" aria-label="Assets">
      <div className="st-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={St.view.assets === "media"} onClick={() => { St.view.assets = "media"; emit(); }}>Media <small>{media.length}</small></button>
        <button type="button" role="tab" aria-selected={St.view.assets === "sheets"} onClick={() => { St.view.assets = "sheets"; emit(); }}>Sheets <small>{sheets.length}</small></button>
        <span className="spacer" />
        <button type="button" className="st-mini" onClick={() => inp.current?.click()}><Icon n="up" />Upload</button>
        <input ref={inp} type="file" accept="video/*,image/png,image/jpeg,image/webp" multiple hidden onChange={async ev => { const fs = [...(ev.target.files || [])]; ev.target.value = ""; for (const f of fs) await St.uploadAsset(f); }} />
      </div>
      {St.view.assets === "media" ? (media.length ? <div className="st-grid">{media.map(c => (
        <div key={c.id} className={"st-asset" + (sel?.type === "creation" && sel.id === c.id ? " on" : "")}>
          <button type="button" className="st-asset-open" title={c.prompt} onClick={() => { St.view.source = { type: "creation", id: c.id }; emit(); }}
            draggable={c.kind === "video"} onDragStart={ev => ev.dataTransfer.setData("text/perri-creation", c.id)}>
            <Thumb c={c} /><span className="st-name">{c.prompt || "Untitled"}</span><span className="st-sub">{c.kind === "video" ? "Video" : "Image"}{c.model === "upload" ? " · uploaded" : ""}</span></button>
          {c.kind === "video" && <button type="button" className="st-add" aria-label="Add to timeline" title="Add to timeline" onClick={() => St.addToTimeline(e, c)}>+</button>}
        </div>))}</div>
        : <p className="st-hint">Videos and pictures you make on Image and Video show up here. You can also upload your own.</p>)
        : (sheets.length ? <div className="st-grid">{sheets.map(s => (
          <div key={s.id} className={"st-asset" + (sel?.type === "sheet" && sel.id === s.id ? " on" : "")}>
            <button type="button" className="st-asset-open" onClick={() => { St.view.source = { type: "sheet", id: s.id }; emit(); }}>
              <SheetThumb s={s} /><span className="st-name">{s.name}</span><span className={"st-status " + s.status}>{St.KIND_LABEL[s.kind]} · {s.status === "approved" ? "Approved" : "Draft"}</span></button>
          </div>))}</div> : <p className="st-hint">Characters, creatures, locations and props from the right-hand panel show up here.</p>)}
    </section>
  );
}

/* ---------- timeline ---------- */
function Timeline({ e }: { e: Episode }) {
  const { S } = useStore(); const { total } = E.timeline(e), [zoom, setZoom] = useState(1);
  const ticks = Math.max(1, Math.ceil(total / 5)), sel = St.view.source;
  const drop = (ev: React.DragEvent) => { const id = ev.dataTransfer.getData("text/perri-creation"); const c = (S.creations || []).find(x => x.id === id); if (c) { ev.preventDefault(); St.addToTimeline(e, c); } };
  return (
    <section className="st-tl" aria-label="Timeline" onDragOver={ev => { if (ev.dataTransfer.types.includes("text/perri-creation")) ev.preventDefault(); }} onDrop={drop}>
      <div className="st-tl-head"><b>Timeline</b><span className="st-sub">{e.clips.length} clips · {clock(total)}</span><span className="spacer" />
        <button type="button" className="st-mini" onClick={() => E.addClip(e)}><Icon n="plus" />Empty clip</button>
        <label className="st-zoom"><Icon n="search" /><input type="range" min={0.5} max={3} step={0.25} value={zoom} aria-label="Zoom timeline" onChange={ev => setZoom(+ev.target.value)} /></label></div>
      <div className="st-tl-scroll"><div className="st-tl-body" style={{ width: `max(100%, ${Math.round(total * 36 * zoom)}px)` }}>
        <div className="st-ruler">{Array.from({ length: ticks + 1 }, (_, k) => <span key={k} style={{ left: `${total ? (k * 5 / total) * 100 : 0}%` }}>{clock(k * 5)}</span>)}</div>
        <div className="st-track">{e.clips.length ? e.clips.map((c, i) => {
          const t = E.chosenTake(c), st = c.stale ? "stale" : t?.status || "none";
          return (
            <div key={c.id} className={"st-clip " + st + (sel?.type === "clip" && sel.id === c.id ? " on" : "")} style={{ flex: `${c.seconds} 1 0` }}>
              <button type="button" className="st-clip-open" title={c.shot} onClick={() => { St.view.source = { type: "clip", id: c.id }; emit(); }}>
                <b>C{String(i + 1).padStart(2, "0")}</b><span>{c.shot || "Empty clip"}</span><i>{c.seconds}s · {c.stale ? "Out of date" : t ? { pending: "Queued", in_progress: "Rendering", completed: "Made", failed: "Failed" }[t.status] : "Not made"}</i></button>
              <span className="st-clip-acts">
                <button type="button" aria-label="Move left" disabled={i === 0} onClick={() => E.moveClip(e, i, -1)}>‹</button>
                <button type="button" aria-label="Move right" disabled={i === e.clips.length - 1} onClick={() => E.moveClip(e, i, 1)}>›</button>
                <button type="button" aria-label="Remove clip" onClick={() => E.removeClip(e, i)}>✕</button></span>
            </div>);
        }) : <p className="st-hint">Plan clips from the script, run a workflow, or drag videos here from Assets.</p>}</div>
      </div></div>
    </section>
  );
}

/* ---------- right panel ---------- */
function ProjectPanel({ e }: { e: Episode }) {
  const m = videoModels.list.find(x => x.id === e.model) || videoModels.list[0];
  const set = (f: () => void) => { f(); save(); emit(); };
  const left = ui.credits?.left, made = e.clips.filter(E.clipReady).length;
  return (
    <div className="st-panel">
      <dl className="st-props">
        <dt>Duration</dt><dd>{clock(E.timeline(e).total)}</dd>
        <dt>Clips</dt><dd>{made} of {e.clips.length} made</dd>
        <dt>Credits used</dt><dd>≈ {fmtCredits(E.spent(e))}{left != null ? ` · ${fmtCredits(left)} left` : ""}</dd>
      </dl>
      {m ? <div className="st-fields">
        <label>Video model<Menu label="Video model" value={m.id} items={videoModelItems(videoModels.list)} onChange={id => E.setEpisodeModel(e, id)} wide /></label>
        <label>Quality<Pick label="Quality" value={e.resolution} options={m.resolutions} onChange={v => set(() => { e.resolution = v; })} /></label>
        <label>Aspect ratio<Pick label="Shape" value={e.aspect} options={m.aspects} onChange={v => set(() => { e.aspect = v; })} shapes /></label>
        <label>Clip length<Pick label="Clip length" value={e.seconds} options={m.durations} fmt={n => `${n}s`} onChange={v => set(() => { e.seconds = v; })} /></label>
      </div> : <p className="st-hint">{videoModels.state === "error" ? "Couldn't load video models." : "Loading models…"}</p>}
      <button type="button" className="btn st-wide" disabled={!e.clips.length} onClick={() => { St.view.detail = true; emit(); }}><Icon n="layers" />Open clip review — seams, takes, blocking</button>
      <button type="button" className="btn danger st-wide" onClick={() => void St.deleteStory(e)}>Delete this story</button>
    </div>
  );
}
function ScriptPanel({ e }: { e: Episode }) {
  const busy = E.planning.has(e.id);
  return (
    <div className="st-panel">
      <label className="st-label" htmlFor="stScript">Script</label>
      <textarea id="stScript" className="st-script" rows={14} placeholder="Paste the script — scenes, action, dialogue — or describe the story in a few sentences." value={e.script} onChange={ev => { e.script = ev.target.value; save(); emit(); }} />
      <p className="st-sub">{e.script.trim() ? `${e.script.trim().split(/\s+/).length.toLocaleString("en-IN")} words${(() => { const n = St.episodesOf(e.script); return n.length > 1 ? ` · ${n.length} episodes (EP ${n[0].n}–${n[n.length - 1].n})` : ""; })()}` : "Nothing yet"}</p>
      <div className="st-row">
        <button type="button" className="btn" disabled={St.view.finding} onClick={() => void St.findSheets(e)}><Icon n="user" />{St.view.finding ? St.view.progress || "Breaking down…" : "Break down script"}</button>
        <button type="button" className="btn primary" disabled={busy || E.isRunning(e.id)} onClick={() => void E.planClips(e)}>{busy ? "Planning…" : e.clips.length ? "Plan clips again" : "Plan clips"}</button>
      </div>
      <p className="st-hint">Break down finds every character and look, location, vehicle, prop, item and creature, with the names the script uses and the episodes that need them. Split episodes with lines like “Ep 1 - Title”. Planning clips uses the approved designs, so every clip describes them the same way.</p>
    </div>
  );
}
function SheetCard({ e, s }: { e: Episode; s: StorySheet }) {
  const img = useImage(s.images[0]), inp = useRef<HTMLInputElement>(null), busy = St.view.generating.has(s.id);
  return (
    <article className={"st-sheet " + s.status + " " + s.kind}>
      <div className="st-sheet-pic">
        {img ? <img src={img} alt={`${s.name} design`} /> : <span className="st-initial">{s.name.trim()[0]?.toUpperCase() || "?"}</span>}
        {busy && <span className="st-busy"><span className="cr-spin" />Generating…</span>}
        {s.images.length > 1 && <i className="st-count">{s.images.length}</i>}
      </div>
      <div className="st-sheet-body">
        <div className="st-sheet-top">
          <input aria-label="Name" value={s.name} onChange={ev => { s.name = ev.target.value; St.edited(s); }} />
          <span className={"st-status " + s.status}>{s.status === "approved" ? "Approved" : s.status === "rejected" ? "Rejected" : "Draft"}</span>
        </div>
        <SheetMeta s={s} />
        <textarea aria-label={`${s.name} description`} rows={3} placeholder="What it looks like — age, build, face, hair, wardrobe and colours; or materials, layout and light" value={s.desc} onChange={ev => { s.desc = ev.target.value; St.edited(s); }} />
        <div className="st-sheet-acts">
          <button type="button" className="st-mini" disabled={busy} onClick={() => void St.generateSheet(e, s)}><Icon n="spark" />{s.images.length ? "Regenerate" : "Generate"}</button>
          <button type="button" className="st-mini" onClick={() => inp.current?.click()}><Icon n="up" />Upload</button>
          <input ref={inp} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={async ev => { const f = ev.target.files?.[0]; ev.target.value = ""; if (f) await St.uploadSheetImage(s, await shrinkImage(f)); }} />
          <span className="spacer" />
          {s.status === "draft" ? <>
            <button type="button" className="st-mini ok" onClick={() => St.approve(e, s)}>✓ Approve</button>
            <button type="button" className="st-mini no" onClick={() => St.reject(e, s)}>✕ Reject</button>
          </> : <button type="button" className="st-mini" onClick={() => St.reopen(s)}>Undo {s.status === "approved" ? "approval" : "reject"}</button>}
          <button type="button" className="st-mini ghost" aria-label={`Delete ${s.name}`} onClick={() => St.removeSheet(e, s)}>🗑</button>
        </div>
      </div>
    </article>
  );
}
function SheetMeta({ s }: { s: StorySheet }) {
  const r = St.epRanges(s);
  return (
    <div className="st-meta">
      <span className="st-kind">{St.typeLabel(s)}{s.lookOf ? ` of ${s.lookOf}` : ""}</span>
      {r && <span>{r}</span>}
      {s.mentionedOnly && <span className="st-ment">Mentioned only</span>}
      {s.scale && <span className={s.scaleEstimated ? "st-flag" : ""}>Scale {s.scale}{s.scaleEstimated ? " (estimate)" : ""}</span>}
      {s.check && <span className="st-flag">Check: {s.check}</span>}
      {s.aliases && s.aliases.length > 0 && <span className="st-aliases" title={s.aliases.join("; ")}>Also: {s.aliases.join("; ")}</span>}
    </div>
  );
}
function SheetsPanel({ e, kinds }: { e: Episode; kinds: StorySheet["kind"][] }) {
  const [filter, setFilter] = useState<"all" | StorySheet["status"]>("all");
  const all = St.sheetsOf(e).filter(s => kinds.includes(s.kind)), list = all.filter(s => filter === "all" || s.status === filter);
  const n = (st: StorySheet["status"]) => all.filter(s => s.status === st).length;
  return (
    <div className="st-panel">
      <div className="st-row">{kinds.map(k => <button key={k} type="button" className={"rf-add " + (k === "creature" ? "character" : k === "vehicle" || k === "item" ? "prop" : k)} onClick={() => St.addSheet(e, k)}>+ {St.KIND_LABEL[k]}</button>)}
        <span className="spacer" /><button type="button" className="st-mini" disabled={St.view.finding} onClick={() => void St.findSheets(e)}>{St.view.finding ? "Breaking down…" : "Break down script"}</button></div>
      <div className="st-filter" role="tablist">{(["all", "draft", "approved", "rejected"] as const).map(f => <button key={f} type="button" role="tab" aria-selected={filter === f} onClick={() => setFilter(f)}>
        {f === "all" ? `All ${all.length}` : `${f[0].toUpperCase() + f.slice(1)} ${n(f)}`}</button>)}</div>
      {n("draft") > 1 && <div className="st-row"><button type="button" className="st-mini" onClick={() => { for (const s of all.filter(x => x.status === "draft" && !x.images.length)) void St.generateSheet(e, s); }}><Icon n="spark" />Generate all drafts</button></div>}
      {list.length ? list.map(s => <SheetCard key={s.id} e={e} s={s} />) : <p className="st-hint">{all.length ? "Nothing here." : `No ${kinds.map(k => St.KIND_LABEL[k].toLowerCase() + "s").join(" or ")} yet — add one, or break down the script.`}</p>}
      <p className="st-hint">Approved designs join your reference library, so you can @ them in any prompt and they look the same in every clip. Rejected ones stay out.</p>
    </div>
  );
}
function StepRow({ w, s, i, edit }: { w: StoryWorkflow; s: WorkflowStep; i: number; edit: boolean }) {
  const paused = St.view.paused?.wf === w.id && St.view.paused.step === i + 1;
  return (
    <li className={"st-step" + (paused ? " paused" : "")}>
      <span className="st-step-n">{i + 1}</span>
      <div><b>{St.STEP[s.kind].label}</b><small>{St.STEP[s.kind].line}</small>
        {edit && s.kind !== "approve" && s.kind !== "render" && <input aria-label="Extra instruction" placeholder="Extra instruction (optional), e.g. “anime style”, “keep clips under 8 s”" value={s.note} onChange={ev => { s.note = ev.target.value; save(); emit(); }} />}
        {!edit && s.note && <small className="st-note">“{s.note}”</small>}</div>
      {edit && <span className="st-clip-acts">
        <button type="button" aria-label="Move up" disabled={i === 0} onClick={() => St.moveStep(w, i, -1)}>↑</button>
        <button type="button" aria-label="Move down" disabled={i === w.steps.length - 1} onClick={() => St.moveStep(w, i, 1)}>↓</button>
        <button type="button" aria-label="Remove step" onClick={() => St.removeStep(w, i)}>✕</button></span>}
    </li>
  );
}
function WorkflowsPanel({ e }: { e: Episode }) {
  useStore(); const [editing, setEditing] = useState<string | null>(null);
  const p = St.view.paused, pw = p && St.findWorkflow(p.wf);
  return (
    <div className="st-panel">
      {pw && <div className="st-banner"><b>“{pw.name}” is waiting</b><span>Approve or reject the drafts on Characters and World — it carries on by itself after the last one.</span>
        <button type="button" className="st-mini" onClick={() => { St.view.paused = null; void St.runWorkflow(e, pw, p!.step); }}>Carry on now</button></div>}
      <div className="st-row"><button type="button" className="btn" onClick={() => setEditing(St.newWorkflow().id)}><Icon n="plus" />New workflow</button></div>
      {St.allWorkflows().map(w => {
        const ed = editing === w.id && !w.builtIn, running = St.view.runningWf === w.id;
        return (
          <article key={w.id} className={"st-wf" + (running ? " live" : "")}>
            <div className="st-wf-top">
              {ed ? <input className="st-wf-name" aria-label="Workflow name" value={w.name} onChange={ev => { w.name = ev.target.value; save(); emit(); }} /> : <b>{w.name}</b>}
              {w.builtIn && <span className="st-tag">Ready-made</span>}
            </div>
            {ed ? <input aria-label="What it does" placeholder="What it does" value={w.desc} onChange={ev => { w.desc = ev.target.value; save(); emit(); }} /> : w.desc && <p className="st-sub">{w.desc}</p>}
            <ol className="st-steps">{w.steps.map((s, i) => <StepRow key={s.id} w={w} s={s} i={i} edit={ed} />)}</ol>
            {ed && <Menu label="Add a step" value={"" as string} display="Add a step" icon={<Icon n="plus" />} items={(Object.keys(St.STEP) as WorkflowStep["kind"][]).map(k => ({ value: k, label: St.STEP[k].label, sub: St.STEP[k].line }))} onChange={k => St.addStep(w, k as WorkflowStep["kind"])} />}
            <div className="st-row">
              <button type="button" className="vs-go st-run" disabled={!!St.view.runningWf || !w.steps.length} onClick={() => void St.runWorkflow(e, w)}><Icon n="play" />{running ? "Running…" : "Run"}</button>
              {w.builtIn ? <button type="button" className="st-mini" onClick={() => setEditing(St.newWorkflow(w).id)}>Customise</button>
                : <><button type="button" className="st-mini" onClick={() => setEditing(ed ? null : w.id)}>{ed ? "Done" : "Edit"}</button>
                  <button type="button" className="st-mini ghost" onClick={() => St.deleteWorkflow(w)}>Delete</button></>}
            </div>
          </article>);
      })}
      <p className="st-hint">Workflows run on the open story. Nothing spends credits until a step generates pictures, plans clips or renders.</p>
    </div>
  );
}
function CopilotPanel({ e }: { e: Episode }) {
  const [q, setQ] = useState(""), end = useRef<HTMLDivElement>(null), n = St.view.chat.length;
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [n]);
  const send = () => { void St.ask(e, q); setQ(""); };
  const ideas = ["Check the script for continuity problems", "Suggest a cold open for this story", "Which characters still need a design?"];
  return (
    <div className="st-panel st-copilot">
      <div className="st-chat">
        {St.view.chat.length ? St.view.chat.map((m, i) => <p key={i} className={"st-msg " + m.role}>{m.text}</p>)
          : <div className="st-ideas"><b>What shall we work on?</b>{ideas.map(t => <button key={t} type="button" onClick={() => void St.ask(e, t)}>↳ {t}</button>)}</div>}
        {St.view.asking && <p className="st-msg assistant"><span className="thinking"><i /><i /><i /></span></p>}
        <div ref={end} />
      </div>
      <div className="st-ask">
        <textarea rows={2} aria-label="Ask the copilot" placeholder="Ask about the story, a shot, or a prompt…" value={q} onChange={ev => setQ(ev.target.value)}
          onKeyDown={ev => { if (ev.key === "Enter" && !ev.shiftKey) { ev.preventDefault(); send(); } }} />
        <button type="button" className="send" aria-label="Send" disabled={!q.trim() || St.view.asking} onClick={send}><Icon n="up" /></button>
      </div>
      <p className="st-hint">The copilot sees the script, the sheets and the clips. Answers use your plan's credits.</p>
    </div>
  );
}
/** The Consolidated list (everything, by section) or what one episode needs, with CSV copy and download. */
function BreakdownPanel({ e }: { e: Episode }) {
  const [ep, setEp] = useState<number | null>(null), [copied, setCopied] = useState(false);
  const eps = St.episodesOf(e.script), all = St.ordered(e).filter(s => s.status !== "rejected");
  const rows = ep == null ? all : all.filter(s => s.eps?.some(p => p.ep === ep)).sort((a, b) => St.SECTION_ORDER.indexOf(a.kind) - St.SECTION_ORDER.indexOf(b.kind) || +!s0(a, ep) - +!s0(b, ep));
  const csv = () => St.breakdownCsv(e, ep), file = `${e.title.replace(/[^\w-]+/g, "-")}-${ep == null ? "consolidated" : "EP-" + ep}.csv`;
  const onN = ep == null ? 0 : rows.filter(s => s0(s, ep)).length;
  const open = (s: StorySheet) => { St.view.panel = s.kind === "character" || s.kind === "creature" ? "characters" : "world"; St.view.source = { type: "sheet", id: s.id }; emit(); };
  return (
    <div className="st-panel">
      <div className="st-row">
        <button type="button" className="btn primary" disabled={St.view.finding} onClick={() => void St.findSheets(e)}><Icon n="user" />{St.view.finding ? St.view.progress || "Breaking down…" : all.length ? "Break down again" : "Break down script"}</button>
        {eps.length > 1 && <select className="st-select" aria-label="Episode" value={ep ?? ""} onChange={ev => setEp(ev.target.value ? +ev.target.value : null)}>
          <option value="">Consolidated (all episodes)</option>{eps.map(x => <option key={x.n} value={x.n}>EP {x.n}{x.title ? ` – ${x.title}` : ""}</option>)}</select>}
      </div>
      {all.length > 0 && <div className="st-row">
        <span className="st-sub">{ep == null ? `${all.length} entries` : `${rows.length} required (${onN} on screen, ${rows.length - onN} mentioned)`}</span><span className="spacer" />
        <button type="button" className="st-mini" onClick={() => { void navigator.clipboard?.writeText(csv()).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }, () => undefined); }}>{copied ? "Copied" : "Copy CSV"}</button>
        <a className="st-mini" href={"data:text/csv;charset=utf-8," + encodeURIComponent(csv())} download={file}><Icon n="download" />CSV</a>
      </div>}
      {all.length ? St.SECTION_ORDER.map(k => {
        const list = rows.filter(s => s.kind === k); if (!list.length) return null;
        return (
          <section key={k} className="st-bd">
            <h3>{St.KIND_LABEL[k].toUpperCase()}S ({list.length})</h3>
            {list.map(s => { const p = ep == null ? undefined : s.eps?.find(x => x.ep === ep); return (
              <button key={s.id} type="button" className={"st-bd-row" + (s.lookOf ? " look" : "")} onClick={() => open(s)}>
                <span className="st-bd-name"><b>{s.name}</b><small>{St.typeLabel(s)}{s.status === "approved" ? " · approved" : ""}</small></span>
                <span className="st-bd-info">
                  {p ? <><span className={p.on ? "st-on" : "st-ment"}>{p.on ? "On screen" : "Mentioned"}</span>{p.why && <small>“{p.why}”</small>}</>
                    : <>{St.epRanges(s) && <small>{St.epRanges(s)}</small>}{s.mentionedOnly && <span className="st-ment">Mentioned only</span>}</>}
                  {s.scale && <small className={s.scaleEstimated ? "st-flag" : ""}>{s.scale}{s.scaleEstimated ? " (estimate)" : ""}</small>}
                  {s.check && <small className="st-flag">Check: {s.check}</small>}
                  {s.aliases && s.aliases.length > 0 && <small className="st-aliases">{s.aliases.join("; ")}</small>}
                </span>
              </button>); })}
          </section>);
      }) : <p className="st-hint">Paste the script on the Script tab, then break it down. Perri reads it in a few passes — names, unnamed roles, places, then creatures, vehicles, props and items — and lists everything production needs, with every alias the script uses and the episodes that need it.</p>}
    </div>
  );
}
const s0 = (s: StorySheet, ep: number | null) => !!s.eps?.find(x => x.ep === ep)?.on;
const PANELS: [St.Panel, string][] = [["project", "Project"], ["script", "Script"], ["breakdown", "Breakdown"], ["characters", "Characters"], ["world", "World"], ["workflows", "Workflows"], ["copilot", "Copilot"]];
function SidePanel({ e }: { e: Episode }) {
  const p = St.view.panel, drafts = (k: StorySheet["kind"][]) => St.sheetsOf(e).filter(s => k.includes(s.kind) && s.status === "draft").length;
  return (
    <aside className="st-side" aria-label="Production">
      <div className="st-tabs st-ptabs" role="tablist">{PANELS.map(([id, label]) => {
        const n = id === "characters" ? drafts(["character", "creature"]) : id === "world" ? drafts(["location", "vehicle", "prop", "item"]) : 0;
        return <button key={id} type="button" role="tab" aria-selected={p === id} onClick={() => { St.view.panel = id; emit(); }}>{label}{n ? <small className="st-dot">{n}</small> : null}</button>;
      })}</div>
      <div className="st-side-body">
        {p === "project" ? <ProjectPanel e={e} /> : p === "script" ? <ScriptPanel e={e} /> : p === "characters" ? <SheetsPanel e={e} kinds={["character", "creature"]} />
          : p === "world" ? <SheetsPanel e={e} kinds={["location", "vehicle", "prop", "item"]} /> : p === "breakdown" ? <BreakdownPanel e={e} /> : p === "workflows" ? <WorkflowsPanel e={e} /> : <CopilotPanel e={e} />}
      </div>
    </aside>
  );
}

export function StoryTab() {
  useStore();
  useEffect(() => { void loadVideoModels(); St.ensureStory(); }, []);
  const e = St.current();
  if (!e) return <div className="st-empty"><button type="button" className="btn primary" onClick={St.newStory}>Start a story</button></div>;
  if (St.view.detail) return (
    <div className="cr-main st-detail">
      <button type="button" className="st-mini st-back" onClick={() => { St.view.detail = false; E.view.review = false; if (!E.view.open) E.view.open = e.id; emit(); }}>← Back to the Story editor</button>
      <EpisodeTab />
    </div>
  );
  return (
    <div className="st" id="storyEditor">
      <TopBar e={e} />
      <div className="st-body">
        <div className="st-left"><SourceMonitor e={e} /><Assets e={e} /></div>
        <div className="st-center"><ProgramMonitor e={e} /><Timeline e={e} /></div>
        <SidePanel e={e} />
      </div>
    </div>
  );
}
