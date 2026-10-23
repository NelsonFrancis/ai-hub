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
  // broader "this needs current information" signals — skipped for writing, coding and editing requests
  if (/\b(?:write|draft|poem|story|essay|caption|lyrics|translate|summari[sz]e|rewrite|proofread|fix|debug|refactor|code|function|explain how)\b/.test(t)) return false;
  if (/\b20(?:2[5-9]|3\d)\b/.test(t)) return true; // mentions this year or later: "best laptops 2026"
  if (/\b(?:who (?:won|is winning|leads?)|who is the (?:current |new )?(?:ceo|president|prime minister|pm|chief minister|cm|captain|coach|governor|owner))\b/.test(t)) return true;
  if (/\bwhen (?:is|does|will|do|are)\b[^.?!\n]{0,40}\b(?:release|launch|come out|start|begin|open|happen|air|premiere)/.test(t)) return true;
  if (/\b(?:release date|launch date|showtimes?|box office|ipl|world cup|olympics|election|exit polls?|trending|viral|stock market|sensex|nifty|share market|crypto|bitcoin|ethereum|ipo)\b/.test(t)) return true;
  if (/\b(?:near me|nearby|open now|opening hours|in stock|upcoming)\b/.test(t)) return true;
  if (/\b(?:how much (?:does|do|is|are)\b[^.?!\n]{0,40}\bcost|price of|cost of)\b/.test(t)) return true;
  if (/\bis [\w .'-]{1,30} (?:down|out of stock|still available|available in)\b/.test(t)) return true; // "is chatgpt down"
  if (/\b(?:tomorrow|tonight|this weekend|next week|this year)\b[^.?!\n]{0,40}\b(?:match|game|weather|event|events|holiday|release|launch|schedule|fixtures?)\b/.test(t)) return true;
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
