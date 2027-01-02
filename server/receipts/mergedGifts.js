// server/receipts/mergedGifts.js · FIX-63 item 4. MONEY'S PART OF A MERGE (server/donors/mergeParts.js): which copy of a gift
// carries a live tax receipt, which giving source each came from, and, when a copy goes, its ledger line with it and any
// voided receipt let go of it, as a gift delete does.
"use strict";
const { runTx } = require("../db/query");

require("../donors/mergeParts").on("money", {
  async about(query, orgId, giftIds) {
    const rows = await query(
      "SELECT DISTINCT r.gift_id AS id FROM receipts r WHERE r.org_id = ? AND r.gift_id = ANY(?::text[]) AND r.voided_at IS NULL", [orgId, giftIds]);
    return Object.fromEntries(rows.map(r => [r.id, { receipt: true }]));
  },
  async sourceNames(query, orgId) {
    const rows = await query("SELECT s.id, s.display_name AS name FROM giving_sources s WHERE s.org_id = ?", [orgId]);
    return Object.fromEntries(rows.map(r => [r.id, r.name]));
  },
  async copyGoing(client, { orgId, gift }) {
    await runTx(client, "UPDATE receipts SET gift_id = NULL WHERE gift_id = ? AND org_id = ?", [gift.id, orgId]);   // voided ones only: a copy with a live receipt never goes
    await runTx(client, "DELETE FROM fin_transactions WHERE gift_id = ? AND org_id = ?", [gift.id, orgId]);
  },
  // FIX-249: the Finance lines of rows marked Not a gift, whose person is back on their own.
  async linesBack(client, { orgId, keptId, mergedId, lines }) {
    await runTx(client, "UPDATE fin_transactions SET donor_id = ? WHERE org_id = ? AND donor_id = ? AND source = 'not_a_gift' AND id = ANY(?::text[])", [mergedId, orgId, keptId, lines]);
  },
});
