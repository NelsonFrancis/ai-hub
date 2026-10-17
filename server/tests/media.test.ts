/* Created images in OpenRouter replies, and telling "make me a picture / a video" from other messages. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { imagesIn, mediaRequest } from "../../src/lib/media";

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
