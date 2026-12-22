/* Plan prices — THE one place to change them. Shared by the server (billing) and the app (Plans page).
   Changing a price is safe: the server creates a new Razorpay plan for the new amount; existing subscribers keep theirs.

   How the numbers work (credit scale from Dec 2026):
   - 10 credits ≈ ₹1.04 of AI cost (Dec 2026: ×10 so plans read as 5,000+ credits), OpenRouter's 5.5% top-up fee included (at ≈ ₹85 to the dollar): USD_PER_CREDIT is what
     a credit may spend on OpenRouter. A 5 s 720p Seedance 2.5 clip ≈ 100 credits; a Nano Banana 2 Lite picture ≈ 3.
   - Each customer gets an OpenRouter key capped at `credits × USD_PER_CREDIT` per month. A key can never spend more.
   - Prices are set so each plan is cheaper per clip than the matching Higgsfield plan, and still leaves a margin after
     18% GST and Razorpay's fee (≈ 37% Starter, 32% Creator, 25% Pro, 13% Studio when every credit is used).
   - Subscriptions started before this scale keep their old monthly dollar cap (LEGACY_TIER_USD) until they end. */

export const USD_PER_CREDIT = 0.00116;
/** The old credit (≈ 1 token), for records written before the switch: top-up orders and banked referral credits. */
export const LEGACY_USD_PER_CREDIT = 1.4 / 300_000;
/** Old-scale credits → new credits (same dollar value). */
export const fromLegacyCredits = (n: number) => Math.round((n * LEGACY_USD_PER_CREDIT) / USD_PER_CREDIT);

/** Currencies a visitor can pay in. Anyone else sees USD (their bank converts). All use 2 decimal places. */
export const CURRENCIES = ["INR", "USD", "EUR", "GBP", "AED", "SGD", "AUD", "CAD"] as const;
export type Currency = typeof CURRENCIES[number];
export const isCurrency = (x: unknown): x is Currency => typeof x === "string" && (CURRENCIES as readonly string[]).includes(x);

export interface Tier {
  name: string; credits: number; description: string;
  /** Pictures, videos and voice-overs kept in the account (server/media.ts); 5 GB when not set. */
  storageGb?: number;
  /** Monthly price in each currency (whole units, taxes included). */
  prices: Record<Currency, number>;
  /** No longer sold; kept so existing subscribers still renew correctly. */
  hidden?: boolean;
  featured?: boolean;
  /** Shown on the Plans page but not for sale yet — delete the flag to start selling it. */
  comingSoon?: boolean;
}

export const TIERS = {
  starter: { name: "Starter", credits: 5000, storageGb: 5, description: "Try every AI: about 5 short Seedance clips or 150 pictures a month, plus chat.",
    prices: { INR: 1000, USD: 12, EUR: 11, GBP: 10, AED: 44, SGD: 16, AUD: 18, CAD: 17 } },
  creator: { name: "Creator", credits: 13_500, storageGb: 15, description: "For regular creators: about 13 short clips or 400 pictures a month, plus chat.",
    prices: { INR: 2499, USD: 29, EUR: 27, GBP: 24, AED: 106, SGD: 38, AUD: 44, CAD: 40 } },
  pro: { name: "Pro", credits: 30_000, storageGb: 40, description: "Made for video: about 30 short 720p clips a month, or fewer on premium models.", featured: true,
    prices: { INR: 4999, USD: 49, EUR: 46, GBP: 41, AED: 180, SGD: 65, AUD: 75, CAD: 68 } },
  studio: { name: "Studio", credits: 80_000, storageGb: 100, description: "For studios and daily production: about 80 short clips a month.",
    prices: { INR: 12999, USD: 129, EUR: 121, GBP: 108, AED: 474, SGD: 170, AUD: 197, CAD: 178 } },
  // no longer sold (old credit scale; credits shown here are the same dollar value in new credits)
  video: { name: "Video", credits: fromLegacyCredits(2_600_000), description: "", hidden: true,
    prices: { INR: 1999, USD: 24, EUR: 22, GBP: 19, AED: 89, SGD: 32, AUD: 37, CAD: 33 } },
  videopro: { name: "Video Pro", credits: fromLegacyCredits(6_850_000), description: "", hidden: true,
    prices: { INR: 4999, USD: 59, EUR: 55, GBP: 49, AED: 219, SGD: 79, AUD: 89, CAD: 79 } },
  basic: { name: "Basic", credits: fromLegacyCredits(Math.round(2 / LEGACY_USD_PER_CREDIT)), description: "", hidden: true,
    prices: { INR: 500, USD: 6, EUR: 6, GBP: 5, AED: 22, SGD: 8, AUD: 9, CAD: 8 } },
} satisfies Record<string, Tier>;

/** Monthly dollar caps of plans sold before the new credit scale, for subscriptions started then (SubRecord.capUsd unset). */
export const LEGACY_TIER_USD: Partial<Record<string, number>> = { starter: 1.4, creator: 4.67, video: 12.13, videopro: 31.97, basic: 2 };

export type TierId = keyof typeof TIERS;
export const isTier = (x: unknown): x is TierId => typeof x === "string" && Object.prototype.hasOwnProperty.call(TIERS, x);
/** Monthly OpenRouter spending cap in USD, rounded to cents. */
export const tierUsd = (id: TierId) => Math.round(TIERS[id].credits * USD_PER_CREDIT * 100) / 100;
/** Seconds of video these credits buy at a given price per second (default: 720p on a value model, $0.10 a second). */
export const videoSeconds = (credits: number, usdPerSecond = 0.1) => Math.floor((credits * USD_PER_CREDIT) / usdPerSecond + 1e-9);
export const visibleTiers = () => (Object.keys(TIERS) as TierId[]).filter(id => !(TIERS[id] as Tier).hidden);

/** One-time credit top-ups for customers with an active plan: added to the current month, expire at the next renewal. */
export const TOPUPS = {
  t2k: { credits: 2000, prices: { INR: 449, USD: 5, EUR: 5, GBP: 4, AED: 18, SGD: 7, AUD: 8, CAD: 7 } },
  t6k: { credits: 6000, prices: { INR: 1249, USD: 14, EUR: 13, GBP: 12, AED: 51, SGD: 18, AUD: 21, CAD: 19 } },
  t20k: { credits: 20_000, prices: { INR: 3999, USD: 45, EUR: 42, GBP: 37, AED: 165, SGD: 59, AUD: 69, CAD: 62 } },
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
