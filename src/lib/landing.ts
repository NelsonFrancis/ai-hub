/* Landing page pricing comparison ("what you pay today" vs Perri): pick the AI apps you pay for and the currency,
   and the bill, total, tool count and each plan's saving update. The markup (and its no-JavaScript default) comes from
   server/seo.ts; prices live in data-usd / data-inr attributes. */
type Cur = "INR" | "USD";
const fmt = (cur: Cur, v: number) =>
  cur === "INR" ? "₹" + Math.round(v).toLocaleString("en-IN") : "$" + (Math.round(v * 100) / 100).toLocaleString("en-US", { maximumFractionDigits: 2 });
const val = (el: Element, cur: Cur) => Number(el.getAttribute(cur === "INR" ? "data-inr" : "data-usd")) || 0;
const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Count a number up or down to its new value (about 300 ms). */
function tween(el: HTMLElement, cur: Cur, to: number) {
  const from = Number(el.dataset.v ?? to); el.dataset.v = String(to);
  if (still() || from === to || el.dataset.cur !== cur) { el.dataset.cur = cur; el.textContent = fmt(cur, to); return; }
  const t0 = performance.now();
  const step = (t: number) => { const k = Math.min(1, (t - t0) / 300), e = 1 - (1 - k) ** 3; el.textContent = fmt(cur, from + (to - from) * e); if (k < 1) requestAnimationFrame(step); };
  requestAnimationFrame(step);
}

export function initPricingCalc() {
  const root = document.querySelector<HTMLElement>("#landing #pricing"); if (!root) return;
  let cur: Cur = "USD";
  try { if (/^Asia\/(Kolkata|Calcutta)$/.test(Intl.DateTimeFormat().resolvedOptions().timeZone)) cur = "INR"; } catch { /* keep USD */ }
  const tiles = [...root.querySelectorAll<HTMLButtonElement>(".l-tile")];
  const render = () => {
    const on = tiles.filter(t => t.getAttribute("aria-pressed") === "true"), total = on.reduce((a, t) => a + val(t, cur), 0);
    root.querySelectorAll<HTMLButtonElement>(".l-cur button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.cur === cur)));
    root.querySelectorAll("[data-count]").forEach(e => { e.textContent = String(on.length); });
    const bill = root.querySelector(".l-bill");
    if (bill) bill.replaceChildren(...on.map(t => { const li = document.createElement("li"), n = document.createElement("span"), p = document.createElement("b");
      n.textContent = t.dataset.name || ""; p.textContent = fmt(cur, val(t, cur)); li.append(n, p); return li; }));
    const tot = root.querySelector<HTMLElement>("[data-total]"); if (tot) tween(tot, cur, total);
    root.querySelectorAll<HTMLElement>(".l-price span[data-usd]").forEach(e => { e.textContent = fmt(cur, val(e, cur)); });
    document.querySelectorAll<HTMLElement>("#landing .l-deal [data-usd]").forEach(e => { e.textContent = fmt(cur, val(e, cur)) + (e.dataset.suffix || ""); }); // hero: separately → on Perri
    root.querySelectorAll<HTMLElement>(".l-inr").forEach(e => { const t = cur === "INR" ? e.dataset.inrText : e.dataset.usdText; if (t) e.textContent = t; });
    root.querySelectorAll<HTMLElement>(".l-save").forEach(e => {
      const save = total - val(e, cur); e.hidden = save <= 0;
      const b = e.querySelector<HTMLElement>("b"); if (b && save > 0) tween(b, cur, save);
    });
  };
  tiles.forEach(t => t.addEventListener("click", () => { t.setAttribute("aria-pressed", String(t.getAttribute("aria-pressed") !== "true")); render(); }));
  root.querySelectorAll<HTMLButtonElement>(".l-cur button").forEach(b => b.addEventListener("click", () => { cur = b.dataset.cur === "INR" ? "INR" : "USD"; render(); }));
  render();
}


/** Bottom panel: the mock Perri screen's cards rise in (and its bars fill) once it scrolls into view.
    Without JavaScript, or with reduced motion, everything is simply shown. */
export function initBandReveal() {
  const el = document.querySelector<HTMLElement>("#landing .l-cta2"); if (!el || still() || !("IntersectionObserver" in window)) return;
  el.classList.add("pre");
  const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) { el.classList.add("in"); io.disconnect(); } }, { root: document.getElementById("landing"), threshold: 0.25 });
  io.observe(el);
}
