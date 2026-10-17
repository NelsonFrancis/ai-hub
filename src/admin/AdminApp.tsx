/* perri.in/admin — read-only admin panel. Access is checked on the server for every request (server/admin.ts):
   a normal Perri sign-in, an email listed in ADMIN_EMAILS, and a sign-in within the last 12 hours. */
import { useEffect, useState, type ReactNode } from "react";
import { useStore, ui, emit, store, kvGet } from "../lib/state";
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
const TABS = [["overview", "Overview"], ["users", "Users"], ["subscriptions", "Subscriptions"], ["payments", "Payments"]] as const;
type Tab = typeof TABS[number][0];

export default function AdminApp() {
  const { ui: u } = useStore();
  const [gate, setGate] = useState<Gate>("loading"), [msg, setMsg] = useState(""), [me, setMe] = useState("");
  const [tab, setTab] = useState<Tab>(() => (TABS.some(t => t[0] === location.hash.slice(1)) ? location.hash.slice(1) as Tab : "overview"));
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
        <main className="admin-main">{tab === "overview" ? <Overview /> : tab === "users" ? <Users /> : tab === "subscriptions" ? <Subscriptions /> : <Payments />}</main>
      </> : <main className="admin-main"><div className="admin-gate">
        {gate === "loading" && <p>Checking access…</p>}
        {gate === "signin" && <><h1>Admin panel</h1><p>Sign in with an admin account to continue.</p><button className="btn primary" onClick={signIn}>Sign in</button></>}
        {gate === "reauth" && <><h1>Sign in again</h1><p>{msg}</p><button className="btn primary" onClick={signInAgain}>Sign in again</button></>}
        {gate === "denied" && <><h1>No access</h1><p>{msg} You're signed in as {u.account.user?.email}.</p><a className="btn" href="/">Back to Perri</a></>}
        {gate === "error" && <><h1>Couldn't load</h1><p>{msg || "Please try again."}</p><button className="btn" onClick={() => location.reload()}>Retry</button></>}
      </div></main>}
      <LoginDialog /><Toast />
    </div>);
}

/* ---------- shared pieces ---------- */
function useData<T>(path: string) {
  const [data, setData] = useState<T | null>(null), [err, setErr] = useState("");
  useEffect(() => { let live = true; setErr(""); get<T>(path).then(d => live && setData(d), (e: Error) => live && setErr(e.message)); return () => { live = false; }; }, [path]);
  return { data, err };
}
const Stat = ({ label, value, sub, warn }: { label: string; value: ReactNode; sub?: ReactNode; warn?: boolean }) =>
  <div className={`admin-stat ${warn ? "warn" : ""}`}><span>{label}</span><b>{value}</b>{sub && <small>{sub}</small>}</div>;
const Loading = ({ err }: { err?: string }) => <p className="admin-muted">{err || "Loading…"}</p>;
function Bars({ points, label }: { points: { x: string; y: number }[]; label: string }) {
  const max = Math.max(1, ...points.map(p => p.y)), W = 560, H = 140, bw = W / points.length;
  return <figure className="admin-chart"><figcaption>{label}</figcaption>
    <svg viewBox={`0 0 ${W} ${H + 22}`} role="img" aria-label={label}>
      {points.map((p, k) => { const h = Math.round((p.y / max) * H); return <g key={p.x}>
        <rect x={k * bw + 4} y={H - h} width={bw - 8} height={Math.max(h, 1)} rx="3"><title>{`${p.x}: ${n(p.y)}`}</title></rect>
        {(k % 2 === 0 || points.length <= 6) && <text x={k * bw + bw / 2} y={H + 16} textAnchor="middle">{p.x}</text>}</g>; })}
    </svg></figure>;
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
  revenue: { thisMonth: Money; lastMonth: Money; allTime: Money; byKind: { first: Money; renewal: Money; topup: Money } };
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
      <Stat label="Revenue this month" value={money(d.revenue.thisMonth)} sub={`Last month ${money(d.revenue.lastMonth)}`} />
      <Stat label="OpenRouter balance" value={bal == null ? "—" : `$${bal.toFixed(2)}`} sub={bal != null && bal < 5 ? "Low — top up at openrouter.ai" : "Shared by every plan"} warn={bal != null && bal < 5} />
    </section>
    <section className="admin-card admin-charts">
      <Bars label="Sign-ups per week" points={d.signupsWeekly.map(w => ({ x: w.week.slice(5), y: w.count }))} />
      <Bars label="Revenue per month (INR)" points={d.revenueMonthly.map(m => ({ x: m.month.slice(2), y: inr(m.byCurrency) }))} />
    </section>
    <section className="admin-grid">
      <div className="admin-card"><h3>Revenue by type (all time)</h3><dl>
        <dt>First payments</dt><dd>{money(d.revenue.byKind.first)}</dd><dt>Renewals</dt><dd>{money(d.revenue.byKind.renewal)}</dd>
        <dt>Top-ups</dt><dd>{money(d.revenue.byKind.topup)}</dd><dt>All time</dt><dd><b>{money(d.revenue.allTime)}</b></dd></dl></div>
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
    <Chips value={filter} set={v => { setFilter(v); setPage(1); }} options={[["all", "All"], ["paying", "Paying"], ["free", "Never bought"], ["ended", "Plan ended"], ["unsubscribed", "Unsubscribed"], ["deleted", "Deleted"]]} />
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
interface PaymentView { _id: string; subscriptionId: string; email: string; packageId: string; amount: number; currency: string; kind: string; paidAt: string; credits?: number }
function UserDrawer({ id, close }: { id: string; close: () => void }) {
  const { data: d, err } = useData<{ user: UserView; subscriptions: SubRowView[]; payments: PaymentView[]; usage: { usedCredits: number; limitCredits: number | null; disabled: boolean } | null }>(`users/${encodeURIComponent(id)}`);
  return <div className="admin-drawer" role="dialog" aria-label="User details" onClick={e => { if (e.target === e.currentTarget) close(); }}>
    <div className="admin-panel"><button className="btn admin-close" onClick={close}>Close</button>
      {!d ? <Loading err={err} /> : <>
        <h2>{d.user.name || d.user.email}</h2><p className="admin-muted">{d.user.email}{d.user.phone ? ` · ${d.user.phone}` : ""}</p>
        <dl><dt>Signed up</dt><dd>{date(d.user.createdAt)}</dd><dt>Last sign-in</dt><dd>{dateTime(d.user.lastLoginAt)} ({d.user.lastSignIn || "—"})</dd>
          <dt>Plan</dt><dd>{planText(d.user.plan)}{d.user.plan ? ` · ${SYM[d.user.plan.currency] || ""}${d.user.plan.price}/mo · ${d.user.plan.monthsPaid} months paid` : ""}</dd>
          <dt>Credits this month</dt><dd>{d.usage ? `${n(d.usage.usedCredits)} used of ${n(d.usage.limitCredits)}${d.usage.disabled ? " (key disabled)" : ""}` : "—"}</dd>
          <dt>Invited by</dt><dd>{d.user.referredBy || "—"}</dd><dt>Earned by inviting</dt><dd>{n(d.user.referralEarned)} credits</dd>
          <dt>Videos made</dt><dd>{n(d.user.videos?.count || 0)}</dd><dt>Plan reminders sent</dt><dd>{n(d.user.reminders)}{d.user.unsubscribed ? " (unsubscribed)" : ""}</dd>
          {d.user.deletedAt && <><dt>Deleted</dt><dd>{date(d.user.deletedAt)}</dd></>}</dl>
        <h3>Subscriptions</h3>{d.subscriptions.length ? <table className="admin-table"><tbody>{d.subscriptions.map(s => <tr key={s._id}><td>{s.packageName}</td><td>{s.status}{s.cancelAtEnd ? " (cancelling)" : ""}</td><td>{date(s.createdAt)}</td><td>{s.monthsPaid} mo</td><td className="mono">{s._id}</td></tr>)}</tbody></table> : <p className="admin-muted">None</p>}
        <h3>Payments</h3>{d.payments.length ? <table className="admin-table"><tbody>{d.payments.map(p => <tr key={p._id}><td>{date(p.paidAt)}</td><td>{p.kind}</td><td>{SYM[p.currency] || p.currency}{p.amount}</td><td className="mono">{p._id}</td></tr>)}</tbody></table> : <p className="admin-muted">None</p>}
      </>}</div></div>;
}

/* ---------- Subscriptions ---------- */
function Subscriptions() {
  const [filter, setFilter] = useState("all"), [page, setPage] = useState(1);
  const { data, err } = useData<PageOf<SubRowView>>(`subscriptions?filter=${filter}&page=${page}`);
  return <>
    <Chips value={filter} set={v => { setFilter(v); setPage(1); }} options={[["all", "All"], ["active", "Renewing"], ["cancelling", "Cancelling"], ["ending", "Ending soon"], ["halted", "Payment failed"], ["cancelled", "Cancelled"], ["completed", "Finished"], ["created", "Abandoned checkout"]]} />
    {!data ? <Loading err={err} /> : <div className="admin-card admin-table-wrap"><p className="admin-muted">{n(data.total)} subscriptions</p>
      <table className="admin-table"><thead><tr><th>Customer</th><th>Plan</th><th>Price</th><th>Status</th><th>Months paid</th><th>Started</th><th>Ends</th><th>ID</th></tr></thead>
        <tbody>{data.rows.map(s => <tr key={s._id}><td>{s.email}<small>{s.phone}</small></td><td>{s.packageName}</td><td>{SYM[s.currency] || s.currency}{s.price}</td>
          <td>{s.status}{s.cancelAtEnd ? " · cancelling" : ""}</td><td>{s.monthsPaid}</td><td>{date(s.activatedAt || s.createdAt)}</td><td>{date(s.endsAt || s.endedAt)}</td><td className="mono">{s._id}</td></tr>)}</tbody></table>
      <Pager page={data.page} pages={data.pages} set={setPage} /></div>}
  </>;
}

/* ---------- Payments ---------- */
function Payments() {
  const [kind, setKind] = useState("all"), [from, setFrom] = useState(""), [to, setTo] = useState(""), [page, setPage] = useState(1);
  const { data, err } = useData<PageOf<PaymentView> & { totals: Money }>(`payments?kind=${kind}&from=${from}&to=${to}&page=${page}`);
  return <>
    <div className="admin-bar"><label>From <input type="date" value={from} onChange={e => { setFrom(e.target.value); setPage(1); }} /></label>
      <label>To <input type="date" value={to} onChange={e => { setTo(e.target.value); setPage(1); }} /></label>
      <a className="btn" href="/api/admin/export?type=payments">Export CSV</a></div>
    <Chips value={kind} set={v => { setKind(v); setPage(1); }} options={[["all", "All"], ["first", "First payments"], ["renewal", "Renewals"], ["topup", "Top-ups"]]} />
    {!data ? <Loading err={err} /> : <div className="admin-card admin-table-wrap"><p className="admin-muted">{n(data.total)} payments · total {money(data.totals)}</p>
      <table className="admin-table"><thead><tr><th>Date</th><th>Customer</th><th>Type</th><th>Plan</th><th>Amount</th><th>Payment ID</th></tr></thead>
        <tbody>{data.rows.map(p => <tr key={p._id}><td>{dateTime(p.paidAt)}</td><td>{p.email}</td><td>{p.kind}{p.credits ? ` · ${n(p.credits)} credits` : ""}</td><td>{p.packageId}</td><td>{SYM[p.currency] || p.currency}{p.amount}</td><td className="mono">{p._id}</td></tr>)}</tbody></table>
      <Pager page={data.page} pages={data.pages} set={setPage} /></div>}
  </>;
}
