// server/memberships/trashTerm.js · FIX-93. A MEMBER IN THE TRASH WHO RENEWS IS STILL ONE MEMBER.
//
// An auto-renewing member was in the Trash when the card was charged. The gift lands on a new person (server/core/
// onlinePerson.js) and nothing in the Trash may change, so for a while the old term and the one that follows it are both
// current, on two records.
//   toContinue  the term this payment renews: the new one starts the day after it ends, keeps the day they joined, and
//               points at it (renewed_from), as any renewal does
//   merging     she brings them back and merges: the earlier of two terms joined that way becomes "renewed", which is what
//               it is, and the merge goes through. Two memberships that are not one renewed are still refused: hers to settle
//   unmerged    the merge's Undo puts that term back as it was
"use strict";
const { queryTx, runTx } = require("../../db");

// `people`: the records in the Trash this gift's giver also is, the likeliest first (Core answers that: onlinePerson.js).
async function toContinue(query, { orgId, people }) {
  const [m] = await query(
    `SELECT m.id, m.expires_on, m.joined_on, m.household_id FROM memberships m
      WHERE m.org_id = ? AND m.donor_id = ANY(?::text[]) AND m.status IN ('active','grace') AND m.expires_on IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM memberships c WHERE c.org_id = m.org_id AND c.renewed_from = m.id)
      ORDER BY ARRAY_POSITION(?::text[], m.donor_id), m.expires_on DESC, m.id LIMIT 1`, [orgId, people, people]);
  return m || null;
}

// Before the merge moves anything, inside its transaction.
async function merging(client, { orgId, keptId, mergedId }) {
  const [t] = await queryTx(client,
    `WITH RECURSIVE cur AS (SELECT id, renewed_from FROM memberships WHERE org_id = ? AND donor_id = ANY(?::text[]) AND status IN ('active','grace')),
       back(at, hops) AS (SELECT renewed_from, 1 FROM cur WHERE renewed_from IS NOT NULL
         UNION ALL SELECT m.renewed_from, b.hops + 1 FROM back b JOIN memberships m ON m.id = b.at AND m.org_id = ? WHERE m.renewed_from IS NOT NULL AND b.hops < 100)
     SELECT m.id, m.status, m.status_changed_on FROM memberships m JOIN cur ON cur.id = m.id WHERE m.id IN (SELECT at FROM back) FOR UPDATE OF m`,
    [orgId, [keptId, mergedId], orgId]);
  if (!t) return null;
  await runTx(client, "UPDATE memberships SET status = 'renewed', updated_at = NOW() WHERE id = ? AND org_id = ?", [t.id, orgId]);
  return { undo: t, words: "Their membership is one again: the earlier term was renewed by the later one." };
}
async function unmerged(client, { orgId, undo }) {
  await runTx(client, "UPDATE memberships SET status = ?, status_changed_on = ?, updated_at = NOW() WHERE id = ? AND org_id = ? AND status = 'renewed'", [undo.status, undo.status_changed_on, undo.id, orgId]);
}

require("../donors/mergeParts").on("memberships", { merging, unmerged });
require("../core/onlinePerson").onTerm(toContinue);
