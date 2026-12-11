/* Create page style tiles: Film setup, Camera, Color palette and Lighting. Each choice adds one line to the prompt;
   Auto adds nothing. Pure, unit-tested. */

export interface StylePreset { id: string; label: string; line: string; swatch: string }
export type StyleKey = "film" | "camera" | "palette" | "light";
export type StylePicks = Partial<Record<StyleKey, string>>;

const AUTO: StylePreset = { id: "auto", label: "Auto", line: "", swatch: "linear-gradient(135deg,#3a3a40,#1d1d22)" };

export const STYLES: Record<StyleKey, { title: string; prefix: string; presets: StylePreset[] }> = {
  film: { title: "Film setup", prefix: "Look", presets: [AUTO,
    { id: "digital", label: "Digital cinema", line: "clean digital cinema camera, sharp detail, natural skin tones, shallow depth of field", swatch: "linear-gradient(135deg,#9fb4c8,#3b4a5a)" },
    { id: "35mm", label: "35mm film", line: "shot on 35mm film, fine organic grain, gentle halation, rich film colour", swatch: "linear-gradient(135deg,#d9a46a,#5b3a22)" },
    { id: "16mm", label: "16mm documentary", line: "16mm documentary look, visible grain, soft focus fall-off, observational framing", swatch: "linear-gradient(135deg,#b9a77f,#4d4431)" },
    { id: "anamorphic", label: "Anamorphic widescreen", line: "anamorphic lens, oval bokeh, horizontal lens flares, cinematic widescreen framing", swatch: "linear-gradient(135deg,#6aa8ff,#1b2a55)" },
    { id: "vhs", label: "Vintage VHS", line: "vintage VHS camcorder look, soft image, colour bleed, scan lines, date-stamp feel", swatch: "linear-gradient(135deg,#ff6fb5,#3a2a7a)" },
    { id: "bw", label: "Black & white film", line: "black and white film, deep blacks, silver highlights, fine grain", swatch: "linear-gradient(135deg,#e6e6e6,#202020)" },
    { id: "imax", label: "Large-format IMAX look", line: "large-format IMAX look, immense detail, wide field of view, crisp edge-to-edge sharpness", swatch: "linear-gradient(135deg,#7fd3ff,#0d3b5c)" },
  ] },
  camera: { title: "Camera", prefix: "Camera", presets: [AUTO,
    { id: "static", label: "Locked-off static", line: "locked-off static shot on a tripod, no camera movement", swatch: "linear-gradient(135deg,#8892a6,#2c3140)" },
    { id: "push", label: "Slow push-in", line: "slow, steady push-in toward the subject", swatch: "linear-gradient(135deg,#5ec2ff,#1d3d66)" },
    { id: "pull", label: "Pull-out reveal", line: "slow pull-out that reveals the wider scene", swatch: "linear-gradient(135deg,#6fe0c0,#1d4d44)" },
    { id: "track", label: "Tracking alongside", line: "smooth tracking shot moving alongside the subject", swatch: "linear-gradient(135deg,#ffc35e,#5a3b12)" },
    { id: "handheld", label: "Handheld", line: "handheld camera, subtle natural shake, intimate and immediate", swatch: "linear-gradient(135deg,#ff8f6b,#4d2316)" },
    { id: "orbit", label: "Orbit", line: "camera slowly orbits around the subject", swatch: "linear-gradient(135deg,#b78bff,#33205e)" },
    { id: "crane", label: "Crane up", line: "crane shot rising up and over the scene", swatch: "linear-gradient(135deg,#9be37a,#28451c)" },
    { id: "drone", label: "Drone aerial", line: "high aerial drone shot gliding over the landscape", swatch: "linear-gradient(135deg,#7cc8ff,#2f5d3a)" },
    { id: "fpv", label: "FPV fly-through", line: "fast FPV drone fly-through, swooping close past objects", swatch: "linear-gradient(135deg,#ff5f8f,#2a1640)" },
  ] },
  palette: { title: "Color palette", prefix: "Colour palette", presets: [AUTO,
    { id: "teal-orange", label: "Teal & orange", line: "teal and orange grade, warm skin against cool shadows", swatch: "linear-gradient(135deg,#1fb5b0 50%,#ff8a3d 50%)" },
    { id: "golden", label: "Warm golden", line: "warm golden tones, honey highlights, soft amber shadows", swatch: "linear-gradient(135deg,#ffd27a,#b8661c)" },
    { id: "cool", label: "Cool blue", line: "cool blue palette, steel and slate tones", swatch: "linear-gradient(135deg,#9cc7ff,#23406e)" },
    { id: "pastel", label: "Pastel", line: "soft pastel palette, light pinks, mint and lavender", swatch: "linear-gradient(135deg,#ffc8dd,#bde0fe 50%,#cdb4db)" },
    { id: "muted", label: "Muted desaturated", line: "muted, desaturated colours, earthy greys, understated", swatch: "linear-gradient(135deg,#a8a397,#55524b)" },
    { id: "noir", label: "High-contrast noir", line: "high-contrast noir, inky blacks, hard highlights, almost monochrome", swatch: "linear-gradient(135deg,#f2f2f2,#000 70%)" },
    { id: "neon", label: "Neon magenta & cyan", line: "saturated neon magenta and cyan, glowing colour against dark", swatch: "linear-gradient(135deg,#ff2bd6,#18e0ff)" },
    { id: "earthy", label: "Earthy natural", line: "earthy natural palette, greens, browns and ochre", swatch: "linear-gradient(135deg,#8fae5d,#6b4a2b)" },
  ] },
  light: { title: "Lighting", prefix: "Lighting", presets: [AUTO,
    { id: "golden-hour", label: "Golden hour", line: "golden-hour sunlight, low warm sun, long soft shadows", swatch: "linear-gradient(135deg,#ffcf6b,#e0603a)" },
    { id: "overcast", label: "Soft overcast", line: "soft overcast daylight, even and shadowless", swatch: "linear-gradient(135deg,#d7dde3,#8a949e)" },
    { id: "midday", label: "Hard midday sun", line: "hard midday sun, crisp shadows, bright highlights", swatch: "linear-gradient(135deg,#fff3a8,#f2b300)" },
    { id: "blue-hour", label: "Blue hour", line: "blue-hour twilight, deep blue ambient light with warm practical lights", swatch: "linear-gradient(135deg,#5a7bd8,#1a1f4d)" },
    { id: "neon-night", label: "Neon night", line: "night lit by neon signs, coloured reflections on wet surfaces", swatch: "linear-gradient(135deg,#ff3fa4,#2b1a66)" },
    { id: "fire", label: "Firelight", line: "flickering candle and firelight, warm pools of light in darkness", swatch: "linear-gradient(135deg,#ffb347,#4a1a05)" },
    { id: "low-key", label: "Low-key dramatic", line: "low-key dramatic lighting, strong single key light, deep shadows", swatch: "linear-gradient(135deg,#6b6b6b,#050505 60%)" },
    { id: "high-key", label: "High-key studio", line: "bright high-key studio lighting, clean and evenly lit", swatch: "linear-gradient(135deg,#ffffff,#cfd6dd)" },
    { id: "volumetric", label: "Volumetric light rays", line: "volumetric light rays through haze, visible beams", swatch: "linear-gradient(135deg,#f6e7b0,#3d3a2a)" },
  ] },
};

/** Which tiles each tab shows: images have no camera movement or film setup. */
export const STYLE_KEYS: Record<"video" | "image", StyleKey[]> = { video: ["film", "camera", "palette", "light"], image: ["palette", "light"] };

export const presetOf = (key: StyleKey, id?: string) => STYLES[key].presets.find(p => p.id === id) || AUTO;

/** The lines a tab's choices add to the prompt ("Camera: slow, steady push-in…"); Auto and unknown choices add none. */
export function styleLines(picks: StylePicks, kind: "video" | "image"): string {
  return STYLE_KEYS[kind].map(k => { const p = presetOf(k, picks[k]); return p.line ? `${STYLES[k].prefix}: ${p.line}.` : ""; }).filter(Boolean).join("\n");
}

/** The prompt plus the style lines, kept within `cap` characters by trimming the prompt (never the style lines). */
export function withStyle(prompt: string, lines: string, cap = 4000): string {
  if (!lines) return prompt.slice(0, cap);
  const room = Math.max(0, cap - lines.length - 2);
  return `${prompt.slice(0, room)}\n\n${lines}`;
}
