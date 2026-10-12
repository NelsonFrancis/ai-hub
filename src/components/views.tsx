import { memo, type MouseEvent, type ReactNode } from "react";
import type { Attachment, Message } from "../types";
import { PALETTES, CREDIT_PACKAGES } from "../data";
import { useStore, store, ui, chat, ago, toast, emit } from "../lib/state";
import { resolve, MODELS, MODEL_MAP, LABS, labOf, newestOf, shortName, price, handleOf, modeOf, counterpart, LOCAL } from "../lib/catalog";
import { mdRender } from "../lib/content";
import * as A from "../lib/actions";
import { Avatar, Icon } from "./ui";
import { planLine } from "./billing";

/* ---------------- home ---------------- */
const START_ICONS: Record<string, ReactNode> = {
  film: <><rect x="3" y="7" width="13" height="13" rx="2" /><path d="m16 11 5-3v11l-5-3M4 3l4 4M10 3l4 4M16 3l4 4M3 3h18v4H3z" /></>,
  write: <path d="m16 3 5 5-12 12H4v-5zM13 6l5 5M4 20h16" />,
  spark: <path d="m12 2 2.5 7.5L22 12l-7.5 2.5L12 22l-2.5-7.5L2 12l7.5-2.5z" />,
  learn: <path d="M3 4h6a4 4 0 0 1 3 2 4 4 0 0 1 3-2h6v16h-6a4 4 0 0 0-3 2 4 4 0 0 0-3-2H3zM12 6v16" />,
};
const SUGGESTIONS = [
  { title: "Direct a scene", desc: "Cinematic prompts, ready to shoot", icon: "film", mode: "shot", text: "Turn this scene into a cinematic shot prompt: " },
  { title: "Sharpen a script", desc: "Stronger hooks. Better dialogue.", icon: "write", mode: "script", text: "Review this scene and suggest a stronger hook: " },
  { title: "Explore an idea", desc: "A fresh angle on your next project", icon: "spark", mode: "brainstorm", text: "Help me brainstorm 10 different ideas for " },
  { title: "Learn something", desc: "Big ideas, explained simply", icon: "learn", mode: "tutor", text: "Explain this step by step, like I'm new to it: " },
];
const greeting = () => { const h = new Date().getHours(); return h < 5 ? "Working late" : h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening"; };

function applyStarter(text: string, mode?: string) {
  if (!A.navigationReady()) return;
  if (mode) A.setMode(mode);
  ui.input = text; A.captureDraft(); emit(); setTimeout(() => document.getElementById("input")?.focus(), 0);
}

export function Home() {
  const { S } = useStore();
  const c = chat(), r = resolve(c?.bot), mode = modeOf(c?.mode);
  const custom = (mode.starters.length ? mode.starters : r.starters).slice(0, 4);
  const cards = custom.length ? custom.map((s, i) => ({ title: i ? "Try another angle" : "Start with your speciality", desc: s.trim(), text: s, icon: i ? "spark" : "write", mode: undefined as string | undefined })) : SUGGESTIONS;
  const preferred = [...new Set([...LOCAL.map(m => m.id), ...S.favorites, ...S.recent, ...["openai", "anthropic", "google", "deepseek"].map(l => newestOf(l)?.id).filter((x): x is string => !!x)])]
    .filter(ref => ref.startsWith("bot_") ? S.bots.some(b => b.id === ref) : MODEL_MAP.has(ref)).slice(0, 7);
  const recent = S.chats.filter(x => x.messages.length && x.id !== S.current).slice(0, 2);
  const needsKey = !S.apiKey && !LOCAL.length; const live = !!ui.billing?.enabled;
  return (
    <div className="home">
      <div className="hero-row"><div>
        <div className="eyebrow"><span className="tiny-spark" aria-hidden="true">✳</span> {greeting().toUpperCase()} · YOUR SPACE TO CREATE</div>
        <h1 className="greet">What are we<br /><em>making today?</em></h1>
        <p className="intro">Write a scene, untangle an idea, or get a second opinion. Your next thought starts here.</p>
      </div><div className="hero-art" aria-hidden="true"><span>✳</span><i>✦</i></div></div>
      {needsKey && live && <div className="connect-card" id="startCard"><span className="connect-symbol" aria-hidden="true">✦</span><div className="copy"><strong>Start chatting in a minute</strong><p>Plans from ₹500/month — no API key needed. Or use free offline AI on your laptop.</p></div>
        <div className="row" style={{ gap: 8 }}><button className="btn primary" id="seePlans" onClick={() => A.goView("plans")}>See plans <span aria-hidden="true">↗</span></button><button className="btn" onClick={() => { ui.dlg.restore = true; emit(); }}>Restore purchase</button></div></div>}
      {needsKey && !live && <>
        <div className="connect-card"><span className="connect-symbol" aria-hidden="true">↗</span><div className="copy"><strong>One key. Your favourite AI models.</strong><p>Connect OpenRouter to send your first message — or set up free offline AI.</p></div>
          <button className="btn primary" onClick={() => A.openSettings()}>Connect AI <span aria-hidden="true">↗</span></button></div>
        <details className="setup-guide"><summary>How does it work?</summary><ol>
          <li><a href="https://openrouter.ai/keys" target="_blank" rel="noopener noreferrer">Create an OpenRouter key</a> and set a spending limit.</li>
          <li>Save the key in Settings. Paid models need OpenRouter credit.</li>
          <li>Or run free models offline: Settings → Local AI → step-by-step setup guide.</li></ol></details>
      </>}
      <h3>{custom.length ? (mode.id !== "general" ? mode.name : r.name) : "A good place to start"}<span className="caption">PICK A DIRECTION, MAKE IT YOURS</span></h3>
      <div className="starters" style={custom.length ? { gridTemplateColumns: "repeat(2,minmax(0,1fr))" } : undefined}>
        {cards.map((s, i) => <button key={i} className="starter" data-starter={s.text} onClick={() => applyStarter(s.text, s.mode)}>
          <span className="starter-icon" aria-hidden="true"><svg viewBox="0 0 24 24">{START_ICONS[s.icon]}</svg></span><span className="starter-arrow" aria-hidden="true">↗</span>
          <b>{s.title}</b><small>{s.desc}</small></button>)}
      </div>
      {preferred.length > 0 && <>
        <h3 className="shelf-label">Your model shortlist<button data-goexplore onClick={() => A.goView("explore")}>Explore all ↗</button></h3>
        <div className="shelf">{preferred.map(ref => { const b = resolve(ref); return <button key={ref} className="bchip" style={{ ["--c" as string]: b.color }} data-usebot={ref} aria-pressed={ref === r.ref} onClick={() => { A.setChatBot(ref); }}><Avatar r={b} size="sm" />{b.name}</button>; })}</div>
      </>}
      {recent.length > 0 && <><h3>Pick up where you left off</h3><div className="recent">{recent.map(x => { const b = resolve(x.bot); return <button key={x.id} className="rcard" style={{ ["--c" as string]: b.color }} data-openchat={x.id} onClick={() => A.openChat(x.id)}><Avatar r={b} size="sm" /><span style={{ minWidth: 0 }}><b>{x.title}</b><small>{b.name} · {ago(x.updated)}</small></span></button>; })}</div></>}
      <p className="packages-caption">Prefer a monthly credit package? <button className="btn" data-goplans onClick={() => A.goView("plans")}>Explore plans ↗</button></p>
      <div className="personalise"><span>Make it yours</span>
        <div className="palette-shortcuts" role="group" aria-label="Quick colour choices">{PALETTES.map(p => <button key={p.id} className="palette-dot" data-quick-palette={p.id} aria-label={`${p.name} colour palette`} title={p.name} aria-pressed={p.id === S.palette} style={{ ["--swatch" as string]: p.accent }} onClick={() => A.selectPalette(p.id)}><i aria-hidden="true" /></button>)}</div>
        <button data-appearance onClick={() => { ui.dlg.appearance = true; emit(); }}>All appearances ↗</button></div>
    </div>
  );
}

/* ---------------- thread ---------------- */
function Atts({ atts }: { atts?: Attachment[] }) {
  if (!atts?.length) return null;
  return <div className="atts">{atts.map((a, k) => a.kind === "image"
    ? <div className="att" key={k}><img src={a.data} alt="" /><span>{a.name}</span></div>
    : <div className="att" key={k}><span className="fi">{(a.name.split(".").pop() || "").slice(0, 4).toUpperCase()}</span><span>{a.name}</span></div>)}</div>;
}
function Body({ m, id }: { m: { content: string; error?: boolean; streaming?: boolean }; id: string }) {
  if (m.error) return <div className="body err" id={id}>{m.content}</div>;
  if (m.streaming && !m.content) return <div className="body" id={id}><div className="thinking"><i /><i /><i /></div></div>;
  return <div className="body" id={id} dangerouslySetInnerHTML={{ __html: mdRender(m.content, !!m.streaming) }} />;
}
async function copy(text: string) { try { await navigator.clipboard.writeText(text); toast("Copied"); } catch { toast("Couldn't copy"); } }

const MessageView = memo(function MessageView({ m, i, last }: { m: Message; i: number; last: boolean; rev?: number; busy: boolean }) {
  if (m.role === "note") return <div className="note"><span>{m.content}</span></div>;
  if (m.role === "user") return (
    <div className="m-user"><Atts atts={m.atts} />{m.to && <span className="to">to {m.to.map(x => resolve(x).name).join(", ")}</span>}
      <div className="bub">{m.content}</div>
      <div className="acts"><button className="act" data-edit={i} onClick={() => A.editMessage(i)}><Icon n="edit" />Edit</button>
        <button className="act" data-remember={i} onClick={() => A.addMemory(m.content)}><Icon n="plus" />Remember</button>
        <button className="act" data-copy={i} onClick={() => copy(m.content)}><Icon n="copy" />Copy</button></div></div>);
  if (m.role === "multi") return (
    <div className={`multi n${m.items?.length || 0}`}>{(m.items || []).map((it, j) => { const r = resolve(it.bot); return (
      <div key={j} className={`mcard ${m.chosen === j ? "chosen" : ""}`} style={{ ["--c" as string]: r.color }}>
        <div className="h"><Avatar r={r} size="sm" /><b>{r.name}</b>{!it.streaming && !it.error && it.ms ? <span className="badge">{(it.ms / 1000).toFixed(1)}s</span> : null}<small>{it.cost ? "$" + it.cost.toFixed(4) : ""}</small></div>
        <Body m={it} id={`b${i}_${j}`} />
        {!it.streaming && <div className="row"><button className="pick" data-choose={`${i}_${j}`} onClick={() => A.chooseItem(i, j)}>{m.chosen === j ? "Continuing with this" : "Continue with this"}</button><button className="act" data-copy={`${i}_${j}`} aria-label="Copy" onClick={() => copy(it.content)}><Icon n="copy" /></button></div>}
      </div>); })}</div>);
  const r = resolve(m.bot), md = m.mode && m.mode !== "general" ? modeOf(m.mode) : null;
  const cp = !m.streaming ? counterpart(m.bot) : undefined, cr = cp ? resolve(cp) : null;
  return (
    <div className={`m-ai ${last ? "last" : ""}`} style={{ ["--c" as string]: r.color }}><Avatar r={r} />
      <div className="body-wrap" style={{ minWidth: 0 }}>
        <div className="head"><b>{r.name}</b>{r.kind === "bot" && <small>{shortName(m.model)}</small>}{md && <span className="modetag">{md.icon} {md.name}</span>}{m.cost ? <small>${m.cost.toFixed(4)}</small> : null}</div>
        <Body m={m} id={`b${i}`} />
        {!m.streaming && <div className="acts">
          {m.versions && m.versions.length > 1 && <span className="vers"><button data-ver={`${i}_-1`} disabled={m.vi === 0} aria-label="Previous version" onClick={() => A.showVersion(i, -1)}>‹</button>{(m.vi || 0) + 1}/{m.versions.length}<button data-ver={`${i}_1`} disabled={m.vi === m.versions.length - 1} aria-label="Next version" onClick={() => A.showVersion(i, 1)}>›</button></span>}
          <button className="act" data-copy={i} onClick={() => copy(m.content)}><Icon n="copy" />Copy</button>
          <button className="act" data-retry={i} onClick={() => A.retryWith(i, m.bot)}><Icon n="retry" />Retry</button>
          <button className="act" data-retrywith={i} onClick={() => A.openPicker("retry", i)}><Icon n="swap" />Ask another AI</button>
          {cr && cp && <button className="persp" style={{ ["--pc" as string]: cr.color }} data-persp={i} title={`Same message and skill, answered by ${cr.name}`} onClick={() => A.secondOpinion(i)}><Avatar r={cr} size="sm" />{labOf(cp) === "openai" ? "GPT" : labOf(cp) === "anthropic" ? "Claude" : shortName(cp)}'s take</button>}
          {"speechSynthesis" in window && <button className="act" data-speak={i} aria-label="Read aloud" onClick={() => A.speak(m.content, i)}><Icon n="speak" /></button>}
        </div>}
      </div></div>);
}, (a, b) => a.m === b.m && a.rev === b.rev && a.i === b.i && a.last === b.last && a.busy === b.busy);

export function Thread() {
  const { ui: u } = useStore(); const c = chat(); if (!c) return null;
  const onClick = async (e: MouseEvent) => {
    const cc = (e.target as HTMLElement).closest("[data-copycode]") as HTMLButtonElement | null;
    if (cc) { const code = cc.closest(".code")?.querySelector("code")?.textContent || ""; try { await navigator.clipboard.writeText(code); cc.textContent = "Copied"; setTimeout(() => { cc.textContent = "Copy"; }, 1500); } catch { toast("Couldn't copy"); } }
  };
  return <div className="thread" onClick={onClick}>{c.messages.map((m, i) => <MessageView key={i} m={m} i={i} last={i === c.messages.length - 1} rev={m.rev} busy={u.busy} />)}</div>;
}

/* ---------------- explore ---------------- */
function Card({ refId, extra }: { refId: string; extra?: ReactNode }) {
  const r = resolve(refId), m = MODEL_MAP.get(r.model), fav = store.S.favorites.includes(refId);
  return (
    <div className="card" style={{ ["--c" as string]: r.color }}>
      <button className="card-main" data-start={refId} onClick={() => { A.touchRecent(refId); A.newChat(refId); }}>
        <span className="top"><Avatar r={r} size="md" /><span style={{ minWidth: 0, paddingRight: 20 }}><b>{r.name}</b><small>{r.kind === "bot" ? "@" + handleOf(r.name) : refId}</small></span></span>
        <span className="card-description">{r.kind === "bot" ? r.desc : m?.desc || r.sub}</span>
        <span className="meta">{r.kind === "bot" ? <><span className="pill">Your bot</span><span className="pill">{shortName(r.model) || "Choose a model"}</span></>
          : <><span className="pill">{LABS[labOf(refId)] || labOf(refId)}</span>{m && <span className="pill">{m.local ? "Free · offline" : `In ${price(m.pin)} · Out ${price(m.pout)} / 1M tokens`}</span>}{m?.img && <span className="pill">Images</span>}{m && m.ctx >= 500000 && <span className="pill">Long context</span>}</>}</span>
      </button>
      <button className={`star ${fav ? "on" : ""}`} data-fav={refId} aria-label={`${fav ? "Remove" : "Add"} ${r.name} ${fav ? "from" : "to"} favourites`} aria-pressed={fav} onClick={() => A.toggleFav(refId)}>★</button>
      {extra}
    </div>);
}
export function Explore() {
  const { S, ui: u } = useStore(); const q = u.exQuery.toLowerCase();
  const tabs: [string, string][] = [["all", "All"], ...Object.entries(LABS).filter(([k]) => MODELS.some(m => labOf(m.id) === k)), ["bots", "Your bots"]];
  let content: ReactNode;
  if (q) {
    const bots = S.bots.filter(b => (u.exTab === "all" || u.exTab === "bots") && (b.name + " " + b.desc).toLowerCase().includes(q)).map(b => b.id);
    const mods = MODELS.filter(m => (u.exTab === "all" || u.exTab === labOf(m.id)) && (m.id + " " + m.name).toLowerCase().includes(q)).sort((a, b) => b.created - a.created).slice(0, 80).map(m => m.id);
    const all = [...bots, ...mods];
    content = <div className="sec"><div className="grid">{all.length ? all.map(x => <Card key={x} refId={x} />) : <p className="lead">Nothing matches “{u.exQuery}”.</p>}</div></div>;
  } else if (u.exTab === "bots" || u.exTab === "all") {
    const favs = S.favorites.filter(f => !f.startsWith("bot_") && MODEL_MAP.has(f));
    content = <>
      <div className="sec"><h2>Your bots <small>call any of them with @ in a chat</small></h2><div className="grid">
        {S.bots.map(b => <Card key={b.id} refId={b.id} extra={<button className="act" style={{ alignSelf: "flex-start", margin: "-4px 0 -6px -8px" }} data-editbot={b.id} onClick={() => { ui.dlg.bot = { id: b.id }; emit(); }}><Icon n="edit" />Edit</button>} />)}
        <button className="card create" data-createbot onClick={() => { ui.dlg.bot = { id: null }; emit(); }}><span>＋</span>Create a bot</button></div></div>
      {u.exTab === "all" && <>
        {favs.length > 0 && <div className="sec"><h2>★ Favorites</h2><div className="grid">{favs.map(f => <Card key={f} refId={f} />)}</div></div>}
        {Object.keys(LABS).map(lab => { const list = MODELS.filter(m => labOf(m.id) === lab && (lab === "local" || !m.id.includes(":"))).sort((a, b) => b.created - a.created).slice(0, 4);
          return list.length ? <div className="sec" key={lab}><h2><Avatar r={resolve(list[0].id)} size="sm" /> {lab === "local" ? "On this device · free & offline" : `Newest from ${LABS[lab]}`}</h2><div className="grid">{list.map(m => <Card key={m.id} refId={m.id} />)}</div></div> : null; })}
        {!MODELS.length && <p className="lead" style={{ marginTop: 20 }}>{u.catalogState === "loading" ? "Loading the model catalogue…" : "Models are unavailable. You can still edit your bots and settings."}</p>}
      </>}
    </>;
  } else {
    const list = MODELS.filter(m => labOf(m.id) === u.exTab).sort((a, b) => b.created - a.created);
    content = <div className="sec"><div className="grid">{list.map(m => <Card key={m.id} refId={m.id} />)}</div></div>;
  }
  return (
    <div className="explore"><div className="eyebrow">YOUR AI TOOLKIT</div><h1>Find your next collaborator.</h1>
      <p className="lead">Find the right AI for the task. Save favourites or create a specialist with your own instructions.</p>
      <input className="ex-search" id="exSearch" type="search" aria-label="Search models and bots" placeholder={`Search ${MODELS.length || ""} models and your bots`} value={u.exQuery} onChange={e => { ui.exQuery = e.target.value; emit(); }} />
      <div className="tabs">{tabs.map(([k, l]) => <button key={k} className="tab" aria-pressed={u.exTab === k} data-extab={k} onClick={() => { ui.exTab = k; ui.exQuery = ""; emit(); }}>{l}</button>)}</div>
      {content}
    </div>);
}

/* ---------------- plans ---------------- */
const fmt = (n: number) => n.toLocaleString("en-IN");
export function Plans() {
  const { S, ui: u } = useStore(); const live = !!u.billing?.enabled && (u.billing.packages || []).length > 0; const active = S.plan?.status === "active";
  return (
    <section className="plans-page" aria-labelledby="plansTitle">
      <div className="plans-kicker">Plans &amp; credits{live ? "" : " · Coming soon"}</div>
      <h1 id="plansTitle" tabIndex={-1}>More room for<br /><em>your next idea.</em></h1>
      <p className="plans-intro">One monthly credit allowance across your cloud models. Pick the package that fits how often you create.</p>
      {S.plan ? <div className="plans-status" id="planStatus"><div><strong>{active ? `Your ${S.plan.packageName} plan is active` : `Your ${S.plan.packageName} plan isn't active`}</strong>
          <p>{planLine(S, u.credits)}</p><p>{active ? "Credits refresh every month when your plan renews. Manage or cancel from the link in your Razorpay email." : "Your last payment didn't go through or the plan was cancelled. Choose a plan below to continue."}</p></div>
          <button className="btn" onClick={() => A.openSettings()}>Plan details</button></div>
        : <div className="plans-status"><div><strong>{live ? "No API key needed" : S.apiKey ? "Your own key is saved" : "Start with your own key"}</strong>
          <p>{live ? "Pick a plan, pay by UPI or card, and start chatting straight away. Everything is set up for you." : S.apiKey ? "Your chats use your OpenRouter account. No AI Hub package is active." : "Monthly packages are not active yet. Connect OpenRouter to chat today."}</p>
          <p>{live ? (u.billing?.auth && (u.billing.auth.google || u.billing.auth.email) && !u.account.user
            ? <button className="btn" id="loginOpen" onClick={() => { ui.dlg.login = {}; emit(); }}>Already bought? Sign in</button>
            : <button className="btn" id="restoreOpen" onClick={() => { ui.dlg.restore = true; emit(); }}>Already bought? Restore on this device</button>) : "Package credit balance: not available yet."}</p></div>
          <button className="btn" data-connect onClick={() => A.openSettings()}>{S.apiKey ? "Manage connection" : live ? "Use my own key" : "Connect AI"}</button></div>}
      <div className="plans-heading"><h2>Choose your monthly package</h2><span className="package-badge">{live ? "Pay by UPI or card · cancel any time" : "Preview · Purchases not available"}</span></div>
      <div className="packages-grid">{CREDIT_PACKAGES.map(p => (
        <article key={p.id} className={`package-card ${p.id === "creator" ? "featured" : ""}`} aria-labelledby={`plan-${p.id}`}>
          <div className="package-top"><h3 id={`plan-${p.id}`}>{p.name}</h3>{p.id === "creator" && <span className="package-badge">More creative room</span>}</div>
          <p className="package-for">{p.description}</p><div className="package-price">₹{fmt(p.price)} <small>/ month</small></div>
          <p className="package-credit">{fmt(p.credits)} credits each month</p><p className="package-tax">Proposed total price, including applicable taxes.</p>
          <ul className="package-features"><li>Use credits across available cloud models</li><li>Compare up to 3 model replies</li><li>Script, shot-list &amp; video-prompt work modes</li><li>Custom bots, memory &amp; file attachments</li></ul>
          {live && u.billing!.packages.some(x => x.id === p.id)
            ? <button className={`btn ${p.id === "creator" ? "primary" : ""}`} data-buy={p.id} disabled={active && S.plan?.packageId === p.id} onClick={() => { if (u.account.user) ui.dlg.buy = { packageId: p.id }; else ui.dlg.login = { then: p.id }; emit(); }}>{active && S.plan?.packageId === p.id ? "Your current plan" : `Get ${p.name} · ₹${fmt(p.price)}/month`}</button>
            : <button className={`btn ${p.id === "creator" ? "primary" : ""}`} data-package={p.id} onClick={() => { ui.dlg.pkg = p.id; emit(); }}>View {p.name} package <span aria-hidden="true">↗</span></button>}
        </article>))}</div>
      <p className="packages-caption">Both packages are for one person. Pricing and terms will be confirmed before launch. Viewing a package does not start a subscription. Offline AI on your own computer is always free.</p>
      <section className="credit-guide" aria-labelledby="creditGuideTitle"><h2 id="creditGuideTitle">How credits will work</h2>
        <p>1,000 credits cover $1 of model usage. The credits used depend on the model, your chat history, attachments and the length of the reply.</p>
        <div className="credit-examples"><div className="credit-example"><b>2 credits</b><span>For $0.002 of usage</span></div><div className="credit-example"><b>10 credits</b><span>For $0.01 of usage</span></div><div className="credit-example"><b>50 credits</b><span>For $0.05 of usage</span></div></div>
        <p style={{ fontSize: 11, marginTop: 12 }}>Illustrative conversions, not fixed message prices. Credits are usage units and have no cash redemption value.</p></section>
      <details className="plans-faq"><summary>What happens to unused monthly credits?</summary><p>The proposed monthly allowance renews each billing cycle, with no rollover. Renewal dates and final terms will be shown before purchases become available.</p></details>
      <details className="plans-faq"><summary>Does comparing models use more credits?</summary><p>Yes. Each model generates a separate reply, so usage adds up across the models you select. A longer conversation can also cost more because previous messages are included.</p></details>
      <details className="plans-faq"><summary>Can I keep using my own OpenRouter key?</summary><p>Yes. Your existing key and chats keep working. OpenRouter bills that usage directly to your account; it is separate from these proposed AI Hub packages.</p></details>
      <details className="plans-faq"><summary>Can I buy top-ups or an annual plan?</summary><p>Not yet. Monthly packages, top-ups and annual billing cannot be purchased in this version. No card details are collected here.</p></details>
      <button className="btn plans-back" data-returnchat onClick={A.backToChat}>← Back to your chat</button>
    </section>);
}
