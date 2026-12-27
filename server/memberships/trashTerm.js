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
const { IN_TRASH } = require("../../shared/numbers/trash");

// The person in the Trash is the one the plan was on (their gifts are on the same plan), or has this email and this name.
async function toContinue(query, { orgId, donorId, giftId }) {
  const [m] = await query(
    `SELECT x.* FROM (
       SELECT m.id, m.expires_on, m.joined_on, m.household_id,
              EXISTS (SELECT 1 FROM gifts g JOIN gifts n ON n.id = ? AND n.org_id = g.org_id AND n.recurring_subscription_id = g.recurring_subscription_id
                       WHERE g.org_id = m.org_id AND g.donor_id = t.id) AS same_plan,
              EXISTS (SELECT 1 FROM donors d WHERE d.id = ? AND d.org_id = t.org_id AND TRIM(COALESCE(d.email, '')) <> ''
                       AND LOWER(TRIM(d.email)) = LOWER(TRIM(t.email)) AND LOWER(TRIM(d.name)) = LOWER(TRIM(t.name))) AS same_person
         FROM memberships m JOIN donors t ON t.id = m.donor_id AND t.org_id = m.org_id
        WHERE m.org_id = ? AND m.status IN ('active','grace') AND m.expires_on IS NOT NULL AND ${IN_TRASH("t")}
          AND NOT EXISTS (SELECT 1 FROM memberships c WHERE c.org_id = m.org_id AND c.renewed_from = m.id)) x
      WHERE x.same_plan OR x.same_person ORDER BY x.same_plan DESC, x.expires_on DESC, x.id LIMIT 1`, [giftId, donorId, orgId]);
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
module.exports = { toContinue };
