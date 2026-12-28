// server/outreach/firstGiftRule.js · FLOWS-15 item 1 (W-1114-Fundraising-17, second repeat).
// A NEVER-GIVER NEVER RECEIVES DONOR-ONLY COPY.
//
// The rule is shared/pastGiving.js neverGiverOutcome: a letter that thanks the reader for giving,
// with a block that has no first-gift version, leaves out everyone who has never given
// (shared/numbers/neverGave.js), unless she ticked "Send it to them anyway"
// (segment.includeNeverGiven). The campaign audience (the editor's count, the Send button's
// number) and the send itself both read this, so the count is the messages the send writes.
"use strict";
const { neverGave } = require("../../shared/numbers/neverGave");

const segmentOf = c => { try { return typeof c.segment === "string" ? JSON.parse(c.segment || "{}") : (c.segment || {}); } catch { return {}; } };
const blocksOf = c => { const b = c && c.email_blocks; if (Array.isArray(b)) return b; try { return b ? JSON.parse(b) : null; } catch { return null; } };

// What happens to the never-givers in this campaign's audience. `donorOnlyCopy` stands in for the
// blocks when the caller has none (the editor's live blocks, sent with segment-preview).
async function outcomeFor(campaign, { donorOnlyCopy = null } = {}) {
  const PG = await import("../../shared/pastGiving.js");
  const include = segmentOf(campaign).includeNeverGiven === true;
  const blocks = blocksOf(campaign);
  if (blocks) return PG.neverGiverOutcome({ blocks, includeNeverGiven: include });
  if (donorOnlyCopy === true) return include ? "included" : "left_out";
  return "no_claim";
}

// The decision for each person with this rule in it: a never-giver who would have got a letter that thanks them for
// giving is left out of it for that. FIX-132: read BEFORE one person is picked for an address, so somebody who gave
// still gets theirs when the partner at the same address, added first, never has.
function withFirstGiftRule(decisionOf, outcome) {
  if (outcome !== "left_out") return decisionOf;
  return (id, d) => {
    const dec = decisionOf(id);
    return dec && (dec.send || dec.reason === "type_off") && neverGave(d) ? { ...dec, send: false, reason: "no_first_gift_version" } : dec;
  };
}

module.exports = { outcomeFor, withFirstGiftRule, segmentOf };
