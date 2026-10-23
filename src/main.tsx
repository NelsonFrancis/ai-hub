import { StrictMode, lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { initLanding } from "./lib/gate";
import { initPricingCalc, initHeroTyping } from "./lib/landing";
import "./styles.css";

// perri.in/admin is the admin panel (server/admin.ts checks access on every request); everything else is the app
const isAdmin = /^\/admin\/?$/.test(location.pathname);
const AdminApp = lazy(() => import("./admin/AdminApp"));
if (!isAdmin) { initLanding(); initPricingCalc(); initHeroTyping(); } // "Start chatting" and the pricing comparison on the landing page
createRoot(document.getElementById("root")!).render(<StrictMode>{isAdmin ? <Suspense fallback={null}><AdminApp /></Suspense> : <App />}</StrictMode>);
if (!isAdmin && "serviceWorker" in navigator && /^https?:/.test(location.protocol))
  addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => undefined));
