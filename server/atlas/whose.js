// server/atlas/whose.js · FIX-230. WHAT WAS ASKED OF ATLAS BELONGS TO WHOEVER ASKED.
//
// Staff who see only the people assigned to them read and change the requests, lines and fixes they asked for
// themselves, about people they see. Stated to the one door (server/auth/portfolio.js), which every /atlas/:id,
// /atlas/actions/:id and /atlas/fixes/:id route goes through (server/auth/portfolioRoutes.js), and used by the bell and
// the notes below. Everybody who sees everyone reads them all, as before.
"use strict";
const P = require("../auth/portfolio");

// Who asked for a line: whoever made its request, else whoever the line itself was written for.
const MAKER = `COALESCE((SELECT m.created_by FROM voice_memos m WHERE m.id = atlas_actions.request_id AND m.org_id = atlas_actions.org_id), atlas_actions.created_by)`;

P.registerRecord("atlasrequest", {
  people: `SELECT donor_id AS p FROM atlas_actions WHERE request_id = ? AND org_id = ?`,
  maker: `SELECT created_by AS who FROM voice_memos WHERE id = ? AND org_id = ?` });
P.registerRecord("atlasaction", {
  people: `SELECT donor_id AS p FROM atlas_actions WHERE id = ? AND org_id = ?`,
  maker: `SELECT ${MAKER} AS who FROM atlas_actions WHERE id = ? AND org_id = ?` });
P.registerRecord("atlasfix", {
  people: `SELECT card -> 'after' ->> 'donorId' AS p FROM atlas_fixes WHERE id = ? AND org_id = ?
           UNION ALL SELECT a.donor_id AS p FROM atlas_fixes f JOIN atlas_actions a ON a.request_id = f.request_id AND a.org_id = f.org_id WHERE f.id = ? AND f.org_id = ?`,
  maker: `SELECT created_by AS who FROM atlas_fixes WHERE id = ? AND org_id = ?` });

// The same rule for a list of lines: " AND …" over atlas_actions and its args, or empty for somebody who sees everyone.
function linesSql(req) {
  const v = P.visiblePeople(req.user, req.user.orgId);
  if (!v) return { sql: "", args: [] };
  return { sql: ` AND ${MAKER} = ? AND NOT ${P.hiddenPersonSql(v, "atlas_actions.donor_id", "atlas_actions.org_id")}`,
    args: [String(req.user.userId), ...v.args] };
}

module.exports = { linesSql };
