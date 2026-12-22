import { useEffect, useState } from "react";
import { useStore, ui, emit } from "../lib/state";
import * as B from "../lib/billing";
import { Dialog } from "./ui";

const fmt = (n: number) => n.toLocaleString("en-IN");

export function BuyDialog() {
  const { S, ui: u } = useStore(); const d = u.dlg.buy; const p = B.packages().find(x => x.id === d?.packageId && !x.comingSoon);
  const cur = B.currentCurrency(), price = p ? B.fmtPrice(p.prices[cur], cur) : "";
  const [f, setF] = useState({ name: "", email: "", phone: "", agree: false });
  const acct = u.account.user?.email; // signed in: the plan is billed to the account's email
  useEffect(() => { if (d) setF(x => ({ ...x, agree: false, email: u.account.user?.email || x.email, name: x.name || u.account.user?.name || "" })); }, [d?.packageId]); // eslint-disable-line react-hooks/exhaustive-deps
  const email = (acct || f.email).trim();
  const ok = f.name.trim() && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) && /^\+?[0-9\s-]{10,16}$/.test(f.phone.trim()) && f.agree;
  return (
    <Dialog id="buyDlg" open={!!p} onClose={() => { ui.dlg.buy = undefined; emit(); }} labelledBy="buyTitle">
      {p && <form className="sheet" id="buyForm" onSubmit={e => { e.preventDefault(); if (ok && !u.buying) B.buy(p.id, f.name.trim(), email, f.phone.trim(), cur, d?.replaces); }}>
        <h2 id="buyTitle">{p.name} plan · {price}/month</h2>
        {d?.replaces && S.plan && <p className="buy-switch">Switching from {S.plan.packageName} — it stops renewing once this payment goes through.</p>}
        <p className="lead">{fmt(p.credits)} credits every month (about {fmt(Math.floor(p.credits / 1000))} short Seedance clips or {fmt(Math.floor(p.credits / 330) * 10)} pictures) for video, images, audio and chat with ChatGPT, Claude, Gemini and more. No API key needed — we set everything up the moment you pay. {cur === "INR" ? "Pay by UPI or card." : "Pay by card."}</p>
        <div className="f"><label htmlFor="buyName">Your name</label><input id="buyName" autoComplete="name" placeholder="Enter your name" required value={f.name} onChange={e => setF({ ...f, name: e.target.value })} /></div>
        <div className="f"><label htmlFor="buyEmail">{acct ? "Email (your Perri account — receipts go here)" : "Email (for your receipt and to restore your plan)"}</label>
          <input id="buyEmail" type="email" autoComplete="email" required readOnly={!!acct} value={acct || f.email} onChange={e => setF({ ...f, email: e.target.value })} />
          {acct && <small className="buy-acct">Signed in as {acct}. The plan is added to this account.</small>}</div>
        <div className="f"><label htmlFor="buyPhone">Mobile number</label><input id="buyPhone" type="tel" autoComplete="tel" inputMode="tel" placeholder="Enter mobile number" required value={f.phone} onChange={e => setF({ ...f, phone: e.target.value })} /></div>
        <label className="switch" style={{ borderTop: 0 }}><span>I agree to the <a href="terms.html" target="_blank" rel="noopener">Terms</a>, <a href="refund.html" target="_blank" rel="noopener">Refund policy</a> and <a href="privacy.html" target="_blank" rel="noopener">Privacy policy</a>. The plan renews monthly for 12 months unless I cancel earlier.</span>
          <input type="checkbox" id="buyAgree" checked={f.agree} onChange={e => setF({ ...f, agree: e.target.checked })} /></label>
        <div className="row"><span style={{ flex: 1 }} /><button type="button" className="btn" data-close onClick={() => { ui.dlg.buy = undefined; emit(); }}>Cancel</button>
          <button className="btn primary" type="submit" id="buyGo" disabled={!ok || u.buying}>{u.buying ? "Opening payment…" : `Pay ${price} & activate`}</button></div>
      </form>}
    </Dialog>);
}

export function RestoreDialog() {
  const { ui: u } = useStore(); const [email, setEmail] = useState(""); const [sub, setSub] = useState("");
  return (
    <Dialog id="restoreDlg" open={!!u.dlg.restore} onClose={() => { ui.dlg.restore = undefined; emit(); }} labelledBy="restoreTitle">
      <form className="sheet" onSubmit={e => { e.preventDefault(); B.restore(email.trim(), sub.trim()); }}>
        <h2 id="restoreTitle">Restore your plan</h2>
        <p className="lead">Use your plan on this device. Enter the email you paid with and the subscription ID from your Razorpay receipt (it starts with <code>sub_</code>).</p>
        <div className="f"><label htmlFor="restoreEmail">Email</label><input id="restoreEmail" type="email" required value={email} onChange={e => setEmail(e.target.value)} /></div>
        <div className="f"><label htmlFor="restoreSub">Subscription ID</label><input id="restoreSub" required placeholder="sub_…" value={sub} onChange={e => setSub(e.target.value)} /></div>
        <div className="row"><span style={{ flex: 1 }} /><button type="button" className="btn" data-close onClick={() => { ui.dlg.restore = undefined; emit(); }}>Cancel</button><button className="btn primary" type="submit" id="restoreGo">Restore</button></div>
      </form>
    </Dialog>);
}

/** Small status line used in the sidebar, settings and plans page. */
export function planLine(S: { plan: { packageName: string; status: string; credits: number; monthsLeft?: number; bonusCredits?: number; topupCredits?: number } | null }, credits: { left: number; total: number } | null) {
  if (!S.plan) return "";
  if (S.plan.status === "completed") return `${S.plan.packageName} plan · 12 months finished — renew to keep chatting`;
  if (S.plan.status !== "active") return `${S.plan.packageName} plan · not active — renew to keep chatting`;
  const extras = [S.plan.topupCredits ? `${fmt(S.plan.topupCredits)} top-up` : "", S.plan.bonusCredits ? `${fmt(S.plan.bonusCredits)} bonus` : ""].filter(Boolean);
  const bonus = extras.length ? ` (incl. ${extras.join(" · ")})` : "";
  return credits ? `${S.plan.packageName} plan · ${fmt(credits.left)} of ${fmt(credits.total)} credits left${bonus}` : `${S.plan.packageName} plan · active${bonus}`;
}
