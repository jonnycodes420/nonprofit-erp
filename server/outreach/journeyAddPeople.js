// server/outreach/journeyAddPeople.js · FIX-206. WHO AN ADD TO A JOURNEY STARTED, AND WHO IT DIDN'T REACH.
//
// One definition, read by the sentence ("17 people started Spring note, and 31 people weren't reached"), by the rows each number
// opens (journeyAddSources.js), and by Undo.
//
// Started: the journeys that carry the add's mark (cultivation_plans.batch_id), which is written as each person starts. A version
// before this build marked them a group at a time, after the fact, so an add it left running can have started up to GROUP people it
// never marked. One of those counts as the add's only when all of this holds; anything less sure is left alone:
//   · they are among the next GROUP people on its saved list, after its saved place;
//   · they started this journey by hand, and carry no mark;
//   · it was after the add began, and no more than two minutes after the last person it did mark (or after it began, if none).
//
// Not reached: the rest of the saved list, after its saved place.
"use strict";

const { mine, mark, onTheList, stepOpened, journey } = require("./journeys").ADD_SQL;
const GROUP = 25;
const STOPPED_BY_UNDO = "Stopped when the batch that started it was undone by";

// Still running as an older version left it: no key, or that version's own list of journeys (this one writes it only at the end).
const OLDER = b => `(${b}.status = 'running' AND ${b}.undone_at IS NULL AND ${b}.undo_started_at IS NULL AND (${b}.ask_key IS NULL OR ${b}.plan_ids <> '[]'::jsonb))`;

const COLS = "p.id, p.donor_id, p.created_at";
const markedSql = (orgId, id) => ({ sql: `SELECT ${COLS} FROM ${mine}`, args: [orgId, id] });
const straysSql = (orgId, id) => ({
  sql: `SELECT ${COLS} FROM journey_batches b
          CROSS JOIN LATERAL jsonb_array_elements_text(COALESCE(b.donor_ids, '[]'::jsonb)) WITH ORDINALITY AS w(donor_id, place)
          JOIN ${onTheList}
         WHERE b.org_id = ? AND b.id = ? AND ${OLDER("b")}
           AND w.place > b.done AND w.place <= b.done + ${GROUP}
           AND p.batch_id IS NULL AND p.trigger_event IS NULL AND p.source_gift_id IS NULL AND p.started_import_id IS NULL
           AND p.created_at >= b.created_at
           AND p.created_at <= COALESCE((SELECT MAX(p.created_at) FROM ${mine}), b.created_at) + INTERVAL '2 minutes'`,
  args: [orgId, id, orgId, id],
});
const startedSql = (orgId, id) => {
  const m = markedSql(orgId, id), s = straysSql(orgId, id);
  return { sql: `${m.sql} UNION ALL ${s.sql}`, args: [...m.args, ...s.args] };
};
const notReachedSql = (orgId, id) => {
  const s = startedSql(orgId, id);
  return {
    sql: `SELECT w.donor_id AS id, w.donor_id, b.created_at FROM journey_batches b
            CROSS JOIN LATERAL jsonb_array_elements_text(COALESCE(b.donor_ids, '[]'::jsonb)) WITH ORDINALITY AS w(donor_id, place)
           WHERE b.org_id = ? AND b.id = ? AND w.place > b.done AND w.donor_id NOT IN (SELECT st.donor_id FROM (${s.sql}) st)`,
    args: [orgId, id, ...s.args],
  };
};

module.exports = { mine, mark, stepOpened, journey, GROUP, STOPPED_BY_UNDO, OLDER, straysSql, startedSql, notReachedSql };
