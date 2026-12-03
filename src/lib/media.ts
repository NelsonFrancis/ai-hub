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
