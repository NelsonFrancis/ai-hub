/* Writes the search-engine files into public/ (Vite copies them to dist/) and refreshes the crawlable block in index.html.
   Runs before every `npm run build`; the content itself lives in server/seo.ts. */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { seoPages, renderPage, notFoundPage, SITE_CSS, robotsTxt, sitemapXml, llmsTxt, INDEXNOW_KEY, homeLanding, homeLd, LANDING_HEAD, HOME_TITLE, HOME_DESCRIPTION } from "../server/seo";

const root = join(import.meta.dirname, ".."), pub = join(root, "public");
const write = (name: string, body: string) => writeFileSync(join(pub, name), body);

for (const p of seoPages()) write(p.file, renderPage(p));
write("404.html", notFoundPage());
write("site.css", SITE_CSS);
write("robots.txt", robotsTxt());
write("sitemap.xml", sitemapXml(new Date().toISOString().slice(0, 10)));
write("llms.txt", llmsTxt());
write(`${INDEXNOW_KEY}.txt`, INDEXNOW_KEY);

// index.html: everything between the seo markers is generated (title/description/OG text, JSON-LD, the block inside #root)
const ix = join(root, "index.html");
const attr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
let html = readFileSync(ix, "utf8");
const swap = (name: string, body: string) => {
  const re = new RegExp(`(<!--seo:${name}-->)[\\s\\S]*?(<!--/seo:${name}-->)`);
  if (!re.test(html)) throw new Error(`index.html is missing the <!--seo:${name}--> markers`);
  html = html.replace(re, (_m, a, b) => a + body + b);
};
swap("head", `\n<title>${attr(HOME_TITLE)}</title>\n<meta name="description" content="${attr(HOME_DESCRIPTION)}">\n` +
  `<meta property="og:title" content="${attr(HOME_TITLE)}"><meta property="og:description" content="${attr(HOME_DESCRIPTION)}">\n` +
  `<meta name="twitter:title" content="${attr(HOME_TITLE)}"><meta name="twitter:description" content="${attr(HOME_DESCRIPTION)}">\n${homeLd()}\n${LANDING_HEAD}\n`);
swap("body", homeLanding());
writeFileSync(ix, html);
console.log(`[seo] wrote ${seoPages().length} pages, robots.txt, sitemap.xml, llms.txt and the homepage block`);
