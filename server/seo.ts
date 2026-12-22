/* Search-engine and AI-crawler content for perri.in: the static core pages (/features, /pricing, …), robots.txt,
   sitemap.xml, llms.txt, the crawlable homepage block + JSON-LD, and IndexNow (Bing / Copilot / ChatGPT search).
   Facts come from the code (prices, credits, video pricing), so the pages can't drift from the product.
   dev/build-seo.ts writes the files into public/ and the homepage block into index.html on every build. */
import { TIERS, TOPUPS, USD_PER_CREDIT, TRIAL_MESSAGES, visibleTiers, type Tier, type Currency } from "./pricing";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createHash } from "node:crypto";
import type { Store } from "./core";
import { VIDEO_USD_PER_SECOND, VIDEO_MODEL, VIDEO_MAX_S } from "./videos";
import { LANDING_PAGE } from "../src/flags";

export const SITE = "https://perri.in";
/** Opens the app directly (the bare homepage shows the landing page to new visitors). */
export const START_URL = "/?start";
export const INDEXNOW_KEY = "6f3b2c9e1d7a4e58b0c4a91f2d6e8b37"; // public by design: proves the site to IndexNow
const CONTACT = "info@perri.in";

/* ---------- facts from the code ---------- */
const sym: Record<Currency, string> = { INR: "₹", USD: "$", EUR: "€", GBP: "£", AED: "AED ", SGD: "S$", AUD: "A$", CAD: "C$" };
const fmt = (n: number) => n.toLocaleString("en-US");
const price = (c: Currency, v: number) => `${sym[c]}${v.toLocaleString(c === "INR" ? "en-IN" : "en-US")}`;
const plans = () => visibleTiers().filter(id => !(TIERS[id] as Tier).comingSoon).map(id => ({ id, ...(TIERS[id] as Tier) }));
const creditsFor = (usd: number) => Math.round(usd / USD_PER_CREDIT);
const videoCredits5s480 = creditsFor(5 * VIDEO_USD_PER_SECOND["480p"]);
const cheapest = () => plans().reduce((a, b) => (a.prices.USD <= b.prices.USD ? a : b));
const fromPrice = () => { const p = cheapest(); return `${price("USD", p.prices.USD)} / ${price("INR", p.prices.INR)} a month`; };

/* ---------- pages ---------- */
/** html: the answer with links, for the landing page only (structured data always uses the plain text). */
export interface Faq { q: string; a: string; html?: string }
export interface SeoPage { path: string; file: string; title: string; description: string; kicker: string; h1: string; lead: string; body: string; faq: Faq[] }
const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

const FEATURE_LIST: [string, string][] = [
  ["Every top AI in one place", "ChatGPT (OpenAI), Claude (Anthropic), Gemini (Google), Grok, DeepSeek, Perplexity, Llama, Mistral and hundreds more — switch any time, mid-conversation."],
  ["Compare answers side by side", "Send one question to up to three models at once and keep the best answer."],
  ["Create images", "Image models like Google's Nano Banana and OpenAI's GPT Image make pictures right in the chat, ready to download."],
  ["Create videos", `Claude Opus 5.5 writes the shot and Wan 3.0 renders it — clips up to ${VIDEO_MAX_S} seconds, in 480p, 720p or 1080p.`],
  ["Search the web", "Any model can search the internet and answer with live results and sources."],
  ["Skills for real work", "Ready-made skills for film & video, design, marketing, technology, finance and careers — pick one and any model follows it."],
  ["Your chats on every device", "Sign in with Google or an email code and your chats sync across phone and computer."],
  ["Free offline AI", "Run open models like Llama on your own computer with Ollama — private and free. Just sign in; no plan needed."],
];

export function seoPages(): SeoPage[] {
  const ps = plans(), top = TOPUPS;
  const planRows = ps.map(p => `<tr><th scope="row">${esc(p.name)}</th><td>${fmt(p.credits)} credits / month</td><td>${price("USD", p.prices.USD)}</td><td>${price("INR", p.prices.INR)}</td><td>${price("EUR", p.prices.EUR)}</td><td>${price("GBP", p.prices.GBP)}</td></tr>`).join("");
  const topupRows = Object.values(top).map(t => `<tr><td>${fmt(t.credits)} credits</td><td>${price("USD", t.prices.USD)}</td><td>${price("INR", t.prices.INR)}</td></tr>`).join("");
  const cta = `<p class="cta"><a class="btn primary" href="${START_URL}">Open Perri</a> <a class="btn" href="/pricing">See pricing</a></p>`;
  const list = (items: [string, string][]) => `<ul class="features">${items.map(([h, p]) => `<li><b>${esc(h)}</b><span>${esc(p)}</span></li>`).join("")}</ul>`;
  return [
    {
      path: "/features", file: "features.html", kicker: "Features",
      title: "Perri features: ChatGPT, Claude, Gemini in one app",
      description: "One app for ChatGPT, Claude, Gemini and hundreds of AI models: compare answers, create images and videos, and search the web with sources.",
      h1: "ChatGPT, Claude and Gemini <em>in one app</em>", lead: "Perri puts the world's best AI models side by side in one simple chat, with one subscription and one place for all your conversations.",
      body: list(FEATURE_LIST) + `<h2>How it works</h2><ol class="steps"><li>Open <a href="${START_URL}">Perri</a> and sign in with Google or an email code.</li><li>Pick a plan — from ${esc(fromPrice())} — and start chatting.</li><li>Choose any model from the picker, or compare several at once.</li></ol>` + cta,
      faq: [
        { q: "Which AI models can I use in Perri?", a: "ChatGPT models from OpenAI, Claude from Anthropic, Gemini from Google, Grok, DeepSeek, Perplexity, Llama, Mistral and hundreds more. New models appear automatically as they are released." },
        { q: "Do I need my own API keys?", a: "No. A Perri plan includes everything — no API keys or setup." },
        { q: "Can I compare answers from different AIs?", a: "Yes. Send one message to up to three models and see their answers side by side." },
        { q: "Does Perri work on my phone?", a: "Yes. Perri works in any modern browser on phone, tablet and computer, and your chats sync when you sign in." },
      ],
    },
    {
      path: "/pricing", file: "pricing.html", kicker: "Pricing",
      title: "Perri pricing: plans for ChatGPT, Claude & Gemini",
      description: `One monthly plan for ChatGPT, Claude, Gemini and more, from ${fromPrice()}. Credits refresh every month, top up any time, cancel any time.`,
      h1: `ChatGPT, Claude and Gemini <em>for ${price("INR", cheapest().prices.INR)}/month</em>`, lead: "One monthly allowance of credits, usable across every cloud model in Perri. Prices include taxes; pay in your own currency.",
      body: `<div class="table-wrap"><table><thead><tr><th>Plan</th><th>Allowance</th><th>USD</th><th>INR</th><th>EUR</th><th>GBP</th></tr></thead><tbody>${planRows}</tbody></table></div>
        <p class="note">Also priced in AED, SGD, AUD and CAD. Paying outside India works with international cards; in India you can pay by UPI or card.</p>
        <h2>What is a credit?</h2><p>10 credits are about ₹1 of AI use. A 5-second 720p Seedance 2.5 clip uses about 1,000 credits, a quick picture on Nano Banana 2 Lite about 30, and a chat reply a fraction of one — so a plan stretches across chat, pictures, video and audio however you like.</p>
        <h2>Need more this month? Top up</h2><div class="table-wrap"><table><thead><tr><th>Top-up</th><th>USD</th><th>INR</th></tr></thead><tbody>${topupRows}</tbody></table></div>
        <p class="note">Top-ups are one-time purchases added to the current month. Plan, bonus and top-up credits don't carry over to the next month.</p>` + cta,
      faq: [
        { q: "Can I cancel any time?", a: "Yes. Cancel from Settings in a couple of clicks. Your plan keeps working until the end of the month you've paid for." },
        { q: "Do unused credits roll over?", a: "No. Your allowance refreshes at each monthly renewal and unused credits expire." },
        { q: "Is there a free option?", a: `Yes — every new account gets ${TRIAL_MESSAGES} free messages on fast models like Claude Haiku, GPT-6 Luna, Gemini Flash-Lite and DeepSeek, no card needed. You can also run open models on your own computer with Ollama for free. Premium models, images, video and web search come with a plan.` },
        { q: "Can I switch plans?", a: "Yes. Switch on the Plans page; the new plan starts when you pay and your old one stops renewing." },
        { q: "Which payment methods are accepted?", a: "Cards worldwide, and UPI in India, processed securely by Razorpay." },
      ],
    },
    {
      path: "/ai-image-generator", file: "ai-image-generator.html", kicker: "AI image generator",
      title: "AI image generator: Nano Banana & GPT Image | Perri",
      description: "Create images from text with Google's Nano Banana, OpenAI's GPT Image and more, right inside Perri's chat. Download in one click.",
      h1: "Create images <em>from a sentence</em>", lead: "Describe what you want and an image model draws it in the chat — ready to download, edit or ask for another version.",
      body: list([
        ["Top image models", "Google's Nano Banana (Gemini image) models and OpenAI's GPT Image models. Nano Banana is in the model picker's Most popular list."],
        ["Just ask", "Type “create an image of …” in any chat. If your current model can't draw, Perri offers to switch to Nano Banana in one tap."],
        ["Download and reuse", "Every picture has a Download button and opens full size with one click."],
        ["Part of your plan", "Images come with any paid plan and use credits from your monthly allowance, with no separate subscription. The free trial covers text chats only."],
      ]) + `<h2>Prompt ideas</h2><ul class="plain"><li>“A cosy reading corner by a rainy window, warm lamp light, watercolour style”</li><li>“A minimal logo for a bakery called Crumb, flat vector, two colours”</li><li>“A YouTube thumbnail: surprised chef holding a giant pizza, bold text space on the left”</li></ul>` + cta,
      faq: [
        { q: "Which models create images in Perri?", a: "Google's Nano Banana (Gemini image) models and OpenAI's GPT Image models. You don't need to find them: ask for an image in any chat and Perri offers to switch to Nano Banana." },
        { q: "Can I download the images?", a: "Yes. Each image has a Download button, and clicking it opens the full-size picture." },
        { q: "How much does an image cost?", a: "Images use credits from your plan's monthly allowance; the amount depends on the model. There's no extra charge per image beyond your plan." },
      ],
    },
    {
      path: "/ai-video-generator", file: "ai-video-generator.html", kicker: "AI video generator",
      title: "AI video generator: text to video in chat | Perri",
      description: `Turn an idea into a video clip: Claude Opus 5.5 writes the shot and Wan 3.0 renders it — up to ${VIDEO_MAX_S} seconds, 480p to 1080p, inside Perri.`,
      h1: "Text to video, <em>inside your chat</em>", lead: "Describe a scene. Claude Opus 5.5 turns it into a detailed shot, you choose length, quality and shape, and the clip renders in a minute or two.",
      body: `<ol class="steps"><li>Choose <b>Claude Opus 5.5</b> and ask for a video — “a slow drone shot over a misty tea plantation at sunrise”.</li><li>Opus writes the shot: subject, camera movement, lighting, mood and sound. Edit it if you like.</li><li>Pick <b>5, 10 or ${VIDEO_MAX_S} seconds</b>, <b>480p, 720p or 1080p</b>, and <b>wide, vertical or square</b>. The cost in credits is shown before you create.</li><li>The video renders with Alibaba's <b>Wan 3.0</b> (${esc(VIDEO_MODEL)}) and plays in the chat, ready to download.</li></ol>
        <h2>What it costs</h2><p>Videos are billed per second of video from your monthly credits. A 5-second clip at 480p uses about <b>${fmt(videoCredits5s480)} credits</b>; higher quality and longer clips use more. If a video fails to render, you aren't charged.</p>` + cta,
      faq: [
        { q: "How long can videos be?", a: `Between 5 and ${VIDEO_MAX_S} seconds.` },
        { q: "Which video sizes are available?", a: "Wide (16:9) for YouTube, vertical (9:16) for reels and shorts, and square (1:1) for posts, in 480p, 720p or 1080p." },
        { q: "How long does a video take?", a: "Usually one to three minutes. You can keep chatting while it renders." },
        { q: "Am I charged if a video fails?", a: "No. Failed renders aren't charged." },
      ],
    },
    {
      path: "/ai-web-search", file: "ai-web-search.html", kicker: "AI web search",
      title: "AI that searches the web with sources | Perri",
      description: "Ask any AI model in Perri to search the internet. Get current answers for news, prices and facts, with numbered sources you can open.",
      h1: "AI web search with sources: <em>Claude, ChatGPT and Gemini</em>", lead: "Any model in Perri — Claude, ChatGPT, Gemini and more — can search the internet first and answer with up-to-date information and sources.",
      body: list([
        ["Automatic when it matters", "Questions about news, prices, scores, weather or anything “latest” search the web on their own."],
        ["Nothing to switch on", "There's no button to press — Perri decides for each message, so everyday questions stay fast."],
        ["Sources you can check", "Answers cite pages as [1], [2] and list them underneath, so you can open and verify."],
        ["Works with every model", "Compare how Claude, ChatGPT and Gemini answer the same live question side by side."],
      ]) + cta,
      faq: [
        { q: "Can Claude or ChatGPT search the internet in Perri?", a: "Yes. Any cloud model in Perri can search the web, and the answer lists the sources it used." },
        { q: "Does web search cost extra?", a: "A search adds a small amount to the credits a reply uses; it comes from your monthly allowance." },
        { q: "How do I turn web search on?", a: "You don't need to. Questions about anything current — news, prices, scores, weather, releases, \"latest…\" or \"search the internet for…\" — search the web automatically." },
      ],
    },
  ];
}

/* ---------- shared page layout ---------- */
const NAV: [string, string][] = [["/features", "Features"], ["/pricing", "Pricing"], ["/ai-image-generator", "Images"], ["/ai-video-generator", "Video"], ["/ai-web-search", "Web search"]];
const ORG = { "@type": "Organization", "@id": `${SITE}/#org`, name: "Perri", url: `${SITE}/`, logo: `${SITE}/icons/icon-512.png`, email: CONTACT };
export const jsonLd = (data: unknown) => `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, "\\u003c")}</script>`;
const faqLd = (faq: Faq[]) => ({ "@type": "FAQPage", mainEntity: faq.map(f => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })) });
export function appLd() {
  const offers = plans().flatMap(p => (["USD", "INR"] as const).map(c => ({ "@type": "Offer", name: `${p.name} plan`, price: String(p.prices[c]), priceCurrency: c, url: `${SITE}/pricing`, category: "subscription" })));
  return { "@type": "WebApplication", "@id": `${SITE}/#app`, name: "Perri", url: `${SITE}/`, applicationCategory: "ProductivityApplication", operatingSystem: "Any (web browser)",
    description: "One app for ChatGPT, Claude, Gemini and hundreds of AI models — compare answers, create images and videos, and search the web with sources.", offers, publisher: { "@id": `${SITE}/#org` } };
}

export function renderPage(p: SeoPage, year = new Date().getFullYear()) {
  const url = SITE + p.path;
  const ld = { "@context": "https://schema.org", "@graph": [ORG, { "@type": "WebPage", "@id": url, url, name: p.title, description: p.description, isPartOf: { "@type": "WebSite", "@id": `${SITE}/#site`, name: "Perri", url: `${SITE}/` } },
    { "@type": "BreadcrumbList", itemListElement: [{ "@type": "ListItem", position: 1, name: "Perri", item: `${SITE}/` }, { "@type": "ListItem", position: 2, name: p.kicker, item: url }] }, faqLd(p.faq), ...(p.path === "/pricing" ? [appLd()] : [])] };
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(p.title)}</title><meta name="description" content="${esc(p.description)}"><link rel="canonical" href="${url}">
<meta property="og:type" content="website"><meta property="og:site_name" content="Perri"><meta property="og:title" content="${esc(p.title)}"><meta property="og:description" content="${esc(p.description)}">
<meta property="og:url" content="${url}"><meta property="og:image" content="${SITE}/og-image.png"><meta name="twitter:card" content="summary_large_image">
<link rel="icon" type="image/png" sizes="32x32" href="/icons/favicon-32.png"><link rel="apple-touch-icon" href="/icons/apple-touch-icon.png">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600;700&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/legal.css"><link rel="stylesheet" href="/site.css">
${jsonLd(ld)}</head><body><div class="wrap wide">
<header class="top"><a class="brand" href="/"><img src="/logo.png" alt="" width="38" height="38">Perri</a><a class="btn primary" href="${START_URL}">Open Perri</a></header>
<nav class="tabs" aria-label="Perri pages">${NAV.map(([h, l]) => `<a href="${h}"${h === p.path ? ' aria-current="page"' : ""}>${l}</a>`).join("")}</nav>
<section class="hero"><div class="kicker">${esc(p.kicker)}</div><h1>${p.h1}</h1><p class="sub">${esc(p.lead)}</p></section>
<main class="card">${p.body}
<h2>Questions</h2><div class="faq">${p.faq.map(f => `<details><summary>${esc(f.q)}</summary><p>${esc(f.a)}</p></details>`).join("")}</div></main>
<footer><span>© ${year} Perri</span>${NAV.map(([h, l]) => `<a href="${h}">${l}</a>`).join("")}<a href="/privacy.html">Privacy</a><a href="/terms.html">Terms</a><a href="/refund.html">Refunds</a><a href="mailto:${CONTACT}">${CONTACT}</a></footer>
</div></body></html>
`;
}

/** Shown for unknown addresses — tells search engines not to index it. */
export function notFoundPage() {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<title>Page not found · Perri</title><link rel="icon" type="image/png" sizes="32x32" href="/icons/favicon-32.png"><link rel="stylesheet" href="/legal.css"><link rel="stylesheet" href="/site.css"></head>
<body><div class="wrap"><header class="top"><a class="brand" href="/"><img src="/logo.png" alt="" width="38" height="38">Perri</a><a class="btn primary" href="${START_URL}">Open Perri</a></header>
<section class="hero"><div class="kicker">404</div><h1>Page <em>not found</em></h1><p class="sub">This page doesn't exist. Try one of these instead:</p></section>
<main class="card"><ul class="plain">${NAV.map(([h, l]) => `<li><a href="${h}">${l}</a></li>`).join("")}<li><a href="${START_URL}">Open the Perri app</a></li></ul></main></div></body></html>
`;
}

/** Extra styles for the core pages (on top of legal.css). */
export const SITE_CSS = `.wrap.wide{max-width:960px}
.card .features{list-style:none;padding:0;margin:0 0 8px;display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:12px}
.features li{border:1px solid var(--line);border-radius:14px;padding:14px 16px;background:var(--bg)}.features b{display:block;margin-bottom:4px}.features span{color:var(--muted);font-size:14px;line-height:1.55}
.steps{padding-left:20px}.steps li{margin:6px 0}.plain{padding-left:20px}.note{color:var(--muted);font-size:13px}
.table-wrap{overflow-x:auto;margin:6px 0 10px}table{border-collapse:collapse;width:100%;font-size:14px}th,td{text-align:left;padding:9px 10px;border-bottom:1px solid var(--line);white-space:nowrap}thead th{color:var(--muted);font-weight:600;font-size:12px}
.cta{display:flex;gap:10px;flex-wrap:wrap;margin:22px 0 4px}
.faq details{border-bottom:1px solid var(--line);padding:10px 0}.faq summary{cursor:pointer;font-weight:600}.faq p{margin:8px 0 0;color:var(--muted)}
main.card h2{font-size:20px;margin:26px 0 8px}
`;

/* ---------- homepage: the landing page (#landing, outside the app) + JSON-LD ---------- */
export const HOME_TITLE = "Perri — ChatGPT, Claude, Gemini & more in one AI app";
export const HOME_DESCRIPTION = "Chat with ChatGPT, Claude, Gemini and hundreds of AI models in one app. Make videos, images and audio, compare answers and search the web. From ₹1,000 a month.";
export const HOME_FAQ: Faq[] = [
  { q: "What is Perri?", a: "Perri is one app for the world's top AI models — ChatGPT, Claude, Gemini, Grok, DeepSeek, Llama and more — with one subscription, side-by-side answers, image and video creation and web search.",
    html: "Perri is one app for the world's top AI models — ChatGPT, Claude, Gemini, Grok, DeepSeek, Llama and more — with one subscription, side-by-side answers, <a href=\"/ai-image-generator\">image</a> and <a href=\"/ai-video-generator\">video creation</a> and <a href=\"/ai-web-search\">web search</a>. <a href=\"/features\">See all features</a>." },
  { q: "How much does Perri cost?", a: `Plans start at ${fromPrice()}, with a monthly credit allowance usable across every model. Cancel any time.`,
    html: `Plans start at ${esc(fromPrice())}, with a monthly credit allowance usable across every model. Cancel any time. <a href="/pricing">See full pricing</a>.` },
  { q: "Do I need API keys?", a: "No. Everything is included in your plan." },
  { q: "Can I cancel any time?", a: "Yes. Cancel from Settings in a couple of clicks; your plan keeps working until the end of the month you've paid for." },
  { q: "Is there a free option?", a: `Yes — sign in and you get ${TRIAL_MESSAGES} free messages on fast models like Claude Haiku, GPT-6 Luna, Gemini and DeepSeek, no card needed. Premium models, images, video and web search come with a plan.` },
];

/* The landing page sits outside the app (#landing, before #root): new visitors see it, returning users skip it
   (the head script below + src/main.tsx). It's plain HTML, so crawlers read it without running JavaScript. */
const MODEL_CHIPS: [string, string][] = [["ChatGPT", "#10A37F"], ["Claude", "#D97757"], ["Gemini", "#3B7BF0"], ["Grok", "#6B7280"], ["DeepSeek", "#4D6BFE"], ["Llama", "#0A7CFF"], ["Mistral", "#F97316"], ["Perplexity", "#1BA1B5"]];
const ICON: Record<string, string> = {
  compare: `<rect x="3" y="4" width="7" height="16" rx="2"/><rect x="14" y="4" width="7" height="16" rx="2"/>`,
  image: `<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="9" cy="9" r="2"/><path d="m21 15-4-4L5 21"/>`,
  video: `<rect x="2" y="5" width="14" height="14" rx="3"/><path d="m16 10 6-3v10l-6-3z"/>`,
  web: `<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>`,
  skills: `<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 17v4M17 19h4"/>`,
  sync: `<rect x="2" y="4" width="14" height="10" rx="2"/><rect x="17" y="8" width="5" height="12" rx="1.5"/><path d="M6 18h7"/>`,
};
const icon = (k: string) => `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[k]}</svg>`;
/** The hero's flipping word ("Create ___ right inside Perri"); the first comes back at the end so the loop is seamless. */
const ROT_WORDS: [string, string][] = [["image", "stunning images"], ["video", "short videos"], ["image", "stunning images"]];
/** Other AI subscriptions for the "what you pay today" comparison: each one's standard monthly plan as listed on its website.
    Prices change — check them now and then and update PRICES_CHECKED. */
export const PRICES_CHECKED = "Oct 2026";
export const OTHER_SUBSCRIPTIONS = [
  { id: "chatgpt", name: "ChatGPT", plan: "Plus", usd: 20, inr: 1999, color: "#10A37F", on: true },
  { id: "claude", name: "Claude", plan: "Pro", usd: 20, inr: 1999, color: "#D97757", on: true },
  { id: "gemini", name: "Gemini", plan: "Google AI Pro", usd: 19.99, inr: 1950, color: "#3B7BF0", on: true },
  { id: "perplexity", name: "Perplexity", plan: "Pro", usd: 20, inr: 1999, color: "#1BA1B5", on: false },
  { id: "grok", name: "Grok", plan: "SuperGrok", usd: 30, inr: 2500, color: "#6B7280", on: false },
];
const money2 = (cur: "INR" | "USD", v: number) => cur === "INR" ? "₹" + Math.round(v).toLocaleString("en-IN") : "$" + (Math.round(v * 100) / 100).toLocaleString("en-US", { maximumFractionDigits: 2 });
const LANDING_FEATURES: [string, string, string][] = [
  ["compare", "Compare answers side by side", "Ask once and see up to three models answer together. Keep the best reply."],
  ["image", "Create images", "Nano Banana, GPT Image and more draw right in the chat, ready to download."],
  ["video", "Create videos", `Claude Opus 5.5 writes the shot, Wan 3.0 renders it — up to ${VIDEO_MAX_S} seconds, up to 1080p.`],
  ["web", "Search the live web", "Any model can look things up and answer with sources you can open."],
  ["skills", "Skills for real work", "Ready-made skills for film, design, marketing, tech, finance and careers."],
  ["sync", "On every device", "Sign in with Google or an email code — your chats follow you everywhere."],
];
const LANDING_CSS = `
#landing{--bg:#FAF8F5;--panel:#FFFFFF;--ink:#292621;--muted:#716A62;--line:#E5DFD6;--soft:#F1EDE7;--accent:#0E62F7;--accent-ink:#FFFFFF;--accent-soft:#EAF1FF;--glow:#0E62F724;
  --shadow:0 2px 4px #30251908,0 18px 50px #3025191a;--serif:Georgia,"Times New Roman",serif;
  position:fixed;inset:0;overflow-y:auto;overflow-x:hidden;z-index:1;background:var(--bg);color:var(--ink);font:16px/1.6 "Geist","Inter","Segoe UI",system-ui,-apple-system,sans-serif;-webkit-font-smoothing:antialiased;text-align:left}
@media (prefers-color-scheme:dark){#landing{--bg:#191817;--panel:#22211F;--ink:#F0EAE1;--muted:#B2A99F;--line:#3C3731;--soft:#2A2825;--accent:#6EA2FF;--accent-ink:#0B1B3A;--accent-soft:#16264A;--glow:#3B7BF033;--shadow:0 18px 50px #00000059}}
#landing *,#landing *::before,#landing *::after{box-sizing:border-box}
#landing a{color:inherit;text-decoration:none}
#landing .l-wrap{max-width:1120px;margin:0 auto;padding:0 24px}
#landing .l-btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:44px;padding:0 20px;border-radius:12px;border:1px solid var(--line);background:var(--panel);color:var(--ink);font-family:inherit;font-weight:600;font-size:14px;line-height:1;cursor:pointer;white-space:nowrap;text-decoration:none;transition:transform .15s,filter .15s,border-color .15s}
#landing .l-btn:hover{border-color:var(--accent);transform:translateY(-1px)}
#landing .l-btn.pri{background:var(--accent);border-color:var(--accent);color:var(--accent-ink);box-shadow:0 6px 18px var(--glow)}
#landing .l-btn.pri:hover{filter:brightness(1.08)}
#landing .l-arr{display:inline-block;font-size:1.1em;line-height:1;transition:transform .2s ease}#landing .l-btn:hover .l-arr{transform:translateX(4px)}
#landing .l-btn.big{min-height:52px;padding:0 26px;font-size:15px;border-radius:14px}
#landing .l-top{position:sticky;top:0;z-index:5;background:color-mix(in srgb,var(--bg) 94%,transparent);border-bottom:1px solid color-mix(in srgb,var(--line) 55%,transparent)}
#landing .l-top .l-wrap{display:flex;align-items:center;gap:22px;height:68px}
#landing .l-brand{display:inline-flex;align-items:center;gap:10px;font-weight:700;font-size:19px;letter-spacing:-.4px}
#landing .l-brand img{width:36px;height:36px}
#landing .l-nav{display:flex;gap:4px;margin-left:auto}
#landing .l-nav a{padding:8px 12px;border-radius:10px;color:var(--muted);font-size:14px;font-weight:500}
#landing .l-nav a:hover{color:var(--ink);background:var(--soft)}
#landing .l-hero{position:relative;padding:72px 0 0;text-align:center;overflow-x:clip}
#landing .l-hero::before{content:"";position:absolute;left:50%;top:-120px;width:900px;height:620px;transform:translateX(-50%);background:radial-gradient(closest-side,var(--glow),transparent);pointer-events:none}
#landing .l-pill{position:relative;display:inline-flex;align-items:center;gap:8px;padding:6px 14px;border-radius:999px;background:var(--accent-soft);color:var(--accent);font-size:13px;font-weight:600}
#landing h1{position:relative;font:400 clamp(26px,6.2vw,64px)/1.1 var(--serif);letter-spacing:-.03em;margin:22px auto 20px;white-space:nowrap}
#landing h1 em{color:var(--accent);font-style:italic}
#landing .l-rotline{position:relative;display:flex;flex-wrap:wrap;justify-content:center;align-items:center;column-gap:.3em;row-gap:4px;margin:0 auto 18px;font-size:clamp(18px,2.6vw,24px);font-weight:600;letter-spacing:-.3px;line-height:1.5}
#landing .l-rot-tail{white-space:nowrap}
#landing .l-rot{display:inline-block;height:1.5em;overflow:hidden;border-radius:12px;background:var(--accent-soft)}
#landing .l-rot-track{display:block}
#landing .l-rot-item{display:flex;align-items:center;justify-content:center;gap:.35em;height:1.5em;padding:0 .5em;color:var(--accent);white-space:nowrap}
#landing .l-rot-item svg{width:.95em;height:.95em;flex:none}
#landing .l-rot-static{display:none}
@media (prefers-reduced-motion:reduce){#landing .l-rot{display:none}#landing .l-rot-static{display:inline;color:var(--accent)}}
#landing .l-lead{position:relative;color:var(--muted);font-size:14px;line-height:1.6;max-width:620px;margin:0 auto}
#landing .l-ctas{position:relative;display:flex;gap:12px;justify-content:center;flex-wrap:wrap;margin:32px 0 18px}
#landing .l-small{color:var(--muted);font-size:13px;margin:0}
#landing .l-perks span{white-space:nowrap}#landing .l-perks i{font-style:normal;color:var(--accent);margin:0 6px}
#landing .l-trial{position:relative;display:inline-flex;margin:0 auto 12px;padding:2px;border-radius:999px;background:linear-gradient(100deg,var(--accent),#8B5CF6,#EC4899,#8B5CF6,var(--accent));background-size:300% 100%;box-shadow:0 8px 26px var(--glow);max-width:100%}
#landing .l-type{box-sizing:border-box;display:inline-block;padding:9px 20px;border-radius:999px;background:color-mix(in srgb,var(--accent-soft) 80%,var(--panel));color:var(--accent);font-weight:700;font-size:15px;line-height:1.35;white-space:nowrap;text-align:left}
#landing .l-deal .l-was{color:var(--muted);font-weight:600}
#landing .l-deal .l-old{position:relative;color:var(--muted);font-weight:600;text-decoration:none;white-space:nowrap}
#landing .l-deal .l-old::after{content:"";position:absolute;left:-2px;right:-2px;top:52%;height:2px;border-radius:2px;background:#E5484D;transform-origin:left center}
#landing .l-deal .l-arrow{display:inline-block;color:var(--muted);margin:0 2px}
#landing .l-deal .l-new{display:inline-block;color:var(--accent);font-weight:800;white-space:nowrap}
#landing .l-type.typing::after{content:"";display:inline-block;width:2px;height:1.05em;margin-left:3px;vertical-align:-3px;border-radius:1px;background:currentColor;animation:l-caret .8s steps(1) infinite}
#landing .l-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
@media (max-width:420px){#landing .l-type{white-space:normal;font-size:14px;text-align:center;padding:8px 16px}}
#landing .l-chips{position:relative;isolation:isolate;display:flex;flex-wrap:wrap;gap:8px;justify-content:center;margin:34px auto 0;max-width:760px;padding:0;list-style:none}
#landing .l-chips li{position:relative;display:inline-flex;align-items:center;gap:8px;padding:7px 14px;border:1px solid var(--line);border-radius:999px;background:var(--panel);font-size:14px;font-weight:500}
#landing .l-chips i{width:8px;height:8px;border-radius:50%}
#landing .l-chips li.more{color:var(--muted);background:transparent}
#landing .l-chips li:not(.more)::after{content:"";position:absolute;inset:-1px;border-radius:inherit;border:1px solid var(--accent);box-shadow:0 6px 16px var(--glow);opacity:0;pointer-events:none}
#landing .l-hero + .l-shot-sec{padding-top:52px}
#landing .l-shot-sec .l-shot{margin-top:0}
#landing .l-cta2-sec .l-cta2{margin-top:0}
#landing .l-shot{position:relative;margin:52px auto 0;max-width:1040px;border-radius:18px;border:1px solid var(--line);background:var(--panel);box-shadow:var(--shadow);overflow:hidden}
#landing .l-shot .bar{display:flex;gap:6px;padding:12px 14px;border-bottom:1px solid var(--line)}
#landing .l-shot .bar i{width:11px;height:11px;border-radius:50%;background:#FF5F57;box-shadow:inset 0 0 0 .5px #0000001f}#landing .l-shot .bar i:nth-child(2){background:#FEBC2E}#landing .l-shot .bar i:nth-child(3){background:#28C840}
#landing .l-shot img{display:block;width:100%;height:auto}
#landing section.l-sec{padding:96px 0 0}
#landing .l-kicker{color:var(--accent);font-size:12px;letter-spacing:1.6px;font-weight:650;text-transform:uppercase;text-align:center;margin:0}
#landing h2{font:400 clamp(32px,4.6vw,50px)/1.08 var(--serif);letter-spacing:-1.4px;text-align:center;margin:12px auto 14px;max-width:18ch}
#landing h2 em{color:var(--accent);font-style:italic}
#landing .l-sub{color:var(--muted);text-align:center;max-width:560px;margin:0 auto 40px}
#landing .l-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:16px}
#landing .l-card{display:block;padding:24px;border:1px solid var(--line);border-radius:18px;background:var(--panel);transition:border-color .15s,transform .15s}
#landing a.l-card:hover{border-color:var(--accent);transform:translateY(-2px)}
#landing .l-ico{display:inline-grid;place-items:center;width:44px;height:44px;border-radius:12px;background:var(--accent-soft);color:var(--accent);margin-bottom:16px}
#landing .l-card h3{font-size:17px;font-weight:600;letter-spacing:-.2px;margin:0 0 6px}
#landing .l-card p{color:var(--muted);font-size:14.5px;margin:0}
#landing .l-steps{display:grid;grid-template-columns:repeat(3,1fr);gap:16px;counter-reset:s;list-style:none;padding:0;margin:0}
#landing .l-steps li{padding:24px;border-radius:18px;background:var(--soft)}
#landing .l-steps li::before{counter-increment:s;content:counter(s);display:inline-grid;place-items:center;width:34px;height:34px;border-radius:50%;background:var(--accent);color:var(--accent-ink);font-weight:700;font-size:15px;margin-bottom:14px}
#landing .l-steps b{display:block;font-size:17px;margin-bottom:4px}
#landing .l-steps span{color:var(--muted);font-size:14.5px}
#landing .l-cur{display:flex;width:max-content;margin:-18px auto 30px;padding:4px;border:1px solid var(--line);border-radius:999px;background:var(--panel)}
#landing .l-cur button{border:0;background:transparent;color:var(--muted);font-family:inherit;font-weight:600;font-size:13px;line-height:1;padding:9px 16px;border-radius:999px;cursor:pointer}
#landing .l-cur button[aria-pressed="true"]{background:var(--ink);color:var(--bg)}
#landing .l-vs-wrap{display:grid;grid-template-columns:minmax(0,380px) 56px minmax(0,1fr);align-items:center;max-width:1100px;margin:0 auto}
#landing .l-today{padding:22px;border:1px solid color-mix(in srgb,#E5484D 28%,var(--line));border-radius:22px;background:var(--panel);box-shadow:var(--shadow)}
#landing .l-today-top{display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:14px}
#landing .l-warn{padding:6px 12px;border-radius:999px;border:1px solid color-mix(in srgb,#E5484D 40%,transparent);background:color-mix(in srgb,#E5484D 9%,transparent);color:#D93A3F;font-size:12px;font-weight:700;letter-spacing:.3px;text-transform:uppercase}
#landing .l-count{color:var(--muted);font-size:12px;font-weight:600;letter-spacing:.6px;text-transform:uppercase}
#landing .l-q{font-weight:600;margin:0 0 12px}
#landing .l-tiles{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin-bottom:16px}
#landing .l-tile{position:relative;display:flex;align-items:center;gap:10px;padding:10px 12px;border:1.5px solid var(--line);border-radius:14px;background:var(--bg);color:var(--ink);font:inherit;text-align:left;cursor:pointer;transition:border-color .15s,background .15s,transform .15s}
#landing .l-tile:hover{transform:translateY(-1px);border-color:color-mix(in srgb,var(--accent) 50%,var(--line))}
#landing .l-tile i{flex:none;display:grid;place-items:center;width:30px;height:30px;border-radius:9px;background:var(--c);color:#fff;font-style:normal;font-weight:700;font-size:14px}
#landing .l-tile span{display:flex;flex-direction:column;font-size:14px;font-weight:600;line-height:1.25;min-width:0}
#landing .l-tile small{color:var(--muted);font-weight:500;font-size:12px}
#landing .l-tile[aria-pressed="true"]{border-color:#2FA36B;background:color-mix(in srgb,#2FA36B 8%,var(--bg))}
#landing .l-tile[aria-pressed="true"]::after{content:"✓";position:absolute;top:-7px;right:-7px;width:20px;height:20px;border-radius:50%;background:var(--ink);color:var(--bg);display:grid;place-items:center;font-size:11px;font-weight:700}
#landing .l-bill{list-style:none;margin:0 0 14px;padding:0}
#landing .l-bill li{display:flex;justify-content:space-between;gap:10px;padding:9px 2px;border-bottom:1px solid var(--line);font-size:14px}
#landing .l-bill li:last-child{border-bottom:0}
#landing .l-bill b{font-variant-numeric:tabular-nums}
#landing .l-total{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:16px 18px;border-radius:16px;border:1px solid color-mix(in srgb,#E5484D 30%,transparent);background:color-mix(in srgb,#E5484D 6%,var(--panel))}
#landing .l-total b{display:block;font-size:15px}
#landing .l-total small{color:var(--muted);font-size:12px}
#landing .l-total strong{font:400 34px/1 var(--serif);color:#D93A3F;letter-spacing:-1px;white-space:nowrap;font-variant-numeric:tabular-nums}
#landing .l-total strong small{font-family:"Geist","Inter",system-ui,sans-serif;font-size:13px;color:#D93A3F;letter-spacing:0;margin-left:2px}
#landing .l-vs{justify-self:center;display:grid;place-items:center;width:46px;height:46px;border-radius:50%;background:linear-gradient(135deg,var(--accent),#8B5CF6);color:#fff;font-weight:800;font-size:14px;box-shadow:0 8px 22px var(--glow);z-index:1}
#landing .l-save{margin:2px 0 14px;padding:7px 12px;border-radius:10px;background:color-mix(in srgb,#2FA36B 12%,transparent);color:#1F8A57;font-size:14px;font-weight:600}
#landing .l-save[hidden]{display:none}
#landing .l-fine{max-width:760px;margin:22px auto 0;color:var(--muted);font-size:12.5px;text-align:center;line-height:1.6}
@media (prefers-color-scheme:dark){#landing .l-warn,#landing .l-total strong,#landing .l-total strong small{color:#FF7B7F}#landing .l-save{color:#5BD49A}}
#landing .l-plans{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px;justify-content:center}
#landing .l-plan{position:relative;display:flex;flex-direction:column;padding:28px;border:1px solid var(--line);border-radius:20px;background:var(--panel)}
#landing .l-plan.feat{border:2px solid var(--accent);box-shadow:var(--shadow)}
#landing .l-badge{position:absolute;top:-12px;left:28px;padding:4px 12px;border-radius:999px;background:var(--accent);color:var(--accent-ink);font-size:12px;font-weight:700}
#landing .l-plan h3{font-size:19px;margin:0 0 4px}
#landing .l-plan .desc{color:var(--muted);font-size:14px;margin:0 0 20px;min-height:44px}
#landing .l-price{font:400 48px/1 var(--serif);letter-spacing:-1.5px}
#landing .l-price small{font-family:"Geist","Inter","Segoe UI",system-ui,sans-serif;font-weight:500;font-size:14px;line-height:1;color:var(--muted);letter-spacing:0;margin-left:4px}
#landing .l-inr{color:var(--muted);font-size:14px;margin:8px 0 18px}
#landing .l-plan ul{list-style:none;padding:0;margin:0 0 24px;display:grid;gap:9px;font-size:14.5px}
#landing .l-plan li{display:flex;gap:10px}
#landing .l-plan li::before{content:"";flex:none;width:18px;height:18px;margin-top:2px;border-radius:50%;background:var(--accent-soft) url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%230E62F7' stroke-width='3' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 12 4 4 8-8'/%3E%3C/svg%3E") center/12px no-repeat}
#landing .l-plan .l-btn{margin-top:auto;width:100%}
#landing .l-soon{display:flex;justify-content:center;flex-wrap:wrap;gap:10px;margin:18px 0 0;color:var(--muted);font-size:14px}
#landing .l-soon span{padding:6px 12px;border:1px dashed var(--line);border-radius:999px}
#landing .l-faq{max-width:760px;margin:0 auto}
#landing .l-faq details{border-bottom:1px solid var(--line);padding:18px 4px}
#landing .l-faq summary{cursor:pointer;list-style:none;display:flex;justify-content:space-between;gap:16px;font-weight:600;font-size:16.5px}
#landing .l-faq summary::-webkit-details-marker{display:none}
#landing .l-faq summary::after{content:"+";color:var(--accent);font-size:22px;line-height:1;transition:transform .2s}
#landing .l-faq details[open] summary::after{transform:rotate(45deg)}
#landing .l-faq p{color:var(--muted);margin:10px 0 0}
#landing .l-faq p a{color:var(--accent);text-decoration:underline;text-underline-offset:3px;text-decoration-thickness:1px}
#landing .l-faq p a:hover{text-decoration-thickness:2px}
#landing .l-band{margin:96px 0 0;padding:56px 32px;border-radius:24px;text-align:center;background:linear-gradient(135deg,var(--accent),color-mix(in srgb,var(--accent) 62%,#7C3AED));color:#fff}
#landing .l-band h2{color:#fff;margin-top:0}#landing .l-band h2 em{color:#ffffffc2}
#landing .l-band p{color:#ffffffd9;margin:0 auto 28px;max-width:520px}
#landing .l-band .l-btn{background:#fff;border-color:#fff;color:#0B1B3A}
#landing .l-cta2{position:relative;display:grid;grid-template-columns:minmax(0,.9fr) minmax(0,1.1fr);gap:36px;align-items:center;margin:96px 0 0;padding:48px 0 48px 48px;border-radius:24px;overflow:hidden;color:#fff;background:radial-gradient(600px 400px at 85% 30%,#3B7BF055,transparent 70%),linear-gradient(135deg,#0B1530 0%,#0F2A5C 55%,#2A1B5E 100%);box-shadow:0 30px 80px #0B153040}
#landing .l-cta2-brand{display:flex;align-items:center;gap:8px;margin:0 0 14px;color:#C9D6FF;font-size:14px}#landing .l-cta2-brand b{color:#fff}
#landing .l-cta2 h2{color:#fff;text-align:left;margin:0 0 18px;max-width:14ch;font-size:clamp(30px,3.6vw,44px)}#landing .l-cta2 h2 em{color:#9CC0FF}
#landing .l-cta2-ticks{list-style:none;display:flex;flex-wrap:wrap;gap:8px 22px;padding:0;margin:0 0 26px;color:#DCE5FF;font-size:14px}
#landing .l-cta2-ticks li::before{content:"✓";color:#4ADE80;font-weight:700;margin-right:8px}
#landing .l-cta2-btn{min-width:min(100%,340px);background:linear-gradient(90deg,#2F7BFF,#8B5CF6);border:0;color:#fff}
#landing .l-cta2-small{margin:12px 0 0;color:#AFC0E8;font-size:12.5px}
#landing .l-mock{display:grid;grid-template-columns:200px 1fr 1fr;grid-template-rows:auto auto;gap:12px;padding:16px;border-radius:20px 0 0 20px;background:#0A1226cc;border:1px solid #ffffff1a;border-right:0;margin-right:-1px}
#landing .l-mk{border-radius:16px;background:#121C36;border:1px solid #ffffff14;padding:14px;color:#E8EEFF;min-width:0}
#landing .l-mk-side{grid-row:1/3;padding:12px 10px}
#landing .l-mk-top{display:flex;justify-content:space-between;align-items:center;margin:0 4px 12px;color:#8FA2CF}
#landing .l-mk-nav{display:flex;align-items:center;gap:8px;padding:7px 8px;border-radius:9px;font-size:12.5px;color:#C9D4F2;white-space:nowrap}
#landing .l-mk-nav.on{background:#22305A;color:#fff}
#landing .l-mk-h{margin:12px 8px 4px;font-size:10px;letter-spacing:.8px;text-transform:uppercase;color:#7F90BC}
#landing .l-mk-chat{padding:6px 8px;font-size:12px;color:#AEBBDD;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#landing .l-mk-t{margin:0 0 8px;font-size:12.5px;font-weight:600;color:#C9D4F2}
#landing .l-mk-stat b{display:block;font-size:30px;line-height:1.1;letter-spacing:-.5px}
#landing .l-mk-stat small{display:block;color:#8FA2CF;font-size:11.5px;margin-top:4px}
#landing .l-mk-stat .l-mk-ok,#landing .l-mk-ok{color:#4ADE80;margin-top:8px}
#landing .l-mk-bar{height:6px;border-radius:3px;background:#ffffff14;overflow:hidden;margin-top:10px}
#landing .l-mk-bar i{display:block;height:100%;width:var(--w);border-radius:3px;background:var(--c,linear-gradient(90deg,#2F7BFF,#4ADE80))}
#landing .l-mk-wide{grid-column:2/4}
#landing .l-mk-row{display:grid;grid-template-columns:120px 1fr 34px;align-items:center;gap:10px;font-size:12px;color:#C9D4F2;margin-top:8px}
#landing .l-mk-row .l-mk-bar{margin:0}#landing .l-mk-row em{font-style:normal;color:#8FA2CF;text-align:right}
#landing .l-mk-chips{display:flex;flex-wrap:wrap;gap:6px;margin-top:12px}#landing .l-mk-chips span{padding:4px 9px;border-radius:999px;background:#ffffff10;font-size:11.5px;color:#DCE5FF}
#landing .l-cta2.pre .l-mk{opacity:0;transform:translateY(16px)}
#landing .l-cta2.pre .l-mk-bar i{width:0}
#landing .l-cta2.pre.in .l-mk{opacity:1;transform:none;transition:opacity .6s ease var(--d),transform .6s cubic-bezier(.2,.7,.2,1) var(--d)}
#landing .l-cta2.pre.in .l-mk-bar i{width:var(--w);transition:width 1s cubic-bezier(.2,.7,.2,1) calc(var(--d,0s) + .5s)}
@media (max-width:900px){#landing .l-cta2{grid-template-columns:1fr;padding:36px 0 0 28px;gap:26px}#landing .l-cta2-text{padding-right:28px}#landing .l-mock{grid-template-columns:170px 1fr;border-radius:18px 0 0 0;border-bottom:0}#landing .l-mk-wide{grid-column:2/3}#landing .l-mk-side{grid-row:1/4}}
@media (max-width:560px){#landing .l-cta2{margin-top:72px;padding:30px 0 0 18px;border-radius:20px}#landing .l-cta2-text{padding-right:18px}#landing .l-mock{grid-template-columns:1fr 1fr;padding:12px}#landing .l-mk-side{display:none}#landing .l-mk-wide{grid-column:1/3}#landing .l-mk-row{grid-template-columns:96px 1fr 30px}#landing .l-cta2-btn{width:100%}}
#landing footer.l-wrap{display:flex;flex-wrap:wrap;gap:8px 18px;justify-content:center;padding-top:48px;padding-bottom:56px;color:var(--muted);font-size:13px}
#landing footer a:hover{color:var(--ink)}
@media (max-width:900px){#landing .l-grid,#landing .l-steps{grid-template-columns:1fr 1fr}}
@media (max-width:980px){#landing .l-vs-wrap{grid-template-columns:1fr;max-width:640px;gap:14px}#landing .l-vs{margin:-4px 0}}
@media (max-width:640px){
  #landing .l-wrap{padding:0 16px}
  #landing .l-top .l-wrap{height:60px;gap:12px}#landing .l-nav{display:none}#landing .l-top .l-btn{margin-left:auto;min-height:40px;padding:0 14px}
  #landing .l-hero{padding-top:44px}
  #landing .l-ctas .l-btn{flex:1 1 100%}
  #landing .l-shot{margin-top:36px;border-radius:12px}#landing .l-shot .bar{padding:8px 10px}
  #landing section.l-sec{padding-top:72px}
  #landing .l-grid,#landing .l-steps,#landing .l-plans{grid-template-columns:1fr}
  #landing .l-band{margin-top:72px;padding:40px 20px;border-radius:20px}
}

#landing .l-sheen{background:linear-gradient(100deg,var(--accent) 0%,var(--accent) 35%,#8B5CF6 50%,var(--accent) 65%,var(--accent) 100%);background-size:250% 100%;background-position:100% 0;-webkit-background-clip:text;background-clip:text;color:transparent;-webkit-text-fill-color:transparent;padding-right:.08em}
@media (prefers-reduced-motion:no-preference){
  #landing .l-hero .l-pill{animation:l-up .7s cubic-bezier(.2,.7,.2,1) .05s backwards}
  #landing .l-hero h1{animation:l-up .8s cubic-bezier(.2,.7,.2,1) .13s backwards}
  #landing .l-hero .l-rotline{animation:l-up .7s cubic-bezier(.2,.7,.2,1) .2s backwards}
  #landing .l-hero .l-rot-track{animation:l-rot 5s cubic-bezier(.7,0,.3,1) 1.4s infinite}
  #landing .l-hero .l-lead{animation:l-up .7s cubic-bezier(.2,.7,.2,1) .27s backwards}
  #landing .l-hero .l-ctas{animation:l-up .7s cubic-bezier(.2,.7,.2,1) .35s backwards}
  #landing .l-hero .l-deal .l-old::after{animation:l-strike .5s cubic-bezier(.2,.7,.2,1) 1.25s backwards}
  #landing .l-hero .l-deal .l-arrow{animation:l-slide .4s ease-out 1.7s backwards}
  #landing .l-hero .l-deal .l-new{animation:l-pop .5s cubic-bezier(.2,.9,.3,1.4) 1.85s backwards}
  #landing .l-hero .l-trial{animation:l-up .7s cubic-bezier(.2,.7,.2,1) .4s backwards,l-border 6s linear 1.6s infinite,l-trialglow 3.6s ease-in-out 1.6s infinite}
  #landing .l-hero .l-small{animation:l-up .7s cubic-bezier(.2,.7,.2,1) .48s backwards}
  #landing .l-hero .l-chips{animation:l-up .7s cubic-bezier(.2,.7,.2,1) .51s backwards}
  #landing .l-hero .l-chips li:not(.more){animation:l-chip 8s ease-in-out calc(1.6s + var(--i) * 1s) infinite}
  #landing .l-hero .l-chips li:not(.more)::after{animation:l-ring 8s ease-in-out calc(1.6s + var(--i) * 1s) infinite}
  #landing .l-hero .l-chips li:not(.more) i{animation:l-dot 8s ease-in-out calc(1.6s + var(--i) * 1s) infinite}
  #landing .l-sheen{animation:l-sheen 6s ease-in-out 1.2s infinite}
  #landing .l-hero::before{animation:l-breathe 8s ease-in-out infinite}
  #landing .l-shot{transition:box-shadow .3s;animation:l-tilt 1.1s cubic-bezier(.2,.7,.2,1) .6s backwards,l-float 6s ease-in-out 1.8s infinite}
  #landing .l-hero .l-btn.pri{animation:l-pulse 3.6s ease-in-out 2s infinite}
  #landing .l-btn{position:relative;overflow:hidden}
  #landing .l-btn::after{content:"";position:absolute;inset:0;pointer-events:none;background:linear-gradient(110deg,transparent 30%,color-mix(in srgb,var(--accent) 30%,transparent) 50%,transparent 70%);transform:translateX(-120%);transition:transform .7s ease}
  #landing .l-btn.pri::after{background:linear-gradient(110deg,transparent 30%,#ffffff59 50%,transparent 70%)}
  #landing .l-btn:hover::after,#landing .l-btn:focus-visible::after{transform:translateX(120%)}
}
@media (hover:hover) and (prefers-reduced-motion:no-preference){#landing .l-shot:hover{box-shadow:0 4px 8px #30251910,0 30px 70px #30251929}}
@keyframes l-rot{0%,40%{transform:translateY(0)}50%,90%{transform:translateY(-1.5em)}100%{transform:translateY(-3em)}}
@keyframes l-caret{50%{opacity:0}}
@keyframes l-strike{from{transform:scaleX(0)}}
@keyframes l-slide{from{opacity:0;transform:translateX(-6px)}}
@keyframes l-pop{from{opacity:0;transform:scale(.85)}}
@keyframes l-border{to{background-position:300% 0}}
@keyframes l-trialglow{0%,100%{box-shadow:0 8px 26px var(--glow)}50%{box-shadow:0 8px 34px var(--glow),0 0 0 5px color-mix(in srgb,var(--accent) 10%,transparent)}}
@keyframes l-up{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:none}}
@keyframes l-sheen{0%,15%{background-position:100% 0}55%,100%{background-position:0 0}}
@keyframes l-breathe{0%,100%{opacity:.85;transform:translateX(-50%) scale(1)}50%{opacity:1;transform:translateX(-50%) scale(1.08)}}
@keyframes l-chip{0%,13%,100%{transform:none}4%,8%{transform:translateY(-3px)}}
@keyframes l-ring{0%,13%,100%{opacity:0}4%,8%{opacity:1}}
@keyframes l-dot{0%,13%,100%{transform:none}4%,8%{transform:scale(1.5)}}
@keyframes l-tilt{from{opacity:0;transform:perspective(1400px) translateY(28px) rotateX(9deg)}to{opacity:1;transform:perspective(1400px) translateY(0) rotateX(0)}}
@keyframes l-float{0%,100%{transform:translateY(0)}50%{transform:translateY(-5px)}}
@keyframes l-pulse{0%,70%,100%{box-shadow:0 6px 18px var(--glow)}35%{box-shadow:0 6px 26px var(--glow),0 0 0 6px var(--glow)}}
@media (prefers-reduced-motion:reduce){#landing *{transition:none!important}}
`.replace(/\n\s*/g, "");

const LEGAL = `<a href="/privacy.html">Privacy</a><a href="/terms.html">Terms</a><a href="/refund.html">Refunds</a>`;
export function homeLanding() {
  const ps = plans(), soon = visibleTiers().filter(id => (TIERS[id] as Tier).comingSoon).map(id => TIERS[id].name);
  const best = ps.reduce((a, b) => (b.credits / b.prices.USD > a.credits / a.prices.USD ? b : a));
  const start = (label: string, cls = "pri", plan = "") => `<a class="l-btn ${cls}" href="${START_URL}" data-start${plan ? ` data-plan="${plan}"` : ""}>${label}</a>`;
  const others = OTHER_SUBSCRIPTIONS, on = others.filter(o => o.on), totalInr = on.reduce((a, o) => a + o.inr, 0);
  const low = cheapest().prices, sepInr = Math.round(totalInr / 500) * 500, sepUsd = Math.round(on.reduce((a, o) => a + o.usd, 0));
  const saveLine = (usd: number, inr: number) => `<p class="l-save" data-usd="${usd}" data-inr="${inr}"${totalInr > inr ? "" : " hidden"}>Save <b>${money2("INR", totalInr - inr)}</b> a month</p>`;
  const plan = (p: ReturnType<typeof plans>[number]) => `<div class="l-plan${p.id === best.id ? " feat" : ""}">${p.id === best.id ? `<span class="l-badge">Best value</span>` : ""}
<h3>${esc(p.name)}</h3><p class="desc">${esc(p.description)}</p>
<div class="l-price"><span data-usd="${p.prices.USD}" data-inr="${p.prices.INR}">${money2("INR", p.prices.INR)}</span><small>/ month</small></div><p class="l-inr" data-inr-text="Taxes included · ${price("USD", p.prices.USD)} outside India" data-usd-text="Taxes included · ${price("INR", p.prices.INR)} in India">Taxes included · ${price("USD", p.prices.USD)} outside India</p>
${saveLine(p.prices.USD, p.prices.INR)}
<ul><li>${fmt(p.credits)} credits every month</li><li>Every cloud model — ChatGPT, Claude, Gemini…</li><li>Images, video and web search</li><li>Cancel any time</li></ul>${start(`Get ${esc(p.name)} plan`, p.id === best.id ? "pri" : "", p.id)}</div>`;
  return `<div id="landing"><style>${LANDING_CSS}</style>
<header class="l-top"><div class="l-wrap"><a class="l-brand" href="/"><img src="/logo.png" alt="" width="36" height="36">Perri</a>
<nav class="l-nav" aria-label="Legal">${LEGAL}</nav>${start("Login")}</div></header>
<main>
<section class="l-hero"><div class="l-wrap">
<span class="l-pill">✦ ChatGPT, Claude &amp; Gemini — one subscription</span>
<h1>Every AI model <em class="l-sheen">in one app</em></h1>
<p class="l-rotline">Create <span class="l-rot" aria-hidden="true"><span class="l-rot-track">${ROT_WORDS.map(([k, w]) => `<span class="l-rot-item">${icon(k)}${w}</span>`).join("")}</span></span><span class="l-rot-static">images and videos</span> <span class="l-rot-tail">right inside Perri</span></p>
<p class="l-lead">Chat with the world's best AI models in one place. Compare their answers, create images and videos, and search the web — with one plan and one home for all your chats.</p>
<div class="l-ctas">${start(`Start free · ${TRIAL_MESSAGES} chats on us <span class="l-arr" aria-hidden="true">→</span>`, "pri big")}</div>
<p class="l-trial"><span class="l-sr">ChatGPT, Claude and Gemini separately cost about ${money2("INR", sepInr)} a month; Perri is ${money2("INR", low.INR)} a month.</span><span class="l-type l-deal" aria-hidden="true"><span class="l-was">ChatGPT + Claude + Gemini separately</span> <s class="l-old" data-usd="${sepUsd}" data-inr="${sepInr}" data-suffix="/mo">${money2("INR", sepInr)}/mo</s> <span class="l-arrow">→</span> <b class="l-new" data-usd="${low.USD}" data-inr="${low.INR}" data-suffix="/mo on Perri">${money2("INR", low.INR)}/mo on Perri</b></span></p>
<p class="l-small l-perks"><span>Pay with UPI</span> <i>•</i> <span>Cancel anytime</span> <i>•</i> <span>No card needed</span> <i>•</i> <span>Your chats stay private</span></p>
<ul class="l-chips" aria-label="Models in Perri">${MODEL_CHIPS.map(([n, c], i) => `<li style="--i:${i}"><i style="background:${c}"></i>${n}</li>`).join("")}<li class="more">+ hundreds more</li></ul>
</div></section>
<section class="l-sec l-shot-sec"><div class="l-wrap"><div class="l-shot"><div class="bar" aria-hidden="true"><i></i><i></i><i></i></div><picture><source srcset="/landing-app-dark.webp" media="(prefers-color-scheme: dark)"><img src="/landing-app.webp" width="1366" height="854" alt="The Perri chat app with the model picker and message box"></picture></div>
</div></section>
<section class="l-sec" id="features"><div class="l-wrap"><p class="l-kicker">Features</p><h2>One app, <em>every</em> kind of help</h2>
<p class="l-sub">Switch models in a click, mid-conversation. Use the best AI for each job without juggling subscriptions.</p>
<div class="l-grid">${LANDING_FEATURES.map(([k, h, p]) => `<div class="l-card"><span class="l-ico">${icon(k)}</span><h3>${esc(h)}</h3><p>${esc(p)}</p></div>`).join("")}</div></div></section>
<section class="l-sec l-cta2-sec"><div class="l-wrap">
<div class="l-cta2"><div class="l-cta2-text">
<p class="l-cta2-brand"><img src="/logo.png" alt="" width="26" height="26"><b>Perri</b> for everyone</p>
<h2>Bring every AI model <em>into one chat</em></h2>
<ul class="l-cta2-ticks"><li>Pay with UPI or card</li><li>Chats synced on every device</li></ul>
${start(`Start free · ${TRIAL_MESSAGES} chats on us <span class="l-arr" aria-hidden="true">→</span>`, "pri big l-cta2-btn")}
<p class="l-cta2-small">Plans from ${esc(fromPrice())}</p></div>
<div class="l-mock" aria-hidden="true">
<div class="l-mk l-mk-side" style="--d:0s"><div class="l-mk-top"><img src="/logo.png" alt="" width="22" height="22"><span><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg></span></div>
<div class="l-mk-nav on"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>New chat</div><div class="l-mk-nav"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>Search</div><div class="l-mk-nav"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="m15.5 8.5-2 5-5 2 2-5z"/></svg>Explore models</div><div class="l-mk-nav"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18"/></svg>Plans &amp; credits</div>
<p class="l-mk-h">Chats</p><div class="l-mk-chat">YouTube script for a cooking channel</div><div class="l-mk-chat">Logo ideas for a bakery</div><div class="l-mk-chat">GST on freelance invoices</div></div>
<div class="l-mk l-mk-stat" style="--d:.12s"><p class="l-mk-t">Credits left</p><b>4,100</b><small>of 5,000 this month</small><div class="l-mk-bar"><i style="--w:82%"></i></div><small class="l-mk-ok">Starter plan</small></div>
<div class="l-mk l-mk-stat" style="--d:.24s"><p class="l-mk-t">Models available</p><b>300+</b><small>ChatGPT, Claude, Gemini &amp; more</small><small class="l-mk-ok">from 60+ AI companies</small></div>
<div class="l-mk l-mk-wide" style="--d:.36s"><p class="l-mk-t">Compare side by side</p>
<div class="l-mk-row"><span>Claude Sonnet 5.5</span><div class="l-mk-bar"><i style="--w:88%;--c:#8B5CF6"></i></div><em>1.2s</em></div>
<div class="l-mk-row"><span>GPT-6.1 Sol</span><div class="l-mk-bar"><i style="--w:74%;--c:#10A37F"></i></div><em>0.9s</em></div>
<div class="l-mk-row"><span>Gemini 4 Argon</span><div class="l-mk-bar"><i style="--w:80%;--c:#3B7BF0"></i></div><em>1.4s</em></div>
<div class="l-mk-chips"><span>🖼 Images</span><span>🎬 Video</span></div></div></div></div>
</div></section>
<section class="l-sec"><div class="l-wrap"><p class="l-kicker">How it works</p><h2>Start in <em>a minute</em></h2><p class="l-sub">No API keys, no setup.</p>
<ol class="l-steps"><li><b>Sign in</b><span>With Google or a code sent to your email.</span></li><li><b>Pick a plan</b><span>Monthly credits that work across every model. Pay by card or UPI.</span></li><li><b>Ask anything</b><span>Choose a model — or compare three — and start chatting.</span></li></ol></div></section>
<section class="l-sec" id="pricing"><div class="l-wrap"><p class="l-kicker">Pricing</p><h2>One plan <em>instead of five</em></h2>
<p class="l-sub">Why pay for every AI separately? Perri gives you all of them for less than one. Try it first: ${TRIAL_MESSAGES} free messages on fast models, no card needed.</p>
<div class="l-cur" role="group" aria-label="Currency"><button type="button" data-cur="INR" aria-pressed="true">₹ INR</button><button type="button" data-cur="USD" aria-pressed="false">$ USD</button></div>
<div class="l-vs-wrap">
<div class="l-today">
<div class="l-today-top"><span class="l-warn">⚠ What you pay today</span><span class="l-count"><b data-count>${on.length}</b> tools</span></div>
<p class="l-q">Which AI apps do you pay for?</p>
<div class="l-tiles">${others.map(o => `<button type="button" class="l-tile" data-name="${esc(o.name)} ${esc(o.plan)}" data-usd="${o.usd}" data-inr="${o.inr}" aria-pressed="${o.on}"><i style="--c:${o.color}">${o.name[0]}</i><span>${esc(o.name)}<small>${esc(o.plan)}</small></span></button>`).join("")}</div>
<ul class="l-bill">${on.map(o => `<li><span>${esc(o.name)} ${esc(o.plan)}</span><b>${money2("INR", o.inr)}</b></li>`).join("")}</ul>
<div class="l-total"><div><b>Total</b><small><span data-count>${on.length}</span> separate logins · <span data-count>${on.length}</span> bills</small></div><strong><span data-total>${money2("INR", totalInr)}</span><small>/month</small></strong></div>
</div>
<div class="l-vs" aria-hidden="true">VS</div>
<div class="l-plans">${ps.map(plan).join("")}</div>
</div>
${soon.length ? `<p class="l-soon">${soon.map(n => `<span>${esc(n)} — coming soon</span>`).join("")}</p>` : ""}
<p class="l-fine">Other services' standard monthly prices as listed on their websites (${PRICES_CHECKED}); they can change. Each service has its own usage limits; Perri plans include a monthly credit allowance shared across every model (10 credits ≈ ₹1 of AI use). Need more in a month? Top-ups from ${price("USD", TOPUPS.t2k.prices.USD)} / ${price("INR", TOPUPS.t2k.prices.INR)}.</p></div></section>
<section class="l-sec"><div class="l-wrap"><p class="l-kicker">Questions</p><h2>Good to <em>know</em></h2>
<div class="l-faq">${HOME_FAQ.map(f => `<details><summary>${esc(f.q)}</summary><p>${f.html || esc(f.a)}</p></details>`).join("")}</div>
</div></section>
</main>
<footer class="l-wrap"><span>© ${new Date().getFullYear()} Perri</span>${LEGAL}</footer>
</div>`;
}
/** Runs in <head> before the first paint: people signed in on this browser and /admin skip the landing page (src/lib/gate.ts decides for good).
    With the landing page switched off (src/flags.ts) it's always hidden. */
export const LANDING_HEAD = `<style>html.no-landing #landing{display:none}</style>
<script>${LANDING_PAGE ? "" : 'document.documentElement.classList.add("no-landing");'}try{if(!/^\\/(index\\.html)?$/.test(location.pathname)||localStorage.getItem("perri-app"))document.documentElement.classList.add("no-landing")}catch(e){document.documentElement.classList.add("no-landing")}</script>`;
export function homeLd() {
  return jsonLd({ "@context": "https://schema.org", "@graph": [ORG, { "@type": "WebSite", "@id": `${SITE}/#site`, name: "Perri", url: `${SITE}/`, publisher: { "@id": `${SITE}/#org` } }, appLd(), faqLd(HOME_FAQ)] });
}

/* ---------- robots.txt, sitemap.xml, llms.txt ---------- */
export const AI_BOTS = ["GPTBot", "OAI-SearchBot", "ChatGPT-User", "ClaudeBot", "Claude-SearchBot", "Claude-User", "PerplexityBot", "Perplexity-User", "Google-Extended", "Bingbot", "Applebot", "Applebot-Extended", "CCBot", "DuckAssistBot"];
export function robotsTxt() {
  return `# Perri — every search engine and AI assistant is welcome to read the public pages.
User-agent: *
Allow: /
Disallow: /api/
Disallow: /admin

${AI_BOTS.map(b => `User-agent: ${b}\nAllow: /\nDisallow: /api/\nDisallow: /admin`).join("\n\n")}

Sitemap: ${SITE}/sitemap.xml
`;
}
export const sitemapPaths = () => ["/", ...seoPages().map(p => p.path), "/privacy.html", "/terms.html", "/refund.html"];
export function sitemapXml(date: string) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${sitemapPaths().map(p => `  <url><loc>${SITE}${p}</loc><lastmod>${date}</lastmod><priority>${p === "/" ? "1.0" : p.endsWith(".html") ? "0.3" : "0.8"}</priority></url>`).join("\n")}
</urlset>
`;
}
export function llmsTxt() {
  const ps = plans();
  return `# Perri

> Perri (${SITE}) is a web app that puts ChatGPT, Claude, Gemini and hundreds of other AI models in one place, with one subscription. People use it to chat with any model, compare answers side by side, create images and short videos, and get answers from the live web with sources.

## What Perri does
${FEATURE_LIST.map(([h, p]) => `- **${h}**: ${p}`).join("\n")}

## Pricing
${ps.map(p => `- ${p.name}: ${fmt(p.credits)} credits a month — ${price("USD", p.prices.USD)} / ${price("INR", p.prices.INR)} (also priced in EUR, GBP, AED, SGD, AUD, CAD)`).join("\n")}
- 10 credits are about ₹1 of AI use (a 5 s 720p Seedance 2.5 clip ≈ 1,000 credits). Top-ups from ${price("USD", TOPUPS.t2k.prices.USD)} add credits to the current month. Cancel any time.

## Pages
${seoPages().map(p => `- [${p.kicker}](${SITE}${p.path}): ${p.description}`).join("\n")}
- [Privacy](${SITE}/privacy.html), [Terms](${SITE}/terms.html), [Refunds](${SITE}/refund.html)

## Contact
${CONTACT}
`;
}

/* ---------- IndexNow: tell Bing (and through it Copilot / ChatGPT search) about the pages, once per build ---------- */
export async function pingIndexNow(d: { fetch: typeof fetch; store: Pick<Store, "set"> }, buildId: string) {
  if (!(await d.store.set("indexnow:" + buildId, { at: Date.now() }, { onlyIfNew: true, ttlSec: 90 * 86400 }))) return false; // already sent for this build
  const r = await d.fetch("https://api.indexnow.org/indexnow", { method: "POST", headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify({ host: new URL(SITE).host, key: INDEXNOW_KEY, keyLocation: `${SITE}/${INDEXNOW_KEY}.txt`, urlList: sitemapPaths().map(p => SITE + p) }) });
  return r.ok || r.status === 202;
}
/** Production start: ping IndexNow when this build's sitemap hasn't been sent yet. Never blocks or crashes the server. */
export async function indexNowOnStart(d: { fetch: typeof fetch; store: Pick<Store, "set"> }, distDir: string) {
  try {
    const sitemap = await readFile(join(distDir, "sitemap.xml"), "utf8");
    const sent = await pingIndexNow(d, createHash("sha256").update(sitemap).digest("hex").slice(0, 16));
    if (sent) console.log("[perri] Sent the sitemap to IndexNow (Bing, Copilot, ChatGPT search).");
  } catch (e) { console.warn("[perri] IndexNow ping skipped:", (e as Error).message); }
}
