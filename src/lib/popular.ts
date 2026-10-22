/* "Most popular" in the model picker. OpenRouter's catalogue has no popularity field (it's ordered by release), so this is
   a curated list of the most-used model families (from OpenRouter's usage rankings — review it now and then).
   Each family resolves to its newest matching model, so new versions show up without a code change. */

interface Family { name: string; match: RegExp[]; not?: RegExp }
export const POPULAR_FAMILIES: Family[] = [
  { name: "ChatGPT", match: [/^openai\/gpt-\d/], not: /pro|mini|nano|audio|search|realtime|codex|oss|image|turbo|instruct|-\d{4}/ },
  { name: "Claude Sonnet", match: [/^anthropic\/claude-sonnet/] },
  { name: "Gemini", match: [/^google\/gemini-\d/], not: /flash|lite|image|nano-banana|tts|embedding|live|exp/ },
  { name: "Claude Opus", match: [/^anthropic\/claude-opus/] },
  { name: "Grok", match: [/^x-ai\/grok-\d/], not: /multi-agent|build|code|mini|vision|fast/ },
  { name: "DeepSeek", match: [/^deepseek\/deepseek-v\d/], not: /vision|exp|-\d{4}$/ },
  { name: "Gemini Flash", match: [/^google\/gemini-[\d.]+-flash$/] },
  { name: "Claude Haiku", match: [/^anthropic\/claude-haiku/] },
  { name: "Nano Banana", match: [/^google\/.*nano-banana/] },
  { name: "Perplexity", match: [/^perplexity\/sonar-pro$/, /^perplexity\/sonar$/] },
  { name: "Llama", match: [/^meta-llama\/llama-\d/], not: /guard/ },
  { name: "Qwen", match: [/^qwen\/qwen[\d.]+-max/], not: /-\d{4}$/ },
  { name: "Kimi", match: [/^moonshotai\/kimi-k[\d.]+$/] },
  { name: "Mistral Large", match: [/^mistralai\/mistral-large/] },
];

/** Each family's newest model (first pattern that matches anything wins), skipping :batch/:free variants and families with no match. */
export function pickPopular(models: { id: string; created: number }[]): string[] {
  const live = models.filter(m => !m.id.includes(":"));
  const out: string[] = [];
  for (const f of POPULAR_FAMILIES) {
    for (const re of f.match) {
      const best = live.filter(m => re.test(m.id) && !f.not?.test(m.id)).sort((a, b) => b.created - a.created)[0];
      if (best) { if (!out.includes(best.id)) out.push(best.id); break; }
    }
  }
  return out;
}
