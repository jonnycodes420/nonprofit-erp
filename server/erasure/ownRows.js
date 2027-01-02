// server/erasure/ownRows.js · FIX-241. WHAT THE TRASH AND THE WAITING ROWS KEEP OF AN ERASED PERSON.
//
// A row somebody deleted waits in deleted_records as a copy, so it can be put back. An erased person's copies go: their notes, tasks,
// pledges and their own record. A deleted GIFT keeps its copy without a word of theirs, because its key is what stops the same payment
// coming in again (server/core/giftsByKey.js). Nothing that is theirs can be put back (mayReturn).
"use strict";
const ALSO = require("./alsoErase");
const ONE = ["donor_id", "person_id", "donor_id_a", "donor_id_b", "funder_donor_id", "tribute_donor_id", "contact_person_id"], MANY = ["person_ids", "donor_ids"];
const GONE = "This person was erased, so it can't come back.";

const whose = `(${ONE.map(k => `row_data ->> '${k}' = ANY($2::text[])`).join(" OR ")})`;
const only = k => `(jsonb_typeof(row_data -> '${k}') = 'array' AND row_data -> '${k}' <> '[]'::jsonb AND row_data -> '${k}' <@ to_jsonb($2::text[]))`;

ALSO.onFamily("trash", async ({ step, orgId, about }) => {
  const { ids } = about;
  await step(`DELETE FROM deleted_records WHERE org_id = $1 AND table_name <> 'gifts'
     AND ((table_name = 'donors' AND record_id = ANY($2::text[])) OR ${whose} OR ${MANY.map(only).join(" OR ")})`, [orgId, ids]);
  await step(`UPDATE deleted_records SET row_data = steward_without_words(row_data) WHERE org_id = $1 AND table_name = 'gifts' AND row_data ->> 'donor_id' = ANY($2::text[])`, [orgId, ids]);
  // A gift dated ahead keeps what follows on its day.
  await step(`UPDATE gift_day_holds h SET payload = steward_without_words(h.payload) FROM gifts g WHERE h.org_id = $1 AND g.org_id = $1 AND g.id = h.gift_id AND g.donor_id = ANY($2::text[])`, [orgId, ids]);
});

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
