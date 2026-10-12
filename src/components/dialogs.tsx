import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { PALETTES, SECTORS, MODES, CREDIT_PACKAGES } from "../data";
import { useStore, ui, emit, chat, ago, toast, save, store } from "../lib/state";
import { resolve, MODELS, MODEL_MAP, LOCAL, LABS, labOf, newestOf, price, modeOf, sectorOf, shortName, defaultModel } from "../lib/catalog";
import * as A from "../lib/actions";
import { Avatar, Dialog } from "./ui";
import * as B from "../lib/billing";
import { planLine } from "./billing";

const closeAll = (k: keyof typeof ui.dlg) => () => { ui.dlg[k] = undefined; emit(); };

/* ---------------- model picker (switch / compare / retry) ---------------- */
export function PickerDialog() {
  const { S, ui: u } = useStore(); const p = u.dlg.pick;
  const groups = useMemo(() => {
    if (!p) return [] as [string, string[]][];
    const q = p.q.trim().toLowerCase();
    if (S.offline) return [["🦙 On this device · offline", LOCAL.filter(m => !q || (m.id + " " + m.name).toLowerCase().includes(q)).map(m => m.id)]] as [string, string[]][];
    if (q) return [["Results", MODELS.filter(m => (m.id + " " + m.name).toLowerCase().includes(q)).sort((a, b) => b.created - a.created).slice(0, 40).map(m => m.id)]] as [string, string[]][];
    const out: [string, string[]][] = [];
    if (LOCAL.length) out.push(["🦙 On this device · free & offline", LOCAL.map(m => m.id)]);
    const favs = S.favorites.filter(f => MODEL_MAP.has(f) && !f.startsWith("local/")); if (favs.length) out.push(["★ Favorites", favs]);
    const rec = S.recent.filter(r => !favs.includes(r) && MODEL_MAP.has(r) && !r.startsWith("local/")).slice(0, 5); if (rec.length) out.push(["Recent", rec]);
    const top: string[] = []; for (const lab of ["openai", "anthropic", "google", "x-ai", "deepseek", "perplexity"]) { const m = newestOf(lab); if (m) top.push(m.id); const m2 = MODELS.filter(x => labOf(x.id) === lab && !x.id.includes(":") && x.id !== m?.id).sort((a, b) => b.created - a.created)[0]; if (m2) top.push(m2.id); }
    out.push(["Newest from each lab", top]); return out;
  }, [p, S.offline, S.favorites, S.recent, MODELS.length]); // eslint-disable-line
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => { if (p && matchMedia("(pointer:fine)").matches) setTimeout(() => search.current?.focus(), 0); }, [!!p]); // eslint-disable-line
  if (!p) return <Dialog id="pickDlg" open={false} onClose={() => undefined}><span /></Dialog>;
  const cur = resolve(chat()?.bot).model;
  const title = p.mode === "compare" ? "Compare models" : p.mode === "retry" ? "Ask another AI" : "Switch AI";
  return (
    <Dialog id="pickDlg" open onClose={closeAll("pick")} labelledBy="pickTitle"><div className="sheet">
      <h2 id="pickTitle">{title}</h2>
      <p className="lead" id="pickLead">{p.mode === "compare" ? "Pick up to 3. Your next message goes to all of them side by side." : p.mode === "retry" ? "Get a second opinion on the same message." : "The new AI gets this whole chat and your memory."}</p>
      <input className="ex-search" id="pickSearch" ref={search} aria-label="Search AI models" aria-controls="pickList" type="search" placeholder="Search AI models" style={{ marginBottom: 8 }} value={p.q} onChange={e => { p.q = e.target.value; emit(); }} />
      <div className="picker-list" id="pickList" aria-label="Available AI models">
        {!LOCAL.length && !S.offline && !p.q.trim() && p.mode === "switch" && <button className="pk" id="pkGuide" type="button" onClick={() => { ui.dlg.pick = undefined; ui.dlg.guide = true; emit(); }}><span className="av" style={{ ["--c" as string]: "var(--c-local)" }}>🦙</span><span style={{ minWidth: 0 }}><span className="nm">Add free offline AI</span><span className="ds">Llama, Qwen, Gemma on your computer · step-by-step guide</span></span><span className="r">Setup →</span></button>}
        {groups.some(([, refs]) => refs.length) ? groups.map(([label, refs]) => refs.length ? <div key={label}><div className="pk-h">{label}</div>{refs.map(ref => { const r = resolve(ref), m = MODEL_MAP.get(r.model); return (
          <button key={ref} className="pk" data-pick={ref} aria-pressed={p.mode === "compare" ? p.sel.includes(ref) : undefined} aria-current={p.mode === "switch" && ref === cur} onClick={() => A.pickRef(ref)}>
            {p.mode === "compare" && <span className="pick-check" aria-hidden="true">{p.sel.includes(ref) ? "✓" : ""}</span>}
            <Avatar r={r} /><span style={{ minWidth: 0 }}><span className="nm">{r.name}</span><span className="ds">{r.kind === "bot" ? r.desc : (LABS[labOf(ref)] || labOf(ref))}</span></span>
            <span className="r">{m && r.kind !== "bot" ? (m.local ? "Free" : price(m.pin) + " / " + price(m.pout)) : ""}</span></button>); })}</div> : null)
          : <p className="lead">{S.offline ? "No local models yet — open Settings → Local AI." : "Nothing matches."}</p>}
      </div>
      <div className="row" style={{ marginTop: 12 }}><button className="btn" id="pickExplore" onClick={() => { ui.dlg.pick = undefined; A.goView("explore"); }}>Explore all</button><span className="spacer" style={{ flex: 1 }} />
        {p.mode === "compare" && <button className="btn primary" id="pickDone" disabled={p.sel.length < 2} onClick={A.confirmCompare}>{p.sel.length > 1 ? `Compare ${p.sel.length}` : "Pick 2 or 3"}</button>}
        <button className="btn" data-close onClick={closeAll("pick")}>Close</button></div>
    </div></Dialog>);
}

/* ---------------- type of work & portable skills ---------------- */
export function ModeDialog() {
  const { S, ui: u } = useStore(); const d = u.dlg.mode; const importRef = useRef<HTMLInputElement>(null);
  useEffect(() => { if (d) requestAnimationFrame(() => document.querySelector('#modeList [aria-current="true"]')?.scrollIntoView({ block: "center" })); }, [!!d]); // eslint-disable-line
  if (!d) return <Dialog id="modeDlg" open={false} onClose={() => undefined}><span /></Dialog>;
  const q = d.q.trim().toLowerCase(), cur = chat()?.mode || "general";
  const mine = [...S.skills.map(k => modeOf(k.id)), ...S.bots.map(b => modeOf(b.id))];
  const all = [...MODES.map(m => modeOf(m.id)), ...mine];
  const list = all.filter(m => (d.sector === "all" || m.sector === d.sector) && (!q || (m.name + " " + m.desc + " " + (m.sector === "mine" ? "" : sectorOf(m.sector)[1])).toLowerCase().includes(q)));
  const groups = [...SECTORS.map(x => x[0]), "mine"].map(sec => [sec, list.filter(m => m.sector === sec)] as const).filter(g => g[1].length);
  const tabs: [string, string, string][] = [["all", "All", ""], ...SECTORS.map(x => [x[0], x[1], x[2]] as [string, string, string]), ...(mine.length ? [["mine", "Your skills", "⭐"] as [string, string, string]] : [])];
  return (
    <Dialog id="modeDlg" open onClose={closeAll("mode")} labelledBy="modeTitle"><div className="sheet">
      <h2 id="modeTitle">Type of work &amp; skills</h2>
      <p className="lead">Pick a sector and speciality. It works with any AI model — the model stays the same, only its expertise changes.</p>
      <input className="ex-search" id="modeSearch" aria-label="Search work specialities" aria-controls="modeList" type="search" placeholder="Search specialities — e.g. trailer, GST, SEO, contract" style={{ marginBottom: 8 }} value={d.q} onChange={e => { d.q = e.target.value; d.sector = "all"; emit(); }} />
      <div className="sectors" id="modeSectors">{tabs.map(x => <button key={x[0]} data-sec={x[0]} aria-pressed={d.sector === x[0]} onClick={() => { d.sector = x[0]; emit(); }}>{x[2] ? x[2] + " " : ""}{x[1]}</button>)}</div>
      <div className="picker-list" id="modeList">
        {groups.length ? groups.map(([sec, ms]) => <div key={sec}><div className="pk-h">{sec === "mine" ? "⭐ Your skills" : sec === "skills" ? "🧩 Portable skills — same framework on any model" : `${sectorOf(sec)[2]} ${sectorOf(sec)[1]}`}</div>
          {ms.map(m => { const best = m.best ? newestOf(m.best) : null; return (
            <div key={m.id} className="mrow-wrap" style={{ display: "flex", alignItems: "center" }}>
              <button className="mrow" data-mode={m.id} aria-current={m.id === cur} onClick={() => { ui.dlg.mode = undefined; A.setMode(m.id); }}>
                <span className="modeic" style={{ ["--mc" as string]: m.color }}>{m.icon}</span>
                <span style={{ minWidth: 0 }}><span className="nm">{m.name}</span><span className="ds">{m.desc}</span>
                  {m.portable && <span className="portable">🧩 Portable · works on any model</span>}{best && <span className="best">Works especially well with {best.name}</span>}</span></button>
              {m.custom && <button className="act" data-editskill={m.id} aria-label={`Edit ${m.name}`} onClick={() => { ui.dlg.mode = undefined; ui.dlg.skill = { id: m.id }; emit(); }}>Edit</button>}
            </div>); })}</div>)
          : <p className="lead">No specialities match “{d.q}”. Try another word, or create your own.</p>}
      </div>
      <div className="row" style={{ marginTop: 12 }}>
        <button className="btn" id="modeCustom" onClick={() => { ui.dlg.mode = undefined; ui.dlg.skill = { id: null }; emit(); }}>＋ New skill</button>
        <label className="btn" style={{ cursor: "pointer" }}>Import skill<input type="file" id="skillImport" ref={importRef} accept=".md,.txt" hidden onChange={e => { const f = e.target.files?.[0]; e.target.value = ""; if (f) A.importSkill(f); }} /></label>
        <span style={{ flex: 1 }} /><button className="btn" data-close onClick={closeAll("mode")}>Close</button></div>
    </div></Dialog>);
}

function Field({ id, label, children }: { id: string; label: string; children: ReactNode }) { return <div className="f"><label htmlFor={id}>{label}</label>{children}</div>; }

export function SkillDialog() {
  const { S, ui: u } = useStore(); const d = u.dlg.skill;
  const k = d?.id ? S.skills.find(x => x.id === d.id) : undefined;
  const [f, setF] = useState({ icon: "", name: "", desc: "", steps: "", check: "", out: "", starters: "" });
  useEffect(() => { if (d) setF({ icon: k?.icon || "", name: k?.name || "", desc: k?.desc || "", steps: k?.steps || "", check: k?.check || "", out: k?.out || "", starters: (k?.starters || []).join("\n") }); }, [d?.id, !!d]); // eslint-disable-line
  const set = (key: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [key]: e.target.value });
  return (
    <Dialog id="skillDlg" open={!!d} onClose={closeAll("skill")} labelledBy="skillTitle">
      <form className="sheet" id="skillForm" onSubmit={e => { e.preventDefault(); if (!f.name.trim()) return; A.saveSkill(d?.id || null, { icon: f.icon.trim() || "🧩", name: f.name.trim(), desc: f.desc.trim(), steps: f.steps.trim(), check: f.check.trim(), out: f.out.trim(), starters: f.starters.split("\n").map(x => x.trim()).filter(Boolean) }); }}>
        <h2 id="skillTitle">{d?.id ? "Edit skill" : "New portable skill"}</h2>
        <p className="lead">A skill is a reusable framework — steps, checks and an output format. It works on every model, so you can run it on Claude, then switch to GPT for a second opinion.</p>
        <div className="two"><Field id="k_icon" label="Icon"><input id="k_icon" maxLength={4} placeholder="🧪" value={f.icon} onChange={set("icon")} /></Field>
          <Field id="k_name" label="Name"><input id="k_name" required maxLength={50} placeholder="e.g. Scene Audit" value={f.name} onChange={set("name")} /></Field></div>
        <Field id="k_desc" label="What it does (one line)"><input id="k_desc" maxLength={120} value={f.desc} onChange={set("desc")} /></Field>
        <Field id="k_steps" label="Instructions & steps"><textarea id="k_steps" rows={7} placeholder={"1. First…\n2. Then…"} value={f.steps} onChange={set("steps")} /></Field>
        <details className="skillsec"><summary>Quality checklist &amp; output format (optional)</summary>
          <div style={{ marginTop: 10 }} />
          <Field id="k_check" label="Check before answering (one per line)"><textarea id="k_check" rows={3} value={f.check} onChange={set("check")} /></Field>
          <Field id="k_out" label="Output format"><textarea id="k_out" rows={3} placeholder="e.g. A table of beats, then scores, then the rewrite" value={f.out} onChange={set("out")} /></Field>
          <Field id="k_starters" label="Starter prompts (one per line)"><textarea id="k_starters" rows={2} value={f.starters} onChange={set("starters")} /></Field></details>
        <div className="row">{d?.id && <><button type="button" className="btn danger" id="skillDel" onClick={() => A.deleteSkill(d.id!)}>Delete</button><button type="button" className="btn" id="skillExport" onClick={() => A.exportSkill(d.id!)}>Export as SKILL.md</button></>}
          <span style={{ flex: 1 }} /><button type="button" className="btn" data-close onClick={closeAll("skill")}>Cancel</button><button className="btn primary" type="submit">Save skill</button></div>
      </form></Dialog>);
}

export function BotDialog() {
  const { S, ui: u } = useStore(); const d = u.dlg.bot;
  const b = d?.id ? S.bots.find(x => x.id === d.id) : undefined;
  const [f, setF] = useState({ emoji: "", name: "", desc: "", model: "", prompt: "", starters: "" });
  useEffect(() => { if (d) setF({ emoji: b?.emoji || "", name: b?.name || "", desc: b?.desc || "", model: b?.model || "", prompt: b?.prompt || "", starters: (b?.starters || []).join("\n") }); }, [d?.id, !!d]); // eslint-disable-line
  const set = (key: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [key]: e.target.value });
  const opts = MODELS.filter(m => !m.id.includes(":") || m.local).sort((a, c) => (LABS[labOf(a.id)] ? 0 : 1) - (LABS[labOf(c.id)] ? 0 : 1) || labOf(a.id).localeCompare(labOf(c.id)) || c.created - a.created);
  const labs = [...new Set(opts.map(m => labOf(m.id)))];
  return (
    <Dialog id="botDlg" open={!!d} onClose={closeAll("bot")} labelledBy="botTitle">
      <form className="sheet" id="botForm" onSubmit={e => { e.preventDefault(); if (!f.name.trim()) return; A.saveBot(d?.id || null, { emoji: f.emoji.trim() || "🤖", name: f.name.trim(), desc: f.desc.trim(), model: f.model, prompt: f.prompt.trim(), starters: f.starters.split("\n").map(s => s.trim()).filter(Boolean) }); }}>
        <h2 id="botTitle">{d?.id ? "Edit bot" : "Create a bot"}</h2>
        <p className="lead">A bot is any model plus your own instructions — like a specialist you can call with @.</p>
        <div className="two"><Field id="b_emoji" label="Icon"><input id="b_emoji" maxLength={4} placeholder="🎬" value={f.emoji} onChange={set("emoji")} /></Field>
          <Field id="b_name" label="Name"><input id="b_name" required maxLength={40} placeholder="e.g. Shot Prompt Director" value={f.name} onChange={set("name")} /></Field></div>
        <Field id="b_desc" label="Short description"><input id="b_desc" maxLength={100} placeholder="What it's for" value={f.desc} onChange={set("desc")} /></Field>
        <Field id="b_model" label="Runs on"><select id="b_model" value={f.model} onChange={set("model")}>
          <option value="">Default ({shortName(defaultModel())})</option>
          {labs.map(l => <optgroup key={l} label={LABS[l] || l}>{opts.filter(m => labOf(m.id) === l).map(m => <option key={m.id} value={m.id}>{m.name}</option>)}</optgroup>)}
        </select></Field>
        <Field id="b_prompt" label="Instructions"><textarea id="b_prompt" rows={7} placeholder="How this bot should behave, format, rules it must follow…" value={f.prompt} onChange={set("prompt")} /></Field>
        <Field id="b_starters" label="Conversation starters (one per line, optional)"><textarea id="b_starters" rows={3} value={f.starters} onChange={set("starters")} /></Field>
        <div className="row">{d?.id && <button type="button" className="btn danger" id="botDel" onClick={() => A.deleteBot(d.id!)}>Delete bot</button>}<span style={{ flex: 1 }} />
          <button type="button" className="btn" data-close onClick={closeAll("bot")}>Cancel</button><button className="btn primary" type="submit">Save bot</button></div>
      </form></Dialog>);
}

/* ---------------- memory ---------------- */
export function MemoryDialog() {
  const { S, ui: u } = useStore(); const [text, setText] = useState(""); const [paste, setPaste] = useState(""); const [showPaste, setShowPaste] = useState(false);
  return (
    <Dialog id="memDlg" open={!!u.dlg.mem} onClose={closeAll("mem")} labelledBy="memTitle"><div className="sheet">
      <h2 id="memTitle">Memory</h2>
      <p className="lead">Every model and bot reads this before answering. Type <b>/remember …</b> in any chat to add something.</p>
      <div className="f"><textarea id="memNew" aria-label="New memory" rows={2} placeholder="e.g. I'm a motion designer and AI video producer. Keep script dialogue verbatim." value={text} onChange={e => setText(e.target.value)} /></div>
      <div className="row" style={{ margin: "-4px 0 10px" }}><button className="btn primary" id="memAdd" onClick={() => { if (A.addMemory(text)) setText(""); }}>Save memory</button><button className="btn" id="memPasteBtn" onClick={() => setShowPaste(!showPaste)}>Paste a list</button></div>
      {showPaste && <div className="f" id="memPasteWrap"><label htmlFor="memPaste">One memory per line — from ChatGPT, Claude, or a Memory Hub export</label><textarea id="memPaste" rows={6} value={paste} onChange={e => setPaste(e.target.value)} /><div className="row" style={{ marginTop: 6 }}><button className="btn primary" id="memPasteGo" onClick={() => { A.importMemories(paste); setPaste(""); setShowPaste(false); }}>Add these</button></div></div>}
      <label className="switch"><span>Use memory<small>Send your memory with every message.</small></span><input type="checkbox" id="useMem" checked={S.useMem} onChange={e => { S.useMem = e.target.checked; save(); emit(); }} /></label>
      <label className="switch"><span>Learn automatically<small>Optional extra AI requests save lasting facts as you chat. Uses OpenRouter credit; paused in offline mode.</small></span><input type="checkbox" id="autoMem" checked={S.autoMem} onChange={e => { S.autoMem = e.target.checked; save(); emit(); }} /></label>
      <div className="list" id="memList">{S.memory.length ? [...S.memory].reverse().map(m => (
        <div className="li" key={m.id}><span className="t" contentEditable suppressContentEditableWarning role="textbox" aria-label="Saved memory" data-memedit={m.id}
          onBlur={e => { const t = (e.currentTarget.textContent || "").trim(); if (t && t !== m.text) { m.text = t; save(); toast("Memory updated"); } }}>{m.text}</span>
          <button data-memdel={m.id} onClick={() => { S.memory = S.memory.filter(x => x.id !== m.id); save(); emit(); }}>Delete</button></div>))
        : <p className="lead" style={{ marginTop: 10 }}>Nothing yet. Add a few things, paste a list, or just chat with “Learn automatically” on.</p>}</div>
      <div className="row" style={{ marginTop: 12 }}><span style={{ flex: 1 }} /><button className="btn" data-close onClick={closeAll("mem")}>Done</button></div>
    </div></Dialog>);
}

/* ---------------- settings (incl. local AI) ---------------- */
const PRESETS = ["http://localhost:11434", "http://localhost:1234"];
export function SettingsDialog() {
  const { S, ui: u } = useStore(); const open = !!u.dlg.settings;
  const [key, setKey] = useState(""); const [show, setShow] = useState(false); const [sys, setSys] = useState(""); const [voice, setVoice] = useState("en-IN");
  const [preset, setPreset] = useState(PRESETS[0]); const [custom, setCustom] = useState("");
  const restoreRef = useRef<HTMLInputElement>(null);
  useEffect(() => { if (open) { setKey(S.apiKey); setShow(false); setSys(S.sysExtra); setVoice(S.voiceLang || "en-IN"); const url = S.localUrl || PRESETS[0]; setPreset(PRESETS.includes(url) ? url : "custom"); setCustom(url); } }, [open]); // eslint-disable-line
  const url = preset === "custom" ? (custom.trim() || PRESETS[0]) : preset;
  const lsClass = "localstat " + (u.local.state === "ready" ? "ok" : u.local.state === "down" || u.local.state === "empty" ? "bad" : "");
  return (
    <Dialog id="setDlg" open={open} onClose={closeAll("settings")} labelledBy="setTitle"><div className="sheet">
      <h2 id="setTitle">Workspace settings</h2><p className="lead">Connect your AI models and make them work your way.</p>
      {S.plan && <div className="localbox" id="planCard"><h3>✦ Your plan <span className="offline-badge">{S.plan.status === "active" ? "Active" : "Not active"}</span></h3>
        <p className="lead" style={{ margin: "4px 0" }}>{planLine(S, u.credits)}</p>
        <p className="lead" style={{ margin: "4px 0" }}>Subscription ID: <code>{S.plan.subscriptionId}</code> · {S.plan.email}<br />Manage or cancel using the link in your Razorpay email.</p>
        <div className="row" style={{ gap: 8 }}><button type="button" className="btn" onClick={() => { B.refreshPlanStatus(); B.refreshCredits(); }}>Refresh</button><button type="button" className="btn" onClick={() => { ui.dlg.settings = undefined; A.goView("plans"); }}>Change plan</button>{!u.account.user && <button type="button" className="btn danger" id="removePlan" onClick={B.removePlanFromDevice}>Remove from this device</button>}</div></div>}
      <details className="skillsec" open={!S.plan} style={{ marginTop: 12 }}><summary>{S.plan ? "Use my own OpenRouter key instead (advanced)" : "OpenRouter API key"}</summary>
      <div className="f" style={{ marginTop: 12 }}><label htmlFor="apiKey">OpenRouter API key</label>
        <div className="key-input"><input id="apiKey" type={show ? "text" : "password"} autoComplete="off" spellCheck={false} placeholder="sk-or-…" aria-describedby="keyHelp" value={key} onChange={e => setKey(e.target.value)} />
          <button type="button" id="showKey" aria-pressed={show} aria-label={show ? "Hide API key" : "Show API key"} onClick={() => setShow(!show)}>{show ? "Hide" : "Show"}</button></div></div>
      <p className="lead" id="keyHelp" style={{ marginTop: -6 }}>Stored in this browser and sent only to OpenRouter. <a href="https://openrouter.ai/keys" target="_blank" rel="noopener noreferrer">Create an API key ↗</a> and give it a monthly limit. Model usage is billed separately; a ChatGPT or Claude subscription does not cover it.</p></details>
      <div className="localbox" id="localBox">
        <h3>🦙 Local AI <span className="offline-badge">Free · Private · Offline</span></h3>
        <p className="lead" style={{ margin: "2px 0 4px" }}>Run open-source models like Llama, Qwen, Gemma or Mistral on your own computer with Ollama or LM Studio. No key, no cost, nothing leaves your machine.</p>
        <label className="switch"><span>Use local models<small>Connect to an AI server running on this computer.</small></span><input type="checkbox" id="localOn" checked={S.localOn} onChange={e => A.setLocalOn(e.target.checked, url)} /></label>
        <div className="f"><label htmlFor="localPreset">Local AI app</label>
          <select id="localPreset" value={preset} onChange={e => setPreset(e.target.value)}><option value={PRESETS[0]}>Ollama — localhost:11434</option><option value={PRESETS[1]}>LM Studio — localhost:1234</option><option value="custom">Custom address…</option></select>
          <input id="localUrl" placeholder="http://localhost:11434" spellCheck={false} aria-label="Local server address" hidden={preset !== "custom"} value={custom} onChange={e => setCustom(e.target.value)} /></div>
        <div className="row" style={{ gap: 10 }}><button type="button" className="btn" id="localTest" onClick={() => A.testLocal(url)}>Test connection</button><span className={lsClass} id="localStatus" role="status">{u.local.state === "checking" ? "Checking…" : u.local.msg}</span></div>
        <label className="switch"><span>Offline mode<small>Use only local models. Nothing is sent to the internet. Cloud models and auto-memory pause; ✦ still picks a model and skill using built-in rules.</small></span><input type="checkbox" id="offlineMode" checked={S.offline} onChange={e => A.setOffline(e.target.checked, url)} /></label>
        <button type="button" className="btn primary" id="openGuide" style={{ marginTop: 8 }} onClick={() => { ui.dlg.guide = true; emit(); }}>📋 Step-by-step setup guide — space &amp; requirements</button>
      </div>
      <button type="button" className="settings-appearance" id="shareApp" onClick={A.shareApp}><span aria-hidden="true" style={{ fontSize: 18 }}>💬</span><span>Share AI Hub on WhatsApp</span><span aria-hidden="true">↗</span></button>
      <button type="button" className="settings-appearance" id="settingsAppearance" onClick={() => { ui.dlg.appearance = true; emit(); }}><span className="colour-orbit" aria-hidden="true" /><span>Colours &amp; appearance</span><span aria-hidden="true">↗</span></button>
      <div className="f"><label htmlFor="voiceLang">Voice typing language</label><select id="voiceLang" value={voice} onChange={e => setVoice(e.target.value)}><option value="en-IN">English (India)</option><option value="hi-IN">Hindi</option><option value="en-US">English (US)</option><option value="mr-IN">Marathi</option></select></div>
      <div className="f"><label htmlFor="sysExtra">Instructions for every AI (optional)</label><textarea id="sysExtra" rows={3} placeholder="e.g. Be concise. Use Indian number formats. Reply in English unless I write in Hindi." value={sys} onChange={e => setSys(e.target.value)} /></div>
      <div className="row" style={{ marginBottom: 12 }}>
        <button className="btn" id="backupBtn" onClick={A.backup}>Download backup</button>
        <label className="btn" style={{ cursor: "pointer" }}>Restore backup<input type="file" id="restoreIn" ref={restoreRef} accept=".json" hidden onChange={e => { const f = e.target.files?.[0]; e.target.value = ""; if (f) A.restore(f); }} /></label>
        <button className="btn danger" id="wipeBtn" onClick={A.wipe}>Delete all data</button></div>
      <div className="row"><span style={{ flex: 1 }} /><button className="btn" data-close onClick={closeAll("settings")}>Cancel</button><button className="btn primary" id="saveSet" onClick={() => A.saveSettings(key, sys, voice)}>Save settings</button></div>
    </div></Dialog>);
}

/* ---------------- appearance ---------------- */
export function AppearanceDialog() {
  const { S, ui: u } = useStore(); const mode = (document.documentElement.dataset.theme || "light") as "light" | "dark";
  const [status, setStatus] = useState("Your choice saves automatically.");
  return (
    <Dialog id="appearanceDlg" open={!!u.dlg.appearance} onClose={closeAll("appearance")} labelledBy="appearanceTitle"><div className="sheet appearance-sheet">
      <div className="dialog-heading"><div><h2 id="appearanceTitle">Make yourself at home.</h2><p className="lead">A colour for your mood. A workspace that feels like you.</p></div><button className="tbtn" data-close aria-label="Close appearance" onClick={closeAll("appearance")}>✕</button></div>
      <div className="appearance-section"><span><b>Appearance</b><small>Follow your device or choose a mode.</small></span>
        <div className="seg" id="themeSeg" role="group" aria-label="Appearance mode">{(["system", "light", "dark"] as const).map(t => <button key={t} data-theme={t} aria-pressed={S.theme === t} onClick={() => A.setTheme(t)}>{t[0].toUpperCase() + t.slice(1)}</button>)}</div></div>
      <div className="theme-grid" id="themeGrid" role="group" aria-label="Colour palette">
        {PALETTES.map(p => { const [bg, side, line, panel, accent] = p[mode]; return (
          <button key={p.id} className="theme-card" data-palette-choice={p.id} aria-pressed={S.palette === p.id} style={{ ["--preview-bg" as string]: bg, ["--preview-side" as string]: side, ["--preview-line" as string]: line, ["--preview-panel" as string]: panel, ["--preview-accent" as string]: accent }}
            onClick={() => { A.selectPalette(p.id); setStatus(`${p.name} saved. Your choice applies everywhere.`); }}>
            <span className="mini-preview" aria-hidden="true"><span className="mini-side"><i /><i /><i /><i /></span><span className="mini-main"><b /><i /><span className="mini-boxes"><i /><i /><i /></span><span className="mini-compose" /></span></span>
            <span className="name">{p.name}<span className="check">{S.palette === p.id ? "✓" : ""}</span></span><span className="desc">{p.desc}</span></button>); })}
        <div className="selection-note"><b>Our pick: Deep Indigo</b><span>An indigo accent for a clear, focused workspace. Prefer a pastel? Try Mint Sage.</span></div>
      </div>
      <div className="appearance-foot"><span id="appearanceStatus" role="status">{status}</span><button className="btn primary" data-close onClick={closeAll("appearance")}>Done</button></div>
    </div></Dialog>);
}

/* ---------------- command palette ---------------- */
interface PalItem { g: string; ic: ReactNode; t: string; sub?: string; fn: () => void }
export function CommandPalette() {
  const { S, ui: u } = useStore(); const d = u.dlg.palette; const input = useRef<HTMLInputElement>(null);
  useEffect(() => { if (d) setTimeout(() => input.current?.focus(), 0); }, [!!d]); // eslint-disable-line
  const items: PalItem[] = [];
  if (d) {
    const q = d.q.trim().toLowerCase(); const dark = document.documentElement.dataset.theme === "dark";
    const actions: [string, string, () => void][] = [["New chat", "＋", () => A.newChat()], ["Explore bots and models", "🧭", () => A.goView("explore")], ["Plans and credits", "◈", () => A.goView("plans")],
      ["Compare models", "⚖", () => { ui.view = "chat"; A.openPicker("compare"); }], ["Create a bot", "🤖", () => { ui.dlg.bot = { id: null }; emit(); }], ["Create a portable skill", "🧩", () => { ui.dlg.skill = { id: null }; emit(); }],
      ["Memory", "💡", () => { ui.dlg.mem = true; emit(); }], ["Settings", "⚙", A.openSettings], ["Set up offline AI — Llama, Qwen, Gemma", "🦙", () => { ui.dlg.guide = true; emit(); }], ["Share AI Hub on WhatsApp", "💬", A.shareApp],
      [`Switch to ${dark ? "light" : "dark"} mode`, "◐", () => A.setTheme(dark ? "light" : "dark")]];
    actions.filter(a => !q || a[0].toLowerCase().includes(q)).forEach(a => items.push({ g: "Actions", ic: <span className="ic">{a[1]}</span>, t: a[0], fn: a[2] }));
    if (q) [...MODES.map(m => modeOf(m.id)), ...S.skills.map(k => modeOf(k.id))].filter(m => (m.name + " " + m.desc + " " + (m.sector === "mine" ? "" : sectorOf(m.sector)[1])).toLowerCase().includes(q)).slice(0, 6)
      .forEach(m => items.push({ g: "Type of work", ic: <span className="ic">{m.icon}</span>, t: m.name, sub: m.sector === "mine" ? "Your skill" : sectorOf(m.sector)[1], fn: () => { ui.view = "chat"; A.setMode(m.id); } }));
    S.chats.filter(c => c.messages.length && (!q || c.title.toLowerCase().includes(q) || c.messages.some(m => typeof m.content === "string" && m.content.toLowerCase().includes(q)))).slice(0, q ? 8 : 5)
      .forEach(c => items.push({ g: q ? "Chats" : "Recent chats", ic: <Avatar r={resolve(c.bot)} size="sm" />, t: c.title, sub: ago(c.updated), fn: () => A.openChat(c.id) }));
    const refs = [...S.bots.map(b => b.id), ...LOCAL.map(m => m.id), ...S.favorites.filter(f => !f.startsWith("bot_")), ...(q ? MODELS.filter(m => !m.id.includes(":")).sort((a, b) => b.created - a.created).map(m => m.id) : [])];
    [...new Set(refs)].map(r => resolve(r)).filter(r => !q || (r.name + " " + r.ref).toLowerCase().includes(q)).slice(0, q ? 10 : 6)
      .forEach(r => items.push({ g: "Chat with", ic: <Avatar r={r} size="sm" />, t: r.name, sub: r.kind === "bot" ? "bot" : (LABS[labOf(r.ref)] || ""), fn: () => { A.touchRecent(r.ref); const c = chat(); if (c && !c.messages.length) { ui.view = "chat"; A.setChatBot(r.ref); } else A.newChat(r.ref); } }));
  }
  const run = (i: number) => { const it = items[i]; if (!it) return; ui.dlg.palette = undefined; emit(); it.fn(); };
  let g = "";
  return (
    <Dialog id="palDlg" className="palette" open={!!d} onClose={closeAll("palette")} label="Search your workspace"><div className="sheet">
      <input id="palIn" ref={input} type="search" placeholder="Search chats, bots, models and actions…" aria-label="Search" aria-controls="palList" autoComplete="off" value={d?.q || ""}
        onChange={e => { if (d) { d.q = e.target.value; d.idx = 0; emit(); } }}
        onKeyDown={e => { if (!d) return; if (e.key === "ArrowDown") { e.preventDefault(); d.idx = (d.idx + 1) % Math.max(1, items.length); emit(); } else if (e.key === "ArrowUp") { e.preventDefault(); d.idx = (d.idx - 1 + items.length) % Math.max(1, items.length); emit(); } else if (e.key === "Enter") { e.preventDefault(); run(d.idx); } }} />
      <div className="pal-list" id="palList" role="listbox">{items.length ? items.map((it, i) => { const h = it.g !== g ? <div className="pal-h">{it.g}</div> : null; g = it.g; return (
        <div key={i}>{h}<button className="pal" role="option" data-pal={i} aria-selected={i === (d?.idx || 0)} onClick={() => run(i)}>{it.ic}<span className="t">{it.t}</span>{it.sub && <small>{it.sub}</small>}</button></div>); })
        : <p className="lead" style={{ padding: 10 }}>No results for “{d?.q}”.</p>}</div>
    </div></Dialog>);
}

/* ---------------- package preview ---------------- */
export function PackageDialog() {
  const { ui: u } = useStore(); const p = CREDIT_PACKAGES.find(x => x.id === u.dlg.pkg);
  const fmt = (n: number) => n.toLocaleString("en-IN");
  return (
    <Dialog id="packageDlg" open={!!p} onClose={closeAll("pkg")} labelledBy="packageTitle"><div className="sheet">
      <div className="dialog-heading"><div><span className="package-badge">Package preview</span><h2 id="packageTitle" style={{ marginTop: 12 }}>{p ? `${p.name} package` : "Package details"}</h2></div><button className="tbtn" data-close aria-label="Close package details" onClick={closeAll("pkg")}>✕</button></div>
      {p && <div id="packageDetails"><p className="lead">{p.description}</p><dl className="package-summary"><div><dt>Monthly price</dt><dd>₹{fmt(p.price)}</dd></div><div><dt>Monthly credits</dt><dd>{fmt(p.credits)}</dd></div><div><dt>Access</dt><dd>1 person</dd></div><div><dt>Package status</dt><dd>Not active</dd></div></dl>
        <p className="lead">Proposed total includes applicable taxes. Credits would renew each billing cycle, with no rollover. Final pricing and terms will be confirmed at launch.</p></div>}
      <p className="package-notice"><strong>Checkout is coming soon.</strong><br />You cannot buy or activate a package yet. No payment will be taken. You can keep chatting with your own OpenRouter key or free offline AI.</p>
      <div className="package-actions"><button className="btn" type="button" disabled>Checkout coming soon</button><button className="btn primary" type="button" id="packageUseKey" onClick={() => { ui.dlg.pkg = undefined; A.openSettings(); setTimeout(() => document.getElementById("apiKey")?.focus(), 0); }}>Use my own key</button></div>
    </div></Dialog>);
}
export { store };
