/* Create page: Image, Video and Episode tabs. Image and Video show what's been made, with the composer docked at the
   bottom (reference and style tiles, the prompt with Generate, and the settings row). Logic lives in lib/create.ts. */
import { useEffect, useRef, useState } from "react";
import type { Creation, RefElement } from "../types";
import { useStore, emit, ago, toast } from "../lib/state";
import { videoSeconds } from "../../server/pricing";
import * as C from "../lib/create";
import { shrinkImage } from "../lib/actions";
import { getImage, getVideo } from "../lib/videostore";
import { MAX_SHOTS, IMAGE_SHAPES } from "../lib/media";
import { STYLES, STYLE_KEYS, presetOf } from "../lib/styles";
import { Icon, Dialog } from "./ui";
import { Menu, Pick, videoModelItems } from "./menu";
import { LABS, labOf } from "../lib/catalog";
import { EpisodeTab } from "./episode";

const SHOT_COLORS = ["#3B82F6", "#22C55E", "#F97316", "#A855F7", "#EC4899", "#14B8A6"];

/** A saved file as an object/data URL for <img>/<video> (null while loading or when it isn't in this browser). */
function useMedia(c: Creation, n = 0) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let url: string | null = null, live = true;
    if (c.status === "completed") {
      if (c.kind === "image") void getImage(`${c.id}:${n}`).then(u => { if (live) setSrc(u); });
      else if (c.jobId) void getVideo(c.jobId).then(b => { if (live && b) { url = URL.createObjectURL(b); setSrc(url); } });
    }
    return () => { live = false; if (url) URL.revokeObjectURL(url); };
  }, [c.id, c.status, c.jobId, n]); // eslint-disable-line react-hooks/exhaustive-deps
  return src;
}
function Media({ c, n = 0, controls }: { c: Creation; n?: number; controls?: boolean }) {
  const src = useMedia(c, n);
  if (!src) return <div className="cr-ph" aria-hidden="true"><Icon n={c.kind === "video" ? "play" : "image"} /></div>;
  return c.kind === "video" ? <video src={src} muted={!controls} loop playsInline controls={controls} autoPlay={!controls} preload="metadata" /> : <img src={src} alt={c.prompt.slice(0, 120)} />;
}

/** Prompt box with an @ menu for the references on this video or picture. */
function PromptBox({ value, onChange, refs, placeholder, id, at }: { value: string; onChange: (v: string) => void; refs: RefElement[]; placeholder: string; id: string; /** bumped by the @ button */ at: number }) {
  const [menu, setMenu] = useState(false);
  useEffect(() => { // the @ button: type an @ at the end and show the menu
    if (!at) return;
    const v = value.endsWith("@") ? value : value + (value && !/\s$/.test(value) ? " @" : "@");
    onChange(v); setMenu(refs.length > 0);
    const t = document.getElementById(id) as HTMLTextAreaElement | null; t?.focus(); t?.setSelectionRange(v.length, v.length);
  }, [at]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="cr-prompt">
      <textarea id={id} aria-label="Describe what to create" rows={2} placeholder={placeholder} value={value}
        onChange={e => { const v = e.target.value; onChange(v); setMenu(refs.length > 0 && v.endsWith("@")); }} onBlur={() => setTimeout(() => setMenu(false), 200)}
        onKeyDown={e => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void C.generate(); } }} />
      {menu && <div className="cr-at" role="listbox" aria-label="Mention a reference">
        {refs.map(r => <button key={r.id} type="button" role="option" aria-selected="false" onMouseDown={e => e.preventDefault()} onClick={() => { onChange(value + `${r.name} `); setMenu(false); document.getElementById(id)?.focus(); }}>
          <RefThumb el={r} /><span>{r.name}</span><span className={"rf-kind " + r.kind}>{KIND[r.kind]}</span></button>)}
      </div>}
    </div>
  );
}

/* ---------- references: characters, locations, props ---------- */
const KIND: Record<RefElement["kind"], string> = { character: "Character", location: "Location", prop: "Prop" };
const KIND_ICON: Record<RefElement["kind"], string> = { character: "👤", location: "🏛", prop: "🗝" };
/** A reference's first picture (from this browser's media store), or its type icon. */
function RefThumb({ el }: { el: RefElement }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => { let live = true; setSrc(null); if (el.images[0]) void getImage(el.images[0]).then(u => { if (live) setSrc(u); }); return () => { live = false; }; }, [el.images[0]]); // eslint-disable-line react-hooks/exhaustive-deps
  return src ? <img className="rf-thumb" src={src} alt="" /> : <span className={"rf-thumb rf-blank " + el.kind} aria-hidden="true">{KIND_ICON[el.kind]}</span>;
}
/** The References row: + Character / + Location / + Prop, From library, and the cards on this video or picture. */
function RefRow({ target }: { target: "video" | "image" }) {
  useStore();
  const order = { character: 0, location: 1, prop: 2 };
  const ids = target === "video" ? C.draft.elements : C.draft.imgElements, on = C.elementsOf(ids), lib = C.library().filter(e => !ids.includes(e.id)).sort((a, b) => order[a.kind] - order[b.kind]);
  const note = C.referenceNote(target);
  return (
    <div className="rf">
      <div className="rf-head"><span className="rf-title">References</span>
        {(["character", "location", "prop"] as const).map(k => <button key={k} type="button" className={"rf-add " + k} onClick={() => void C.openRef(target, k)}>+ {KIND[k]}</button>)}
        {lib.length > 0 && <Menu label="From library" value="" display={`From library (${lib.length})`} icon={<Icon n="plus" />} wide
          items={lib.map(e => ({ value: e.id, label: e.name, group: KIND[e.kind] + "s", sub: e.desc || (e.images.length ? `${e.images.length} picture${e.images.length > 1 ? "s" : ""}` : undefined), icon: <RefThumb el={e} /> }))}
          onChange={id => C.addRef(target, id)} />}
      </div>
      {on.length > 0 && <div className="rf-cards">{on.map(e => (
        <div key={e.id} className={"rf-card " + e.kind}>
          <button type="button" className="rf-open" title="Edit this reference" onClick={() => void C.openRef(target, e.kind, e.id)}>
            <RefThumb el={e} /><span className="rf-text"><strong>{e.name}</strong><span className={"rf-kind " + e.kind}>{KIND[e.kind]}{e.images.length > 1 ? ` · ${e.images.length} pictures` : ""}</span></span></button>
          <button type="button" className="cr-x" aria-label={`Take ${e.name} off this ${target}`} onClick={() => C.dropRef(target, e.id)}>✕</button>
        </div>))}</div>}
      {note && <p className="rf-note">{note} Type @ in the prompt to mention one.</p>}
    </div>
  );
}
/** Add or edit a reference: type, name, up to 3 pictures, description (Describe with AI). */
function RefDialog() {
  useStore();
  const r = C.refDlg, inp = useRef<HTMLInputElement>(null);
  return (
    <Dialog id="refDlg" open={r.open} onClose={C.closeRef} labelledBy="refTitle">
      <div className="sheet rf-dlg">
        <h2 id="refTitle">{r.id ? "Edit reference" : `Add a ${r.kind}`}</h2>
        <div className="rf-kinds" role="radiogroup" aria-label="Type">{(["character", "location", "prop"] as const).map(k =>
          <button key={k} type="button" role="radio" aria-checked={r.kind === k} className={"rf-add " + k} onClick={() => { r.kind = k; emit(); }}>{KIND_ICON[k]} {KIND[k]}</button>)}</div>
        <label className="rf-label" htmlFor="refName">Name</label>
        <input id="refName" className="rf-input" placeholder={{ character: "e.g. Mira", location: "e.g. Gate hall", prop: "e.g. Iron torch" }[r.kind]} value={r.name} onChange={e => { r.name = e.target.value; emit(); }} />
        <span className="rf-label">Pictures <span className="rf-hint">up to 3 — e.g. front and side of a character</span></span>
        <div className="rf-pics">
          {r.images.map((src, n) => <div key={n} className="cr-tile has"><img src={src} alt={`${r.name || "Reference"} picture ${n + 1}`} /><button type="button" className="cr-x" aria-label={`Remove picture ${n + 1}`} onClick={() => { r.images.splice(n, 1); emit(); }}>✕</button></div>)}
          {r.images.length < 3 && <div className="cr-tile"><button type="button" onClick={() => inp.current?.click()}><span className="cr-plus">+</span>Add picture</button>
            <input ref={inp} type="file" accept="image/png,image/jpeg,image/webp" multiple hidden onChange={async e => { const fs = [...(e.target.files || [])].slice(0, 3 - r.images.length); e.target.value = ""; for (const f of fs) r.images.push(await shrinkImage(f)); emit(); }} /></div>}
        </div>
        <div className="rf-label-row"><label className="rf-label" htmlFor="refDesc">Description</label>
          <button type="button" className="ep-link" disabled={!r.images.length || r.describing} onClick={() => void C.describeRef()}>{r.describing ? "Describing…" : "Describe with AI"}</button></div>
        <textarea id="refDesc" className="rf-input" rows={3} placeholder={{ character: "Age, face, hair, build, exact wardrobe and colours", location: "Kind of place, layout, fixed features, light", prop: "What it is, shape, size, materials, colours" }[r.kind]} value={r.desc} onChange={e => { r.desc = e.target.value; emit(); }} />
        <p className="rf-hint">The description goes with every prompt, so models that can't take pictures still keep it the same. Kept in this browser.</p>
        <div className="row rf-acts">
          {r.id && <button type="button" className="btn danger" onClick={() => C.deleteRef(r.id!)}>Delete from library</button>}
          <span className="spacer" style={{ flex: 1 }} />
          <button type="button" className="btn" onClick={C.closeRef}>Cancel</button>
          <button type="button" className="btn primary" id="refSave" onClick={() => void C.saveRef()}>{r.id ? "Save" : "Add"}</button>
        </div>
      </div>
    </Dialog>
  );
}

/* ---------- the docked composer: tiles, prompt + Generate, controls ---------- */
/** The References tile: how many are on, and a popover with the References row (add, library, cards). */
function RefsTile({ target, open, setOpen }: { target: "video" | "image"; open: boolean; setOpen: (v: boolean) => void }) {
  const n = (target === "video" ? C.draft.elements : C.draft.imgElements).length;
  return (
    <button type="button" className={"cr-tilebtn ct-refs-btn" + (open ? " open" : "")} aria-expanded={open} aria-label={`References: ${n}`} onClick={() => setOpen(!open)}>
      <span className="ct-thumb plus"><Icon n="plus" /></span><span className="ct-text"><span className="ct-label">References</span><span className="ct-val">{n ? `${n} added` : "None"}</span></span>
    </button>
  );
}
/** The References popover, above the composer (outside the tile strip, which scrolls sideways and would clip it). */
function RefsPop({ target, open, setOpen }: { target: "video" | "image"; open: boolean; setOpen: (v: boolean) => void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { const t = e.target as HTMLElement; if (!box.current?.contains(t) && !t.closest?.(".ct-refs-btn, #refDlg, .mn-pop")) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape" && !C.refDlg.open) setOpen(false); };
    document.addEventListener("pointerdown", away, true); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", away, true); document.removeEventListener("keydown", esc); };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  return open ? <div className="ct-pop" ref={box} role="dialog" aria-label="References"><RefRow target={target} /></div> : null;
}
/** The style tiles for a tab (each choice adds a line to the prompt). */
function StyleTiles({ kind }: { kind: "video" | "image" }) {
  const picks = kind === "video" ? C.draft.style : C.draft.imgStyle;
  return <>{STYLE_KEYS[kind].map(k => {
    const s = STYLES[k];
    return <Menu key={k} tile label={s.title} value={presetOf(k, picks[k]).id} onChange={id => { picks[k] = id; emit(); }}
      items={s.presets.map(p => ({ value: p.id, label: p.label, sub: p.line ? p.line.replace(/^\w/, c => c.toUpperCase()) : "Let the model decide", icon: <span className="ct-sw" style={{ background: p.swatch }} /> }))} />;
  })}</>;
}
/** − 1/4 + */
function Stepper({ label, value, set, max = 4 }: { label: string; value: number; set: (n: number) => void; max?: number }) {
  return (
    <span className="cr-step" role="group" aria-label={label}>
      <button type="button" aria-label={`Fewer (${label})`} disabled={value <= 1} onClick={() => set(value - 1)}>−</button>
      <span aria-live="polite" title={label}><b>{value}</b>/{max}</span>
      <button type="button" aria-label={`More (${label})`} disabled={value >= max} onClick={() => set(value + 1)}>+</button>
    </span>
  );
}
/** + : add a character, location or prop to this video or picture. */
function AddRef({ target }: { target: "video" | "image" }) {
  return <Menu label="Add a reference" value={"" as string} display="" icon={<Icon n="plus" />}
    items={(["character", "location", "prop"] as const).map(k => ({ value: k, label: KIND[k], icon: <span aria-hidden="true">{KIND_ICON[k]}</span>, sub: { character: "A person or creature to keep the same", location: "A place to come back to", prop: "An object that must look the same" }[k] }))}
    onChange={k => void C.openRef(target, k as RefElement["kind"])} />;
}
/** Generate, with about how many credits it will use. */
function GoButton({ busy, credits, busyText = "Starting…" }: { busy: boolean; credits?: number | null; busyText?: string }) {
  return (
    <button type="button" className="cr-go" id="crGenerate" disabled={busy} onClick={() => void C.generate()} title="Generate (Ctrl+Enter)">
      <span>{busy ? busyText : "Generate"}</span>{credits != null && !busy && <small aria-label={`about ${credits} credits`}>✦ {credits.toLocaleString("en-IN")}</small>}
    </button>
  );
}

/* ---------- Video studio: settings on the left, your videos (or how it works) on the right ---------- */
function Seg<T extends string>({ value, options, onChange, label }: { value: T; options: [T, string][]; onChange: (v: T) => void; label: string }) {
  return <div className="vs-seg" role="tablist" aria-label={label}>{options.map(([v, l]) =>
    <button key={v} type="button" role="tab" aria-selected={value === v} onClick={() => onChange(v)}>{l}</button>)}</div>;
}
const STEPS = [
  { t: "Add references", d: "Add characters, places and props, then tag them in your prompt with @.", ic: "plus" as const },
  { t: "Prompt and adjust", d: "Describe the scene, then set length, shape and quality — or let Perri pick the model.", ic: "wand" as const },
  { t: "Generate and export", d: "Download the best take, or tweak it and run it again.", ic: "film" as const },
];
function VideoStudio({ mine }: { mine: Creation[] }) {
  const { ui: u } = useStore();
  const d = C.draft, m = C.currentVideoModel(), pick = d.auto ? C.autoPick() : null;
  const refs = C.elementsOf(d.elements);
  const [mode, setMode] = useState<"create" | "edit" | "fx">("create"), [src, setSrc] = useState<"refs" | "extend">("refs");
  const [panel, setPanel] = useState<"mine" | "how">(mine.length ? "mine" : "how"), [at, setAt] = useState(0);
  useEffect(() => { if (mine.length) setPanel("mine"); }, [mine.length]);
  useEffect(() => { C.syncAuto(); }, [d.prompt, d.elements.length, C.videoModels.state]); // eslint-disable-line react-hooks/exhaustive-deps
  const credits = C.videoCredits(), total = d.multi ? C.videoPrompt().seconds : d.duration;
  const left = u.credits?.left;
  const lenIdx = m ? Math.max(0, m.durations.indexOf(d.duration)) : 0;
  return (
    <div className="vs">
      <div className="vs-side" role="region" aria-label="Video settings">
        <Seg label="What to do" value={mode} onChange={setMode} options={[["create", "Create video"], ["edit", "Edit video"], ["fx", "Effects"]]} />
        {mode !== "create" ? <div className="vs-card vs-soon"><b>{mode === "edit" ? "Edit video" : "Effects"} is coming soon</b>
          <span>{mode === "edit" ? "Change part of a clip — swap an object, restyle a scene or fix a moment — without starting again." : "One-tap looks and camera moves for clips you've made."}</span>
          <button type="button" className="btn" onClick={() => setMode("create")}>Create a video</button></div> : <>
        <div className="vs-card vs-model">
          <div className="vs-model-top"><div className="vs-model-name" id="vsModelName">{d.auto ? "Perri picks" : m?.name || "Video model"}</div>
            <div className="vs-model-why">{!m ? (C.videoModels.state === "error" ? "Couldn't load video models" : "Loading models…") : d.auto && pick ? `Using ${m.name} — ${pick.why}` : m.blurb || m.provider}</div></div>
          {m && <div className="vs-model-pick"><Menu label="Video model" value={d.auto ? "auto" : m.id} display={d.auto ? "Perri picks" : m.name} wide icon={<Icon n="spark" />}
            items={[{ value: "auto", label: "Perri picks", group: "Smart", sub: "Matches your prompt to the right model, at good value", chips: ["SMART"] }, ...videoModelItems(C.videoModels.list)]}
            onChange={id => id === "auto" ? C.setAuto() : C.pickVideoModel(id)} /></div>}
        </div>
        <Seg label="Starting point" value={src} onChange={setSrc} options={[["refs", "References"], ["extend", "Extend video"]]} />
        {src === "extend" ? <div className="vs-card vs-soon"><b>Extend video is coming soon</b><span>Continue a clip you've made from its last moment.</span></div>
          : <div className={"vs-drop" + (refs.length ? " has" : "")}>
            <span className="vs-opt">Optional</span>
            {!refs.length && <div className="vs-drop-head" aria-hidden="true"><span><Icon n="user" /></span><span><Icon n="image" /></span><span><Icon n="film" /></span></div>}
            {!refs.length && <><b>References</b><small>Characters, places and props — tag them with @</small></>}
            <RefRow target="video" />
          </div>}
        <div className="vs-card vs-prompt">
          <div className="vs-prompt-top"><label htmlFor="crVideoPrompt">Prompt</label>
            <button type="button" className="vs-mini" aria-pressed={d.multi} onClick={() => { d.multi = !d.multi; if (d.multi && d.prompt.trim() && !d.shots.some(s => s.text.trim())) d.shots[0].text = d.prompt.trim(); emit(); }}>{d.multi ? "Multi shot" : "Single shot"}</button></div>
          {d.multi ? <div className="vs-shots">{d.shots.map((s, i) => (
            <div key={i} className="cr-shot" style={{ ["--sc" as string]: SHOT_COLORS[i % SHOT_COLORS.length] }}>
              <div className="cr-shot-top"><span>Shot {i + 1}</span>
                <Pick label={`Shot ${i + 1} length`} value={s.seconds} options={[1, 2, 3, 4, 5, 6, 8, 10] as const} fmt={n => `${n}s`} onChange={v => { s.seconds = v; emit(); }} />
                {d.shots.length > 1 && <button type="button" className="cr-x" aria-label={`Remove shot ${i + 1}`} onClick={() => { d.shots.splice(i, 1); emit(); }}>✕</button>}</div>
              <textarea aria-label={`Shot ${i + 1} details`} rows={2} placeholder={`Shot ${i + 1} details`} value={s.text} onChange={e => { s.text = e.target.value; emit(); }} />
            </div>))}
            {d.shots.length < MAX_SHOTS && <button type="button" className="vs-mini" onClick={() => { d.shots.push({ text: "", seconds: 3 }); emit(); }}>+ Add a shot</button>}</div>
            : <PromptBox id="crVideoPrompt" at={at} value={d.prompt} onChange={v => { d.prompt = v; emit(); }} refs={refs} placeholder="Describe the scene in plain words. Mention a reference using @" />}
          <div className="vs-prompt-tools">
            <button type="button" className="vs-mini" disabled={d.enhancing || d.multi} onClick={() => void C.enhance()}><Icon n="wand" />{d.enhancing ? "Enhancing…" : "Enhance with a skill"}</button>
            {refs.length > 0 && !d.multi && <button type="button" className="vs-mini" onClick={() => setAt(n => n + 1)}>@ Tag reference</button>}
          </div>
          <div className="vs-styles"><StyleTiles kind="video" /></div>
        </div>
        <div className="vs-card vs-set">
          {m ? <>
            <div className="vs-set-row">
              <span className="vs-len" title="Length"><Icon n="clock" /><b>{total}s</b></span>
              <Pick label="Shape" value={d.aspect} options={m.aspects} onChange={v => { d.aspect = v; emit(); }} shapes />
              <Pick label="Quality" value={d.resolution} options={m.resolutions} onChange={v => { d.resolution = v; emit(); }} />
              {m.audio && <button type="button" className="cr-pick" aria-pressed={d.audio} aria-label="Sound" onClick={() => { d.audio = !d.audio; emit(); }}><Icon n={d.audio ? "speak" : "mute"} />Sound {d.audio ? "on" : "off"}</button>}
            </div>
            {!d.multi && m.durations.length > 1 && <div className="vs-slider"><input type="range" aria-label="Length in seconds" min={0} max={m.durations.length - 1} step={1} value={lenIdx}
              onChange={e => { d.duration = m.durations[+e.target.value]; emit(); }} /><div className="vs-ticks" aria-hidden="true"><span>{m.durations[0]}s</span><span>{m.durations[m.durations.length - 1]}s</span></div></div>}
            <div className="vs-batch"><span>Batch size</span><Stepper label="Videos per Generate" value={d.count} set={n => { d.count = n; emit(); }} /></div>
          </> : <span className="cr-pick ro">{C.videoModels.state === "error" ? "Couldn't load video models" : "Loading models…"}</span>}
        </div>
        <button type="button" className="vs-go" id="crGenerate" disabled={d.busy || !m} onClick={() => void C.generate()} title="Generate (Ctrl+Enter)">
          {d.busy ? "Starting…" : <>Generate {credits != null && <span className="vs-go-cost"><Icon n="spark" />{credits.toLocaleString("en-IN")}</span>}</>}</button>
        <p className="vs-uses">{credits != null && left != null ? <>Uses {credits.toLocaleString("en-IN")} of your {left.toLocaleString("en-IN")} credits · ≈ {videoSeconds(left)} s of 720p video left</>
          : credits != null ? <>About {credits.toLocaleString("en-IN")} credits</> : null}</p>
        </>}
      </div>
      <section className="vs-main" aria-label="Your videos">
        <div className="vs-tabs"><Seg label="Panel" value={panel} onChange={setPanel} options={[["mine", "My generations"], ["how", "How it works"]]} /></div>
        {panel === "mine" ? (mine.length
          ? <div className="vs-grid"><p className="cr-kept">Kept in this browser</p><div className="cr-grid">{mine.map(c => <Item key={c.id} c={c} />)}</div></div>
          : <div className="cr-empty"><span className="cr-empty-ico"><Icon n="folder" /></span><strong>Nothing here yet</strong><span>Describe a scene on the left and press “Generate”</span></div>)
          : <div className="vs-how">
            <h1>Make a video in three steps</h1><p>From references to a finished clip</p>
            <ol>{STEPS.map((s, i) => <li key={s.t}><div className="vs-how-art" aria-hidden="true"><Icon n={s.ic} /></div><span className="vs-num">{i + 1}</span><b>{s.t}</b><span>{s.d}</span></li>)}</ol>
          </div>}
        <div className="vs-foot"><div><b>Not sure which model fits?</b><span>Perri reads your prompt and picks the right video model for the job.</span></div>
          <button type="button" className="btn" disabled={d.auto} onClick={() => { C.setAuto(); toast("Perri picks is on"); }}>{d.auto ? "Perri picks is on" : "Use Perri picks"}</button></div>
      </section>
    </div>
  );
}

function ImageComposer() {
  const d = C.draft, models = C.imageModels(), m = C.currentImageModel();
  const refs = C.elementsOf(d.imgElements);
  const [refsOpen, setRefsOpen] = useState(false), [at, setAt] = useState(0);
  return (
    <div className="cr-dock">
      <div className="cr-box">
        <RefsPop target="image" open={refsOpen} setOpen={setRefsOpen} />
        <div className="ct-strip"><RefsTile target="image" open={refsOpen} setOpen={setRefsOpen} /><StyleTiles kind="image" /></div>
        <div className="cr-row">
          <PromptBox id="crImagePrompt" at={at} value={d.imgPrompt} onChange={v => { d.imgPrompt = v; emit(); }} refs={refs} placeholder="Describe the picture — use @ to add characters, locations and props" />
          <GoButton busy={d.busy} busyText="Creating…" />
        </div>
        <div className="cr-bar">
          <AddRef target="image" />
          <button type="button" className="cr-pick cr-at-btn" aria-label="Mention a reference" title="Mention a reference (@)" onClick={() => { if (!refs.length) setRefsOpen(true); else setAt(n => n + 1); }}>@</button>
          {m ? <Menu label="Model" value={m.id} items={models.map(x => ({ value: x.id, label: x.name.replace(/^[^:]+:\s*/, ""), group: LABS[labOf(x.id)] || labOf(x.id), sub: x.img ? "Can also edit a reference picture" : undefined }))} onChange={id => { d.imgModel = id; emit(); }} icon={<Icon n="spark" />} wide />
            : <span className="cr-pick ro">Loading models…</span>}
          <Pick label="Shape" value={d.imgAspect} options={IMAGE_SHAPES} onChange={v => { d.imgAspect = v; emit(); }} shapes />
          <Stepper label="Images per Generate" value={d.imgCount} set={n => { d.imgCount = n; emit(); }} />
        </div>
      </div>
    </div>
  );
}

const STATUS: Record<Creation["status"], string> = { pending: "Queued", in_progress: "Rendering", completed: "Ready", failed: "Failed" };
function Item({ c, n = 0 }: { c: Creation; n?: number }) {
  const src = useMedia(c, n);
  const name = c.kind === "video" ? `perri-video-${c.id}.mp4` : `perri-image-${c.id}-${n + 1}.png`;
  return (
    <article className={"cr-item " + c.status} data-kind={c.kind} data-aos="zoom-in">
      <div className="cr-media" style={{ aspectRatio: (c.aspectRatio || "16:9").replace(":", " / ") }}>
        {c.status === "completed" ? <Media c={c} n={n} controls />
          : c.status === "failed" ? <div className="cr-ph err">{c.error || "Failed"}</div>
          : <div className="cr-ph busy"><span className="cr-spin" aria-hidden="true" />{STATUS[c.status]}…</div>}
        {c.status === "completed" && !src && c.kind === "video" && <button type="button" className="btn cr-load" onClick={() => void C.fetchCreation(c.id)}>Load video</button>}
      </div>
      <p className="cr-cap" title={c.prompt}>{c.prompt}</p>
      <div className="cr-meta"><span>{[c.kind === "video" ? `${c.duration}s` : "", c.resolution, c.aspectRatio].filter(Boolean).join(" · ")}</span><span>{ago(c.createdAt)}</span></div>
      <div className="cr-acts">
        {src && <a className="btn" href={src} download={name}>Download</a>}
        {src && c.kind === "image" && <button type="button" className="btn" onClick={async () => C.toVideoReference(await shrinkImage(src), c.prompt)}>Make a video</button>}
        <button type="button" className="btn" onClick={() => C.reuse(c)}>Reuse</button>
        <button type="button" className="btn ghost" aria-label="Remove from this list" onClick={() => C.removeCreation(c.id)}>✕</button>
      </div>
    </article>
  );
}

export function Create() {
  const { S } = useStore(); const t = C.tab();
  useEffect(() => { void C.loadVideoModels(); }, []);
  const mine = (S.creations || []).filter(c => c.kind === t);
  return (
    <div className="create" id="createPage">
      <RefDialog />
      {t === "episode" ? <div className="cr-main"><EpisodeTab /></div> : t === "video" ? <VideoStudio mine={mine} /> : <div className="cr-main docked">
        <h1 className="sr">Create images</h1>
        <section className={"cr-list" + (mine.length ? "" : " empty")} aria-label="Your images">
          {mine.length ? <><h2>Your images <span className="cr-kept">kept in this browser</span></h2>
            <div className="cr-grid">{mine.flatMap(c => c.kind === "image" && c.status === "completed" ? Array.from({ length: c.count || 1 }, (_, n) => <Item key={c.id + n} c={c} n={n} />) : [<Item key={c.id} c={c} />])}</div></>
            : <div className="cr-empty"><span className="cr-empty-ico"><Icon n="folder" /></span><strong>Nothing here yet</strong><span>Start by describing a picture and pressing “Generate”</span></div>}
        </section>
        <ImageComposer />
      </div>}
    </div>
  );
}
