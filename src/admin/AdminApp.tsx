/* perri.in/admin — read-only admin panel. Access is checked on the server for every request (server/admin.ts):
   a normal Perri sign-in, an email listed in ADMIN_EMAILS, and a sign-in within the last 12 hours. */
import { useEffect, useState, type ReactNode } from "react";
import { useStore, ui, emit, store, kvGet, toast } from "../lib/state";
import { api, ApiError, loadBilling } from "../lib/billing";
import { loadAccount } from "../lib/account";
import { applyTheme } from "../lib/actions";
import { LoginDialog } from "../components/account";
import { Toast } from "../components/shell";
import { Logo } from "../components/logo";
import type { AppState } from "../types";

type Money = Record<string, number>;
const SYM: Record<string, string> = { INR: "₹", USD: "$", EUR: "€", GBP: "£", AED: "AED ", SGD: "S$", AUD: "A$", CAD: "C$" };
const money = (m?: Money) => { const e = Object.entries(m || {}).filter(([, v]) => v); return e.length ? e.map(([c, v]) => `${SYM[c] || c + " "}${v.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`).join(" · ") : "—"; };
const n = (x?: number | null) => (x == null ? "—" : x.toLocaleString("en-IN"));
const date = (x?: string | Date | null) => (x ? new Date(x).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "—");
const dateTime = (x?: string | Date | null) => (x ? new Date(x).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "—");
const get = <T,>(path: string) => api<T>("/api/admin/" + path);

type Gate = "loading" | "ok" | "signin" | "reauth" | "denied" | "error";
const TABS = [["overview", "Overview"], ["users", "Users"], ["subscriptions", "Subscriptions"], ["payments", "Payments"], ["costs", "Costs & usage"], ["growth", "Growth"]] as const;
type Tab = typeof TABS[number][0];

export default function AdminApp() {
  const { ui: u } = useStore();
  const [gate, setGate] = useState<Gate>("loading"), [msg, setMsg] = useState(""), [me, setMe] = useState("");
  const [tab, setTab] = useState<Tab>(() => (TABS.some(t => t[0] === location.hash.slice(1)) ? location.hash.slice(1) as Tab : "overview"));
  const [form, setForm] = useState<FormSpec | null>(null); showForm = setForm;
  useEffect(() => {
    document.title = "Perri · Admin";
    kvGet<AppState>("state").then(s => { if (s) Object.assign(store.S, { theme: s.theme, palette: s.palette }); applyTheme(); });
    loadBilling(); loadAccount();
  }, []);
  useEffect(() => {
    if (!u.account.checked) return;
    if (!u.account.user) { setGate("signin"); return; }
    get<{ email: string }>("me").then(r => { setMe(r.email); setGate("ok"); }).catch((e: Error) => {
      const s = e instanceof ApiError ? e.status : 0; setMsg(e.message);
      setGate(s === 403 ? "denied" : s === 401 && /again/i.test(e.message) ? "reauth" : s === 401 ? "signin" : "error");
    });
  }, [u.account.checked, u.account.user?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { history.replaceState(null, "", "#" + tab); }, [tab]);
  const signIn = () => { ui.dlg.login = {}; emit(); };
  const signInAgain = async () => { await api("/api/auth/logout", {}).catch(() => undefined); ui.account = { user: null, checked: true }; ui.dlg.login = {}; emit(); };

  return (
    <div className="admin">
      <header className="admin-top"><a className="admin-brand" href="/"><Logo size={30} /><span>Perri <em>Admin</em></span></a>{me && <span className="admin-me">{me}</span>}</header>
      {gate === "ok" ? <>
        <nav className="admin-tabs" aria-label="Admin sections">{TABS.map(([id, label]) => <button key={id} aria-pressed={tab === id} onClick={() => setTab(id)}>{label}</button>)}</nav>
        <main className="admin-main">{tab === "overview" ? <Overview /> : tab === "users" ? <Users /> : tab === "subscriptions" ? <Subscriptions /> : tab === "payments" ? <Payments /> : tab === "costs" ? <Costs /> : <Growth />}</main>
      </> : <main className="admin-main"><div className="admin-gate">
        {gate === "loading" && <p>Checking access…</p>}
        {gate === "signin" && <><h1>Admin panel</h1><p>Sign in with an admin account to continue.</p><button className="btn primary" onClick={signIn}>Sign in</button></>}
        {gate === "reauth" && <><h1>Sign in again</h1><p>{msg}</p><button className="btn primary" onClick={signInAgain}>Sign in again</button></>}
        {gate === "denied" && <><h1>No access</h1><p>{msg} You're signed in as {u.account.user?.email}.</p><a className="btn" href="/">Back to Perri</a></>}
        {gate === "error" && <><h1>Couldn't load</h1><p>{msg || "Please try again."}</p><button className="btn" onClick={() => location.reload()}>Retry</button></>}
      </div></main>}
      {form && <ActionForm f={form} close={() => setForm(null)} />}
      <LoginDialog /><Toast />
    </div>);
}

/* ---------- shared pieces ---------- */
function useData<T>(path: string, again = 0) {
  const [data, setData] = useState<T | null>(null), [err, setErr] = useState("");
  useEffect(() => { let live = true; setErr(""); get<T>(path).then(d => live && setData(d), (e: Error) => live && setErr(e.message)); return () => { live = false; }; }, [path, again]);
  return { data, err };
}

/* ---------- admin actions: a small form with a required reason, then the server does it and logs it ---------- */
interface Field { name: string; label: string; options?: [string, string][]; value?: string; placeholder?: string }
interface FormSpec { title: string; message?: string; ok: string; danger?: boolean; fields: Field[]; run: (v: Record<string, string>) => Promise<string>; done?: () => void }
let showForm: (f: FormSpec | null) => void = () => undefined;
const act = (action: string, body: Record<string, unknown>) => api<Record<string, unknown>>(`/api/admin/actions/${action}`, body);
const REASON: Field = { name: "reason", label: "Reason (saved in the admin log)", placeholder: "e.g. Customer emailed about a failed reply" };
function ActionForm({ f, close }: { f: FormSpec; close: () => void }) {
  const [v, setV] = useState<Record<string, string>>(() => Object.fromEntries(f.fields.map(x => [x.name, x.value ?? (x.options?.[0]?.[0] || "")])));
  const [busy, setBusy] = useState(false), [err, setErr] = useState("");
  const submit = async () => { setBusy(true); setErr(""); try { const msg = await f.run(v); toast(msg); close(); f.done?.(); } catch (e) { setErr((e as Error).message); setBusy(false); } };
  return <div className="admin-drawer admin-modal" role="dialog" aria-label={f.title} onClick={e => { if (e.target === e.currentTarget && !busy) close(); }}>
    <form className="admin-form" onSubmit={e => { e.preventDefault(); if (!busy) void submit(); }}>
      <h2>{f.title}</h2>{f.message && <p className="admin-muted">{f.message}</p>}
      {f.fields.map(x => <label key={x.name}><span>{x.label}</span>{x.options
        ? <select value={v[x.name]} onChange={e => setV({ ...v, [x.name]: e.target.value })}>{x.options.map(([val, l]) => <option key={val} value={val}>{l}</option>)}</select>
        : <input value={v[x.name]} placeholder={x.placeholder} onChange={e => setV({ ...v, [x.name]: e.target.value })} />}</label>)}
      {err && <p className="admin-err">{err}</p>}
      <div className="admin-form-row"><button type="button" className="btn" disabled={busy} onClick={close}>Cancel</button>
        <button type="submit" className={`btn ${f.danger ? "danger solid" : "primary"}`} disabled={busy || (v.reason ?? "x").trim().length < 3}>{busy ? "Working…" : f.ok}</button></div>
    </form></div>;
}
const Stat = ({ label, value, sub, warn }: { label: string; value: ReactNode; sub?: ReactNode; warn?: boolean }) =>
  <div className={`admin-stat ${warn ? "warn" : ""}`}><span>{label}</span><b>{value}</b>{sub && <small>{sub}</small>}</div>;
const Loading = ({ err }: { err?: string }) => <p className="admin-muted">{err || "Loading…"}</p>;
/* Chart labels: the month in words on the first line, the dates (or year) on the second — under every bar. */
const MON = (d: Date) => d.toLocaleString("en", { month: "short", timeZone: "UTC" });
/** A week starting on an ISO date (yyyy-mm-dd): "Oct" / "12–18", or "Sep–Oct" / "28–4" when it spans two months. */
function weekLabel(iso: string) {
  const a = new Date(iso + "T00:00:00Z"), b = new Date(a.getTime() + 6 * 86_400_000), same = a.getUTCMonth() === b.getUTCMonth();
  return { l1: same ? MON(a) : `${MON(a)}–${MON(b)}`, l2: `${a.getUTCDate()}–${b.getUTCDate()}`,
    full: `${MON(a)} ${a.getUTCDate()} – ${same ? "" : MON(b) + " "}${b.getUTCDate()}, ${b.getUTCFullYear()}` };
}
/** A day (yyyy-mm-dd): "12" / "Mon". */
function dayLabel(iso: string) {
  const d = new Date(iso + "T00:00:00Z");
  return { l1: String(d.getUTCDate()), l2: d.toLocaleString("en", { weekday: "short", timeZone: "UTC" }), full: d.toLocaleString("en", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) };
}
/** A month key (yyyy-mm): "Oct" / "2026". */
function monthLabel(key: string) {
  const d = new Date(key + "-01T00:00:00Z");
  return { l1: MON(d), l2: String(d.getUTCFullYear()), full: `${MON(d)} ${d.getUTCFullYear()}` };
}
function Bars({ points, label, fmt = n, W = 560, extra, className = "" }: { points: { key: string; y: number; l1: string; l2: string; full: string }[]; label: string; fmt?: (y: number) => string; W?: number; extra?: ReactNode; className?: string }) {
  const max = Math.max(1, ...points.map(p => p.y)), H = 140, bw = W / points.length;
  return <figure className={`admin-card admin-chart ${className}`}><figcaption><span>{label}</span>{extra}</figcaption>
    <svg viewBox={`0 0 ${W} ${H + 34}`} role="img" aria-label={label}>
      {points.map((p, k) => { const h = Math.round((p.y / max) * H), cx = k * bw + bw / 2; return <g key={p.key}>
        <rect x={k * bw + 4} y={H - h} width={bw - 8} height={Math.max(h, 1)} rx="3"><title>{`${p.full}: ${fmt(p.y)}`}</title></rect>
        <text x={cx} y={H + 15} textAnchor="middle" className="l1">{p.l1}</text>
        <text x={cx} y={H + 28} textAnchor="middle">{p.l2}</text></g>; })}
    </svg></figure>;
}
/* Revenue per day for the chosen month (INR bars; other currencies are listed in the total). */
interface DailyData { month: string; days: { day: string; byCurrency: Money }[]; total: Money; months: string[] }
function RevenueDaily() {
  const [month, setMonth] = useState("");
  const { data: d, err } = useData<DailyData>(`revenue-daily${month ? `?month=${month}` : ""}`);
  if (!d) return <div className="admin-card admin-chart wide"><Loading err={err} /></div>;
  const pick = <label className="admin-month">Month <select value={d.month} onChange={e => setMonth(e.target.value)}>
    {d.months.map(m => <option key={m} value={m}>{monthLabel(m).full}</option>)}</select></label>;
  return <Bars className="wide" W={1120} label={`Revenue per day (INR) · ${monthLabel(d.month).full} · total ${money(d.total)}`} fmt={y => "₹" + n(y)} extra={pick}
    points={d.days.map(x => ({ key: x.day, y: x.byCurrency.INR || 0, ...dayLabel(x.day) }))} />;
}
function Pager({ page, pages, set }: { page: number; pages: number; set: (p: number) => void }) {
  return pages > 1 ? <div className="admin-pager"><button className="btn" disabled={page <= 1} onClick={() => set(page - 1)}>Previous</button><span>Page {page} of {pages}</span><button className="btn" disabled={page >= pages} onClick={() => set(page + 1)}>Next</button></div> : null;
}
const Chips = <T extends string,>({ value, set, options }: { value: T; set: (v: T) => void; options: [T, string][] }) =>
  <div className="admin-chips">{options.map(([v, l]) => <button key={v} aria-pressed={value === v} onClick={() => set(v)}>{l}</button>)}</div>;

/* ---------- Overview ---------- */
interface OverviewData {
  users: { total: number; new24h: number; new7d: number; new30d: number; paying: number; endedPlans: number; neverPaid: number; deleted: number; unsubscribed: number };
  conversionPct: number; mrr: Money; openRouterBalanceUsd: number | null;
  subscriptions: { active: number; renewing: number; cancelling: number; halted: number; cancelled: number; completed: number; unpaidCheckouts: number; planSplit: Record<string, number> };
  revenue: { thisMonth: Money; lastMonth: Money; allTime: Money; byKind: { first: Money; renewal: Money; topup: Money }; refundsThisMonth: Money; refundsAllTime: Money };
  signupsWeekly: { week: string; count: number }[]; revenueMonthly: { month: string; byCurrency: Money }[];
  referrals: { friendsJoined: number; creditsEarnedBySharers: number }; videos: { count: number; seconds: number; costUsd: number };
}
function Overview() {
  const { data: d, err } = useData<OverviewData>("overview");
  if (!d) return <Loading err={err} />;
  const bal = d.openRouterBalanceUsd;
  const inr = (m: Money) => m.INR || 0;
  return <>
    <section className="admin-stats">
      <Stat label="Users" value={n(d.users.total)} sub={`+${n(d.users.new24h)} today · +${n(d.users.new7d)} this week · +${n(d.users.new30d)} in 30 days`} />
      <Stat label="Paying now" value={n(d.users.paying)} sub={Object.entries(d.subscriptions.planSplit).map(([k, v]) => `${k} ${v}`).join(" · ") || "—"} />
      <Stat label="Signed up → paid" value={`${d.conversionPct}%`} sub={`${n(d.users.neverPaid)} never bought`} />
      <Stat label="Monthly recurring revenue" value={money(d.mrr)} sub={`${n(d.subscriptions.renewing)} renewing · ${n(d.subscriptions.cancelling)} cancelling`} />
      <Stat label="Revenue this month (net)" value={money(d.revenue.thisMonth)} sub={`Last month ${money(d.revenue.lastMonth)}${Object.keys(d.revenue.refundsThisMonth).length ? ` · refunds ${money(d.revenue.refundsThisMonth)}` : ""}`} />
      <Stat label="OpenRouter balance" value={bal == null ? "—" : `$${bal.toFixed(2)}`} sub={bal != null && bal < 5 ? "Low — top up at openrouter.ai" : "Shared by every plan"} warn={bal != null && bal < 5} />
    </section>
    <section className="admin-charts">
      <Bars label="Sign-ups per week" points={d.signupsWeekly.map(w => ({ key: w.week, y: w.count, ...weekLabel(w.week) }))} />
      <Bars label="Revenue per month (INR)" fmt={y => "₹" + n(y)} points={d.revenueMonthly.map(m => ({ key: m.month, y: inr(m.byCurrency), ...monthLabel(m.month) }))} />
      <RevenueDaily />
    </section>
    <section className="admin-grid">
      <div className="admin-card"><h3>Revenue by type (all time)</h3><dl>
        <dt>First payments</dt><dd>{money(d.revenue.byKind.first)}</dd><dt>Renewals</dt><dd>{money(d.revenue.byKind.renewal)}</dd>
        <dt>Top-ups</dt><dd>{money(d.revenue.byKind.topup)}</dd><dt>Refunds</dt><dd>{money(d.revenue.refundsAllTime)}</dd><dt>All time (net)</dt><dd><b>{money(d.revenue.allTime)}</b></dd></dl></div>
      <div className="admin-card"><h3>Subscriptions</h3><dl>
        <dt>Active</dt><dd>{n(d.subscriptions.active)}</dd><dt>Payment failed (halted)</dt><dd>{n(d.subscriptions.halted)}</dd>
        <dt>Cancelled</dt><dd>{n(d.subscriptions.cancelled)}</dd><dt>Finished 12 months</dt><dd>{n(d.subscriptions.completed)}</dd><dt>Abandoned checkouts</dt><dd>{n(d.subscriptions.unpaidCheckouts)}</dd></dl></div>
      <div className="admin-card"><h3>Growth</h3><dl>
        <dt>Friends joined by invite</dt><dd>{n(d.referrals.friendsJoined)}</dd><dt>Bonus credits earned by inviters</dt><dd>{n(d.referrals.creditsEarnedBySharers)}</dd>
        <dt>Videos made</dt><dd>{n(d.videos.count)} ({n(d.videos.seconds)} s · ${d.videos.costUsd.toFixed(2)})</dd>
        <dt>Unsubscribed from reminders</dt><dd>{n(d.users.unsubscribed)}</dd><dt>Deleted accounts</dt><dd>{n(d.users.deleted)}</dd></dl></div>
    </section>
    <p className="admin-muted">Amounts are shown per currency (no conversion). Revenue = payments recorded by Perri: first payments, renewals and top-ups.</p>
  </>;
}

/* ---------- Users ---------- */
interface UserView { id: string; email: string; name: string; google: boolean; phone?: string; createdAt: string; lastLoginAt?: string; lastSignIn?: string;
  plan?: { packageName: string; status: string; currency: string; price: number; monthsPaid: number; cancelAtEnd?: boolean; endsAt?: string }; deletedAt?: string; unsubscribed: boolean; referredBy?: string; referralEarned: number; videos?: { count: number }; reminders: number }
interface PageOf<T> { total: number; page: number; pages: number; rows: T[] }
const planText = (p?: UserView["plan"]) => (p ? `${p.packageName} · ${p.status === "active" ? (p.cancelAtEnd ? "cancelling" : "active") : p.status}` : "No plan");
function Users() {
  const [filter, setFilter] = useState("all"), [q, setQ] = useState(""), [search, setSearch] = useState(""), [page, setPage] = useState(1), [open, setOpen] = useState<string | null>(null);
  useEffect(() => { const t = setTimeout(() => { setSearch(q); setPage(1); }, 300); return () => clearTimeout(t); }, [q]);
  const { data, err } = useData<PageOf<UserView>>(`users?filter=${filter}&q=${encodeURIComponent(search)}&page=${page}`);
  return <>
    <div className="admin-bar"><input type="search" placeholder="Search email or name" value={q} onChange={e => setQ(e.target.value)} />
      <a className="btn" href="/api/admin/export?type=users">Export CSV</a></div>
    <Chips value={filter} set={v => { setFilter(v); setPage(1); }} options={[["all", "All"], ["paying", "Paying"], ["free", "Never bought"], ["ended", "Plan ended"], ["heavy", "Heavy users (80%+)"], ["unsubscribed", "Unsubscribed"], ["deleted", "Deleted"]]} />
    {!data ? <Loading err={err} /> : <div className="admin-card admin-table-wrap"><p className="admin-muted">{n(data.total)} users</p>
      <table className="admin-table admin-users"><thead><tr><th>Email</th><th>Name</th><th>Plan</th><th>Signed up</th><th>Last sign-in</th><th>Via</th><th>Invited by</th></tr></thead>
        <tbody>{data.rows.map(r => <tr key={r.email} onClick={() => setOpen(r.id)} className={r.deletedAt ? "muted" : ""}>
          <td>{r.email}{r.deletedAt && <span className="admin-tag">deleted</span>}{r.unsubscribed && <span className="admin-tag">unsub</span>}</td><td>{r.name}</td><td>{planText(r.plan)}</td>
          <td>{date(r.createdAt)}</td><td>{dateTime(r.lastLoginAt)}</td><td>{r.lastSignIn || (r.google ? "google" : "email")}</td><td>{r.referredBy || "—"}</td></tr>)}</tbody></table>
      <Pager page={data.page} pages={data.pages} set={setPage} /></div>}
    {open && <UserDrawer id={open} close={() => setOpen(null)} />}
  </>;
}
interface SubRowView { _id: string; userId?: string; email: string; name: string; phone: string; packageName: string; currency: string; price: number; status: string; monthsPaid: number; createdAt: string; activatedAt?: string; endedAt?: string; cancelAtEnd?: boolean; endsAt?: string }
interface PaymentView { _id: string; subscriptionId: string; email: string; packageId: string; amount: number; currency: string; kind: string; paidAt: string; credits?: number; refunded?: { amount: number; at: string } }
const refundLeft = (p: PaymentView) => Math.round((p.amount - (p.refunded?.amount || 0)) * 100) / 100;
const refundForm = (p: PaymentView, done: () => void): FormSpec => ({ title: `Refund ${SYM[p.currency] || p.currency}${refundLeft(p)} to ${p.email}?`, danger: true, ok: "Refund",
  message: "The money goes back to the customer's card or UPI through Razorpay (usually 5–7 working days). Leave the amount as is for a full refund, or lower it for a partial one. This doesn't cancel their plan.",
  fields: [{ name: "amount", label: `Amount (${p.currency})`, value: String(refundLeft(p)) }, REASON],
  run: async v => { const r = await act("refund", { paymentId: p._id, amount: v.amount, reason: v.reason }); return `Refunded ${SYM[p.currency] || ""}${r.refunded}`; }, done });
function UserDrawer({ id, close }: { id: string; close: () => void }) {
  const [again, setAgain] = useState(0); const reload = () => setAgain(x => x + 1);
  const { data: d, err } = useData<{ user: UserView; subscriptions: SubRowView[]; payments: PaymentView[]; usage: { usedCredits: number; limitCredits: number | null; disabled: boolean } | null }>(`users/${encodeURIComponent(id)}`, again);
  const live = d?.subscriptions.find(s => s.status === "active");
  return <div className="admin-drawer" role="dialog" aria-label="User details" onClick={e => { if (e.target === e.currentTarget) close(); }}>
    <div className="admin-panel"><button className="btn admin-close" onClick={close}>Close</button>
      {!d ? <Loading err={err} /> : <>
        <h2>{d.user.name || d.user.email}</h2><p className="admin-muted">{d.user.email}{d.user.phone ? ` · ${d.user.phone}` : ""}</p>
        <dl><dt>Signed up</dt><dd>{date(d.user.createdAt)}</dd><dt>Last sign-in</dt><dd>{dateTime(d.user.lastLoginAt)} ({d.user.lastSignIn || "—"})</dd>
          <dt>Plan</dt><dd>{planText(d.user.plan)}{d.user.plan ? ` · ${SYM[d.user.plan.currency] || ""}${d.user.plan.price}/mo · ${d.user.plan.monthsPaid} month${d.user.plan.monthsPaid === 1 ? "" : "s"} paid` : ""}</dd>
          <dt>Credits this month</dt><dd>{d.usage ? `${n(d.usage.usedCredits)} used of ${n(d.usage.limitCredits)}${d.usage.disabled ? " (key disabled)" : ""}` : "—"}</dd>
          <dt>Invited by</dt><dd>{d.user.referredBy || "—"}</dd><dt>Earned by inviting</dt><dd>{n(d.user.referralEarned)} credits</dd>
          <dt>Videos made</dt><dd>{n(d.user.videos?.count || 0)}</dd><dt>Plan reminders sent</dt><dd>{n(d.user.reminders)}{d.user.unsubscribed ? " (unsubscribed)" : ""}</dd>
          {d.user.deletedAt && <><dt>Deleted</dt><dd>{date(d.user.deletedAt)}</dd></>}</dl>
        {live && <div className="admin-actions"><h3>Actions</h3>
          <button className="btn" onClick={() => showForm({ title: `Add bonus credits for ${d.user.email}`, ok: "Add credits",
            message: "Added to this month's allowance on their " + live.packageName + " plan; they expire at the next renewal, like other credits.",
            fields: [{ name: "credits", label: "Credits", options: [["100", "100 (≈ ₹10)"], ["500", "500 (≈ ₹50)"], ["1000", "1,000 (≈ ₹100)"], ["5000", "5,000 (≈ ₹500)"], ["10000", "10,000 (≈ ₹1,000)"], ["50000", "50,000 (≈ ₹5,000)"]] }, REASON],
            run: async v => { await act("bonus", { userId: id, credits: +v.credits, reason: v.reason }); return `Added ${n(+v.credits)} credits`; }, done: reload })}>Add bonus credits</button>
          {!live.cancelAtEnd && <button className="btn" onClick={() => showForm({ title: "Cancel at the end of the month?", ok: "Cancel at month end",
            message: `${d.user.email}'s ${live.packageName} plan stops renewing and keeps working until the month they paid for ends.`, fields: [REASON],
            run: async v => { await act("cancel", { subscriptionId: live._id, reason: v.reason }); return "Plan will end at the end of the month"; }, done: reload })}>Cancel at month end</button>}
          <button className="btn danger" onClick={() => showForm({ title: "Cancel this plan now?", ok: "Cancel now", danger: true,
            message: "The plan stops immediately and they can't chat with cloud models any more. The rest of the month is NOT refunded — refund a payment below if you want to.", fields: [REASON],
            run: async v => { await act("cancel-now", { subscriptionId: live._id, reason: v.reason }); return "Plan cancelled"; }, done: reload })}>Cancel now</button></div>}
        <h3>Subscriptions</h3>{d.subscriptions.length ? <table className="admin-table"><tbody>{d.subscriptions.map(s => <tr key={s._id}><td>{s.packageName}</td><td>{s.status}{s.cancelAtEnd ? " (cancelling)" : ""}</td><td>{date(s.createdAt)}</td><td>{s.monthsPaid} mo</td><td className="mono">{s._id}</td>
          <td><button className="btn admin-mini" onClick={() => showForm({ title: "Sync this subscription with Razorpay?", ok: "Sync", fields: [REASON],
            message: "Records any renewal Razorpay charged but we never heard about, and takes Razorpay's status (cancelled or failed there → switched off here).",
            run: async v => { const r = await act("sync", { subscriptionId: s._id, reason: v.reason }) as { razorpay: string; to: { status: string; periodsPaid: number }; newPayments: number };
              return `Razorpay: ${r.razorpay} · now ${r.to.status}, ${r.to.periodsPaid} mo paid${r.newPayments ? ` · ${r.newPayments} missed payment(s) recorded` : ""}`; }, done: reload })}>Sync</button></td></tr>)}</tbody></table> : <p className="admin-muted">None</p>}
        <h3>Payments</h3>{d.payments.length ? <table className="admin-table"><tbody>{d.payments.map(p => <tr key={p._id}><td>{date(p.paidAt)}</td><td>{p.kind}</td><td>{SYM[p.currency] || p.currency}{p.amount}{p.refunded && <small>refunded {SYM[p.currency] || ""}{p.refunded.amount}</small>}</td><td className="mono">{p._id}</td>
            <td>{refundLeft(p) > 0 && <button className="btn admin-mini" onClick={() => showForm(refundForm(p, reload))}>Refund</button>}</td></tr>)}</tbody></table> : <p className="admin-muted">None</p>}
      </>}</div></div>;
}

/* ---------- Subscriptions ---------- */
function Subscriptions() {
  const [filter, setFilter] = useState("all"), [page, setPage] = useState(1), [again, setAgain] = useState(0);
  const { data, err } = useData<PageOf<SubRowView>>(`subscriptions?filter=${filter}&page=${page}`, again);
  const syncAll = () => showForm({ title: "Sync every subscription with Razorpay?", ok: "Sync all",
    message: "Checks each subscription at Razorpay: records renewals whose webhook never arrived (with that month's credits) and takes Razorpay's status — a plan cancelled or failed there is switched off here too.", fields: [REASON],
    run: async v => { const r = await act("sync", { reason: v.reason }) as { checked: number; failed: number; changed: { subscriptionId: string }[] };
      return `Checked ${n(r.checked)} · ${n(r.changed.length)} updated${r.failed ? ` · ${n(r.failed)} failed (see server log)` : ""}`; }, done: () => setAgain(a => a + 1) });
  return <>
    <Chips value={filter} set={v => { setFilter(v); setPage(1); }} options={[["all", "All"], ["active", "Renewing"], ["cancelling", "Cancelling"], ["ending", "Ending soon"], ["halted", "Payment failed"], ["cancelled", "Cancelled"], ["completed", "Finished"], ["created", "Abandoned checkout"]]} />
    {!data ? <Loading err={err} /> : <div className="admin-card admin-table-wrap"><div className="admin-bar"><p className="admin-muted">{n(data.total)} subscriptions</p><span style={{ flex: 1 }} /><button className="btn admin-mini" onClick={syncAll}>Sync with Razorpay</button></div>
      <table className="admin-table"><thead><tr><th>Customer</th><th>Plan</th><th>Price</th><th>Status</th><th>Months paid</th><th>Started</th><th>Ends</th><th>ID</th></tr></thead>
        <tbody>{data.rows.map(s => <tr key={s._id}><td>{s.email}<small>{s.phone}</small></td><td>{s.packageName}</td><td>{SYM[s.currency] || s.currency}{s.price}</td>
          <td>{s.status}{s.cancelAtEnd ? " · cancelling" : ""}</td><td>{s.monthsPaid}</td><td>{date(s.activatedAt || s.createdAt)}</td><td>{date(s.endsAt || s.endedAt)}</td><td className="mono">{s._id}</td></tr>)}</tbody></table>
      <Pager page={data.page} pages={data.pages} set={setPage} /></div>}
  </>;
}

/* ---------- Payments ---------- */
function Payments() {
  const [kind, setKind] = useState("all"), [from, setFrom] = useState(""), [to, setTo] = useState(""), [page, setPage] = useState(1), [again, setAgain] = useState(0);
  const { data, err } = useData<PageOf<PaymentView> & { totals: Money }>(`payments?kind=${kind}&from=${from}&to=${to}&page=${page}`, again);
  return <>
    <div className="admin-bar"><label>From <input type="date" value={from} onChange={e => { setFrom(e.target.value); setPage(1); }} /></label>
      <label>To <input type="date" value={to} onChange={e => { setTo(e.target.value); setPage(1); }} /></label>
      <a className="btn" href="/api/admin/export?type=payments">Export CSV</a></div>
    <Chips value={kind} set={v => { setKind(v); setPage(1); }} options={[["all", "All"], ["first", "First payments"], ["renewal", "Renewals"], ["topup", "Top-ups"]]} />
    {!data ? <Loading err={err} /> : <div className="admin-card admin-table-wrap"><p className="admin-muted">{n(data.total)} payments · total {money(data.totals)} (net of refunds)</p>
      <table className="admin-table"><thead><tr><th>Date</th><th>Customer</th><th>Type</th><th>Plan</th><th>Amount</th><th>Payment ID</th><th></th></tr></thead>
        <tbody>{data.rows.map(p => <tr key={p._id}><td>{dateTime(p.paidAt)}</td><td>{p.email}</td><td>{p.kind}{p.credits ? ` · ${n(p.credits)} credits` : ""}</td><td>{p.packageId}</td><td>{SYM[p.currency] || p.currency}{p.amount}{p.refunded && <small>refunded {SYM[p.currency] || ""}{p.refunded.amount}</small>}</td><td className="mono">{p._id}</td>
          <td>{refundLeft(p) > 0 && <button className="btn admin-mini" onClick={() => showForm(refundForm(p, () => setAgain(x => x + 1)))}>Refund</button>}</td></tr>)}</tbody></table>
      <Pager page={data.page} pages={data.pages} set={setPage} /></div>}
  </>;
}

/* ---------- Costs & usage ---------- */
interface UsageRow { subscriptionId: string; userId?: string; email: string; packageName: string; usedUsd: number; allowanceUsd: number; pct: number; sinceStart: boolean }
interface CostsData {
  available: boolean; aiSpendThisMonthUsd: number; payingCustomers: number; avgSpendPerCustomerUsd: number; openRouterBalanceUsd: number | null;
  byPlan: Record<string, { customers: number; spendUsd: number; avgSpendUsd: number; avgPct: number }>; revenueThisMonth: Money;
  heaviest: UsageRow[]; videos: { count: number; costUsd: number }; topupCreditsSoldThisMonth: number; partial: boolean;
}
const usd = (x: number) => `$${x < 1 ? x.toFixed(4).replace(/0+$/, "").replace(/\.$/, "") : x.toFixed(2)}`;
function Costs() {
  const { data: d, err } = useData<CostsData>("costs");
  const [open, setOpen] = useState<string | null>(null);
  if (!d) return <Loading err={err} />;
  const bal = d.openRouterBalanceUsd;
  return <>
    {!d.available && <p className="admin-err">Couldn't read usage from OpenRouter right now — the figures below that need it are empty. Try again in a minute.</p>}
    <section className="admin-stats">
      <Stat label="AI spend this month" value={usd(d.aiSpendThisMonthUsd)} sub={`${n(d.payingCustomers)} paying customers`} />
      <Stat label="Revenue this month (net)" value={money(d.revenueThisMonth)} sub="per currency, no conversion" />
      <Stat label="Avg AI cost per customer" value={usd(d.avgSpendPerCustomerUsd)} sub="this month" />
      <Stat label="OpenRouter balance" value={bal == null ? "—" : `$${bal.toFixed(2)}`} sub={bal != null && bal < 5 ? "Low — top up at openrouter.ai" : "Shared by every plan"} warn={bal != null && bal < 5} />
      <Stat label="Videos made" value={n(d.videos.count)} sub={`${usd(d.videos.costUsd)} spent on video`} />
      <Stat label="Top-up credits sold" value={n(d.topupCreditsSoldThisMonth)} sub="this month" />
    </section>
    <section className="admin-grid">
      <div className="admin-card"><h3>By plan (this month)</h3>{Object.keys(d.byPlan).length ? <table className="admin-table"><thead><tr><th>Plan</th><th>Customers</th><th>AI spend</th><th>Avg / customer</th><th>Avg allowance used</th></tr></thead>
        <tbody>{Object.entries(d.byPlan).map(([plan, b]) => <tr key={plan}><td>{plan}</td><td>{n(b.customers)}</td><td>{usd(b.spendUsd)}</td><td>{usd(b.avgSpendUsd)}</td><td>{b.avgPct}%</td></tr>)}</tbody></table> : <p className="admin-muted">No active plans.</p>}</div>
    </section>
    <section className="admin-card admin-table-wrap"><h3>Heaviest users this month</h3>
      {d.heaviest.length ? <table className="admin-table admin-users"><thead><tr><th>Customer</th><th>Plan</th><th>Used</th><th>Of allowance</th><th></th></tr></thead>
        <tbody>{d.heaviest.map(r => <tr key={r.subscriptionId} onClick={() => r.userId && setOpen(r.userId)}><td>{r.email}</td><td>{r.packageName}</td><td>{usd(r.usedUsd)}{r.sinceStart ? <small>since plan start</small> : null}</td>
          <td><div className="admin-meter"><i className={r.pct >= 80 ? "hot" : ""} style={{ width: `${Math.min(100, r.pct)}%` }} /></div></td><td>{r.pct}%</td></tr>)}</tbody></table> : <p className="admin-muted">No usage yet.</p>}
      {d.partial && <p className="admin-muted">“since plan start”: plans bought before usage tracking count from their start until their next renewal.</p>}</section>
    {open && <UserDrawer id={open} close={() => setOpen(null)} />}
  </>;
}

/* ---------- Growth ---------- */
interface GrowthData {
  funnel: { signedUp: number; bought: number; renewed: number; stillPaying: number; boughtPct: number; renewedPct: number; stillPayingPct: number };
  signIn: { google: number; email: number };
  referrals: { email: string; friends: number; friendsPaid: number; creditsEarned: number }[];
  reminders: { reminded: number; one: number; two: number; threePlus: number; boughtAfter: number; unsubscribed: number; unsubscribePct: number };
  cohorts: { week: string; signedUp: number; paidPct: number }[];
}
function Growth() {
  const { data: d, err } = useData<GrowthData>("growth");
  if (!d) return <Loading err={err} />;
  const f = d.funnel, steps: [string, number, string][] = [["Signed up", f.signedUp, ""], ["Bought a plan", f.bought, `${f.boughtPct}% of sign-ups`], ["Renewed at least once", f.renewed, `${f.renewedPct}% of buyers`], ["Still paying", f.stillPaying, `${f.stillPayingPct}% of buyers`]];
  const top = Math.max(1, f.signedUp);
  return <>
    <section className="admin-card"><h3>Funnel</h3>{steps.map(([label, v, note]) => <div className="admin-bar-row" key={label}><span>{label}</span><i style={{ width: `${Math.max(2, (v / top) * 100)}%` }} /><b>{n(v)}</b>{note && <small className="admin-muted" style={{ gridColumn: "2 / 4" }}>{note}</small>}</div>)}</section>
    <section className="admin-grid">
      <div className="admin-card"><h3>Sign-in method</h3><dl><dt>Google</dt><dd>{n(d.signIn.google)}</dd><dt>Email code</dt><dd>{n(d.signIn.email)}</dd></dl></div>
      <div className="admin-card"><h3>Plan reminder emails</h3><dl>
        <dt>People reminded</dt><dd>{n(d.reminders.reminded)}</dd><dt>Got 1 / 2 / 3+</dt><dd>{n(d.reminders.one)} / {n(d.reminders.two)} / {n(d.reminders.threePlus)}</dd>
        <dt>Bought after a reminder</dt><dd>{n(d.reminders.boughtAfter)}</dd><dt>Unsubscribed</dt><dd>{n(d.reminders.unsubscribed)} ({d.reminders.unsubscribePct}%)</dd></dl></div>
    </section>
    <section className="admin-card admin-table-wrap"><h3>Top inviters</h3>{d.referrals.length ? <table className="admin-table"><thead><tr><th>Inviter</th><th>Friends joined</th><th>Friends who paid</th><th>Credits earned</th></tr></thead>
      <tbody>{d.referrals.map(r => <tr key={r.email}><td>{r.email}</td><td>{n(r.friends)}</td><td>{n(r.friendsPaid)}</td><td>{n(r.creditsEarned)}</td></tr>)}</tbody></table> : <p className="admin-muted">No invites yet.</p>}</section>
    <section className="admin-card admin-table-wrap"><h3>Sign-ups by week → share who paid</h3><table className="admin-table"><thead><tr><th>Week of</th><th>Signed up</th><th>Went on to pay</th></tr></thead>
      <tbody>{[...d.cohorts].reverse().map(c => <tr key={c.week}><td>{date(c.week)}</td><td>{n(c.signedUp)}</td><td>{c.signedUp ? `${c.paidPct}%` : "—"}</td></tr>)}</tbody></table></section>
  </>;
}
