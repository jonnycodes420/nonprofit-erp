// fleet: "/give/org-stagewalk renders a complete form, but every submit shows 'Redirecting to Stripe...' and then a bare 'Internal server error'. Seven attempts."
// fixed by: SAFE-3
// inputs: a public giving page (published before SAFE-2) of an org linked to Stripe whose account Stripe says can't take a payment yet (stripe_charges_enabled false); open the page, then submit $25 the way the form does, twice
//
// SAFE-3 item 1. The public page now checks takesGifts when it renders: the page says "This page can't take gifts
// online right now" with the org's contact line and draws no form. A gift posted anyway is a plain sentence for the
// donor, never a 500, and the started gift is recorded first. Red on main: the page drew its form (200 + givingPage).
"use strict";
const { api, q, ok } = require("../helpers");
const { freshOrg, run } = require("./lib/org");

const ORG = "org_fleet_w1204give", SLUG = "fleet-w1204-give";
run(async () => {
  await freshOrg(ORG, "Fleet W-1204-Give-S1 (test)", { slug: SLUG });
  await q(`UPDATE orgs SET stripe_account_id='acct_fleet_w1204', stripe_connected=true, stripe_charges_enabled=false, website='https://fleet-w1204.invalid' WHERE id=$1`, [ORG]);
  await q(`INSERT INTO giving_pages (id,org_id,slug,title,status) VALUES ('gp_fleet_w1204',$1,'spring','Spring appeal','active')`, [ORG]);
  const page = await api("GET", `/org/${SLUG}/giving-page/spring/public`, null);
  ok("the page says it can't take gifts online right now, with the org's contact line, and draws no form",
    page.status === 404 && page.body.notTaking === true && !page.body.givingPage && page.body.brand && page.body.brand.heading === "This page can't take gifts online right now"
    && page.body.error === "To give another way, contact Fleet W-1204-Give-S1 (test) through https://fleet-w1204.invalid.", { status: page.status, body: page.body });
  for (const n of [1, 2]) {
    const gift = await api("POST", `/donate/${SLUG}`, null, { amount: 25, firstName: "Tamsin", lastName: "Reprowell", email: "tamsin.r@fleet.invalid", frequency: "once", pageSlug: "spring" });
    ok(`submit ${n}: a plain sentence for the donor, never 'Internal server error'`,
      gift.status === 409 && /^This organization can't take gifts online right now, so nothing was charged\./.test(gift.body.error || ""), { status: gift.status, body: gift.body });
  }
  const starts = await q(`SELECT COUNT(*)::int AS n FROM gift_starts WHERE org_id=$1`, [ORG]);
  ok("each started gift was recorded before Stripe would have been called", starts[0].n === 2, starts[0]);
});
