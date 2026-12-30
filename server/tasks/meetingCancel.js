// server/tasks/meetingCancel.js · FORMS-1 item 4. A MEETING CANCELLED FROM THE CALENDAR CAN BE PUT BACK.
//
// Fleet (10 Dec): "The Calendar page offers no delete for a meeting (cancel lives only on the donor
// profile)." The Calendar's meeting card now offers Cancel, with Undo. A meeting kept in Steward was
// cancelled by DELETE, so there was nothing for Undo to bring back. Now its row moves to deleted_records
// in the same transaction that takes it off the calendar (the trash every other Undo reads), and
// POST /deleted-records/:id/restore puts the row back exactly as it was; restored() then lays the booking's
// prep, follow-up and next step out again through meetingEffects.applyMeeting, the step a new booking takes.
// A meeting on Google or Outlook is deleted there, with its guests told, so it has no Undo here.
"use strict";
const db = require("../../db");
const { newId } = require("../shared/newId");

// Moves the meeting to the trash and off the calendar. Returns the trash id Undo needs, or null.
async function trashMeeting(orgId, eventId, who) {
  return db.withTransaction(async c => {
    const rows = await db.queryTx(c, "SELECT id FROM calendar_events WHERE id = ? AND org_id = ? FOR UPDATE", [eventId, orgId]);
    if (!rows.length) return null;
    const trashId = newId("del");
    await db.runTx(c, `INSERT INTO deleted_records (id, org_id, table_name, record_id, row_data, created_by, created_by_name)
                       SELECT ?, ?, 'calendar_events', t.id, to_jsonb(t), ?, ? FROM calendar_events t WHERE t.id = ? AND t.org_id = ?`,
      [trashId, orgId, (who && who.id) || "system:calendar", (who && who.name) || "Steward", eventId, orgId]);
    await db.runTx(c, "DELETE FROM calendar_events WHERE id = ? AND org_id = ?", [eventId, orgId]);
    return trashId;
  });
}

// After Undo put the row back: the booking takes effect again, as it did when it was made.
async function restored(row, who) {
  if (!row || !row.id) return;
  await require("../donors/meetingEffects").applyMeeting(row.id, { actorId: (who && who.id) || "system:calendar", actorName: (who && who.name) || "Steward", starts: false });   // FIX-265: an Undo, so no journey starts
}

module.exports = { trashMeeting, restored };
