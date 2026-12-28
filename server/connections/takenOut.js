// server/connections/takenOut.js · FIX-113. A GIFT A PERSON TOOK OUT STAYS OUT, HOWEVER FAR BACK A CHECK READS.
//
// A check only looked at the last few days, so a gift somebody deleted was rarely offered again. Now that a check can read
// back 60 days, and the look back 180, a payment whose gift is gone has to be told from one that never came in. It is gone
// on purpose when its gift was:
//   · deleted by hand (write_effects 'gift_delete')
//   · the copy taken off when two people were merged (donor_merges.gift_undo)
//   · decided to be something else by another product, which says so here (`on`: Insights' "Not a gift")
//   · on somebody deleted for good, or on a merge an erasure cleared: those copies go, so the payment's id is kept first, and
//     nothing else about it (gifts_taken_out)
// Each of the first three has an Undo. Once it is pressed the gift is back, and the payment is simply on file.
//
// Matched as planSourceRows matches a gift that is here: by the payment's own key, or, for one that came from a file, by its
// bare id and the same cents.
"use strict";
const reads = new Map([
  ["deleted", `SELECT w.after->'gift' AS g, w.donor_id FROM write_effects w
     WHERE w.org_id = ? AND w.parent_kind = 'gift_delete' AND w.kind = 'write' AND w.undone_at IS NULL`],
  // Under both records: an erasure of either one clears what the merge kept.
  ["merged", `SELECT s.v->'gift' AS g, who.id AS donor_id FROM donor_merges m, unnest(ARRAY[m.kept_id, m.merged_id]) AS who(id),
       jsonb_array_elements(CASE WHEN jsonb_typeof(m.gift_undo->'removed') = 'array' THEN m.gift_undo->'removed' ELSE '[]'::jsonb END) AS s(v)
     WHERE m.org_id = ? AND m.undone_at IS NULL`],
]);
// Another product's own: one SELECT of (g, donor_id), `g` the gift as JSON, with one `?` for the organization.
const on = (key, sql) => { reads.set(key, sql); };
const gone = orgId => ({ sql: [...reads.values()].join(" UNION ALL "), args: [...reads.keys()].map(() => orgId) });

// Which of these payments' gifts a person took out. rows: [{ externalId, amountCents }]. Answers a Set of payment ids.
async function takenOut(query, orgId, provider, rows) {
  if (!rows.length) return new Set();
  const g = gone(orgId), asked = JSON.stringify(rows.map(r => ({ id: String(r.externalId), key: `${provider}:${r.externalId}`, cents: r.amountCents ?? null })));
  const hit = await query(
    `WITH asked AS (SELECT * FROM jsonb_to_recordset(?::jsonb) AS x(id text, key text, cents bigint)), gone AS (${g.sql})
     SELECT a.id FROM asked a JOIN gone ON gone.g->>'external_id' = a.key
     UNION SELECT a.id FROM asked a JOIN gone ON gone.g->'also_external_ids' @> jsonb_build_array(a.key)
     UNION SELECT a.id FROM asked a JOIN gone ON gone.g->>'external_id' = a.id AND ROUND((gone.g->>'amount')::numeric * 100) = a.cents
     UNION SELECT a.id FROM asked a JOIN gifts_taken_out t ON t.org_id = ? AND (t.payment_key = a.key OR (t.payment_key = a.id AND t.cents = a.cents))`,
    [asked, ...g.args, orgId]);
  return new Set(hit.map(r => r.id));
}

// Before those copies go. `write(sql, args)` runs in the caller's own transaction. `gifts`: their gifts are going too.
async function keepKeys(write, orgId, donorIds, { gifts = false, who }) {
  const g = gone(orgId);
  await write(
    `INSERT INTO gifts_taken_out (org_id, payment_key, cents, created_by, created_by_name)
     SELECT DISTINCT ?::text, k.v, COALESCE(ROUND((x.g->>'amount')::numeric * 100), 0)::bigint, ?::text, ?::text
       FROM (${g.sql}${gifts ? " UNION ALL SELECT to_jsonb(f), f.donor_id FROM gifts f WHERE f.org_id = ? AND f.donor_id = ANY(?::text[])" : ""}) x,
            LATERAL (SELECT x.g->>'external_id' UNION SELECT jsonb_array_elements_text(CASE WHEN jsonb_typeof(x.g->'also_external_ids') = 'array' THEN x.g->'also_external_ids' ELSE '[]'::jsonb END)) AS k(v)
      WHERE x.donor_id = ANY(?::text[]) AND k.v <> ''
     ON CONFLICT DO NOTHING`,
    [orgId, who.id, who.name, ...g.args, ...(gifts ? [orgId, donorIds] : []), donorIds]);
}

module.exports = { on, takenOut, keepKeys };
