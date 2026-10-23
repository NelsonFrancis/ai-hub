/* Web search: which messages search the internet automatically, and how cited pages are collected. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { wantsWeb, sourcesIn, mergeSources } from "../../src/lib/web";

test("web: clear requests for fresh information search automatically", () => {
  for (const t of ["search the internet for best phones under 20000", "what's the latest news on ISRO", "current price of bitcoin", "look up the weather in Pune today",
    "Can you check online when the next iPhone launches?", "today's top headlines in India", "who won yesterday's match", "gold rate today", "price of petrol in Mumbai now"])
    assert.equal(wantsWeb(t), true, t);
});

test("web: ordinary writing and explaining doesn't search", () => {
  for (const t of ["write a poem about the sea", "explain recursion", "summarise this PDF", "fix this python bug", "write a news-style intro for my blog post about cats",
    "translate this into Hindi", "make my email sound more polite"])
    assert.equal(wantsWeb(t), false, t);
});

test("web: cited pages are read from streamed and final answers, once each", () => {
  const cite = (url: string, title = "") => ({ type: "url_citation", url_citation: { url, title, start_index: 0, end_index: 5 } });
  const a = sourcesIn({ choices: [{ delta: { annotations: [cite("https://isro.gov.in/news", "ISRO news"), { type: "file" }, cite("javascript:alert(1)")] } }] });
  assert.deepEqual(a, [{ url: "https://isro.gov.in/news", title: "ISRO news" }]);
  const b = sourcesIn({ choices: [{ message: { annotations: [cite("https://isro.gov.in/news", "ISRO news"), cite("https://www.thehindu.com/x", "The Hindu")] } }] });
  assert.deepEqual(mergeSources(a, b).map(s => s.url), ["https://isro.gov.in/news", "https://www.thehindu.com/x"]);
  assert.deepEqual(sourcesIn({}), []); assert.deepEqual(sourcesIn(null), []);
});

test("web: wider time-sensitive questions search on their own (there's no Web button any more)", () => {
  for (const t of ["best budget laptops 2026", "who is the current CEO of Twitter", "who won the IPL final", "when does GTA 6 release", "iPhone 18 release date",
    "how much does a Tesla Model 3 cost in India", "is chatgpt down", "cafes near me open now", "sensex", "upcoming movies this month", "weather tomorrow for the match in Chennai",
    "what's trending on youtube india"])
    assert.equal(wantsWeb(t), true, t);
});

test("web: writing, code and editing don't search even when they mention dates or prices", () => {
  for (const t of ["write a poem about 2026", "fix this code that prints the price of items", "summarise this article about the election", "translate: the release date is Monday",
    "draft a caption for our IPL watch party", "explain how a stock market works", "what is a for loop", "give me 5 names for a bakery"])
    assert.equal(wantsWeb(t), false, t);
});
