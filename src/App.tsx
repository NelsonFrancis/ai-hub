import { useEffect, useLayoutEffect } from "react";
import { useStore, ui, emit } from "./lib/state";
import * as A from "./lib/actions";
import { Topnav, Sidebar, Topbar, CatalogNotice, Composer, Toast, ChatMenu, ToBottom } from "./components/shell";
import { Home, HomeRecent, Thread, Explore, Plans } from "./components/views";
import { PickerDialog, ModeDialog, SkillDialog, SettingsDialog, CommandPalette, PackageDialog } from "./components/dialogs";
import { GuideDialog } from "./components/guide";
import { BuyDialog, RestoreDialog } from "./components/billing";
import { LoginDialog, AccountDialog } from "./components/account";
import { AskDialog } from "./components/ask";
import { Create } from "./components/create";
import { AudioPage } from "./components/audio";
import { Workflows } from "./components/workflows";
import { Connect } from "./components/connect";
import { chat } from "./lib/state";
import { appVisible } from "./lib/gate";

export default function App() {
  const { ui: u } = useStore();
  useEffect(() => { A.applyTheme(); });
  useEffect(() => {
    // Keyboard shortcuts
    const key = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "k") { e.preventDefault(); ui.dlg.palette = ui.dlg.palette ? undefined : { q: "", idx: 0 }; emit(); }
      if (mod && e.shiftKey && e.key.toLowerCase() === "o") { e.preventDefault(); A.newChat(); }
      if (mod && e.key === "/") { e.preventDefault(); A.openPicker("switch"); }
      if (e.key === "Escape" && ui.busy) A.stopAll();
      if (e.key === "Escape" && ui.sideOpen && !document.querySelector("dialog[open]")) { e.preventDefault(); A.closeSide(); }
    };
    // Drag & drop files onto the chat
    let dragN = 0;
    const enter = (e: DragEvent) => { if (e.dataTransfer?.types?.includes("Files") && ui.view === "chat") { dragN++; ui.drop = true; emit(); } };
    const leave = () => { if (--dragN <= 0) { dragN = 0; ui.drop = false; emit(); } };
    const over = (e: DragEvent) => e.preventDefault();
    const drop = (e: DragEvent) => { e.preventDefault(); dragN = 0; ui.drop = false; emit(); if (e.dataTransfer?.files?.length && ui.view === "chat") A.addFiles([...e.dataTransfer.files]); };
    const online = () => { emit(); if (ui.catalogState !== "ready") A.refreshCatalog(); };
    const offline = () => emit();
    const vis = () => { if (document.hidden) A.flushState(); };
    const scheme = matchMedia("(prefers-color-scheme: dark)"); const themeChange = () => A.applyTheme();
    document.addEventListener("keydown", key); document.addEventListener("dragenter", enter); document.addEventListener("dragleave", leave);
    document.addEventListener("dragover", over); document.addEventListener("drop", drop); addEventListener("online", online); addEventListener("offline", offline);
    addEventListener("pagehide", A.flushState); document.addEventListener("visibilitychange", vis); scheme.addEventListener?.("change", themeChange);
    A.boot();
    return () => {
      document.removeEventListener("keydown", key); document.removeEventListener("dragenter", enter); document.removeEventListener("dragleave", leave);
      document.removeEventListener("dragover", over); document.removeEventListener("drop", drop); removeEventListener("online", online); removeEventListener("offline", offline);
      removeEventListener("pagehide", A.flushState); document.removeEventListener("visibilitychange", vis); scheme.removeEventListener?.("change", themeChange);
    };
  }, []);
  // On phones the sidebar is a drawer: keep focus inside whichever part is visible.
  useEffect(() => {
    const mobile = matchMedia("(max-width:860px)").matches;
    const side = document.getElementById("side") as (HTMLElement & { inert: boolean }) | null, main = document.getElementById("mainContent") as (HTMLElement & { inert: boolean }) | null;
    if (side) side.inert = mobile && !u.sideOpen; if (main) main.inert = mobile && u.sideOpen;
    if (mobile && u.sideOpen) document.getElementById("closeSide")?.focus();
  }, [u.sideOpen]);
  // Signed out on the hosted site: the landing page stays, with only the sign-in window on top of it (lib/gate.ts)
  const showApp = appVisible();
  useLayoutEffect(() => {
    document.documentElement.classList.toggle("no-landing", showApp);
    if (!showApp) document.getElementById("landing")?.scrollTo(0, 0);
  }, [showApp]);
  if (!showApp) return <><Toast /><LoginDialog /><AskDialog /></>;
  const c = chat();
  const isHome = u.view === "chat" && (!c || !c.messages.length); // empty chat: chat box sits right under the hero
  return (
    <>
      <div className={`app ${u.view === "chat" ? "with-side" : ""}`}>
        <Topnav />
        {u.view === "chat" && <><Sidebar /><div className={`scrim ${u.sideOpen ? "on" : ""}`} id="scrim" onClick={A.closeSide} /></>}
        <main className={`main ${isHome ? "home-mode" : ""}`} id="mainContent">
          {u.view === "chat" && <Topbar />}
          <CatalogNotice />
          <div className="scroller" id="scroller"><div id="view" key={u.view} className="view-in">
            {u.view === "plans" ? <Plans /> : u.view === "explore" ? <Explore /> : u.view === "create" ? <Create /> : u.view === "audio" ? <AudioPage /> : u.view === "workflows" ? <Workflows /> : u.view === "connect" ? <Connect /> : isHome ? <Home /> : <Thread />}
          </div></div>
          <ToBottom />
          <Composer />
          {isHome && <HomeRecent />}
        </main>
      </div>
      <Toast />
      <PickerDialog /><SkillDialog /><ModeDialog /><CommandPalette /><PackageDialog /><SettingsDialog /><GuideDialog /><BuyDialog /><RestoreDialog /><LoginDialog /><AccountDialog /><AskDialog />
      <ChatMenu />
    </>
  );
}
