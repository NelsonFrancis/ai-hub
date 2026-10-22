/* "Most popular" in the model picker: each family's newest model, without Pro/mini/batch/dated variants. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { pickPopular } from "../../src/lib/popular";

// a slice of the real OpenRouter catalogue, newest first (created counts down)
const IDS = [
  "openai/gpt-6.1-sol-pro", "openai/gpt-6.1-sol-pro:batch", "openai/gpt-6.1-sol", "openai/gpt-6.1-sol:batch", "openai/gpt-6-luna-pro", "openai/gpt-6-luna", "openai/gpt-5-mini",
  "anthropic/claude-haiku-5.5", "anthropic/claude-sonnet-5.5", "anthropic/claude-opus-5.5", "anthropic/claude-sonnet-5", "anthropic/claude-fable-5.1",
  "google/gemini-4-argon", "google/gemini-4-argon:batch", "google/gemini-nano-banana-2.1", "google/gemini-3.8-flash", "google/gemini-3.7-flash",
  "x-ai/grok-4.7", "x-ai/grok-4.6", "x-ai/grok-build-0.1", "x-ai/grok-4.20-multi-agent",
  "deepseek/deepseek-v4.1-flash-1017", "deepseek/deepseek-v4.1-flash", "deepseek/deepseek-v4-flash-vision-exp", "deepseek/deepseek-v4-pro",
  "perplexity/sonar-pro-search", "perplexity/sonar-reasoning-pro", "perplexity/sonar-pro", "perplexity/sonar",
  "meta-llama/llama-guard-4-12b", "meta-llama/llama-4-maverick", "meta-llama/llama-4-scout",
  "qwen/qwen3.8-max-prime", "qwen/qwen3.8-max-0902", "qwen/qwen3.8-flash",
  "moonshotai/kimi-k3", "moonshotai/kimi-k3:batch", "moonshotai/kimi-k2.7-code",
  "mistralai/mistral-large-4-0", "mistralai/mistral-medium-3-5",
];
const models = IDS.map((id, k) => ({ id, created: 10_000 - k }));

test("most popular: one current model per popular family, in a fixed order", () => {
  assert.deepEqual(pickPopular(models), [
    "openai/gpt-6.1-sol", "anthropic/claude-sonnet-5.5", "google/gemini-4-argon", "anthropic/claude-opus-5.5", "x-ai/grok-4.7",
    "deepseek/deepseek-v4.1-flash", "google/gemini-3.8-flash", "anthropic/claude-haiku-5.5", "google/gemini-nano-banana-2.1",
    "perplexity/sonar-pro", "meta-llama/llama-4-maverick", "qwen/qwen3.8-max-prime", "moonshotai/kimi-k3", "mistralai/mistral-large-4-0",
  ]);
});

test("most popular: a new version takes over, missing families are skipped, fallbacks apply", () => {
  const newer = [{ id: "openai/gpt-7", created: 20_000 }, { id: "openai/gpt-7-pro", created: 20_001 }, ...models];
  assert.equal(pickPopular(newer)[0], "openai/gpt-7");
  const few = [{ id: "anthropic/claude-sonnet-5.5", created: 2 }, { id: "perplexity/sonar", created: 1 }];
  assert.deepEqual(pickPopular(few), ["anthropic/claude-sonnet-5.5", "perplexity/sonar"]);
  assert.deepEqual(pickPopular([]), []);
});
