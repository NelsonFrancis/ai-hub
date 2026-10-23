/* Signing in (Google or emailed code), signing out and deleting the account. Optional: the app works without it.
   Signing in syncs chats across devices and brings the user's plan to every device. */
import { store, ui, emit, save, toast, type AccountUser } from "./state";
import { api, applyPlan, hosted, onServerBack, isComingSoon, type ActivateResult } from "./billing";
import { startSync, stopSync, flushSync } from "./sync";
import { send, goView, clearLocalData } from "./actions";
import { wasSignedIn, rememberSignedIn } from "./gate";
import { applyTrial, clearTrial, type TrialInfo } from "./trial";
import { ask, confirmAsk } from "./ask";

interface Me { user: AccountUser | null; plan: ActivateResult | null; trial?: TrialInfo }

function signedIn(r: Me, fresh: boolean) {
  const was = ui.account.user?.id;
  ui.account = { user: r.user, checked: true, confirmed: true };
  if (!r.user) { // signed out (or the session ran out): the chat is for signed-in people only
    if (was) stopSync();
    if (was || wasSignedIn()) { rememberSignedIn(false); if (store.S.plan) { store.S.plan = null; store.S.apiKey = ""; ui.credits = null; } clearTrial(); void clearLocalData(); }
    emit(); return;
  }
  rememberSignedIn(true);
  if (!fresh && ui.dlg.login && !ui.dlg.login.then && !ui.dlg.login.resume) ui.dlg.login = undefined; // already signed in: no need to ask
  if (r.plan) applyPlan(r.plan, fresh ? `Signed in — your ${r.plan.packageName} plan is ready on this device.` : undefined);
  void applyTrial(r.plan ? null : r.trial, fresh);
  if (was !== r.user.id) startSync(r.user.id);
  emit();
}

/** At start-up: is there a session cookie for this browser? */
export async function loadAccount() {
  if (!hosted()) { ui.account = { user: null, checked: true }; emit(); return; }
  try { signedIn(await api<Me>("/api/auth/me"), false); }
  catch { ui.account = { ...ui.account, checked: true }; emit(); onServerBack(loadAccount); } // server unreachable: check again once it answers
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
  // they came to buy a plan: show Plans & credits, with that plan's checkout on top (unless the account already has a plan)
  if (then) { goView("plans"); if (!isComingSoon(then) && !(active && !store.S.plan?.cancelAtEnd)) ui.dlg.buy = { packageId: then }; }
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
/* ---------- referral code from an invite link (perri.in/?ref=CODE), kept 30 days ---------- */
const REF_KEY = "perri_ref", REF_DAYS = 30;
export function rememberRef(code: string) { try { localStorage.setItem(REF_KEY, JSON.stringify({ code, at: Date.now() })); } catch { /* storage blocked */ } }
export function savedRef(): string | undefined {
  try { const r = JSON.parse(localStorage.getItem(REF_KEY) || "null") as { code: string; at: number } | null; return r && Date.now() - r.at < REF_DAYS * 86400_000 ? r.code : undefined; } catch { return undefined; }
}
/** Sent once with the sign-in that follows; the server only counts it for a brand-new account. */
function forgetRef() { try { localStorage.removeItem(REF_KEY); } catch { /* storage blocked */ } }

/** Invite friends: the person's link and how it's going. */
export interface ReferralStatus { code: string; link: string; credits: number; joined: number; bought: number; earned: number; banked: number }
export const loadReferral = () => api<ReferralStatus>("/api/referral");

export async function emailVerify(email: string, code: string) {
  clearLoginError();
  try { afterLogin(await api<Me>("/api/auth/email/verify", { email, code, ref: savedRef() })); forgetRef(); return true; } catch (e) { loginError(e); return false; }
}
async function googleCredential(credential: string) {
  clearLoginError();
  try { afterLogin(await api<Me>("/api/auth/google", { credential, ref: savedRef() })); forgetRef(); } catch (e) { loginError(e); }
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
    // always Google's white button: the dark one blends into the dark sign-in window and doesn't read as a button
    gsi.renderButton(el, { type: "standard", theme: "outline", size: "large", text: "continue_with", shape: "pill", width: Math.min(360, el.clientWidth || 320) });
  } catch (e) { el.textContent = (e as Error).message; }
}

/* ---------- Facebook Login (its SDK loads when the sign-in window shows the button) ---------- */
interface FbLogin { authResponse?: { accessToken?: string } | null }
interface FbSdk { init(o: Record<string, unknown>): void; login(cb: (r: FbLogin) => void, o: { scope: string }): void }
let fb: FbSdk | null = null, fbLoading: Promise<FbSdk> | null = null;
/** Load and set up the SDK ahead of the click, so FB.login can open its popup straight from the click (browsers block it otherwise). */
export function preloadFacebook(appId: string) {
  const w = window as unknown as { FB?: FbSdk; fbAsyncInit?: () => void };
  fbLoading ||= new Promise<FbSdk>((res, rej) => {
    w.fbAsyncInit = () => { w.FB!.init({ appId, version: "v21.0", cookie: false, xfbml: false }); fb = w.FB!; res(fb); };
    const s = document.createElement("script"); s.src = "https://connect.facebook.net/en_US/sdk.js"; s.async = true; s.crossOrigin = "anonymous";
    s.onerror = () => { fbLoading = null; rej(new Error("Couldn't load Facebook sign-in. Check your connection.")); };
    document.head.appendChild(s);
  });
  fbLoading.catch(() => undefined);
}
export function facebookSignIn(appId: string) {
  clearLoginError();
  if (!fb) { preloadFacebook(appId); loginError(new Error("Facebook sign-in is still loading — please try again in a second.")); return; }
  fb.login(r => {
    const token = r.authResponse?.accessToken; if (!token) return; // closed the window or said no
    api<Me>("/api/auth/facebook", { accessToken: token, ref: savedRef() }).then(m => { afterLogin(m); forgetRef(); }, loginError);
  }, { scope: "public_profile,email" });
}

/* ---------- signing out & deleting ---------- */
function forgetOnDevice() {
  stopSync();
  if (store.S.plan) { store.S.plan = null; store.S.apiKey = ""; ui.credits = null; } // the plan belongs to the account
  ui.account = { user: null, checked: true, confirmed: true }; ui.dlg.account = undefined; ui.dlg.settings = undefined;
  rememberSignedIn(false); clearTrial();
  (window as unknown as { google?: { accounts?: { id?: Gsi } } }).google?.accounts?.id?.disableAutoSelect();
  save(); emit();
}
export async function logoutAccount() {
  if (!(await confirmAsk({ title: "Sign out?", message: "Your chats are saved to your account and will be here when you sign in again.", ok: "Sign out" }))) return;
  if (!(await flushSync()) && !(await confirmAsk({ title: "Some changes haven't synced", danger: true, ok: "Sign out anyway",
    message: "Your latest changes couldn't be saved to your account (check your connection). Signing out now removes them from this browser." }))) return;
  try { await api("/api/auth/logout", {}); } catch { /* the session is forgotten here either way */ }
  forgetOnDevice(); await clearLocalData(); toast("Signed out");
}
export async function deleteAccount() {
  const email = ui.account.user?.email; if (!email) return;
  const typed = await ask({ title: "Delete your account?", danger: true, ok: "Delete account",
    message: "This deletes your Perri sign-in and every chat and setting synced to it, and signs you out of this browser. It can't be undone.",
    input: { label: `Type your email (${email}) to confirm`, mustEqual: email } });
  if (typed == null) return;
  try { await api("/api/account", {}, "DELETE"); forgetOnDevice(); await clearLocalData(); toast("Your account and synced data were deleted"); }
  catch (e) { toast((e as Error).message); }
}
