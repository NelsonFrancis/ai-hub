/* Generated images in OpenRouter replies, and spotting "make me an image / a video" requests.
   Image models send pictures in a separate `images` field (data URLs), not in the text. Pure helpers, unit-tested. */

interface ImagePart { type?: string; image_url?: { url?: string } | string }
interface Chunk { choices?: { delta?: { images?: ImagePart[] }; message?: { images?: ImagePart[] } }[] }

/** Picture URLs (usually data:image/png;base64,…) carried by one streamed chunk or a final message. */
export function imagesIn(chunk: Chunk): string[] {
  const c = chunk.choices?.[0]; if (!c) return [];
  return [...(c.delta?.images || []), ...(c.message?.images || [])]
    .map(p => (typeof p.image_url === "string" ? p.image_url : p.image_url?.url) || "")
    .filter(u => /^(data:image\/|https:\/\/)/.test(u));
}

const MAKE = String.raw`(?:create|generate|make|draw|design|paint|render|produce|give me|show me)`;
const IMAGE = String.raw`(?:images?|pictures?|pics?|photos?|photographs?|illustrations?|drawings?|logos?|posters?|thumbnails?|wallpapers?|artworks?|portraits?|sketch(?:es)?)`;
const VIDEO = String.raw`(?:videos?|clips?|animations?|reels?|movies?|gifs?)`;
// verb … noun in the same sentence, but not about an existing one ("make MY photos sharper", "edit THIS picture")
const asks = (noun: string) => new RegExp(String.raw`\b${MAKE}\b(?:(?!\b(?:my|your|our|this|these|those|his|her|their|its)\b)[^.?!\n]){0,40}?\b${noun}\b`, "i");

/** "image" / "video" when the message asks Perri to create one, else null. ("describe this image" is not a request to make one.) */
export function mediaRequest(text: string): "image" | "video" | null {
  if (asks(VIDEO).test(text) && !/\bprompt\b/i.test(text)) return "video"; // "write a video prompt" is a text task
  if (asks(IMAGE).test(text) && !/\bprompt\b/i.test(text)) return "image";
  // "draw / paint / sketch a cat" is a picture even without the word image ("draw a conclusion" isn't)
  if (/\b(?:draw|paint|sketch|illustrate)\s+(?:me\s+|us\s+)?(?:a|an|the|some|my)\s+(?!(?:conclusions?|lines?|comparisons?|parallels?|distinctions?|attention|plan|blank)\b)\w/i.test(text) && !/\bprompt\b/i.test(text)) return "image";
  return null;
}

/* ---------- video: Claude Opus 5.5 writes the shot, Perri renders it with Wan 3.0 (server/videos.ts) ---------- */
export const VIDEO_WRITER = "anthropic/claude-opus-5.5";
export const VIDEO_RENDERER_NAME = "Wan 3.0";
export const VIDEO_LENGTHS = [5, 10, 15] as const;
export const VIDEO_QUALITIES = ["480p", "720p", "1080p"] as const;
export const VIDEO_SHAPES = ["16:9", "9:16", "1:1"] as const;
export const VIDEO_USD_PER_SECOND: Record<string, number> = { "480p": 0.05, "720p": 0.1, "1080p": 0.2 }; // keep in step with server/videos.ts

/** Added to Opus 5.5's instructions when the user asks for a video. */
export const VIDEO_BRIEF = `# The user wants a video
Perri will render it with a video model (${VIDEO_RENDERER_NAME}) from the prompt you write — do not say you can't make videos.
Answer in exactly this shape:
1. One short sentence about the idea.
2. The final prompt in a fenced code block tagged video (\`\`\`video … \`\`\`): 60–150 words, present tense, one continuous shot — subject, action, setting, camera movement, lighting, mood, and sound.
3. A last line: Length: N s · Shape: 16:9 or 9:16 or 1:1 (N from 5 to 15; 9:16 for phone/reels, 1:1 for square posts).
If the request is unclear, make sensible choices instead of asking.`;

/** The shot Opus wrote: the ```video block (else the whole reply), plus its suggested length and shape. */
export function parseVideoPlan(text: string): { prompt: string; duration?: number; aspectRatio?: string } {
  const block = text.match(/```(?:video)?\s*\n([\s\S]*?)```/i);
  const prompt = (block ? block[1] : text.replace(/^Length:.*$/gim, "")).trim();
  const len = text.match(/Length:\s*(\d{1,2})\s*s/i), shape = text.match(/Shape:\s*(16:9|9:16|1:1)/i);
  const n = len ? Math.min(15, Math.max(5, +len[1])) : undefined;
  return { prompt, ...(n ? { duration: (VIDEO_LENGTHS as readonly number[]).reduce((a, b) => (Math.abs(b - n) < Math.abs(a - n) ? b : a)) } : {}), ...(shape ? { aspectRatio: shape[1] } : {}) };
}

/* ---------- Create page ---------- */
export interface Shot { text: string; seconds: number }
export const MAX_SHOTS = 6;
/** Reference pictures one video can take (server/videos.ts enforces it). */
export const MAX_REFERENCES = 4;
/** Multi-shot: the shots become one timecoded prompt for a single generation, with one hard cut at each boundary. */
export function multiShotPrompt(shots: Shot[]): { prompt: string; seconds: number } {
  const used = shots.map(s => ({ text: s.text.trim(), seconds: Math.max(1, Math.round(s.seconds)) })).filter(s => s.text);
  let t = 0;
  const parts = used.map((s, i) => { const from = t; t += s.seconds; return `Shot ${i + 1} (${from}–${t}s): ${s.text}`; });
  if (used.length < 2) return { prompt: used[0]?.text || "", seconds: t };
  return { prompt: `One continuous ${t}-second video in ${used.length} shots, with exactly one hard cut at each timecode and no cuts inside a shot.\n\n${parts.join("\nHARD CUT.\n")}`, seconds: t };
}
/** The allowed length nearest to the wanted one (models only take certain lengths). */
export const nearestLength = (allowed: number[], want: number) => allowed.reduce((a, b) => (Math.abs(b - want) < Math.abs(a - want) ? b : a), allowed[0]);
/** Shapes the image models take (OpenRouter image_config.aspect_ratio). */
export const IMAGE_SHAPES = ["1:1", "16:9", "9:16", "4:3", "3:4"] as const;

/* ---------- Seamless Episode: an episode made of clips, each continuing from the last frame of the one before ---------- */
export interface PlannedClip { shot: string; handoff: string; seconds: number; sceneCut: boolean }
export const MAX_CLIPS = 20;
/** Claude's clip plan → clips. Takes the JSON array even inside a code fence or with words around it; if there's no
    usable JSON, each paragraph / numbered line becomes a clip. The first clip never counts as a scene cut. */
export function parseClipPlan(text: string, defaultSeconds: number): PlannedClip[] {
  const secs = (v: unknown) => { const n = Math.round(Number(v)); return n >= 1 && n <= 30 ? n : defaultSeconds; };
  let out: PlannedClip[] = [];
  const a = text.indexOf("["), b = text.lastIndexOf("]");
  if (a >= 0 && b > a) {
    try {
      const arr = JSON.parse(text.slice(a, b + 1)) as unknown[];
      if (Array.isArray(arr)) out = arr.flatMap(x => {
        const o = (x || {}) as Record<string, unknown>, shot = typeof o.shot === "string" ? o.shot.trim() : typeof x === "string" ? x.trim() : "";
        return shot ? [{ shot, handoff: typeof o.handoff === "string" ? o.handoff.trim() : "", seconds: secs(o.seconds), sceneCut: o.sceneCut === true }] : [];
      });
    } catch { /* not JSON: fall back below */ }
  }
  if (!out.length) out = text.replace(/```\w*/g, "").split(/\n\s*\n|\n(?=\s*(?:\d+[.)]|[-*•])\s)/).map(s => s.replace(/^\s*(?:\d+[.)]|[-*•])\s*/, "").trim()).filter(s => s.length > 8)
    .map(shot => ({ shot, handoff: "", seconds: defaultSeconds, sceneCut: false }));
  return out.slice(0, MAX_CLIPS).map((c, i) => (i === 0 ? { ...c, sceneCut: false } : c));
}
/** The prompt for one clip. Chained clips start from the previous clip's last frame and carry its handoff action on. */
export function chainPrompt(shot: string, prevHandoff: string, fromFrame: boolean, correction = "") {
  const base = fromFrame ? `Continue seamlessly from the first frame (the previous shot's last frame)${prevHandoff.trim() ? ` — ${prevHandoff.trim().replace(/\.$/, "")}` : ""}. Same characters, wardrobe, props, lighting and screen direction. ${shot.trim()}` : shot.trim();
  return correction.trim() ? `${base}\n\nCorrection: ${correction.trim()}` : base;
}
export type SeamState = "pass" | "flag" | "scene" | "pending";
/** The seam from one clip into the next: a scene cut, or reviewed (passed/flagged), or still pending (not rendered or not reviewed). */
export function seamState(next: { sceneCut: boolean }, review: { status: "pending" | "passed" | "flagged" }, bothReady: boolean): SeamState {
  if (next.sceneCut) return "scene";
  if (!bothReady) return "pending";
  return review.status === "passed" ? "pass" : review.status === "flagged" ? "flag" : "pending";
}
/** The design's continuity checklist for a seam (Seam QC). */
export const SEAM_CHECKS = ["Same characters present, nothing extra", "Positions and facing match", "Hands hold the same props, props at true scale",
  "Wounds, dirt and wardrobe match", "Handoff action continues, same direction of motion", "New angle and shot size at the cut",
  "Camera stays on the same side of the action line", "Faces match the character", "Dialogue verbatim, no narration audio"];
/** "3:25" */
export const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;

/* ---------- Create page references: named characters, locations and props ---------- */
export interface RefLike { id: string; kind: "character" | "location" | "prop"; name: string; desc: string; images: string[] }
const reEsc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const mentionAt = (prompt: string, name: string) => { const m = new RegExp(`@${reEsc(name.trim())}(?![\\w-])`, "i").exec(prompt); return m ? m.index : -1; };
/** Which references go along, in order — the ones @mentioned in the prompt first (in the order they're mentioned), then
    the rest — and which of their pictures are sent (at most `max`, one per reference before anyone's second picture). */
export function pickReferences<T extends RefLike>(refs: T[], prompt: string, max: number) {
  const named = refs.filter(r => r.name.trim());
  const at = new Map(named.map(r => [r.id, mentionAt(prompt, r.name)]));
  const ordered = [...refs.filter(r => (at.get(r.id) ?? -1) >= 0).sort((a, b) => at.get(a.id)! - at.get(b.id)!), ...refs.filter(r => (at.get(r.id) ?? -1) < 0)];
  const pictures: { ref: T; key: string }[] = [];
  for (let round = 0; pictures.length < max && ordered.some(r => r.images.length > round); round++)
    for (const r of ordered) if (r.images[round] && pictures.length < max) pictures.push({ ref: r, key: r.images[round] });
  return { ordered, pictures };
}
/** The words that go with the prompt, so every model keeps each reference the same (pictures numbered as sent). */
export function referencesBrief(ordered: RefLike[], pictures: { ref: RefLike }[]) {
  if (!ordered.length) return "";
  const lines = ordered.map(r => {
    const nums = pictures.map((p, k) => (p.ref.id === r.id ? k + 1 : 0)).filter(Boolean);
    const who = `${r.name.trim() || "Unnamed reference"} (${r.kind})`;
    return `- ${nums.length ? `${nums.map(n => `Image ${n}`).join(" & ")} = ` : ""}${who}${r.desc.trim() ? `: ${r.desc.trim().replace(/\.$/, "")}` : ""}`;
  });
  return `References — keep them exactly as described${pictures.length ? " and pictured" : ""}:\n${lines.join("\n")}`;
}
/** "@Mira walks in" → "Mira walks in" for the references that are on this video. */
export const stripMentions = (prompt: string, refs: RefLike[]) =>
  refs.filter(r => r.name.trim()).reduce((p, r) => p.replace(new RegExp(`@(${reEsc(r.name.trim())})(?![\\w-])`, "gi"), "$1"), prompt);
