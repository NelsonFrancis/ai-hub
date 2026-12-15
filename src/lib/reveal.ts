/* Scroll animations, AOS-style: mark an element with data-aos="fade-up" | "fade-left" | "fade-right" | "zoom-in" (and
   optionally data-aos-delay="120") and it animates in the first time it scrolls into view. One IntersectionObserver for
   the page, plus a MutationObserver so elements React adds later are picked up too. Elements stay visible if this never
   runs (the hidden state needs html.aos-ready), and with reduced motion they simply appear. */
let started = false;
export function startReveal() {
  if (started || typeof IntersectionObserver === "undefined" || typeof MutationObserver === "undefined") return;
  started = true;
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const io = new IntersectionObserver(entries => {
    for (const e of entries) if (e.isIntersecting) {
      const el = e.target as HTMLElement; el.classList.add("aos-in"); io.unobserve(el);
      // once it has arrived, hand transitions back to the element's own styles (so hover effects stay quick)
      setTimeout(() => { el.style.transitionDelay = ""; el.classList.add("aos-done"); }, 800 + (Number(el.dataset.aosDelay) || 0));
    }
  }, { rootMargin: "0px 0px -6% 0px", threshold: 0.08 });
  const seen = new WeakSet<Element>();
  const scan = (root: ParentNode) => {
    for (const el of root.querySelectorAll<HTMLElement>("[data-aos]:not(.aos-in)")) {
      if (seen.has(el)) continue; seen.add(el);
      const d = el.dataset.aosDelay; if (d) el.style.transitionDelay = d + "ms";
      io.observe(el);
    }
  };
  scan(document);
  new MutationObserver(muts => { for (const m of muts) for (const n of m.addedNodes) if (n instanceof Element) { if (n.matches("[data-aos]")) scan(n.parentElement || document); else scan(n); } })
    .observe(document.body, { childList: true, subtree: true });
  document.documentElement.classList.add("aos-ready");
}
/** Props for a staggered item in a grid: data-aos plus a delay that grows with its index (capped). */
export const aos = (kind = "fade-up", i = 0, step = 60) => ({ "data-aos": kind, ...(i ? { "data-aos-delay": String(Math.min(i, 8) * step) } : {}) });
