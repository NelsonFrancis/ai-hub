/* Customer-facing error text: never the AI provider's name or links; out-of-credit errors read the same everywhere. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { userMessage, isCreditsError, CREDITS_MESSAGE, SERVICE_MESSAGE, BUSY_MESSAGE } from "../errors";

test("errors: the provider's limit message becomes 'not enough credits'", () => {
  const raw = "Key limit exceeded (total limit). Manage it using https://openrouter.ai/workspaces/default/keys/ba7e96f6d532 $5.07 of $4.67 used; does not reset.";
  assert.equal(userMessage(403, raw), CREDITS_MESSAGE);
  assert.equal(userMessage(402, ""), CREDITS_MESSAGE);
  assert.equal(userMessage(0, "This request requires more credits, or fewer max_tokens. You can only afford 120"), CREDITS_MESSAGE);
  assert.ok(isCreditsError(raw));
});

test("errors: our own budget message (with the numbers) is kept, and still counts as a credits error", () => {
  const ours = "This video needs ≈ 1,294 credits; you have 1,120 left this month. Choose a shorter clip or lower quality, or top up on Plans & credits.";
  assert.equal(userMessage(402, ours), ours); assert.ok(isCreditsError(ours));
});

test("errors: Perri's own empty balance, rate limits, provider names and links are all replaced", () => {
  assert.equal(userMessage(402, "Insufficient balance: add more credits"), SERVICE_MESSAGE);
  assert.equal(userMessage(429, "Rate limit exceeded upstream"), BUSY_MESSAGE);
  // other limits aren't about credits: the model's own message is shown
  for (const m of ["Reference image size limit exceeded", "Prompt exceeded the maximum length limit", "Too many input images: limit reached"]) {
    assert.ok(!isCreditsError(m), m); assert.equal(userMessage(400, m), m);
  }
  for (const raw of ["OpenRouter error 500", "See https://example.com/docs", "", "Upstream error from www.provider.com"]) {
    const m = userMessage(500, raw); assert.doesNotMatch(m, /openrouter|https?:|www\./i); assert.match(m, /^Something went wrong on our side/);
  }
});

test("errors: a plain model message (e.g. a content refusal) passes through", () => {
  assert.equal(userMessage(400, "This prompt was flagged by the content policy."), "This prompt was flagged by the content policy.");
});
