// shared/numbers/migrationLedger.js · MIGRATE-1. AN IMPORT'S GIFTS AS THEY STAND NOW, FOR THE VERIFICATION SHEET.
// What counts as money, as a gift and as scheduled is money.js and scheduled.js; whose gift counts is the check page's own
// rule (a deleted or erased person's does not). server/imports/migrations/ledger.js sets these beside the file's rows.
"use strict";
const { MONEY, GIFT } = require("./money");
const { SCHEDULED } = require("./scheduled");

const GIFT_COLS = `g.id, g.import_id, g.donor_id, LEFT(g.date::text, 10) AS day, ROUND(g.amount * 100)::bigint AS cents, COALESCE(g.type, '') AS type, g.payment_method,
  COALESCE(g.campaign, '') AS campaign, g.fund_id, f.name AS fund_name, g.refund_of, COALESCE(g.refunded_in_full, FALSE) AS full_refund,
  (${MONEY("g")}) IS TRUE AS money, (${GIFT("g")}) IS TRUE AS counted, (${SCHEDULED("g")}) IS TRUE AS scheduled,
  (d.erased_at IS NULL AND (d.deleted_at IS NULL OR d.staged_import_id = g.import_id)) IS TRUE AS live, d.erased_at IS NOT NULL AS erased,
  d.name AS donor_name, g.created_at`;

// The gifts these imports hold, and any others named by id.
const giftsHeldBy = async (query, orgId, importIds, giftIds) => (await query(`SELECT ${GIFT_COLS} FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id LEFT JOIN fin_funds f ON f.id = g.fund_id AND f.org_id = g.org_id
      WHERE g.org_id = ? AND (g.import_id = ANY(?::text[]) OR g.id = ANY(?::text[])) ORDER BY g.id`, [orgId, importIds, giftIds])).map(g => ({ ...g, cents: Number(g.cents) }));
// FIX-83: a file row's gift as it was written, for import_file_rows.was_* (`v` is the row; the join takes the org).
const GIFT_AS_WRITTEN = { cols: `ROUND(w.amount * 100)::bigint, LEFT(w.date::text, 10), w.fund_id, CASE WHEN w.id IS NOT NULL THEN ((${MONEY("w")}) IS TRUE OR (${SCHEDULED("w")}) IS TRUE) END`,
  join: "LEFT JOIN gifts w ON w.id = v.gift_id AND w.org_id = ?" };
// Whose each gift was before two people were merged (an undone merge moved nothing). Newest first: the last one read is the oldest.
const mergesOf = (query, orgId, since) => query(`SELECT m.merged_id, m.kept_id, m.created_at, ARRAY(SELECT x.id FROM jsonb_array_elements(m.moved) s, jsonb_array_elements_text(CASE WHEN jsonb_typeof(s->'ids') = 'array' THEN s->'ids' ELSE '[]'::jsonb END) AS x(id)
        WHERE s->>'table' = 'gifts' AND s->>'column' = 'donor_id') AS gifts
      FROM donor_merges m WHERE m.org_id = ? AND m.undone_at IS NULL AND m.created_at > ?::timestamptz ORDER BY m.created_at DESC, m.id`, [orgId, since]);
const peopleOf = (query, orgId, ids) => query("SELECT id, name, erased_at IS NOT NULL AS erased FROM donors WHERE org_id = ? AND id = ANY(?::text[])", [orgId, ids]);

// The gifts a file's rows might already be: by the row's own key, the old system's gift ID, or the person.
const giftsForRows = async (query, orgId, { keys, refs, donors }) => (await query(`SELECT id, donor_id, idempotency_key AS key, external_id, LEFT(date::text, 10) AS day, ROUND(amount * 100)::bigint AS cents FROM gifts
      WHERE org_id = ? AND (idempotency_key = ANY(?::text[]) OR external_id = ANY(?::text[]) OR donor_id = ANY(?::text[])) ORDER BY id`, [orgId, keys, refs, donors])).map(r => ({ ...r, cents: Number(r.cents) }));

// FIX-88: every edit a person made to these gifts since, as the words the save recorded (server/donors/giftEdit.js recordEdit:
// "campaign", "notes"). A campaign or a note moves no amount, day or fund, so comparing the gift with its row can't see it.
const editsOf = async (query, orgId, giftIds) => {
  const out = new Map(); if (!giftIds.length) return out;
  const rows = await query(`SELECT i.metadata ->> 'gift_id' AS id, i.metadata -> 'changed' AS changed, COALESCE(i.metadata ->> 'tribute', '') <> '' AS tribute
      FROM interactions i WHERE i.org_id = ? AND i.type = 'activity' AND i.metadata ->> 'via' = 'gift_edit' AND i.metadata ->> 'gift_id' = ANY(?::text[]) ORDER BY i.created_at, i.id`, [orgId, giftIds]);
  for (const r of rows) { if (!out.has(r.id)) out.set(r.id, new Set()); const s = out.get(r.id); for (const w of Array.isArray(r.changed) ? r.changed : []) s.add(String(w)); if (r.tribute) s.add("tribute"); }
  return out;
};

module.exports = { editsOf, GIFT_AS_WRITTEN, mergesOf, giftsHeldBy, peopleOf, giftsForRows };
