/* Landing page vs chat app on the hosted site: the chat is only for signed-in people.
   #landing (static HTML from server/seo.ts) sits beside #root; html.no-landing hides it. The head script in index.html
   makes the first guess before paint (signed in last time → app); App.tsx keeps the class in step with appVisible(). */
import { ui, emit } from "./state";
import { hosted } from "./billing";
import { LANDING_PAGE } from "../flags";

const FLAG = "perri-app"; // "signed in on this browser" — lets the app open at once (cold server, offline) until the server answers

export function wasSignedIn() { try { return !!localStorage.getItem(FLAG); } catch { return false; } }
export function rememberSignedIn(on: boolean) { try { if (on) localStorage.setItem(FLAG, "1"); else localStorage.removeItem(FLAG); } catch { /* storage blocked */ } }

/** true: show the chat. false: show the landing page (signed out on the hosted site). */
export function appVisible() {
  if (!LANDING_PAGE) return true; // landing page switched off: everyone gets the chat and signs in when they send
  if (!hosted() || !document.getElementById("landing")) return true; // the file build has no server and no sign-in
  if (ui.account.user) return true;
  return wasSignedIn() && !ui.account.confirmed; // optimistic until the server says otherwise
}

/** "Start chatting" (and "Get <plan> plan") on the landing page: signed in → the chat (with that plan's checkout);
    otherwise the sign-in window, which carries on to the checkout afterwards. */
export function startChatting(plan?: string) {
  if (appVisible()) { if (plan) { ui.view = "plans"; ui.dlg.buy = { packageId: plan }; emit(); } return; }
  ui.dlg.login = plan ? { then: plan } : {}; emit();
}

export function initLanding() {
  document.addEventListener("click", e => {
    const a = (e.target as Element | null)?.closest?.("a[data-start]");
    if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault(); startChatting((a as HTMLElement).dataset.plan || undefined);
  });
}
