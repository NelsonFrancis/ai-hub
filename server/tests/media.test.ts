/* Created images in OpenRouter replies, and telling "make me a picture / a video" from other messages. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { imagesIn, mediaRequest, multiShotPrompt, nearestLength, parseClipPlan, chainPrompt, seamState, clock, SEAM_CHECKS, pickReferences, referencesBrief, stripMentions } from "../../src/lib/media";

const PNG = "data:image/png;base64,iVBORw0KGgo=";

test("media: pictures are found in streamed chunks and in a final message", () => {
  assert.deepEqual(imagesIn({ choices: [{ delta: { images: [{ type: "image_url", image_url: { url: PNG } }] } }] }), [PNG]);
  assert.deepEqual(imagesIn({ choices: [{ message: { images: [{ image_url: { url: "https://cdn.example.com/a.jpg" } }] } }] }), ["https://cdn.example.com/a.jpg"]);
  assert.deepEqual(imagesIn({ choices: [{ delta: {} }] }), []);
  assert.deepEqual(imagesIn({}), []);
  assert.deepEqual(imagesIn({ choices: [{ delta: { images: [{ image_url: { url: "javascript:alert(1)" } }] } }] }), [], "only real image URLs");
});

test("media: requests to create a picture or a video are recognised; other messages aren't", () => {
  for (const t of ["create me a image of an old man going to office", "Generate a logo for my bakery", "can you draw a cat on a skateboard", "make a poster for our launch", "Design a YouTube thumbnail for my vlog"])
    assert.equal(mediaRequest(t), "image", t);
  for (const t of ["create a video of a sunset over Goa", "make a short animation of a bouncing ball", "generate a reel for instagram"])
    assert.equal(mediaRequest(t), "video", t);
  for (const t of ["describe this image", "what is in this picture?", "write a video prompt for Kling: a man walking", "create an image prompt for Midjourney", "how do I make my photos sharper", "explain how videos are compressed"])
    assert.equal(mediaRequest(t), null, t);
});

test("create page: shots become one timecoded prompt; one shot stays as written", () => {
  const r = multiShotPrompt([{ text: "A bee lands on a sunflower", seconds: 3 }, { text: " ", seconds: 3 }, { text: "The farmer looks up", seconds: 4.4 }]);
  assert.equal(r.seconds, 7);
  assert.equal(r.prompt, "One continuous 7-second video in 2 shots, with exactly one hard cut at each timecode and no cuts inside a shot.\n\nShot 1 (0–3s): A bee lands on a sunflower\nHARD CUT.\nShot 2 (3–7s): The farmer looks up");
  assert.deepEqual(multiShotPrompt([{ text: "Only one", seconds: 5 }]), { prompt: "Only one", seconds: 5 });
  assert.equal(nearestLength([4, 6, 8], 7), 6); assert.equal(nearestLength([4, 6, 8], 20), 8); assert.equal(nearestLength([5, 10], 1), 5);
});

test("episode: Claude's clip plan is read from JSON, even fenced or with words around it", () => {
  const plan = 'Here is the plan:\n```json\n[{"shot":"Mira walks to the iron gate at night","handoff":"Mira reaches for the iron latch","seconds":6},{"shot":"Kade steps through the archway","handoff":"","seconds":99,"sceneCut":true},{"shot":"  "}]\n```';
  assert.deepEqual(parseClipPlan(plan, 5), [
    { shot: "Mira walks to the iron gate at night", handoff: "Mira reaches for the iron latch", seconds: 6, sceneCut: false },
    { shot: "Kade steps through the archway", handoff: "", seconds: 5, sceneCut: true }]);
  assert.equal(parseClipPlan('[{"shot":"Opening shot of the vault","sceneCut":true}]', 5)[0].sceneCut, false, "the first clip is never a scene cut");
  assert.deepEqual(parseClipPlan("1. A bee lands on a sunflower\n2. The farmer looks up at the sky\n3. ok", 4).map(c => c.shot), ["A bee lands on a sunflower", "The farmer looks up at the sky"], "no JSON: one clip per numbered line");
  assert.equal(parseClipPlan(JSON.stringify(Array.from({ length: 30 }, (_, i) => ({ shot: "Shot number " + i }))), 5).length, 20);
});

test("episode: chained prompts carry the handoff on; seams read as scene cut, pending, passed or flagged", () => {
  assert.equal(chainPrompt("Kade turns to Mira.", "Mira reaches for the iron latch.", true),
    "Continue seamlessly from the first frame (the previous shot's last frame) — Mira reaches for the iron latch. Same characters, wardrobe, props, lighting and screen direction. Kade turns to Mira.");
  assert.equal(chainPrompt("Cut to the lower vault.", "ignored", false), "Cut to the lower vault.");
  assert.match(chainPrompt("A", "", true, "keep the torch in his right hand"), /\n\nCorrection: keep the torch in his right hand$/);
  assert.equal(seamState({ sceneCut: true }, { status: "passed" }, true), "scene");
  assert.equal(seamState({ sceneCut: false }, { status: "passed" }, false), "pending");
  assert.equal(seamState({ sceneCut: false }, { status: "flagged" }, true), "flag");
  assert.equal(seamState({ sceneCut: false }, { status: "pending" }, true), "pending");
  assert.equal(clock(205), "3:25"); assert.equal(SEAM_CHECKS.length, 9);
});

test("references: @mentioned first, at most four pictures, one per reference before anyone's second", () => {
  const mira = { id: "m", kind: "character" as const, name: "Mira", desc: "28, short black hair, grey wool coat.", images: ["el:m:0", "el:m:1"] };
  const gate = { id: "g", kind: "location" as const, name: "Gate hall", desc: "stone hall, iron gate", images: ["el:g:0"] };
  const torch = { id: "t", kind: "prop" as const, name: "Iron torch", desc: "", images: ["el:t:0", "el:t:1"] };
  const kade = { id: "k", kind: "character" as const, name: "Kade", desc: "35, stubble", images: ["el:k:0"] };
  const r = pickReferences([mira, gate, torch, kade], "@Gate hall at night, then @Mira lifts the @Iron torch", 4);
  assert.deepEqual(r.ordered.map(x => x.id), ["g", "m", "t", "k"]);
  assert.deepEqual(r.pictures.map(p => p.key), ["el:g:0", "el:m:0", "el:t:0", "el:k:0"]);
  assert.deepEqual(pickReferences([mira, torch], "", 4).pictures.map(p => p.key), ["el:m:0", "el:t:0", "el:m:1", "el:t:1"]);
  assert.equal(pickReferences([mira, gate], "x", 0).pictures.length, 0, "a model that takes no pictures");
  assert.equal(referencesBrief(r.ordered.slice(0, 3), r.pictures.slice(0, 3)),
    "References — keep them exactly as described and pictured:\n- Image 1 = Gate hall (location): stone hall, iron gate\n- Image 2 = Mira (character): 28, short black hair, grey wool coat\n- Image 3 = Iron torch (prop)");
  assert.equal(referencesBrief([mira], []), "References — keep them exactly as described:\n- Mira (character): 28, short black hair, grey wool coat");
  assert.equal(referencesBrief([], []), "");
  assert.equal(stripMentions("@Mira meets @mira's friend at @Gate hall; email a@Miranda.com", [mira, gate]), "Mira meets mira's friend at Gate hall; email a@Miranda.com");
});
