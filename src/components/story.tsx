/* Story editor: an editing-suite layout for a story. Left: the Source monitor and Assets (your media and the design
   sheets). Centre: the Program monitor and the Timeline. Right: the production panel — Project, Script, Breakdown,
   Characters, World, Workflows and the Copilot. The clip-by-clip review (seams, takes, blocking) is the Episode
   editor, opened from Project or Review cut. Logic lives in lib/story.ts and lib/episode.ts. */
import { useEffect, useRef, useState } from "react";
import type { Creation, Episode, SheetKind, StorySheet, StoryWorkflow } from "../types";
import { useStore, emit, save } from "../lib/state";
import * as St from "../lib/story";
import * as E from "../lib/episode";
import * as C from "../lib/create";
import { shrinkImage } from "../lib/actions";
import { getImage, getVideo } from "../lib/videostore";
import { Icon } from "./ui";
import { Menu, Pick, videoModelItems } from "./menu";
import { EpisodeTab } from "./episode";

const cid = (i: number) => "C" + String(i + 1).padStart(2, "0");
const readyJob = (e: Episode, clipId: string) => { const c = e.clips.find(x => x.id === clipId); return c && E.clipReady(c) ? E.chosenTake(c)?.jobId : undefined; };
const changed = () => { save(); emit(); };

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
  useEffect(() => { let live = true; setSrc(null); if (key) void getImage(key).then(s => { if (live) setSrc(s || null); }); return () => { live = false; }; }, [key]);
  return src;
}

/* ---------- top bar ---------- */
function TopBar({ e }: { e: Episode }) {
  const running = E.isRunning(e.id);
  return (
    <header className="st-top">
      <div className="st-crumbs"><Icon n="layers" />
        <Menu label="Story" value={e.id} display={e.title} wide items={E.episodes().map(x => ({ value: x.id, label: x.title, sub: `${x.clips.length} clips · ${(x.sheets || []).length} sheets` }))} onChange={id => St.openStory(id)} />
        <button type="button" className="st-mini" onClick={St.newStory}><Icon n="plus" />New story</button>
      </div>
      <input className="st-title" aria-label="Story title" value={e.title} onChange={ev => { e.title = ev.target.value; changed(); }} />
      <span className="spacer" />
      {running ? <button type="button" className="btn" disabled={E.isPausing(e.id)} onClick={() => E.pause(e)}>{E.isPausing(e.id) ? "Pausing…" : "Pause render"}</button>
        : <button type="button" className="btn" id="stRender" disabled={!e.clips.length} onClick={() => void E.run(e)}><Icon n="play" />Render clips</button>}
      <button type="button" className="btn primary" id="stReview" disabled={!e.clips.some(E.clipReady)} onClick={() => { St.st.detail = true; E.view.open = e.id; E.view.review = true; emit(); }}><Icon n="film" />Review cut</button>
    </header>
  );
}

/* ---------- monitors ---------- */
function SourceMonitor({ e }: { e: Episode }) {
  const { S } = useStore();
  const src = St.st.source;
  const cr = src?.type === "creation" ? (S.creations || []).find(c => c.id === src.id) : undefined;
  const sh = src?.type === "sheet" ? St.sheetsOf(e).find(s => s.id === src.id) : undefined;
  const job = cr?.kind === "video" ? cr.jobId : src?.type === "clip" ? readyJob(e, src.id) : undefined;
  const video = useVideoUrl(job), pic = useImage(cr?.kind === "image" ? `${cr.id}:${src?.type === "creation" ? src.n || 0 : 0}` : sh?.images[0]);
  return (
    <section className="st-mon st-source" aria-label="Source">
      <div className="st-mon-head"><b>Source</b><span className="st-sub">{cr ? cr.prompt.slice(0, 60) : sh ? sh.name : src?.type === "clip" ? "Timeline clip" : ""}</span>
        {cr?.kind === "video" && cr.status === "completed" && <button type="button" className="st-mini" onClick={() => St.addToTimeline(e, cr)}><Icon n="plus" />Add to timeline</button>}</div>
      <div className="st-screen">{video ? <video src={video} controls playsInline /> : pic ? <img src={pic} alt="" />
        : <p className="st-hint">Select something in Assets to preview it here, then add it to the timeline.</p>}</div>
    </section>
  );
}
function ProgramMonitor({ e }: { e: Episode }) {
  const jobs = e.clips.map(c => (E.clipReady(c) ? E.chosenTake(c)?.jobId : undefined)).filter((x): x is string => !!x);
  const [at, setAt] = useState(0), [urls, setUrls] = useState<string[]>([]), [t, setT] = useState(0);
  const players = [useRef<HTMLVideoElement>(null), useRef<HTMLVideoElement>(null)];
  const key = jobs.join(",");
  useEffect(() => {
    let live = true; const made: string[] = [];
    void Promise.all(jobs.map(j => getVideo(j))).then(bs => { if (!live) return; bs.forEach(b => made.push(b ? URL.createObjectURL(b) : "")); setUrls(made); });
    return () => { live = false; made.forEach(u => u && URL.revokeObjectURL(u)); };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const before = e.clips.filter(E.clipReady).slice(0, at).reduce((n, c) => n + c.seconds, 0), total = E.timeline(e).total;
  const go = (i: number) => { setAt(i); const v = players[i % 2].current; if (v && urls[i]) { v.currentTime = 0; v.play().catch(() => {}); } };
  return (
    <section className="st-mon st-program" aria-label="Program">
      <div className="st-mon-head"><b>Program</b><span className="st-sub">{jobs.length ? `Clip ${Math.min(at + 1, jobs.length)} of ${jobs.length}` : "Nothing on the timeline yet"}</span></div>
      <div className="st-screen" style={{ aspectRatio: e.aspect.replace(":", " / ") }}>
        {jobs.length ? [0, 1].map(k => { const i = at % 2 === k ? at : at + 1;
          return <video key={k} ref={players[k]} src={urls[i] || undefined} playsInline hidden={at % 2 !== k} preload="auto"
            onTimeUpdate={ev => { if (at % 2 === k) setT(ev.currentTarget.currentTime); }} onEnded={() => { if (at % 2 === k && i + 1 < jobs.length) go(i + 1); }} />; })
          : <span className="st-black" />}
      </div>
      <div className="st-transport">
        <span className="st-tc">{St.clock(before + t)} / {St.clock(total)}</span>
        <button type="button" aria-label="Previous clip" disabled={at === 0} onClick={() => go(Math.max(0, at - 1))}>⏮</button>
        <button type="button" aria-label="Play" disabled={!jobs.length} onClick={() => { const v = players[at % 2].current; if (v) { if (v.paused) void v.play().catch(() => {}); else v.pause(); } }}><Icon n="play" /></button>
        <button type="button" aria-label="Next clip" disabled={at >= jobs.length - 1} onClick={() => go(Math.min(jobs.length - 1, at + 1))}>⏭</button>
        {urls[at] && <a className="st-mini" href={urls[at]} download={`${e.title.replace(/[^\w-]+/g, "-")}-${at + 1}.mp4`}>Download clip</a>}
      </div>
    </section>
  );
}

/* ---------- assets ---------- */
function MediaThumb({ c }: { c: Creation }) {
  const pic = useImage(c.kind === "image" && c.status === "completed" ? `${c.id}:0` : undefined);
  return <span className="st-thumb">{pic ? <img src={pic} alt="" /> : <Icon n={c.kind === "video" ? "film" : "image"} />}{c.duration ? <i>{St.clock(c.duration)}</i> : null}</span>;
}
function SheetThumb({ s }: { s: StorySheet }) {
  const pic = useImage(s.images[0]);
  return <span className={"st-thumb sheet " + s.kind}>{pic ? <img src={pic} alt="" /> : <span className="st-initial">{s.name.trim()[0]?.toUpperCase() || "?"}</span>}</span>;
}
function Assets({ e }: { e: Episode }) {
  const { S } = useStore();
  const file = useRef<HTMLInputElement>(null);
  const media = (S.creations || []).filter(c => c.status === "completed"), sheets = St.sheetsOf(e).filter(s => s.status !== "rejected"), src = St.st.source;
  return (
    <section className="st-assets" aria-label="Assets">
      <div className="st-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={St.st.assets === "media"} onClick={() => { St.st.assets = "media"; emit(); }}>Media <small>{media.length}</small></button>
        <button type="button" role="tab" aria-selected={St.st.assets === "sheets"} onClick={() => { St.st.assets = "sheets"; emit(); }}>Sheets <small>{sheets.length}</small></button>
        <span className="spacer" />
        <button type="button" className="st-mini" onClick={() => file.current?.click()}><Icon n="up" />Upload</button>
        <input ref={file} type="file" accept="video/*,image/png,image/jpeg,image/webp" multiple hidden onChange={async ev => { const fs = [...(ev.target.files || [])]; ev.target.value = ""; for (const f of fs) await St.uploadAsset(f); }} />
      </div>
      {St.st.assets === "media" ? (media.length ? <div className="st-grid">{media.map(c =>
        <div key={c.id} className={"st-asset" + (src?.type === "creation" && src.id === c.id ? " on" : "")}>
          <button type="button" className="st-asset-open" title={c.prompt} onClick={() => { St.st.source = { type: "creation", id: c.id }; emit(); }}
            draggable={c.kind === "video"} onDragStart={ev => ev.dataTransfer.setData("text/perri-creation", c.id)}>
            <MediaThumb c={c} /><span className="st-name">{c.prompt || "Untitled"}</span><span className="st-sub">{c.kind === "video" ? "Video" : "Image"}{c.model === "upload" ? " · uploaded" : ""}</span>
          </button>
          {c.kind === "video" && <button type="button" className="st-add" aria-label="Add to timeline" title="Add to timeline" onClick={() => St.addToTimeline(e, c)}>+</button>}
        </div>)}</div>
        : <p className="st-hint">Videos and pictures you make on Image and Video show up here. You can also upload your own.</p>)
        : sheets.length ? <div className="st-grid">{sheets.map(s =>
          <div key={s.id} className={"st-asset" + (src?.type === "sheet" && src.id === s.id ? " on" : "")}>
            <button type="button" className="st-asset-open" onClick={() => { St.st.source = { type: "sheet", id: s.id }; emit(); }}>
              <SheetThumb s={s} /><span className="st-name">{s.name}</span><span className={"st-status " + s.status}>{St.KIND_NAME[s.kind]} · {s.status === "approved" ? "Approved" : "Draft"}</span>
            </button>
          </div>)}</div>
        : <p className="st-hint">Characters, creatures, locations and props from the right-hand panel show up here.</p>}
    </section>
  );
}

/* ---------- timeline ---------- */
const STATUS: Record<string, string> = { pending: "Queued", in_progress: "Rendering", completed: "Made", failed: "Failed" };
function Timeline({ e }: { e: Episode }) {
  const { S } = useStore();
  const { total } = E.timeline(e), [zoom, setZoom] = useState(1), marks = Math.max(1, Math.ceil(total / 5)), src = St.st.source;
  const drop = (ev: React.DragEvent) => { const id = ev.dataTransfer.getData("text/perri-creation"), c = (S.creations || []).find(x => x.id === id); if (c) { ev.preventDefault(); St.addToTimeline(e, c); } };
  return (
    <section className="st-tl" aria-label="Timeline" onDragOver={ev => { if (ev.dataTransfer.types.includes("text/perri-creation")) ev.preventDefault(); }} onDrop={drop}>
      <div className="st-tl-head"><b>Timeline</b><span className="st-sub">{e.clips.length} clips · {St.clock(total)}</span><span className="spacer" />
        <button type="button" className="st-mini" onClick={() => E.addClip(e)}><Icon n="plus" />Empty clip</button>
        <label className="st-zoom"><Icon n="search" /><input type="range" min={0.5} max={3} step={0.25} value={zoom} aria-label="Zoom timeline" onChange={ev => setZoom(+ev.target.value)} /></label></div>
      <div className="st-tl-scroll"><div className="st-tl-body" style={{ width: `max(100%, ${Math.round(total * 36 * zoom)}px)` }}>
        <div className="st-ruler">{Array.from({ length: marks + 1 }, (_, k) => <span key={k} style={{ left: `${total ? (k * 5) / total * 100 : 0}%` }}>{St.clock(k * 5)}</span>)}</div>
        <div className="st-track">{e.clips.length ? e.clips.map((c, i) => {
          const t = E.chosenTake(c), state = c.stale ? "stale" : t?.status || "none";
          return (
            <div key={c.id} className={"st-clip " + state + (src?.type === "clip" && src.id === c.id ? " on" : "")} style={{ flex: `${c.seconds} 1 0` }}>
              <button type="button" className="st-clip-open" title={c.shot} onClick={() => { St.st.source = { type: "clip", id: c.id }; emit(); }}>
                <b>{cid(i)}</b><span>{c.shot || "Empty clip"}</span><i>{c.seconds}s · {c.stale ? "Out of date" : t ? STATUS[t.status] : "Not made"}</i></button>
              <span className="st-clip-acts">
                <button type="button" aria-label="Move left" disabled={i === 0} onClick={() => E.moveClip(e, i, -1)}>‹</button>
                <button type="button" aria-label="Move right" disabled={i === e.clips.length - 1} onClick={() => E.moveClip(e, i, 1)}>›</button>
                <button type="button" aria-label="Remove clip" onClick={() => E.removeClip(e, i)}>✕</button>
              </span>
            </div>);
        }) : <p className="st-hint">Plan clips from the script, run a workflow, or drag videos here from Assets.</p>}</div>
      </div></div>
    </section>
  );
}

/* ---------- production panel ---------- */
function ProjectPanel({ e }: { e: Episode }) {
  const { ui: u } = useStore();
  const m = C.videoModels.list.find(x => x.id === e.model) || C.videoModels.list[0], left = u.credits?.left, made = e.clips.filter(E.clipReady).length;
  const set = (fn: () => void) => { fn(); changed(); };
  return (
    <div className="st-panel">
      <dl className="st-props">
        <dt>Duration</dt><dd>{St.clock(E.timeline(e).total)}</dd>
        <dt>Clips</dt><dd>{made} of {e.clips.length} made</dd>
        <dt>Credits used</dt><dd>≈ {E.spent(e).toLocaleString("en-IN")}{left != null ? ` · ${left.toLocaleString("en-IN")} left` : ""}</dd>
      </dl>
      {m ? <div className="st-fields">
        <label>Video model<Menu label="Video model" value={m.id} display={m.name} wide items={videoModelItems(C.videoModels.list)} onChange={id => E.setEpisodeModel(e, id)} /></label>
        <label>Quality<Pick label="Quality" value={e.resolution} options={m.resolutions} onChange={v => set(() => { e.resolution = v; })} /></label>
        <label>Aspect ratio<Pick label="Shape" value={e.aspect} options={m.aspects} shapes onChange={v => set(() => { e.aspect = v; })} /></label>
        <label>Clip length<Pick label="Clip length" value={e.seconds} options={m.durations} fmt={v => `${v}s`} onChange={v => set(() => { e.seconds = v; })} /></label>
      </div> : <p className="st-hint">{C.videoModels.state === "error" ? "Couldn't load video models." : "Loading models…"}</p>}
      <button type="button" className="btn st-wide" id="stOpenReview" disabled={!e.clips.length} onClick={() => { St.st.detail = true; E.view.open = e.id; emit(); }}><Icon n="layers" />Open clip review — seams, takes, blocking</button>
      <button type="button" className="btn danger st-wide" onClick={() => void St.deleteStory(e)}>Delete this story</button>
    </div>
  );
}
function ScriptPanel({ e }: { e: Episode }) {
  const planning = E.planning.has(e.id), eps = St.splitEpisodes(e.script);
  const words = e.script.trim() ? e.script.trim().split(/\s+/).length : 0;
  return (
    <div className="st-panel">
      <label className="st-label" htmlFor="stScript">Script</label>
      <textarea id="stScript" className="st-script" rows={14} placeholder="Paste the script — scenes, action, dialogue — or describe the story in a few sentences." value={e.script} onChange={ev => { e.script = ev.target.value; changed(); }} />
      <p className="st-sub">{words ? `${words.toLocaleString("en-IN")} words${eps.length > 1 ? ` · ${eps.length} episodes (EP ${eps[0].n}–${eps[eps.length - 1].n})` : ""}` : "Nothing yet"}</p>
      <div className="st-row">
        <button type="button" className="btn" id="stBreakdown" disabled={St.st.finding} onClick={() => void St.breakDown(e)}><Icon n="user" />{St.st.finding ? St.st.progress || "Breaking down…" : "Break down script"}</button>
        <button type="button" className="btn primary" id="stPlan" disabled={planning || E.isRunning(e.id)} onClick={() => void E.planClips(e)}>{planning ? "Planning…" : e.clips.length ? "Plan clips again" : "Plan clips"}</button>
      </div>
      <p className="st-hint">Break down finds every character and look, location, vehicle, prop, item and creature, with the names the script uses and the episodes that need them. Split episodes with lines like “Ep 1 - Title”. Planning clips uses the approved designs, so every clip describes them the same way.</p>
    </div>
  );
}
function BreakdownPanel({ e }: { e: Episode }) {
  const [ep, setEp] = useState<number | null>(null), [copied, setCopied] = useState(false);
  const eps = St.splitEpisodes(e.script), all = St.sortedSheets(e).filter(s => s.status !== "rejected");
  const shown = ep == null ? all : all.filter(s => s.eps?.some(x => x.ep === ep)).sort((a, b) => St.KIND_ORDER.indexOf(a.kind) - St.KIND_ORDER.indexOf(b.kind) || +!St.onScreenIn(a, ep) - +!St.onScreenIn(b, ep));
  const csv = () => St.toCsv(e, ep), file = `${e.title.replace(/[^\w-]+/g, "-")}-${ep == null ? "consolidated" : "EP-" + ep}.csv`;
  const onScreen = ep == null ? 0 : shown.filter(s => St.onScreenIn(s, ep)).length;
  const open = (s: StorySheet) => { St.st.panel = St.CHARACTER_KINDS.includes(s.kind) ? "characters" : "world"; St.st.source = { type: "sheet", id: s.id }; emit(); };
  return (
    <div className="st-panel">
      <div className="st-row">
        <button type="button" className="btn primary" disabled={St.st.finding} onClick={() => void St.breakDown(e)}><Icon n="user" />{St.st.finding ? St.st.progress || "Breaking down…" : all.length ? "Break down again" : "Break down script"}</button>
        {eps.length > 1 && <select className="st-select" aria-label="Episode" value={ep ?? ""} onChange={ev => setEp(ev.target.value ? +ev.target.value : null)}>
          <option value="">Consolidated (all episodes)</option>{eps.map(x => <option key={x.n} value={x.n}>EP {x.n}{x.title ? ` – ${x.title}` : ""}</option>)}</select>}
      </div>
      {all.length > 0 && <div className="st-row">
        <span className="st-sub">{ep == null ? `${all.length} entries` : `${shown.length} required (${onScreen} on screen, ${shown.length - onScreen} mentioned)`}</span><span className="spacer" />
        <button type="button" className="st-mini" onClick={() => { void navigator.clipboard?.writeText(csv()).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }, () => {}); }}>{copied ? "Copied" : "Copy CSV"}</button>
        <a className="st-mini" id="stCsv" href={"data:text/csv;charset=utf-8," + encodeURIComponent(csv())} download={file}><Icon n="download" />CSV</a>
      </div>}
      {all.length ? St.KIND_ORDER.map(k => { const rows = shown.filter(s => s.kind === k); if (!rows.length) return null;
        return (
          <section key={k} className="st-bd"><h3>{St.KIND_NAME[k].toUpperCase()}S ({rows.length})</h3>
            {rows.map(s => { const x = ep == null ? undefined : s.eps?.find(y => y.ep === ep);
              return (
                <button key={s.id} type="button" className={"st-bd-row" + (s.lookOf ? " look" : "")} onClick={() => open(s)}>
                  <span className="st-bd-name"><b>{s.name}</b><small>{St.kindLabel(s)}{s.status === "approved" ? " · approved" : ""}</small></span>
                  <span className="st-bd-info">
                    {x ? <><span className={x.on ? "st-on" : "st-ment"}>{x.on ? "On screen" : "Mentioned"}</span>{x.why && <small>“{x.why}”</small>}</>
                      : <>{St.epRange(s) && <small>{St.epRange(s)}</small>}{s.mentionedOnly && <span className="st-ment">Mentioned only</span>}</>}
                    {s.scale && <small className={s.scaleEstimated ? "st-flag" : ""}>{s.scale}{s.scaleEstimated ? " (estimate)" : ""}</small>}
                    {s.check && <small className="st-flag">Check: {s.check}</small>}
                    {s.aliases && s.aliases.length > 0 && <small className="st-aliases">{s.aliases.join("; ")}</small>}
                  </span>
                </button>);
            })}
          </section>);
      }) : <p className="st-hint">Paste the script on the Script tab, then break it down. Perri reads it in a few passes — names, unnamed roles, places, then creatures, vehicles, props and items — and lists everything production needs, with every alias the script uses and the episodes that need it.</p>}
    </div>
  );
}
function SheetMeta({ s }: { s: StorySheet }) {
  const r = St.epRange(s);
  return (
    <div className="st-meta"><span className="st-kind">{St.kindLabel(s)}{s.lookOf ? ` of ${s.lookOf}` : ""}</span>
      {r && <span>{r}</span>}{s.mentionedOnly && <span className="st-ment">Mentioned only</span>}
      {s.scale && <span className={s.scaleEstimated ? "st-flag" : ""}>Scale {s.scale}{s.scaleEstimated ? " (estimate)" : ""}</span>}
      {s.check && <span className="st-flag">Check: {s.check}</span>}
      {s.aliases && s.aliases.length > 0 && <span className="st-aliases" title={s.aliases.join("; ")}>Also: {s.aliases.join("; ")}</span>}
    </div>
  );
}
function SheetCard({ e, s }: { e: Episode; s: StorySheet }) {
  const pic = useImage(s.images[0]), file = useRef<HTMLInputElement>(null), busy = St.st.generating.has(s.id);
  return (
    <article className={"st-sheet " + s.status + " " + s.kind} id={"sheet-" + s.id}>
      <div className="st-sheet-pic">{pic ? <img src={pic} alt={`${s.name} design`} /> : <span className="st-initial">{s.name.trim()[0]?.toUpperCase() || "?"}</span>}
        {busy && <span className="st-busy"><span className="cr-spin" />Generating…</span>}{s.images.length > 1 && <i className="st-count">{s.images.length}</i>}</div>
      <div className="st-sheet-body">
        <div className="st-sheet-top"><input aria-label="Name" value={s.name} onChange={ev => { s.name = ev.target.value; St.sheetChanged(s); }} />
          <span className={"st-status " + s.status}>{s.status === "approved" ? "Approved" : s.status === "rejected" ? "Rejected" : "Draft"}</span></div>
        <SheetMeta s={s} />
        <textarea aria-label={`${s.name} description`} rows={3} placeholder="What it looks like — age, build, face, hair, wardrobe and colours; or materials, layout and light" value={s.desc} onChange={ev => { s.desc = ev.target.value; St.sheetChanged(s); }} />
        <div className="st-sheet-acts">
          <button type="button" className="st-mini" disabled={busy} onClick={() => void St.generateSheet(s)}><Icon n="spark" />{s.images.length ? "Regenerate" : "Generate"}</button>
          <button type="button" className="st-mini" onClick={() => file.current?.click()}><Icon n="up" />Upload</button>
          <input ref={file} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={async ev => { const f = ev.target.files?.[0]; ev.target.value = ""; if (f) await St.addSheetImage(s, await shrinkImage(f)); }} />
          <span className="spacer" />
          {s.status === "draft" ? <><button type="button" className="st-mini ok" onClick={() => St.approve(e, s)}>✓ Approve</button><button type="button" className="st-mini no" onClick={() => St.reject(e, s)}>✕ Reject</button></>
            : <button type="button" className="st-mini" onClick={() => St.undoReview(s)}>Undo {s.status === "approved" ? "approval" : "reject"}</button>}
          <button type="button" className="st-mini ghost" aria-label={`Delete ${s.name}`} onClick={() => St.removeSheet(e, s)}>🗑</button>
        </div>
      </div>
    </article>
  );
}
function SheetsPanel({ e, kinds }: { e: Episode; kinds: SheetKind[] }) {
  const [f, setF] = useState<"all" | StorySheet["status"]>("all");
  const mine = St.sheetsOf(e).filter(s => kinds.includes(s.kind)), shown = mine.filter(s => f === "all" || s.status === f), count = (x: StorySheet["status"]) => mine.filter(s => s.status === x).length;
  const target = St.st.source?.type === "sheet" ? St.st.source.id : null;
  useEffect(() => { if (target) document.getElementById("sheet-" + target)?.scrollIntoView({ block: "nearest" }); }, [target]);
  return (
    <div className="st-panel">
      <div className="st-row">{kinds.map(k => <button key={k} type="button" className={"rf-add " + (k === "creature" ? "character" : k === "vehicle" || k === "item" ? "prop" : k)} onClick={() => St.addSheet(e, k)}>+ {St.KIND_NAME[k]}</button>)}
        <span className="spacer" /><button type="button" className="st-mini" disabled={St.st.finding} onClick={() => void St.breakDown(e)}>{St.st.finding ? "Breaking down…" : "Break down script"}</button></div>
      <div className="st-filter" role="tablist">{(["all", "draft", "approved", "rejected"] as const).map(x =>
        <button key={x} type="button" role="tab" aria-selected={f === x} onClick={() => setF(x)}>{x === "all" ? `All ${mine.length}` : `${x[0].toUpperCase() + x.slice(1)} ${count(x)}`}</button>)}</div>
      {count("draft") > 1 && <div className="st-row"><button type="button" className="st-mini" onClick={() => { for (const s of mine.filter(x => x.status === "draft" && !x.images.length)) void St.generateSheet(s); }}><Icon n="spark" />Generate all drafts</button></div>}
      {shown.length ? shown.map(s => <SheetCard key={s.id} e={e} s={s} />)
        : <p className="st-hint">{mine.length ? "Nothing here." : `No ${kinds.map(k => St.KIND_NAME[k].toLowerCase() + "s").join(" or ")} yet — add one, or break down the script.`}</p>}
      <p className="st-hint">Approved designs join your reference library, so you can @ them in any prompt and they look the same in every clip. Rejected ones stay out.</p>
    </div>
  );
}
function StepRow({ w, s, i, edit }: { w: StoryWorkflow; s: StoryWorkflow["steps"][number]; i: number; edit: boolean }) {
  const waiting = St.st.paused?.wf === w.id && St.st.paused.step === i + 1;
  return (
    <li className={"st-step" + (waiting ? " paused" : "")}><span className="st-step-n">{i + 1}</span>
      <div><b>{St.STEP_INFO[s.kind].label}</b><small>{St.STEP_INFO[s.kind].line}</small>
        {edit && s.kind !== "approve" && s.kind !== "render" && <input aria-label="Extra instruction" placeholder="Extra instruction (optional), e.g. “anime style”, “keep clips under 8 s”" value={s.note} onChange={ev => { s.note = ev.target.value; changed(); }} />}
        {!edit && s.note && <small className="st-note">“{s.note}”</small>}</div>
      {edit && <span className="st-clip-acts">
        <button type="button" aria-label="Move up" disabled={i === 0} onClick={() => St.moveStep(w, i, -1)}>↑</button>
        <button type="button" aria-label="Move down" disabled={i === w.steps.length - 1} onClick={() => St.moveStep(w, i, 1)}>↓</button>
        <button type="button" aria-label="Remove step" onClick={() => St.removeStep(w, i)}>✕</button></span>}
    </li>
  );
}
function WorkflowsPanel({ e }: { e: Episode }) {
  useStore();
  const [editing, setEditing] = useState<string | null>(null), p = St.st.paused, waiting = p && St.workflowById(p.wf);
  return (
    <div className="st-panel">
      {waiting && <div className="st-banner"><b>“{waiting.name}” is waiting</b><span>Approve or reject the drafts on Characters and World — it carries on by itself after the last one.</span>
        <button type="button" className="st-mini" onClick={() => { St.st.paused = null; void St.runWorkflow(e, waiting, p!.step); }}>Carry on now</button></div>}
      <div className="st-row"><button type="button" className="btn" onClick={() => setEditing(St.copyWorkflow().id)}><Icon n="plus" />New workflow</button></div>
      {St.allWorkflows().map(w => { const edit = editing === w.id && !w.builtIn, live = St.st.runningWf === w.id;
        return (
          <article key={w.id} className={"st-wf" + (live ? " live" : "")} id={"stwf-" + w.id}>
            <div className="st-wf-top">{edit ? <input className="st-wf-name" aria-label="Workflow name" value={w.name} onChange={ev => { w.name = ev.target.value; changed(); }} /> : <b>{w.name}</b>}
              {w.builtIn && <span className="st-tag">Ready-made</span>}</div>
            {edit ? <input aria-label="What it does" placeholder="What it does" value={w.desc} onChange={ev => { w.desc = ev.target.value; changed(); }} /> : w.desc && <p className="st-sub">{w.desc}</p>}
            <ol className="st-steps">{w.steps.map((s, i) => <StepRow key={s.id} w={w} s={s} i={i} edit={edit} />)}</ol>
            {edit && <Menu label="Add a step" value="" display="Add a step" icon={<Icon n="plus" />} items={(Object.keys(St.STEP_INFO) as (keyof typeof St.STEP_INFO)[]).map(k => ({ value: k, label: St.STEP_INFO[k].label, sub: St.STEP_INFO[k].line }))}
              onChange={k => { if (k) St.addStep(w, k as keyof typeof St.STEP_INFO); }} />}
            <div className="st-row">
              <button type="button" className="vs-go st-run" disabled={!!St.st.runningWf || !w.steps.length} onClick={() => void St.runWorkflow(e, w)}><Icon n="play" />{live ? "Running…" : "Run"}</button>
              {w.builtIn ? <button type="button" className="st-mini" onClick={() => setEditing(St.copyWorkflow(w).id)}>Customise</button>
                : <><button type="button" className="st-mini" onClick={() => setEditing(edit ? null : w.id)}>{edit ? "Done" : "Edit"}</button><button type="button" className="st-mini ghost" onClick={() => St.deleteWorkflow(w)}>Delete</button></>}
            </div>
          </article>);
      })}
      <p className="st-hint">Workflows run on the open story. Nothing spends credits until a step generates pictures, plans clips or renders.</p>
    </div>
  );
}
const IDEAS = ["Check the script for continuity problems", "Suggest a cold open for this story", "Which characters still need a design?"];
function CopilotPanel({ e }: { e: Episode }) {
  const [text, setText] = useState(""), end = useRef<HTMLDivElement>(null), n = St.st.chat.length;
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [n]);
  const send = () => { void St.ask(e, text); setText(""); };
  return (
    <div className="st-panel st-copilot">
      <div className="st-chat">
        {n ? St.st.chat.map((m, i) => <p key={i} className={"st-msg " + m.role}>{m.text}</p>)
          : <div className="st-ideas"><b>What shall we work on?</b>{IDEAS.map(x => <button key={x} type="button" onClick={() => void St.ask(e, x)}>↳ {x}</button>)}</div>}
        {St.st.asking && <p className="st-msg assistant"><span className="thinking"><i /><i /><i /></span></p>}
        <div ref={end} />
      </div>
      <div className="st-ask">
        <textarea rows={2} aria-label="Ask the copilot" placeholder="Ask about the story, a shot, or a prompt…" value={text} onChange={ev => setText(ev.target.value)}
          onKeyDown={ev => { if (ev.key === "Enter" && !ev.shiftKey) { ev.preventDefault(); send(); } }} />
        <button type="button" className="send" aria-label="Send" disabled={!text.trim() || St.st.asking} onClick={send}><Icon n="up" /></button>
      </div>
      <p className="st-hint">The copilot sees the script, the sheets and the clips. Answers use your plan's credits.</p>
    </div>
  );
}
const PANELS: [St.Panel, string][] = [["project", "Project"], ["script", "Script"], ["breakdown", "Breakdown"], ["characters", "Characters"], ["world", "World"], ["workflows", "Workflows"], ["copilot", "Copilot"]];
function Production({ e }: { e: Episode }) {
  const p = St.st.panel, draftsOf = (kinds: SheetKind[]) => St.sheetsOf(e).filter(s => kinds.includes(s.kind) && s.status === "draft").length;
  return (
    <aside className="st-side" aria-label="Production">
      <div className="st-tabs st-ptabs" role="tablist">{PANELS.map(([k, l]) => { const n = k === "characters" ? draftsOf(St.CHARACTER_KINDS) : k === "world" ? draftsOf(St.WORLD_KINDS) : 0;
        return <button key={k} type="button" role="tab" id={"stTab-" + k} aria-selected={p === k} onClick={() => { St.st.panel = k; emit(); }}>{l}{n ? <small className="st-dot">{n}</small> : null}</button>; })}</div>
      <div className="st-side-body">
        {p === "project" ? <ProjectPanel e={e} /> : p === "script" ? <ScriptPanel e={e} /> : p === "breakdown" ? <BreakdownPanel e={e} />
          : p === "characters" ? <SheetsPanel e={e} kinds={St.CHARACTER_KINDS} /> : p === "world" ? <SheetsPanel e={e} kinds={St.WORLD_KINDS} />
          : p === "workflows" ? <WorkflowsPanel e={e} /> : <CopilotPanel e={e} />}
      </div>
    </aside>
  );
}

export function StoryEditor() {
  useStore();
  useEffect(() => { St.warmUp(); }, []);
  const e = St.current();
  if (!e) return <div className="st-empty"><button type="button" className="btn primary" onClick={St.newStory}>Start a story</button></div>;
  if (St.st.detail) return (
    <div className="cr-main st-detail">
      <button type="button" className="st-mini st-back" id="stBack" onClick={() => { St.st.detail = false; E.view.review = false; if (!E.view.open) E.view.open = e.id; emit(); }}>← Back to the Story editor</button>
      <EpisodeTab />
    </div>
  );
  return (
    <div className="st" id="storyEditor">
      <TopBar e={e} />
      <div className="st-body">
        <div className="st-left"><SourceMonitor e={e} /><Assets e={e} /></div>
        <div className="st-center"><ProgramMonitor e={e} /><Timeline e={e} /></div>
        <Production e={e} />
      </div>
    </div>
  );
}
