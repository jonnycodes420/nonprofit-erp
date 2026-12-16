// server/memberships/memberCounts.js · HONEST-16 item 3. EACH LEVEL'S COUNTS, AND WHAT THE FOUR COUNTS LEAVE OUT.
// Whose memberships are counted is shared/numbers/memberRows.js, the one rule the headline, its dialogs and the list read.
"use strict";
const { ON_FILE, STATUSES } = require("../../shared/numbers/memberRows");
const { IN_TRASH } = require("../../shared/numbers/trash");

// Each level's counts by status: { levelId: { active, grace, lapsed, cancelled } }. `lapsedSql` is figures/engine.js
// LAPSED_MEMBER_SQL (a person whose latest membership lapsed and who holds none now), so a level's lapsed are people too.
async function levelCounts(query, orgId, lapsedSql) {
  const rows = await query(
    `SELECT m.level_id, m.status, COUNT(*)::int AS n FROM memberships m JOIN donors d ON d.id = m.donor_id AND d.org_id = m.org_id
      WHERE m.org_id = ? AND ${ON_FILE("d")} AND (m.status <> 'lapsed' OR ${lapsedSql}) GROUP BY 1, 2`, [orgId]);
  const by = {};
  for (const r of rows) { by[r.level_id] = by[r.level_id] || empty(); if (STATUSES.includes(r.status)) by[r.level_id][r.status] = r.n; }
  return by;
}
const empty = () => ({ active: 0, grace: 0, lapsed: 0, cancelled: 0 });

// What the four counts leave out, as a sentence, or "" when they leave out nothing.
async function leftOutOf(query, orgId, lapsedSql) {
  const [r] = await query(
    `SELECT COUNT(*) FILTER (WHERE ${IN_TRASH("d")} AND m.status = 'active')::int AS trash_active,
            COUNT(*) FILTER (WHERE ${IN_TRASH("d")} AND m.status IN ('active','grace','lapsed','cancelled'))::int AS trash,
            COUNT(*) FILTER (WHERE ${ON_FILE("d")} AND (m.status = 'renewed' OR (m.status = 'lapsed' AND NOT (${lapsedSql}))))::int AS earlier
       FROM memberships m JOIN donors d ON d.id = m.donor_id AND d.org_id = m.org_id WHERE m.org_id = ?`, [orgId]);
  const { trash = 0, trash_active: act = 0, earlier = 0 } = r || {}, parts = [];
  if (trash) parts.push(`${trash} ${trash === 1 ? "membership belongs" : "memberships belong"} to people in the Trash${act ? ` (${act} active)` : ""}, so ${trash === 1 ? "it isn't" : "they aren't"} counted or listed until the person is restored.`);
  if (earlier) parts.push(`The list with no status chosen also shows ${earlier} earlier ${earlier === 1 ? "term" : "terms"} of someone's, renewed or followed by another, which the four counts leave out.`);
  return { sentence: parts.join(" "), trash, earlier };
}

module.exports = { levelCounts, leftOutOf, empty };
