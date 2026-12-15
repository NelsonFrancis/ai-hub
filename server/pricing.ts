/* Plan prices — THE one place to change them. Shared by the server (billing) and the app (Plans page).
   Changing a price is safe: the server creates a new Razorpay plan for the new amount; existing subscribers keep theirs.

   How the numbers work:
   - Each customer gets an OpenRouter key capped at `credits × USD_PER_CREDIT` per month (fee excluded: OpenRouter's
     5.5% is charged when you buy credit, not per use). A key can never spend more than that, whatever the model.
   - 1 credit ≈ 1 token on typical models (planned blend ≈ $4.67 per 1M tokens). Premium models use credits faster. */

export const USD_PER_CREDIT = 1.4 / 300_000;

/** Currencies a visitor can pay in. Anyone else sees USD (their bank converts). All use 2 decimal places. */
export const CURRENCIES = ["INR", "USD", "EUR", "GBP", "AED", "SGD", "AUD", "CAD"] as const;
export type Currency = typeof CURRENCIES[number];
export const isCurrency = (x: unknown): x is Currency => typeof x === "string" && (CURRENCIES as readonly string[]).includes(x);

export interface Tier {
  name: string; credits: number; description: string;
  /** Monthly price in each currency (whole units, taxes included). */
  prices: Record<Currency, number>;
  /** No longer sold; kept so existing subscribers still renew correctly. */
  hidden?: boolean;
  featured?: boolean;
  /** Shown on the Plans page but not for sale yet — delete the flag to start selling it. */
  comingSoon?: boolean;
}

export const TIERS = {
  starter: { name: "Starter", credits: 300_000, description: "Chat with every AI, plus a few short test videos.",
    prices: { INR: 499, USD: 8, EUR: 8, GBP: 7, AED: 29, SGD: 11, AUD: 12, CAD: 11 } },
  creator: { name: "Creator", credits: 1_000_000, description: "For regular writing, scripts and production prompts, with some video.",
    prices: { INR: 1499, USD: 19, EUR: 18, GBP: 16, AED: 69, SGD: 25, AUD: 29, CAD: 26 } },
  video: { name: "Video", credits: 2_600_000, description: "Made for video: about 2 minutes of 720p clips a month, plus chat.", featured: true,
    prices: { INR: 1999, USD: 24, EUR: 22, GBP: 19, AED: 89, SGD: 32, AUD: 37, CAD: 33 } },
  videopro: { name: "Video Pro", credits: 6_850_000, description: "For regular creators: about 5 minutes of 720p clips a month, or fewer on premium models.",
    prices: { INR: 4999, USD: 59, EUR: 55, GBP: 49, AED: 219, SGD: 79, AUD: 89, CAD: 79 } },
  // not sold (never launched; kept hidden so nothing that names them breaks)
  pro: { name: "Pro", credits: 3_000_000, description: "For daily heavy use across premium models.", hidden: true,
    prices: { INR: 4999, USD: 59, EUR: 55, GBP: 49, AED: 219, SGD: 79, AUD: 89, CAD: 79 } },
  studio: { name: "Studio", credits: 12_000_000, description: "For all-day professional use: long documents and many comparisons.", hidden: true,
    prices: { INR: 19999, USD: 229, EUR: 215, GBP: 189, AED: 849, SGD: 299, AUD: 349, CAD: 309 } },
  // legacy (pre-launch test plan)
  basic: { name: "Basic", credits: Math.round(2 / (1.4 / 300_000)), description: "", hidden: true,
    prices: { INR: 500, USD: 6, EUR: 6, GBP: 5, AED: 22, SGD: 8, AUD: 9, CAD: 8 } },
} satisfies Record<string, Tier>;

export type TierId = keyof typeof TIERS;
export const isTier = (x: unknown): x is TierId => typeof x === "string" && Object.prototype.hasOwnProperty.call(TIERS, x);
/** Monthly OpenRouter spending cap in USD, rounded to cents. */
export const tierUsd = (id: TierId) => Math.round(TIERS[id].credits * USD_PER_CREDIT * 100) / 100;
/** Seconds of video these credits buy at a given price per second (default: 720p on a value model, $0.10 a second). */
export const videoSeconds = (credits: number, usdPerSecond = 0.1) => Math.floor((credits * USD_PER_CREDIT) / usdPerSecond + 1e-9);
export const visibleTiers = () => (Object.keys(TIERS) as TierId[]).filter(id => !(TIERS[id] as Tier).hidden);

/** One-time credit top-ups for customers with an active plan: added to the current month, expire at the next renewal. */
export const TOPUPS = {
  small: { credits: 100_000, prices: { INR: 199, USD: 3, EUR: 3, GBP: 3, AED: 11, SGD: 4, AUD: 5, CAD: 4 } },
  medium: { credits: 300_000, prices: { INR: 549, USD: 8, EUR: 8, GBP: 7, AED: 29, SGD: 11, AUD: 12, CAD: 11 } },
  large: { credits: 1_000_000, prices: { INR: 1699, USD: 21, EUR: 20, GBP: 17, AED: 79, SGD: 29, AUD: 32, CAD: 29 } },
} satisfies Record<string, { credits: number; prices: Record<Currency, number> }>;
export type TopupId = keyof typeof TOPUPS;
export const isTopup = (x: unknown): x is TopupId => typeof x === "string" && Object.prototype.hasOwnProperty.call(TOPUPS, x);

/** Free trial for accounts that never bought a plan: this many replies, on these fast models, from a key capped at TRIAL_USD. */
export const TRIAL_MESSAGES = 10;
export const TRIAL_USD = 0.1;
export const TRIAL_MODELS = [
  "anthropic/claude-haiku-4.5", "openai/gpt-6-luna", "google/gemini-3.5-flash-lite", "deepseek/deepseek-v4-flash", "deepseek/deepseek-v4-pro",
  "mistralai/mistral-large-2512", "meta-llama/llama-3.3-70b-instruct", "google/gemma-4-31b-it",
];
/** Longest trial reply, so ten messages always fit inside TRIAL_USD. */
export const TRIAL_REPLY_TOKENS = 1500;
