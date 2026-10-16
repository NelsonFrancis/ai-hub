/* How long a reply a plan can pay for, and what OpenRouter's "payment required" answers mean.
   Without max_tokens OpenRouter reserves a model's whole output limit (128k tokens on Claude Sonnet ≈ $1.28),
   which a nearly-used plan key can't cover — so we ask only for what the remaining credits afford. */

/** A long answer (~6,000 words). Normal replies are far shorter, so this never cuts them. */
export const REPLY_CAP = 8192;
/** Below this the reply would be too short to be useful: treat as out of credits. */
export const MIN_REPLY = 256;

/** max_tokens to send. leftUsd = what the plan key has left (null when not known yet: only the cap applies). */
export function affordableMaxTokens(o: { pin: number; pout: number; maxOut?: number; promptChars: number; leftUsd: number | null }) {
  let cap = Math.min(REPLY_CAP, o.maxOut || REPLY_CAP);
  if (o.leftUsd != null && o.pout > 0) {
    const promptUsd = (o.promptChars / 3.5) * o.pin; // ~3.5 characters per token
    cap = Math.min(cap, Math.floor((o.leftUsd * 0.95 - promptUsd) / o.pout)); // 5% headroom for estimate error
  }
  return Math.max(0, cap);
}

/** What a 402/403 from OpenRouter means for a customer's plan key. */
export type PaymentProblem =
  | { kind: "afford"; tokens: number }  // the key can pay for a shorter reply only
  | { kind: "limit" }                    // this month's credits are used up
  | { kind: "service" };                 // Perri's own OpenRouter balance is empty — not the customer's fault
export function classifyPaymentError(text: string): PaymentProblem {
  const afford = text.match(/can only afford (\d+)/i);
  if (afford) return { kind: "afford", tokens: +afford[1] };
  if (/fewer max_tokens/i.test(text)) return { kind: "afford", tokens: 0 };
  if (/key limit|limit (?:exceeded|reached)|exceeded .*limit/i.test(text)) return { kind: "limit" };
  if (/insufficient (?:credits|balance)|never purchased|add (?:more )?credits|negative balance/i.test(text)) return { kind: "service" };
  return { kind: "limit" };
}
