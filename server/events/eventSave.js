// server/events/eventSave.js · FIX-168. AN EVENT'S SAVE WRITES ONLY THE FIELDS IT NAMES.
//
// Saving used to write all eleven of an event's columns whenever a name was sent, a missing one as blank. So a screen
// opened before somebody else's save put the whole older event back: a canceled gala was on again and sold a place, and
// the public page showed the old date. Now a field that is named is written (named blank, it is cleared) and one that is
// not named is left as it is, in one transaction with the event's row locked: all of the save lands, or none of it.
"use strict";
const { withAmbientTransaction } = require("../../db");
const { checks } = require("../forms/refuse");
const { tieEvent } = require("../money/campaignByName");

const text = v => v || null, dollars = v => parseFloat(v) || 0;
// the name in the request: [the column, what is written for it]
const FIELDS = {
  name: ["name", v => v], eventType: ["event_type", v => v], date: ["date", v => v], endDate: ["end_date", text],
  location: ["location", text], description: ["description", text], capacity: ["capacity", text],
  status: ["status", v => v], revenue: ["revenue", dollars], cost: ["cost", dollars], notes: ["notes", text],
};

// → null when it saved, else { status, body }, with nothing written. savePageFields writes the public page's own fields.
async function saveEvent({ query, run, savePageFields }, orgId, id, body) {
  const { eventDatesProblem } = await checks();
  const no = (status, error, code) => ({ status, body: { error, code } });
  return withAmbientTransaction(async () => {
    const [cur] = await query("SELECT name, campaign_id, date::text AS date, end_date::text AS end_date FROM events WHERE id=? AND org_id=? FOR UPDATE", [id, orgId]);
    if (!cur) return no(404, "Event not found");
    if (body.date !== undefined && !body.date) return no(400, "An event needs a date.", "bad_date");
    // SAFE-5 item 6: the dates as they will stand after this save, end on or after start. A save that names neither is not held up by them.
    if (body.date !== undefined || body.endDate !== undefined) {
      const why = eventDatesProblem(body.date || cur.date, body.endDate === undefined ? cur.end_date : body.endDate);
      if (why) return no(400, why, "impossible_input");
    }
    // PARITY-2 Part 3: the page's fields are checked and written FIRST, so a refused time or address leaves the whole event as it was.
    const page = await savePageFields(orgId, id, body);
    if (page) return no(page.status || 400, page.error, page.code);
    // A blank status says nothing about the event, so it is left as it is: it used to put a canceled event back on.
    const named = Object.keys(FIELDS).filter(k => body[k] !== undefined && (k !== "status" || body[k]));
    // FIX-124: its gifts that only say its name keep counting for it (server/money/campaignByName.js). Only while no other event has the name,
    // and while it has no campaign of its own, which is when the name is read at all.
    if (named.includes("name") && cur.name && body.name !== cur.name && !cur.campaign_id
      && !(await query("SELECT 1 FROM events WHERE org_id=? AND id<>? AND name=? LIMIT 1", [orgId, id, cur.name])).length) await tieEvent({ query, run }, orgId, id, cur.name);
    if (named.length) await run(`UPDATE events SET ${named.map(k => `${FIELDS[k][0]}=?`).join(", ")} WHERE id=? AND org_id=?`,
      [...named.map(k => FIELDS[k][1](body[k])), id, orgId]);
    return null;
  });
}

module.exports = { saveEvent };
