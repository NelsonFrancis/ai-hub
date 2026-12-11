/* Create page style tiles: the lines they add to a prompt. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { STYLES, STYLE_KEYS, styleLines, withStyle, presetOf } from "../../src/lib/styles";

test("styles: Auto and unknown choices add nothing", () => {
  assert.equal(styleLines({}, "video"), "");
  assert.equal(styleLines({ film: "auto", camera: "nope" }, "video"), "");
  assert.equal(presetOf("camera", "nope").id, "auto");
});

test("styles: each choice adds one labelled line, in tile order", () => {
  const out = styleLines({ light: "golden-hour", camera: "push", film: "35mm" }, "video").split("\n");
  assert.deepEqual(out.map(l => l.split(":")[0]), ["Look", "Camera", "Lighting"]);
  assert.match(out[1], /^Camera: slow, steady push-in toward the subject\.$/);
});

test("styles: pictures take only palette and lighting", () => {
  assert.deepEqual(STYLE_KEYS.image, ["palette", "light"]);
  assert.equal(styleLines({ camera: "push", film: "vhs", palette: "pastel" }, "image"), "Colour palette: soft pastel palette, light pinks, mint and lavender.");
});

test("styles: every list starts with Auto and has unique ids", () => {
  for (const s of Object.values(STYLES)) {
    assert.equal(s.presets[0].id, "auto");
    assert.equal(new Set(s.presets.map(p => p.id)).size, s.presets.length);
    assert.ok(s.presets.slice(1).every(p => p.line && p.label && p.swatch));
  }
});

test("styles: the prompt is trimmed, never the style lines, to stay within the cap", () => {
  const lines = styleLines({ camera: "orbit", light: "fire" }, "video");
  const out = withStyle("x".repeat(5000), lines, 4000);
  assert.ok(out.length <= 4000);
  assert.ok(out.endsWith(lines));
  assert.equal(withStyle("A fox in snow", "", 4000), "A fox in snow");
});
