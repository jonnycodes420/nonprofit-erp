// server/receipts/statementErase.js · YEAREND-1. SOMEONE ERASED IS ON NO STATEMENT, THEIR HOUSEHOLD'S INCLUDED.
//
// erasePerson() blanks the person's own receipts. A household's statement is kept on the primary member's record and names
// every member in it, so erasing another member left their name on a paper that could still be opened, printed or emailed.
// Such a statement is voided (make the household's again and it covers who is left), its PDF goes, and the erased name
// comes out of what is kept. A list somebody prepared to send (send_plans) holds names and addresses too: theirs goes.
"use strict";

async function eraseFromStatements({ step, orgId, donorId, name, household, erasedName }) {
  // Their own, if it never went to them, is a paper for nobody: it stands down. One already sent stays, unnamed, as the record.
  await step(`UPDATE receipts SET voided_at=NOW(), void_reason='The person it was for was erased.'
              WHERE org_id=$1 AND donor_id=$2 AND type='year_end' AND voided_at IS NULL AND sent_at IS NULL AND mailed_at IS NULL`, [orgId, donorId]);
  const { rows } = await step(`SELECT id, snapshot, donor_id, household_id FROM receipts WHERE org_id=$1 AND type='household_year_end'
      AND (donor_id=$2 OR household_id=$3 OR snapshot -> 'memberIds' @> to_jsonb(ARRAY[$2::text]))`, [orgId, donorId, household || ""]);
  for (const r of rows) {
    const s = typeof r.snapshot === "string" ? JSON.parse(r.snapshot || "{}") : r.snapshot || {};
    // One from before this build has no memberIds: then the name on its lines says whether they are on it.
    const on = Array.isArray(s.memberIds) ? s.memberIds.includes(donorId) : r.donor_id === donorId || (s.members || []).some(m => m.name === name);
    if (!on) continue;
    const at = Array.isArray(s.memberIds) && s.memberIds.length === (s.members || []).length ? s.memberIds.indexOf(donorId) : -1;   // the two lists are written in one order
    const theirs = at >= 0 ? s.members[at].name : null;
    const swap = v => (v && (v === name || v === theirs) ? erasedName : v);
    const clean = { ...s, donorName: "A household", members: (s.members || []).map(m => ({ ...m, name: swap(m.name) })), lineItems: (s.lineItems || []).map(l => (l.giver ? { ...l, giver: swap(l.giver) } : l)) };
    delete clean.customMessage; delete clean.donorAddress; delete clean.donorEmail; delete clean.printAs;
    await step(`UPDATE receipts SET snapshot=$3::jsonb, pdf_data=NULL, sent_to=NULL, voided_at=COALESCE(voided_at, NOW()),
                  void_reason=COALESCE(void_reason, 'Someone on this household statement was erased. Make it again for who is left.') WHERE org_id=$1 AND id=$2`, [orgId, r.id, JSON.stringify(clean)]);
  }
  await step(`UPDATE send_plans SET
      items = COALESCE((SELECT jsonb_agg(i) FROM jsonb_array_elements(items) i WHERE position($2 in i::text) = 0), '[]'::jsonb),
      refused = COALESCE((SELECT jsonb_agg(i) FROM jsonb_array_elements(refused) i WHERE position($2 in i::text) = 0), '[]'::jsonb),
      result = result - 'skipped' - 'failed'
    WHERE org_id=$1 AND (position($2 in items::text) > 0 OR position($2 in refused::text) > 0)`, [orgId, donorId]);
}

module.exports = { eraseFromStatements };
