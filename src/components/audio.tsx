/* Audio page: the settings panel on the left (Text to Speech, Voice Change, Translate — no sound effects), and on the
   right the history, grouped by day, each voice-over as a row with its waveform, model and actions. Logic: lib/audio.ts. */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { AudioItem } from "../types";
import { useStore, emit, toast } from "../lib/state";
import * as Au from "../lib/audio";
import * as A from "../lib/actions";
import { getAudio } from "../lib/videostore";
import { fmtCredits } from "../lib/credits";
import { Icon } from "./ui";

const MODES: [Au.Mode, string][] = [["tts", "Text to Speech"], ["change", "Voice Change"], ["translate", "Translate"]];
const MODE_NAME: Record<Au.Mode, string> = { tts: "Text to speech", change: "Voice change", translate: "Translate" };

/** A small popover that closes on a click outside or Escape. */
function Pop({ open, onClose, children, className = "" }: { open: boolean; onClose: () => void; children: ReactNode; className?: string }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node) && !(e.target as HTMLElement).closest?.("[data-pop-anchor]")) onClose(); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("pointerdown", away, true); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", away, true); document.removeEventListener("keydown", esc); };
  }, [open, onClose]);
  return open ? <div ref={box} className={"ap-pop " + className} role="dialog">{children}</div> : null;
}

/* ---------- model and voice pickers ---------- */
function ModelPicker() {
  useStore(); const d = Au.draft, cur = Au.current();
  const [open, setOpen] = useState(false), [q, setQ] = useState("");
  const { featured, rest } = Au.pickerModels(), match = (m: Au.VoiceModel) => !q.trim() || (m.name + " " + m.id).toLowerCase().includes(q.trim().toLowerCase());
  const choose = (id: string) => { Au.pickModel(id); setOpen(false); setQ(""); };
  const row = (m: Au.VoiceModel) => (
    <button key={m.id} type="button" role="option" aria-selected={d.model === m.id} className="ap-opt" onClick={() => choose(m.id)}>
      <span className="ap-ico"><Icon n="bars" /></span><span className="ap-txt"><b>{m.name}</b><small>≈ {fmtCredits(Au.perThousand(m))} credits per 1K characters · {m.voices.length} voices{m.instructions ? " · voice details" : ""}</small></span>
      {d.model === m.id && <span className="ap-tick">✓</span>}</button>);
  const f = featured.filter(match), r = rest.filter(match);
  return (
    <div className="ap-wrap">
      <button type="button" className="ap-row" data-pop-anchor aria-expanded={open} onClick={() => setOpen(o => !o)} disabled={Au.voiceModels.state !== "ready"}>
        <span className="ap-row-txt"><small>Model</small><b>{Au.voiceModels.state === "error" ? "Couldn't load models" : !cur ? "Loading models…" : cur.model.name} <span className="ap-eq"><Icon n="bars" /></span></b></span><Icon n="chevron" /></button>
      <Pop open={open} onClose={() => { setOpen(false); setQ(""); }} className="ap-models">
        <label className="ap-search"><Icon n="search" /><input autoFocus placeholder="Search…" value={q} onChange={e => setQ(e.target.value)} aria-label="Search models" /></label>
        <div className="ap-list" role="listbox" aria-label="Voice models">
          {f.length > 0 && <><div className="ap-group"><Icon n="spark" />Featured models</div>{f.map(row)}</>}
          {r.length > 0 && <><div className="ap-group">All models</div>{r.map(row)}</>}
          {!f.length && !r.length && <p className="ap-empty">No model matches “{q}”.</p>}
        </div>
      </Pop>
    </div>
  );
}
function VoicePicker() {
  useStore(); const cur = Au.current();
  const [open, setOpen] = useState(false), [q, setQ] = useState("");
  if (!cur) return null;
  const list = cur.model.voices.filter(v => !q.trim() || Au.voiceLabel(v).toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <div className="ap-wrap">
      <button type="button" className="ap-row" data-pop-anchor aria-expanded={open} onClick={() => setOpen(o => !o)}>
        <span className="ap-row-txt"><small>Voice</small><b><span className="ap-face" style={{ background: tint(cur.voice) }} />{Au.voiceLabel(cur.voice)}</b></span><Icon n="chevron" /></button>
      <Pop open={open} onClose={() => { setOpen(false); setQ(""); }} className="ap-models">
        <label className="ap-search"><Icon n="search" /><input autoFocus placeholder="Search voices…" value={q} onChange={e => setQ(e.target.value)} aria-label="Search voices" /></label>
        <div className="ap-list" role="listbox" aria-label="Voices">{list.map(v => (
          <button key={v} type="button" role="option" aria-selected={cur.voice === v} className="ap-opt" onClick={() => { Au.pickVoice(v); setOpen(false); setQ(""); }}>
            <span className="ap-face lg" style={{ background: tint(v) }} /><span className="ap-txt"><b>{Au.voiceLabel(v)}</b></span>{cur.voice === v && <span className="ap-tick">✓</span>}</button>))}
          {!list.length && <p className="ap-empty">No voice matches “{q}”.</p>}</div>
      </Pop>
    </div>
  );
}

/* ---------- left panel ---------- */
function Upload() {
  useStore(); const d = Au.draft, inp = useRef<HTMLInputElement>(null), need = d.mode === "change";
  return (
    <div className={"ap-drop" + (d.file ? " has" : "")} onClick={() => !d.file && inp.current?.click()} role="button" tabIndex={0}
      onKeyDown={e => { if ((e.key === "Enter" || e.key === " ") && !d.file) { e.preventDefault(); inp.current?.click(); } }}
      onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); const f = e.dataTransfer.files?.[0]; if (f) take(f); }}>
      <span className="ap-tag">{need ? "Required" : "Optional"}</span>
      {d.file ? <>
        <span className="ap-file"><Icon n="wave" /><b>{d.file.name}</b><small>{(d.file.size / 1048576).toFixed(1)} MB</small></span>
        <span className="ap-file-acts"><button type="button" className="ap-mini" onClick={e => { e.stopPropagation(); inp.current?.click(); }}>Change</button>
          <button type="button" className="ap-mini" onClick={e => { e.stopPropagation(); d.file = null; emit(); }}>Remove</button></span>
      </> : <>
        <span className="ap-icons" aria-hidden="true"><span><Icon n="wave" /></span><span><Icon n="music" /></span><span><Icon n="film" /></span></span>
        <b>{need ? "Add the recording to re-voice" : "Upload media"}</b>
        <small>{d.mode === "change" ? "Perri keeps the words and reads them in the new voice" : d.mode === "translate" ? "A recording to translate — or write the text below" : "A recording whose words to read — or write the script below"}</small>
        <small className="ap-fine">MP3, WAV, M4A, WebM or MP4 · up to 25 MB</small>
      </>}
      <input ref={inp} type="file" accept="audio/*,video/mp4,video/webm" hidden aria-label="Recording" onChange={e => { const f = e.target.files?.[0]; e.target.value = ""; if (f) take(f); }} />
    </div>
  );
}
function take(f: File) {
  if (f.size > Au.MAX_UPLOAD) { toast("That recording is over 25 MB — try a shorter one."); return; }
  Au.draft.file = f; emit();
}
function Side() {
  const { S, ui: u } = useStore(); const d = Au.draft, cur = Au.current(), credits = Au.credits();
  const [adv, setAdv] = useState(false);
  return (
    <aside className="ap-side" aria-label="Audio settings">
      <div className="ap-tabs" role="tablist" aria-label="What to do">{MODES.map(([m, l]) =>
        <button key={m} type="button" role="tab" aria-selected={d.mode === m} onClick={() => { d.mode = m; emit(); }}>{l}</button>)}</div>
      <Upload />
      {d.mode !== "change" && <div className="ap-card ap-script">
        <div className="ap-card-top"><label htmlFor="auText">{d.mode === "translate" ? "Text to translate" : "Script"}</label>
          <span className="ap-count">{d.text.length ? `${d.text.length.toLocaleString("en-IN")} characters` : ""}</span>
          <span className="ap-info" title={d.mode === "translate" ? "Perri translates this, then reads it in the new language." : "Write exactly what the voice will read out loud."}><Icon n="info" /></span></div>
        <textarea id="auText" rows={5} value={d.text} placeholder={d.mode === "translate" ? "Paste the text to translate — or upload a recording above" : "Write exactly what the voice will read out loud."}
          onChange={e => { d.text = e.target.value; emit(); }} />
      </div>}
      {d.mode === "translate" && <div className="ap-card ap-inline"><label htmlFor="auLang">Translate into</label>
        <select id="auLang" value={d.lang} onChange={e => { d.lang = e.target.value as Au.Lang; emit(); }}>{Au.LANGS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>}
      <div className="ap-card ap-pickers"><ModelPicker /><VoicePicker /></div>
      {d.mode === "tts" && <div className="ap-card ap-inline"><span>Batch size</span>
        <span className="ap-step" role="group" aria-label="Voice-overs per Generate">
          <button type="button" aria-label="Fewer" disabled={d.count <= 1} onClick={() => { d.count--; emit(); }}>−</button>
          <span aria-live="polite"><b>{d.count}</b>/4</span>
          <button type="button" aria-label="More" disabled={d.count >= 4} onClick={() => { d.count++; emit(); }}>+</button></span></div>}
      <div className="ap-card ap-script">
        <div className="ap-card-top"><label htmlFor="auNotes">Voice details</label><span className="ap-tag in">Optional</span></div>
        <textarea id="auNotes" rows={2} value={d.notes} disabled={!!cur && !cur.model.instructions}
          placeholder={cur && !cur.model.instructions ? `${cur.model.name} doesn't follow voice details — pick another model to use them` : "e.g. Young female voice with a British accent, soft and warm. Excited, giggling"}
          onChange={e => { d.notes = e.target.value; emit(); }} />
      </div>
      <button type="button" className="ap-adv" aria-expanded={adv} onClick={() => setAdv(a => !a)}><Icon n="sliders" />Advanced settings<Icon n="chevron" /></button>
      {adv && <div className="ap-card ap-inline"><label htmlFor="auSpoken">Script language</label>
        <select id="auSpoken" value={d.spoken} disabled={d.mode === "translate"} onChange={e => { d.spoken = e.target.value as typeof d.spoken; emit(); }}>
          <option value="auto">Detect from the script</option>{Au.LANGS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>}
      <span className="ap-grow" />
      {S.apiKey ? <>
        <button type="button" className="vs-go ap-go" id="auGenerate" disabled={d.busy || !cur} onClick={() => void Au.generate()}>
          {d.busy ? "Making…" : <>Generate {credits != null && <span className="vs-go-cost" title={`${credits.toLocaleString("en-IN")} credits`}><Icon n="spark" />{fmtCredits(credits)}</span>}</>}</button>
        <p className="ap-uses">{credits != null && u.credits?.left != null ? <>Uses {fmtCredits(credits)} of your {fmtCredits(u.credits.left)} credits{d.mode === "translate" ? ", plus a little to translate" : ""}</>
          : d.mode === "change" ? "Priced by the words heard in the recording" : null}</p>
      </> : <div className="ap-card ap-plan"><b>Audio needs a plan</b><span>Voice-overs use credits from a monthly plan.</span>
        <button type="button" className="vs-go ap-go" id="auPlans" onClick={() => A.goView("plans")}>See plans</button></div>}
    </aside>
  );
}

/* ---------- history ---------- */
/** A steady colour per voice for its avatar. */
function tint(seed: string) {
  let h = 0; for (const c of seed) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const a = h % 360, b = (a + 40) % 360;
  return `linear-gradient(135deg,hsl(${a} 85% 62%),hsl(${b} 80% 42%))`;
}
/** Bars for the waveform: drawn from the clip itself once loaded, a steady pattern until then. */
function useBars(blob: Blob | null, id: string, n = 96) {
  const fallback = useMemo(() => { let h = 0; for (const c of id) h = (h * 33 + c.charCodeAt(0)) >>> 0; return Array.from({ length: n }, (_, i) => { h = (h * 1103515245 + 12345) >>> 0; return 0.15 + 0.85 * Math.abs(Math.sin(i / 5 + (h % 100) / 30)) * ((h >>> 8) % 100) / 100; }); }, [id, n]);
  const [bars, setBars] = useState<number[] | null>(null);
  useEffect(() => {
    let live = true; if (!blob) return;
    void (async () => {
      try {
        const ctx = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
        const buf = await ctx.decodeAudioData(await blob.arrayBuffer()); void ctx.close();
        const ch = buf.getChannelData(0), step = Math.floor(ch.length / n) || 1, out: number[] = [];
        for (let i = 0; i < n; i++) { let m = 0; for (let j = i * step; j < Math.min(ch.length, (i + 1) * step); j += 16) m = Math.max(m, Math.abs(ch[j])); out.push(m); }
        const top = Math.max(...out, 0.01); if (live) setBars(out.map(x => Math.max(0.06, x / top)));
      } catch { /* keep the pattern */ }
    })();
    return () => { live = false; };
  }, [blob, n]);
  return bars || fallback;
}
function Row({ a }: { a: AudioItem }) {
  const [blob, setBlob] = useState<Blob | null>(null), [url, setUrl] = useState<string | null>(null), [pos, setPos] = useState(0), [playing, setPlaying] = useState(false), [menu, setMenu] = useState(false);
  const au = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    let u: string | null = null, live = true;
    if (a.status === "ready") void getAudio(a.id).then(b => { if (live && b) { setBlob(b); u = URL.createObjectURL(b); setUrl(u); } });
    return () => { live = false; if (u) URL.revokeObjectURL(u); };
  }, [a.id, a.status]);
  const bars = useBars(blob, a.id);
  const name = Au.voiceLabel(a.voice).split(" · ")[0], model = Au.voiceModels.list.find(m => m.id === a.model)?.name || a.model.split("/").pop();
  const toggle = () => { const el = au.current; if (!el) return; if (el.paused) void el.play().catch(() => undefined); else el.pause(); };
  const seek = (e: React.MouseEvent<HTMLDivElement>) => { const el = au.current; if (!el || !el.duration) return; const r = e.currentTarget.getBoundingClientRect(); el.currentTime = ((e.clientX - r.left) / r.width) * el.duration; if (el.paused) void el.play().catch(() => undefined); };
  return (
    <article className={"ap-item " + a.status + (playing ? " playing" : "")}>
      <button type="button" className="ap-av" style={{ background: tint(a.voice) }} aria-label={playing ? "Pause" : "Play"} disabled={!url} onClick={toggle}>
        <span className="ap-av-ico">{a.status === "busy" ? <span className="cr-spin" /> : playing ? "❚❚" : <Icon n="play" />}</span></button>
      <div className="ap-who"><b>{name}</b><span title={a.text}>{a.status === "failed" ? <em className="ap-err">{a.error || "Failed"}</em> : a.text}</span></div>
      <div className={"ap-wave" + (url ? "" : " off")} onClick={seek} aria-hidden="true">
        {bars.map((h, i) => <i key={i} className={i / bars.length < pos ? "on" : ""} style={{ height: `${Math.round(h * 100)}%` }} />)}
      </div>
      <span className="ap-model"><Icon n="bars" />{model}{a.mode !== "tts" && <small>{MODE_NAME[a.mode]}{a.lang ? ` → ${Au.langName(a.lang)}` : ""}</small>}</span>
      <div className="ap-acts">
        <button type="button" className={a.liked ? "on" : ""} aria-label={a.liked ? "Unlike" : "Like"} aria-pressed={!!a.liked} onClick={() => Au.toggleLike(a)}><Icon n="heart" /></button>
        <button type="button" aria-label="Use these settings again" title="Use again" disabled={a.status === "busy"} onClick={() => Au.reuse(a)}><Icon n="copy" /></button>
        {url ? <a href={url} download={`perri-${name.replace(/\W+/g, "-").toLowerCase()}-${a.id}.mp3`} aria-label="Download MP3" title="Download"><Icon n="download" /></a> : <button type="button" disabled aria-label="Download"><Icon n="download" /></button>}
        <span className="ap-more"><button type="button" aria-label="More" data-pop-anchor aria-expanded={menu} onClick={() => setMenu(m => !m)}><Icon n="dots" /></button>
          <Pop open={menu} onClose={() => setMenu(false)} className="ap-menu">
            <button type="button" onClick={() => { void navigator.clipboard?.writeText(a.text).then(() => toast("Script copied"), () => undefined); setMenu(false); }}>Copy script</button>
            <button type="button" className="danger" disabled={a.status === "busy"} onClick={() => { setMenu(false); Au.removeAudio(a.id); }}>Delete</button>
          </Pop></span>
      </div>
      {url && <audio ref={au} src={url} preload="metadata" onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => { setPlaying(false); setPos(0); }}
        onTimeUpdate={e => { const el = e.currentTarget; if (el.duration) setPos(el.currentTime / el.duration); }} />}
    </article>
  );
}
type Filter = "all" | "liked" | Au.Mode;
const FILTERS: [Filter, string][] = [["all", "All"], ["liked", "Liked"], ["tts", "Text to speech"], ["change", "Voice change"], ["translate", "Translate"]];
const dayOf = (t: number) => new Date(t).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
function History({ list }: { list: AudioItem[] }) {
  const [filter, setFilter] = useState<Filter>("all"), [open, setOpen] = useState(false);
  const shown = list.filter(a => filter === "all" || (filter === "liked" ? a.liked : a.mode === filter));
  const days: [string, AudioItem[]][] = [];
  for (const a of shown) { const k = dayOf(a.createdAt), g = days.find(x => x[0] === k); if (g) g[1].push(a); else days.push([k, [a]]); }
  return (
    <>
      <span className="ap-filter"><button type="button" data-pop-anchor aria-expanded={open} className={filter !== "all" ? "on" : ""} onClick={() => setOpen(o => !o)}><Icon n="filter" />{filter === "all" ? "Filters" : FILTERS.find(f => f[0] === filter)![1]}</button>
        <Pop open={open} onClose={() => setOpen(false)} className="ap-menu right">{FILTERS.map(([k, l]) => <button key={k} type="button" aria-pressed={filter === k} onClick={() => { setFilter(k); setOpen(false); }}>{l}{filter === k ? " ✓" : ""}</button>)}</Pop></span>
      {days.length ? days.map(([day, items]) => (
        <section key={day} className="ap-day"><h2>{day}</h2>{items.map(a => <Row key={a.id} a={a} />)}</section>))
        : <div className="cr-empty"><span className="cr-empty-ico"><Icon n="mic" /></span><strong>{list.length ? "Nothing matches this filter" : "Nothing here yet"}</strong><span>{list.length ? "Try another filter." : "Write a script on the left and press “Generate”"}</span></div>}
      {list.length > 0 && <p className="cr-kept ap-kept">Kept in this browser</p>}
    </>
  );
}
function HowItWorks() {
  return (
    <div className="hw">
      <div className="hw-intro">
        <span className="hw-kicker"><Icon n="mic" />Audio</span>
        <h1>Lifelike voice-overs in a minute</h1>
        <p>Write the words, or upload a recording to re-voice or translate. Choose from top voice models in English, Hindi, Marathi, Tamil and more.</p>
      </div>
      <ol className="hw-steps">
        <li><span className="hw-dot">1</span><div className="hw-body"><b>Write or upload</b><span>Type exactly what to read, or add a recording to re-voice or translate.</span>
          <div className="hw-art" aria-hidden="true"><span className="hw-line"><i />Since you're a winner, you'll want to hear…</span></div></div></li>
        <li><span className="hw-dot">2</span><div className="hw-body"><b>Choose a model and voice</b><span>Choose a model and a voice, and describe how it should sound.</span>
          <div className="hw-art" aria-hidden="true"><span className="hw-chip character">Emily</span><span className="hw-pills"><em>Warm</em><em>British</em><em>Excited</em></span></div></div></li>
        <li><span className="hw-dot">3</span><div className="hw-body"><b>Play, keep, download</b><span>Every take lands in History with its waveform. Like the best one and download the MP3.</span>
          <div className="hw-art ap-how-wave" aria-hidden="true">{Array.from({ length: 48 }, (_, i) => <i key={i} style={{ height: `${20 + Math.round(70 * Math.abs(Math.sin(i * 0.7) * Math.cos(i * 0.23)))}%` }} />)}</div></div></li>
      </ol>
    </div>
  );
}

export function AudioPage() {
  const { S } = useStore();
  useEffect(() => { Au.settle(); void Au.loadVoiceModels(); }, []);
  const list = S.audios || [];
  const [panel, setPanel] = useState<"history" | "how">(list.length ? "history" : "how");
  useEffect(() => { if (list.length) setPanel("history"); }, [list.length]);
  return (
    <div className="create" id="audioPage"><div className="ap">
      <Side />
      <section className="ap-main" aria-label="Your voice-overs">
        <div className="ap-top">
          <div className="ap-seg" role="tablist" aria-label="Panel">
            <button type="button" role="tab" aria-selected={panel === "history"} onClick={() => setPanel("history")}><Icon n="folder" />History</button>
            <button type="button" role="tab" aria-selected={panel === "how"} onClick={() => setPanel("how")}><Icon n="bulb" />How it works</button>
          </div>
        </div>
        {panel === "history" ? <History list={list} /> : <HowItWorks />}
      </section>
    </div></div>
  );
}
