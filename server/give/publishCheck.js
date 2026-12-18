// server/give/publishCheck.js · DONOR-2 item 2. PUBLISH ASKS "BEFORE YOU PUBLISH" TOO.
//
// The editor's right pane ends with every line a page prints and whether it is
// true (shared/pagePrePublish.js givingPageCheck). The server's Publish asks the
// same function of the draft, so a page that would print an untrue line is
// refused here whatever the screen showed. A warning never refuses.
//
// A page that has never been arranged in Layers (its design has no `layers`)
// publishes as it always did: its lines gate themselves on the live page, as
// they did before this build, and the editor writes `layers` the first time it
// publishes, from then on asking here.
//
// The tax line's truth is the one tax gate (pageLive.js claimsTax); the org's
// words come from Core (server/shared/publicFacts.js), so this Money module
// names none of Core's tables.
"use strict";
const PF = require("../shared/publicFacts");
const PL = require("./pageLive");

// pg: the giving_pages row (with draft_settings). Returns null, or the refusal body.
async function publishRefusalForLines(orgId, pg) {
  if (!pg || (pg.page_kind || "give") !== "give") return null;
  const ds = pg.draft_settings && typeof pg.draft_settings === "object" ? pg.draft_settings : null;
  const raw = ds && ds.design !== undefined ? ds.design : pg.design;
  if (!raw || typeof raw !== "object" || raw.layers == null) return null;
  const [PP, D, L] = await Promise.all([import("../../shared/pagePrePublish.js"), import("../../shared/givingPageDesign.js"), import("../../shared/looks.js")]);
  const design = L.withLook(D.normalizeDesign(raw), raw);
  const org = await PF.orgPageWords(orgId);
  const truth = { taxReady: await PL.claimsTax(org) };
  const form = (ds && ds.form) || pg.form_config || {};
  const check = PP.givingPageCheck({ look: { key: design.look, truth }, form: { amountsCents: form.amountsCents }, p2pEnabled: pg.p2p_enabled === true }, design);
  if (!check || !check.blocked) return null;
  return { error: "not_true", sentence: PP.blockedSentence(check), lines: check.lines.filter(l => !l.ok) };
}

module.exports = { publishRefusalForLines };
