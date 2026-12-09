// fleet: "The Wave 1 giving page gift (W1, $25, Dec 6, 11:34 PM) has NO audit log row." And (7 to 8 Dec, on 4872cac):
// "Giving-page gifts leave no audit row and no Finance Recent postings row (W1, W17, W93)."
// fixed by: MONEY-2
// inputs: a giving page on an org with Stripe connected; a $25 card gift through it (Stripe's payment_intent.succeeded,
// signed with the scratch webhook secret); Settings > Audit log, and Finance > Recent postings
//
// Confirmed on staging (org_stagewalk, read-only SQL): two giving-page gifts by system:stripe-webhook, 0 audit rows
// each. The audit middleware files a request under its org, and a webhook carries none. recordGift now writes the row
// itself when no filed request will (server/money/giftAudit.js), actor system:stripe-webhook, and gives a live card
// gift its own one-gift posting. tests/fix11-audit-trail.test.js §9 runs the webhook, a worker and a person's gift.
"use strict";
const { ok, api, q } = require("../helpers");
const { freshOrg, run } = require("./lib/org");
const { pageGift } = require("./lib/stripe");

const ORG = "org_fleet_w1207au1";
run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1207-Audit-01 (test)", { sql: `UPDATE orgs SET stripe_account_id='acct_fleet_w1207au1', stripe_connected=true WHERE id=$1` });
  await q(`INSERT INTO giving_pages (id,org_id,slug,title,status) VALUES ('gp_fleet_w1207au1',$1,'wave-one','Wave one page','active')`, [ORG]);
  const { pi, status } = await pageGift({ account: "acct_fleet_w1207au1", pageId: "gp_fleet_w1207au1", cents: 2500, email: "w1.giver@fleet.invalid", name: "Leocadia Pennywhistle" });
  let g = null;
  for (let i = 0; i < 40 && !g; i++) { [g] = await q(`SELECT id FROM gifts WHERE org_id=$1 AND stripe_payment_id=$2`, [ORG, pi]); if (!g) await new Promise(r => setTimeout(r, 150)); }
  ok("the $25 giving-page gift comes in", status === 200 && !!g, status);
  const log = (((await api("GET", "/audit/log", tok)).body || {}).rows || []).filter(r => (r.entityId || r.entity_id) === (g && g.id));
  ok("it has an audit row, by Stripe", log.length === 1 && /stripe/i.test(JSON.stringify(log[0])), log);
  const recent = ((await api("GET", "/finance/ledger-post", tok)).body || {}).recent || [];
  ok("and a Finance Recent postings row: '1 gift, $25'", recent.some(b => b.words === "1 gift, $25" && b.undone === false), recent.map(b => b.words));
});
