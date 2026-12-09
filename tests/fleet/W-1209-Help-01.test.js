// fleet: "Help index: 'Refunds and chargebacks' flickers ... and its link 404s when it appears; the undo-a-refund help article is unreachable by search and by both slugs."
// fixed by: HONEST-11
// inputs: the help articles (shared/help/docs.json, built from docs/help), the help center's search (shared/helpSearch.js) and the site's routes
//
// HONEST-11 item 6. There was no help article on refunds at all, so a card or link that named one could only 404, and
// "undo a refund" found nothing. "Refunds and chargebacks" (docs/help/refunds-and-chargebacks.md) now says how to record
// a refund, undo one and what a dispute does; /help/undo-a-refund and /help/refunds redirect to it.
// Red on main: no such article, and both slugs were not routes.
"use strict";
const path = require("path");
const { pathToFileURL } = require("url");
const { ok, summary } = require("../helpers");

(async () => {
  const docs = require("../../shared/help/docs.json");
  const a = docs.find(x => x.slug === "refunds-and-chargebacks");
  ok("the article Refunds and chargebacks exists", !!a && a.title === "Refunds and chargebacks");
  const words = a ? JSON.stringify(a.sections) : "";
  ok("it says how to undo a refund, with the button's own words", /Undo refund/.test(words) && /30 days/.test(words));
  ok("it says what a chargeback does", /dispute/i.test(words) && /lost/.test(words) && /won/.test(words));
  const { searchArticles } = await import(pathToFileURL(path.join(__dirname, "../../shared/helpSearch.js")).href);
  const every = [...require("../../shared/help/articles.json"), ...docs];
  for (const s of ["undo a refund", "refund", "chargeback"]) {
    const hit = searchArticles(every, s, 8).map(x => x.slug);
    ok(`the help search for "${s}" finds it`, hit.includes("refunds-and-chargebacks"), hit);
  }
  ok("its other slugs are listed on the article", a && ["undo-a-refund", "refunds"].every(s => (a.aliases || []).includes(s)), a && a.aliases);
  const ix = require("../../support/index.json");
  ok("the support assistant can cite it", ix.passages.some(p => p.link === "/help/refunds-and-chargebacks"));
  // Its other slugs: the site answers each with a permanent redirect to the article (vercel.json), so a link or a
  // typed address never 404s and the article keeps one address.
  const vercel = require("../../vercel.json");
  for (const al of (a && a.aliases) || []) {
    ok(`/help/${al} redirects to the article`, (vercel.redirects || []).some(r => r.source === "/help/" + al && r.destination === "/help/refunds-and-chargebacks"));
  }
  summary();
})().catch(e => { ok("ran (" + e.message + ")", false); summary(); });
