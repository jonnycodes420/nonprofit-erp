// server/dataHealth/pledgeDateUndo.js · FIX-291. UNDO PUTS BACK THE DATES DATA HEALTH MOVED, AND NEVER ONE CHANGED SINCE.
//
// "Move to Dec 31" keeps every date it changed in pledge_date_fixes: the pledge's own (installment_id NULL) and each installment's.
// Undo wrote the old ones back whatever they were by now, so a date somebody had set since was lost and nothing said so.
//
//   what leaves a pledge alone   one of its dates isn't the one the fix wrote; an installment the fix moved is gone (a new schedule),
//                                or the pledge is; or Data health has moved the pledge again since, which is the newer press's to undo
//   whole or not at all          a pledge and its installments go back together, so it never has dates from two different times
//   asked once                   undone_at is set on every row of the press. On one left alone it is the row's own created_at, so a
//                                date nobody put back can be told apart. Offered again, the old date could go over a later choice
"use strict";
const { queryTx } = require("../../db");

const PRESS = "SELECT f.* FROM pledge_date_fixes f WHERE f.org_id = ? AND f.batch_id = ? AND f.undone_at IS NULL";

// The words, with how many pledges went back and how many stay.
function words(back, left) {
  if (!back) return "Nothing was undone. These dates were changed since.";
  const n = v => v.toLocaleString("en-US");
  return `Undone. ${n(back)} ${back === 1 ? "pledge is back as it was" : "pledges are back as they were"}.`
    + (left ? ` ${n(left)} ${left === 1 ? "was changed since, so it stays as it is" : "were changed since, so they stay as they are"}.` : "");
}

// Inside the save. Null when there is nothing to undo; else how many pledges went back, whose, how many were left, and the line.
async function undo(client, orgId, batchId) {
  const press = [orgId, batchId];
  // Held first, installments before their pledge as a new schedule takes them, so what the next statement reads is what it writes over.
  if (!(await queryTx(client, `${PRESS} ORDER BY f.id FOR UPDATE`, press)).length) return null;
  await queryTx(client, "SELECT id FROM pledge_installments WHERE org_id = ? AND pledge_id IN (SELECT pledge_id FROM pledge_date_fixes WHERE org_id = ? AND batch_id = ?) ORDER BY id FOR UPDATE", [orgId, ...press]);
  await queryTx(client, "SELECT id FROM pledges WHERE org_id = ? AND id IN (SELECT pledge_id FROM pledge_date_fixes WHERE org_id = ? AND batch_id = ?) ORDER BY id FOR UPDATE", [orgId, ...press]);
  // One statement decides and writes: a pledge goes back when every date the press wrote on it is still there.
  const rows = await queryTx(client, `
    WITH press AS (${PRESS}),
    whole AS (
      SELECT f.pledge_id FROM press f
        LEFT JOIN pledges p ON f.installment_id IS NULL AND p.id = f.pledge_id AND p.org_id = f.org_id
        LEFT JOIN pledge_installments i ON i.id = f.installment_id AND i.pledge_id = f.pledge_id AND i.org_id = f.org_id
       GROUP BY f.pledge_id
      HAVING BOOL_AND(COALESCE(COALESCE(p.due_date, i.due_date) = f.after_due, false))
         AND NOT EXISTS (SELECT 1 FROM pledge_date_fixes n WHERE n.org_id = MIN(f.org_id) AND n.pledge_id = f.pledge_id AND n.batch_id <> MIN(f.batch_id)
                            AND (n.undone_at IS NULL OR n.undone_at = n.created_at) AND n.created_at > MAX(f.created_at))),
    inst AS (UPDATE pledge_installments i SET due_date = f.before_due FROM press f JOIN whole w ON w.pledge_id = f.pledge_id WHERE i.id = f.installment_id AND i.org_id = f.org_id),
    own AS (UPDATE pledges p SET due_date = f.before_due, updated_at = NOW() FROM press f JOIN whole w ON w.pledge_id = f.pledge_id
             WHERE f.installment_id IS NULL AND p.id = f.pledge_id AND p.org_id = f.org_id),
    asked AS (UPDATE pledge_date_fixes x SET undone_at = CASE WHEN x.pledge_id IN (SELECT pledge_id FROM whole) THEN NOW() ELSE x.created_at END
               FROM press f WHERE x.id = f.id AND x.org_id = f.org_id)
    SELECT DISTINCT f.pledge_id, w.pledge_id IS NOT NULL AS back, p.donor_id
      FROM press f LEFT JOIN whole w ON w.pledge_id = f.pledge_id LEFT JOIN pledges p ON p.id = f.pledge_id AND p.org_id = f.org_id`, press);
  const back = rows.filter(r => r.back), left = rows.length - back.length;
  return { undone: back.length, left, donorIds: [...new Set(back.map(r => r.donor_id))], sentence: words(back.length, left) };
}

module.exports = { undo };
