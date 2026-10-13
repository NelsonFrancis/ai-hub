/* Signing in (Google or emailed code), signing out and deleting the account. Optional: the app works without it.
   Signing in syncs chats across devices and brings the user's plan to every device. */
import { store, ui, emit, save, toast, type AccountUser } from "./state";
import { api, applyPlan, hosted, type ActivateResult } from "./billing";
import { startSync, stopSync } from "./sync";
import { send, goView } from "./actions";

interface Me { user: AccountUser | null; plan: ActivateResult | null }

function signedIn(r: Me, fresh: boolean) {
  const was = ui.account.user?.id;
  ui.account = { user: r.user, checked: true };
  if (!r.user) { if (was) stopSync(); emit(); return; }
  if (r.plan) applyPlan(r.plan, fresh ? `Signed in — your ${r.plan.packageName} plan is ready on this device.` : undefined);
  if (was !== r.user.id) startSync(r.user.id);
  emit();
}

/** At start-up: is there a session cookie for this browser? */
export async function loadAccount() {
  if (!hosted()) { ui.account = { user: null, checked: true }; emit(); return; }
  try { signedIn(await api<Me>("/api/auth/me"), false); }
  catch { ui.account = { ...ui.account, checked: true }; emit(); } // offline: try again next start
}

function afterLogin(r: Me) {
  const { then, resume } = ui.dlg.login || {}; ui.dlg.login = undefined;
  signedIn(r, true);
  const active = store.S.plan?.status === "active";
  if (resume === "send") { // they were sending a message when we asked them to sign in
    if (active) { send(); return; } // their plan came with the account: send it now
    goView("plans"); toast("Signed in. Pick a plan to start chatting — your message is saved."); return;
  }
  if (!r.plan) toast(`Signed in as ${r.user?.email}. Your chats will sync across devices.`);
  if (then && !(active && store.S.plan?.packageId === then)) ui.dlg.buy = { packageId: then }; // continue the purchase they started
  emit();
}

/** Show a sign-in problem inside the sign-in window (a toast would be hidden behind it). */
function loginError(e: unknown) {
  const msg = e instanceof TypeError ? "Can't reach Perri right now. Check your connection and try again." : (e as Error).message;
  if (ui.dlg.login) { ui.dlg.login = { ...ui.dlg.login, error: msg }; emit(); } else toast(msg);
}
export function clearLoginError() { if (ui.dlg.login?.error) { ui.dlg.login = { ...ui.dlg.login, error: undefined }; emit(); } }

export async function emailStart(email: string) {
  clearLoginError();
  try { await api("/api/auth/email/start", { email }); return true; } catch (e) { loginError(e); return false; }
}
export async function emailVerify(email: string, code: string) {
  clearLoginError();
  try { afterLogin(await api<Me>("/api/auth/email/verify", { email, code })); return true; } catch (e) { loginError(e); return false; }
}
async function googleCredential(credential: string) {
  clearLoginError();
  try { afterLogin(await api<Me>("/api/auth/google", { credential })); } catch (e) { loginError(e); }
}

/* ---------- Google Identity Services (loaded only when the sign-in window opens) ---------- */
interface Gsi { initialize(o: Record<string, unknown>): void; renderButton(el: HTMLElement, o: Record<string, unknown>): void; disableAutoSelect(): void }
let gsiLoading: Promise<Gsi> | null = null;
function loadGsi(): Promise<Gsi> {
  const w = window as unknown as { google?: { accounts?: { id?: Gsi } } };
  if (w.google?.accounts?.id) return Promise.resolve(w.google.accounts.id);
  gsiLoading ||= new Promise((res, rej) => {
    const s = document.createElement("script"); s.src = "https://accounts.google.com/gsi/client"; s.async = true;
    s.onload = () => (w.google?.accounts?.id ? res(w.google.accounts.id) : rej(new Error("Google sign-in failed to load")));
    s.onerror = () => { gsiLoading = null; rej(new Error("Couldn't load Google sign-in. Check your connection.")); };
    document.head.appendChild(s);
  });
  return gsiLoading;
}
export async function renderGoogleButton(el: HTMLElement, clientId: string) {
  try {
    const gsi = await loadGsi();
    gsi.initialize({ client_id: clientId, callback: (r: { credential?: string }) => { if (r.credential) googleCredential(r.credential); }, ux_mode: "popup", context: "signin" });
    const dark = document.documentElement.dataset.theme === "dark";
    gsi.renderButton(el, { type: "standard", theme: dark ? "filled_black" : "outline", size: "large", text: "continue_with", shape: "pill", width: Math.min(360, el.clientWidth || 320) });
  } catch (e) { el.textContent = (e as Error).message; }
}

/* ---------- signing out & deleting ---------- */
function forgetOnDevice() {
  stopSync();
  if (store.S.plan) { store.S.plan = null; store.S.apiKey = ""; ui.credits = null; } // the plan belongs to the account
  ui.account = { user: null, checked: true }; ui.dlg.account = undefined;
  (window as unknown as { google?: { accounts?: { id?: Gsi } } }).google?.accounts?.id?.disableAutoSelect();
  save(); emit();
}
export async function logoutAccount() {
  if (!confirm("Sign out? Your chats stay in this browser; they stop syncing until you sign in again.")) return;
  try { await api("/api/auth/logout", {}); } catch { /* the session is forgotten here either way */ }
  forgetOnDevice(); toast("Signed out");
}
export async function deleteAccount() {
  const email = ui.account.user?.email; if (!email) return;
  const typed = prompt(`This permanently deletes your Perri account and every chat, memory and bot synced to it. Chats in this browser stay.\n\nType your email (${email}) to confirm:`);
  if (typed == null) return;
  if (typed.trim().toLowerCase() !== email) { toast("The email didn't match — nothing was deleted"); return; }
  try { await api("/api/account", {}, "DELETE"); forgetOnDevice(); toast("Your account and synced data were deleted"); }
  catch (e) { toast((e as Error).message); }
}
