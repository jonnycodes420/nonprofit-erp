// server/db/changes/2026-12-28-fix104b.js · FIX-104. WHEN STEWARD CAN'T TELL WHO SET A MARK, IT STAYS.
//
// steward_marks_that_count (2026-12-28-fix104.js) drops what an undone file said about somebody it added, unless person_changes
// shows that somebody set it. An import from before FIX-95 (imports.keeps_people is NULL) may be older than that history, so a do
// not contact she set by hand looked like the file's and was lost. FIX-95 decided this for Undo: the mark stays. So here too.
//
// Nor does it take off what they asked for themselves. Somebody the file had marked already gets no person_changes row when they
// press the unsubscribe link, and if their address changes later only the old one is stopped (FIX-146). So do not email also
// counts when any address they have, or had, asked to stop, here or everywhere. A file's own line in that list is not them asking.
//
// Everything else is as it was. Safe because: the function gives back the same row, with more of its marks on.
"use strict";

// The ones an import's file can say, so its Undo takes them back, and the line's words for each.
const UNDOABLE = [["do_not_contact", "do not contact"], ["do_not_solicit", "do not solicit"], ["do_not_mail", "do not mail"], ["do_not_email", "do not email"],
  ["do_not_call", "do not call"], ["deceased", "deceased"]];

exports.run = async db => {
  await db.query(`
    CREATE OR REPLACE FUNCTION steward_marks_that_count(d donors) RETURNS donors AS $fn$
    DECLARE kept TEXT[]; theirs TEXT[]; theirs_ever TEXT[]; own imports%ROWTYPE;
    BEGIN
      IF NOT (${UNDOABLE.map(([c]) => `d.${c} IS TRUE`).join(" OR ")}) THEN RETURN d; END IF;
      SELECT * INTO own FROM (SELECT * FROM imports WHERE id = d.created_import_id OFFSET 0) i WHERE i.org_id = d.org_id;
      IF own.id IS NOT NULL AND own.keeps_people IS NULL THEN RETURN d; END IF;
      IF NOT EXISTS (SELECT 1 FROM (SELECT * FROM deleted_records WHERE record_id = d.id AND table_name = 'donors' AND restored_at IS NULL OFFSET 0) r
                      WHERE r.org_id = d.org_id AND (r.row_data ->> '__created') = 'true')
         AND (own.reversed_at >= d.deleted_at) IS NOT TRUE
        THEN RETURN d; END IF;
      kept := COALESCE(string_to_array(d.marks_kept, ', '), '{}');
      -- d has the mark now, so a row that turned it on means somebody did, and nobody has taken it off since
      SELECT COALESCE(ARRAY_AGG(DISTINCT k), '{}') INTO theirs FROM person_changes p, jsonb_each_text(p.after) AS e(k, v)
       WHERE p.org_id = d.org_id AND p.donor_id = d.id AND e.v = 'true';
      IF d.do_not_email IS TRUE AND NOT ('do_not_email' = ANY(theirs)) THEN
        SELECT ARRAY_AGG(DISTINCT LOWER(TRIM(a.e))) INTO theirs_ever FROM (
          SELECT d.email UNION SELECT d.email2
          UNION SELECT v.e FROM person_changes p CROSS JOIN LATERAL (VALUES (p.before ->> 'email'), (p.before ->> 'email2')) AS v(e)
                 WHERE p.org_id = d.org_id AND p.donor_id = d.id) a(e) WHERE TRIM(a.e) <> '';
        IF EXISTS (SELECT 1 FROM (SELECT * FROM email_suppressions WHERE LOWER(email) = ANY(theirs_ever) OFFSET 0) u
                    WHERE (u.org_id = d.org_id OR u.org_id IS NULL) AND u.reason IN ('unsubscribed', 'complained') AND u.source NOT LIKE 'import:%')
          THEN theirs := theirs || 'do_not_email'::text; END IF;
      END IF;
      ${UNDOABLE.map(([c, w]) => `IF NOT ('${c}' = ANY(theirs) OR '${w}' = ANY(kept)) THEN d.${c} := false; END IF;`).join("\n      ")}
      RETURN d;
    END $fn$ LANGUAGE plpgsql STABLE`);
};
