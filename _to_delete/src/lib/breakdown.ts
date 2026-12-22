/* The script breakdown, without the browser: split a script by episode, merge Claude's answer into design sheets,
   and the views of it (sorted, episode ranges, CSV). Used by lib/story.ts; tested in server/tests/story.test.ts. */
import type { Episode, SheetKind, StorySheet } from "../types";

const newId = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
export const sheetsOf = (e: Episode) => (e.sheets ||= []);
export const KIND_NAME: Record<SheetKind, string> = { character: "Character", creature: "Creature", location: "Location", vehicle: "Vehicle", prop: "Prop", item: "Item" };
export const KIND_ORDER: SheetKind[] = ["character", "location", "vehicle", "prop", "item", "creature"];
export const CHARACTER_KINDS: SheetKind[] = ["character", "creature"];
export const WORLD_KINDS: SheetKind[] = ["location", "vehicle", "prop", "item"];
export const kindLabel = (s: StorySheet) => (s.lookOf ? "Costume / look" : KIND_NAME[s.kind]);

/* ---------- the script, split by episode ---------- */
export interface ScriptEp { n: number; title: string; text: string }
/** Split on lines like "Ep 1 - Title" / "Episode 12: …"; a script without them is one episode. */
export function splitEpisodes(script: string): ScriptEp[] {
  const parts = script.split(/\n(?=\s*Ep(?:isode)?\.? ?\d+ ?[-–:])/i).map(p => p.trim()).filter(Boolean).map(p => {
    const m = /^Ep(?:isode)?\.? ?(\d+) ?[-–:]\s*(.*)/i.exec(p);
    return m ? { n: +m[1], title: m[2].split("\n")[0].trim(), text: p } : null;
  });
  return parts.length && parts.every(Boolean) ? parts as ScriptEp[] : [{ n: 1, title: "", text: script.trim() }];
}
/** Episodes in batches of up to ~14,000 characters, so long scripts are read a few episodes at a time. */
export function batches(eps: ScriptEp[], max = 14_000): ScriptEp[][] {
  const out: ScriptEp[][] = []; let cur: ScriptEp[] = [], len = 0;
  for (const ep of eps) { if (cur.length && len + ep.text.length > max) { out.push(cur); cur = []; len = 0; } cur.push(ep); len += ep.text.length; }
  if (cur.length) out.push(cur);
  return out;
}


export const BREAKDOWN = `You break scripts down into every asset an AI video production needs. Reply with ONLY a JSON array, no other text:
[{"name": string, "type": "character"|"location"|"vehicle"|"prop"|"item"|"creature", "lookOf": string, "aliases": [string], "desc": string, "scale": string, "scaleEstimated": boolean, "mentionedOnly": boolean, "check": string,
  "episodes": [{"ep": number, "status": "on screen"|"mentioned", "why": string}]}]
Find entities in several passes and do not skip any:
1. Capitalised words and phrases, including multi-word titles ("The Luminous Soul").
2. Unnamed speakers and role nouns ("the innkeeper", "the caravan master") — they are characters too.
3. A location pass: in / at / inside / entered / back in + noun. A place described two ways at different times ("his shoebox apartment" vs the named residence later) is two locations.
4. Creatures, vehicles, props and items by their descriptors. Every prop and item is its own row — never inside a character's description.
Rules:
- name: the canonical name. Same name used for different people in different parts = separate rows, told apart in the name ("Andrew (school)").
- aliases: every name, nickname, title, descriptor, alternate spelling and form of address the script uses for it, word for word.
- Dead, historical or only-talked-about people stay as rows with mentionedOnly true. Two names for one creature = one row ("Magma King / Magma Queen (same creature)").
- Age, costume, form or evolution variants of a character are separate rows of type "character" with lookOf = the character's name and a name like "Liam – age 10 (memory)".
- "Earth" used as a magic element (Earth wall, spikes, "four elements") is not a location — skip it.
- desc: one or two plain sentences, under 50 words, of what it looks like (age, build, face, hair, exact wardrobe and colours; layout, materials and light; shape, size, materials). Use the script's details; invent only sensible gaps and keep them consistent.
- scale (creatures only): quote the script's size with its episode ("13 ft (EP 134)"); if none, estimate against a 6 ft hero and set scaleEstimated true.
- episodes: every episode it appears in. "on screen" for characters/creatures who speak, act or are addressed, or are named 3+ times in narration; locations where narration puts someone there (in/at/inside/entered/reached/arrived/stood/walked/returned to); props and items handled in narration (held, drew, placed, wore, opened). "mentioned" for dialogue only, memory, hypothetical, or dead. why = a short quote or reason, under 12 words.
- check: a few words when something needs a human check (estimated scale, unsure identity, carried-over location), else "".`;
export interface FoundRow { name?: string; type?: string; lookOf?: string; aliases?: unknown[]; desc?: string; scale?: string; scaleEstimated?: boolean; mentionedOnly?: boolean; check?: string; episodes?: { ep?: unknown; status?: string; why?: string }[] }

/** Merge one breakdown answer into the story's sheets. Returns how many were added and updated. Exported for tests. */
export function mergeBreakdown(e: Episode, rows: FoundRow[]) {
  let added = 0, updated = 0;
  for (const r of rows) {
    const kind = KIND_ORDER.find(k => k === r.type), name = String(r.name || "").trim().slice(0, 80);
    if (!kind || !name) continue;
    const eps = (r.episodes || []).filter(x => Number.isFinite(Number(x.ep))).map(x => ({ ep: Number(x.ep), on: x.status === "on screen", why: String(x.why || "").slice(0, 120) }));
    const aliases = (r.aliases || []).map(a => String(a).trim()).filter(Boolean);
    let s = sheetsOf(e).find(x => x.name.toLowerCase() === name.toLowerCase());
    if (s) updated++;
    else {
      s = { id: newId(), kind, name, desc: String(r.desc || "").trim().slice(0, 400), status: "draft", images: [], createdAt: Date.now(),
        lookOf: r.lookOf?.trim() || undefined, scale: r.scale?.trim() || undefined, scaleEstimated: !!r.scaleEstimated, check: r.check?.trim() || undefined };
      sheetsOf(e).push(s); added++;
    }
    s.aliases = [...new Set([...(s.aliases || []), ...aliases])];
    const byEp = new Map((s.eps || []).map(x => [x.ep, x]));
    for (const x of eps) { const had = byEp.get(x.ep); if (!had || (x.on && !had.on)) byEp.set(x.ep, x); }
    s.eps = [...byEp.values()].sort((a, b) => a.ep - b.ep);
    s.mentionedOnly = s.eps.length ? !s.eps.some(x => x.on) : !!r.mentionedOnly;
    if (r.scale && !s.scale) { s.scale = r.scale.trim(); s.scaleEstimated = !!r.scaleEstimated; }
    if (r.check?.trim() && !s.check) s.check = r.check.trim();
    if (!s.desc && r.desc) s.desc = String(r.desc).trim().slice(0, 400);
  }
  return { added, updated };
}

/* ---------- breakdown views and CSV ---------- */
/** Sheets by kind, each look straight under its character, then by name. */
export function sortedSheets(e: Episode) {
  const all = sheetsOf(e), base = (s: StorySheet) => (s.lookOf ? all.find(x => x.name.toLowerCase() === s.lookOf!.toLowerCase())?.name || s.lookOf : s.name).toLowerCase();
  return [...all].sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || base(a).localeCompare(base(b)) || +!!a.lookOf - +!!b.lookOf || a.name.localeCompare(b.name));
}
/** [1,2,3,5] → "EP 1–3, 5". */
export function epRange(s: StorySheet) {
  const ns = [...new Set((s.eps || []).map(x => x.ep))].sort((a, b) => a - b); if (!ns.length) return "";
  const out: string[] = []; let a = ns[0], b = ns[0];
  for (const n of [...ns.slice(1), NaN]) { if (n === b + 1) { b = n; continue; } out.push(a === b ? `${a}` : `${a}–${b}`); a = b = n; }
  return "EP " + out.join(", ");
}
export const onScreenIn = (s: StorySheet, ep: number) => !!s.eps?.find(x => x.ep === ep)?.on;
/** The breakdown as CSV: consolidated (ep = null) or what one episode needs. */
export function toCsv(e: Episode, ep: number | null) {
  const q = (v: string) => `"${v.replace(/"/g, '""')}"`;
  const rows: string[][] = [ep == null ? ["Name", "Type", "Names, nicknames, titles & aliases used", "Episodes", "Scale (creatures)", "Status", "Check"] : ["Name", "Type", "Names used", "On screen / mentioned", "Why (from the script)", "Check"]];
  for (const s of sortedSheets(e)) {
    if (s.status === "rejected") continue;
    if (ep == null) rows.push([s.name, kindLabel(s), (s.aliases || []).join("; "), epRange(s), s.scale ? s.scale + (s.scaleEstimated ? " (estimate)" : "") : "", s.mentionedOnly ? "Mentioned only" : "", s.check || ""]);
    else { const x = s.eps?.find(y => y.ep === ep); if (x) rows.push([s.name, kindLabel(s), (s.aliases || []).join("; "), x.on ? "On screen" : "Mentioned", x.why, s.check || ""]); }
  }
  return rows.map(r => r.map(q).join(",")).join("\n");
}

