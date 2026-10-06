import { useEffect, useRef, useState, type ReactNode } from "react";
import { GUIDE_MODELS, OS_INFO, STEPS } from "../data";
import { useStore, ui, emit, save, store } from "../lib/state";
import { LOCAL } from "../lib/catalog";
import * as A from "../lib/actions";
import { Dialog } from "./ui";

type OS = keyof typeof OS_INFO;
interface Device { os: OS; cores: number; gpu: string; mobile: boolean; ramDetected: number }
function detectDevice(): Device {
  const ua = navigator.userAgent || "", nav = navigator as Navigator & { userAgentData?: { platform?: string }; deviceMemory?: number };
  const plat = nav.userAgentData?.platform || navigator.platform || "";
  const mobile = /Android|iPhone|iPad|iPod/i.test(ua) || (navigator.maxTouchPoints > 1 && /Mac/.test(plat) && innerWidth < 1100);
  const os: OS = /Win/i.test(plat) || /Windows/.test(ua) ? "windows" : /Mac/i.test(plat) || /Mac OS X/.test(ua) ? "mac" : /Linux|X11|CrOS/.test(plat + ua) ? "linux" : "windows";
  let gpu = "";
  try { const gl = document.createElement("canvas").getContext("webgl"); const ext = gl?.getExtension("WEBGL_debug_renderer_info");
    gpu = gl && ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)).replace(/ANGLE \(|\)$|Direct3D.*$|, OpenGL.*$/g, "").replace(/\s+/g, " ").trim() : ""; } catch { gpu = ""; }
  return { os, cores: navigator.hardwareConcurrency || 0, gpu, mobile, ramDetected: nav.deviceMemory || 0 };
}
const gpuKind = (g: string) => /Apple M|Apple GPU/i.test(g) ? "apple" : /NVIDIA|GeForce|RTX|GTX|Quadro/i.test(g) ? "nvidia" : /Radeon|AMD/i.test(g) ? "amd" : /Intel/i.test(g) ? "intel" : "";
const recommendFor = (ram: number) => ram >= 64 ? ["qwen2.5:14b", "gpt-oss:20b"] : ram >= 32 ? ["qwen2.5:14b", "llama3.2"] : ram >= 16 ? ["qwen2.5:7b", "llama3.2"] : ["llama3.2"];
const tierName = (ram: number) => ram >= 32 ? "Power" : ram >= 16 ? "Standard" : ram >= 8 ? "Starter" : "Too small";
const gb = (n: number) => (n < 1 ? n.toFixed(1) : Math.round(n * 10) / 10) + " GB";

function Cmd({ c, label }: { c: string; label?: string }) {
  const [state, setState] = useState("Copy"); const code = useRef<HTMLElement>(null);
  return <div className="g-cmd"><code ref={code}>{c}</code><button type="button" data-gcopy={c} aria-label={`Copy ${label || "command"}`} onClick={async e => {
    e.preventDefault(); let ok = false; try { await navigator.clipboard.writeText(c); ok = true; } catch { /* fall back to selection */ }
    if (!ok && code.current) { const r = document.createRange(); r.selectNodeContents(code.current); const s = getSelection(); s?.removeAllRanges(); s?.addRange(r); }
    setState(ok ? "Copied ✓" : "Selected"); setTimeout(() => setState("Copy"), 1500); }}>{state}</button></div>;
}
const Link = ({ href, children }: { href: string; children: ReactNode }) => <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>;

export function GuideDialog() {
  const { S, ui: u } = useStore(); const open = !!u.dlg.guide;
  const [dev, setDev] = useState<Device>(() => detectDevice());
  const [os, setOs] = useState<OS>(dev.os); const [ram, setRam] = useState<number>(S.guideRam || 16);
  const [step, setStep] = useState(S.guideStep || 0); const [picks, setPicks] = useState<string[]>([]);
  const [status, setStatus] = useState<{ text: string; ok?: boolean } | null>(null);
  useEffect(() => { if (!open) return; const d = detectDevice(); setDev(d); setOs(d.os);
    const r = S.guideRam || (d.ramDetected && d.ramDetected < 8 ? 4 : 16); setRam(r); setStep(S.guideStep || 0); setPicks(recommendFor(r).slice(0, 1)); setStatus(null); }, [open]); // eslint-disable-line
  const go = (n: number) => { setStep(n); S.guideStep = n; save(); };
  const o = OS_INFO[os], kind = gpuKind(dev.gpu), rec = recommendFor(ram);
  const osSeg = <div className="g-seg" role="group" aria-label="Your computer">{(Object.keys(OS_INFO) as OS[]).map(k => <button key={k} type="button" data-gos={k} aria-pressed={os === k} onClick={() => setOs(k)}>{OS_INFO[k].label}</button>)}</div>;
  const total = o.app + picks.reduce((t, tag) => t + (GUIDE_MODELS.find(m => m.tag === tag)?.gb || 0), 0) + 2;
  const test = async () => {
    setStatus({ text: "Checking…" }); const st = await A.testLocal(store.S.localUrl || "http://localhost:11434");
    setStatus({ text: ui.local.msg, ok: st === "ready" });
  };
  let body: ReactNode = null;
  if (step === 0) body = <>
    <h3>1 · Check your computer</h3>
    {dev.mobile && <div className="g-note g-bad">You're on a phone or tablet. Offline AI needs a laptop or desktop — open this guide on your computer.</div>}
    <p>We detected what we can. Please confirm your computer type and memory (RAM) — the browser can't see everything.</p>
    <div className="g-grid">
      <div className="g-fact"><small>Computer</small><b>{o.label}</b></div>
      <div className="g-fact"><small>Processor threads</small><b>{dev.cores || "Unknown"}</b></div>
      <div className="g-fact"><small>Graphics</small><b>{dev.gpu ? dev.gpu.slice(0, 40) : "Unknown"}</b><small>{kind === "apple" ? "Apple chip — fast for local AI ✓" : kind === "nvidia" ? "NVIDIA — fast for local AI ✓" : kind === "amd" ? "AMD — works, best on Linux" : kind === "intel" ? "Built-in graphics — runs on the processor (slower)" : ""}</small></div>
      <div className="g-fact"><small>Memory reported by browser</small><b>{dev.ramDetected ? (dev.ramDetected >= 8 ? "8 GB or more" : dev.ramDetected + " GB") : "Not available"}</b><small>Browsers only report up to 8 GB</small></div>
    </div>
    <div className="g-card"><b>Your computer type</b>{osSeg}
      <b>How much RAM (memory) does it have?</b>
      <div className="g-seg" role="group" aria-label="RAM">{[8, 16, 32, 64].map(r => <button key={r} type="button" data-gram={r} aria-pressed={ram === r} onClick={() => { setRam(r); S.guideRam = r; save(); setPicks(p => { const k = p.filter(t => (GUIDE_MODELS.find(m => m.tag === t)?.ramMin || 0) <= r); return k.length ? k : recommendFor(r).slice(0, 1); }); }}>{r === 64 ? "64 GB +" : r + " GB"}</button>)}</div>
      <p className="lead" style={{ margin: "4px 0 0" }}>Not sure? Check: {o.ram}</p></div>
    <div className="g-card"><b>Your result: {tierName(ram)} computer</b>
      <p style={{ margin: "4px 0 0" }}>{ram >= 32 ? "You can run strong models (14B–20B) comfortably." : ram >= 16 ? "You can run good 7B–8B models — great for scripts and writing." : ram >= 8 ? "You can run small, fast models (1B–3B). Fine for drafts and ideas; use cloud models for heavy work." : "Under 8 GB is not enough for local AI — use the cloud models instead."}</p></div>
  </>;
  if (step === 1) body = <>
    <h3>2 · Requirements</h3>{osSeg}
    <div className="g-wrap"><table className="g-req"><thead><tr><th /><th>Minimum (works)</th><th>Recommended (smooth)</th><th>You</th></tr></thead><tbody>
      <tr><th>System</th><td>{o.osReq}</td><td>{os === "mac" ? "Latest macOS, Apple M1 or newer" : os === "windows" ? "Windows 11" : "Ubuntu 22.04+"}</td><td>{o.label} <span className="lead">(check your version)</span></td></tr>
      <tr><th>Memory (RAM)</th><td>8 GB</td><td>16 GB or more</td><td className={ram >= 16 ? "g-ok" : ram >= 8 ? "g-warn" : "g-bad"}>{ram === 64 ? "64 GB +" : ram + " GB"} {ram >= 16 ? "✓" : ram >= 8 ? "– small models only" : "✕"}</td></tr>
      <tr><th>Free disk space</th><td>10 GB</td><td>30–50 GB (several models)</td><td>See Step 4 for your exact total</td></tr>
      <tr><th>Processor</th><td>64-bit, from about 2015 or newer</td><td>8+ cores or Apple M-series</td><td>{dev.cores ? dev.cores + " threads" : "—"}</td></tr>
      <tr><th>Graphics card</th><td>Not required</td><td>Apple M-series, or NVIDIA with 6 GB+ memory (3–10× faster)</td><td className={kind === "apple" || kind === "nvidia" ? "g-ok" : ""}>{kind === "apple" ? "Apple chip ✓" : kind === "nvidia" ? "NVIDIA ✓" : kind ? "Works, slower" : "—"}</td></tr>
      <tr><th>Internet</th><td colSpan={3}>Only needed once, to download Ollama and models. After that everything works offline.</td></tr>
      <tr><th>Browser</th><td colSpan={3}>Chrome or Edge recommended for connecting AI Hub to Ollama.</td></tr>
    </tbody></table></div>
    <div className="g-note">How fast? On a 16 GB laptop a 7B model writes roughly a paragraph every few seconds. Without a graphics card, expect it to be slower.</div>
  </>;
  if (step === 2) body = <>
    <h3>3 · Install Ollama (free)</h3>{osSeg}
    <div className="g-card"><b>Space needed for the app:</b> {o.appNote}</div>
    <ol className="g-ol">{os === "windows" ? <>
      <li>Go to <Link href="https://ollama.com/download/windows">ollama.com/download</Link> and click <b>Download for Windows</b>.</li>
      <li>Open <b>OllamaSetup.exe</b> from your Downloads and click <b>Install</b>. No admin password needed.</li>
      <li>When it finishes, a small llama icon appears near the clock — Ollama is running.</li>
      <li>Check it worked: open {o.term} and type:<Cmd c="ollama --version" label="version check" />You should see a version number.</li></>
      : os === "mac" ? <>
      <li>Go to <Link href="https://ollama.com/download/mac">ollama.com/download</Link> and click <b>Download for macOS</b>.</li>
      <li>Open <b>Ollama.dmg</b> and drag Ollama into <b>Applications</b>.</li>
      <li>Open Ollama from Applications. Allow it to install its command-line tool if asked. A llama icon appears in the menu bar.</li>
      <li>Check it worked: open {o.term} and type:<Cmd c="ollama --version" label="version check" />You should see a version number.</li></>
      : <><li>Open {o.term} and run:<Cmd c="curl -fsSL https://ollama.com/install.sh | sh" label="install command" /></li><li>Check it worked:<Cmd c="ollama --version" label="version check" /></li></>}</ol>
    <div className="g-note">Ollama is free, open-source software. It runs quietly in the background and starts with your computer.</div>
  </>;
  if (step === 3) body = <>
    <h3>4 · Choose and download models</h3>
    <p>Tick the models you want. We've marked the best ones for a <b>{ram === 64 ? "64 GB +" : ram + " GB"}</b> {o.label} computer. Start with one — you can add more any time.</p>
    <div className="g-models">{GUIDE_MODELS.map(m => { const too = m.ramMin > ram, isRec = rec.includes(m.tag), slow = !too && m.ramGood > ram; return (
      <label key={m.tag} className={`g-model ${isRec ? "rec" : ""} ${too ? "too" : ""}`}>
        <input type="checkbox" data-gpick={m.tag} checked={picks.includes(m.tag)} disabled={too} onChange={e => setPicks(p => e.target.checked ? [...new Set([...p, m.tag])] : p.filter(x => x !== m.tag))} />
        <span><span className="nm">{m.name}</span><span className="ds"> — {m.good}</span>
          <span className="tags">{isRec && <span className="t-rec">★ Recommended for you</span>}{m.vision && <span>Reads images</span>}{m.extra && <span>{m.extra}</span>}{too ? <span>Needs {m.ramMin} GB+ RAM</span> : slow ? <span>Works, but slow on your RAM</span> : <span>Runs well on your RAM</span>}</span></span>
        <span className="sz"><b>{gb(m.gb)}</b>download · needs {m.ramMin} GB RAM</span>
        {!too && <Cmd c={"ollama pull " + m.tag} label={m.name} />}
      </label>); })}</div>
    <div className="g-card"><b>How to download:</b> open {o.term}, paste a command from above and press Enter. Wait until it says <b>success</b>. Download time depends on your internet (a 5 GB model takes about 5–10 minutes on a fast connection).</div>
    <div className="g-total" role="status"><span>Free space you need{picks.length ? ` for Ollama + ${picks.length} model${picks.length > 1 ? "s" : ""}` : ""}<br /><span className="lead" style={{ margin: 0 }}>Check free space: {o.disk}</span></span><b>≈ {gb(total)}</b></div>
  </>;
  if (step === 4) body = <>
    <h3>5 · Allow AI Hub to talk to Ollama (one time)</h3>{osSeg}
    <p>For safety, Ollama only accepts requests from apps you allow. Run this once:</p>
    <ol className="g-ol"><li>Open {o.term} and run:<Cmd c={o.origins} label="permission command" /></li><li>Restart Ollama: {o.restart}</li></ol>
    <div className="g-note">This allows apps on your computer, such as this AI Hub page, to use your local models. Your models and chats still never leave your computer.</div>
    <div className="g-note">Using LM Studio instead? Open its <b>Developer / Local server</b> tab, start the server and switch on <b>Enable CORS</b>. Then choose “LM Studio” in AI Hub's settings.</div>
  </>;
  if (step === 5) body = <>
    <h3>6 · Connect and test</h3><p>Make sure Ollama is open, then:</p>
    <div className="row" style={{ gap: 10, margin: "10px 0" }}><button type="button" className="btn primary" id="gTest" onClick={test}>Test connection</button><span className={"localstat " + (status?.ok ? "ok" : status && status.text !== "Checking…" ? "bad" : "")} id="gStatus">{status?.text || (u.local.state === "ready" ? u.local.msg : "")}</span></div>
    <div id="gResult">{(status?.ok || (!status && u.local.state === "ready")) && LOCAL.length ? <div className="g-card" style={{ borderColor: "var(--c-local)" }}><b className="g-ok">✓ You're ready.</b> Found: {LOCAL.map(m => m.name).join(", ")}.
      <div className="row" style={{ marginTop: 10, gap: 8 }}><button type="button" className="btn primary" data-gdo="use" onClick={() => A.startLocalChat(false)}>Start chatting offline</button><button type="button" className="btn" data-gdo="offline" onClick={() => A.startLocalChat(true)}>Also turn on Offline mode</button></div></div>
      : status && !status.ok && status.text !== "Checking…" ? <div className="g-note g-bad">{u.local.state === "empty" ? "Ollama is running but has no models. Go back to Step 4 and download one." : "Couldn't connect. Open the Ollama app, check Step 5, then try again."}</div> : null}</div>
    <div className="g-trouble"><h3 style={{ fontSize: 15, marginTop: 16 }}>Troubleshooting</h3>
      <details><summary>“Can't reach” your local AI</summary><p>Open the Ollama app (look for the llama icon). Make sure you did Step 5 and restarted Ollama. Use Chrome or Edge.</p></details>
      <details><summary>Connected, but no models</summary><p>Download one in {o.term}:</p><Cmd c="ollama pull llama3.2" label="starter model" /></details>
      <details><summary>Replies are very slow</summary><p>Pick a smaller model (Llama 3.2 · 3B), close heavy apps like video editors, and keep your laptop plugged in.</p></details>
      <details><summary>Out of disk space / remove a model</summary><p>See installed models and their size:</p><Cmd c="ollama list" label="list models" /><p>Delete one you don't use:</p><Cmd c="ollama rm llama3.1:8b" label="remove model" /><p>Models are stored in <code>{o.where}</code>.</p></details>
      <details><summary>Uninstall everything</summary><p>{os === "windows" ? "Settings → Apps → Installed apps → Ollama → Uninstall. Then delete the .ollama folder in your user folder." : os === "mac" ? "Quit Ollama, move it from Applications to the Bin, then delete the .ollama folder in your home folder." : "Remove the ollama binary and service, then delete ~/.ollama."}</p></details>
    </div>
  </>;
  return (
    <Dialog id="guideDlg" open={open} onClose={() => { ui.dlg.guide = undefined; emit(); }} labelledBy="guideTitle"><div className="sheet">
      <div className="row" style={{ alignItems: "flex-start" }}><div style={{ flex: 1 }}><h2 id="guideTitle">Set up free offline AI</h2><p className="lead" style={{ marginBottom: 8 }}>About 10–20 minutes, once. After this, AI works on your computer with no internet and no cost.</p></div>
        <button className="tbtn" data-close aria-label="Close guide" onClick={() => { ui.dlg.guide = undefined; emit(); }}>✕</button></div>
      <nav className="g-steps" id="gSteps" aria-label="Setup steps">{STEPS.map((t, i) => <button key={i} type="button" className={`g-step ${i < step ? "done" : ""}`} data-gstep={i} aria-current={i === step ? "step" : undefined} onClick={() => go(i)}><b>{i < step ? "✓" : i + 1}</b><span>{t}</span></button>)}</nav>
      <div id="gBody" className="g-pane">{body}</div>
      <div className="g-nav"><button className="btn" id="gBack" disabled={step === 0} onClick={() => go(Math.max(0, step - 1))}>← Back</button><span style={{ flex: 1 }} /><span className="lead" id="gCount" style={{ margin: 0 }}>Step {step + 1} of {STEPS.length}</span>
        <button className="btn primary" id="gNext" onClick={() => step < STEPS.length - 1 ? go(step + 1) : (ui.dlg.guide = undefined, emit())}>{step === STEPS.length - 1 ? "Done" : "Next →"}</button></div>
    </div></Dialog>);
}
