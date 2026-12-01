// scripts/lib/honor1FlagsSql.js · HONOR-1. The one definition of "an imported note says deceased / do not contact",
// read by the census and the repair (Postgres regexes matching shared/importGiftRules.js NOTE_FLAG_RES).
"use strict";
const DECEASED_RE = "\\m(deceased|passed away|died)\\M";
const DNC_RE = "\\m(do not|don'?t|no)\\s+contact\\M|\\mnot to be contacted\\M";
// people (live, not already flagged) whose imported gift note or imported timeline note says it; $1 = the regex.
// An import from HONOR-1 on carries her answer (summary_json.personFlags), and a "no" is hers: those imports are left out.
const BEFORE = alias => `NOT EXISTS (SELECT 1 FROM imports im WHERE im.org_id = ${alias}.org_id AND im.id = ${alias}.import_id AND im.summary_json::jsonb ? 'personFlags')`;
const PEOPLE_SQL = flag => `
  SELECT d.org_id, d.id FROM donors d
   WHERE d.deleted_at IS NULL AND COALESCE(d.${flag}, false) = false AND d.org_id NOT IN ('org_creo','org_b72demo')
     AND (EXISTS (SELECT 1 FROM gifts g WHERE g.org_id = d.org_id AND g.donor_id = d.id AND g.import_id IS NOT NULL AND g.notes ~* $1 AND ${BEFORE("g")})
       OR EXISTS (SELECT 1 FROM interactions i WHERE i.org_id = d.org_id AND i.donor_id = d.id AND i.import_id IS NOT NULL AND i.type = 'note'
                     AND i.note ~* $1 AND i.note !~ '^(Marked deceased|Do not contact)\\. From your import' AND ${BEFORE("i")}))`;
module.exports = { DECEASED_RE, DNC_RE, PEOPLE_SQL };
