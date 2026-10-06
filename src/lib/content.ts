/* Safe Markdown rendering, backup validation and portable-skill file import/export. */
import DOMPurify from "dompurify";
import { marked } from "marked";
import type { AppState, Skill } from "../types";
import { blank, esc } from "./state";

/* ---------- Markdown → sanitised HTML ----------
   AI replies can be steered by text the user pastes in (prompt injection), so:
   never auto-load remote content, only allow http(s)/mailto links, open links in a new tab. */
const PURIFY_CFG = {
  FORBID_TAGS: ["img", "svg", "math", "style", "form", "input", "button", "textarea", "select", "option", "iframe", "frame", "object", "embed", "video", "audio", "source", "picture", "link", "meta", "base"],
  FORBID_ATTR: ["style", "srcset", "ping", "formaction"], ALLOWED_URI_REGEXP: /^(?:https?:|mailto:|#)/i, ALLOW_DATA_ATTR: false,
};
DOMPurify.addHook("uponSanitizeElement", (node, data) => {
  if (data.tagName === "img" && node instanceof Element) {
    const src = node.getAttribute("src") || "", alt = (node.getAttribute("alt") || "").slice(0, 80);
    const repl = document.createElement(/^https:\/\//i.test(src) ? "a" : "span");
    repl.textContent = "🖼 " + (alt || "Image") + (repl.tagName === "A" ? " (open link)" : " (not shown)");
    if (repl.tagName === "A") repl.setAttribute("href", src);
    node.parentNode?.replaceChild(repl, node);
  }
});
DOMPurify.addHook("afterSanitizeAttributes", node => {
  if (node instanceof Element && node.tagName === "A") {
    const h = node.getAttribute("href") || "";
    if (!/^(https?:|mailto:|#)/i.test(h)) node.removeAttribute("href");
    else if (!h.startsWith("#")) { node.setAttribute("target", "_blank"); node.setAttribute("rel", "noopener noreferrer nofollow"); }
  }
});
export function mdRender(t: string, streaming = false): string {
  let html: string;
  try { html = DOMPurify.sanitize(marked.parse(t || "", { gfm: true, breaks: false, async: false }) as string, PURIFY_CFG) as unknown as string; }
  catch { html = `<p>${esc(t)}</p>`; }
  html = html.replace(/<pre><code(?: class="language-([\w+-]+)")?>/g, (_m, lang) => `<div class="code"><div class="bar"><span>${esc(lang || "code")}</span><button type="button" data-copycode>Copy</button></div><pre><code>`)
    .replace(/<\/code><\/pre>/g, "</code></pre></div>");
  return html.replace(/(<\/[a-z0-9]+>)\s*$/i, streaming ? '<span class="caret"></span>$1' : "$1");
}

/* ---------- backup validation ---------- */
type Obj = Record<string, unknown>;
const str = (v: unknown): v is string => typeof v === "string";
const okId = (v: unknown): v is string => str(v) && /^[a-zA-Z0-9_./:+-]*$/.test(v);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v)) ? v : undefined;
export function validBackup(d: unknown): d is Obj {
  if (!d || typeof d !== "object" || !Array.isArray((d as Obj).chats)) return false;
  const o = d as Obj;
  if (o.sysExtra != null && !str(o.sysExtra)) return false;
  const arr = (v: unknown): v is Obj[] => Array.isArray(v);
  if (o.bots != null && (!arr(o.bots) || !o.bots.every(b => b && okId(b.id) && str(b.name) && str(b.prompt ?? "") && Array.isArray(b.starters ?? []) && ((b.starters as unknown[]) ?? []).every(str)))) return false;
  if (o.skills != null && (!arr(o.skills) || !o.skills.every(k => k && okId(k.id) && str(k.name) && str(k.steps ?? "")))) return false;
  if (o.memory != null && (!arr(o.memory) || !o.memory.every(m => m && okId(m.id) && str(m.text)))) return false;
  for (const key of ["favorites", "recent"]) if (o[key] != null && (!Array.isArray(o[key]) || !(o[key] as unknown[]).every(okId))) return false;
  if (o.spend != null && (typeof o.spend !== "object" || Array.isArray(o.spend) || !Object.values(o.spend as Obj).every(n => num(n) !== undefined))) return false;
  const att = (a: Obj) => a && str(a.name) && str(a.data) && ["image", "pdf", "text"].includes(a.kind as string) && (a.kind !== "image" || /^data:image\/(png|jpeg|webp|gif);base64,/i.test(a.data as string));
  const message = (m: Obj) => m && ["user", "assistant", "note", "multi"].includes(m.role as string)
    && (m.role === "multi" ? arr(m.items) && m.items.length <= 3 && m.items.every(it => it && okId(it.bot ?? "") && str(it.content)) : str(m.content))
    && (!m.atts || (arr(m.atts) && m.atts.every(att)));
  return (o.chats as Obj[]).every(c => c && okId(c.id) && str(c.title) && okId(c.bot ?? "") && okId(c.mode ?? "") && arr(c.messages) && c.messages.every(message) && (!c.draftAtts || (arr(c.draftAtts) && c.draftAtts.every(att))));
}
/** Copy only known fields with safe types. Unknown keys (including __proto__) are dropped. */
export function cleanBackup(d: Obj): Partial<AppState> {
  const base = blank() as unknown as Obj, out: Obj = {};
  for (const k of Object.keys(base)) if (Object.prototype.hasOwnProperty.call(d, k) && typeof d[k] === typeof base[k] && Array.isArray(d[k]) === Array.isArray(base[k])) out[k] = d[k];
  delete out.plan; // plans are restored only through the server, never from a file
  if (str(out.palette) && !/^[a-z0-9-]{1,30}$/.test(out.palette)) delete out.palette;
  if (str(out.theme) && !["system", "light", "dark"].includes(out.theme)) delete out.theme;
  if (!okId(out.current)) delete out.current;
  if (str(out.localUrl) && !/^https?:\/\/[\w.:-]+\/?$/i.test(out.localUrl)) delete out.localUrl;
  const cleanMsg = (m: Obj) => {
    const x: Obj = { ...m };
    for (const f of ["cost", "ms", "vi", "chosen"]) if (f in x) { const n = num(x[f]); if (n === undefined) delete x[f]; else x[f] = n; }
    if (x.to && !(Array.isArray(x.to) && x.to.every(okId))) delete x.to;
    for (const f of ["bot", "model", "mode"]) if (f in x && !okId(x[f])) delete x[f];
    if (x.versions) {
      x.versions = Array.isArray(x.versions) ? (x.versions as Obj[]).filter(v => v && str(v.content) && okId(v.bot ?? "") && okId(v.model ?? ""))
        .map(v => ({ bot: v.bot, model: v.model, mode: okId(v.mode ?? "") ? v.mode : undefined, content: v.content, cost: num(v.cost), error: !!v.error, ms: num(v.ms) })) : undefined;
      const vs = x.versions as unknown[] | undefined;
      if (!vs || !vs.length) { delete x.versions; delete x.vi; } else if (!((x.vi as number) >= 0 && (x.vi as number) < vs.length)) x.vi = vs.length - 1;
    }
    if (Array.isArray(x.items)) x.items = (x.items as Obj[]).map(it => ({ bot: it.bot, model: okId(it.model ?? "") ? it.model : undefined, content: it.content, cost: num(it.cost), ms: num(it.ms), error: !!it.error }));
    delete x.streaming; delete x.rev; return x;
  };
  if (Array.isArray(out.chats)) out.chats = (out.chats as Obj[]).map(c => ({ ...c, updated: num(c.updated) || Date.now(), pinned: !!c.pinned, draft: str(c.draft) ? c.draft : "", draftAtts: Array.isArray(c.draftAtts) ? c.draftAtts : [], messages: (c.messages as Obj[]).map(cleanMsg) }));
  return out as Partial<AppState>;
}

/* ---------- portable skill files (Claude SKILL.md compatible) ---------- */
const slug = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
export function skillToMd(k: Skill) {
  return `---\nname: ${slug(k.name)}\ndescription: ${(k.desc || k.name).replace(/\n/g, " ")}\n---\n\n# ${k.icon || ""} ${k.name}\n\n${k.steps}\n`
    + (k.check ? `\n## Before you answer, check\n${k.check.split("\n").filter(Boolean).map(x => "- " + x).join("\n")}\n` : "")
    + (k.out ? `\n## Output format\n${k.out}\n` : "");
}
export const skillFileName = (k: Skill) => slug(k.name) + "-SKILL.md";
export function parseSkill(text: string, fname?: string): Omit<Skill, "id"> {
  let name = "", desc = "", body = text;
  const fm = text.match(/^---\s*\n([\s\S]*?)\n---\s*\n?/);
  if (fm) { body = text.slice(fm[0].length); name = (fm[1].match(/^name:\s*(.+)$/m) || [])[1] || ""; desc = (fm[1].match(/^description:\s*(.+)$/m) || [])[1] || ""; }
  if (!name) { const h = body.match(/^#\s+(.+)$/m); name = h ? h[1] : (fname || "Imported skill").replace(/\.(md|txt)$/i, ""); }
  name = name.replace(/^["']|["']$/g, "").replace(/[-_]+/g, " ").replace(/\b\w/g, c => c.toUpperCase()).trim().slice(0, 50);
  const sec = (t: string) => { const m = body.match(new RegExp("^##\\s*" + t + "[^\\n]*\\n([\\s\\S]*?)(?=^##\\s|$(?![\\s\\S]))", "im")); return m ? m[m.length - 1].trim() : ""; };
  const check = sec("(?:before you answer|check|checklist|quality)").split("\n").map(l => l.replace(/^\s*[-*\d.)]+\s*/, "").trim()).filter(Boolean).join("\n");
  const out = sec("(?:output format|output|format)");
  const steps = body.replace(/^#\s+.+$/m, "").replace(/^##\s*(before you answer|check|checklist|quality|output format|output|format)[^\n]*\n[\s\S]*?(?=^##\s|$(?![\s\S]))/gim, "").trim();
  return { icon: "🧩", name: name || "Imported skill", desc: desc.replace(/^["']|["']$/g, "").slice(0, 120), steps: steps.slice(0, 20000), check, out, starters: [] };
}
