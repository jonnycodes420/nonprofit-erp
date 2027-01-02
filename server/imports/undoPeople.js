// server/imports/undoPeople.js · INTEGRITY-2. WHO AN IMPORT'S UNDO MAY MOVE,
// AND WHO HAS ACTIVITY SINCE.
//
// The rule (INTEGRITY-1, held here in one place): an undo moves only the
// people its own import created (donors.created_import_id) or restored from
// the trash (restoredPeople.js, a bring-back this run claimed). It finds them
// by those ids alone: never by name or email. A person who existed before the
// import never moves:
//   · a record that holds gifts entered before the import ran (a merge can put
//     an old donor's history on a record the file created) is history, and it
//     stays, named, with no "Move them too";
//   · everyone else the import only matched is not on either list.
//
// W-1107-Finance-17: the 1,000-row undo kept Hugo Kovac ("had activity since")
// and needed a second click. Activity now means something a person did since
// the import (a gift, a note, a call, a task, a timeline line) and not a line
// Steward wrote by itself (created_by system:…), and the people with activity
// are listed in Undo's confirm with the choice up front: keep them, or move
// them to the trash with the rest. One click either way.
// FRESH-3 item 5 (W-1126-Finance-02): a gift's timeline line is never activity on its own. A gift
// counts as a gift row (above); the import's own gift line whose gift_id is gone (the gift removed
// before the undo) said "a line on their timeline" and kept the people the import made.
"use strict";

// FRESH-3: one timeline line that is her activity since the import, as SQL on alias `a`, with ONE
// `?` (this run's id). A note, a call, or any other line that is not a gift's: a gift counts as a gift.
// Used here and by undo.js's list of the people it moves, so the confirm and the move agree.
// NUMBERS-13 item 5: a gift delete's own line ("Gift deleted: …", "Thank-you cancelled: …", metadata via gift_delete)
// is a gift's line too, so it is never activity: deleting an imported gift by hand must not keep its person on Undo.
// FIX-212: nor is "Gift edited" from a file that put its day or amount right.
// FIX-71: nor is the stage Steward set by itself. Until 20 Dec that line carried no author, so undoing an import of people
// who last gave years ago kept up to 200 of them for "a line on their timeline" nobody wrote. A person's own move has her id.
const NOT_STEWARDS_LINE = a => `COALESCE(${a}.metadata->>'via', '') <> 'gift_delete' AND ${a}.metadata->>'moved_by_import' IS NULL AND NOT (${a}.type = 'stage_change' AND ${a}.created_by IS NULL)`;
const ACTIVITY_LINE_SQL = a => `(${a}.import_id IS DISTINCT FROM ? AND COALESCE(${a}.created_by, '') NOT LIKE 'system:%'
  AND (${a}.type IN ('note', 'call') OR (${a}.type NOT IN ('note', 'call', 'gift') AND ${a}.gift_id IS NULL AND ${NOT_STEWARDS_LINE(a)})))`;

// What was added to each person since, by a person. Rows the run itself wrote
// (import_id = this run) never count; the undo removes those first anyway.
async function activityOf(query, orgId, ids, imp) {
  if (!ids.length) return [];
  const since = imp.created_at || imp.committed_at;
  return query(
    `SELECT d.id, d.name, (d.created_import_id = ?) AS created,
            (SELECT COUNT(*) FROM gifts g WHERE g.org_id = d.org_id AND g.donor_id = d.id AND g.import_id IS DISTINCT FROM ?)::int AS gifts,
            (SELECT COUNT(*) FROM gifts g WHERE g.org_id = d.org_id AND g.donor_id = d.id AND g.import_id IS DISTINCT FROM ?
                AND g.created_at < ?::timestamptz)::int AS older_gifts,
            (SELECT COUNT(*) FROM interactions i WHERE i.org_id = d.org_id AND i.donor_id = d.id AND i.import_id IS DISTINCT FROM ?
                AND COALESCE(i.created_by, '') NOT LIKE 'system:%' AND i.type = 'note')::int AS notes,
            (SELECT COUNT(*) FROM interactions i WHERE i.org_id = d.org_id AND i.donor_id = d.id AND i.import_id IS DISTINCT FROM ?
                AND COALESCE(i.created_by, '') NOT LIKE 'system:%' AND i.type = 'call')::int AS calls,
            (SELECT COUNT(*) FROM interactions i WHERE i.org_id = d.org_id AND i.donor_id = d.id AND i.import_id IS DISTINCT FROM ?
                AND COALESCE(i.created_by, '') NOT LIKE 'system:%' AND i.type NOT IN ('note', 'call', 'gift') AND i.gift_id IS NULL AND ${NOT_STEWARDS_LINE("i")})::int AS other,
            (SELECT COUNT(*) FROM tasks t WHERE t.org_id = d.org_id AND t.donor_id = d.id AND t.import_id IS DISTINCT FROM ?
                AND COALESCE(t.created_by, '') NOT LIKE 'system:%')::int AS tasks,
            -- IMPORT-13: when the latest of it was added, so the confirm and the receipt can say "a note was added Nov 27"
            GREATEST((SELECT MAX(g.created_at) FROM gifts g WHERE g.org_id = d.org_id AND g.donor_id = d.id AND g.import_id IS DISTINCT FROM ? AND g.created_at >= ?::timestamptz),
                     (SELECT MAX(i.created_at) FROM interactions i WHERE i.org_id = d.org_id AND i.donor_id = d.id AND i.import_id IS DISTINCT FROM ?
                         AND COALESCE(i.created_by, '') NOT LIKE 'system:%' AND (i.type IN ('note', 'call') OR (i.gift_id IS NULL AND ${NOT_STEWARDS_LINE("i")}))),
                     (SELECT MAX(t.created_at) FROM tasks t WHERE t.org_id = d.org_id AND t.donor_id = d.id AND t.import_id IS DISTINCT FROM ?
                         AND COALESCE(t.created_by, '') NOT LIKE 'system:%')) AS last_at,
            (SELECT o.timezone FROM orgs o WHERE o.id = d.org_id) AS tz
       FROM donors d WHERE d.org_id = ? AND d.id = ANY(?) AND d.deleted_at IS NULL ORDER BY d.name, d.id`,
    [imp.id, imp.id, imp.id, since, imp.id, imp.id, imp.id, imp.id, imp.id, since, imp.id, imp.id, orgId, ids]);
}

const plural = (k, one, many) => (k === 1 ? one : `${k} ${many}`);
function whyWords(r) {
  if (r.older_gifts) return `holds ${plural(r.older_gifts, "a gift", "gifts")} from before this import, so it was here first`;
  const w = [r.gifts && plural(r.gifts, "a gift", "gifts"), r.notes && plural(r.notes, "a note", "notes"), r.calls && plural(r.calls, "a call", "calls"),
    r.tasks && plural(r.tasks, "a task", "tasks"), r.other && plural(r.other, "a line on their timeline", "lines on their timeline")].filter(Boolean);
  // IMPORT-13: what was added and when, in the org's zone: "a note was added Nov 27"
  const when = r.last_at ? new Date(r.last_at).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: r.tz || "UTC" }) : null;
  const one = w.length === 1 && /^an? /.test(w[0]);
  const said = w.length > 1 ? `${w.slice(0, -1).join(", ")} and ${w[w.length - 1]}` : w[0] || "";
  return said ? `${said} ${one ? "was" : "were"} added${when ? `${one ? "" : " since, the last"} ${when}` : " since the import"}` : "";
}
const hasActivity = r => !!(r.gifts || r.notes || r.calls || r.tasks || r.other);

// The people this run made or restored who are still live and have activity
// since (or history from before): [{ id, name, why, movable }].
async function peopleWithActivity(query, orgId, imp, restoredIds = []) {
  const made = (await query(`SELECT id FROM donors WHERE org_id = ? AND created_import_id = ? AND deleted_at IS NULL`, [orgId, imp.id])).map(r => r.id);
  const rows = await activityOf(query, orgId, [...new Set([...made, ...restoredIds])], imp);
  return rows.filter(r => hasActivity(r) || r.older_gifts)
    .map(r => ({ id: r.id, name: r.name, why: whyWords(r), movable: !r.older_gifts, ...(r.created ? {} : { restored: true }) }));
}

module.exports = { activityOf, whyWords, hasActivity, peopleWithActivity, ACTIVITY_LINE_SQL };
