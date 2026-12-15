/* Audio page: settings on the left (like the Video studio), your voice-overs (or how it works) on the right.
   Logic lives in lib/audio.ts. */
import { useEffect, useRef, useState } from "react";
import type { AudioItem } from "../types";
import { useStore, emit, ago, toast } from "../lib/state";
import * as Au from "../lib/audio";
import * as A from "../lib/actions";
import * as C from "../lib/create";
import { getAudio } from "../lib/videostore";
import { Icon } from "./ui";
import { Menu } from "./menu";

function Seg<T extends string>({ value, options, onChange, label }: { value: T; options: [T, string][]; onChange: (v: T) => void; label: string }) {
  return <div className="vs-seg" role="tablist" aria-label={label}>{options.map(([v, l]) =>
    <button key={v} type="button" role="tab" aria-selected={value === v} onClick={() => onChange(v)}>{l}</button>)}</div>;
}
const MODES: [Au.Mode, string][] = [["tts", "Text to Speech"], ["change", "Voice Change"], ["translate", "Translate"]];
const MODE_NAME: Record<Au.Mode, string> = { tts: "Text to speech", change: "Voice change", translate: "Translate" };
const STEPS = [
  { t: "Write or upload", d: "Type the exact words to read, or add a recording to re-voice or translate.", ic: "pen" as const },
  { t: "Pick a voice", d: "Let Perri pick the right voice for the language, or choose your own and describe how it should sound.", ic: "mic" as const },
  { t: "Generate and download", d: "Play it here, download the MP3, or use it as narration for your videos.", ic: "speak" as const },
];

function Player({ a }: { a: AudioItem }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let url: string | null = null, live = true;
    if (a.status === "ready") void getAudio(a.id).then(b => { if (live && b) { url = URL.createObjectURL(b); setSrc(url); } });
    return () => { live = false; if (url) URL.revokeObjectURL(url); };
  }, [a.id, a.status]);
  return (
    <article className={"au-item " + a.status} data-aos="zoom-in">
      <div className="au-top"><span className="au-badge">{MODE_NAME[a.mode]}{a.lang ? ` → ${Au.langName(a.lang)}` : ""}</span><span className="au-when">{ago(a.createdAt)}</span></div>
      <p className="au-text" title={a.text}>{a.text}</p>
      {a.status === "ready" ? (src ? <audio controls src={src} preload="metadata" /> : <p className="au-note">Not saved in this browser</p>)
        : a.status === "failed" ? <p className="au-note err">{a.error || "Failed"}</p>
        : <p className="au-note"><span className="cr-spin" aria-hidden="true" />Making it…</p>}
      <div className="au-meta">{Au.voiceLabel(a.voice)} · {Au.voiceModels.list.find(m => m.id === a.model)?.name || a.model.split("/").pop()}</div>
      <div className="cr-acts">
        {src && <a className="btn" href={src} download={`perri-voice-${a.id}.mp3`}>Download</a>}
        {a.status !== "busy" && <button type="button" className="btn" onClick={() => Au.reuse(a)}>Reuse</button>}
        {a.status !== "busy" && <button type="button" className="btn ghost" aria-label="Delete this voice-over" onClick={() => Au.removeAudio(a.id)}>✕</button>}
      </div>
    </article>
  );
}

export function AudioPage() {
  const { S, ui: u } = useStore();
  useEffect(() => { Au.settle(); void Au.loadVoiceModels(); }, []);
  const d = Au.draft, list = S.audios || [];
  const [panel, setPanel] = useState<"mine" | "how">(list.length ? "mine" : "how"), [clone, setClone] = useState(false);
  useEffect(() => { if (list.length) setPanel("mine"); }, [list.length]);
  const fileRef = useRef<HTMLInputElement>(null);
  const cur = Au.current(), pick = d.model === "auto" ? Au.autoPick() : null, credits = Au.credits();
  const hasPlan = !!S.apiKey;
  const needsFile = d.mode === "change";
  const ready = Au.voiceModels.state === "ready";
  return (
    <div className="create" id="audioPage"><div className="vs">
      <div className="vs-side" role="region" aria-label="Audio settings">
        <Seg label="What to do" value={d.mode} onChange={m => { d.mode = m; emit(); }} options={MODES} />
        <div className="vs-card vs-model">
          <div className="vs-model-top"><div className="vs-model-name" id="auModelName">{d.model === "auto" ? "Perri picks" : cur?.model.name || "Voice model"}</div>
            <div className="vs-model-why">{!cur ? (Au.voiceModels.state === "error" ? "Couldn't load voices" : "Loading voices…") : pick ? `Using ${pick.model.name} — ${pick.why}` : `≈ ${Au.perThousand(cur.model).toLocaleString("en-IN")} credits per 1,000 characters`}</div></div>
          {ready && cur && <div className="vs-model-pick au-picks">
            <Menu label="Voice model" value={d.model} display={d.model === "auto" ? "Perri picks" : cur.model.name} wide icon={<Icon n="spark" />}
              items={[{ value: "auto", label: "Perri picks", group: "Smart", sub: "The right voice for the language, at good value", chips: ["SMART"] },
                ...Au.voiceModels.list.map(m => ({ value: m.id, label: m.name, group: m.id.split("/")[0], sub: `${m.voices.length} voices${m.instructions ? " · follows voice details" : ""}` }))]}
              onChange={id => id === "auto" ? (d.model = "auto", emit()) : Au.pickModel(id)} />
            <Menu label="Voice" value={cur.voice} display={Au.voiceLabel(cur.voice)} wide icon={<Icon n="mic" />}
              items={cur.model.voices.map(v => ({ value: v, label: Au.voiceLabel(v) }))} onChange={Au.pickVoice} />
          </div>}
        </div>
        {d.mode === "translate" && <div className="vs-card au-lang"><label htmlFor="auLang">Translate into</label>
          <select id="auLang" value={d.lang} onChange={e => { d.lang = e.target.value as Au.Lang; emit(); }}>{Au.LANGS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>}
        {d.mode !== "tts" && <div className={"vs-drop" + (d.file ? " has" : "")}>
          <span className="vs-opt">{needsFile ? "Required" : "Or a recording"}</span>
          <b>{d.file ? d.file.name : "Add a recording"}</b>
          <small>{d.file ? `${(d.file.size / 1048576).toFixed(1)} MB` : "MP3, WAV, M4A or WebM, up to 25 MB"}</small>
          <div className="au-file">
            <button type="button" className="vs-mini" onClick={() => fileRef.current?.click()}><Icon n="plus" />{d.file ? "Change" : "Choose file"}</button>
            {d.file && <button type="button" className="vs-mini" onClick={() => { d.file = null; emit(); }}>Remove</button>}
          </div>
          <input ref={fileRef} type="file" accept="audio/*,video/mp4,video/webm" hidden aria-label="Recording" onChange={e => {
            const f = e.target.files?.[0]; e.target.value = ""; if (!f) return;
            if (f.size > Au.MAX_UPLOAD) { toast("That recording is over 25 MB — try a shorter one."); return; }
            d.file = f; emit(); }} />
          {d.mode === "change" && <small className="au-hint">Perri keeps the words and reads them in the new voice — the timing and feeling of the original aren't kept.</small>}
        </div>}
        {!needsFile && <div className="vs-card vs-prompt">
          <div className="vs-prompt-top"><label htmlFor="auText">{d.mode === "translate" ? "Text to translate" : "Script"}</label><span className="au-count">{d.text.length.toLocaleString("en-IN")} characters</span></div>
          <textarea id="auText" className="au-text-in" rows={6} value={d.text} placeholder={d.mode === "translate" ? "Paste the text — or add a recording above" : "Write exactly what the voice should read"}
            onChange={e => { d.text = e.target.value; emit(); }} />
        </div>}
        <div className="vs-card">
          <label htmlFor="auNotes" className="au-lbl">Voice details <small>{cur && !cur.model.instructions ? "(this model doesn't follow them — try Perri picks or another model)" : "optional"}</small></label>
          <input id="auNotes" className="au-notes" value={d.notes} disabled={!!cur && !cur.model.instructions} placeholder="e.g. warm, slow, like a bedtime story" onChange={e => { d.notes = e.target.value; emit(); }} />
          {d.mode === "tts" && <div className="vs-batch"><span>Batch size</span>
            <span className="cr-step" role="group" aria-label="Voice-overs per Generate">
              <button type="button" aria-label="Fewer" disabled={d.count <= 1} onClick={() => { d.count--; emit(); }}>−</button>
              <span aria-live="polite"><b>{d.count}</b>/4</span>
              <button type="button" aria-label="More" disabled={d.count >= 4} onClick={() => { d.count++; emit(); }}>+</button></span></div>}
        </div>
        {hasPlan ? <>
          <button type="button" className="vs-go" id="auGenerate" disabled={d.busy || !cur} onClick={() => void Au.generate()}>
            {d.busy ? "Making…" : <>Generate {credits != null && <span className="vs-go-cost"><Icon n="spark" />{credits.toLocaleString("en-IN")}</span>}</>}</button>
          <p className="vs-uses">{credits != null && u.credits?.left != null ? <>Uses {credits.toLocaleString("en-IN")} of your {u.credits.left.toLocaleString("en-IN")} credits{d.mode === "translate" ? ", plus a little to translate" : ""}</>
            : d.mode === "change" ? "Priced by the words heard in the recording" : null}</p>
        </> : <div className="vs-card au-plan"><b>Audio needs a plan</b><span>Voice-overs use credits from a monthly plan.</span>
          <button type="button" className="vs-go" id="auPlans" onClick={() => A.goView("plans")}>See plans</button></div>}
        <button type="button" className="au-clone" aria-expanded={clone} onClick={() => setClone(c => !c)}>Clone a voice <span className="au-soon">Coming soon</span></button>
        {clone && <p className="au-hint">Attach a 10–60 second sample and Perri will read in that voice. It arrives once a voice-cloning model is available.</p>}
      </div>
      <section className="vs-main" aria-label="Your voice-overs">
        <div className="vs-tabs"><Seg label="Panel" value={panel} onChange={setPanel} options={[["mine", "My audio"], ["how", "How it works"]]} /></div>
        {panel === "mine" ? (list.length
          ? <div className="vs-grid"><p className="cr-kept">Kept in this browser</p><div className="au-grid">{list.map(a => <Player key={a.id} a={a} />)}</div></div>
          : <div className="cr-empty"><span className="cr-empty-ico"><Icon n="mic" /></span><strong>Nothing here yet</strong><span>Write a script on the left and press “Generate”</span></div>)
          : <div className="vs-how">
            <h1>Make a voice-over in three steps</h1><p>Lifelike speech in English, Hindi and more</p>
            <ol>{STEPS.map((s, i) => <li key={s.t}><div className="vs-how-art" aria-hidden="true"><Icon n={s.ic} /></div><span className="vs-num">{i + 1}</span><b>{s.t}</b><span>{s.d}</span></li>)}</ol>
          </div>}
        <div className="vs-foot"><div><b>Narration for your videos</b><span>Make the voice-over here, then build the clips on the Video page.</span></div>
          <button type="button" className="btn" onClick={() => { C.setTab("video"); A.goView("create"); }}>Open Video</button></div>
      </section>
    </div></div>
  );
}
