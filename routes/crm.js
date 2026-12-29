// routes/crm.js — where the CRM's routes are mounted. SPLIT-1 moved them out.
//
// SPLIT-1: the 561 routes that lived here, and the helpers only they used,
// were moved VERBATIM into server/<domain>/ (events, grants, outreach,
// imports, tasks, reports, majorGifts, memberships, org, donors), and the
// helpers more than one domain reads into server/shared/. Nothing in them
// changed. A new route goes in its domain's file, never here
// (docs/architecture/ARCHITECTURE.md; scripts/ci/arch-check.js counts them).
//
// How it is wired, so it behaves exactly as the one file did:
//   * server.js still mounts routers.r0 and routers.r1 at the same two places.
//     Each module's routers sit inside them in the order below, which keeps
//     every pair of routes that can answer the same request in the order it
//     had (scripts/ci/route-diff.js checks it against main).
//   * server.js still calls mount() once, at the end of boot. It mounts the
//     helper modules first, each after the ones it reads, then the routes.
//   * giftHooks and reportHooks are still exported from here, filled by the
//     modules that hold those functions.
const express = require("express");

const routers = {
  r0: express.Router(),
  r1: express.Router(),
};
const giftHooks = {};
// FIX-2 D — the one way another module runs a report: the SAME handler and
// params GET /reports/:key uses, so Agent's count is the report's count.
const reportHooks = {};

// SPLIT-1 — the helpers more than one module reads, mounted first, each after
// the ones it reads; then the route modules. Each mount() hands back what
// the others read, and the next one finds it on ctx.
const HELPERS = [
  "../server/shared/crmCommon",
  "../server/imports/helpers",
  "../server/donors/helpers",
  "../server/org/helpers",
  "../server/reports/bookkeeperReports",
  "../server/shared/grantMilestones",
  "../server/reports/handlers",
  "../server/reports/helpers",
  "../server/shared/trash",
  "../server/majorGifts/helpers",
  "../server/shared/journeyStart",
  "../server/outreach/helpers",
  "../server/grants/helpers",
  "../server/shared/auditLog",
  "../server/shared/givingPagePayload",
  "../server/shared/csv",
  "../server/shared/milestoneDrafts",
  "../server/events/helpers",
  "../server/shared/chequeImage",
];
const MODULES = [
  "../server/donors/gifts",
  "../server/memberships/giftDeleteAsk",   // SAFE-4 item 2
  "../server/give/p2pSwitch",   // SAFE-4 item 3
  "../server/give/publicPages",   // DONOR-1: every public page in one place
  "../server/give/pageCards",   // FIX-68: a public page, as every screen that names it shows it
  "../server/give/volunteerEntry",   // DONOR-2: the Volunteers screen's two pages and its decision
  "../server/donors/interactions",
  "../server/donors/people",
  "../server/donors/records",
  "../server/donors/relationships",
  "../server/donors/routes",
  "../server/events/eventGifts",
  "../server/events/publicPage",
  "../server/events/routes",
  "../server/grants/funders",
  "../server/grants/routes",
  "../server/imports/combined",
  "../server/imports/gifts",
  "../server/imports/migrations/routes",   // MIGRATE-1
  "../server/imports/recentGifts",
  "../server/imports/routes",
  "../server/imports/undo",
  "../server/majorGifts/plans",
  "../server/majorGifts/routes",
  "../server/majorGifts/top100",   // TOP100-1
  "../server/memberships/routes",
  "../server/org/data",
  "../server/org/integrations",
  "../server/org/me",
  "../server/core/phone/routes",   // FIX-119: her phone's alerts
  "../server/org/menu",   // NAV-1 (menu): the org's sidebar and Major Gifts tabs
  "../server/org/appearance",   // APPEAR-1: how Steward looks for one person
  "../server/org/morningEmail",   // TIDY-1
  "../server/org/publicPages",
  "../server/org/routes",
  "../server/org/invites",   // WALKB-2
  "../server/drafts/dismiss",   // COMMS-1
  "../server/finance/fundMerge",   // TRUTH-3: funds are a managed list
  "../server/finance/ledgerPost",   // LEDGER-3: post waiting gifts to the books, with Undo
  "../server/receipts/list",   // TRUTH-3: every issued receipt
  "../server/receipts/drift",   // PLEDGES-3: void and reissue a receipt whose gift changed
  "../server/receipts/letters",   // LETTERS-1
  "../server/org/switchOrg",   // ACCESS-1
  "../server/events/eventRemoval",   // WALKB-2
  "../server/events/pageLook",   // DONOR-2: an event page's look and layers
  "../server/donors/recordsGapRoute",   // FLOWS-10: Billing's records gap
  "../server/donors/fieldHistory",   // DATA-1 item 4: a field's history on the profile
  "../server/donors/listPins",   // DATA-1 item 5: the donors list's pinned tabs
  "../server/volunteers/shiftRules",   // STALE-2: a bare draft shift deletes
  "../server/outreach/autoSend",
  "../server/outreach/rename",   // POLISH-8: rename a campaign or template in place
  "../server/outreach/campaignMerge",   // LETTERS-1: draft and duplicate campaigns, merge with Undo
  "../server/outreach/journeys",
  "../server/outreach/routes",
  "../server/outreach/made",   // COMMS-4: Everything you've made and Sending
  "../server/org/brandUses",   // COMMS-4: the hero photo
  "../server/outreach/thanks",
  "../server/outreach/giftThankYou",   // FIX-103: is a saved gift's thank-you ready
  "../server/mail/sendPlan",   // SENDS-2: a send to more than one person has a plan
  "../server/outreach/draftPlans",   // SENDS-2: milestone drafts' plan kinds
  "../server/reports/boardPack",
  "../server/reports/boardDeck",   // REPORTS-6: the board deck, 16:9
  "../server/reports/reportSchedules",   // REPORTS-6: scheduled reports to named people
  "../server/reports/reportPeople",   // REPORTS-6: do something with these people
  "../server/reports/yourDashboard",   // REPORTS-6: Your dashboard and the gallery
  "../server/reports/builderChoices",   // REPORTS-9: the number beside each choice, and a sentence read
  "../server/reports/rowAnswers",   // REPORTS-7: the answer beside each report
  "../server/reports/printNamesRoutes",   // FIX-200: names for the annual report
  "../server/reports/reportFile",   // REPORTS-8: the answer a report opens on, and its file
  "../server/reports/dashboard",
  "../server/reports/fundraising",
  "../server/reports/impact",
  "../server/reports/routes",
  "../server/tasks/routes",
];

// The order Express tries them in. Two routes that can answer the same
// request keep the order they had in one file; scripts/ci/route-diff.js
// checks it against main.
routers.r0.use(require("../server/outreach/routes").routers.r0);
routers.r0.use(require("../server/org/routes").routers.r0);
routers.r0.use(require("../server/outreach/thanks").routers.r0);
routers.r0.use(require("../server/donors/gifts").routers.r0);
routers.r1.use(require("../server/org/me").routers.r1);
routers.r1.use(require("../server/core/phone/routes").routers.r1);   // FIX-119
routers.r1.use(require("../server/give/publicPages").routers.r1);   // DONOR-1: Public pages, Templates, Brand and photos
routers.r1.use(require("../server/give/pageCards").routers.r1);   // FIX-68: GET /public-pages/cards
routers.r1.use(require("../server/give/volunteerEntry").routers.r1);   // DONOR-2: GET /public-pages/volunteers
routers.r1.use(require("../server/org/menu").routers.r1);   // NAV-1 (menu)
routers.r1.use(require("../server/org/appearance").routers.r1);   // APPEAR-1
routers.r1.use(require("../server/org/morningEmail").routers.r1);   // TIDY-1: preview and test the morning email
routers.r1.use(require("../server/org/routes").routers.r1);
routers.r1.use(require("../server/org/invites").routers.r1);   // WALKB-2: pending invites
routers.r1.use(require("../server/outreach/giftThankYou").routers.r1);   // FIX-103: GET /thank-yous/for-gifts
routers.r1.use(require("../server/drafts/dismiss").routers.r1);   // COMMS-1: every draft can be dismissed
routers.r1.use(require("../server/mail/sendPlan").routers.r1);   // SENDS-2: POST /send-plans and its commit
routers.r1.use(require("../server/finance/fundMerge").routers.r1);   // TRUTH-3: merge near-duplicate funds, with Undo
routers.r1.use(require("../server/finance/ledgerPost").routers.r1);   // LEDGER-3: Post to the books, with Undo
routers.r1.use(require("../server/receipts/list").routers.r1);   // TRUTH-3: Tax Receipts lists every receipt
routers.r1.use(require("../server/receipts/drift").routers.r1);   // PLEDGES-3: POST /receipts/:id/reissue
routers.r1.use(require("../server/receipts/letters").routers.r1);   // LETTERS-1: Word letters, signatures, letters for an event or campaign
routers.r1.use(require("../server/outreach/campaignMerge").routers.r1);   // LETTERS-1: GET /campaign-tidy/drafts, POST /campaign-tidy/merge
routers.r1.use(require("../server/org/switchOrg").routers.r1);   // ACCESS-1: the org switcher
routers.r1.use(require("../server/reports/dashboard").routers.r1);
routers.r1.use(require("../server/reports/boardPack").routers.r1);
routers.r1.use(require("../server/reports/boardDeck").routers.r1);   // REPORTS-6
routers.r1.use(require("../server/reports/reportSchedules").routers.r1);   // REPORTS-6
routers.r1.use(require("../server/reports/reportPeople").routers.r1);   // REPORTS-6
routers.r1.use(require("../server/reports/yourDashboard").routers.r1);   // REPORTS-6
routers.r1.use(require("../server/reports/builderChoices").routers.r1);   // REPORTS-9
routers.r1.use(require("../server/reports/rowAnswers").routers.r1);   // REPORTS-7: above /reports/:key (Express order)
routers.r1.use(require("../server/reports/reportFile").routers.r1);   // REPORTS-8: above /reports/:key too
routers.r1.use(require("../server/reports/printNamesRoutes").routers.r1);   // FIX-200: above /reports/:key too
routers.r1.use(require("../server/reports/routes").routers.r1);
routers.r1.use(require("../server/org/data").routers.r1);
routers.r1.use(require("../server/donors/listPins").routers.r1);   // DATA-1 item 5: above /donors/:id (Express order)
routers.r1.use(require("../server/donors/routes").routers.r1);
routers.r1.use(require("../server/donors/records").routers.r1);
routers.r1.use(require("../server/donors/routes").routers.r1_2);
routers.r1.use(require("../server/imports/routes").routers.r1);
routers.r1.use(require("../server/imports/migrations/routes").routers.r1);   // MIGRATE-1
routers.r1.use(require("../server/imports/undo").routers.r1);
routers.r1.use(require("../server/imports/combined").routers.r1);
routers.r1.use(require("../server/donors/interactions").routers.r1);
routers.r1.use(require("../server/tasks/routes").routers.r1);
routers.r1.use(require("../server/memberships/giftDeleteAsk").routers.r1);   // SAFE-4 item 2: above DELETE /gifts/:id
routers.r1.use(require("../server/give/p2pSwitch").routers.r1);   // SAFE-4 item 3: Turn off peer-to-peer, with Undo
routers.r1.use(require("../server/donors/gifts").routers.r1);
routers.r1.use(require("../server/imports/gifts").routers.r1);
routers.r1.use(require("../server/majorGifts/plans").routers.r1);
routers.r1.use(require("../server/donors/relationships").routers.r1);
routers.r1.use(require("../server/outreach/thanks").routers.r1);
routers.r1.use(require("../server/majorGifts/routes").routers.r1);
routers.r1.use(require("../server/majorGifts/top100").routers.r1);   // TOP100-1
routers.r1.use(require("../server/outreach/autoSend").routers.r1);
routers.r1.use(require("../server/outreach/rename").routers.r1);   // POLISH-8
routers.r1.use(require("../server/outreach/journeys").routers.r1);
routers.r1.use(require("../server/donors/people").routers.r1);
routers.r1.use(require("../server/outreach/made").routers.r1);   // COMMS-4
routers.r1.use(require("../server/org/brandUses").routers.r1);   // COMMS-4: GET /org/hero
routers.r1.use(require("../server/outreach/routes").routers.r1);
routers.r1.use(require("../server/grants/routes").routers.r1);
routers.r1.use(require("../server/grants/funders").routers.r1);
routers.r1.use(require("../server/org/integrations").routers.r1);
routers.r1.use(require("../server/reports/fundraising").routers.r1);
routers.r1.use(require("../server/org/publicPages").routers.r1);
routers.r1.use(require("../server/reports/impact").routers.r1);
routers.r1.use(require("../server/memberships/routes").routers.r1);
routers.r1.use(require("../server/events/eventGifts").routers.r1);   // GIFTS-1
routers.r1.use(require("../server/donors/recordsGapRoute").routers.r1);   // FLOWS-10 item 14
routers.r1.use(require("../server/donors/fieldHistory").routers.r1);   // DATA-1 item 4
routers.r1.use(require("../server/events/eventRemoval").routers.r1);   // WALKB-2: delete or archive, above the event routes
routers.r1.use(require("../server/events/pageLook").routers.r1);   // DONOR-2: the event page's look, layers and check
routers.r1.use(require("../server/volunteers/shiftRules").routers.r1);   // STALE-2: a bare draft shift deletes
routers.r1.use(require("../server/events/routes").routers.r1);
routers.r1.use(require("../server/events/publicPage").routers.r1);

function mountAll(ctx) {
  const shared = Object.assign({}, ctx, { giftHooks, reportHooks });
  for (const h of HELPERS) Object.assign(shared, require(h).mount(shared));
  for (const r of MODULES) require(r).mount(shared);
}

module.exports = { routers, mount: mountAll, giftHooks, reportHooks };
