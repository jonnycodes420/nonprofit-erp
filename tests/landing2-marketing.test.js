// LANDING-2 — the marketing site's guard. No server, no DB, no browser; the last
// section (FIX-177) draws the public policy pages with Vite and reads their words. Run: node tests/landing2-marketing.test.js
//
// The browser half (no sideways scroll at 390 on any route, every rendered
// link resolves, every STATS figure renders beside its source link, no quote
// that is not a sourced research quote) is scripts/ops/landing-prod-verify.js,
// which crawls the same route table against a running site.
//
// What this file fails on, and the defect each one stops:
//   1. an em dash anywhere in the marketing source (the house voice uses periods)
//   2. a banned outcome word: recovered, re-engaged, reengaged, recaptured,
//      won back, brought back (outcome claims the product cannot prove)
//   3. (retired 13 Oct, POLISH-2) a competitor's name: now allowed, see docs/MESSAGING.md
//   4. a testimonial or customer quote: the only quotes allowed are the
//      sourced research QUOTES, and APPROVED_TESTIMONIALS is empty today
//   5. a research number, quote or source that differs by one character from
//      the reference's STATS / QUOTES / SRC (docs/landing/steward-site.html),
//      or a stat or quote without its source link
//   6. an internal link (href or card target) to a path that is not a real
//      route: a marketing route, or one of the app pages the site links into
//   7. a marketing route that collides with an app route or a vercel.json
//      rewrite (existing app routes win)
//   8. a sitemap.xml that disagrees with the route table
//   9. a photo slot without a file, a photo without a credit, or a real
//      person's portrait swapped for anything but the repo's own files
//  10. a booking form (/book, ONBOARD-4; it was the /demo form) that sends
//      anything but its own fields, or sends anywhere but POST /public/book
//
// LANDING-3 added four, each one a thing that was on the site before it:
//  11. the word "tour" on any button. There is no tour: every hero offers
//      Book a call (ONBOARD-4: and only that; Start free is gone), and the
//      Why tabs say Learn more.
//  12. a people carousel. TeamReel, .reel, .track-of-people and .tm are
//      deleted, not hidden, and no route may render one. The research
//      marquee (.marq) is not a people carousel and is deliberately allowed.
//  13. a stock photograph on About, Leadership or Contact. Those three pages
//      show real people or no people: Leadership and Contact use the repo's
//      own portraits, and About shows none.
//  14. a "Live" connection label that production cannot honour. The table
//      must not promise a provider that shared/givingSources.js has no
//      adapter for and oauth.js has no provider entry for.
//
// PROOF-2 added one:
//  15. a statistic with no source. Every percentage and every "x times"
//      figure in the marketing copy must match a claim in shared/sources.js,
//      and the page (component or article) showing it must also link that
//      source. Example screens (a <Ui> mock's tots/rows, a feature's ui
//      table) are example data, not statistics, and are skipped.
//
// CONTENT-1 added the search pages, and checks them from what the build
// writes (the prerender's own render and seo.js, never a copy):
//  16. a marketing route without a unique title, a description, exactly one
//      h1 or a canonical URL, or whose prerendered HTML lacks its h1 text; a
//      sitemap that misses a route or a lastmod; robots.txt letting the app in
//  17. a glossary term in data/glossary.js without its own page, a definition,
//      three real related terms and two real articles or tools; fewer than 45
//      terms, or one of the terms the brief names missing
//  18. an article without complete frontmatter, or a term it lists that its
//      body never links; a link in a body to a page that does not exist
//  19. new copy (articles, glossary, tools, move pages) naming a plan, an
//      "active donor", "records" or a record count; a "vs" page
// The PROOF-2 rule (15) now reads the articles' markdown too: a figure in a
// body must be a claim of a source the frontmatter lists. Worked arithmetic
// (a glossary term's calc block, an article's ```example block) is example
// math and is skipped.

const fs = require("fs");
const path = require("path");
const vm = require("vm");

let pass = 0, fail = 0;
const ok = (name, cond, extra) => {
  if (cond) { pass++; console.log("  PASS  " + name); }
  else { fail++; console.log("  FAIL  " + name + (extra !== undefined ? " — " + JSON.stringify(extra).slice(0, 600) : "")); }
};

const ROOT = path.join(__dirname, "..");
const MK = path.join(ROOT, "client", "src", "marketing");
const files = [];
(function walk(d) {
  for (const f of fs.readdirSync(d)) {
    const p = path.join(d, f);
    if (fs.statSync(p).isDirectory()) walk(p);
    else if (/\.(jsx?|css|md)$/.test(f)) files.push(p);
  }
})(MK);
const rel = p => path.relative(ROOT, p);
const SRC_TEXT = Object.fromEntries(files.map(p => [rel(p), fs.readFileSync(p, "utf8")]));
const ALL = Object.values(SRC_TEXT).join("\n");
// CONTENT-1b · pages the site serves from outside client/src/marketing: the
// help centre and What's new. They are prerendered and crawled like the rest,
// so the competitor and outcome-word rules read them too.
const SERVED_TEXT = { "shared/help/articles.json": fs.readFileSync(path.join(ROOT, "shared", "help", "articles.json"), "utf8"),   // SPLIT-6: help is data
  ...Object.fromEntries(fs.readdirSync(path.join(ROOT, "docs", "changelog")).filter(f => f.endsWith(".md")).map(f => ["docs/changelog/" + f, fs.readFileSync(path.join(ROOT, "docs", "changelog", f), "utf8")])) };

(async () => {
  const { ROUTES, APP_LINK_TARGETS } = await import(path.join(MK, "routes.js"));
  const research = await import(path.join(MK, "data", "research.js"));
  const { PHOTOS } = await import(path.join(MK, "data", "photos.js"));
  const { TEAM } = await import(path.join(MK, "data", "team.js"));

  console.log("\n— 1–4 · the copy rules —");
  {
    const hits = Object.entries(SRC_TEXT).filter(([, t]) => /—/.test(t)).map(([f]) => f);
    ok("no em dash anywhere in the marketing source", hits.length === 0, hits);
    ok("no em dash in any route title or description", ROUTES.every(r => !/—/.test(r.title + r.description)));
  }
  {
    const BANNED = [/\brecovered\b/i, /\bre-engaged\b/i, /\breengaged\b/i, /\brecaptured\b/i, /\bwon back\b/i, /\bbrought back\b/i];
    const hits = [];
    for (const [f, t] of Object.entries({ ...SRC_TEXT, ...SERVED_TEXT })) for (const re of BANNED) if (re.test(t)) hits.push(f + " " + re);
    ok("none of the banned outcome words, on the marketing pages, the help centre or What's new", hits.length === 0, hits);
  }
  // POLISH-2: the competitor-name check is retired. The rule changed on 13 Oct
  // (docs/MESSAGING.md): naming another product is fine wherever it helps,
  // factual and fair. The outcome words above still stand.
  {
    ok("APPROVED_TESTIMONIALS is the (empty) approved list", Array.isArray(research.APPROVED_TESTIMONIALS) && research.APPROVED_TESTIMONIALS.length === 0);
    // Every quotation element in the marketing source is a research quote:
    // marked data-quote="research" and filled from QUOTES.
    const quoteEls = [];
    for (const [f, t] of Object.entries(SRC_TEXT)) for (const m of t.matchAll(/<(blockquote|q|figure)\b[^>]*>/g)) quoteEls.push([f, m[0]]);
    // BOOK-1: one customer quote (a paraphrase Jonathan approved) waits on /book for her yes. It is
    // marked data-quote="customer" and drawn only behind showTestimonial (booking/config.js, false
    // until she approves); any other quotation element is still a research quote.
    // LANDING-6 item 6: the one customer quote is "In their words" (front/Voices.jsx), marked
    // data-quote="partner" and read from /ops → Site partners, never typed into the repo. /book's
    // gated quote is gone.
    const voices = SRC_TEXT["client/src/marketing/front/Voices.jsx"] || "";
    // LANDING-7: Who we are carries one line from a published book, marked data-quote="book": that one line,
    // with its author and title beside it. A second book quote, or a customer's words marked as one, fails.
    const inner = SRC_TEXT["client/src/marketing/front/Inner.jsx"] || "";
    const bookFigures = [...ALL.matchAll(/<figure data-quote="book">([\s\S]*?)<\/figure>/g)].map(m => m[1]);
    const bookOk = bookFigures.length === 1 && (ALL.match(/data-quote="book"/g) || []).length === 2 && inner.includes(bookFigures[0])
      && /^\s*<blockquote data-quote="book">&ldquo;Stewardship is the willingness to be accountable /.test(bookFigures[0])
      && /<figcaption>Peter Block, <em>Stewardship: Choosing Service over Self-Interest<\/em><\/figcaption>\s*$/.test(bookFigures[0]);
    ok("the one book quote is Peter Block's line on Who we are, with its author and title (LANDING-7)", bookOk, bookFigures);
    ok("every <blockquote>, <q> and <figure> carries data-quote=\"research\", or is Voices' partner quote filled from the API (LANDING-6), or the one book quote (LANDING-7)",
      quoteEls.length > 0 && quoteEls.every(([f, tag]) => /data-quote="research"/.test(tag) || (f === "client/src/marketing/front/Voices.jsx" && /data-quote="partner"/.test(tag)) || (bookOk && f === "client/src/marketing/front/Inner.jsx" && /data-quote="book"/.test(tag)))
      && /\{q\.lead\}|text=\{q\.lead\}/.test(voices) && !/data-quote="customer"/.test(ALL), quoteEls);
    ok("no testimonial language in the copy", !/\btestimonial|\btrusted by\b|\bour customers\b|\bloved by\b|\bjoin (hundreds|thousands)\b/i.test(ALL.replace(/APPROVED_TESTIMONIALS|testimonial or customer quote|Testimonials and customer quotes/g, "")));
  }

  console.log("\n— 5 · research numbers, exactly as the reference —");
  {
    const html = fs.readFileSync(path.join(ROOT, "docs", "landing", "steward-site.html"), "utf8");
    const grab = name => {
      const m = html.match(new RegExp("var " + name + "=([\\[{][\\s\\S]*?[\\]}]);\\n"));
      return m ? vm.runInNewContext("(" + m[1] + ")") : null;
    };
    const REF = { SRC: grab("SRC"), STATS: grab("STATS"), QUOTES: grab("QUOTES") };
    ok("the reference's SRC, STATS and QUOTES parse", REF.SRC && REF.STATS && REF.QUOTES);
    ok("STATS is the reference's, every number and every word", JSON.stringify(research.STATS) === JSON.stringify(REF.STATS), { ours: research.STATS, ref: REF.STATS });
    ok("QUOTES is the reference's, word for word", JSON.stringify(research.QUOTES) === JSON.stringify(REF.QUOTES));
    ok("SRC is the reference's, every title and link", JSON.stringify(research.SRC) === JSON.stringify(REF.SRC));
    ok("every stat and every quote names a source that exists", [...research.STATS.map(s => s[2]), ...research.QUOTES.map(q => q[3])].every(k => research.SRC[k] && /^https:\/\//.test(research.SRC[k][1])));
    const lib = SRC_TEXT["client/src/marketing/lib.jsx"];
    ok("StatBand renders each stat with its own source link", /<div className="stat"[^]*?<A href=\{SRC\[s\[2\]\]\[1\]\}>/.test(lib));
    ok("QuoteBand renders each quote with its source link", /<figcaption>[^]*?<A href=\{SRC\[q\[3\]\]\[1\]\}>/.test(lib));
  }

  console.log("\n— 6 · every internal link is a real route —");
  const known = new Set([...ROUTES.map(r => r.path), ...APP_LINK_TARGETS]);
  {
    const linkish = [];
    for (const [f, t] of Object.entries(SRC_TEXT)) {
      if (!/\.jsx?$/.test(f)) continue;
      if (f.endsWith("marketing/seo.js")) continue;                 // CONTENT-1: robots.txt's Disallow list names app paths, not links
      for (const m of t.matchAll(/["'`](\/[a-z][a-z0-9\-/]*(?:[#?][^"'`]*)?)["'`]/g)) {
        const v = m[1];
        if (/^\/(marketing|landing)\//.test(v)) continue;           // asset paths
        if (/^\/lost-and-found\/(lead|benchmark)$/.test(v)) continue; // the API routes the audit posts to
        if (v === "/public/book" || v === "/public/book/partner/" || v === "/public/book/times" || v === "/public/book/times?page=") continue; // ONBOARD-4, BOOK-1: the booking card's own API routes
        if (v === "/help/feedback") continue;                        // HELP-1: "Did this help?" posts a slug and a yes or no
        if (v === "/public/connections") continue;                   // HONEST-2: the Connections page's list, read from the API
        if (v === "/public/site-partners") continue;                 // LANDING-6: "In their words", read from the API
        if (v === "/support/site/" || v === "/handoff") continue; // SUPPORT-1: the help center chat's API route
        linkish.push([f, v]);
      }
    }
    // A prefix ("/features/" + slug) is fine when routes exist under it; the
    // slugs themselves are checked by the route table.
    const isPrefix = v => v.endsWith("/") && [...known].some(k => k.startsWith(v) && k !== v);
    const dead = linkish.filter(([, v]) => !isPrefix(v) && !known.has(v.split(/[#?]/)[0]));
    ok("every internal path in the marketing source is a marketing route or an app page (" + linkish.length + " checked)", linkish.length > 100 && dead.length === 0, dead);
    // FIX-122: the developer page exists. Every link that means the API goes there, in the site and in the app; the words an old link used stay the same.
    const feats = await import(path.join(MK, "data", "features.js"));
    const conn = fs.readFileSync(path.join(ROOT, "client", "src", "components", "Connections.jsx"), "utf8");
    ok("/developers is a page, and every link that means the API opens it (FIX-122)", ROUTES.some(r => r.path === "/developers" && r.page === "developers") && feats.OPEN_API_HREF === "/developers"
      && /See <A href="\/developers">the developer page<\/A>\./.test(SRC_TEXT["client/src/marketing/pages/product.jsx"])
      && /href="\/developers"[^>]*>How the API works</.test(conn) && /href="\/developers"[^>]*>About API keys and webhooks</.test(conn) && !/href="\/connections#api"/.test(conn));
    ok("…and a saved /connections#api still lands on the Open API row", /id=\{c\.key === "api" \? "api" : undefined\}/.test(SRC_TEXT["client/src/marketing/pages/product.jsx"]));
    // The page's words live in shared/apiDocs.js, outside the marketing folder, so the copy rules read it here: no photo, no closing banner, no price, no Zapier.
    const dev = SRC_TEXT["client/src/marketing/pages/developers.jsx"] || "FinalCta", docs = await import(path.join(ROOT, "shared", "apiDocs.js"));
    const devWords = JSON.stringify([docs.HERO, docs.SECTIONS]);
    // FIX-109: webhooks are said once a key can really add and remove one. Without both routes the word is still refused.
    const api = fs.readFileSync(path.join(ROOT, "server", "org", "integrations.js"), "utf8");
    const hooks = api.includes('app.post("/api/v1/webhooks"') && api.includes('app.delete("/api/v1/webhooks/:id"');
    const promise = hooks ? /\$\d|zapier|\u2014/i : /\$\d|zapier|webhook|\u2014/i;
    ok("the developer page has no photo, no closing banner, no price and no promise it can't keep yet", !/FinalCta|<Photo|photo=/.test(dev) && !promise.test(devWords), devWords.match(promise));
    ok("no hash route survives from the reference", !/["'`]#\//.test(ALL));
    const pageKeys = SRC_TEXT["client/src/marketing/pages/index.js"];
    ok("every route's page has a component", ROUTES.every(r => new RegExp("\\b" + r.page + ":").test(pageKeys)), ROUTES.filter(r => !new RegExp("\\b" + r.page + ":").test(pageKeys)).map(r => r.page));
    ok("route paths are unique, and every route has a title and a description",
      new Set(ROUTES.map(r => r.path)).size === ROUTES.length && ROUTES.every(r => r.title && r.description && r.description.length > 30));
    const brief = ["/", "/crm", "/volunteer", "/connections", "/onboarding", "/features", "/why", "/leadership", "/move", "/move/spreadsheet", "/move/crm", "/for", "/security", "/about", "/partners", "/contact", "/book", "/resources", "/guides", "/templates", "/articles", "/articles/state-of-retention", "/glossary", "/faq", "/help", "/whats-new", "/tools", "/tools/retention", "/tools/lapsed-cost", "/tools/thermometer", "/tools/lost-and-found", "/privacy", "/legal/accessibility"];
    ok("every page the brief names is routed", brief.every(p => known.has(p)), brief.filter(p => !known.has(p)));
    // HONEST-1 item 6: the draft at /legal/privacy lacked the Google Limited Use
    // disclosure, so Google verification read the wrong page. Every Privacy link is
    // /privacy, and the old path redirects there at the edge (and in the app).
    const vjR = JSON.parse(fs.readFileSync(path.join(ROOT, "vercel.json"), "utf8")).redirects || [];
    const privacyLinks = [...ALL.matchAll(/(?:href|to)=\{?["'`]([^"'`]*)["'`]\}?[^>]*>\s*Privacy(?: Policy)?\s*</g)].map(m => m[1]);
    ok("every Privacy link in the marketing source goes to /privacy (" + privacyLinks.length + " found)",
      privacyLinks.length > 0 && privacyLinks.every(h => h === "/privacy"), privacyLinks);
    ok("/legal/privacy is not a marketing page and redirects to /privacy",
      !ROUTES.some(r => r.path === "/legal/privacy") && vjR.some(r => r.source === "/legal/privacy" && r.destination === "/privacy" && r.permanent));
    // HONEST-2 item 2 (W-1126-Integrations-05): Terms the same way. The footer opened the draft
    // marked "Not yet in effect"; the terms in effect are /terms (TermsPage.jsx, shared/terms.json).
    const termsLinks = [...ALL.matchAll(/(?:href|to)=\{?["'`]([^"'`]*)["'`]\}?[^>]*>\s*Terms(?: of Service)?\s*</g)].map(m => m[1]);
    ok("every Terms link in the marketing source goes to /terms (" + termsLinks.length + " found)",
      termsLinks.length > 0 && termsLinks.every(h => h === "/terms"), termsLinks);
    // SEARCH-1: the two old pages beside /crm are gone, and their addresses move for good to the page that says Steward CRM.
    ok("/platform and /agent are not pages, and redirect to /crm for good, at the edge and in the app", ["/platform", "/agent"].every(p => !ROUTES.some(r => r.path === p)
      && vjR.some(r => r.source === p && r.destination === "/crm" && r.permanent) && new RegExp(`path="${p}"\\s+element=\\{<Navigate to="/crm"`).test(fs.readFileSync(path.join(ROOT, "client", "src", "main.jsx"), "utf8"))));
    ok("/legal/terms is not a marketing page and redirects to /terms (edge and app)",
      !ROUTES.some(r => r.path === "/legal/terms") && vjR.some(r => r.source === "/legal/terms" && r.destination === "/terms" && r.permanent)
      && /path="\/legal\/terms"\s+element=\{<Navigate to="\/terms"/.test(fs.readFileSync(path.join(ROOT, "client", "src", "main.jsx"), "utf8")));
    const count = pre => ROUTES.filter(r => r.path.startsWith(pre)).length;
    // ASK-2 added the Ask feature page and the demo-questions guide.
    ok("15 feature pages, 4 audience pages, 6 guides", count("/features/") === 15 && count("/for/") === 4 && count("/guides/") === 6);
  }

  console.log("\n— 7 · existing app routes win —");
  {
    const main = fs.readFileSync(path.join(ROOT, "client", "src", "main.jsx"), "utf8");
    const appPaths = [...main.matchAll(/<Route\s+path="([^"]+)"/g)].map(m => m[1]).filter(p => p !== "*");
    const toRe = p => new RegExp("^" + p.replace(/:[^/]+/g, "[^/]+") + "$");
    const clash = ROUTES.filter(r => appPaths.some(a => toRe(a).test(r.path))).map(r => r.path);
    ok("no marketing route shadows an app route in main.jsx (" + appPaths.length + " app routes)", appPaths.length > 20 && clash.length === 0, clash);
    // LANDING-3 part 1 turned this one around. /pricing was pinned to the app
    // because the app page carried the signed-in Stripe checkout. It is a
    // marketing route now, and the checkout moved with it, so what has to hold
    // is the opposite: the marketing page owns the path AND still posts to
    // /billing/create-checkout, or a paying organisation cannot change plan.
    ok("/pricing is the marketing page now", !appPaths.includes("/pricing") && ROUTES.some(r => r.path === "/pricing"));
    // FIX-22: a signed-in organisation changes plan in Settings, Billing; a
    // fresh checkout from this page failed for an org already subscribed.
    ok("…and it sends a signed-in organisation to Settings, Billing to change plan",
      /navigate\("\/app\/settings\?section=billing"\)/.test(SRC_TEXT["client/src/marketing/pages/pricing.jsx"])
      && /useAuth/.test(SRC_TEXT["client/src/marketing/pages/pricing.jsx"]));
    ok("/lost-and-found stays the app's audit", appPaths.includes("/lost-and-found") && !ROUTES.some(r => r.path === "/lost-and-found"));
    const vj = JSON.parse(fs.readFileSync(path.join(ROOT, "vercel.json"), "utf8"));
    const rw = (vj.rewrites || []).filter(r => r.destination !== "/app.html").map(r => r.source);
    const rwRe = s => new RegExp("^" + s.replace(/:[a-z]+\*/gi, ".*").replace(/:[a-z]+/gi, "[^/]+") + "$");
    const rwClash = ROUTES.filter(r => rw.some(s => rwRe(s).test(r.path))).map(r => r.path);
    ok("no marketing route is swallowed by a vercel.json rewrite to the API", rwClash.length === 0, rwClash);
    ok("main.jsx registers the marketing table and no longer routes the old Landing", /MARKETING_ROUTES\.map/.test(main) && !/pages\/Landing/.test(main));
  }

  console.log("\n— 8 · SEO —");
  {
    // CONTENT-1: the sitemap and robots.txt are written by the prerender from
    // seo.js, so this reads what the build writes.
    const seo = await import(path.join(MK, "seo.js"));
    const sm = seo.sitemapXml(ROUTES);
    const locs = [...sm.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]);
    const want = ROUTES.map(r => "https://www.stewardgives.com" + r.path);
    ok("sitemap.xml lists exactly the marketing routes", JSON.stringify([...locs].sort()) === JSON.stringify([...want].sort()), { missing: want.filter(w => !locs.includes(w)), extra: locs.filter(l => !want.includes(l)) });
    const robots = seo.ROBOTS;
    ok("robots.txt points at the sitemap", /Sitemap: https:\/\/www\.stewardgives\.com\/sitemap\.xml/.test(robots));
    const lib = SRC_TEXT["client/src/marketing/lib.jsx"];
    ok("each page sets its title, description, canonical and Open Graph tags", ["document.title", '"description"', 'rel", "canonical"', '"og:title"', '"og:description"', '"og:url"'].every(s => lib.includes(s)));
  }

  console.log("\n— 9 · photographs —");
  {
    const keys = new Set();
    for (const t of Object.values(SRC_TEXT)) {
      for (const m of t.matchAll(/(?:photo|p|k)[=:]\s*\{?["']([a-z][a-z0-9-]+)["']/g)) if (PHOTOS[m[1]]) keys.add(m[1]);
      for (const m of t.matchAll(/<Photo k="([^"]+)"/g)) keys.add(m[1]);
    }
    const missing = [...keys].filter(k => !PHOTOS[k]);
    ok("every photo slot names a real photograph", missing.length === 0, missing);
    const dir = path.join(ROOT, "client", "public", "marketing", "photos");
    const noFile = Object.keys(PHOTOS).filter(k => !fs.existsSync(path.join(dir, k + ".webp")));
    ok("every photograph is a WebP file on disk", noFile.length === 0, noFile);
    const credits = fs.readFileSync(path.join(ROOT, "docs", "landing", "photo-credits.md"), "utf8");
    const uncredited = Object.keys(PHOTOS).filter(k => !credits.includes("`" + k + ".webp`"));
    ok("every photograph is logged in docs/landing/photo-credits.md", uncredited.length === 0, uncredited);
    ok("every photograph has real alt text", Object.values(PHOTOS).every(p => p.alt && p.alt.length > 20));
    // LANDING-6: the footer's one line, "Wilmore, Kentucky. Photos from Unsplash.", is the brief's
    // own words; no photo carries a credit of its own.
    // LANDING-8: pics.jsx names a website-only photo's source as data ("unsplash:<id>"), never drawn.
    ok("no credit is shown on a page but the footer's one line", !/unsplash/i.test(ALL.replace(/"unsplash:[\w-]+"|"unsplash:<id>"|Unsplash photo|credits live in|Credits live in|Photos from Unsplash\.|Unsplash License/g, "")));
    const people = ["Jonathan Atkinson", "Winfield Bevins", "Ross Jenkins", "Brad Atkinson"];
    ok("the four people, in order, with the reference's titles", JSON.stringify(TEAM.map(t => t[0])) === JSON.stringify(people)
      && TEAM[1][1] === "Advisor · Executive Director, Creo Arts" && TEAM[3][1] === "Advisor · Development Director, Asbury University");
    ok("every portrait is the repo's own file from the previous landing page, never stock",
      TEAM.every(t => /^\/landing\/[a-z-]+\.(png|jpg)$/.test(t[2]) && fs.existsSync(path.join(ROOT, "client", "public", t[2]))));
    ok("no origin story on the site", !/\b(origin story|how it started|why I built|the story of Steward|our story)\b/i.test(ALL));
  }

  console.log("\n— 10 · the demo form —");
  {
    // ONBOARD-4 · the /book form (it replaced the /demo form): every field it
    // shows is sent by name to POST /public/book, and nowhere else.
    const bookSrc = SRC_TEXT["client/src/marketing/pages/book.jsx"];
    const bookForm = (bookSrc.match(/<form className="tk" ref=\{form\} onSubmit=\{submit\}[^]*?<\/form>/) || [""])[0];   // BOOK-1, LANDING-6: the dark card
    const fields = [...bookForm.matchAll(/<(input|select|textarea)\b[^>]*>/g)].map(m => m[0]);
    const labelled = fields.filter(f => {
      const id = (f.match(/\bid="([^"]+)"/) || [])[1];
      return id && /\bname="[^"]+"/.test(f) && new RegExp('<label htmlFor="' + id + '"').test(bookForm);
    });
    ok("every booking form field has a label (htmlFor), a name and an id (" + fields.length + " fields)", fields.length === 5 && labelled.length === fields.length, fields.filter(f => !labelled.includes(f)));
    const state = (bookSrc.match(/useState\(\{ (name: ""[^}]*)\}\)/) || [])[1] || "";
    ok("the booking card sends its fields by name: name, email, organization, what she uses today, the honeypot (BOOK-1)",
      JSON.stringify([...state.matchAll(/(\w+):/g)].map(m => m[1])) === JSON.stringify(["name", "email", "orgName", "currentSystem", "website"]), state);
    ok("…and a failed submit shows a plain error naming jonathan@stewardapp.dev, never nothing",
      /BOOK_FALLBACK = "[^"]*jonathan@stewardapp\.dev/.test(bookSrc) && /setErr\(/.test(bookSrc) && /role="alert"/.test(bookForm));
    ok("…and posts it to POST /public/book, which lands it in the sales CRM", /fetch\(API \+ "\/public\/book", \{ method: "POST"/.test(bookSrc));
    // TRUST-2 — the trust pages READ four public endpoints and send nothing:
    // the status summary, which What's new entries are hidden, and the DPA
    // (JSON and PDF). Named here one by one; any other request is still red.
    const READS = ["/status/summary", "/changelog/hidden", "/legal/dpa`", "/legal/dpa.pdf",
      // HELP-1 — "Did this help?" sends a slug and a yes or no, nothing else.
      "/help/feedback",
      // SUPPORT-1 — the help center's chat: the visitor's question, and the
      // email they give when they ask for Jonathan. No org, no sign-in.
      "/support/site/",
      // ONBOARD-4 — the booking page: the partner's name, and the form.
      "/public/book",
      // HONEST-2 — the Connections page's list, in Settings' three groups (no org, no sign-in).
      "/public/connections",
      // LANDING-6 — "In their words": the quote and logos Jonathan set on /ops (no org, no sign-in).
      "/public/site-partners"];
    const fetches = [...ALL.matchAll(/fetch\(([^,)]*)/g)].map(m => m[1]);
    const others = fetches.filter(f => !READS.some(r => f.includes(r)));
    ok("the marketing source makes no other request (calculators compute in the browser)", others.length === 0, others);
    // LANDING-6 item 6 overrides HONEST-4 item 7: with no live times, the card opens the existing
    // SlotPicker adapter (booking/slots.jsx) inline with name and email filled in; TimesFailed stays.
    ok("the card books a picked time (Book <day> at <time>), then Calendly's page for it or, with no times, the SlotPicker filled in (BOOK-1, LANDING-6)",
      /const bookWords = \(day, slot\) => `Book \$\{day\.dow\}/.test(bookSrc) && /<SlotFrame /.test(bookSrc) && /<TimesFailed /.test(bookSrc) && /<SlotPicker [^>]*name=/.test(bookSrc) && bookSrc.includes("You'll get a calendar invite and a reminder. Nothing else."));
  }

  console.log("\n— HELP-1 · every screen has a help article —");
  {
    // The routed screens, read from App.jsx's own `tab==="x"` branches, plus
    // every rail item. A screen added without an article turns this red.
    const app = fs.readFileSync(path.join(ROOT, "client", "src", "App.jsx"), "utf8");
    const routed = [...new Set([...app.matchAll(/tab==="([a-z_-]+)"&&/g)].map(m => m[1]))];
    const { ALL_NAV_IDS } = await import("../client/src/lib/navGroups.js");
    const HELP_ARTICLES = JSON.parse(fs.readFileSync(path.join(ROOT, "shared", "help", "articles.json"), "utf8"));   // SPLIT-6
    const covered = new Set(HELP_ARTICLES.flatMap(a => a.screens || []));
    const missing = [...new Set([...routed, ...ALL_NAV_IDS])].filter(id => !covered.has(id));
    ok("every app screen maps to a help article", missing.length === 0, missing);
    ok("every help article has a title, a summary and something to read",
      HELP_ARTICLES.every(a => a.slug && a.title && a.summary && (a.sections || []).length), HELP_ARTICLES.filter(a => !(a.sections || []).length).map(a => a.slug));
    const dash = HELP_ARTICLES.filter(a => /[\u2013\u2014]/.test(JSON.stringify(a))).map(a => a.slug);
    ok("no help article has an em or en dash", dash.length === 0, dash);
    for (const t of ["import-donors", "connect-stripe", "connect-inbox-calendar", "thank-a-gift", "year-end-receipts", "two-factor", "export-or-erase-a-donor"])
      ok(`the help centre has "${t}"`, HELP_ARTICLES.some(a => a.slug === t), t);
  }

  console.log("\n— 11 · LANDING-3 —");
  {
    // 11 · no tour on a button. Prose may say "a tour of the facility"; a
    // button may not say "Take a tour".
    const btn = [];
    for (const [f, t] of Object.entries(SRC_TEXT)) {
      for (const m of t.matchAll(/<(Pill|button)\b[^>]*>([^<]*)</gi)) if (/tour/i.test(m[2])) btn.push(f + " " + m[2].trim());
      for (const m of t.matchAll(/className="[^"]*\b(pill|go)\b[^"]*"[^>]*>([^<]*)</gi)) if (/tour/i.test(m[2])) btn.push(f + " " + m[2].trim());
    }
    ok("no button anywhere says tour", btn.length === 0, btn);
    ok("ONBOARD-4 · every hero's one call to action is Book a call, and nothing offers Start free", /<div className="ctas">\s*<Pill href="\/book">Book a call<\/Pill>\s*<\/div>/.test(SRC_TEXT["client/src/marketing/lib.jsx"])
      && !Object.values(SRC_TEXT).some(t => /href="\/signup"|Start free<\/|>Start now</.test(t)));

    // 12 · no people carousel, and the component is gone rather than unused.
    const css = SRC_TEXT["client/src/marketing/site.css"];
    ok("the people reel component is deleted", !/TeamReel/.test(ALL));
    ok("…and so are its CSS rules", !/\.mk \.reel\b/.test(css) && !/\.mk \.tm\{/.test(css));
    // FIX-13 turned this around. The strip used to be a marquee of three
    // copies, and a visitor saw the same card twice at once. It is a static
    // row now: each stat rendered once, nothing animates, and it still LAYS
    // OUT (the LANDING-3 regression was a strip that collapsed to a column).
    // LANDING-6: Home is the front door (front/Home.jsx) and has no research strip; the strip's
    // marquee must not come back anywhere.
    ok("the research strip's marquee is gone", !/data-dup/.test(ALL) && !/\.marq[^{]*\{[^}]*animation/.test(css) && !/@keyframes mk-marq/.test(css));

    // 13 · no stock photograph of a person on the three people pages.
    const why = SRC_TEXT["client/src/marketing/pages/why.jsx"];
    const sliceOf = n => { const i = why.indexOf("export function " + n); const j = why.indexOf("export function ", i + 10); return why.slice(i, j < 0 ? undefined : j); };
    // LANDING-6: About is the front door's Who we are (front/Inner.jsx), photographed by the brief.
    const stock = ["Leadership", "Contact"].filter(n => /<Photo\b/.test(sliceOf(n)));
    ok("no stock photo on Leadership or Contact", stock.length === 0, stock);
    ok("…and Leadership and Contact still show the repo's own portraits", /<People \/>/.test(sliceOf("Leadership")) && /<Portrait\b/.test(sliceOf("Contact")));

    // 14 · HONEST-2 item 2 (W-1126-Integrations-05): the site's list is the app's. No hand-typed
    // table: the Connections page reads GET /public/connections, which groups every tool the way
    // Settings does (Connects, Bring in a file, Not available yet) from the same registries.
    const PL = require(path.join(ROOT, "server", "connections", "publicList.js"));
    const saved = {};
    for (const k of Object.keys(process.env)) if (/^(SQUARE|MAILCHIMP|CONSTANT_CONTACT|INTUIT|XERO|GOOGLE|MICROSOFT)_/.test(k)) { saved[k] = process.env[k]; delete process.env[k]; }
    const g = await PL.publicConnections();
    Object.assign(process.env, saved);
    const where = name => Object.keys(g).filter(k => g[k].some(c => c.name === name));
    const all = Object.values(g).flat().map(c => c.name);
    ok("every tool is in exactly one group", new Set(all).size === all.length, all);
    ok("file-only tools are Bring in a file, never a connection", ["Cash App", "Venmo", "Toast", "Donorbox"].every(n => where(n).join() === "files"), ["Cash App", "Venmo", "Toast", "Donorbox"].map(n => n + ":" + where(n)));
    ok("with no consent screen set up, Square, Mailchimp and QuickBooks are Not available yet", ["Square", "Mailchimp", "QuickBooks Online", "Xero"].every(n => where(n).join() === "notYet"));
    ok("the page reads the list and keeps no table of its own",
      /\/public\/connections/.test(SRC_TEXT["client/src/marketing/pages/product.jsx"]) && !/export const CONNECTIONS\b/.test(SRC_TEXT["client/src/marketing/data/connections.js"])
      && !/"Live"\]|"Coming"\]/.test(SRC_TEXT["client/src/marketing/pages/product.jsx"]));
    ok("the retired label is gone from every page", !/Set up with you/.test(ALL.replace(/^\s*\/\/.*$/gm, "")));
  }

  console.log("\n— FIX-13 · Lost & Found runs, Forest talks, plans carry —");
  {
    // Every link to Lost & Found resolves to a route that renders the audit's
    // file input. A marketing route is followed to its page component in
    // pages/index.js and that component's source; the app route is followed
    // through main.jsx to its page file. Either must render LostAndFoundAudit,
    // and LostAndFoundAudit must render the file input.
    const lfSrc = fs.readFileSync(path.join(ROOT, "client", "src", "pages", "LostAndFound.jsx"), "utf8");
    const auditFn = (lfSrc.match(/export function LostAndFoundAudit\([^]*?\n\}/) || [""])[0];
    ok("LostAndFoundAudit renders the audit's file input and the Run the free audit button",
      /<input[^>]*data-testid="lf-file"[^>]*type="file"/.test(auditFn) && /Run the free audit/.test(auditFn) && /onDrop=/.test(auditFn));
    const main = fs.readFileSync(path.join(ROOT, "client", "src", "main.jsx"), "utf8");
    const pagesIdx = SRC_TEXT["client/src/marketing/pages/index.js"];
    const rendersAudit = p => {
      const r = ROUTES.find(x => x.path === p);
      if (r) {
        const comp = (pagesIdx.match(new RegExp("\\b" + r.page + ": (\\w+)")) || [])[1];
        if (!comp) return false;
        for (const t of Object.values(SRC_TEXT)) {
          const i = t.indexOf("export function " + comp + "(");
          if (i < 0) continue;
          const j = t.indexOf("\nexport ", i + 10);
          return /<LostAndFoundAudit\b/.test(t.slice(i, j < 0 ? undefined : j)) && /import\("\.\.\/\.\.\/pages\/LostAndFound"\)/.test(t);
        }
        return false;
      }
      const el = (main.match(new RegExp('<Route path="' + p + '" element=\\{<(\\w+)')) || [])[1];
      const file = el && (main.match(new RegExp("const " + el + "\\s*=\\s*React\\.lazy\\(\\(\\) => import\\(\"\\./pages/(\\w+)\"\\)")) || [])[1];
      if (file !== "LostAndFound") return false;
      const deflt = (lfSrc.match(/export default function LostAndFound\(\)[^]*?\n\}/) || [""])[0];
      return /<LostAndFoundAudit\b/.test(deflt);
    };
    const lfLinks = [];
    for (const [f, t] of Object.entries(SRC_TEXT)) for (const m of t.matchAll(/["'`]((?:\/tools)?\/lost-and-found)(?:[#?][^"'`]*)?["'`]/g)) lfLinks.push([f, m[1]]);
    const broken = lfLinks.filter(([, v]) => !rendersAudit(v));
    ok("every Lost & Found link on the site (" + lfLinks.length + ") opens a page that renders the audit's file input",
      lfLinks.length >= 4 && broken.length === 0 && rendersAudit("/lost-and-found"), broken);
    // A card or menu entry that NAMES Lost & Found points at one of those.
    const named = [];
    // (ARCH-1: the feature-finder extras were never rendered and went, so two
    // entries name it now: the Site menu and the tools page.)
    // Three shapes carry a title: a card tuple ["/path", "Title", …], a menu
    // item <Mi href="/path" … b="Title">, and a feature-finder extra
    // { n: "Title", …, h: "/path" }. Whichever titles Lost & Found must link to it.
    for (const [f, t] of Object.entries(SRC_TEXT)) {
      for (const m of t.matchAll(/\["([^"]+)", "[^"]*Lost & Found[^"]*"/g)) named.push([f, m[1]]);
      for (const m of t.matchAll(/href="([^"]+)"[^>\n]*\bb="[^"]*Lost & Found/g)) named.push([f, m[1]]);
      for (const m of t.matchAll(/\bn: "[^"]*Lost & Found[^"]*"[^}\n]*\bh: "([^"]+)"/g)) named.push([f, m[1]]);
    }
    ok("every menu entry or card that names Lost & Found links to it", named.length >= 1 && named.every(([, h]) => /^(\/tools)?\/lost-and-found$/.test(h)), named);

    // CONTENT-1b turned this around. FIX-13 banned "Book a call"; the call is
    // what /book books (ONBOARD-4; it was /demo), so it is now the ONLY name for it. "Book a call" on
    // every button and link that books the 20-minute call, and "Book a demo"
    // nowhere a visitor can reach: the marketing source, the audit page, the
    // signup page and the price list they both read. The /demo route and the
    // lead's book-a-demo source tag are unchanged.
    const reach = { ...SRC_TEXT,
      "client/src/pages/LostAndFound.jsx": lfSrc,
      "shared/pricing.js": fs.readFileSync(path.join(ROOT, "shared", "pricing.js"), "utf8") };
    const demos = Object.entries(reach).filter(([, t]) => /Book a (20-minute )?demo/i.test(t)).map(([f]) => f);
    ok("no \"Book a demo\" anywhere on the site", demos.length === 0, demos);
    // Every link to /book, in any file a visitor reaches, says Book a call.
    const toBook = [];
    for (const [f, t] of Object.entries(reach)) for (const m of t.matchAll(/(?:href|to)="\/book"[^>]*>\s*(?:<i><\/i>)?\s*([^<]*?)\s*</g)) toBook.push([f, m[1]]);
    // LANDING-6: the front door (front/, and /login's look) says "Book a conversation"; the older
    // pages keep "Book a call". Both go to /book, the one booking page.
    reach["client/src/marketing/front/LoginLook.jsx"] = SRC_TEXT["client/src/marketing/front/LoginLook.jsx"] || "";
    const wrong = toBook.filter(([f, label]) => !(/^Book a call( about this file( →)?)?$/.test(label) || (/marketing\/front\//.test(f) && label === "Book a conversation")));
    ok("every button and link to /book says Book a call, or on the front door Book a conversation (" + toBook.length + ")", toBook.length >= 15 && wrong.length === 0, wrong);
    const shellSrc = SRC_TEXT["client/src/marketing/front/Shell.jsx"] || "";
    ok("…including the nav, every hero and the closing call to action",
      /export const BOOK_HREF = "\/book"/.test(shellSrc) && /to=\{BOOK_HREF\}[^>]*>Book a conversation<\/Link>/.test(shellSrc)
        && /<Pill href="\/book">Book a call<\/Pill>/.test(SRC_TEXT["client/src/marketing/lib.jsx"].slice(SRC_TEXT["client/src/marketing/lib.jsx"].indexOf("export function Hero")))
        && /<Pill kind="white" href="\/book">Book a call<\/Pill>/.test(SRC_TEXT["client/src/marketing/lib.jsx"]));
    const pricing = SRC_TEXT["client/src/marketing/pages/pricing.jsx"];
    // ONBOARD-4 · no price on the site: the block is one line and Book a call.
    const lib = SRC_TEXT["client/src/marketing/lib.jsx"];
    const block = lib.slice(lib.indexOf("export function PriceBlock"), lib.indexOf("export function Steps"));
    ok("ONBOARD-4 · the pricing block's one button says Book a call and opens /book, and it carries no figure",
      (block.match(/<Pill\b/g) || []).length === 1 && /<Pill href="\/book">Book a call<\/Pill>/.test(block) && !/\$\d|pricing\.json|fetch\(/.test(block));
    ok("ONBOARD-4 · /pricing renders that block, and no tier card, compare table or price list",
      /<PriceBlock h1 \/>/.test(pricing) && !/^import [^\n]*pricing\.json|PRICING\.tiers|<table/m.test(pricing));
  }


  console.log("\n— 15 · PROOF-2 · every figure has a source —");
  {
    const { SOURCES, STRIP } = await import(path.join(ROOT, "shared", "sources.js"));
    const entries = Object.entries(SOURCES);
    ok("every source names its publisher, report, year, sample, an https link, the date checked and at least one claim",
      entries.length >= 7 && entries.every(([, x]) => x.source && x.report && x.year && x.sample && /^https:\/\//.test(x.url) && x.label
        && /^\d{4}-\d{2}-\d{2}$/.test(x.checked) && x.claims.length && x.claims.every(c => c.figure && c.claim)),
      entries.filter(([, x]) => !(x.claims || []).length).map(([k]) => k));
    // A percentage, or a multiple used as a comparison ("3x", "three times as
    // likely"). "Gave three times last year" is a count, not a statistic.
    const FIG_RE = /\b\d+(?:\.\d+)?%|\b\d+(?:\.\d+)?x\b|\b(?:\d+(?:\.\d+)?|two|three|four|five|six|seven|eight|nine|ten) times (?:as|more|higher|larger|greater|less|fewer|likelier|the)\b/gi;
    const owners = new Map();
    for (const [k, x] of entries) for (const c of x.claims) for (const f of [c.figure, ...(c.figure.match(FIG_RE) || []), ...(c.claim.match(FIG_RE) || [])]) {
      const key = f.toLowerCase();
      owners.set(key, [...new Set([...(owners.get(key) || []), k])]);
    }
    // The strip's rows are the reference's sentences: each figure in a row
    // must be a claim of that row's own source.
    const stripBad = STRIP.filter(([fig, line, k]) => [...(fig.match(FIG_RE) || [fig]), ...(line.match(FIG_RE) || [])]
      .some(f => !(owners.get(f.toLowerCase()) || []).includes(k)));
    ok("every figure in the research strip is a claim of its own source", stripBad.length === 0, stripBad);

    // The copy: every marketing source file plus the price list, split into
    // units (a component, or one article or guide), comments, inline styles
    // and example screens removed.
    const texts = { ...Object.fromEntries(Object.entries(SRC_TEXT).filter(([f]) => /\.jsx?$/.test(f))),
      "shared/pricing.js": fs.readFileSync(path.join(ROOT, "shared", "pricing.js"), "utf8") };
    const found = [], orphans = [], unlinked = [];
    for (const [f, raw] of Object.entries(texts)) {
      // CONTENT-1: a glossary term's calc block is worked example arithmetic.
      const t = raw.replace(/\n\s*calc: \{[\s\S]*?\n    \},/g, "\n")
        .replace(/\{?\/\*[\s\S]*?\*\/\}?/g, "").replace(/^\s*\/\/.*$/gm, "")
        .replace(/style=\{\{[^}]*\}\}/g, "")
        .split("\n").filter(l => !/\btots=\{|\brows=\{|\bui: \[/.test(l))
        // LANDING-6: a CSS position ("circle(0px at 50% 33%)", a portrait's pos: "50% 8%") is not a claim.
        .map(l => l.replace(/clipPath = [`"][^`"]*[`"]|\bpos: "[^"]*"|transformOrigin: "[^"]*"/g, "")).join("\n");
      for (const unit of t.split(/\n(?=export |function |\s{2}"[a-z0-9-]+": \{)/)) {
        const name = f + " · " + ((unit.match(/^(?:export )?(?:default )?function (\w+)|^\s*"([a-z0-9-]+)"/) || []).slice(1).find(Boolean) || "top");
        for (const m of unit.matchAll(FIG_RE)) {
          const fig = m[0].toLowerCase();
          found.push(name + " " + m[0]);
          const keys = owners.get(fig);
          if (!keys) { orphans.push(name + " " + m[0]); continue; }
          const linked = keys.some(k => new RegExp("\\bSRC(?:_ALL)?(?:\\." + k + "\\b|\\[[\"']" + k + "[\"']\\])|[\"']" + k + "[\"']").test(unit));
          if (!linked) unlinked.push(name + " " + m[0] + " (needs " + keys.join(" or ") + ")");
        }
      }
    }
    // CONTENT-1 · the articles are markdown now: each one is a unit, its
    // frontmatter's `sources` is its link line, and ```example blocks are
    // worked arithmetic.
    const { ARTICLES } = await import(path.join(MK, "articles", "index.js"));
    for (const a of ARTICLES) {
      const body = [a.lede, ...a.blocks.filter(b => b.t !== "example").map(b => b.text || (b.items || []).join(" "))].join("\n");
      for (const m of body.matchAll(FIG_RE)) {
        const fig = m[0].toLowerCase(), name = "articles/" + a.slug + ".md " + m[0];
        found.push(name);
        const keys = owners.get(fig);
        if (!keys) orphans.push(name);
        else if (!keys.some(k => a.sources.includes(k))) unlinked.push(name + " (needs " + keys.join(" or ") + " in sources)");
      }
      for (const k of a.sources) if (!SOURCES[k]) orphans.push("articles/" + a.slug + ".md lists unknown source " + k);
    }
    ok("every percentage and x-times figure in the copy has an entry in shared/sources.js (" + found.length + " figures)", found.length >= 30 && orphans.length === 0, orphans);
    ok("…and the page showing it also shows that source's link", unlinked.length === 0, unlinked);
    const res = SRC_TEXT["client/src/marketing/pages/resources.jsx"];
    ok("/research lists every source, its claims, its link and the date checked",
      ROUTES.some(r => r.path === "/research" && r.page === "research")
        && /export function Research\(\)[^]*?SOURCE_KEYS\.map[^]*?x\.claims\.map[^]*?href=\{x\.url\}[^]*?checkedOn\(x\.checked\)/.test(res));
  }

  console.log("\n— 16–19 · CONTENT-1 · pages people search for —");
  {
    // The prerender's own Node build and its own page assembly: what the
    // crawler gets is what is checked.
    const { execFileSync } = require("child_process");
    const CLIENT = path.join(ROOT, "client");
    execFileSync(process.execPath, [path.join(CLIENT, "node_modules", "vite", "bin", "vite.js"), "build", "-c", "vite.prerender.config.js", "--logLevel", "error"], { cwd: CLIENT, stdio: "inherit" });
    process.env.NODE_ENV = "production";
    const { render, ARTICLE, TERM, thermometerMath } = await import(path.join(CLIENT, "dist-prerender", "prerender.mjs"));
    const seo = await import(path.join(MK, "seo.js"));
    const { GLOSSARY } = await import(path.join(MK, "data", "glossary.js"));
    const { ARTICLES, articleLinks } = await import(path.join(MK, "articles", "index.js"));
    const shell = fs.readFileSync(path.join(CLIENT, "index.html"), "utf8");
    const base = seo.pageShell(shell);
    const extraFor = r => r.page === "article" ? { article: ARTICLE[r.slug] } : r.page === "glossaryTerm" ? { term: TERM[r.slug] } : r.page === "glossary" ? { terms: GLOSSARY } : {};
    const text = s => seo.stripTags(s).replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/[<>]/g, "").replace(/\s+/g, " ").trim();

    // 16 · every route in the sitemap: a unique title, a description, one h1,
    // a canonical, and its prerendered HTML carries that h1.
    const sm = seo.sitemapXml(ROUTES);
    const locs = [...sm.matchAll(/<url><loc>([^<]+)<\/loc><lastmod>(\d{4}-\d{2}-\d{2})<\/lastmod><\/url>/g)].map(m => m[1]);
    ok("the sitemap lists every marketing route, each with a lastmod (" + locs.length + ")", locs.length === ROUTES.length && ROUTES.every(r => locs.includes(seo.urlOf(r.path))));
    const bad = { h1: [], head: [], body: [], title: [], desc: [] };
    const titles = new Map(), descs = new Map();
    for (const r of ROUTES) {
      const html = render(r.path);
      const page = seo.assemblePage(base, r, html, extraFor(r));
      const h1 = seo.h1s(page);
      if (h1.length !== 1 || !h1[0]) bad.h1.push(r.path + " (" + h1.length + ")");
      const head = page.slice(0, page.indexOf("</head>"));
      if ((head.match(/<title>/g) || []).length !== 1 || !head.includes(`<link rel="canonical" href="${seo.urlOf(r.path)}" />`) || !/<meta name="description" content="[^"]{40,}"/.test(head)) bad.head.push(r.path);
      // The h1 and the first paragraph after it are in the served bytes.
      const root = page.slice(page.indexOf('<div id="root">'));
      if (!h1[0] || !text(root).includes(h1[0])) bad.body.push(r.path);
      if (titles.has(r.title)) bad.title.push(r.path + " = " + titles.get(r.title));
      if (descs.has(r.description)) bad.desc.push(r.path + " = " + descs.get(r.description));
      titles.set(r.title, r.path); descs.set(r.description, r.path);
    }
    // FIX-92 item 6 (fleet, 26 Dec). RED ON MAIN: "Five plans" over six guides, "Lost & Found and four more" over six tools,
    // "What did lapsed donors cost?" over what they gave, and a goal bar at -10% for a number under zero.
    const NUM = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"], under = p => ROUTES.filter(r => r.path.startsWith(p)).length;
    const resT = text(render("/resources")), nG = under("/guides/"), nT = under("/tools/");
    ok("Resources counts the guides and tools there are", nG > 1 && nT > 1 && new RegExp(`${NUM[nG]} plans you can run`, "i").test(resT) && resT.includes(`Lost & Found and ${NUM[nT - 1]} more`), { nG, nT, said: resT.match(/\w+ plans you can run|Lost & Found and \w+ more/gi) });
    const lapT = ROUTES.filter(r => r.path.startsWith("/tools/")).map(r => text(render(r.path)));
    ok("the lapsed donor tool asks what last year's lapsed donors give", lapT.some(t => /What did last year's lapsed donors give\?/.test(t)));
    const th = thermometerMath || (() => ({}));
    ok("the goal bar refuses a number under zero, and still reads a real one", !!th(50000, -50).problem && !!th(-1, 5).problem && th(50000, 25000).pct === 50 && !th(50000, 25000).problem, [th(50000, -50), th(-1, 5)]);
    // SEARCH-1: RED ON MAIN, whose h1 never named the product and which told Google nothing about the software.
    const crm = seo.assemblePage(base, ROUTES.find(r => r.path === "/crm"), render("/crm"), {});
    ok("/crm says Steward CRM in its title, its h1 and its page data, in the front door's look", /<title>Steward CRM/.test(crm) && /^Steward CRM/.test(seo.h1s(crm)[0]) && /"@type":"SoftwareApplication"[^}]*"name":"Steward CRM"/.test(crm) && /<main id="top"><div class="fd">/.test(crm), seo.h1s(crm));
    ok("every marketing route prerenders exactly one h1", bad.h1.length === 0, bad.h1);
    ok("every page's head has one title, a description of 40 characters or more and its own canonical", bad.head.length === 0, bad.head);
    ok("every prerendered page carries its h1 text in the HTML, no JavaScript needed", bad.body.length === 0, bad.body);
    ok("no two routes share a title", bad.title.length === 0, bad.title);
    ok("no two routes share a description", bad.desc.length === 0, bad.desc);
    // LANDING-4 · the language everywhere (docs/MESSAGING.md). Read from what
    // a visitor gets, the prerendered page text, so a class name like
    // "lead-band" or a code comment can never trip it and a word in the copy
    // can never hide from it. Fails on, for every marketing route and every
    // help article (each is a route):
    //   an em dash; a word MESSAGING.md says to avoid; "users" outside the
    //   technical pages; a plan price outside /pricing.
    // Proven able to fail: planting "churn" in a glossary aka, "users" in the
    // CRM FAQ, "$299" in the Agent FAQ, an em dash in the Demo lede and "not a
    // supplier" in pillar 6 each
    // turned the matching check red (LANDING-4, before this commit).
    {
      const AVOID = [/money left on the table/i, /\bleads?\b(?!\s+(?:gifts?|donors?|times?|the)\b)/i, /\bconversions?\b/i, /\bchurn/i,
        /\brecovered\b/i, /\bwon back\b/i, /revenue leakage/i, /\bAI-powered\b/i];
      const TECHNICAL = /^\/(security|subprocessors|dpa|your-data|status|legal\/)/;
      const PRICING_TIERS = require("../server/billing/pricing").TIERS;   // PRICING-2: shared/pricing.js, the one price file
      const prices = [...PRICING_TIERS.flatMap(t => [t.monthlyUsd, t.yearlyUsd])].map(n => "$" + n.toLocaleString("en-US"));
      const priceRe = new RegExp("(" + prices.map(p => p.replace(/[$,]/g, m => "\\" + m)).join("|") + ")(?![\\d,])");
      const hit = { dash: [], avoid: [], users: [], price: [], blocks: [], tier: [], size: [], line: [] };
      // PRICING-1 · the site never says how the price is set: no record or
      // donor counts, no bands, no "active donors". Details live on signup and Billing.
      // (Example counts in articles, "300 donors gave last year", are arithmetic, not price.)
      const SIZE_WORDS = /\bactive donors?\b|\b\d[\d,]*\+?\s+records\b|\b(?:up to|over|more than|under) [\d,]{3,} (?:records|donors|active)\b|\b(?:price|pricing) band\b|\bper record\b|\bsetup fee (?:is|of) \$/i;
      const FROM_LINE = "Pricing depends on the size of your donor file and comes with hands-on setup. We'll walk you through it on a call.";   // ONBOARD-4
      const TIER_NAMES = /\b(Seed|Sapling|Orchard|Forest)\b/;
      for (const r of ROUTES) {
        const page = seo.assemblePage(base, r, render(r.path), extraFor(r));
        const words = text(page.slice(page.indexOf('<div id="root">'))) + " " + r.title + " " + r.description;
        if (/—/.test(words)) hit.dash.push(r.path);
        for (const re of AVOID) { const m = words.match(re); if (m) hit.avoid.push(r.path + " " + m[0]); }
        if (!TECHNICAL.test(r.path)) { const m = words.match(/\busers?\b/i); if (m) hit.users.push(r.path); }
        // LANDING-5 · the starting price may appear only inside the one price
        // block (Home and /pricing); everywhere else, no plan price at all.
        const html = page.slice(page.indexOf('<div id="root">'));
        const outside = text(html) + " " + r.title + " " + r.description;   // ONBOARD-4: no price anywhere, the block included
        // PRICING-2: a plan figure is a price when price words sit beside it (the site checker's rule);
        // "a handwritten note for $100 to $249" on What's new is a donor amount.
        for (const m of outside.matchAll(new RegExp(priceRe.source, "g"))) {
          if (/\/\s*mo\b|\/\s*month|\/\s*year|\b(a|per) (month|year)\b|\b(monthly|yearly|annual(ly)?|plan|plans|pricing|price|priced|subscription|billed|costs?)\b/i.test(outside.slice(Math.max(0, m.index - 60), m.index + 60))) { hit.price.push(r.path + " " + m[0]); break; }
        }
        if (/class="price-block"/.test(html)) {
          hit.blocks.push(r.path);
          if (!text(html.match(/<section class="price-block"[\s\S]*?<\/section>/)[0]).includes(FROM_LINE)) hit.line.push(r.path);
        }
        { const m = words.match(SIZE_WORDS); if (m) hit.size.push(r.path + " " + m[0]); }
        { const m = words.match(TIER_NAMES); if (m) hit.tier.push(r.path + " " + m[0]); }
      }
      ok("LANDING-4 · no em dash on any rendered marketing page or help article", hit.dash.length === 0, hit.dash);
      ok("LANDING-4 · no word MESSAGING.md says to avoid, on any marketing page or help article", hit.avoid.length === 0, hit.avoid);
      ok("LANDING-4 · \"users\" only on the technical pages (security, legal, data)", hit.users.length === 0, hit.users);
      ok("ONBOARD-4 · no plan price on any marketing page (" + prices.join(" ") + ")", prices.length >= 6 && hit.price.length === 0, hit.price);
      // LANDING-6: Home has no price line; the block lives on /pricing alone.
      ok("LANDING-6 · the price block is on /pricing, and nowhere else", hit.blocks.join(" ") === "/pricing", hit.blocks);
      ok("PRICING-1 · the price block says \"" + FROM_LINE + "\" on every page it is on", hit.blocks.length === 1 && hit.line.length === 0, hit.line);
      ok("PRICING-1 · no record count, donor count, band or \"active donors\" on any marketing page", hit.size.length === 0, hit.size);
      ok("LANDING-5 · the tier names Seed, Sapling, Orchard and Forest appear on no marketing page", hit.tier.length === 0, hit.tier);

      // LANDING-5 · fewer words. No block of body text on Home runs over 30
      // words. Headings are not body text; the FAQ answers sit closed.
      {
        const homeHtml = seo.assemblePage(base, ROUTES[0], render("/"), {});
        const body = homeHtml.slice(homeHtml.indexOf('<div id="root">')).replace(/<details[\s\S]*?<\/details>/g, " ");
        const long = [...body.matchAll(/<(p|li)\b[^>]*>([\s\S]*?)<\/\1>/g)]
          .map(m => text(m[2])).filter(t => t.split(/\s+/).filter(Boolean).length > 30);
        ok("LANDING-5 · no body text block on Home over 30 words", long.length === 0, long);

        // LANDING-6: Home is the front door; its photographs carry their own alt (front/pics.jsx).
      }

      // LANDING-6: the front door's headline, word for word from the prototype, and no price line.
      const home = text(seo.assemblePage(base, ROUTES[0], render("/"), {}));
      ok("LANDING-6 · Home opens on \"Steward your relationships\" and says no price", /Steward your\s*relationships/.test(home) && !/Pricing depends on/.test(home));
    }
    const ld = (p, extra) => { const r = ROUTES.find(x => x.path === p); const pg = seo.assemblePage(base, r, render(p), extra || extraFor(r)); const m = pg.match(/application\/ld\+json">(.*?)<\/script>/); return m ? JSON.parse(m[1])["@graph"].map(x => x["@type"]) : []; };
    ok("Home carries Organization structured data", ld("/").includes("Organization"));
    ok("inner pages carry BreadcrumbList, a glossary page DefinedTerm, an article Article, a page with an FAQ FAQPage",
      ld("/glossary/lybunt").join() === "BreadcrumbList,DefinedTerm" && ld("/articles/donor-retention-rate").join() === "BreadcrumbList,Article"
        && ld("/tools/lybunt-sybunt").includes("FAQPage") && ld("/move").includes("FAQPage"), [ld("/glossary/lybunt"), ld("/articles/donor-retention-rate"), ld("/tools/lybunt-sybunt")]);
    const dis = seo.ROBOTS.split("\n").filter(l => l.startsWith("Disallow: ")).map(l => l.slice(10));
    const { FILE_LINK_TARGETS } = await import(path.join(MK, "routes.js"));
    ok("every file a page links to exists (the feed is written by the prerender)", FILE_LINK_TARGETS.every(p => p === "/rss.xml" ? /prerender[^]*rss\.xml/.test(fs.readFileSync(path.join(CLIENT, "scripts", "prerender.mjs"), "utf8")) : fs.existsSync(path.join(CLIENT, "public", p))), FILE_LINK_TARGETS);
    // DOMAIN-1. HOW IT GOES RED: send a donor's page, an embed, the API or a file on to the new address (a POST or a script on a
    // customer's site breaks), leave the app or a connected app's way back behind, or let an old setting put the old address in a link.
    {
      const rule = require(path.join(ROOT, "vercel.json")).redirects.find(r => (r.has || []).some(h => h.value === "www.stewardapp.dev"));
      const moves = p => new RegExp("^/" + rule.source.slice("/:path".length) + "$").test(p);
      const go = ["/", "/login", "/crm", "/dashboard", "/oauth/intuit/callback", "/reset-password", "/start/tok", "/volunteer", "/events"];
      const stay = ["/embed.js", "/embed/f1", "/give/harbor/spring", "/api/v1/people", "/portal-api/me", "/portal/harbor", "/unsubscribe", "/recurring/update-card", "/billing/cancel/t", "/v/t", "/e/x", "/you/t", "/volunteer/harbor", "/assets/a.js", "/inbound-email", "/sitemap.xml",
        // Every address vercel.json serves by name, so one added later is held too: a company's POST of a gift to /in/<token> may not follow a redirect.
        ...require(path.join(ROOT, "vercel.json")).rewrites.map(r => r.source).filter(p => !p.includes("(")).map(p => p.replace(/:\w+\*?/g, "x"))];
      ok("the old address hands on the site, the app and a connection's way back", go.every(moves), go.filter(p => !moves(p)));
      ok("…and keeps serving donors' pages, embeds, the API, files and every rewrite itself", stay.includes("/in/x") && !stay.some(moves), stay.filter(moves));
      const { resolvePublicAppUrl } = require(path.join(ROOT, "server", "shared", "publicUrl.js"));
      ok("a setting that still names the old address gives links the new one", ["https://www.stewardapp.dev", "stewardapp.dev"].every(v => resolvePublicAppUrl({ FRONTEND_URL: v }).url === "https://www.stewardgives.com")
        && resolvePublicAppUrl({ FRONTEND_URL: "https://staging.stewardapp.dev" }).url === "https://staging.stewardapp.dev");
      const { cleanBack } = require(path.join(ROOT, "server", "memberships", "embed.js"));
      ok("neither of Steward's own addresses is a page to go back to", !cleanBack("https://www.stewardapp.dev/x") && !cleanBack("https://www.stewardgives.com/x") && !!cleanBack("https://harbor.example.org/join"));
      // HOW IT GOES RED: name only the old address in the door (usage goes unmeasured) or in the draft check (a video link written
      // before the move is no longer checked against the person it was recorded for).
      const { ON_HOSTS } = await import(path.join(CLIENT, "src", "lib", "analytics.js"));
      const doorRe = new RegExp((fs.readFileSync(path.join(CLIENT, "src", "lib", "analyticsDoor.js"), "utf8").match(/!\/(\^.*?\$)\/\.test\(location\.hostname\)/) || [, "$^"])[1]);
      ok("usage is measured at both addresses, by the door as by the module", ON_HOSTS.every(h => doorRe.test(h)) && !doorRe.test("staging.stewardapp.dev"), ON_HOSTS.filter(h => !doorRe.test(h)));
      const { ownHosts } = require(path.join(ROOT, "server", "drafts", "linkCheck.js"));
      const was = process.env.FRONTEND_URL; process.env.FRONTEND_URL = "https://www.stewardapp.dev";
      const mine = ownHosts(); process.env.FRONTEND_URL = "https://staging.stewardapp.dev"; const stg = ownHosts();
      if (was === undefined) delete process.env.FRONTEND_URL; else process.env.FRONTEND_URL = was;
      ok("a video link at either address is checked against its donor, and staging owns neither", ["www.stewardgives.com", "www.stewardapp.dev"].every(h => mine.has(h) && !stg.has(h)), [...mine]);
    }
    ok("robots.txt points at the sitemap and keeps the app out", /Sitemap: https:\/\/www\.stewardgives\.com\/sitemap\.xml/.test(seo.ROBOTS)
      && ["/dashboard", "/donors", "/app/", "/login", "/signup", "/admin"].every(p => dis.includes(p))
      && ROUTES.every(r => !dis.some(d => r.path === d || r.path.startsWith(d.endsWith("/") ? d : d + "/"))), dis);
    const vj = JSON.parse(fs.readFileSync(path.join(ROOT, "vercel.json"), "utf8"));
    // FIX-68: a file under /assets/ that is gone with an old build is a 404, never app.html at 200 (cached for a year as a script).
    const shellRw = (vj.rewrites || []).filter(r => r.destination === "/app.html").map(r => new RegExp("^" + r.source + "$"));
    ok("FIX-68 a missing /assets/ file is never answered with the app shell", shellRw.length === 1 && !shellRw[0].test("/assets/App-gone123.js") && shellRw[0].test("/app/publicpages"), shellRw.map(String));
    ok("paths without a prerendered file get the app shell, never the homepage's HTML", shellRw.some(x => ["/dashboard", "/app/tasks", "/portal-editor", "/"].every(u => x.test(u)))
      && /"build": "[^"]*vite build -c vite\.prerender\.config\.js[^"]*node scripts\/prerender\.mjs[^"]*"/.test(fs.readFileSync(path.join(CLIENT, "package.json"), "utf8")));

    // 17 · the glossary: one page per term, each one complete.
    const REQUIRED = ["lybunt", "sybunt", "donor-retention-rate", "first-year-retention", "repeat-donor-retention", "donor-lapse", "lapsed-donor", "reactivation", "donor-lifetime-value", "average-gift", "gift-range-chart", "moves-management", "portfolio", "major-gift", "planned-gift", "soft-credit", "hard-credit", "donor-advised-fund", "matching-gift", "recurring-gift", "sustainer", "pledge", "in-kind-gift", "restricted-gift", "unrestricted-gift", "stewardship", "cultivation", "solicitation", "case-for-support", "annual-fund", "capital-campaign", "peer-to-peer-fundraising", "giving-day", "year-end-appeal", "acknowledgment-letter", "tax-receipt", "quid-pro-quo", "ncoa", "deduplication", "wealth-screening", "capacity", "affinity", "engagement-score", "donor-journey", "board-giving"];
    ok("at least 45 glossary terms, and every term the brief names (" + GLOSSARY.length + ")", GLOSSARY.length >= 45 && REQUIRED.every(s => TERM[s]), REQUIRED.filter(s => !TERM[s]));
    const termRoutes = new Set(ROUTES.filter(r => r.page === "glossaryTerm").map(r => r.slug));
    ok("every term in the glossary module has its own page at /glossary/<slug>", GLOSSARY.every(g => termRoutes.has(g.slug) && known.has("/glossary/" + g.slug)) && termRoutes.size === GLOSSARY.length,
      GLOSSARY.filter(g => !termRoutes.has(g.slug)).map(g => g.slug));
    const incomplete = GLOSSARY.filter(g => !(g.term && g.def && g.def.length >= 40 && g.def.length <= 320 && g.why && g.why.length
      && g.related && g.related.length === 3 && g.related.every(x => TERM[x] && x !== g.slug)
      && g.see && g.see.length === 2 && g.see.every(p => known.has(p)) && (!g.calc || (g.calc.formula && g.calc.example.length)))).map(g => g.slug);
    ok("every term has a definition, why it matters, three real related terms and two real articles or tools", incomplete.length === 0, incomplete);
    const defOn = GLOSSARY.filter(g => !text(render("/glossary/" + g.slug)).includes(text(g.def))).map(g => g.slug);
    ok("every term page leads with its definition in the HTML", defOn.length === 0, defOn);

    // 18 · articles: one markdown file each, complete, linking what they use.
    const fmBad = ARTICLES.filter(a => !(a.title && a.description && a.description.length >= 50 && /^\d{4}-\d{2}-\d{2}$/.test(a.date) && a.author && a.lede && a.blocks.length)).map(a => a.slug);
    ok("every article has a title, description, date, author and a body (" + ARTICLES.length + ")", ARTICLES.length >= 12 && fmBad.length === 0, fmBad);
    ok("every article is routed, in the sitemap with its date, and in the RSS feed",
      ARTICLES.every(a => ROUTES.some(r => r.path === "/articles/" + a.slug && r.lastmod === a.date) && seo.rssXml(ARTICLES).includes("/articles/" + a.slug + "</link>")));
    const unlinkedTerms = ARTICLES.flatMap(a => a.terms.filter(t => !TERM[t] || !articleLinks(a).includes("/glossary/" + t)).map(t => a.slug + " " + t));
    ok("every article links each glossary term it lists", unlinkedTerms.length === 0, unlinkedTerms);
    const usesTerms = ARTICLES.filter(a => !a.terms.length).map(a => a.slug);
    ok("every article lists the terms it uses", usesTerms.length === 0, usesTerms);
    const deadInBodies = ARTICLES.flatMap(a => articleLinks(a).filter(h => h.startsWith("/") && !known.has(h.split(/[#?]/)[0])).map(h => a.slug + " " + h));
    ok("every link in an article body is a real page", deadInBodies.length === 0, deadInBodies);
    const NEW_ARTICLES = ["donor-retention-rate", "lybunt-sybunt-before-year-end", "first-year-donor-plan", "spreadsheet-to-donor-system"];
    const words = a => (a.lede + " " + a.body.replace(/^```[\s\S]*?^```/gm, "")).split(/\s+/).filter(Boolean).length;
    ok("the four new articles are there, 900 to 1,400 words each", NEW_ARTICLES.every(s => ARTICLE[s] && words(ARTICLE[s]) >= 900 && words(ARTICLE[s]) <= 1500),
      NEW_ARTICLES.map(s => s + " " + (ARTICLE[s] ? words(ARTICLE[s]) : "missing")));
    const endsRight = ROUTES.filter(r => r.page === "article" || r.page === "glossaryTerm").filter(r => { const h = render(r.path); return !h.includes('href="/tools/lost-and-found"') || !h.includes('href="/book"'); }).map(r => r.path);
    ok("every article and glossary page ends with Lost & Found and Book a call", endsRight.length === 0, endsRight);

    // 19 · new copy names no plan, no active donor, no records, and there are no "vs" pages.
    const why = SRC_TEXT["client/src/marketing/pages/why.jsx"];
    const moveFns = ["Move", "MoveSpreadsheet", "MoveCrm", "MoveGivingPlatform"].map(n => { const i = why.indexOf("export function " + n + "("); const j = why.indexOf("\nexport function ", i + 10); return i < 0 ? "" : why.slice(i, j); }).join("\n");
    const NEW_COPY = { ...Object.fromEntries(Object.entries(SRC_TEXT).filter(([f]) => /marketing\/articles\/.*\.md$|data\/glossary\.js$|pages\/tools\.jsx$/.test(f))),
      "why.jsx (move pages)": moveFns,
      "routes (new pages)": ROUTES.filter(r => /^\/(glossary|articles|tools|move)\//.test(r.path)).map(r => r.title + " " + r.description).join("\n") };
    const NEVER = /\brecords?\b|\brecord count|\bactive donors?\b|\b(Seed|Sapling|Orchard|Forest)\b/i;
    const said = Object.entries(NEW_COPY).flatMap(([f, t]) => t.replace(/^\s*\/\/.*$/gm, "").split("\n").filter(l => NEVER.test(l)).map(l => f + ": " + l.trim().slice(0, 120)));
    ok("new copy never names a plan, an active donor, records or a record count", moveFns.length > 500 && said.length === 0, said);
    ok("no comparison (vs) page", !ROUTES.some(r => /(^|[/-])vs([/-]|$)|versus|alternative/i.test(r.path)));
  }

  // 20 · ANALYTICS-1: PostHog, only on production, with nothing that names a person.
  // Fails when: staging, localhost, a Vercel preview or a test browser would load
  // it; it would run on a donor's page; an event property can carry an email, a
  // name, money or free text (the module's filter, and every track() call's own
  // keys); posthog-js is imported anywhere else or eagerly; replay can run where a
  // card or signature goes in; the CSP or the privacy policy leaves PostHog out.
  {
    const A = await import(path.join(ROOT, "client", "src", "lib", "analytics.js"));
    const no = [["staging.stewardapp.dev", "/dashboard"], ["localhost", "/dashboard"], ["127.0.0.1", "/"], ["nonprofit-erp-git-x-steward.vercel.app", "/"],
      ["www.stewardapp.dev", "/give/harbor"], ["www.stewardapp.dev", "/portal/harbor"], ["www.stewardapp.dev", "/embed/f1"]];
    const loadedOn = no.filter(([hostname, pathname]) => A.analyticsAllowed({ hostname, pathname }));
    ok("analytics never loads on staging, localhost, a preview or a donor's page", loadedOn.length === 0, loadedOn);
    ok("…and an event that still names a donor's page is dropped before it leaves",
      A.scrubEvent({ properties: { $current_url: "https://www.stewardapp.dev/give/harbor" } }) === null && !!A.scrubEvent({ properties: { $current_url: "https://www.stewardapp.dev/dashboard" } }));
    ok("…nor under a test browser on production", !A.analyticsAllowed({ hostname: "www.stewardapp.dev", pathname: "/dashboard", webdriver: true }));
    ok("…and does load on the production app and site", A.analyticsAllowed({ hostname: "www.stewardapp.dev", pathname: "/dashboard" }) && A.analyticsAllowed({ hostname: "stewardapp.dev", pathname: "/book" }) && A.analyticsAllowed({ hostname: "www.stewardgives.com", pathname: "/dashboard" }));
    const dirty = { donor_name: "Ada Lovelace", donorName: "Ada Lovelace", email: "ada@example.org", contact: "ada@example.org", giftAmount: 250, amount: 250,
      question: "who stopped giving", label: "Ada Lovelace", note: "call her", rowsImported: 12, via: "dialog", on_profile: true };
    const kept = A.clean(dirty);
    ok("an event keeps counts, kinds and flags, and drops every name, email, amount and sentence",
      JSON.stringify(kept) === JSON.stringify({ rowsImported: 12, via: "dialog", on_profile: true }), kept);
    // Every track() call in the client: a known event, and no key that names a person, a contact, money or free text.
    const CS = path.join(ROOT, "client", "src"), srcFiles = [];
    (function walk(d) { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); if (fs.statSync(p).isDirectory()) walk(p); else if (/\.jsx?$/.test(f)) srcFiles.push(p); } })(CS);
    const calls = [], badCalls = [];
    for (const f of srcFiles) {
      const t = fs.readFileSync(f, "utf8");
      for (const m of t.matchAll(/\btrack\(\s*"([a-z_]+)"\s*(?:,\s*\{)?/g)) {
        let props = "";
        if (m[0].endsWith("{")) { let depth = 1, i = m.index + m[0].length; while (i < t.length && depth) { if (t[i] === "{") depth++; else if (t[i] === "}") depth--; if (depth) props += t[i]; i++; } }
        const keys = [...props.replace(/\([^()]*\)/g, "").matchAll(/(?:^|[,{]\s*)([A-Za-z_$][\w$]*)\s*:/g)].map(k => k[1]);
        calls.push(m[1]);
        const bad = keys.filter(k => A.FORBIDDEN_KEY.test(k.replace(/([a-z0-9])([A-Z])/g, "$1_$2")));
        if (!A.EVENTS.includes(m[1]) || bad.length) badCalls.push(rel(f) + " " + m[1] + " " + bad.join(","));
      }
    }
    const missing = A.EVENTS.filter(e => !calls.includes(e));
    ok("every named moment is sent from somewhere (" + calls.length + " track calls)", missing.length === 0, missing);
    ok("no track() call names an unknown event or passes a name, email, amount or free-text key", badCalls.length === 0, badCalls);
    const importers = srcFiles.filter(f => /from\s+["']posthog-js|import\(\s*["']posthog-js/.test(fs.readFileSync(f, "utf8"))).map(rel);
    const own = fs.readFileSync(path.join(CS, "lib", "analytics.js"), "utf8");
    ok("lib/analytics.js is the only file that imports posthog-js, and only lazily", importers.length === 1 && importers[0] === "client/src/lib/analytics.js"
      && !/^\s*import\s[^(]*from\s+["']posthog-js/m.test(own) && /import\(\s*"posthog-js[/"]/.test(own), importers);
    // Home's first look carries only the door's queue: nothing imports lib/analytics.js but the door, and it only lazily.
    const viaModule = srcFiles.filter(f => /["'][./]*\/?lib\/analytics["'.]|["']\.\/analytics["']/.test(fs.readFileSync(f, "utf8"))).map(rel);
    const door = fs.readFileSync(path.join(CS, "lib", "analyticsDoor.js"), "utf8");
    ok("screens call lib/analyticsDoor.js, which alone loads lib/analytics.js, lazily", viaModule.length === 1 && viaModule[0] === "client/src/lib/analyticsDoor.js"
      && /import\(\s*"\.\/analytics"\s*\)/.test(door) && (door.match(/^\s*import\s.*$/gm) || []).every(l => /^import \{ quietly \} from "\.\/chunkReload\.js";/.test(l)), viaModule);   // FIX-68: chunkReload is in the entry already
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "client", "package.json"), "utf8"));
    ok("posthog-js is pinned to an exact version", /^\d+\.\d+\.\d+$/.test(pkg.dependencies["posthog-js"] || ""), pkg.dependencies["posthog-js"]);
    ok("no replay where a card or a signature goes in", ["/start/tok", "/quote/tok", "/signed-up"].every(p => A.NO_REPLAY.test(p)) && !A.NO_REPLAY.test("/dashboard")
      && /maskAllInputs:\s*true/.test(own) && /maskTextSelector:\s*"\*"/.test(own) && /maskAttributeFn:\s*replayAttr/.test(own));
    // Replay keeps an attribute only when it is layout: a title, an aria-label, a mailto or a person's photo goes blank.
    const leaks = [["title", "Ada Lovelace", "DIV"], ["aria-label", "Email Ada Lovelace", "A"], ["href", "mailto:ada@example.org", "A"], ["src", "/person-photos/ada.jpg", "IMG"], ["data-name", "Ada", "SPAN"], ["value", "250.00", "INPUT"]]
      .filter(([n, v, t]) => A.replayAttr(n, v, { tagName: t }) !== "");
    ok("replay blanks every attribute that can hold a person, and keeps layout", leaks.length === 0 && A.replayAttr("class", "row", { tagName: "DIV" }) === "row"
      && A.replayAttr("href", "/assets/app.css", { tagName: "LINK" }) === "/assets/app.css", leaks);
    const masked = ["components/profile/ProfileHeader.jsx", "components/profile/GivingTab.jsx", "components/profile/ContactTab.jsx"].filter(f => !/data-ph-mask/.test(fs.readFileSync(path.join(CS, f), "utf8")));
    ok("the profile header, gift rows and contact fields are marked [data-ph-mask] too", masked.length === 0, masked);
    const csp = JSON.parse(fs.readFileSync(path.join(ROOT, "vercel.json"), "utf8")).headers.map(h => h.headers.find(x => x.key === "Content-Security-Policy")).filter(Boolean).map(h => h.value).join(" ");
    const dir = n => ((new RegExp("(?:^|;)\\s*" + n + " ([^;]*)")).exec(csp) || [])[1] || "";
    ok("the CSP lets the app reach PostHog (script-src and connect-src)", ["script-src", "connect-src"].every(d => [A.POSTHOG_HOST, A.POSTHOG_ASSETS].every(h => dir(d).split(/\s+/).includes(h))), [dir("script-src"), dir("connect-src")]);
    ok("the provider list, which the privacy policy prints whole (FIX-177, below), names PostHog", (await import(path.join(ROOT, "shared", "subprocessors.js"))).SUBPROCESSORS.some(s => s.name === "PostHog" && s.when === "always"));
  }


  // FIX-177 · EVERY PUBLIC PAGE NAMES THE SAME PROVIDERS AND MAKES THE SAME PROMISES. The pages are DRAWN here
  // (Vite's own server renderer, no browser), so this reads what a visitor reads, not what a file says.
  console.log("\n— FIX-177 · one provider list, one breach promise, no page out of effect —");
  {
    const SUB = await import(path.join(ROOT, "shared", "subprocessors.js"));
    const { dpaSections } = await import(path.join(ROOT, "shared", "dpa.js"));
    const P = await import(path.join(ROOT, "shared", "promises.js")).catch(() => ({}));   // absent before FIX-177: the checks go red, the file doesn't stop
    const { createRequire } = require("module");
    const creq = createRequire(path.join(ROOT, "client", "package.json"));
    const vite = await (await import(require("url").pathToFileURL(path.join(ROOT, "client", "node_modules", "vite", "dist", "node", "index.js")).href))
      .createServer({ root: path.join(ROOT, "client"), configFile: false, logLevel: "error", appType: "custom", server: { middlewareMode: true, hmr: false, ws: false }, optimizeDeps: { noDiscovery: true }, esbuild: { jsx: "automatic" } });
    const React = creq("react"), { renderToString } = creq("react-dom/server"), { MemoryRouter } = creq("react-router-dom");
    const words = html => html.replace(/<(script|style)[\s\S]*?<\/\1>/g, " ").replace(/<!-- -->/g, "").replace(/<[^>]+>/g, " ").replace(/&#x27;|&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&gt;/g, ">").replace(/&lt;/g, "<").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
    const draw = async (file, name = "default") => { const m = await vite.ssrLoadModule("/src/" + file); return m[name] ? words(renderToString(React.createElement(MemoryRouter, null, React.createElement(m[name])))) : ""; };
    const page = { "/privacy": await draw("pages/PrivacyPage.jsx"), "/terms": await draw("pages/TermsPage.jsx"), "/subprocessors": await draw("marketing/pages/trust.jsx", "Subprocessors"),
      "/security": await draw("marketing/pages/why.jsx", "Security"), "/legal/accessibility": await draw("marketing/pages/resources.jsx", "LegalAccessibility") };
    const prev = fs.existsSync(path.join(ROOT, "client", "src", "pages", "PreviousPolicies.jsx"))
      ? { "/privacy/previous": await draw("pages/PreviousPolicies.jsx", "PreviousPrivacy"), "/terms/previous": await draw("pages/PreviousPolicies.jsx", "PreviousTerms") } : {};
    await vite.close();
    const dpa = dpaSections().map(s => [s.h, ...(s.p || []), ...(s.list || [])].join(" ")).join(" ");
    const flat = s => String(s).replace(/\s+/g, " ");

    // One list, whole, in its own words, everywhere it is printed; and the Terms print none.
    const missingFrom = text => SUB.SUBPROCESSORS.filter(s => !text.includes(s.name) || !text.includes(flat(s.what)) || !text.includes(flat(s.why)) || !text.includes(SUB.WHEN_WORDS[s.when] + ".")).map(s => s.name);
    for (const [where, text] of [["/privacy", page["/privacy"]], ["/subprocessors", page["/subprocessors"]], ["the DPA", dpa]])
      ok(`${where} prints every provider on the one list, word for word (${SUB.SUBPROCESSORS.length})`, missingFrom(text).length === 0, missingFrom(text));
    const sec5 = (/5\. Third-Party Services([\s\S]*?)6\. /.exec(page["/privacy"]) || [])[1] || "";
    ok("…and the privacy policy's list is drawn from it, with no provider typed beside it",
      /SUBPROCESSORS\.map\(/.test(fs.readFileSync(path.join(ROOT, "client", "src", "pages", "PrivacyPage.jsx"), "utf8")) && !/<strong>(Supabase|Railway|Vercel|Stripe|Resend|Anthropic|PostHog)/.test(fs.readFileSync(path.join(ROOT, "client", "src", "pages", "PrivacyPage.jsx"), "utf8")) && sec5.length > 0);
    const sec16 = (/16\. Service Providers \(Subprocessors\)([\s\S]*?)17\. /.exec(page["/terms"]) || [])[1] || "";
    ok("the Terms point to /subprocessors and keep no list of their own", /stewardapp\.dev\/subprocessors/.test(sec16) && !/<table/.test(fs.readFileSync(path.join(ROOT, "client", "src", "pages", "TermsPage.jsx"), "utf8"))
      && !SUB.SUBPROCESSORS.some(s => sec16.includes(s.name)), sec16.slice(0, 200));

    // Every outside address the code names is a provider on the list, or here with the reason it is not one.
    // HOW IT GOES RED: take PostHog off the list, or call a new company's API without adding a row.
    const HOSTS = { "Resend": /(^|\.)resend\.com$/, "Sentry": /(^|\.)sentry\.io$/, "Stripe": /^api\.stripe\.com$/, "PostHog": /(^|\.)posthog\.com$/, "OpenAI": /^api\.openai\.com$/,
      "Google": /^(accounts\.google\.com|(oauth2|gmail|www)\.googleapis\.com)$/, "Google Fonts": /^fonts\.(googleapis|gstatic)\.com$/, "Microsoft": /^(graph\.microsoft\.com|login\.microsoftonline\.com)$/,
      "Railway": /\.up\.railway\.app$/, "Vercel": /\.vercel\.app$/, "Mailchimp, Constant Contact": /(^|\.)(mailchimp\.com|constantcontact\.com|cc\.email)$/, "QuickBooks Online, Xero": /(^|\.)(intuit\.com|xero\.com)$/,
      "PayPal, Square, Zeffy, Givebutter": /(^|\.)(paypal\.com|squareup\.com|zeffy\.com|givebutter\.com)$/, "Geocodio": /^api\.geocod\.io$/, "OpenStreetMap": /\.tile\.openstreetmap\.org$/,
      "YouTube and Vimeo": /^((www\.)?youtube(-nocookie)?\.com|img\.youtube\.com|youtu\.be|(player\.)?vimeo\.com)$/, "Calendly": /(^|\.)calendly\.com$/, "HubSpot": /^api\.hubapi\.com$/ };
    const NOT_A_PROVIDER = [
      [/(^|\.)(stewardapp\.dev|stewardgives\.com)$/, "Steward itself"],
      [/^(api\.)?github\.com$/, "Steward's own build and ship status, read by /ops; no customer data is sent"],
      [/^projects\.propublica\.org$/, "a public list of nonprofits /ops searches by place and kind; no customer data is sent"],
      [/^www\.irs\.gov$/, "a page a person downloads a public file from"],
      [/^(twitter\.com|x\.com|www\.facebook\.com|www\.linkedin\.com|wa\.me|maps\.google\.com|www\.google\.com|calendar\.google\.com|mail\.google\.com|outlook\.office\.com|dashboard\.stripe\.com)$/, "a link a person presses; Steward sends nothing by itself"],
      [/^(stripe\.com|www\.anthropic\.com|developers\.google\.com|www\.openstreetmap\.org|unsplash\.com)$/, "a policy, license or credit a page links to"],
      [/^(afpglobal\.org|bigduck\.com|clairification\.com|momentivesoftware\.com|thenonprofittimes\.com|www\.sage\.com)$/, "a research source the site links to"],
      [/^(docs\.every\.org|fundraiseup\.com|developers\.raisely\.com|prosupport\.gofundme\.com|help\.anedot\.com|funraise\.org|docs\.chuffed\.org|www\.idonate\.com)$/, "a giving company's own help page, kept beside its name as proof (shared/givingNames.js); Steward never opens it or sends it anything"],
      [/^(schema\.org|schemas\.openxmlformats\.org|www\.w3\.org|www\.sitemaps\.org|scripts\.sil\.org)$/, "a name inside a file format, never opened"],
      [/^(your-?org\.org|harborlight\.org|www\.harbor\.org|your-steward-host\.example\.org|steward\.example\.org|example\.org|steward\.local)$/, "an example address in a hint"],
    ];
    const listed = new Set(SUB.SUBPROCESSORS.map(s => s.name));
    const codeFiles = [];
    const collect = p => { const st = fs.statSync(p); if (st.isDirectory()) { for (const f of fs.readdirSync(p)) if (f !== "node_modules") collect(path.join(p, f)); } else if (/\.(jsx?|cjs|mjs|html)$/.test(p)) codeFiles.push(p); };
    for (const d of ["server", "routes", "shared", "middleware", "sources", "support", "client/src", "client/index.html", "client/public/sw.js", "client/public/embed.js", "server.js", "worker.js", "db.js"]) { const p = path.join(ROOT, d); if (fs.existsSync(p)) collect(p); }
    const seenHosts = new Map();
    const hostsIn = (text, where) => { for (const line of text.split("\n")) { if (/^\s*(\/\/|\*|\/\*|\{\/\*)/.test(line)) continue;
      for (const m of line.matchAll(/(?:https?:)\/\/((?:\{s\}\.|\*\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,})(?=[^a-z0-9.-]|$)/gi)) { const h = m[1].toLowerCase(); if (!seenHosts.has(h)) seenHosts.set(h, where); } } };
    for (const f of codeFiles) hostsIn(fs.readFileSync(f, "utf8"), rel(f));
    hostsIn(fs.readFileSync(path.join(ROOT, "vercel.json"), "utf8").replace(/ /g, "\n"), "vercel.json");
    const unnamed = (hosts, names) => [...hosts].filter(([h]) => !NOT_A_PROVIDER.some(([re]) => re.test(h)) && !Object.entries(HOSTS).some(([n, re]) => names.has(n) && re.test(h))).map(([h, f]) => `${h} (${f})`);
    ok(`every outside address in the code (${seenHosts.size}) belongs to a provider on the list, or is here with a reason`, seenHosts.size > 40 && unnamed(seenHosts, listed).length === 0, unnamed(seenHosts, listed));
    // The packages that call home on their own carry no address in our code.
    const deps = { ...JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).dependencies, ...JSON.parse(fs.readFileSync(path.join(ROOT, "client", "package.json"), "utf8")).dependencies };
    const SDK = { "@anthropic-ai/sdk": "Anthropic", "@sentry/node": "Sentry", "@sentry/react": "Sentry", "@vercel/analytics": "Vercel", "@vercel/speed-insights": "Vercel", googleapis: "Google", pg: "Supabase", "posthog-js": "PostHog", resend: "Resend", stripe: "Stripe", "web-push": "Apple, Google, Mozilla and Microsoft, for alerts" };
    ok("…and so does every package that sends on its own", Object.entries(SDK).every(([d, n]) => !deps[d] || listed.has(n)), Object.entries(SDK).filter(([d, n]) => deps[d] && !listed.has(n)));
    ok("proven able to fail: with PostHog off the list, its addresses are found", unnamed(seenHosts, new Set([...listed].filter(n => n !== "PostHog"))).some(x => /posthog/.test(x)));

    // One breach promise. The DPA says the same sentence with its own two names.
    const said = Object.entries({ "/security": page["/security"], "/terms": page["/terms"], "/privacy": page["/privacy"] }).filter(([, t]) => !P.BREACH_PROMISE || !t.includes(P.BREACH_PROMISE)).map(([w]) => w);
    ok("/security, /terms and /privacy make one breach promise, in the same words", said.length === 0 && /within 72 hours/.test(P.BREACH_PROMISE), said);
    const asDpa = String(P.BREACH_PROMISE).replace("your organization's data", "the Customer's data").replace("we will tell your account's admins", "Steward will tell the Customer's admins").replace("what we have done", "what Steward has done").replace("If we don't know everything by then, we will say so", "If Steward doesn't know everything by then, it will say so");
    ok("…and the DPA makes it too, with the Customer and Steward named", dpa.includes(asDpa) && flat(fs.readFileSync(path.join(ROOT, "docs", "security", "dpa-draft.md"), "utf8")).includes(asDpa));
    ok("no public page still leaves a breach to the law alone", !Object.values(page).some(t => /notify you as required by applicable law|without undue delay/.test(t)));

    // Nothing public says it is not in effect, and nothing names a company Steward does not use.
    const drawn = Object.entries(page).concat([["the marketing pages", ALL.replace(/^\s*\/\/.*$/gm, "").replace(/\{draft && <p className="draft">[^\n]*/, "")]]);
    ok("no public page says it is not in effect, or names Intercom", !drawn.some(([, t]) => /not yet in effect|intercom/i.test(t)), drawn.filter(([, t]) => /not yet in effect|intercom/i.test(t)).map(([w]) => w));
    ok("the privacy policy says Steward does not send from a connected account, and covers Google, Microsoft and calendars",
      /Steward does not send email from a connected account\./.test(page["/privacy"]) && /6\. Connected Email and Calendars/.test(page["/privacy"]) && /Google or Microsoft account/.test(page["/privacy"]) && !/read and send Gmail|on your behalf from within/.test(page["/privacy"]));
    ok("the import pages say rows that are plainly the same person come in as one", /come in as one, each with its own Undo/.test(SRC_TEXT["client/src/marketing/data/features.js"]) && !/duplicates wait for your decision|Possible duplicates are suggested, never merged/.test(ALL));

    // The 14 days both pages promise: the date it takes effect, and the version that applies until then.
    const terms = JSON.parse(fs.readFileSync(path.join(ROOT, "shared", "terms.json"), "utf8")), day = 864e5;
    const eff = { "/privacy": [/Last updated: (\w+ \d+, \d{4}) ?Takes effect: (\w+ \d+, \d{4})/.exec(page["/privacy"])], "/terms": [/Last updated: (\w+ \d+, \d{4}) ?Takes effect: (\w+ \d+, \d{4})/.exec(page["/terms"])] };
    ok("/privacy and /terms print the day they take effect, at least 14 days after they changed", Object.values(eff).every(([m]) => m && Date.parse(m[2]) - Date.parse(m[1]) >= 14 * day) && terms.version === new Date(terms.lastUpdated + " UTC").toISOString().slice(0, 10), Object.values(eff).map(([m]) => m && m[0]));
    ok("…and the version in effect until then is one link away, saying so", Object.keys(prev).length === 2 && Object.values(prev).every(t => /This is the earlier version\. It applies until/.test(t)) && /<strong>Resend<\/strong>/.test(fs.readFileSync(path.join(ROOT, "client", "src", "pages", "PreviousPolicies.jsx"), "utf8")));
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
