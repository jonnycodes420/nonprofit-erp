// server/connections/everMoved.js · FIX-89 item 2. DID ANYTHING EVER COME THROUGH THIS CONNECTION?
//
// Fleet, 24 Dec: Stripe's headline said "Set up, nothing has moved yet" while its own detail said 7 gifts came through
// for people deleted since. The headline read only the gifts still on file. Something moved if any of these is true:
//   · a gift came through it, whoever's record it is on, the Trash included
//   · a gift came through it and was removed since (the delete's own line, write_effects 'gift_delete')
//   · Stripe took a charge that is no gift here (stripe_unrecorded)
//   · the organization is marked with it (orgs.connections_moved): the Trash was emptied of a person whose gifts came
//     through it (server/donors/records.js), Stripe paid out (server/qbo/payouts.js) or a register sale was read
//     through it (ingestPosSale). Whoever writes the row marks it, so this reads no other product's table.
// A sample gift never counts. Keys are giving_source ids, plus "own_stripe" for the org's own Stripe, as in proof.js.
"use strict";

const STRIPE = "own_stripe";
const REMOVED = STRIPE + ":removed";   // FIX-92 item 2: a gift that came through it was taken away since, so its money has no gift
async function everMoved(query, orgId) {
  const rows = await query(
    `SELECT DISTINCT COALESCE(g.giving_source_id, '${STRIPE}') AS k FROM gifts g
      WHERE g.org_id = ? AND (g.giving_source_id IS NOT NULL OR g.stripe_payment_id IS NOT NULL) AND COALESCE(g.is_sample, false) = false
     UNION SELECT COALESCE(w.after->'gift'->>'giving_source_id', '${STRIPE}') FROM write_effects w
      WHERE w.org_id = ? AND w.parent_kind = 'gift_delete' AND w.kind = 'write'
        AND (w.after->'gift'->>'giving_source_id' IS NOT NULL OR w.after->'gift'->>'stripe_payment_id' IS NOT NULL)
        AND COALESCE(w.after->'gift'->>'is_sample', 'false') <> 'true'
     UNION SELECT '${REMOVED}' FROM write_effects w
      WHERE w.org_id = ? AND w.parent_kind = 'gift_delete' AND w.kind = 'write' AND w.undone_at IS NULL AND w.after->'gift'->>'giving_source_id' IS NULL
        AND w.after->'gift'->>'stripe_payment_id' IS NOT NULL AND COALESCE(w.after->'gift'->>'is_sample', 'false') <> 'true'
     UNION SELECT '${STRIPE}' FROM stripe_unrecorded u WHERE u.org_id = ?
     UNION SELECT UNNEST(o.connections_moved) FROM orgs o WHERE o.id = ?`, [orgId, orgId, orgId, orgId, orgId]);
  return new Set(rows.map(r => r.k));
}

// Something came through `key`. Written once; after that it matches no row. `run` is db.js's.
const markMoved = (run, orgId, key) => run(
  `UPDATE orgs SET connections_moved = array_append(connections_moved, ?::text) WHERE id = ? AND NOT (?::text = ANY(connections_moved))`, [key, orgId, key]);

// For one card: its own row, the other half of the one Stripe card, or books anything was ever sent to.
const movedBefore = (card, ever, books) => ever.has(card.id) || (!!card.historySourceId && ever.has(card.historySourceId)) || !!(books && books.sentEver);

// Before the Trash is emptied: the connections these people's gifts came through are marked. `runTx` is the purge's own.
async function markBeforePurge(runTx, client, orgId, ids) {
  await runTx(client, `UPDATE orgs o SET connections_moved = ARRAY(SELECT UNNEST(o.connections_moved) UNION
      SELECT COALESCE(g.giving_source_id, '${STRIPE}') FROM gifts g WHERE g.org_id = o.id AND g.donor_id = ANY(?)
        AND (g.giving_source_id IS NOT NULL OR g.stripe_payment_id IS NOT NULL) AND COALESCE(g.is_sample, false) = false
      UNION SELECT '${REMOVED}' FROM gifts g WHERE g.org_id = o.id AND g.donor_id = ANY(?) AND g.giving_source_id IS NULL
        AND g.stripe_payment_id IS NOT NULL AND COALESCE(g.is_sample, false) = false) WHERE o.id = ?`, [ids, ids, orgId]);
}

module.exports = { everMoved, movedBefore, markMoved, markBeforePurge, STRIPE, REMOVED };
