// server/dataHealth/recentFixes.js · FIX-291. DATA HEALTH'S OWN FIXES, IN RECENT CHANGES.
//
// Data health's panel offered Undo and kept its number in the page, so leaving the page lost the only way back. Every press is
// already kept (name_fixes, pledge_date_fixes): each of hers from the last 30 days is one row here, with the panel's own Undo.
// A read; it writes nothing.
//
// Not listed, and not counted: a name whose record is in the Trash or erased, or whose second person was erased. Undo leaves
// those alone, and the name before the fix would say an erased person's name again.
"use strict";

const LIST_DAYS = 30, ROWS = 50;   // the list shows 50 in all
const num = n => Number(n).toLocaleString("en-US");
// name_fixes.kind: the Undo it has, and its words. A couple is named as it was before, or the line doesn't say what happened.
const NAMES = {
  comma_couple: { path: "couples", say: r => r.n === 1 ? `Made ${r.before_name} into two people.` : `Made ${num(r.n)} names into two people each.` },
  name_notes: { path: "names", say: r => r.n === 1 ? `Cleaned the name ${r.after_name}.` : `Cleaned ${num(r.n)} names.` },
  name_case: { path: "suggestions", say: r => r.n === 1 ? `Changed the name to ${r.after_name}.` : `Changed ${num(r.n)} names.` },
};
const datesSay = r => r.n === 1 ? "Moved a pledge's due date to Dec 31." : `Moved ${num(r.n)} pledges' due dates to Dec 31.`;

const row = (r, path, sentence) => ({ id: "dhfix:" + r.batch_id, kind: "data_health_fix", sentence, at: r.at,
  until: new Date(new Date(r.at).getTime() + LIST_DAYS * 864e5).toISOString(),
  undo: { method: "POST", path: `/data-health/${path}/undo`, body: { batchId: r.batch_id } } });

async function recentRows(query, orgId, userId) {
  const HERS = `f.org_id = ? AND f.created_by = ? AND f.undone_at IS NULL AND f.created_at > NOW() - INTERVAL '${LIST_DAYS} days'`;
  const [names, dates] = await Promise.all([
    query(`SELECT f.batch_id, f.kind, MIN(f.created_at) AS at, COUNT(*)::int AS n, MIN(f.before_name) AS before_name, MIN(f.after_name) AS after_name
             FROM name_fixes f JOIN donors d ON d.id = f.donor_id AND d.org_id = f.org_id AND d.deleted_at IS NULL AND d.erased_at IS NULL
            WHERE ${HERS} AND f.kind = ANY(?)
              AND NOT EXISTS (SELECT 1 FROM donors b WHERE b.id = f.created_donor_id AND b.org_id = f.org_id AND b.erased_at IS NOT NULL)
              AND NOT EXISTS (SELECT 1 FROM erasure_records e WHERE e.org_id = f.org_id AND e.person_id IN (f.donor_id, f.created_donor_id))
            GROUP BY f.batch_id, f.kind ORDER BY at DESC LIMIT ${ROWS}`, [orgId, userId, Object.keys(NAMES)]),
    query(`SELECT f.batch_id, MIN(f.created_at) AS at, COUNT(DISTINCT f.pledge_id)::int AS n FROM pledge_date_fixes f
            WHERE ${HERS} GROUP BY f.batch_id ORDER BY at DESC LIMIT ${ROWS}`, [orgId, userId]),
  ]);
  return [...names.map(r => row(r, NAMES[r.kind].path, NAMES[r.kind].say(r))), ...dates.map(r => row(r, "pledge-dates", datesSay(r)))];
}

module.exports = { recentRows };
