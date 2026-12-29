// server/core/grantsHeld.js · FIX-112. THE SAME GRANT UNDER ANOTHER SPONSOR'S NAME.
//
// A grant's ID carries its sponsor's name (shared/importShape/systems/fundgrants.js), and a name is typed more than one
// way. The same grant number, amount and day held under another sponsor is that grant: here already when the two names are
// one name, and hers to decide when they are not (server/imports/knownGifts.js).
"use strict";
const { centsOf } = require("../../shared/numbers/money");
const day = d => (d ? String(d).slice(0, 10) : null);
const PREFIX = /^grant:[^:]*:/;

// gifts: the plan's rows. -> Map of row -> { id, donor_id, amount, date, sponsor }
async function otherSponsor(query, orgId, gifts) {
  const out = new Map(), mine = gifts.filter(g => g.fileGiftId && g.date && PREFIX.test(String(g.externalId)));
  if (!mine.length) return out;
  const held = await query(`SELECT g.id, g.donor_id, g.external_id, g.amount::text AS amount, g.date::text AS date, d.name AS sponsor, d.deleted_at IS NOT NULL AS sponsor_gone
                              FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id AND d.erased_at IS NULL
                             WHERE g.org_id=? AND g.refund_of IS NULL AND g.external_id LIKE 'grant:%' AND regexp_replace(g.external_id, '^grant:[^:]*:', '') = ANY(?::text[])`,
    [orgId, [...new Set(mine.map(g => String(g.fileGiftId)))]]);
  for (const g of mine) {
    const same = held.filter(h => String(h.external_id).replace(PREFIX, "") === String(g.fileGiftId) && centsOf(h) === g.cents && (day(h.date) === day(g.date) || (!!g.fileDay && day(h.date) === g.fileDay)));   // FIX-210: or the day the file writes
    const h = same.find(x => sameSponsor(x.sponsor, g.who)) || same[0];
    if (h) out.set(g, h);
  }
  return out;
}
const bareName = v => String(v || "").toLowerCase().replace(/&/g, " and ").replace(/['’.]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").replace(/\b(the|inc|incorporated|llc|ltd|corp|corporation|co|company|nfp)\b/g, " ").replace(/\s+/g, " ").trim();
const sameSponsor = (a, b) => !!bareName(a) && bareName(a) === bareName(b);

module.exports = { otherSponsor, sameSponsor };
