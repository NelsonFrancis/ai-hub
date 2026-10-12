import { useEffect, useRef, useState } from "react";
import { useStore, ui, emit, ago } from "../lib/state";
import * as Acc from "../lib/account";
import { syncNowManual } from "../lib/sync";
import { Dialog, Icon } from "./ui";

/* ---------------- sign in ---------------- */
export function LoginDialog() {
  const { ui: u } = useStore(); const d = u.dlg.login; const auth = u.billing?.auth;
  const [email, setEmail] = useState(""); const [code, setCode] = useState(""); const [step, setStep] = useState<"email" | "code">("email"); const [busy, setBusy] = useState(false);
  const gRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (d) { setStep("email"); setCode(""); setBusy(false); if (!email && u.account.user) setEmail(u.account.user.email); } }, [!!d]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (d && auth?.google && gRef.current) Acc.renderGoogleButton(gRef.current, auth.google); }, [!!d, auth?.google]); // eslint-disable-line react-hooks/exhaustive-deps
  const close = () => { ui.dlg.login = undefined; emit(); };
  const send = async () => { setBusy(true); const ok = await Acc.emailStart(email.trim()); setBusy(false); if (ok) { setStep("code"); setCode(""); setTimeout(() => document.getElementById("loginCode")?.focus(), 0); } };
  const verify = async () => { setBusy(true); await Acc.emailVerify(email.trim(), code.trim()); setBusy(false); };
  const none = !auth?.google && !auth?.email;
  return (
    <Dialog id="loginDlg" open={!!d} onClose={close} labelledBy="loginTitle">
      {d && <div className="sheet login-sheet">
        <h2 id="loginTitle">{d.then ? "Sign in to buy a plan" : "Sign in to AI Hub"}</h2>
        <p className="lead">{d.then ? "Your plan is linked to your account, so it works on your phone and computer without any keys or receipts." : "Keep your chats, memory and bots in sync on all your devices. Your own API key never leaves this device."}</p>
        {none && <p className="lead">Sign-in isn't set up on this site yet.</p>}
        {auth?.google && <div className="google-btn" ref={gRef} aria-label="Continue with Google" />}
        {auth?.google && auth.email && <div className="or-line"><span>or</span></div>}
        {auth?.email && (step === "email"
          ? <form onSubmit={e => { e.preventDefault(); if (!busy) send(); }}>
              <div className="f"><label htmlFor="loginEmail">Email</label><input id="loginEmail" type="email" autoComplete="email" required value={email} onChange={e => setEmail(e.target.value)} placeholder="you@example.com" /></div>
              <button className="btn primary wide" type="submit" disabled={busy || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim())}>{busy ? "Sending…" : "Email me a sign-in code"}</button>
            </form>
          : <form onSubmit={e => { e.preventDefault(); if (!busy) verify(); }}>
              <p className="lead">We sent a 6-digit code to <b>{email.trim()}</b>. It works for 10 minutes. Check your spam folder if it isn't there.</p>
              <div className="f"><label htmlFor="loginCode">Sign-in code</label><input id="loginCode" inputMode="numeric" autoComplete="one-time-code" maxLength={7} required value={code} onChange={e => setCode(e.target.value.replace(/[^\d ]/g, ""))} placeholder="123456" /></div>
              <button className="btn primary wide" type="submit" disabled={busy || code.replace(/\s/g, "").length !== 6}>{busy ? "Checking…" : "Sign in"}</button>
              <div className="row" style={{ gap: 8, marginTop: 8 }}><button type="button" className="btn" onClick={() => setStep("email")}>Use a different email</button><button type="button" className="btn" disabled={busy} onClick={send}>Send a new code</button></div>
            </form>)}
        <p className="lead login-fine">By signing in you agree to the <a href="terms.html" target="_blank" rel="noopener">Terms</a> and <a href="privacy.html" target="_blank" rel="noopener">Privacy policy</a>.</p>
        <div className="row"><span style={{ flex: 1 }} /><button type="button" className="btn" data-close onClick={close}>{d.then ? "Not now" : "Close"}</button></div>
      </div>}
    </Dialog>);
}

/* ---------------- account ---------------- */
export function syncLine(s: ReturnType<typeof useStore>["ui"]["sync"]) {
  if (s.state === "syncing") return "Syncing…";
  if (s.state === "error" || s.state === "paused") return s.msg || "Not synced";
  if (s.state === "ok") return `Synced ${ago(s.at)}`;
  return "";
}
export function AccountDialog() {
  const { S, ui: u } = useStore(); const user = u.account.user;
  const close = () => { ui.dlg.account = undefined; emit(); };
  return (
    <Dialog id="accountDlg" open={!!u.dlg.account && !!user} onClose={close} labelledBy="accountTitle">
      {user && <div className="sheet">
        <h2 id="accountTitle">Your account</h2>
        <p className="lead">{user.name ? <><b>{user.name}</b> · </> : null}{user.email}{user.google ? " · Google" : ""}</p>
        <div className="localbox"><h3>⟳ Sync <span className="offline-badge">{syncLine(u.sync) || "On"}</span></h3>
          <p className="lead" style={{ margin: "4px 0" }}>Chats, memory, bots, skills and appearance sync to every device you sign in on. Your own API key, offline-AI settings and files over 1 MB stay on this device.</p>
          <div className="row" style={{ gap: 8 }}><button type="button" className="btn" disabled={u.sync.state === "syncing"} onClick={syncNowManual}>Sync now</button></div></div>
        <p className="lead" style={{ marginTop: 12 }}>{S.plan ? `Plan: ${S.plan.packageName} · ${S.plan.status === "active" ? "active" : "not active"}` : "No plan on this account."}</p>
        <div className="row" style={{ gap: 8, marginTop: 8 }}>
          <button type="button" className="btn" id="logoutBtn" onClick={Acc.logoutAccount}>Sign out</button>
          <span style={{ flex: 1 }} />
          <button type="button" className="btn danger" id="deleteAccountBtn" onClick={Acc.deleteAccount}>Delete account</button></div>
        <div className="row" style={{ marginTop: 12 }}><span style={{ flex: 1 }} /><button type="button" className="btn" data-close onClick={close}>Close</button></div>
      </div>}
    </Dialog>);
}

/** Sidebar entry: "Sign in to sync" or the signed-in user with their sync status. Hidden when the app runs without a server. */
export function AccountButton() {
  const { ui: u } = useStore(); const auth = u.billing?.auth;
  if (!u.account.checked || (!u.account.user && !auth?.google && !auth?.email)) return null;
  const user = u.account.user;
  return user
    ? <button className="navlink" id="goAccount" title={user.email} onClick={() => { ui.dlg.account = true; ui.sideOpen = false; emit(); }}><Icon n="user" /><span className="acct-name">{user.name || user.email}</span><span className="count">{u.sync.state === "error" ? "!" : u.sync.state === "syncing" ? "…" : ""}</span></button>
    : <button className="navlink" id="goLogin" onClick={() => { ui.dlg.login = {}; ui.sideOpen = false; emit(); }}><Icon n="user" />Sign in to sync</button>;
}
