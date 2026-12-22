/* The Create page's dropdowns: a pill button that opens a styled list (groups, a second line, icons, chips, a check
   mark), instead of the browser's own <select> menu. Opens upward when there's no room below. Keyboard: ↑ ↓ Home End,
   Enter or Space to choose, Esc to close, and typing jumps to a match. */
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { VideoModel } from "../lib/create";

export interface MenuItem<T> { value: T; label: string; sub?: string; group?: string; icon?: ReactNode; chips?: string[] }

export function Menu<T extends string | number>({ label, value, items: given, onChange, icon, wide, display, tile }: {
  label: string; value: T; items: MenuItem<T>[]; onChange: (v: T) => void; icon?: ReactNode; wide?: boolean;
  /** what the closed button shows (default: the chosen item's label) */ display?: string;
  /** a style tile: a picture, the label small and the choice in bold, instead of a pill */ tile?: boolean;
}) {
  const [open, setOpen] = useState(false), [active, setActive] = useState(0), [q, setQ] = useState("");
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number; maxH: number; width: number } | null>(null);
  const btn = useRef<HTMLButtonElement>(null), list = useRef<HTMLUListElement>(null), search = useRef<HTMLInputElement>(null);
  const typed = useRef({ text: "", at: 0 }), id = useId();
  // each group together, groups in the order they first appear
  const groups = [...new Set(given.map(it => it.group))], items = given.some(it => it.group) ? groups.flatMap(g => given.filter(it => it.group === g)) : given;
  const searchable = items.length > 8;
  const shown = q.trim() ? items.filter(it => (it.label + " " + (it.sub || "") + " " + (it.group || "")).toLowerCase().includes(q.trim().toLowerCase())) : items;
  const current = items.find(it => it.value === value);

  const place = () => {
    const r = btn.current?.getBoundingClientRect(); if (!r) return;
    const width = Math.min(innerWidth - 16, Math.max(r.width, wide ? 340 : tile ? 250 : 190));
    const below = innerHeight - r.bottom - 12, above = r.top - 12, up = below < 280 && above > below;
    setPos({ left: Math.max(8, Math.min(r.left, innerWidth - width - 8)), width, maxH: Math.max(160, Math.min(420, up ? above : below)), ...(up ? { bottom: innerHeight - r.top + 6 } : { top: r.bottom + 6 }) });
  };
  const show = () => { setQ(""); setActive(Math.max(0, items.findIndex(it => it.value === value))); place(); setOpen(true); };
  const close = (focus = true) => { setOpen(false); if (focus) btn.current?.focus(); };
  const choose = (it?: MenuItem<T>) => { if (!it) return; onChange(it.value); close(); };

  useLayoutEffect(() => { if (open) (searchable ? search.current : list.current)?.focus(); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (open) list.current?.querySelector(`[data-i="${active}"]`)?.scrollIntoView({ block: "nearest" }); }, [active, open]);
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => { const t = e.target as Node; if (!list.current?.parentElement?.contains(t) && !btn.current?.contains(t)) close(false); };
    const away = (e: Event) => { if (!list.current?.parentElement?.contains(e.target as Node)) close(false); };
    document.addEventListener("pointerdown", outside, true); addEventListener("resize", place); addEventListener("scroll", away, true);
    return () => { document.removeEventListener("pointerdown", outside, true); removeEventListener("resize", place); removeEventListener("scroll", away, true); };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const key = (e: React.KeyboardEvent) => {
    const n = shown.length; if (!n && e.key !== "Escape") return;
    if (e.key === "ArrowDown") setActive(a => (a + 1) % n);
    else if (e.key === "ArrowUp") setActive(a => (a - 1 + n) % n);
    else if (e.key === "Home") setActive(0);
    else if (e.key === "End") setActive(n - 1);
    else if (e.key === "Enter" || (e.key === " " && !searchable)) choose(shown[active]);
    else if (e.key === "Escape") close();
    else if (e.key === "Tab") { close(false); return; }
    else if (!searchable && e.key.length === 1 && /\S/.test(e.key)) { // type-ahead
      const t = typed.current, now = Date.now(); t.text = (now - t.at < 700 ? t.text : "") + e.key.toLowerCase(); t.at = now;
      const k = shown.findIndex(it => it.label.toLowerCase().startsWith(t.text)); if (k >= 0) setActive(k);
    } else return;
    e.preventDefault();
  };
  let lastGroup: string | undefined;
  return (
    <>
      <button ref={btn} type="button" className={(tile ? "cr-tilebtn mn-btn" : "cr-pick mn-btn") + (open ? " open" : "")} aria-haspopup="listbox" aria-expanded={open} aria-label={`${label}: ${display ?? current?.label ?? value}`} title={label}
        onClick={() => (open ? close() : show())} onKeyDown={e => { if (!open && (e.key === "ArrowDown" || e.key === "ArrowUp")) { e.preventDefault(); show(); } }}>
        {tile ? <><span className="ct-thumb">{icon ?? current?.icon}</span><span className="ct-text"><span className="ct-label">{label}</span><span className="ct-val">{display ?? current?.label ?? String(value)}</span></span></>
          : <>{icon}{current?.icon && !icon ? <span className="mn-ico">{current.icon}</span> : null}<span className="mn-val">{display ?? current?.label ?? String(value)}</span>
            <svg className="mn-chev" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5 6 7.5 9 4.5" /></svg></>}
      </button>
      {open && pos && <div className={"mn-pop" + (wide ? " wide" : "")} style={{ left: pos.left, top: pos.top, bottom: pos.bottom, width: pos.width, maxHeight: pos.maxH }}>
        <div className="mn-title">{label}</div>
        {searchable && <input ref={search} className="mn-search" type="search" placeholder={`Search ${label.toLowerCase()}…`} aria-label={`Search ${label.toLowerCase()}`} aria-controls={id} aria-activedescendant={shown[active] ? `${id}-${active}` : undefined}
          value={q} onChange={e => { setQ(e.target.value); setActive(0); }} onKeyDown={key} />}
        <ul ref={list} id={id} role="listbox" aria-label={label} tabIndex={-1} aria-activedescendant={shown[active] ? `${id}-${active}` : undefined} onKeyDown={key}>
          {shown.map((it, i) => {
            const head = it.group && it.group !== lastGroup ? it.group : null; lastGroup = it.group;
            return [head && <li key={"g" + head} className="mn-group" role="presentation">{head}</li>,
              <li key={String(it.value)} id={`${id}-${i}`} data-i={i} role="option" aria-selected={it.value === value} className={"mn-item" + (i === active ? " active" : "")}
                onPointerMove={() => setActive(i)} onClick={() => choose(it)}>
                {it.icon && <span className="mn-ico">{it.icon}</span>}
                <span className="mn-text"><span className="mn-label">{it.label}{it.chips?.map(c => <span key={c} className="mn-chip">{c}</span>)}</span>{it.sub && <span className="mn-sub">{it.sub}</span>}</span>
                <svg className="mn-check" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5 6.5 11.5 12.5 4.5" /></svg>
              </li>];
          })}
          {!shown.length && <li className="mn-empty" role="presentation">Nothing matches “{q}”.</li>}
        </ul>
      </div>}
    </>
  );
}

/** A small rectangle in the shape of an aspect ratio, for shape menus. */
export function ShapeIcon({ aspect }: { aspect: string }) {
  const [a, b] = aspect.split(":").map(Number), k = 14 / Math.max(a || 1, b || 1), w = Math.max(4, (a || 1) * k), h = Math.max(4, (b || 1) * k);
  return <svg className="mn-shape" viewBox="0 0 16 16" aria-hidden="true"><rect x={(16 - w) / 2} y={(16 - h) / 2} width={w} height={h} rx="1.5" /></svg>;
}
/** Simple options → menu items ("16:9" shapes get their rectangle). */
export function Pick<T extends string | number>({ label, value, options, onChange, icon, fmt, shapes }: { label: string; value: T; options: readonly T[]; onChange: (v: T) => void; icon?: ReactNode; fmt?: (v: T) => string; shapes?: boolean }) {
  return <Menu label={label} value={value} icon={icon} onChange={onChange} items={options.map(o => ({ value: o, label: fmt ? fmt(o) : String(o), ...(shapes ? { icon: <ShapeIcon aspect={String(o)} /> } : {}) }))} />;
}
/** Video models grouped by maker, each with its one-line summary and what it can take. */
export const videoModelItems = (list: VideoModel[]): MenuItem<string>[] => list.map(m => {
  const d = m.durations, q = m.resolutions, len = d.length ? (d[0] === d[d.length - 1] ? `${d[0]}s` : `${d[0]}s–${d[d.length - 1]}s`) : "";
  const isNew = !!m.created && m.created * 1000 > Date.now() - 45 * 864e5;
  return {
    value: m.id, label: m.name, group: m.top ? "Top models" : m.provider,
    sub: [q.length > 1 ? `${q[0]}–${q[q.length - 1]}` : q[0], len, m.audio ? "sound" : "", m.references ? "reference images" : ""].filter(Boolean).join(" · "),
    chips: [...(isNew ? ["NEW"] : []), ...(q.some(r => /4k/i.test(r)) ? ["4K"] : [])],
  };
});
