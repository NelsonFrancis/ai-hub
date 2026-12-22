import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type FormEvent } from "react";
import { useStore, ui, emit, chat, isMac, type View } from "../lib/state";
import * as C from "../lib/create";
import * as Acc from "../lib/account";
import * as B from "../lib/billing";
import { videoSeconds } from "../../server/pricing";
import { fmtCredits } from "../lib/credits";
import { resolve, MODEL_MAP, LOCAL, modeOf, sectorOf } from "../lib/catalog";
import * as A from "../lib/actions";
import { Avatar, Icon, ModeIcon, type IconName } from "./ui";
import { planLine } from "./billing";
import { Logo } from "./logo";

/* ---------------- top navigation (every page) ---------------- */
type NavTab = { id: string; label: string; view: View; tab?: "image" | "video" | "episode"; ic: IconName };
const NAV: NavTab[] = [
  { id: "chat", label: "Chat", view: "chat", ic: "chat" }, { id: "image", label: "Image", view: "create", tab: "image", ic: "image" }, { id: "video", label: "Video", view: "create", tab: "video", ic: "film" },
  { id: "audio", label: "Audio", view: "audio", ic: "mic" }, { id: "story", label: "Story", view: "create", tab: "episode", ic: "layers" }, { id: "workflows", label: "Workflows", view: "workflows", ic: "flow" },
  { id: "plans", label: "Plans", view: "plans", ic: "card" },
];
function goTab(t: NavTab) {
  if (!A.navigationReady()) return;
  if (t.tab && C.tab() !== t.tab) C.setTab(t.tab);
  A.goView(t.view);
}
export function Topnav() {
  const { S, ui: u } = useStore(); const dark = A.isDark(); const ctab = C.tab();
  const active = (t: NavTab) => u.view === t.view && (!t.tab || t.tab === ctab);
  const page = NAV.find(active), c = chat();
  // the glowing pill slides to the active tab
  const tabs = useRef<HTMLElement>(null), ind = useRef<HTMLSpanElement>(null), shown = useRef("");
  useLayoutEffect(() => {
    const place = () => { const n = tabs.current, i = ind.current; if (!n || !i) return; const b = n.querySelector<HTMLElement>("[aria-current=page]");
      if (!b) { i.style.opacity = "0"; return; } i.style.opacity = "1"; i.style.width = b.offsetWidth + "px"; i.style.height = b.offsetHeight + "px"; i.style.transform = `translate(${b.offsetLeft}px, ${b.offsetTop}px)`;
      if (shown.current !== b.id && n.scrollWidth > n.clientWidth) n.scrollTo({ left: b.offsetLeft - (n.clientWidth - b.offsetWidth) / 2, behavior: "smooth" }); shown.current = b.id; };
    place(); addEventListener("resize", place); return () => removeEventListener("resize", place);
  });
  useEffect(() => { document.title = (u.view === "chat" ? (c?.title && c.messages.length ? c.title : "Your creative workspace") : page?.label || "Perri") + " · Perri"; });
  return (
    <header className="topnav" id="topnav">
      <button type="button" className="tn-brand" aria-label="Perri — chat" onClick={() => goTab(NAV[0])}><Logo size={30} /><span>Perri</span></button>
      <nav className="tn-tabs" aria-label="Main" ref={tabs}>
        <span className="tn-ind" ref={ind} aria-hidden="true" />
        {NAV.map(t => <button key={t.id} type="button" id={"tab-" + t.id} aria-current={active(t) ? "page" : undefined} onClick={() => goTab(t)}><Icon n={t.ic} />{t.label}</button>)}
      </nav>
      <span className="spacer" />
      <button type="button" className="tbtn" id="goSearch" aria-label="Search" title={`Search (${isMac ? "⌘K" : "Ctrl K"})`} onClick={() => { ui.dlg.palette = { q: "", idx: 0 }; emit(); }}><Icon n="search" /></button>
      {S.plan && u.credits && <button type="button" className="tn-credits" id="creditsPill" title={`≈ ${videoSeconds(u.credits.left)} s of 720p video left · Plans & credits`} onClick={() => A.goView("plans")}><Icon n="bolt" />{fmtCredits(u.credits.left)}<span className="tn-hide"> credits</span></button>}
      {S.plan && <button type="button" className="tn-topup" id="topUp" onClick={() => A.goView("plans")}>Top up</button>}
      <button type="button" className="tbtn" id="themeBtn" aria-label={dark ? "Switch to light mode" : "Switch to dark mode"} title={dark ? "Light mode" : "Dark mode"} onClick={A.toggleTheme}><Icon n={dark ? "sun" : "moon"} /></button>
      <ProfileMenu />
    </header>);
}

/** The round profile button and its menu: account, settings, plan, sign in / out. */
function ProfileMenu() {
  const { ui: u } = useStore(); const [open, setOpen] = useState(false); const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: globalThis.KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", away); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("keydown", esc); };
  }, [open]);
  const user = u.account.user, auth = u.billing?.auth;
  const canSignIn = u.account.checked && !user && !!(auth?.google || auth?.email || u.billing?.unreachable);
  const go = (fn: () => void) => () => { setOpen(false); fn(); };
  const initial = (user?.name || user?.email || "").trim()[0]?.toUpperCase();
  return (
    <div className="tn-profile" ref={ref}>
      <button type="button" className="tn-avatar" id="profileBtn" aria-label="Profile" aria-haspopup="menu" aria-expanded={open} title={user?.email || "Profile"} onClick={() => setOpen(!open)}>
        {initial || <Icon n="user" />}{u.sync.state === "error" && <i className="tn-dot" aria-hidden="true" />}</button>
      {open && <div className="tn-menu" role="menu" id="profileMenu">
        <div className="tn-who">{user ? <><b>{user.name || user.email}</b>{user.name && <small>{user.email}</small>}</> : <><b>Not signed in</b><small>Your chats stay in this browser</small></>}</div>
        <CreditsCard go={go} />
        {user && <button type="button" role="menuitem" id="goAccount" onClick={go(() => { ui.dlg.account = true; emit(); })}><Icon n="user" />Your account{u.sync.state === "error" ? " · sync problem" : ""}</button>}
        {canSignIn && <button type="button" role="menuitem" id="goLogin" onClick={go(() => { ui.dlg.login = {}; emit(); })}><Icon n="user" />Sign in to sync</button>}
        <button type="button" role="menuitem" id="goSettings" onClick={go(A.openSettings)}><Icon n="gear" />Settings</button>
        <button type="button" role="menuitem" id="goPlans" onClick={go(() => A.goView("plans"))}><Icon n="card" />Plans &amp; credits</button>
        {user && <button type="button" role="menuitem" id="signOut" onClick={go(() => void Acc.logoutAccount())}><Icon n="logout" />Sign out</button>}
      </div>}
    </div>);
}

/** Credits left this month as a dot meter, with top-up and upgrade shortcuts (or the free trial's messages). */
const DOTS = 30;
interface Usage { enabled: boolean; bytes: number; limitBytes: number; readOnly?: boolean; deleteAt?: number }
const size = (b: number) => { const g = b / 1024 ** 3; return g >= 0.1 ? `${+g.toFixed(g >= 10 ? 0 : 1)} GB` : `${Math.round(b / 1024 ** 2)} MB`; };
/** Storage used by saved pictures, videos and voice-overs, against what the plan allows. */
function StorageLine() {
  const [use, setUse] = useState<Usage | null>(null);
  useEffect(() => { if (ui.account.user) void B.api<Usage>("/api/media/usage").then(setUse, () => {}); }, []);
  if (!use?.enabled || (!use.limitBytes && !use.bytes)) return null;
  const pct = use.limitBytes ? Math.min(100, (use.bytes / use.limitBytes) * 100) : 100;
  const day = use.deleteAt ? new Date(use.deleteAt).toLocaleDateString("en-IN", { day: "numeric", month: "short" }) : "";
  return (
    <div className="tn-storage" title="Your pictures, videos and voice-overs saved to your account">
      <div className="tn-storage-top"><span>Storage</span><span>{use.limitBytes ? `${size(use.bytes)} of ${size(use.limitBytes)}` : size(use.bytes)}</span></div>
      <div className={"tn-storage-bar" + (pct >= 90 ? " low" : "")}><i style={{ width: pct + "%" }} /></div>
      {use.readOnly && <small className="tn-cred-cap tn-cred-note">{day ? `No active plan · saved files are deleted on ${day}` : "No active plan · new files aren't saved to your account"}</small>}
    </div>);
}

function CreditsCard({ go }: { go: (fn: () => void) => () => void }) {
  const { S, ui: u } = useStore();
  useEffect(() => { if (S.plan) void B.refreshCredits(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const plans = go(() => A.goView("plans"));
  const topups = go(() => { A.goView("plans"); setTimeout(() => document.getElementById("topups")?.scrollIntoView({ behavior: "smooth", block: "start" }), 120); });
  const p = S.plan, active = p?.status === "active", c = u.credits, t = !p ? u.trial : null;
  const meter = p ? c : t;
  const ratio = meter && meter.total ? Math.max(0, Math.min(1, meter.left / meter.total)) : 0;
  const filled = meter ? (meter.left > 0 ? Math.max(1, Math.round(ratio * DOTS)) : 0) : 0;
  const low = !!meter && ratio < 0.1;
  const loading = !!p && !c;
  const label = p ? "Credits" : t ? "Free trial" : "Credits";
  const right = p ? (c ? `${fmtCredits(c.left)} left` : "…") : t ? `${t.left} left` : "None yet";
  const info = p ? `${planLine(S, c)}${c ? ` · ≈ ${videoSeconds(c.left)} s of 720p video` : ""}` : t ? `${t.left} of ${t.total} free messages left` : "Choose a plan to get monthly credits";
  const caption = p ? (!active ? "Plan not active" : c ? `${c.left.toLocaleString("en-IN")} of ${c.total.toLocaleString("en-IN")} credits · ${p.packageName} plan` : `${p.packageName} plan`)
    : t ? `${t.left} of ${t.total} messages left` : "No credits yet";
  // when the credits reset: unused ones don't carry over to the next month
  const day = (ms: number) => new Date(ms).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
  const note = !p || !active ? "" : p.cancelAtEnd ? (p.endsAt ? `Cancelled · works until ${day(p.endsAt)}` : "Cancelled · works until the end of this month")
    : (p.renewsAt && p.renewsAt > Date.now() ? `Renews ${day(p.renewsAt)}` : "Refreshes at your monthly renewal") + " · unused credits don't roll over"
      + (p.monthsLeft !== undefined && p.monthsLeft <= 1 ? " · last month of your 12" : "");
  return (
    <div className={"tn-credcard" + (p && !active ? " off" : "")} id="creditsCard">
      <button type="button" className="tn-cred-head" title={info} onClick={plans}>
        <span className="tn-cred-label">{label}<Icon n="info" /></span>
        <span className={"tn-cred-left" + (low ? " low" : "")}>{right}<Icon n="chevron" /></span>
      </button>
      <div className={"tn-dots" + (low ? " low" : "") + (loading ? " loading" : "")} role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={meter?.total || 0} aria-valuenow={meter?.left || 0}>
        {Array.from({ length: DOTS }, (_, i) => <i key={i} className={i < filled ? "on" : undefined} />)}
      </div>
      <small className="tn-cred-cap">{caption}</small>
      {note && <small className="tn-cred-cap tn-cred-note">{note}</small>}
      <StorageLine />
      <div className="tn-cred-rows">
        {active && B.topupPacks().length > 0 && <div className="tn-cred-row"><Icon n="bolt" /><span>Top-up credits</span><button type="button" className="tn-pill" onClick={topups}>Get</button></div>}
        <div className="tn-cred-row"><Icon n="card" /><span>{p ? (active ? "Upgrade plan" : "Renew plan") : "Choose a plan"}</span><button type="button" className="tn-pill" onClick={plans}>{p ? (active ? "Upgrade" : "Renew") : "See plans"}</button></div>
      </div>
    </div>);
}

/* ---------------- chat sidebar (Chat page only) ---------------- */
export function Sidebar() {
  const { ui: u } = useStore();
  const mobile = typeof matchMedia !== "undefined" && matchMedia("(max-width:860px)").matches;
  return (
    <aside id="side" aria-label="Chats" className={u.sideOpen ? "open" : ""} {...(mobile && !u.sideOpen ? { inert: "" as unknown as boolean } : {})}>
      <div className="side-top"><button className="newchat" id="newChat" title={`New chat (${isMac ? "⌘+Shift+O" : "Ctrl+Shift+O"})`} onClick={() => A.newChat()}><Icon n="plus" />New chat</button>
        <button id="closeSide" className="side-close" aria-label="Close chats" onClick={A.closeSide}>×</button></div>
      <ChatHistory />
    </aside>);
}

/* Chat history: every chat with messages or a draft, newest first, grouped by day. The list scrolls on its own
   between the menu above and the account links below. */
function ChatHistory() {
  const { S, ui: u } = useStore(); const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const list = S.chats.filter(c => (c.messages.length || c.draft?.trim() || c.draftAtts?.length) &&
    (!q || c.title.toLowerCase().includes(q) || c.messages.some(m => typeof m.content === "string" && m.content.toLowerCase().includes(q))))
    .sort((a, b) => b.updated - a.updated);
  const now = new Date(), day0 = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const groups: [string, (c: typeof list[number]) => boolean][] = [["Pinned", c => !!c.pinned], ["Today", c => c.updated >= day0], ["Yesterday", c => c.updated >= day0 - 864e5], ["Previous 7 days", c => c.updated >= day0 - 7 * 864e5], ["Older", () => true]];
  const used = new Set<string>();
  const sections = groups.map(([label, fn]) => { const items = list.filter(c => !used.has(c.id) && fn(c)); items.forEach(c => used.add(c.id)); return { label, items }; }).filter(g => g.items.length);
  const hasAny = S.chats.some(c => c.messages.length || c.draft?.trim());
  return (
    <div className="side-history">
      <div className="sideh"><span>Chats</span></div>
      {hasAny && <input className="chatsearch" id="chatSearch" type="search" placeholder="Filter chats" aria-label="Filter chats" value={query} onChange={e => setQuery(e.target.value)} />}
      <nav className="history" id="history" aria-label="Chat history">
        {sections.length ? sections.map(g => <div key={g.label}><div className="hgroup">{g.label}</div>{g.items.map(c => { const r = resolve(c.bot), cur = c.id === S.current && u.view === "chat"; return (
          <div className="hitem" key={c.id} aria-current={cur}>
            <button className="history-open" data-open={c.id} aria-current={cur} title={c.title} onClick={() => A.openChat(c.id)}><Avatar r={r} size="sm" />
              <span className="t">{c.title === "New chat" && c.draft ? c.draft.slice(0, 42) : c.title}{(c.draft?.trim() || c.draftAtts?.length) && c.id !== S.current ? <small className="draft-tag">Draft</small> : null}</span></button>
            <button className="more" data-more={c.id} aria-label={`Options for ${c.title}`} onClick={e => { e.stopPropagation(); if (!A.navigationReady()) return; const rc = (e.currentTarget as HTMLElement).getBoundingClientRect(); ui.ctx = { chatId: c.id, x: rc.left, y: rc.bottom + 4 }; emit(); }}>⋯</button>
          </div>); })}</div>)
          : <p className="hempty">{q ? "No chats match." : "Your chats will appear here."}</p>}
      </nav>
    </div>);
}

/* ---------------- top bar & notices ---------------- */
export function Topbar() {
  const { S, ui: u } = useStore(); const c = chat();
  const title = c?.title || "New chat";
  const online = navigator.onLine !== false;
  const label = S.plan ? (S.plan.status === "active" ? `${S.plan.packageName} plan` : S.plan.status === "completed" ? "Plan ended — renew" : "Plan not active") : S.offline ? (LOCAL.length ? "Offline · local AI" : "Offline · no local AI") : !online ? (LOCAL.length ? "Offline · local AI ready" : "Offline") : LOCAL.length ? "Local AI ready" : "Get started";
  return (
    <div className="topbar">
      <button className="menubtn" id="menuBtn" aria-label="Open chats" aria-controls="side" aria-expanded={u.sideOpen} onClick={() => { ui.sideOpen = true; emit(); }}><Icon n="menu" /></button>
      <div className="breadcrumb"><span>Chat</span><span className="crumb-slash" aria-hidden="true">/</span><strong id="pageTitle">{title}</strong></div>
      <span className="spacer" />
      <button className={`connection ${(S.apiKey || LOCAL.length) && online ? "has-key" : ""}`} id="connectionBtn" title={S.plan ? "Your plan and AI settings" : LOCAL.length ? "Local AI settings" : "Choose a plan or set up free local AI"} onClick={() => (S.plan || LOCAL.length ? A.openSettings() : A.goView("plans"))}><span className="status-dot" aria-hidden="true" /><span id="connectionLabel">{label}</span></button>
      {u.view === "chat" && <button className="tbtn" id="compareTop" aria-label="Compare models" title="Compare models" aria-pressed={u.compareSet.length > 0} onClick={A.toggleCompare}><Icon n="compare" /></button>}
      <button className="tbtn" id="newTop" aria-label="New chat" title="New chat" onClick={() => A.newChat()}><Icon n="pen" /></button>
    </div>);
}
export function CatalogNotice() {
  const { S, ui: u } = useStore();
  const hidden = S.offline || u.catalogState === "ready" || u.catalogState === "loading";
  return <div className="catalog-notice" id="catalogNotice" hidden={hidden} role="status"><span>{navigator.onLine === false ? "You're offline. Your saved chats are still available." : u.catalogState === "cached" ? "Showing saved models. Prices and availability may have changed." : "Couldn't load the model list. Check your connection."}</span><button type="button" id="retryModels" onClick={A.refreshCatalog}>Retry</button></div>;
}

/* ---------------- composer ---------------- */
function RouteCard() {
  const { ui: u } = useStore(); if (u.route.state === "hide") return null;
  if (u.route.state === "load") return <div className="route" id="routeCard"><div className="load"><span className="thinking"><i /><i /><i /></span>Finding the right AI and skill for this task…</div></div>;
  const rec = u.route.rec!; const r = resolve(rec.model), md = modeOf(rec.mode), alt = rec.alt && MODEL_MAP.has(rec.alt) ? resolve(rec.alt) : null;
  return (
    <div className="route" id="routeCard"><div className="rt">✦ Best match for this task</div>
      <div className="pick"><Avatar r={r} size="sm" />{r.name} <span className="plus">+</span> <span className="modeic" style={{ ["--mc" as string]: md.color, width: 22, height: 22, fontSize: 13 }}><ModeIcon m={md} /></span>{md.name}</div>
      <div className="why">{rec.why}</div>
      <div className="row"><button type="button" className="btn primary" data-route="use" onClick={() => A.applyRoute("use")}>Use &amp; send</button>
        {alt && <button type="button" className="btn" data-route="alt" onClick={() => A.applyRoute("alt")}>Use {alt.name} instead</button>}
        <button type="button" className="btn" data-route="apply" onClick={() => A.applyRoute("apply")}>Just switch</button><span style={{ flex: 1 }} />
        <button type="button" className="btn" data-route="close" aria-label="Dismiss" onClick={() => A.applyRoute("close")}>✕</button></div>
    </div>);
}
function Chips() {
  const { ui: u } = useStore();
  const items: JSX.Element[] = [];
  if (u.editingMessage) items.push(<span key="e" className="chip edit-chip">Editing message · replaces later replies<button type="button" data-cancel-edit aria-label="Cancel editing" onClick={A.cancelEdit}>Cancel</button></span>);
  if (u.compareSet.length > 1) items.push(<span key="c" className="chip" style={{ background: "color-mix(in srgb,var(--accent) 12%,var(--soft))" }}><b style={{ paddingLeft: 6, fontSize: 12 }}>Compare</b>{u.compareSet.map(r => <Avatar key={r} r={resolve(r)} />)}<button type="button" data-clear="compare" aria-label="Stop comparing" onClick={() => { ui.compareSet = []; emit(); }}>✕</button></span>);
  if (u.mentionTarget) { const r = resolve(u.mentionTarget); items.push(<span key="m" className="chip"><Avatar r={r} />to {r.name}<button type="button" data-clear="mention" aria-label="Remove" onClick={() => { ui.mentionTarget = null; A.captureDraft(); emit(); }}>✕</button></span>); }
  u.pendingAtts.forEach((a, i) => items.push(<span key={"a" + i} className="chip">{a.kind === "image" ? <img src={a.data} alt="" style={{ width: 20, height: 20, borderRadius: 5, objectFit: "cover" }} /> : <span className="fi" style={{ fontSize: 10, fontWeight: 700, color: "var(--muted)", paddingLeft: 4 }}>{(a.name.split(".").pop() || "").toUpperCase().slice(0, 4)}</span>}
    {a.name.length > 24 ? a.name.slice(0, 22) + "…" : a.name}<button type="button" data-rmatt={i} aria-label={`Remove ${a.name}`} onClick={() => { ui.pendingAtts.splice(i, 1); A.captureDraft(); emit(); }}>✕</button></span>));
  return <div className="chips" id="chips" hidden={!items.length}>{items}</div>;
}
export function Composer() {
  const { S, ui: u } = useStore(); const c = chat(); const r = resolve(c?.bot), md = modeOf(c?.mode);
  const ta = useRef<HTMLTextAreaElement>(null), wrap = useRef<HTMLDivElement>(null), file = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => { const t = ta.current; if (!t) return; t.style.height = "auto"; t.style.height = Math.min(t.scrollHeight, innerHeight * 0.4) + "px"; }, [u.input]);
  useLayoutEffect(() => { document.documentElement.style.setProperty("--composer-h", (u.view === "chat" ? (wrap.current?.offsetHeight || 120) : 20) + "px"); });
  const fine = () => matchMedia("(pointer:fine)").matches;
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (u.mention.open) {
      if (e.key === "ArrowDown") { e.preventDefault(); ui.mention.idx = (u.mention.idx + 1) % u.mention.opts.length; emit(); return; }
      if (e.key === "ArrowUp") { e.preventDefault(); ui.mention.idx = (u.mention.idx - 1 + u.mention.opts.length) % u.mention.opts.length; emit(); return; }
      if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); A.pickMention(u.mention.idx); return; }
      if (e.key === "Escape") { ui.mention.open = false; emit(); return; }
    }
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && fine()) { e.preventDefault(); if (!u.busy) A.send(); }
  };
  const onSubmit = (e: FormEvent) => { e.preventDefault(); if (u.busy) { A.stopAll(); return; } A.send(); };
  const disabled = !u.busy && !u.input.trim() && !u.pendingAtts.length;
  return (
    <div className="composer-wrap" id="composerWrap" ref={wrap} hidden={u.view !== "chat"}>
      <form className="composer" id="composer" aria-label="Message composer" onSubmit={onSubmit} style={{ ["--c" as string]: "var(--accent)" }}>
        <div className="mention" id="mention" hidden={!u.mention.open} role="listbox" aria-label="Choose a model to mention">
          {u.mention.opts.map((o, i) => { const mr = resolve(o.ref); return <button key={o.ref + i} type="button" className="mopt" role="option" aria-selected={i === u.mention.idx} data-mi={i} onMouseDown={e => { e.preventDefault(); A.pickMention(i); }}><Avatar r={mr} size="sm" /><b>{mr.name}</b><small>@{o.handle}</small></button>; })}
        </div>
        <div className="selrow">
          <button type="button" className="sel" id="modelSel" aria-label="Choose AI model" style={{ ["--c" as string]: r.color }} onClick={() => A.openPicker("switch")}><Avatar r={r} /><span className="txt"><span className="lab">AI model</span><span className="val">{r.name}</span></span><span className="chev">▼</span></button>
          <button type="button" className="sel" id="modeSel" aria-label="Choose a skill" style={{ ["--c" as string]: md.color }} onClick={() => { if (!A.navigationReady()) return; ui.dlg.mode = { q: "", sector: "all" }; emit(); }}><span className="modeic" style={{ ["--mc" as string]: md.color }}><ModeIcon m={md} /></span><span className="txt"><span className="lab">{md.sector === "mine" ? "Your skill" : sectorOf(md.sector)[1]}</span><span className="val">{md.name}</span></span><span className="chev">▼</span></button>
        </div>
        <RouteCard />
        <Chips />
        <textarea id="input" ref={ta} rows={2} aria-label="Message" aria-controls="mention" value={u.input}
          placeholder={u.compareSet.length ? `Message ${u.compareSet.length} models…` : `Message ${r.name}…`}
          onChange={e => { ui.input = e.target.value; A.checkMention(e.target); A.captureDraft(); emit(); }}
          onKeyDown={onKey}
          onPaste={e => { const fs = [...(e.clipboardData?.files || [])]; if (fs.length) { e.preventDefault(); A.addFiles(fs); } }} />
        <div className="crow">
          <button type="button" className="cbtn" id="attachBtn" aria-label="Attach files" title="Attach images, PDFs or text files" onClick={() => file.current?.click()}><Icon n="clip" /></button>
          <button type="button" className="cbtn" id="compareBtn" aria-pressed={u.compareSet.length > 1} title="Send to several models at once" onClick={() => u.compareSet.length > 1 ? (ui.compareSet = [], emit()) : A.openPicker("compare")}><Icon n="compare" /><span>Compare</span></button>
          <span className="spacer" />
          {A.canDictate && <button type="button" className={`cbtn ${u.rec ? "rec" : ""}`} id="micBtn" aria-label="Voice input" title="Dictate" onClick={A.toggleDictation}><Icon n="mic" /></button>}
          <button type="submit" className="send" id="sendBtn" aria-label={u.busy ? "Stop" : "Send"} disabled={disabled}><Icon n={u.busy ? "stop" : "up"} /></button>
        </div>
        <input type="file" id="fileIn" ref={file} multiple accept="image/*,.pdf,.txt,.md,.csv,.json,.srt,.vtt,.html,.js,.py,.css" hidden onChange={e => { A.addFiles([...(e.target.files || [])]); e.target.value = ""; }} />
        <div className="drop" id="drop" hidden={!u.drop}>Drop files to attach</div>
      </form>
      <div className="hint"><span>{S.offline ? "Offline mode — nothing leaves this computer." : u.trial && !S.apiKey ? <span className="trial-line">🎁 Free trial · <b>{u.trial.left}</b> of {u.trial.total} messages left · <button type="button" className="linkish" onClick={() => A.goView("plans")}>See plans</button></span> : "AI can make mistakes. Check important details."}</span><span className="keyboard-hint"><kbd className="k">Enter</kbd> send <span aria-hidden="true">·</span> <kbd className="k" id="hintK">{isMac ? "⌘K" : "Ctrl K"}</kbd> search</span></div>
    </div>);
}

/* ---------------- floating bits ---------------- */
type PopoverEl = HTMLDivElement & { showPopover?: () => void; hidePopover?: () => void };
export function Toast() {
  const { ui: u } = useStore(); const ref = useRef<PopoverEl>(null);
  // Modal dialogs sit in the browser's top layer, above everything. A "manual" popover joins that layer,
  // so messages stay visible over an open dialog. Re-showing it puts it above the newest dialog.
  useEffect(() => { const el = ref.current; if (el?.showPopover) el.setAttribute("popover", "manual"); }, []);
  useEffect(() => {
    const el = ref.current; if (!el?.showPopover || !el.hasAttribute("popover")) return;
    try { el.hidePopover!(); if (u.toast.on) el.showPopover(); } catch { /* already in that state */ }
  }, [u.toast.on, u.toast.seq]);
  return <div ref={ref} className={`toast ${u.toast.on ? "on" : ""}${u.toast.warn ? " warn" : ""}`} id="toast" role="status">{u.toast.warn && <span className="toast-ic" aria-hidden="true"><Icon n="bolt" /></span>}<span>{u.toast.text}</span>{u.toast.action && <button type="button" onClick={() => { const a = u.toast.action!; ui.toast = { ...ui.toast, on: false }; emit(); a.fn(); }}>{u.toast.action.label}</button>}</div>;
}
export function ChatMenu() {
  const { S, ui: u } = useStore(); const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: 0, top: 0 });
  const c = u.ctx ? S.chats.find(x => x.id === u.ctx!.chatId) : null;
  useLayoutEffect(() => { if (!u.ctx || !ref.current) return; const m = ref.current; setPos({ left: Math.min(u.ctx.x, innerWidth - m.offsetWidth - 8), top: Math.min(u.ctx.y, innerHeight - m.offsetHeight - 8) }); (m.querySelector("button") as HTMLButtonElement | null)?.focus(); }, [u.ctx]);
  useEffect(() => {
    const close = (e: Event) => { if (ui.ctx && !(e.target as HTMLElement).closest?.("#ctxMenu,[data-more]")) { ui.ctx = null; emit(); } };
    const esc = (e: globalThis.KeyboardEvent) => { if (e.key === "Escape" && ui.ctx) { ui.ctx = null; emit(); } };
    document.addEventListener("click", close); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("click", close); document.removeEventListener("keydown", esc); };
  }, []);
  return (
    <div className="menu" id="ctxMenu" ref={ref} hidden={!c} role="menu" style={pos}>
      {c && <><button data-m="pin" role="menuitem" onClick={() => A.chatMenuAction("pin")}>{c.pinned ? "Unpin" : "Pin to top"}</button>
        <button data-m="rename" role="menuitem" onClick={() => A.chatMenuAction("rename")}>Rename</button>
        <button data-m="export" role="menuitem" onClick={() => A.chatMenuAction("export")}>Download as Markdown</button>
        <button data-m="delete" role="menuitem" className="danger" onClick={() => A.chatMenuAction("delete")}>Delete</button></>}
    </div>);
}
export function ToBottom() {
  const { ui: u } = useStore(); const [far, setFar] = useState(false);
  useEffect(() => { const s = document.getElementById("scroller"); if (!s) return; const f = () => setFar(s.scrollHeight - s.scrollTop - s.clientHeight > 400); s.addEventListener("scroll", f, { passive: true }); f(); return () => s.removeEventListener("scroll", f); });
  const show = far && u.view === "chat" && !!chat()?.messages.length;
  return <button className="tobottom" id="toBottom" hidden={!show} aria-label="Scroll to latest" onClick={() => A.scrollEnd(true)}><Icon n="down" /></button>;
}
