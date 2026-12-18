// server/imports/migrations/latestSigned.js · ONBOARD-6. AN ORG'S SIGNED MIGRATION SHEET, AND WHAT CHANGED SINCE.
//
// Read only. For /ops's January 1 card (server/onboard/januaryChecks.js, handed this through the boot wiring): how many
// migrations the org has, and the newest one that was signed, with the gifts that differ from that signature. The
// differences are MIGRATE-1's own (model.changedRows over signed.changedSince), the same rows the sheet's "Changed since
// signed" opens, never worked out a second way.
"use strict";
const M = require("./model");

// { moves, signed: null | { migrationId, name, signedAt, signer, rows: [...] } }
async function latestSigned(query, orgId) {
  const moves = await query("SELECT id, name FROM migrations WHERE org_id = ? ORDER BY created_at DESC, id", [orgId]);
  for (const mv of moves) {
    const L = await M.loadMigration(query, orgId, mv.id);
    const sig = L && L.signatures && L.signatures[0];
    if (!sig) continue;
    return { moves: moves.length, signed: { migrationId: mv.id, name: mv.name || null, signedAt: sig.signed_at, signer: sig.signer_name || null, rows: M.changedRows(L, sig.id) } };
  }
  return { moves: moves.length, signed: null };
}

module.exports = { latestSigned };
