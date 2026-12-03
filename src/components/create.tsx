/* Create page: Image and Video tabs, a fan of recent creations, the composer (frames, references, shots, settings) and
   everything made here. Logic lives in lib/create.ts. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Creation } from "../types";
import { useStore, emit, ago } from "../lib/state";
import * as C from "../lib/create";
import { shrinkImage } from "../lib/actions";
import { getImage, getVideo } from "../lib/videostore";
import { MAX_SHOTS, IMAGE_SHAPES, MAX_REFERENCES } from "../lib/media";
import { Icon } from "./ui";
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

/** Upload tile: First frame / Last frame / a reference. */
function Tile({ label, value, onPick, onClear, disabled, hint }: { label: string; value: string; onPick: (url: string) => void; onClear: () => void; disabled?: boolean; hint?: string }) {
  const inp = useRef<HTMLInputElement>(null);
  return (
    <div className={"cr-tile" + (value ? " has" : "") + (disabled ? " off" : "")} title={disabled ? hint : undefined}>
      {value ? <><img src={value} alt={label} /><button type="button" className="cr-x" aria-label={`Remove ${label}`} onClick={onClear}>✕</button></>
        : <button type="button" disabled={disabled} onClick={() => inp.current?.click()}><span className="cr-plus">+</span>{label}</button>}
      <input ref={inp} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={async e => { const f = e.target.files?.[0]; e.target.value = ""; if (f) onPick(await shrinkImage(f)); }} />
    </div>
  );
}

/** Prompt box with an @ menu for the pictures added above it. */
function PromptBox({ value, onChange, images, placeholder, id }: { value: string; onChange: (v: string) => void; images: string[]; placeholder: string; id: string }) {
  const [menu, setMenu] = useState(false);
  return (
    <div className="cr-prompt">
      <textarea id={id} aria-label="Describe what to create" rows={3} placeholder={placeholder} value={value}
        onChange={e => { const v = e.target.value; onChange(v); setMenu(images.length > 0 && v.endsWith("@")); }} onBlur={() => setTimeout(() => setMenu(false), 150)} />
      {menu && <div className="cr-at" role="listbox" aria-label="Refer to a picture">
        {images.map((_, i) => <button key={i} type="button" role="option" aria-selected="false" onMouseDown={e => e.preventDefault()} onClick={() => { onChange(value + `Image ${i + 1} `); setMenu(false); document.getElementById(id)?.focus(); }}>
          <img src={images[i]} alt="" />Image {i + 1}</button>)}
      </div>}
    </div>
  );
}

function Pick<T extends string | number>({ label, value, options, onChange, icon, fmt }: { label: string; value: T; options: readonly T[]; onChange: (v: T) => void; icon?: ReactNode; fmt?: (v: T) => string }) {
  return (
    <label className="cr-pick" title={label}>{icon}<span className="sr">{label}</span>
      <select aria-label={label} value={String(value)} onChange={e => onChange((typeof options[0] === "number" ? Number(e.target.value) : e.target.value) as T)}>
        {options.map(o => <option key={String(o)} value={String(o)}>{fmt ? fmt(o) : String(o)}</option>)}
      </select>
    </label>
  );
}

function VideoComposer() {
  const d = C.draft, m = C.currentVideoModel();
  const firstOk = !!m?.frames.includes("first_frame"), lastOk = !!m?.frames.includes("last_frame"), refsOk = !!m?.references;
  const images = [d.first, d.last, ...d.refs].filter(Boolean);
  const total = d.multi ? C.videoPrompt().seconds : d.duration;
  return (
    <>
      {d.multi && <div className="cr-shots" aria-label="Shots">
        {d.shots.map((s, i) => (
          <div key={i} className="cr-shot" style={{ ["--sc" as string]: SHOT_COLORS[i % SHOT_COLORS.length] }}>
            <div className="cr-shot-top"><span>Shot {i + 1}</span>
              <select aria-label={`Shot ${i + 1} length`} value={s.seconds} onChange={e => { s.seconds = +e.target.value; emit(); }}>{[1, 2, 3, 4, 5, 6, 8, 10].map(n => <option key={n} value={n}>{n}s</option>)}</select>
              {d.shots.length > 1 && <button type="button" className="cr-x" aria-label={`Remove shot ${i + 1}`} onClick={() => { d.shots.splice(i, 1); emit(); }}>✕</button>}</div>
            <textarea aria-label={`Shot ${i + 1} details`} rows={2} placeholder={`Shot ${i + 1} details`} value={s.text} onChange={e => { s.text = e.target.value; emit(); }} />
          </div>))}
        {d.shots.length < MAX_SHOTS && <button type="button" className="cr-shot-add" aria-label="Add a shot" onClick={() => { d.shots.push({ text: "", seconds: 3 }); emit(); }}>+</button>}
      </div>}
      <div className="cr-box">
        <div className="cr-tiles">
          <Tile label="First frame" value={d.first} disabled={!firstOk || d.refs.length > 0} hint={d.refs.length ? "Use frames or references, not both" : `${m?.name || "This model"} can't start from a picture`} onPick={u => { d.first = u; emit(); }} onClear={() => { d.first = ""; d.last = ""; emit(); }} />
          <span className="cr-arrow" aria-hidden="true">⇄</span>
          <Tile label="Last frame" value={d.last} disabled={!lastOk || !d.first} hint={!d.first ? "Add a first frame first" : `${m?.name || "This model"} can't end on a picture`} onPick={u => { d.last = u; emit(); }} onClear={() => { d.last = ""; emit(); }} />
          <span className="cr-sep" aria-hidden="true" />
          {d.refs.map((r, i) => <Tile key={i} label={`Reference ${i + 1}`} value={r} onPick={() => undefined} onClear={() => { d.refs.splice(i, 1); emit(); }} />)}
          {d.refs.length < MAX_REFERENCES && <Tile label="Add references" value="" disabled={!refsOk || !!d.first} hint={d.first ? "Use frames or references, not both" : "References work with Wan 3.0 and MiniMax H3"} onPick={u => { d.refs.push(u); emit(); }} onClear={() => undefined} />}
        </div>
        {d.multi
          ? <p className="cr-note">Each shot becomes part of one {total}-second video, with a hard cut between shots.</p>
          : <PromptBox id="crVideoPrompt" value={d.prompt} onChange={v => { d.prompt = v; emit(); }} images={images} placeholder={images.length ? "Describe your video, or refer to a picture using @…" : "Describe your video…"} />}
        <div className="cr-bar">
          <Pick label="Shots" value={d.multi ? "Multi Shot" : "Single Shot"} options={["Single Shot", "Multi Shot"] as const} onChange={v => { d.multi = v === "Multi Shot"; if (d.multi && d.prompt.trim() && !d.shots.some(s => s.text.trim())) d.shots[0].text = d.prompt.trim(); emit(); }} icon={<Icon n="film" />} />
          {m ? <>
            <Pick label="Model" value={m.id} options={C.videoModels.list.map(x => x.id)} fmt={id => C.videoModels.list.find(x => x.id === id)?.name || id} onChange={id => C.pickVideoModel(id)} icon={<Icon n="spark" />} />
            <Pick label="Quality" value={d.resolution} options={m.resolutions} onChange={v => { d.resolution = v; emit(); }} />
            <Pick label="Shape" value={d.aspect} options={m.aspects} onChange={v => { d.aspect = v; emit(); }} />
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
      <div className="cr-tiles">
        {d.imgRefs.map((r, i) => <Tile key={i} label={`Reference ${i + 1}`} value={r} onPick={() => undefined} onClear={() => { d.imgRefs.splice(i, 1); emit(); }} />)}
        {d.imgRefs.length < 4 && <Tile label="Add references" value="" onPick={u => { d.imgRefs.push(u); emit(); }} onClear={() => undefined} />}
      </div>
      <PromptBox id="crImagePrompt" value={d.imgPrompt} onChange={v => { d.imgPrompt = v; emit(); }} images={d.imgRefs} placeholder={d.imgRefs.length ? "Describe the picture, or refer to one using @…" : "Describe the picture you want…"} />
      <div className="cr-bar">
        {m ? <Pick label="Model" value={m.id} options={models.map(x => x.id)} fmt={id => models.find(x => x.id === id)?.name || id} onChange={id => { d.imgModel = id; emit(); }} icon={<Icon n="spark" />} />
          : <span className="cr-pick ro">Loading models…</span>}
        <Pick label="Shape" value={d.imgAspect} options={IMAGE_SHAPES} onChange={v => { d.imgAspect = v; emit(); }} />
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
        {src && c.kind === "image" && <button type="button" className="btn" onClick={async () => C.toFirstFrame(await shrinkImage(src))}>Make a video</button>}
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
  const fan = mine.filter(c => c.status === "completed").slice(0, 5);
  return (
    <div className="create" id="createPage">
      <nav className="cr-rail" aria-label="What to create">
        <button type="button" aria-pressed={t === "image"} onClick={() => C.setTab("image")}><Icon n="image" />Image</button>
        <button type="button" aria-pressed={t === "video"} onClick={() => C.setTab("video")}><Icon n="film" />Video</button>
        <button type="button" aria-pressed={t === "episode"} onClick={() => C.setTab("episode")}><Icon n="compare" />Episode</button>
      </nav>
      {t === "episode" ? <div className="cr-main"><EpisodeTab /></div> : <div className="cr-main">
        <section className="cr-hero">
          <h1>Start creating<br />captivating {t === "video" ? "videos" : "images"}</h1>
          <div className="cr-fan" aria-hidden="true">
            {Array.from({ length: 5 }, (_, i) => <div key={i} className="cr-card" style={{ ["--i" as string]: i - 2 }}>{fan[i] ? <Media c={fan[i]} /> : <span className="cr-glow" />}</div>)}
          </div>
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
