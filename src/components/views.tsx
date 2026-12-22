import { memo, useEffect, useState, type MouseEvent, type ReactNode } from "react";
import type { Attachment, Message } from "../types";
import { useStore, ui, chat, ago, toast, emit } from "../lib/state";
import { resolve, MODELS, MODEL_MAP, LABS, labOf, shortName, modeOf, counterpart } from "../lib/catalog";
import { mdRender } from "../lib/content";
import * as A from "../lib/actions";
import { Avatar, Icon } from "./ui";
import { planLine } from "./billing";
import { PageHero } from "./hero";
import * as B from "../lib/billing";
import { USD_PER_CREDIT } from "../../server/pricing";
import { VIDEO_LENGTHS, VIDEO_QUALITIES, VIDEO_SHAPES, VIDEO_USD_PER_SECOND, VIDEO_RENDERER_NAME, VIDEO_WRITER } from "../lib/media";
import { getVideo } from "../lib/videostore";

/* ---------------- home ---------------- */
const greeting = () => { const h = new Date().getHours(); return h < 5 ? "Working late" : h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening"; };

export function Home() {
  return (
    <div className="home">
      <PageHero eyebrow={<><span className="tiny-spark" aria-hidden="true">✳</span> {greeting().toUpperCase()} · YOUR SPACE TO CREATE</>} before="What are we" hl="making today?"
        sub="Write a scene, untangle an idea, or get a second opinion. Your next thought starts here." />
    </div>
  );
}

/** Shown under the chat box on the home screen (the box sits right below the hero). */
export function HomeRecent() {
  const { S } = useStore();
  const recent = S.chats.filter(x => x.messages.length && x.id !== S.current).slice(0, 2);
  return (
    <div className="home-after"><div className="home">
      {recent.length > 0 && <><h3>Pick up where you left off</h3><div className="recent">{recent.map(x => { const b = resolve(x.bot); return <button key={x.id} className="rcard" style={{ ["--c" as string]: b.color }} data-openchat={x.id} onClick={() => A.openChat(x.id)}><Avatar r={b} size="sm" /><span style={{ minWidth: 0 }}><b>{x.title}</b><small>{b.name} · {ago(x.updated)}</small></span></button>; })}</div></>}
    </div></div>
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
/** Pages a web-search answer cited (numbered like the [1], [2] in the text). */
function Sources({ s, web, streaming }: { s?: { url: string; title: string }[]; web?: boolean; streaming?: boolean }) {
  if (!web) return null;
  const host = (u: string) => { try { return new URL(u).hostname.replace(/^www./, ""); } catch { return u; } };
  return <div className="sources"><div className="src-h">🌐 Searched the web{streaming && !s?.length ? "…" : ""}</div>
    {!!s?.length && <ol>{s.map((x, k) => <li key={x.url}><a href={x.url} target="_blank" rel="noopener noreferrer nofollow"><span className="src-n">{k + 1}</span><b>{host(x.url)}</b>{x.title && <span>{x.title}</span>}</a></li>)}</ol>}</div>;
}
/** Browsers won't open a data: URL in a new tab, so open it as a blob. */
function openFull(data: string) { fetch(data).then(r => r.blob()).then(b => { const u = URL.createObjectURL(b); window.open(u, "_blank", "noopener"); setTimeout(() => URL.revokeObjectURL(u), 60_000); }).catch(() => undefined); }
/** Pictures a model created: shown large, open full size on click, with a Download button. */
function Made({ atts }: { atts?: Attachment[] }) {
  const imgs = (atts || []).filter(a => a.kind === "image" && /^(data:image\/|https:)/.test(a.data));
  if (!imgs.length) return null;
  return <div className="made">{imgs.map((a, k) => (
    <figure key={k} className="made-img">
      <a href={a.data} target="_blank" rel="noopener" title="Open full size" onClick={e => { if (a.data.startsWith("data:")) { e.preventDefault(); openFull(a.data); } }}><img src={a.data} alt={`Created image ${k + 1}`} loading="lazy" /></a>
      <figcaption><a className="act" href={a.data} download={a.name}><Icon n="down" />Download</a></figcaption>
    </figure>))}</div>;
}
/** A video in a reply: settings + cost → rendering → player with Download (the file lives in this browser). */
function VideoCard({ m, i }: { m: Message; i: number }) {
  const { ui: u } = useStore(); const v = m.video!; const cid = chat()?.id || "";
  const [url, setUrl] = useState<string | null>(null); const [missing, setMissing] = useState(false); const [loading, setLoading] = useState(false);
  useEffect(() => {
    if (v.status !== "completed" || !v.jobId) return;
    let made: string | null = null, live = true;
    getVideo(v.jobId).then(b => { if (!live) return; if (b) { made = URL.createObjectURL(b); setUrl(made); setMissing(false); } else setMissing(true); });
    return () => { live = false; if (made) URL.revokeObjectURL(made); };
  }, [v.status, v.jobId, m.rev]);
  const n = (x: number) => x.toLocaleString("en-IN");
  const need = Math.ceil(v.duration * (VIDEO_USD_PER_SECOND[v.resolution] || 0) / USD_PER_CREDIT), left = u.credits?.left;
  const enough = left == null || left >= need;
  const set = (patch: Parameters<typeof A.setVideo>[2]) => A.setVideo(cid, i, patch);
  if (v.status === "draft" || v.status === "failed") return (
    <div className="video-card" id={`video${i}`}>
      <div className="vc-head"><b>🎬 Create this video</b><span>Rendered by {VIDEO_RENDERER_NAME} · usually 1–3 minutes</span></div>
      {v.status === "failed" && <p className="vc-err">{v.error || "The video couldn't be made."} You weren't charged.</p>}
      <label className="vc-prompt"><span>Shot description (edit if you like)</span><textarea rows={4} value={v.prompt} onChange={e => set({ prompt: e.target.value })} /></label>
      <div className="vc-opts">
        <label><span>Length</span><select value={v.duration} onChange={e => set({ duration: +e.target.value })}>{VIDEO_LENGTHS.map(s => <option key={s} value={s}>{s} seconds</option>)}</select></label>
        <label><span>Quality</span><select value={v.resolution} onChange={e => set({ resolution: e.target.value })}>{VIDEO_QUALITIES.map(q => <option key={q} value={q}>{q}</option>)}</select></label>
        <label><span>Shape</span><select value={v.aspectRatio} onChange={e => set({ aspectRatio: e.target.value })}>{VIDEO_SHAPES.map(s => <option key={s} value={s}>{s === "16:9" ? "16:9 · wide" : s === "9:16" ? "9:16 · phone / reels" : "1:1 · square"}</option>)}</select></label>
      </div>
      <div className="vc-foot"><span className={enough ? "" : "vc-short"}>≈ {n(need)} credits{left != null ? ` · you have ${n(left)} left` : ""}</span>
        {enough ? <button type="button" className="btn primary" id={`videoCreate${i}`} disabled={v.prompt.trim().length < 10} onClick={() => A.createVideo(cid, i)}>{v.status === "failed" ? "Try again" : "Create video"}</button>
          : <button type="button" className="btn" onClick={() => A.goView("plans")}>Top up credits</button>}</div>
    </div>);
  if (v.status === "pending" || v.status === "in_progress") return (
    <div className="video-card busy"><div className="thinking"><i /><i /><i /></div><div><b>Creating your video…</b><span>{v.duration} s · {v.resolution} · {v.aspectRatio} — usually 1–3 minutes. You can keep chatting.</span></div></div>);
  return (
    <div className="video-card done">
      {url ? <video src={url} controls playsInline preload="metadata" /> : missing
        ? <div className="vc-missing"><span>This video was made {v.jobId ? "on another device or its file was cleared here" : "elsewhere"}.</span>
            <button type="button" className="btn" disabled={loading} onClick={async () => { setLoading(true); await A.fetchVideo(cid, i); setLoading(false); }}>{loading ? "Loading…" : "Load video"}</button></div>
        : <div className="vc-missing"><span>Loading video…</span></div>}
      <div className="vc-foot"><span>{v.duration} s · {v.resolution} · {v.aspectRatio}</span>
        {url && <a className="act" href={url} download={`perri-video-${(v.jobId || "clip").slice(0, 10)}.mp4`}><Icon n="down" />Download</a>}</div>
    </div>);
}
async function copy(text: string) { try { await navigator.clipboard.writeText(text); toast("Copied"); } catch { toast("Couldn't copy"); } }

const MessageView = memo(function MessageView({ m, i, last }: { m: Message; i: number; last: boolean; rev?: number; busy: boolean }) {
  if (m.role === "note") return <div className="note"><span>{m.content}</span></div>;
  if (m.role === "user") return (
    <div className="m-user"><Atts atts={m.atts} />{m.to && <span className="to">to {m.to.map(x => resolve(x).name).join(", ")}</span>}
      <div className="bub">{m.content}</div>
      <div className="acts"><button className="act" data-edit={i} onClick={() => A.editMessage(i)}><Icon n="edit" />Edit</button>
        <button className="act" data-copy={i} onClick={() => copy(m.content)}><Icon n="copy" />Copy</button></div></div>);
  if (m.role === "multi") return (
    <div className={`multi n${m.items?.length || 0}`}>{(m.items || []).map((it, j) => { const r = resolve(it.bot); return (
      <div key={j} className={`mcard ${m.chosen === j ? "chosen" : ""}`} style={{ ["--c" as string]: r.color }}>
        <div className="h"><Avatar r={r} size="sm" /><b>{r.name}</b>{!it.streaming && !it.error && it.ms ? <span className="badge">{(it.ms / 1000).toFixed(1)}s</span> : null}</div>
        <Body m={it} id={`b${i}_${j}`} /><Made atts={it.atts} /><Sources s={it.sources} web={it.web} streaming={it.streaming} />
        {!it.streaming && <div className="row"><button className="pick" data-choose={`${i}_${j}`} onClick={() => A.chooseItem(i, j)}>{m.chosen === j ? "Continuing with this" : "Continue with this"}</button><button className="act" data-copy={`${i}_${j}`} aria-label="Copy" onClick={() => copy(it.content)}><Icon n="copy" /></button></div>}
      </div>); })}</div>);
  const r = resolve(m.bot), md = m.mode && m.mode !== "general" ? modeOf(m.mode) : null;
  const cp = !m.streaming ? counterpart(m.bot) : undefined, cr = cp ? resolve(cp) : null;
  return (
    <div className={`m-ai ${last ? "last" : ""}`} style={{ ["--c" as string]: r.color }}><Avatar r={r} />
      <div className="body-wrap" style={{ minWidth: 0 }}>
        <div className="head"><b>{r.name}</b>{r.kind === "bot" && <small>{shortName(m.model)}</small>}{md && <span className="modetag">{md.icon} {md.name}</span>}</div>
        <Body m={m} id={`b${i}`} /><Made atts={m.atts} /><Sources s={m.sources} web={m.web} streaming={m.streaming} />{m.video && <VideoCard m={m} i={i} />}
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
function Card({ refId }: { refId: string }) {
  const r = resolve(refId), m = MODEL_MAP.get(r.model);
  return (
    <div className="card" data-aos="fade-up" style={{ ["--c" as string]: r.color }}>
      <button className="card-main" data-start={refId} onClick={() => { A.touchRecent(refId); A.newChat(refId); }}>
        <span className="top"><Avatar r={r} size="md" /><span style={{ minWidth: 0, paddingRight: 20 }}><b>{r.name}</b><small>{refId}</small></span></span>
        <span className="card-description">{m?.desc || r.sub}</span>
        <span className="meta"><span className="pill">{LABS[labOf(refId)] || labOf(refId)}</span>{m?.local && <span className="pill">Free · offline</span>}{m?.imgOut && <span className="pill makes">Makes images</span>}{refId === VIDEO_WRITER && <span className="pill makes">Makes videos</span>}{m?.img && !m?.imgOut && <span className="pill">Reads images</span>}{m && m.ctx >= 500000 && <span className="pill">Long context</span>}</span>
      </button>
    </div>);
}
export function Explore() {
  const { ui: u } = useStore(); const q = u.exQuery.toLowerCase();
  const tabs: [string, string][] = [["all", "All"], ...Object.entries(LABS).filter(([k]) => MODELS.some(m => labOf(m.id) === k))];
  const tab = tabs.some(([k]) => k === u.exTab) ? u.exTab : "all"; // an old saved "Your bots" tab falls back to All
  let content: ReactNode;
  if (q) {
    const mods = MODELS.filter(m => (tab === "all" || tab === labOf(m.id)) && (m.id + " " + m.name).toLowerCase().includes(q)).sort((a, b) => b.created - a.created).slice(0, 80).map(m => m.id);
    content = <div className="sec"><div className="grid">{mods.length ? mods.map(x => <Card key={x} refId={x} />) : <p className="lead">Nothing matches “{u.exQuery}”.</p>}</div></div>;
  } else if (tab === "all") {
    content = <>
      {Object.keys(LABS).map(lab => { const list = MODELS.filter(m => labOf(m.id) === lab && (lab === "local" || !m.id.includes(":"))).sort((a, b) => b.created - a.created).slice(0, 4);
        return list.length ? <div className="sec" key={lab}><h2><Avatar r={resolve(list[0].id)} size="sm" /> {lab === "local" ? "On this device · free & offline" : `Newest from ${LABS[lab]}`}</h2><div className="grid">{list.map(m => <Card key={m.id} refId={m.id} />)}</div></div> : null; })}
      {!MODELS.length && <p className="lead" style={{ marginTop: 20 }}>{u.catalogState === "loading" ? "Loading the model catalogue…" : "Models are unavailable right now. Check your connection and try again."}</p>}
    </>;
  } else {
    const list = MODELS.filter(m => labOf(m.id) === tab).sort((a, b) => b.created - a.created);
    content = <div className="sec"><div className="grid">{list.map(m => <Card key={m.id} refId={m.id} />)}</div></div>;
  }
  return (
    <div className="explore"><PageHero eyebrow="YOUR AI TOOLKIT" before="Find your next" hl="collaborator." sub="Find the right AI for the task — every model, one plan." />
      <input className="ex-search" id="exSearch" type="search" aria-label="Search models" placeholder={`Search ${MODELS.length || ""} models`} value={u.exQuery} onChange={e => { ui.exQuery = e.target.value; emit(); }} />
      <div className="tabs">{tabs.map(([k, l]) => <button key={k} className="tab" aria-pressed={tab === k} data-extab={k} onClick={() => { ui.exTab = k; ui.exQuery = ""; emit(); }}>{l}</button>)}</div>
      {content}
    </div>);
}

/* ---------------- plans ---------------- */
const fmt = (n: number) => n.toLocaleString("en-IN");
/** One line per plan that isn't on sale yet (no prices or details until launch). */
const SOON_TEASER: Record<string, string> = { pro: "More credits for heavy daily use across premium models.", studio: "Our biggest allowance, for all-day professional work." };

export function Plans() {
  const { S, ui: u } = useStore(); const live = !!u.billing?.enabled && (u.billing.packages || []).length > 0; const active = S.plan?.status === "active", renews = active && !S.plan?.cancelAtEnd;
  const cur = B.currentCurrency(), pkgs = B.packages(), pay = cur === "INR" ? "UPI or card" : "card";
  // the card the person has picked (clicked); nothing is highlighted until then (a subscriber's own plan is)
  const [picked, setPicked] = useState<string | null>(null); const chosen = picked ?? (active ? S.plan?.packageId : null);
  return (
    <section className="plans-page" aria-labelledby="plansTitle">
      <PageHero titleId="plansTitle" eyebrow={<>Plans &amp; credits{live ? "" : " · Coming soon"}</>} before="More room for your next" hl="idea."
        sub="One monthly credit allowance for video, images, audio and chat. Pick the package that fits how often you create." />
      {S.plan ? <div className="plans-status" id="planStatus"><div><strong>{active ? (S.plan.cancelAtEnd ? `Your ${S.plan.packageName} plan ends on ${B.fmtDate(S.plan.endsAt)}` : `Your ${S.plan.packageName} plan is active`) : S.plan.status === "completed" ? `Your ${S.plan.packageName} plan has ended` : `Your ${S.plan.packageName} plan isn't active`}</strong>
          <p>{planLine(S, u.credits)}</p><p>{active ? (S.plan.cancelAtEnd ? "It won't renew. You can keep using it until then, or pick any plan below to start a new one now."
            : S.plan.monthsLeft !== undefined && S.plan.monthsLeft <= 1 ? "Your plan's 12 months end after this month — renew below to keep chatting."
            : "Credits refresh every month when your plan renews, for 12 months. To move to another plan, use “Switch” below. To stop, cancel any time in Plan details.") : S.plan.status === "completed" ? "Your 12-month plan has finished. Choose a plan below to renew." : "Your last payment didn't go through or the plan was cancelled. Choose a plan below to continue."}</p></div>
          <button className="btn" onClick={() => A.openSettings()}>Plan details</button></div>
        : <div className="plans-status"><div><strong>{live ? "No setup needed" : "Plans are coming soon"}</strong>
          <p>{live ? `Pick a plan to use cloud models, pay by ${pay}, and start chatting straight away. Free local AI needs no plan.` : "Monthly packages are not on sale yet. Meanwhile you can chat for free with local AI on your own computer."}</p>
          <p>{live ? (u.billing?.auth && (u.billing.auth.google || u.billing.auth.email) && !u.account.user
            ? <button className="btn" id="loginOpen" onClick={() => { ui.dlg.login = {}; emit(); }}>Already bought? Sign in</button>
            : <button className="btn" id="restoreOpen" onClick={() => { ui.dlg.restore = true; emit(); }}>Already bought? Restore on this device</button>) : "Package credit balance: not available yet."}</p></div>
          <button className="btn" data-local onClick={() => { ui.dlg.guide = true; emit(); }}>Free local AI</button></div>}
      <div className="plans-heading"><h2>Choose your monthly package</h2>
        <label className="currency-pick"><span>Currency</span><select id="currencySel" value={cur} onChange={e => B.setCurrency(e.target.value)}>{B.CURRENCIES.map(c => <option key={c} value={c}>{c}</option>)}</select></label></div>
      <p className="package-badge plans-badge">{live ? `Pay by ${pay} · cancel any time` : "Preview · Purchases not available"}</p>
      <div className="packages-grid">{pkgs.map(p => { const price = B.fmtPrice(p.prices[cur], cur), mine = active && S.plan?.packageId === p.id; return (
        <article key={p.id} data-aos="fade-up" className={`package-card ${p.comingSoon ? "soon" : ""}`} aria-labelledby={`plan-${p.id}`}
          data-selected={chosen === p.id ? "" : undefined} aria-current={chosen === p.id ? "true" : undefined} onClick={() => !p.comingSoon && setPicked(p.id)} onFocusCapture={() => !p.comingSoon && setPicked(p.id)}>
          <div className="package-top"><h3 id={`plan-${p.id}`}>{p.name}</h3>{p.comingSoon ? <span className="package-badge soon-badge">Coming soon</span> : p.featured && <span className="package-badge">Most popular</span>}</div>
          {p.comingSoon ? <div className="soon-body">
            <span className="soon-icon" aria-hidden="true">✦</span>
            <strong>Launching soon</strong>
            <p>{SOON_TEASER[p.id] || "A bigger plan is on its way."}</p>
            <span className="soon-hint">Start with another plan today — you can switch any time.</span>
          </div> : <>
          <p className="package-for">{p.description}</p><div className="package-price" data-price={p.id}>{price} <small>/ month</small></div>
          <p className="package-credit">{fmt(p.credits)} credits each month · {p.storageGb ?? 5} GB storage</p><p className="package-tax">≈ {fmt(Math.floor(p.credits / 1000))} short Seedance clips or {fmt(Math.floor(p.credits / 330) * 10)} pictures · taxes included</p>
          <ul className="package-features"><li>Use credits across all cloud models</li><li>Compare up to 3 model replies</li><li>Chats sync across your devices</li><li>Image, PDF &amp; file attachments</li></ul></>}
          {p.comingSoon ? <button className="btn" data-soon={p.id} disabled>Coming soon</button>
            : live && u.billing!.packages.some(x => x.id === p.id)
            ? renews
              ? <button className="btn" data-buy={p.id} disabled={mine} onClick={() => B.switchPlan(p.id)}>{mine ? "Your current plan" : `Switch to ${p.name}`}</button>
              : <button className={`btn ${chosen === p.id ? "primary" : ""}`} data-buy={p.id} onClick={() => { if (u.account.user) ui.dlg.buy = { packageId: p.id }; else ui.dlg.login = { then: p.id }; emit(); }}>{mine && active ? `Get ${p.name} again` : `Get ${p.name}`}</button>
            : <button className={`btn ${chosen === p.id ? "primary" : ""}`} data-package={p.id} onClick={() => { ui.dlg.pkg = p.id; emit(); }}>View {p.name} package <span aria-hidden="true">↗</span></button>}
        </article>); })}</div>
      {active && live && B.topupPacks().length > 0 && <section className="topups" id="topups" aria-labelledby="topupsTitle">
        <h2 id="topupsTitle">Need more credits this month?</h2>
        <p className="topups-note">Top up your {S.plan!.packageName} plan with a one-time pack. Added to this month's credits — expires at your next renewal.</p>
        <div className="topup-grid">{B.topupPacks().map(t => (
          <div key={t.id} className="topup-card" data-aos="fade-up"><b>{fmt(t.credits)}</b><span>credits · ≈ {fmt(Math.floor(t.credits / 1000))} short clips</span><strong>{B.fmtPrice(t.prices[cur], cur)}</strong>
            <button type="button" className="btn primary" data-topup={t.id} disabled={!!u.topupBusy} onClick={() => B.buyTopup(t.id, cur)}>{u.topupBusy === t.id ? "Opening…" : "Add"}</button></div>))}</div>
      </section>}
      {u.account.user && live && <p className="invite-cta"><button type="button" className="linkish" id="plansInvite" onClick={() => { ui.dlg.account = true; emit(); }}>🎁 Invite friends — you both get 100 bonus credits</button></p>}
      <p className="packages-caption">Each package is for one person. Prices include applicable taxes. Paying in a currency other than INR works with international cards. Offline AI on your own computer is always free.</p>
      <section className="credit-guide" data-aos="fade-up" aria-labelledby="creditGuideTitle"><h2 id="creditGuideTitle">How credits work</h2>
        <p>10 credits are about ₹1 of AI use. A 5-second 720p Seedance 2.5 clip uses about 1,000 credits, a quick picture on Nano Banana 2 Lite about 30, and a chat reply usually a fraction of one. Pricier models use more — the Generate button always shows the cost first.</p>
        <div className="credit-examples"><div className="credit-example"><b>≈ 8 credits</b><span>Typical chat reply, Claude Sonnet</span></div><div className="credit-example"><b>≈ 30 credits</b><span>One picture, Nano Banana 2 Lite</span></div><div className="credit-example"><b>≈ 1,000 credits</b><span>5 s 720p clip, Seedance 2.5</span></div></div>
        <p style={{ fontSize: 11, marginTop: 12 }}>Illustrative estimates, not fixed message prices. Your plan can never cost more than its price: when the month's credits run out, they refresh at your next renewal. Credits have no cash value.</p></section>
      <details className="plans-faq"><summary>How much video does a plan make?</summary><p>The seconds on each plan are for 720p clips on good-value models (about $0.10 of AI cost a second). 1080p and premium models such as Veo 3.1 cost more per second, so you get fewer seconds; the Video page always shows the cost before you press Generate. The free trial is for chat only — videos need a plan.</p></details>
      <details className="plans-faq"><summary>What happens to unused monthly credits?</summary><p>Your allowance renews each billing cycle, with no rollover.</p></details>
      <details className="plans-faq"><summary>Does comparing models use more credits?</summary><p>Yes. Each model generates a separate reply, so usage adds up across the models you select. A longer conversation can also cost more because previous messages are included.</p></details>
      <details className="plans-faq"><summary>Can I use Perri without a plan?</summary><p>Yes, with free local AI: open-source models such as Llama, Qwen or Gemma running on your own computer through Ollama or LM Studio. Cloud models (ChatGPT, Claude, Gemini…) need a plan.</p></details>
      <details className="plans-faq"><summary>Which currencies and payment methods can I use?</summary><p>Prices are shown in {B.CURRENCIES.join(", ")}. In India you can pay by UPI or card; elsewhere by international credit or debit card. You're charged the same amount every month in the currency you chose.</p></details>
      <button className="btn plans-back" data-returnchat onClick={A.backToChat}>← Back to your chat</button>
    </section>);
}