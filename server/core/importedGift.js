// server/core/importedGift.js · FIX-163. AN IMPORTED GIFT'S OWN COLUMNS, written after its INSERT the same way whoever saved it.
//
//   answers(run, orgId, list)                 the answers to her own questions: [{ giftId, customFields }]
//   deposited(query, orgId, { importId, giftId })  "Were these already deposited?" Yes: an import's gifts, or one of them → how many
//   giftsNow(query, orgId, ids)               those still here: id → { id, donor_id, pledge_id, event_id, import_id, date, amount }
"use strict";

const answers = (run, orgId, list) => (!list.length ? null
  : run("UPDATE gifts g SET custom_fields = v.cf::jsonb FROM unnest(?::text[], ?::text[]) AS v(id, cf) WHERE g.id = v.id AND g.org_id = ?",
    [list.map(x => x.giftId), list.map(x => JSON.stringify(x.customFields)), orgId]));

// FIX-59 · ALREADY DEPOSITED. On their own dates (deposited_on only, as Finance's "They were already deposited" does: QuickBooks'
// deposit mode groups by deposit_ref, so a marker there would post a made-up deposit), and Finance never lists them as Not yet
// on a deposit. Stock and in-kind never reached a bank and are not marked. Undo removes the gifts, and the marks go with them.
const deposited = async (query, orgId, { importId = null, giftId = null }) => (await query(`UPDATE gifts SET deposited_on = date::text
    WHERE org_id=? AND ${giftId ? "id" : "import_id"}=? AND deposited_on IS NULL AND date IS NOT NULL AND COALESCE(is_sample,false) = false
      AND LOWER(TRIM(COALESCE(type,''))) NOT IN ('stock','in kind','in-kind','in_kind','securities')
      AND LOWER(TRIM(COALESCE(payment_method,''))) NOT IN ('stock','in-kind','in kind')
    RETURNING id`, [orgId, giftId || importId])).length;

const giftsNow = async (query, orgId, ids) => new Map((ids.length
  ? await query("SELECT id, donor_id, pledge_id, event_id, import_id, date, amount FROM gifts WHERE org_id=? AND id = ANY(?::text[])", [orgId, ids]) : []).map(g => [g.id, g]));

module.exports = { answers, deposited, giftsNow };
