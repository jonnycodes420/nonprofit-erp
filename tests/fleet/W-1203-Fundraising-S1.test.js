// fleet: a new giving page saved Active, its public link drew the form with "Secure payment through Stripe", while Connections said Stripe was not set up.
// fixed by: SAFE-2
// inputs: Fundraising > Pages > New giving page > Save, then open its public link signed out; Publish with Stripe unfinished (made-up org)
//
// A new giving page is born a Draft; its public link says "This page isn't live yet." with no form; Publish is
// refused in one sentence until Stripe can take a gift (server/give/pageLive.js). tests/giveedit1-pages.test.js §15
// holds the rest (existing pages unchanged, the Stripe claim, the editor's Publish).
"use strict";
const { ok, api, q } = require("../helpers");
const { freshOrg, run } = require("./lib/org");

const ORG = "org_fleet_w1203f01", SLUG = "fleet-tidewater-choir";
const NOT_LIVE = "Finish Stripe setup in Connections first. Until then this page can't take a gift.";
run(async () => {
  const tok = await freshOrg(ORG, "Tidewater Choir (fleet test)", { slug: SLUG });
  // Stripe's onboarding link was made but Stripe has not said it can take a card: the fleet's state.
  await q(`UPDATE orgs SET stripe_connected=true, stripe_account_id='acct_fleet_w1203f01', stripe_charges_enabled=false WHERE id=$1`, [ORG]);
  const made = await api("POST", "/giving-pages", tok, { template: "yearend", title: "Winter appeal" });
  ok("a new giving page saves as Draft", made.status === 201 && made.body.status === "draft", made.body && made.body.status);
  const pub = await api("GET", `/org/${SLUG}/giving-page/${made.body.slug}/public`, null);
  ok("its public link says This page isn't live yet, and draws no form", pub.status === 404 && pub.body.error === "This page isn't live yet." && !pub.body.givingPage, { status: pub.status, body: pub.body });
  const p = await api("POST", `/giving-pages/${made.body.id}/page/publish`, tok, {});
  ok("Publish is refused in the brief's sentence while Stripe can't take a gift", p.status === 409 && p.body.sentence === NOT_LIVE, { status: p.status, body: p.body });
  const [st] = await q(`SELECT status FROM giving_pages WHERE id=$1`, [made.body.id]);
  ok("…and the page stays a Draft", st.status === "draft", st.status);
});
