// server/erasure/ownRows.js · FIX-241. WHAT THE TRASH AND THE WAITING ROWS KEEP OF AN ERASED PERSON.
//
// A row somebody deleted waits in deleted_records as a copy, so it can be put back. An erased person's copies go: their notes, tasks,
// pledges and their own record. A deleted GIFT keeps its copy without a word of theirs, because its key is what stops the same payment
// coming in again (server/core/giftsByKey.js). What went with somebody else's row (`__with`: a shift's sign-ups, a campaign's recipients, a
// group's people) loses theirs, and the rest comes back with it. Nothing that is theirs can be put back (mayReturn).
"use strict";
const ALSO = require("./alsoErase");
const ONE = ["donor_id", "person_id", "donor_id_a", "donor_id_b", "funder_donor_id"], MANY = ["person_ids", "donor_ids"];
const GONE = "This person was erased, so it can't come back.";

const whose = `(${ONE.map(k => `row_data ->> '${k}' = ANY($2::text[])`).join(" OR ")})`;
const only = k => `(jsonb_typeof(row_data -> '${k}') = 'array' AND row_data -> '${k}' <> '[]'::jsonb AND row_data -> '${k}' <@ to_jsonb($2::text[]))`;

ALSO.onFamily("trash", async ({ step, orgId, about }) => {
  const { ids } = about;
  await step(`DELETE FROM deleted_records WHERE org_id = $1 AND table_name <> 'gifts'
     AND ((table_name = 'donors' AND record_id = ANY($2::text[])) OR ${whose} OR ${MANY.map(only).join(" OR ")})`, [orgId, ids]);
  await step(`UPDATE deleted_records SET row_data = steward_without_words(row_data) WHERE org_id = $1 AND table_name = 'gifts' AND row_data ->> 'donor_id' = ANY($2::text[])`, [orgId, ids]);
  for (const r of (await step(`SELECT id, row_data FROM deleted_records WHERE org_id = $1 AND table_name <> 'gifts' AND EXISTS (SELECT 1 FROM unnest($2::text[]) i WHERE strpos(row_data::text, i) > 0)`, [orgId, ids])).rows) {
    const now = without(r.row_data, new Set(ids));
    if (JSON.stringify(now) !== JSON.stringify(r.row_data)) await step("UPDATE deleted_records SET row_data = $3::jsonb WHERE org_id = $1 AND id = $2", [orgId, r.id, JSON.stringify(now)]);
  }
  // A gift dated ahead keeps what follows on its day.
  await step(`UPDATE gift_day_holds h SET payload = steward_without_words(h.payload) FROM gifts g WHERE h.org_id = $1 AND g.org_id = $1 AND g.id = h.gift_id AND g.donor_id = ANY($2::text[])`, [orgId, ids]);
});

// Their rows and their ids, out of every list inside a row that is somebody else's. A gift in one keeps what the books and its payment are known by.
const BOOKS = ["id", "org_id", "donor_id", "amount", "date", "type", "fund_id", "external_id", "stripe_payment_id", "idempotency_key", "import_id", "created_at"];
function without(v, ids) {
  if (Array.isArray(v)) return v.flatMap(x => {
    if (typeof x === "string") return ids.has(x) ? [] : [x];
    const mine = x && typeof x === "object" && !Array.isArray(x) && (ONE.some(k => ids.has(x[k])) || MANY.some(k => Array.isArray(x[k]) && x[k].length > 0 && x[k].every(i => ids.has(i))));
    return !mine ? [without(x, ids)] : "stripe_payment_id" in x ? [Object.fromEntries(BOOKS.filter(k => k in x).map(k => [k, x[k]]))] : [];
  });
  return v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === "contact_person_id" && ids.has(x) ? null : without(x, ids)])) : v;
}

// For Undo: false when somebody the deleted row is about was erased. A meeting with somebody else in it may come back; the database takes
// the erased out of it.
async function mayReturn(query, orgId, rows) {
  const open = v => (typeof v === "string" ? JSON.parse(v) : v) || {};
  const all = rows.map(t => { const r = open(t.row_data); return { one: [t.table_name === "donors" ? t.record_id : null, ...ONE.map(k => r[k])].filter(Boolean), many: MANY.flatMap(k => (Array.isArray(r[k]) ? r[k] : [])) }; });
  const ids = [...new Set(all.flatMap(a => [...a.one, ...a.many]))];
  if (!ids.length) return true;
  const gone = new Set((await query("SELECT id FROM donors WHERE org_id = ? AND id = ANY(?::text[]) AND erased_at IS NOT NULL", [orgId, ids])).map(d => d.id));
  return !all.some(a => a.one.some(i => gone.has(i)) || (a.many.length > 0 && a.many.every(i => gone.has(i))));
}
// The log of what the model was asked: a row that is found loses its words and stays, as it is counted. server/atlas/erase.js says which.
const emptyAsked = (step, where, args) => step(`UPDATE ai_log SET prompt_summary = NULL, prompt_full = NULL, response_full = NULL WHERE ${where}`, args);

module.exports = { mayReturn, GONE, emptyAsked };
