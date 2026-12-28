// server/majorGifts/autoMoves.js · FIX-95. THE STAGE MOVES STEWARD MADE BY ITSELF, FOR AN IMPORT'S UNDO.
//
// A gift in a file can move someone out of Lapsed, or into it. When the import is undone the move goes with it
// (server/core/importPeople.js stagesBack, which decides which). A move a person made has an officer and is never read here.
// Loaded by server/boot/signalReaders.js.
"use strict";
const AUTO_MOVE_OFFICER = "Steward (automatic)";   // the name on a move Steward made by itself (server/boot/steps-2.js shares it)

require("../core/importPeople").wire({ autoMoves: {
  of: (query, orgId, donorIds) => query(`SELECT id, donor_id, from_stage AS f, to_stage AS t, description AS d, (EXTRACT(EPOCH FROM created_at) * 1000)::float8 AS ms
      FROM moves WHERE org_id = ? AND donor_id = ANY(?::text[]) AND officer_id IS NULL AND officer_name = ?`, [orgId, donorIds, AUTO_MOVE_OFFICER]),
  take: (x, orgId, ids) => x("DELETE FROM moves WHERE org_id = ? AND id = ANY(?::text[]) AND officer_id IS NULL", [orgId, ids]),
} });

module.exports = { AUTO_MOVE_OFFICER };
