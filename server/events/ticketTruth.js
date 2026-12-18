// server/events/ticketTruth.js · DONOR-2. WHAT AN EVENT PAGE SAYS IS TAX-DEDUCTIBLE, SAID ONCE.
//
// The event page in a look (server/events/lookEventPage.js) prints each ticket's
// deductible part, and the editor's "Before you publish" list and the publish
// refusal (server/events/pageLook.js) judge it. Both read ticketFacts, so the
// number the page prints and the number the check holds against the price are
// the same number: shared/pagePrePublish.js deductibleCents(price, fmv), never
// below nothing and never above the price. A member's line is the same rule on
// the member price.
//
// A deductible part is a tax claim. The editor's preview prints every one, so
// the list beside it judges exactly what it shows; a claim without the org's
// legal name, EIN and receipt address on file (shared/lookTruth.js taxReady) is
// a false line and Publish refuses it. The public page prints the claim only
// when taxReady holds, so a page published before the EIN went missing says
// nothing rather than something untrue.
"use strict";

let PP = null;
async function prePublishMod() { return PP || (PP = await import("../../shared/pagePrePublish.js")); }
const { storedCents, storedCentsOr0 } = require("../money/cents");

// levels: event_levels rows (price, fmv, member_price in dollars).
async function ticketFacts(levels) {
  const { deductibleCents } = await prePublishMod();
  return (Array.isArray(levels) ? levels : []).map(l => {
    const priceCents = storedCentsOr0(l.price), fmvCents = storedCentsOr0(l.fmv);
    const memberPriceCents = storedCents(l.member_price);
    const stated = deductibleCents(priceCents, fmvCents);
    return {
      id: l.id, name: l.name, kind: l.kind, priceCents, fmvCents, memberPriceCents,
      statedDeductibleCents: stated,
      memberStatedDeductibleCents: memberPriceCents != null ? deductibleCents(memberPriceCents, fmvCents) : null,
    };
  });
}

// The editor's and the publish route's check for one event's page.
// layers: the page's (drafted) layers; truth: { taxReady }.
async function eventPageCheck(levels, { taxReady, layers }) {
  const { prePublish, blockedSentence } = await prePublishMod();
  const facts = await ticketFacts(levels);
  const check = prePublish("event", { truth: { taxReady }, layers,
    tickets: facts.map(f => ({ id: f.id, name: f.name, priceCents: f.priceCents, fmvCents: f.fmvCents, statedDeductibleCents: f.statedDeductibleCents })) });
  return { ...check, sentence: blockedSentence(check) };
}

module.exports = { ticketFacts, eventPageCheck };
