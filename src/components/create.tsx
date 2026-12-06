/* Create page: Image and Video tabs, a fan of recent creations, the composer (frames, references, shots, settings) and
   everything made here. Logic lives in lib/create.ts. */
import { useEffect, useRef, useState } from "react";
import type { Creation, RefElement } from "../types";
import { useStore, emit, ago } from "../lib/state";
import * as C from "../lib/create";
import { shrinkImage } from "../lib/actions";
import { getImage, getVideo } from "../lib/videostore";
import { MAX_SHOTS, IMAGE_SHAPES } from "../lib/media";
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
function PromptBox({ value, onChange, refs, placeholder, id }: { value: string; onChange: (v: string) => void; refs: RefElement[]; placeholder: string; id: string }) {
  const [menu, setMenu] = useState(false);
  return (
    <div className="cr-prompt">
      <textarea id={id} aria-label="Describe what to create" rows={3} placeholder={placeholder} value={value}
        onChange={e => { const v = e.target.value; onChange(v); setMenu(refs.length > 0 && v.endsWith("@")); }} onBlur={() => setTimeout(() => setMenu(false), 150)} />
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

function VideoComposer() {
  const d = C.draft, m = C.currentVideoModel();
  const refs = C.elementsOf(d.elements);
  const total = d.multi ? C.videoPrompt().seconds : d.duration;
  return (
    <>
      {d.multi && <div className="cr-shots" aria-label="Shots">
        {d.shots.map((s, i) => (
          <div key={i} className="cr-shot" style={{ ["--sc" as string]: SHOT_COLORS[i % SHOT_COLORS.length] }}>
            <div className="cr-shot-top"><span>Shot {i + 1}</span>
              <Pick label={`Shot ${i + 1} length`} value={s.seconds} options={[1, 2, 3, 4, 5, 6, 8, 10] as const} fmt={n => `${n}s`} onChange={v => { s.seconds = v; emit(); }} />
              {d.shots.length > 1 && <button type="button" className="cr-x" aria-label={`Remove shot ${i + 1}`} onClick={() => { d.shots.splice(i, 1); emit(); }}>✕</button>}</div>
            <textarea aria-label={`Shot ${i + 1} details`} rows={2} placeholder={`Shot ${i + 1} details`} value={s.text} onChange={e => { s.text = e.target.value; emit(); }} />
          </div>))}
        {d.shots.length < MAX_SHOTS && <button type="button" className="cr-shot-add" aria-label="Add a shot" onClick={() => { d.shots.push({ text: "", seconds: 3 }); emit(); }}>+</button>}
      </div>}
      <div className="cr-box">
        <RefRow target="video" />
        {d.multi
          ? <p className="cr-note">Each shot becomes part of one {total}-second video, with a hard cut between shots.</p>
          : <PromptBox id="crVideoPrompt" value={d.prompt} onChange={v => { d.prompt = v; emit(); }} refs={refs} placeholder={refs.length ? "Describe your video — type @ to mention a reference…" : "Describe your video…"} />}
        <div className="cr-bar">
          <Pick label="Shots" value={d.multi ? "Multi Shot" : "Single Shot"} options={["Single Shot", "Multi Shot"] as const} onChange={v => { d.multi = v === "Multi Shot"; if (d.multi && d.prompt.trim() && !d.shots.some(s => s.text.trim())) d.shots[0].text = d.prompt.trim(); emit(); }} icon={<Icon n="film" />} />
          {m ? <>
            <Menu label="Model" value={m.id} items={videoModelItems(C.videoModels.list)} onChange={id => C.pickVideoModel(id)} icon={<Icon n="spark" />} wide />
            <Pick label="Quality" value={d.resolution} options={m.resolutions} onChange={v => { d.resolution = v; emit(); }} />
            <Pick label="Shape" value={d.aspect} options={m.aspects} onChange={v => { d.aspect = v; emit(); }} shapes />
            {d.multi ? <span className="cr-pick ro" title="Length: the shots' total, rounded to what the model makes">{total} sec</span>
              : <Pick label="Length" value={d.duration} options={m.durations} fmt={n => `${n} sec`} onChange={v => { d.duration = v; emit(); }} />}
            {m.audio && <button type="button" className="cr-pick" aria-pressed={d.audio} title={d.audio ? "Sound on" : "Sound off"} onClick={() => { d.audio = !d.audio; emit(); }}><Icon n={d.audio ? "speak" : "mute"} /><span className="sr">Sound</span></button>}
          </> : <span className="cr-pick ro">{C.videoModels.state === "error" ? "Couldn't load video models" : "Loading models…"}</span>}
          <button type="button" className="cr-pick cr-wand" title="Enhance: turn your idea into a detailed shot prompt" aria-label="Enhance prompt" disabled={d.enhancing} onClick={() => void C.enhance()}><Icon n="wand" />{d.enhancing ? "Enhancing…" : ""}</button>
          <span className="spacer" />
          <button type="button" className="btn primary cr-go" id="crGenerate" disabled={d.busy} onClick={() => void C.generate()}>{d.busy ? "Starting…" : "Generate"}</button>
        </div>
      </div>
    </>
  );
}

function ImageComposer() {
  const d = C.draft, models = C.imageModels(), m = C.currentImageModel();
  return (
    <div className="cr-box">
      <RefRow target="image" />
      <PromptBox id="crImagePrompt" value={d.imgPrompt} onChange={v => { d.imgPrompt = v; emit(); }} refs={C.elementsOf(d.imgElements)} placeholder={d.imgElements.length ? "Describe the picture — type @ to mention a reference…" : "Describe the picture you want…"} />
      <div className="cr-bar">
        {m ? <Menu label="Model" value={m.id} items={models.map(x => ({ value: x.id, label: x.name.replace(/^[^:]+:\s*/, ""), group: LABS[labOf(x.id)] || labOf(x.id), sub: x.img ? "Can also edit a reference picture" : undefined }))} onChange={id => { d.imgModel = id; emit(); }} icon={<Icon n="spark" />} wide />
          : <span className="cr-pick ro">Loading models…</span>}
        <Pick label="Shape" value={d.imgAspect} options={IMAGE_SHAPES} onChange={v => { d.imgAspect = v; emit(); }} shapes />
        <Pick label="How many" value={d.imgCount} options={[1, 2, 3, 4] as const} fmt={n => n === 1 ? "1 image" : `${n} images`} onChange={v => { d.imgCount = v; emit(); }} />
        <span className="spacer" />
        <button type="button" className="btn primary cr-go" id="crGenerate" disabled={d.busy} onClick={() => void C.generate()}>{d.busy ? "Creating…" : "Generate"}</button>
      </div>
    </div>
  );
}

const STATUS: Record<Creation["status"], string> = { pending: "Queued", in_progress: "Rendering", completed: "Ready", failed: "Failed" };
function Item({ c, n = 0 }: { c: Creation; n?: number }) {
  const src = useMedia(c, n);
  const name = c.kind === "video" ? `perri-video-${c.id}.mp4` : `perri-image-${c.id}-${n + 1}.png`;
  return (
    <article className={"cr-item " + c.status} data-kind={c.kind}>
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
      <nav className="cr-rail" aria-label="What to create">
        <button type="button" aria-pressed={t === "image"} onClick={() => C.setTab("image")}><Icon n="image" />Image</button>
        <button type="button" aria-pressed={t === "video"} onClick={() => C.setTab("video")}><Icon n="film" />Video</button>
        <button type="button" aria-pressed={t === "episode"} onClick={() => C.setTab("episode")}><Icon n="compare" />Episode</button>
      </nav>
      <RefDialog />
      {t === "episode" ? <div className="cr-main"><EpisodeTab /></div> : <div className="cr-main">
        <section className="cr-hero">
          <h1>Start creating<br />captivating {t === "video" ? "videos" : "images"}</h1>
        </section>
        {t === "video" ? <VideoComposer /> : <ImageComposer />}
        <section className="cr-list" aria-label={`Your ${t === "video" ? "videos" : "images"}`}>
          {mine.length ? <><h2>Your {t === "video" ? "videos" : "images"}</h2>
            <div className="cr-grid">{mine.flatMap(c => c.kind === "image" && c.status === "completed" ? Array.from({ length: c.count || 1 }, (_, n) => <Item key={c.id + n} c={c} n={n} />) : [<Item key={c.id} c={c} />])}</div></>
            : <p className="cr-empty">{t === "video" ? "Your videos will appear here. They're kept in this browser." : "Your images will appear here. They're kept in this browser."}</p>}
        </section>
      </div>}
    </div>
  );
}
