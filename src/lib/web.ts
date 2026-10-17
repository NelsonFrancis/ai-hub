/* Live web search for chats (OpenRouter's `web` plugin): when to search, and the sources it cites.
   Pure helpers, unit-tested in server/tests/web.test.ts. */

export interface Source { url: string; title: string }

/** Messages that clearly need fresh information from the internet. Ordinary writing/explaining questions don't. */
export function wantsWeb(text: string): boolean {
  const t = text.toLowerCase();
  if (/\b(?:search|google|browse|check)\b[^.?!\n]{0,30}\b(?:internet|web|online|net)\b/.test(t)) return true; // "search the internet for …"
  if (/\b(?:look ?up|find (?:me )?(?:the )?latest|search for)\b/.test(t)) return true;
  if (/\b(?:latest|breaking|current|recent|today'?s?|tonight|yesterday'?s?|this (?:week|month|morning)|right now|live)\b[^.?!\n]{0,40}\b(?:news|price|prices|rate|rates|score|scores|result|results|weather|update|updates|events?|headlines|stock|match|election|release|version|trends?)\b/.test(t)) return true;
  if (/\b(?:news|headlines|weather|forecast|stock price|share price|exchange rate|match score|live score)\b/.test(t) && !/\b(?:write|poem|story|essay|explain how|what is a)\b/.test(t)) return true;
  if (/\b(?:price|rate) of\b[^.?!\n]{0,40}\b(?:now|today|currently)\b/.test(t)) return true;
  if (/\b(?:news|prices?|rates?|scores?|results?|weather|updates?|headlines)\b[^.?!\n]{0,30}\b(?:today|now|tonight|currently|this week|right now|live)\b/.test(t)) return true; // "gold rate today"
  return false;
}

interface Annotation { type?: string; url_citation?: { url?: string; title?: string } }
interface Chunk { choices?: { delta?: { annotations?: Annotation[] }; message?: { annotations?: Annotation[] } }[] }

/** Cited pages in one streamed chunk or a final message (OpenRouter `url_citation` annotations). */
export function sourcesIn(chunk: unknown): Source[] {
  const c = (chunk as Chunk)?.choices?.[0]; if (!c) return [];
  return [...(c.delta?.annotations || []), ...(c.message?.annotations || [])]
    .filter(a => a.type === "url_citation" && /^https?:\/\//.test(a.url_citation?.url || ""))
    .map(a => ({ url: a.url_citation!.url!, title: (a.url_citation!.title || "").trim().slice(0, 200) }));
}

/** Add new sources, keeping the first of each URL (in citation order). */
export function mergeSources(into: Source[] | undefined, more: Source[]): Source[] {
  const out = [...(into || [])];
  for (const s of more) if (!out.some(x => x.url === s.url)) out.push(s);
  return out.slice(0, 20);
}

export const WEB_BRIEF = "You have live web search results for this question (provided with it). Use them for anything current, prefer them over your own memory for facts that change, and cite the pages inline as [1], [2] in the order you use them. Don't say you can't browse — the search has been done for you.";
