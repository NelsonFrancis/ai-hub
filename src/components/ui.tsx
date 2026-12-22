import { useEffect, useId, useRef, type ReactNode } from "react";
import type { Resolved } from "../types";
import { labOf } from "../lib/catalog";

const GLYPH: Record<string, string> = { openai: "◎", anthropic: "✳", google: "✦", "x-ai": "𝕏" };
const LETTER: Record<string, string> = { openai: "G", anthropic: "C", google: "G", "x-ai": "X", deepseek: "D", perplexity: "P", "meta-llama": "M", mistralai: "M" };

export function Avatar({ r, size = "" }: { r: Resolved; size?: "" | "sm" | "md" | "lg" }) {
  if (r.kind === "bot") return <span aria-hidden="true" className={`av emoji ${size}`} style={{ ["--c" as string]: r.color }}>{r.emoji}</span>;
  const lab = labOf(r.ref);
  const glyph = lab === "local" ? (/llama/i.test(r.ref) ? "🦙" : "⌂") : GLYPH[lab] || LETTER[lab] || (r.name || "?")[0].toUpperCase();
  return <span aria-hidden="true" className={`av ${size}`} style={{ ["--c" as string]: r.color }}>{glyph}</span>;
}

const PATHS = {
  copy: <><rect x="9" y="9" width="12" height="12" rx="2" /><path d="M5 15V5a2 2 0 0 1 2-2h10" /></>,
  retry: <path d="M3 12a9 9 0 0 1 15.5-6.3L21 8M21 3v5h-5M21 12a9 9 0 0 1-15.5 6.3L3 16M3 21v-5h5" />,
  swap: <path d="M7 4 3 8l4 4M3 8h14M17 20l4-4-4-4M21 16H7" />,
  plus: <path d="M12 5v14M5 12h14" />,
  edit: <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" />,
  speak: <path d="M11 5 6 9H3v6h3l5 4zM15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13" />,
  search: <><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></>,
  compass: <><circle cx="12" cy="12" r="9" /><path d="m15.5 8.5-2 5-5 2 2-5z" /></>,
  bulb: <path d="M12 3a6 6 0 0 0-6 6c0 2.2 1.2 3.6 2 4.5.6.7 1 1.5 1 2.5h6c0-1 .4-1.8 1-2.5.8-.9 2-2.3 2-4.5a6 6 0 0 0-6-6zM9.5 19h5M10.5 21.5h3" />,
  user: <><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" /></>,
  card: <><rect x="3" y="5" width="18" height="14" rx="3" /><path d="M3 10h18M7 15h4" /></>,
  gear: <><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /></>,
  menu: <path d="M4 6h16M4 12h16M4 18h16" />,
  compare: <><rect x="3" y="4" width="7" height="16" rx="2" /><rect x="14" y="4" width="7" height="16" rx="2" /></>,
  pen: <path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" />,
  clip: <path d="m21 11-8.5 8.5a5 5 0 0 1-7-7L14 4a3.3 3.3 0 0 1 4.7 4.7L10.2 17a1.7 1.7 0 0 1-2.4-2.4L15.5 7" />,
  mic: <><rect x="9" y="3" width="6" height="12" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></>,
  up: <path d="M12 19V5M5 12l7-7 7 7" />,
  down: <path d="M12 5v14M5 12l7 7 7-7" />,
  stop: <rect x="7" y="7" width="10" height="10" rx="2" fill="currentColor" />,
  spark: <><path d="M12 3l1.8 4.6L18.5 9l-4.7 1.6L12 15l-1.8-4.4L5.5 9l4.7-1.4z" /><path d="M19 15l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z" /></>,
  globe: <><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" /></>,
  sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></>,
  moon: <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" />,
  logout: <path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l-5-5 5-5M5 12h11" />,
  theme: <><circle cx="12" cy="12" r="9" /><path d="M12 3a9 9 0 0 0 0 18z" fill="currentColor" /></>,
  image: <><rect x="3" y="4" width="18" height="16" rx="3" /><circle cx="9" cy="10" r="2" /><path d="m21 16-5-5-9 9" /></>,
  chat: <path d="M20 12a8 8 0 0 1-11.6 7.1L4 20l1-4.2A8 8 0 1 1 20 12z" />,
  plug: <><path d="M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4" /></>,
  flow: <><rect x="3" y="4" width="6" height="6" rx="1.5" /><rect x="15" y="14" width="6" height="6" rx="1.5" /><path d="M9 7h4a2 2 0 0 1 2 2v5" /></>,
  bolt: <path d="M13 2 4 14h7l-1 8 9-12h-7z" />,
  layers: <><path d="m12 3 9 5-9 5-9-5z" /><path d="m3 13 9 5 9-5" /></>,
  arrow: <path d="m9 6 6 6-6 6" />,
  code: <path d="m8 7-5 5 5 5M16 7l5 5-5 5M14 4l-4 16" />,
  screen: <><rect x="3" y="4" width="18" height="13" rx="3" /><path d="M8 21h8M7 9h10M7 12h6" /></>,
  film: <><rect x="3" y="5" width="18" height="14" rx="3" /><path d="m10 9 5 3-5 3z" /></>,
  play: <path d="M8 5v14l11-7z" />,
  folder: <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />,
  clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
  mute: <path d="M11 5 6 9H3v6h3l5 4zM16 9l5 6M21 9l-5 6" />,
  wand: <><path d="m4 20 11-11M14 4v2M19 9h2M18 6l1.5-1.5M14 10l1 1" /><path d="M17 13l.6 1.4L19 15l-1.4.6L17 17l-.6-1.4L15 15l1.4-.6z" /></>,
  heart: <path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z" />,
  download: <path d="M12 4v11M7 10l5 5 5-5M5 20h14" />,
  dots: <><circle cx="5" cy="12" r="1.3" fill="currentColor" /><circle cx="12" cy="12" r="1.3" fill="currentColor" /><circle cx="19" cy="12" r="1.3" fill="currentColor" /></>,
  info: <><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 8h.01" /></>,
  sliders: <path d="M4 7h10M18 7h2M4 17h4M12 17h8M16 5v4M10 15v4" />,
  filter: <path d="M4 6h16M7 12h10M10 18h4" />,
  bars: <path d="M6 9v6M10 6v12M14 9v6M18 7v10" />,
  chevron: <path d="m9 6 6 6-6 6" />,
  music: <><path d="M9 18V6l10-2v12" /><circle cx="6.5" cy="18" r="2.5" /><circle cx="16.5" cy="16" r="2.5" /></>,
  wave: <path d="M3 12h2M7 9v6M11 5v14M15 8v8M19 11v2" />,
} as const;
export type IconName = keyof typeof PATHS;
export const Icon = ({ n }: { n: IconName }) => <svg viewBox="0 0 24 24" aria-hidden="true">{PATHS[n]}</svg>;
/** Colourful person (blue → violet gradient) for the plain "General assistant" skill. */
function UserBadge() {
  const g = useId().replace(/:/g, "");
  return (
    <svg className="user-badge" viewBox="0 0 24 24" aria-hidden="true">
      <defs><linearGradient id={g} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#3B82F6" /><stop offset=".55" stopColor="#8B5CF6" /><stop offset="1" stopColor="#EC4899" /></linearGradient></defs>
      <circle cx="12" cy="8" r="4.2" fill={`url(#${g})`} />
      <path d="M3.8 21a8.2 8.2 0 0 1 16.4 0z" fill={`url(#${g})`} />
    </svg>
  );
}
/** A skill's icon: the plain "General assistant" gets a colourful person icon, every other skill keeps its emoji. */
export const ModeIcon = ({ m }: { m: { id: string; icon: string } }) => (m.id === "general" ? <UserBadge /> : <>{m.icon}</>);

/** Native <dialog> kept in sync with React state; Escape and backdrop clicks close it. */
export function Dialog({ id, open, onClose, className, label, labelledBy, children }: { id: string; open: boolean; onClose: () => void; className?: string; label?: string; labelledBy?: string; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const openRef = useRef(open); openRef.current = open;
  useEffect(() => {
    const d = ref.current; if (!d) return;
    if (open && !d.open) { try { d.showModal(); } catch { d.setAttribute("open", ""); } }
    else if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog id={id} ref={ref} className={className} aria-label={label} aria-labelledby={labelledBy}
      onClose={() => { if (openRef.current) onClose(); }}
      onClick={e => { if (e.target === ref.current) ref.current?.close(); }}>
      {open ? children : null}
    </dialog>
  );
}
