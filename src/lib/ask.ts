/* In-app confirmation and text prompts — replaces the browser's confirm() / prompt() pop-ups with Perri's own dialog. */
import { ui, emit, type AskState } from "./state";

let settle: ((v: string | null) => void) | null = null;

/** Show the dialog. Resolves with the typed text (or "" when there's no input), or null if cancelled. */
export function ask(a: AskState): Promise<string | null> {
  settle?.(null); // a newer question replaces an unanswered one
  return new Promise(res => { settle = res; ui.dlg.ask = a; emit(); });
}
/** Yes / no question. */
export const confirmAsk = async (a: Omit<AskState, "input">) => (await ask(a)) !== null;

export function answer(v: string | null) {
  const s = settle; settle = null; ui.dlg.ask = undefined; emit(); s?.(v);
}
