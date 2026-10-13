import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type FormEvent } from "react";
import { PALETTES } from "../data";
import { useStore, ui, emit, chat, isMac } from "../lib/state";
import { resolve, MODEL_MAP, LOCAL, modeOf, sectorOf } from "../lib/catalog";
import * as A from "../lib/actions";
import { Avatar, Icon } from "./ui";
import { planLine } from "./billing";
import { Logo } from "./logo";
import { AccountButton } from "./account";

/* ---------------- sidebar ---------------- */
export function Sidebar() {
  const { S, ui: u } = useStore();
  const sb = [...new Set([...S.favorites, ...S.bots.map(b => b.id)])].filter(x => x.startsWith("bot_") ? S.bots.some(b => b.id === x) : MODEL_MAP.has(x)).slice(0, 6);
  const q = u.chatQuery.trim().toLowerCase();
  const list = S.chats.filter(c => (c.messages.length || c.draft?.trim() || c.draftAtts?.length) && (!q || c.title.toLowerCase().includes(q) || c.messages.some(m => typeof m.content === "string" && m.content.toLowerCase().includes(q))));
  const now = new Date(), day0 = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const groups: [string, (c: typeof list[number]) => boolean][] = [["Pinned", c => !!c.pinned], ["Today", c => c.updated >= day0], ["Yesterday", c => c.updated >= day0 - 864e5], ["Previous 7 days", c => c.updated >= day0 - 7 * 864e5], ["Older", () => true]];
  const used = new Set<string>();
  const sections = groups.map(([label, fn]) => { const items = list.filter(c => !used.has(c.id) && fn(c)); items.forEach(c => used.add(c.id)); return { label, items }; }).filter(g => g.items.length);
  const palette = PALETTES.find(p => p.id === S.palette)?.name || "Deep Indigo";
  const mobile = typeof matchMedia !== "undefined" && matchMedia("(max-width:860px)").matches;
  const pickSideBot = (ref: string) => { const c = chat(); if (c && !c.messages.length && u.view === "chat") A.setChatBot(ref); else { A.touchRecent(ref); A.newChat(ref); } A.closeSide(); };
  return (
    <aside id="side" aria-label="Sidebar" className={u.sideOpen ? "open" : ""} {...(mobile && !u.sideOpen ? { inert: "" as unknown as boolean } : {})}>
      <div className="brand"><span className="logo" aria-hidden="true"><Logo size={40} /></span><span>Perri<small>YOUR CREATIVE WORKSPACE</small></span><button id="closeSide" className="side-close" aria-label="Close sidebar" onClick={A.closeSide}>×</button></div>
      <button className="newchat" id="newChat" onClick={() => A.newChat()}><Icon n="plus" />New chat<kbd id="kbdNew">{isMac ? "⌘⇧O" : "Ctrl⇧O"}</kbd></button>
      <button className="navlink" id="goSearch" onClick={() => { A.closeSide(); ui.dlg.palette = { q: "", idx: 0 }; emit(); }}><Icon n="search" />Search<span className="count" id="kbdPal">{isMac ? "⌘K" : "Ctrl K"}</span></button>
      <button className="navlink" id="goExplore" aria-current={u.view === "explore" ? "page" : "false"} onClick={() => A.goView("explore")}><Icon n="compass" />Explore models &amp; bots</button>
      <button className="navlink" id="goMemory" onClick={() => { ui.dlg.mem = true; A.closeSide(); }}><Icon n="bulb" />Memory<span className="count" id="memCount">{S.memory.length || ""}</span></button>
      <button className="navlink" id="goPlans" aria-current={u.view === "plans" ? "page" : "false"} onClick={() => A.goView("plans")}><Icon n="card" />Plans &amp; credits<span className="count">{S.plan ? (S.plan.status === "active" ? "Active" : "Renew") : u.billing?.enabled ? "" : "Soon"}</span></button>
      <div id="sideBots">{sb.length > 0 && <>
        <div className="sideh"><span>Bots &amp; favorites</span><button data-goexplore onClick={() => A.goView("explore")}>See all</button></div>
        {sb.map(ref => { const r = resolve(ref); return <button key={ref} className="botlink" data-usebot={ref} onClick={() => pickSideBot(ref)}><Avatar r={r} size="sm" /><span>{r.name}</span></button>; })}
      </>}</div>
      <input className="chatsearch" id="chatSearch" type="search" placeholder="Filter chats" aria-label="Filter chats" value={u.chatQuery} onChange={e => { ui.chatQuery = e.target.value; emit(); }} />
      <nav className="history" id="history" aria-label="Chat history">
        {sections.length ? sections.map(g => <div key={g.label}><div className="hgroup">{g.label}</div>{g.items.map(c => { const r = resolve(c.bot), cur = c.id === S.current && u.view === "chat"; return (
          <div className="hitem" key={c.id} aria-current={cur}>
            <button className="history-open" data-open={c.id} aria-current={cur} onClick={() => A.openChat(c.id)}><Avatar r={r} size="sm" />
              <span className="t">{c.title === "New chat" && c.draft ? c.draft.slice(0, 42) : c.title}{(c.draft?.trim() || c.draftAtts?.length) ? <small className="draft-tag">Draft</small> : null}</span></button>
            <button className="more" data-more={c.id} aria-label="Chat options" onClick={e => { e.stopPropagation(); if (!A.navigationReady()) return; const rc = (e.currentTarget as HTMLElement).getBoundingClientRect(); ui.ctx = { chatId: c.id, x: rc.left, y: rc.bottom + 4 }; emit(); }}>⋯</button>
          </div>); })}</div>)
          : <div className="hgroup">{q ? "No chats found" : "A fresh start. Your chats will live here."}</div>}
      </nav>
      <div className="sidefoot"><button className="appearance-link" id="sideAppearance" onClick={() => { ui.dlg.appearance = true; A.closeSide(); }}><span className="colour-orbit" aria-hidden="true" /><span>Appearance<small id="currentPalette">{palette}</small></span><span aria-hidden="true">↗</span></button>
        <AccountButton />
        <button className="navlink" id="goSettings" onClick={() => A.openSettings()}><Icon n="gear" />Settings</button>
        <div className="spendline" id="spendLine">{S.plan ? planLine(S, u.credits) : ""}</div></div>
    </aside>);
}

/* ---------------- top bar & notices ---------------- */
export function Topbar() {
  const { S, ui: u } = useStore(); const c = chat();
  const title = u.view === "plans" ? "Plans & credits" : u.view === "explore" ? "Explore" : c?.title || "New chat";
  useEffect(() => { document.title = (u.view === "chat" && !c?.title ? "Your creative workspace" : title) + " · Perri"; });
  const online = navigator.onLine !== false;
  const label = S.plan ? (S.plan.status === "active" ? `${S.plan.packageName} plan` : "Plan not active") : S.offline ? (LOCAL.length ? "Offline · local AI" : "Offline · no local AI") : !online ? (LOCAL.length ? "Offline · local AI ready" : "Offline") : LOCAL.length ? "Local AI ready" : "Get started";
  return (
    <div className="topbar">
      <button className="menubtn" id="menuBtn" aria-label="Open sidebar" aria-controls="side" aria-expanded={u.sideOpen} onClick={() => { ui.sideOpen = true; emit(); }}><Icon n="menu" /></button>
      <div className="breadcrumb"><span>Workspace</span><span className="crumb-slash" aria-hidden="true">/</span><strong id="pageTitle">{title}</strong></div>
      <span className="spacer" />
      <button className={`connection ${(S.apiKey || LOCAL.length) && online ? "has-key" : ""}`} id="connectionBtn" title={S.plan ? "Your plan and AI settings" : LOCAL.length ? "Local AI settings" : "Choose a plan or set up free local AI"} onClick={() => (S.plan || LOCAL.length ? A.openSettings() : A.goView("plans"))}><span className="status-dot" aria-hidden="true" /><span id="connectionLabel">{label}</span></button>
      <button className="tbtn" id="appearanceBtn" aria-label="Change colours and appearance" title="Colours & appearance" onClick={() => { ui.dlg.appearance = true; emit(); }}><Icon n="theme" /></button>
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
      <div className="pick"><Avatar r={r} size="sm" />{r.name} <span className="plus">+</span> <span className="modeic" style={{ ["--mc" as string]: md.color, width: 22, height: 22, fontSize: 13 }}>{md.icon}</span>{md.name}</div>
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
        <div className="mention" id="mention" hidden={!u.mention.open} role="listbox" aria-label="Choose a bot to mention">
          {u.mention.opts.map((o, i) => { const mr = resolve(o.ref); return <button key={o.ref + i} type="button" className="mopt" role="option" aria-selected={i === u.mention.idx} data-mi={i} onMouseDown={e => { e.preventDefault(); A.pickMention(i); }}><Avatar r={mr} size="sm" /><b>{mr.name}</b><small>@{o.handle}</small></button>; })}
        </div>
        <div className="selrow">
          <button type="button" className="sel" id="modelSel" aria-label="Choose AI model" style={{ ["--c" as string]: r.color }} onClick={() => A.openPicker("switch")}><Avatar r={r} /><span className="txt"><span className="lab">AI model</span><span className="val">{r.name}</span></span><span className="chev">▼</span></button>
          <button type="button" className="sel" id="modeSel" aria-label="Choose type of work" style={{ ["--c" as string]: md.color }} onClick={() => { if (!A.navigationReady()) return; ui.dlg.mode = { q: "", sector: "all" }; emit(); }}><span className="modeic" style={{ ["--mc" as string]: md.color }}>{md.icon}</span><span className="txt"><span className="lab">{md.sector === "mine" ? "Your skill" : sectorOf(md.sector)[1]}</span><span className="val">{md.name}</span></span><span className="chev">▼</span></button>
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
          <button type="button" className="cbtn" id="routeBtn" aria-busy={u.route.state === "load"} title="Describe your task, then tap to find the right AI and skill" aria-label="Find the right AI for this task" onClick={A.routeTask}><Icon n="spark" /></button>
          <button type="button" className="cbtn" id="atBtn" aria-label="Mention a bot" title="Ask a specific bot with @" onClick={() => {
            const t = ta.current; if (!t) return; const p = t.selectionStart ?? t.value.length; const ins = p && !/\s$/.test(t.value.slice(0, p)) ? " @" : "@";
            ui.input = t.value.slice(0, p) + ins + t.value.slice(p); emit();
            requestAnimationFrame(() => { t.focus(); const np = p + ins.length; t.setSelectionRange(np, np); A.checkMention(t); emit(); }); }}><b style={{ fontSize: 16 }}>@</b></button>
          <span className="spacer" />
          {A.canDictate && <button type="button" className={`cbtn ${u.rec ? "rec" : ""}`} id="micBtn" aria-label="Voice input" title="Dictate" onClick={A.toggleDictation}><Icon n="mic" /></button>}
          <button type="submit" className="send" id="sendBtn" aria-label={u.busy ? "Stop" : "Send"} disabled={disabled}><Icon n={u.busy ? "stop" : "up"} /></button>
        </div>
        <input type="file" id="fileIn" ref={file} multiple accept="image/*,.pdf,.txt,.md,.csv,.json,.srt,.vtt,.html,.js,.py,.css" hidden onChange={e => { A.addFiles([...(e.target.files || [])]); e.target.value = ""; }} />
        <div className="drop" id="drop" hidden={!u.drop}>Drop files to attach</div>
      </form>
      <div className="hint"><span>{S.offline ? "Offline mode — nothing leaves this computer." : "AI can make mistakes. Check important details."}</span><span className="keyboard-hint"><kbd className="k">Enter</kbd> send <span aria-hidden="true">·</span> <kbd className="k" id="hintK">{isMac ? "⌘K" : "Ctrl K"}</kbd> search</span></div>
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
  return <div ref={ref} className={`toast ${u.toast.on ? "on" : ""}`} id="toast" role="status"><span>{u.toast.text}</span>{u.toast.action && <button type="button" onClick={() => { const a = u.toast.action!; ui.toast = { ...ui.toast, on: false }; emit(); a.fn(); }}>{u.toast.action.label}</button>}</div>;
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
