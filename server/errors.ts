/* What customers see when an AI request fails. Shared by the server and the app (no Node imports here).
   The AI provider's own messages can name it, link to its dashboard or show raw dollar figures — none of that is shown:
   out-of-credit errors become one clear message (the app adds a Top up button), anything else naming the provider or
   carrying a link becomes a generic one. Plain model answers (e.g. a content refusal) pass through unchanged. */

/** The customer's plan can't pay for this request: this month's credits are used up, or it needs more than is left.
    Only messages about the key's spending limit or credits — not other limits (picture size, references, prompt length). */
export const isCreditsError = (text: string) => !isRateLimit(text) &&
  /key limit|(?:spend|spending|credit|usage|budget) limit|can only afford|fewer max_tokens|not enough credits|insufficient credits|needs ≈ [\d,]+ credits/i.test(text);
/** Too many requests: "rate limit exceeded" isn't about credits. */
export const isRateLimit = (text: string) => /rate.?limit|too many requests/i.test(text);
/** Perri's own provider balance is empty: not the customer's fault, their credits are untouched. */
export const isServiceBalance = (text: string) => /insufficient balance|never purchased|negative balance|add more credits/i.test(text);
/** Text that must never reach a customer: the provider's name or any link. */
export const leaksProvider = (text: string) => /openrouter|https?:\/\/|www\./i.test(text);

export const CREDITS_MESSAGE = "Not enough credits for this. You've used this month's credits or this needs more than you have left — top up to keep creating.";
export const SERVICE_MESSAGE = "Perri's AI service is briefly unavailable — please try again in a few minutes. Your credits are safe.";
export const BUSY_MESSAGE = "Too many requests right now — wait a moment and try again.";
export const generic = (status = 0) => `Something went wrong on our side. Please try again.${status ? ` (${status})` : ""}`;

/** A customer-safe message for a failed AI request (status 0 = unknown). */
export function userMessage(status: number, raw = ""): string {
  const text = String(raw || "").trim();
  if (status === 429 || isRateLimit(text)) return BUSY_MESSAGE;
  if (isServiceBalance(text)) return SERVICE_MESSAGE;
  if (isCreditsError(text) || status === 402) return /needs ≈ [\d,]+ credits/i.test(text) && !leaksProvider(text) ? text : CREDITS_MESSAGE;
  if (!text || leaksProvider(text)) return generic(status);
  return text;
}
