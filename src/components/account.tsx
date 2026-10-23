import { useEffect, useRef, useState } from "react";
import { useStore, ui, emit, ago, toast } from "../lib/state";
import * as Acc from "../lib/account";
import * as B from "../lib/billing";
import { syncNowManual } from "../lib/sync";
import { Dialog, Icon } from "./ui";
import { appVisible } from "../lib/gate";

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
  const down = !!u.billing?.unreachable; // the API server didn't answer — not the same as "sign-in not set up"
  useEffect(() => { if (d && ui.billing?.unreachable) B.loadBilling(); }, [!!d]); // eslint-disable-line react-hooks/exhaustive-deps -- opening the window retries straight away
  const none = !down && !auth?.google && !auth?.facebook && !auth?.email;
  useEffect(() => { if (d && auth?.facebook) Acc.preloadFacebook(auth.facebook); }, [!!d, auth?.facebook]); // eslint-disable-line react-hooks/exhaustive-deps
  const landing = !appVisible(), invited = landing && !!Acc.savedRef(); // opened from the landing page
  return (
    <Dialog id="loginDlg" open={!!d} onClose={close} labelledBy="loginTitle">
      {d && <div className="sheet login-sheet">
        <h2 id="loginTitle">{d.then ? "Sign in to buy a plan" : d.resume || landing ? "Sign in to start chatting" : "Sign in to Perri"}</h2>
        {landing && !d.then && !d.resume && <p className="lead">It's free to sign in. If you already have a plan, it's ready instantly — otherwise you can pick one next.</p>}
        {landing && invited && <p className="lead invite-note">🎁 You were invited — you'll get 10,000 bonus credits with your first plan.</p>}
        {!(landing && !d.then && !d.resume) && <p className="lead">{d.resume ? "It's free. If you already have a plan, it's ready instantly — otherwise you can pick one next. Your message is saved." : d.then ? "Your plan is linked to your account, so it works on your phone and computer without any keys or receipts." : "Keep your chats in sync on all your devices. Your chats stay private."}</p>}
        {down && <div className="lead dev-hint" id="serverDown" role="status">{(u.billing?.attempts || 0) <= 3
            ? "Connecting to Perri… this can take a few seconds."
            : "Can't reach the Perri server right now, so sign-in isn't available. Check your connection and try again."}
          <div style={{ marginTop: 8 }}><button type="button" className="btn" onClick={() => B.loadBilling()}>Try again</button></div></div>}
        {none && <p className="lead">Sign-in isn't set up on this site yet.</p>}
        {!down && !auth?.google && /^(localhost|127\.0\.0\.1)$/.test(location.hostname) && // developers only — real visitors never see this
          <p className="lead dev-hint" id="googleDevHint">Google sign-in is off — add <code>GOOGLE_CLIENT_ID</code> to <code>.env</code> and restart (see SETUP.md step 2).</p>}
        {auth?.google && <div className="google-btn" ref={gRef} aria-label="Continue with Google" />}
        {auth?.facebook && <button type="button" className="fb-btn" id="facebookBtn" onClick={() => Acc.facebookSignIn(auth.facebook!)}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M24 12.07C24 5.4 18.63 0 12 0S0 5.4 0 12.07C0 18.1 4.39 23.1 10.13 24v-8.44H7.08v-3.49h3.05V9.41c0-3.02 1.79-4.69 4.53-4.69 1.31 0 2.68.24 2.68.24v2.97h-1.51c-1.49 0-1.96.93-1.96 1.89v2.25h3.33l-.53 3.49h-2.8V24C19.61 23.1 24 18.1 24 12.07z" /></svg>
          Continue with Facebook</button>}
        {(auth?.google || auth?.facebook) && auth.email && <div className="or-line"><span>or</span></div>}
        {auth?.email && (step === "email"
          ? <form onSubmit={e => { e.preventDefault(); if (!busy) send(); }}>
              <div className="f"><label htmlFor="loginEmail">Email</label><input id="loginEmail" type="email" autoComplete="email" required value={email} onChange={e => { setEmail(e.target.value); Acc.clearLoginError(); }} placeholder="you@example.com" /></div>
              <button className="btn primary wide" type="submit" disabled={busy || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim())}>{busy ? "Sending…" : "Email me a sign-in code"}</button>
            </form>
          : <form onSubmit={e => { e.preventDefault(); if (!busy) verify(); }}>
              <p className="lead">We sent a 6-digit code to <b>{email.trim()}</b>. It works for 10 minutes. Check your spam folder if it isn't there.</p>
              <div className="f"><label htmlFor="loginCode">Sign-in code</label><input id="loginCode" inputMode="numeric" autoComplete="one-time-code" maxLength={7} required value={code} onChange={e => { setCode(e.target.value.replace(/[^\d ]/g, "")); Acc.clearLoginError(); }} placeholder="123456" /></div>
              <button className="btn primary wide" type="submit" disabled={busy || code.replace(/\s/g, "").length !== 6}>{busy ? "Checking…" : "Sign in"}</button>
              <div className="row" style={{ gap: 8, marginTop: 8 }}><button type="button" className="btn" onClick={() => setStep("email")}>Use a different email</button><button type="button" className="btn" disabled={busy} onClick={send}>Send a new code</button></div>
            </form>)}
        {d.error && <p className="login-error" role="alert" id="loginError">{d.error}</p>}
        <p className="lead login-fine">By signing in you agree to the <a href="terms.html" target="_blank" rel="noopener">Terms</a> and <a href="privacy.html" target="_blank" rel="noopener">Privacy policy</a>.</p>
        <div className="row"><span style={{ flex: 1 }} /><button type="button" className="btn" data-close onClick={close}>{d.then || d.resume ? "Not now" : "Close"}</button></div>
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
/* ---------------- invite friends (referrals) ---------------- */
const n = (x: number) => x.toLocaleString("en-IN");
function InviteFriends() {
  const [r, setR] = useState<Acc.ReferralStatus | null>(null); const [failed, setFailed] = useState(false);
  useEffect(() => { Acc.loadReferral().then(setR, () => setFailed(true)); }, []);
  if (failed) return null;
  const nav = navigator as Navigator & { share?: (d: ShareData) => Promise<void> }, canShare = typeof nav.share === "function";
  const credits = n(r?.credits ?? 10000);
  const text = `Join me on Perri — ChatGPT, Claude, Gemini and more in one app. Sign up with my link and start a plan, and we both get ${credits} bonus credits.`;
  const whatsapp = () => { if (r) window.open("https://wa.me/?text=" + encodeURIComponent(text + "\n" + r.link), "_blank", "noopener"); };
  const email = () => {
    if (!r) return;
    const body = `Hi,\n\nI've been using Perri — ChatGPT, Claude, Gemini and more in one app, with no API keys or setup.\n\nHere's my invite link:\n${r.link}\n\nSign up with my link and start a plan, and we both get ${credits} bonus credits.\n`;
    location.href = `mailto:?subject=${encodeURIComponent(`Join me on Perri — we both get ${credits} bonus credits`)}&body=${encodeURIComponent(body)}`;
  };
  const more = () => { if (r && nav.share) nav.share({ title: "Perri", text, url: r.link }).catch(() => undefined); }; // the system share menu (Gmail, Telegram, Messages…)
  const copy = () => { if (r) navigator.clipboard.writeText(r.link).then(() => toast("Invite link copied"), () => toast("Couldn't copy — select the link and copy it")); };
  const stats = r ? [`${r.joined} ${r.joined === 1 ? "friend" : "friends"} joined`, `${r.bought} bought a plan`, `${n(r.earned)} credits earned`, ...(r.banked ? [`${n(r.banked)} waiting for your first plan`] : [])].join(" · ") : "";
  return (
    <div className="localbox" id="inviteBox"><h3>🎁 Invite friends <span className="offline-badge">+{n(r?.credits ?? 10000)} credits each</span></h3>
      <p className="lead" style={{ margin: "4px 0" }}>When a friend signs up with your link and buys a plan, you both get {n(r?.credits ?? 10000)} bonus credits. They count toward that month's allowance.</p>
      <div className="invite-link"><input readOnly aria-label="Your invite link" value={r?.link ?? "Loading…"} onFocus={e => e.currentTarget.select()} />
        <button type="button" className="btn" id="inviteCopy" disabled={!r} onClick={copy}>Copy</button></div>
      <div className="invite-share" role="group" aria-label="Share your invite link">
        <button type="button" className="btn" id="inviteWhatsapp" disabled={!r} onClick={whatsapp}>WhatsApp</button>
        <button type="button" className="btn" id="inviteEmail" disabled={!r} onClick={email}>Email</button>
        {canShare && <button type="button" className="btn" id="inviteMore" disabled={!r} onClick={more}>More…</button>}</div>
      {r && <p className="lead" id="inviteStats" style={{ margin: "6px 0 0" }}>{stats}</p>}
    </div>);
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
          <p className="lead" style={{ margin: "4px 0" }}>Chats, skills and appearance sync to every device you sign in on. Your plan key, local-AI settings and files over 1 MB stay on this device.</p>
          <div className="row" style={{ gap: 8 }}><button type="button" className="btn" disabled={u.sync.state === "syncing"} onClick={syncNowManual}>Sync now</button></div></div>
        <InviteFriends />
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
  if (!u.account.checked || (!u.account.user && !auth?.google && !auth?.email && !u.billing?.unreachable)) return null;
  const user = u.account.user;
  return user
    ? <button className="navlink" id="goAccount" title={user.email} onClick={() => { ui.dlg.account = true; ui.sideOpen = false; emit(); }}><Icon n="user" /><span className="acct-name">{user.name || user.email}</span><span className="count">{u.sync.state === "error" ? "!" : u.sync.state === "syncing" ? "…" : ""}</span></button>
    : <button className="navlink" id="goLogin" onClick={() => { ui.dlg.login = {}; ui.sideOpen = false; emit(); }}><Icon n="user" />Sign in to sync</button>;
}
