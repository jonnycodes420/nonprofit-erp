// LANDING-2 · every marketing route, in ONE table. The router (main.jsx), the
// sitemap (client/public/sitemap.xml, checked against this by
// tests/landing2-marketing.test.js) and the link guards all read it, so a
// page cannot exist in one and be missing from another.
//
// Pure data: no JSX, so Node can import it. `page` names the component in
// pages/index.js. Titles follow the reference: "Steward · " + the page's H1.
//
// COLLISIONS. Existing app routes win, and these are deliberately NOT here:
//   /lost-and-found the free audit itself; /tools/lost-and-found links in
//   /login          the app's own page (/signup redirects to /book since ONBOARD-4)
//   /privacy, /terms the live legal pages. /legal/accessibility is live too; no draft is routed (FIX-177).
//                   HONEST-1: /legal/privacy redirects to /privacy (vercel.json):
//                   the draft lacked the Google Limited Use disclosure
//                   HONEST-2: /legal/terms redirects to /terms the same way: the draft
//                   was marked "Not yet in effect"
import { FEAT, FEATURE_SLUGS } from "./data/features.js";
import { AUD, AUDIENCE_SLUGS } from "./data/audiences.js";
import { GUIDES, GUIDE_SLUGS } from "./data/guides.js";
import { ARTICLES } from "./articles/index.js";
import { GLOSSARY, GLOSSARY_UPDATED } from "./data/glossary.js";
import HELP_ARTICLES from "../../../shared/help/articles.json" with { type: "json" };   // SPLIT-6: help is data
import HELP_DOCS from "../../../shared/help/docs.json" with { type: "json" };   // SUPPORT-1: docs/help/*.md
import { PILLAR, VISION } from "./data/messaging.js";

// Titles drop the headline markup. The copy uses only <b>, <em> and <br>.
const plain = s => s.replace(/<\/?(?:b|em|br)\s*\/?>/g, "");
const T = h => "Steward · " + plain(h);
// A search snippet: the whole sentence when it fits, else cut at a word.
const clip = (s, n = 158) => s.length <= n ? s : s.slice(0, s.lastIndexOf(" ", n - 1)).replace(/[,;:]$/, "") + "…";

export const HOME_TITLE = "Steward · Steward your relationships, resources and time";
// A page that opens with a pillar is titled "<page> · <the pillar>".
const P = (name, n) => name + " · " + PILLAR[n].t.replace(/\.$/, "");

export const ROUTES = [
  // LANDING-6: the front door. Home, then the four tabs: Who we are, How we help, The Steward way
  // and Talk with us (/book). Every other page left the nav and stays here, live and in the sitemap.
  { path: "/", page: "home", title: HOME_TITLE,
    description: "Steward serves the nonprofits that serve others, with a donor CRM, stewardship and an Executive Partner, so your mission can thrive and no relationship falls through the cracks." },
  { path: "/how-we-help", page: "howWeHelp", title: "Steward · How we help · We come alongside you",
    description: "A state-of-the-art CRM with a managed, white-glove migration, plus an Executive Partner: a seasoned fundraiser working from your real numbers, shaped around what your community needs to thrive." },
  { path: "/steward-way", page: "stewardWay", title: "Steward · The Steward way · We listen first",
    description: "How we coach and how we teach: an assessment, the process, a growth plan of your own, and walking it with you. Best practices and design thinking for nonprofits." },

  { path: "/platform", page: "platform", title: T("One calm place for the whole office."), description: "Donors, gifts, events, volunteers, email and month end, on one record that watches itself. Steward tells you who needs you each morning, and every number opens to the people behind it." },
  { path: "/crm", page: "crm", title: P("Steward CRM", 1), description: PILLAR[1].short + " When you ask why, it shows the reasons in dollars." },
  { path: "/volunteer", page: "volunteer", title: P("Steward Volunteer", 3), description: "Donors, volunteers and gala guests are not separate people. Steward keeps one story per person, every gift, every hour, every conversation." },
  { path: "/agent", page: "agent", title: P("Steward Agent", 2), description: PILLAR[2].short + " The relationship stays yours." },
  { path: "/connections", page: "connections", title: P("Steward Connections", 5), description: "Steward connects to the tools you already use, your payments and your email, and quietly watches them, so nothing slips through the cracks between systems." },
  // FIX-122: how to build on Steward. Its words and examples are shared/apiDocs.js, held to the server by tests/fix122-api-docs.test.js.
  { path: "/developers", page: "developers", title: T("Build on Steward."), description: "How to add people, record gifts and read them back from your own form, script or tool, with examples you can copy.", lastmod: "2026-12-27" },
  { path: "/onboarding", page: "onboarding", title: T("Your move, done with you."), description: "Every new organization gets a real person for the move, the setup and the first month. You will know their name and their email address." },

  { path: "/features", page: "features", title: T("Everything Steward does."), description: "Each feature, what it does, and where it lives in Steward: donors, giving, events, volunteers, grants, reports and the agent." },
  ...FEATURE_SLUGS.map(s => ({ path: "/features/" + s, page: "feature", slug: s, title: T(FEAT[s].h), description: FEAT[s].lede })),

  // LANDING-3 part 1: /pricing moved here from the app router. The page
  // still carries the signed-in Stripe checkout, so the upgrade path from
  // UpgradeModal and Settings is unchanged.
  { path: "/pricing", page: "pricing", title: T("Pricing that respects your budget."), description: "Pricing depends on the size of your donor file and comes with hands-on setup. No platform fee on gifts, month to month. We walk you through it on a call." },

  { path: "/why", page: "why", title: T("Imagine never losing track of a single person who believes in what you do."), description: VISION },
  { path: "/leadership", page: "leadership", title: T("The people behind Steward."), description: "A founder who answers his own email, and advisors who have spent their careers in nonprofit development and giving." },
  { path: "/move", page: "move", title: P("Moving to Steward", 5), description: "No migration project. Tell us where your donors live today, drop in the export, and check the Move Report. Every total is checked to the cent against what came out, and your old system keeps running until you are sure." },
  { path: "/move/spreadsheet", page: "moveSpreadsheet", title: T("Moving from a spreadsheet, column by column."), description: "Which columns to bring from Excel or Google Sheets, how gifts and households map, and a starter CSV template to download. Steward checks the totals before you rely on them." },
  { path: "/move/crm", page: "moveCrm", title: T("Moving from your old donor system."), description: "Export two files from almost any donor system, contacts and gifts. Steward joins them on the donor ID and the Move Report checks every dollar to the cent." },
  { path: "/move/giving-platform", page: "moveGivingPlatform", title: T("Starting from your giving platform."), description: "If your donor list lives in Stripe, PayPal, Givebutter or Square, connect it with your own account and Steward reads your past gifts in. Anything older comes in from an export." },
  { path: "/for", page: "for", title: T("Built for the organizations doing the work."), description: "Steward is made for nonprofits with a development team of one to five, a list of people who believe in the work and no time to babysit software." },
  ...AUDIENCE_SLUGS.map(s => ({ path: "/for/" + s, page: "audience", slug: s, title: T(AUD[s].h), description: AUD[s].l })),
  { path: "/security", page: "security", title: T("Built like it's holding someone else's money."), description: "Because it is. This page lists what Steward does today to protect your donors' information, and what is coming next. Nothing here is aspirational unless it says so." },
  // TRUST-2: status, subprocessors, your data, and the DPA (a draft until an attorney has read it).
  { path: "/status", page: "status", title: T("Steward status."), description: "Whether Steward is working right now, how often each service is checked, with 90 days of history counted from stored checks." },
  { path: "/subprocessors", page: "subprocessors", title: T("Who else touches your data."), description: "Every company that receives your organization's or your donors' information when you use Steward, what it gets and why." },
  { path: "/your-data", page: "yourData", title: T("Your data, and your donors' data."), description: "How to take everything with you, answer a donor who asks what you hold, and erase a donor who asks to be forgotten." },
  { path: "/dpa", page: "dpa", title: T("Data processing agreement."), description: "Our data processing agreement, published once an attorney has reviewed it." },
  { path: "/about", page: "about", title: "Steward · Who we are · Helping you steward what has been entrusted to you", description: "Our vision, what we believe and who you'll work with: Steward serves nonprofits through software, coaching and training, from Wilmore, Kentucky." },
  { path: "/partners", page: "partners", title: T("Bring Steward to the nonprofits you advise."), description: "Fundraising consultants, coaches and agencies refer and set up Steward for their clients. Partners earn a share of revenue and get a direct line to the founder." },
  { path: "/contact", page: "contact", title: T("Talk to a person."), description: "Questions about Steward, a move, pricing or a partnership. Email goes straight to the founder." },
  // ONBOARD-4 item 3: the website's one action. /demo (the old form) redirects here (vercel.json, and main.jsx for a click inside the app).
  { path: "/book", page: "book", title: "Steward · Book a conversation · Talk with us", description: "Sit with us for half an hour. Tell us about your people, and we'll tell you honestly how we can serve you. Pick a time on Jonathan's calendar." },

  { path: "/resources", page: "resources", title: T("Learn from people who've done the work."), description: "Guides, templates, free tools and the research behind them, for development teams of one to five." },
  { path: "/guides", page: "guides", title: T("Practical guides for small teams."), description: "Plans you can run this month, written for a development office of one to five people." },
  ...GUIDE_SLUGS.map(s => ({ path: "/guides/" + s, page: "guide", slug: s, title: T(GUIDES[s].t), description: GUIDES[s].d })),
  { path: "/templates", page: "templates", title: T("Templates you can use today."), description: "Thank-you letters, win-back emails and other templates for a small development team. Copy, adapt and send. Every template is free." },
  { path: "/articles", page: "articles", title: T("Ideas worth a coffee break."), description: "Short reads on retention, stewardship and running a calm development office." },
  // CONTENT-1 · one route per markdown file in articles/, dated by its frontmatter.
  ...ARTICLES.map(a => ({ path: "/articles/" + a.slug, page: "article", slug: a.slug, title: T(a.headline), description: a.description, lastmod: a.date, kind: "article" })),
  // PROOF-2 · every source the site quotes, so anyone can verify us.
  { path: "/research", page: "research", title: T("Every number, and where it came from."), description: "Every statistic on the Steward site, with the source's own words, a link to the report and the date we last checked it." },
  { path: "/glossary", page: "glossary", title: T("Fundraising terms, in plain words."), description: "The words you will hear in board meetings and on software demos, explained without jargon." },
  ...GLOSSARY.map(g => ({ path: "/glossary/" + g.slug, page: "glossaryTerm", slug: g.slug, title: "Steward · " + g.term + ": " + (g.calc ? "definition, formula and example" : "what it means and why it matters"), description: clip(g.def), lastmod: GLOSSARY_UPDATED, kind: "term" })),
  { path: "/faq", page: "faq", title: T("Questions? We've got answers."), description: "How long a move takes, whether there is a setup fee, whether Steward takes a cut of donations, and who to call for help." },
  { path: "/help", page: "help", title: T("How do I do this in Steward?"), description: "An article for every screen in Steward and for the jobs people come for, searchable. If it is not here, a person answers." },
  ...HELP_ARTICLES.map(a => ({ path: "/help/" + a.slug, page: "helpArticle", slug: a.slug, title: T(a.title), description: a.summary })),
  ...HELP_DOCS.map(a => ({ path: "/help/" + a.slug, page: "helpArticle", slug: a.slug, title: T(a.title), description: a.summary })),
  { path: "/whats-new", page: "whatsNew", title: T("What we shipped lately."), description: "Steward ships improvements every week. Here is the recent list, newest first." },

  { path: "/tools", page: "tools", title: T("Free tools, no signup."), description: "Run them on your own numbers. Your file never leaves your browser. Only what you choose to send reaches us." },
  { path: "/tools/lost-and-found", page: "toolLostAndFound", title: "Steward · Lost & Found · The people who stood with you last year", description: "Drop in a giving export and Lost & Found shows who gave before and hasn't lately, and what they used to give. It runs entirely in your browser. Nothing is uploaded and nothing is stored." },
  { path: "/tools/retention", page: "toolRetention", title: "Steward · Donor retention rate calculator (Keep Rate)", description: "Work out your donor retention rate from two numbers, see it beside the national figure, and what a five-point lift would be worth. Free, in your browser." },
  { path: "/tools/lapsed-cost", page: "toolLapsed", title: "Steward · Lapsed donor cost calculator (Lapse Ledger)", description: "Put a dollar figure on the donors who quietly stopped: what they gave each year, and what a round of calls could be worth. Free, in your browser." },
  { path: "/tools/thermometer", page: "toolThermometer", title: "Steward · Fundraising thermometer (Goal Gauge)", description: "A free fundraising thermometer: type your campaign goal and what you have raised so far, and see how full the bar is. Your file never leaves your browser. Only what you choose to send reaches us." },
  { path: "/tools/lybunt-sybunt", page: "toolLybunt", title: T("Find your LYBUNT and SYBUNT donors."), description: "Drop in a gifts CSV and see who gave last year but not this year, and who gave in an earlier year. Totals foot to your file. Nothing leaves your browser." },
  { path: "/tools/thank-you-letter", page: "toolThankYou", title: "Steward · Donor thank-you letter builder", description: "Pick the gift: a first gift, monthly, major, in memory or year-end. Fill in a few details and copy a warm, specific thank-you letter. Free, no signup." },

  { path: "/legal/accessibility", page: "legalAccessibility", title: "Steward · Accessibility", description: "We aim to meet WCAG 2.1 AA. We check text contrast and keyboard use as we build, and we fix the problems people report." },
];

// App routes the marketing pages link to. They are real pages, just not
// marketing ones; the link guard accepts them alongside ROUTES.
export const APP_LINK_TARGETS = ["/login", "/lost-and-found", "/app/settings", "/privacy", "/terms"];   // ONBOARD-4: no /signup. HONEST-1: /privacy is the policy in effect. HONEST-2: /terms, the terms in effect
// CONTENT-1 · files the pages link to: the articles feed (written by the
// prerender) and the move page's starter template (client/public).
export const FILE_LINK_TARGETS = ["/rss.xml", "/marketing/steward-starter-template.csv"];
