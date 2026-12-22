import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { seoPages, renderPage, notFoundPage, robotsTxt, sitemapXml, llmsTxt, homeLanding, homeLd, pingIndexNow, sitemapPaths, AI_BOTS, HOME_TITLE, HOME_DESCRIPTION, INDEXNOW_KEY, LANDING_HEAD, OTHER_SUBSCRIPTIONS } from "../seo";
import { TIERS } from "../pricing";
import { memoryStore } from "../memory";
import { createApp } from "../app";

const ldBlocks = (html: string) => [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map(m => JSON.parse(m[1]));
const text = (html: string) => html.replace(/<style>[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/g, "").replace(/<[^>]+>/g, " ");

test("robots.txt welcomes search and AI crawlers but keeps them out of /api and /admin", () => {
  const r = robotsTxt();
  for (const bot of ["GPTBot", "OAI-SearchBot", "ClaudeBot", "PerplexityBot", "Bingbot", "Google-Extended", ...AI_BOTS]) assert.match(r, new RegExp(`User-agent: ${bot}\\nAllow: /\\nDisallow: /api/\\nDisallow: /admin`));
  assert.match(r, /User-agent: \*\nAllow: \/\nDisallow: \/api\/\nDisallow: \/admin/);
  assert.match(r, /Sitemap: https:\/\/perri\.in\/sitemap\.xml/);
  assert.doesNotMatch(r, /Disallow: \/\n/);
});

test("sitemap lists the homepage, every core page and the legal pages", () => {
  const x = sitemapXml("2026-10-19");
  assert.match(x, /^<\?xml version="1.0" encoding="UTF-8"\?>\n<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/);
  for (const p of ["/", "/features", "/pricing", "/ai-image-generator", "/ai-video-generator", "/ai-web-search", "/privacy.html"]) assert.ok(x.includes(`<loc>https://perri.in${p}</loc>`), p);
  assert.equal(x.match(/<url>/g)!.length, sitemapPaths().length);
  assert.equal(x.match(/<lastmod>2026-10-19<\/lastmod>/g)!.length, sitemapPaths().length);
  assert.doesNotMatch(x, /&(?!amp;)/);
});

test("every core page has one h1, a good title and description, canonical, OG tags and valid JSON-LD", () => {
  const pages = seoPages();
  assert.equal(new Set(pages.map(p => p.path)).size, pages.length);
  for (const p of pages) {
    const h = renderPage(p);
    assert.equal(h.match(/<h1>/g)?.length, 1, p.path);
    assert.ok(p.title.length <= 60, `${p.path} title is ${p.title.length} chars`);
    assert.ok(p.description.length >= 70 && p.description.length <= 160, `${p.path} description is ${p.description.length} chars`);
    assert.ok(h.includes(`<link rel="canonical" href="https://perri.in${p.path}">`), p.path);
    for (const tag of ["og:title", "og:description", "og:url", "og:image"]) assert.ok(h.includes(`property="${tag}"`), `${p.path} ${tag}`);
    const ld = ldBlocks(h); assert.equal(ld.length, 1);
    const types = ld[0]["@graph"].map((g: { "@type": string }) => g["@type"]);
    for (const t of ["Organization", "WebPage", "BreadcrumbList", "FAQPage"]) assert.ok(types.includes(t), `${p.path} ${t}`);
    const faq = ld[0]["@graph"].find((g: { "@type": string }) => g["@type"] === "FAQPage");
    assert.equal(faq.mainEntity.length, p.faq.length); assert.ok(p.faq.length >= 3);
    for (const other of pages) assert.ok(h.includes(`href="${other.path}"`), `${p.path} links to ${other.path}`);
    assert.doesNotMatch(h, /undefined|NaN|\[object/);
  }
});

test("/pricing shows the real prices from pricing.ts and leaves out plans that aren't on sale", () => {
  const p = seoPages().find(x => x.path === "/pricing")!, h = renderPage(p), t = text(h);
  assert.match(t, /Starter/); assert.match(t, /\$12/); assert.match(t, /₹1,000/);
  assert.match(t, /Creator/); assert.match(t, /\$29/); assert.match(t, /₹2,499/);
  assert.match(t, /5,000 credits/); assert.match(t, /13,500 credits/);
  assert.match(t, /Pro/); assert.match(t, /₹4,999/); assert.match(t, /Studio/); assert.match(t, /₹12,999/);
  assert.doesNotMatch(t, /Video Pro|Basic/); // retired
  const app = ldBlocks(h)[0]["@graph"].find((g: { "@type": string }) => g["@type"] === "WebApplication");
  assert.deepEqual(app.offers.map((o: { price: string; priceCurrency: string }) => o.price + o.priceCurrency).sort(),
    (["starter", "creator", "pro", "studio"] as const).flatMap(id => [`${TIERS[id].prices.INR}INR`, `${TIERS[id].prices.USD}USD`]).sort());
});

test("homepage block and JSON-LD carry the key facts; llms.txt summarises Perri", () => {
  const h = homeLanding(), t = text(h);
  assert.match(h, /^<div id="landing">/);
  assert.ok((h.match(/href="\/\?start" data-start/g) || []).length >= 3, "Start chatting buttons open the app");
  assert.doesNotMatch(h, /class="l-btn[^"]*" href="\/pricing"|class="l-card" href/); // no pricing button, plain feature cards
  for (const p of seoPages()) assert.ok(h.includes(`href="${p.path}"`), `landing links to ${p.path} (FAQ answers)`);
  assert.ok(ldBlocks(homeLd())[0]["@graph"].find((g: { "@type": string }) => g["@type"] === "FAQPage").mainEntity.every((q: { acceptedAnswer: { text: string } }) => !q.acceptedAnswer.text.includes("<")), "FAQ structured data stays plain text");
  assert.doesNotMatch(t, /coming soon/); assert.doesNotMatch(t, /Video Pro|Get Video plan/); // retired plans (Video, Video Pro) are left out
  assert.match(LANDING_HEAD, /no-landing/);
  const band = h.slice(h.indexOf('<div class="l-cta2">'), h.indexOf("</footer>"));
  assert.match(band, /Bring every AI model <em>into one chat<\/em>/); assert.match(band, /Pay with UPI or card/); assert.match(band, /Start free · 10 chats on us/);
  assert.doesNotMatch(band, /SSO|Slides|Website Builder|24\/7/); // only what Perri really has
  const at = (s: string) => h.indexOf(s);
  assert.ok(at("l-shot-sec") < at('id="features"') && at('id="features"') < at('<div class="l-cta2">') && at('<div class="l-cta2">') < at('l-kicker">How it works') && at('id="pricing"') < at('l-kicker">Questions'), "order: screenshot → features → panel → how it works → pricing → questions");
  for (const [id, name] of [["starter", "Starter"], ["creator", "Creator"], ["pro", "Pro"], ["studio", "Studio"]]) assert.ok(h.includes(`data-start data-plan="${id}">Get ${name} plan</a>`), `${name} card button`);
  assert.match(h, /<header class="l-top">[\s\S]*?data-start>Login<\/a><\/div><\/header>/); // top bar: Login
  assert.match(h, /data-start>Start free · 10 chats on us <span class="l-arr"/); // hero call to action
  assert.match(h, /<p class="l-trial">[\s\S]*?ChatGPT \+ Claude \+ Gemini separately<\/span> <s class="l-old"[^>]*>₹6,000\/mo<\/s> <span class="l-arrow">→<\/span> <b class="l-new"[^>]*>₹1,000\/mo on Perri<\/b>/); // hero deal, readable without JavaScript
  assert.match(t, /Pay with UPI\s*•\s*Cancel anytime\s*•\s*No card needed\s*•\s*Your chats stay private/);
  // pricing comparison: the default bill (ChatGPT + Claude + Gemini) and each plan's saving, readable without JavaScript
  const on = OTHER_SUBSCRIPTIONS.filter(o => o.on), total = on.reduce((a, o) => a + o.inr, 0);
  assert.equal(on.length, 3);
  assert.ok(h.includes(`<span data-total>₹${total.toLocaleString("en-IN")}</span>`), "default total");
  for (const id of ["starter", "creator"] as const) assert.ok(h.includes(`Save <b>₹${(total - TIERS[id].prices.INR).toLocaleString("en-IN")}</b> a month`), `${id} saving`);
  for (const o of OTHER_SUBSCRIPTIONS) assert.ok(h.includes(`data-usd="${o.usd}" data-inr="${o.inr}"`), o.id);
  assert.match(t, /Other services' standard monthly prices as listed on their websites/);
  assert.doesNotMatch(h, /<img[^>]+(openai|anthropic|claude|gemini|grok|perplexity)/i); // no third-party logos
  for (const w of ["ChatGPT", "Claude", "Gemini", "Starter", "$12", "₹1,000"]) assert.ok(t.includes(w), w);
  assert.equal(h.match(/<h1>/g)?.length, 1);
  assert.ok(HOME_TITLE.length <= 60 && HOME_DESCRIPTION.length <= 160);
  const types = ldBlocks(homeLd())[0]["@graph"].map((g: { "@type": string }) => g["@type"]);
  assert.deepEqual(types, ["Organization", "WebSite", "WebApplication", "FAQPage"]);
  const l = llmsTxt();
  assert.match(l, /^# Perri\n\n> /); assert.match(l, /https:\/\/perri\.in\/pricing/); assert.match(l, /Starter: 5,000 credits/);
  assert.match(notFoundPage(), /<meta name="robots" content="noindex">/);
});

test("IndexNow is sent once per build", async () => {
  const store = memoryStore(), calls: { url: string; body: { host: string; key: string; urlList: string[] } }[] = [];
  const fetch = (async (url: string, init: RequestInit) => { calls.push({ url, body: JSON.parse(String(init.body)) }); return new Response(null, { status: 202 }); }) as unknown as typeof globalThis.fetch;
  assert.equal(await pingIndexNow({ fetch, store }, "build1"), true);
  assert.equal(await pingIndexNow({ fetch, store }, "build1"), false);
  assert.equal(await pingIndexNow({ fetch, store }, "build2"), true);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, "https://api.indexnow.org/indexnow");
  assert.equal(calls[0].body.host, "perri.in"); assert.equal(calls[0].body.key, INDEXNOW_KEY);
  assert.ok(calls[0].body.urlList.includes("https://perri.in/pricing"));
});

test("legal pages have a canonical and social tags", () => {
  for (const f of ["privacy", "terms", "refund"]) {
    const h = readFileSync(join(import.meta.dirname, "..", "..", "public", f + ".html"), "utf8");
    assert.ok(h.includes(`<link rel="canonical" href="https://perri.in/${f}.html">`), f);
    for (const tag of ["og:title", "og:description", "og:url", "og:image"]) assert.ok(h.includes(`property="${tag}"`), `${f} ${tag}`);
    assert.equal(h.match(/<h1[ >]/g)?.length, 1, f);
  }
});

test("clean URLs: /pricing serves pricing.html, unknown paths get the noindex 404 page", async () => {
  const dist = mkdtempSync(join(tmpdir(), "perri-seo-"));
  writeFileSync(join(dist, "index.html"), "<p>app</p>"); writeFileSync(join(dist, "pricing.html"), "<p>prices</p>");
  writeFileSync(join(dist, "404.html"), notFoundPage()); writeFileSync(join(dist, "sitemap.xml"), sitemapXml("2026-10-19")); writeFileSync(join(dist, "robots.txt"), robotsTxt());
  const app = createApp({ store: memoryStore(), env: { SESSION_SECRET: "s".repeat(40) }, fetch } as never, { distDir: dist, secureCookies: false });
  const get = (path: string) => new Promise<{ status: number; headers: Record<string, unknown>; body: string }>(resolve => {
    let status = 0, headers: Record<string, unknown> = {};
    const res = { headersSent: false, writeHead(s: number, h: Record<string, unknown>) { status = s; headers = h || {}; return res; }, end(b?: unknown) { resolve({ status, headers, body: String(b ?? "") }); }, setHeader() {} };
    void app({ url: path, method: "GET", headers: {} } as never, res as never);
  });
  for (const p of ["/pricing", "/pricing/"]) { const r = await get(p); assert.equal(r.status, 200, p); assert.equal(r.body, "<p>prices</p>"); assert.match(String(r.headers["Content-Type"]), /text\/html/); }
  assert.equal((await get("/pricing.html")).status, 200);
  const x = await get("/sitemap.xml"); assert.equal(x.status, 200); assert.match(String(x.headers["Content-Type"]), /application\/xml/);
  assert.match(String((await get("/robots.txt")).headers["Content-Type"]), /text\/plain/);
  const nf = await get("/nope"); assert.equal(nf.status, 404); assert.match(nf.body, /noindex/); assert.equal(nf.headers["X-Robots-Tag"], "noindex");
  assert.equal((await get("/../secret")).status, 404);
  assert.equal((await get("/")).body, "<p>app</p>");
});
