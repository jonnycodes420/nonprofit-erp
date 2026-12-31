// server/events/registrationEffects.js · UNDO-1 item 5. A REGISTRATION CONVERTS AN INVITE.
//
// "one registration, one $100 gift, ticket shows 2 of 5 taken, guest shows x2;
// deleting the gift does not fix it." (fleet, 22 Nov)
//
// registerForEvent upserted quantity = old + new, so a person on the list as
// invited (quantity 1, nobody paid) who then bought one ticket held two places.
// Now a row that is only an invite (or a decline or a cancel) is converted:
// registered, with the places bought. A row that is already a registration
// still adds, because that is a second real purchase.
//
// What the registration did to the attendee row is recorded against its gift
// (write_effects, kind attendee_quantity; before = the row as it was, or none
// when the registration made it). Deleting the gift reverses it in the same
// transaction (DELETE /gifts/:id): the invite is back as it was, and a row the
// registration made is cancelled.
"use strict";

const WE = require("../effects/writeEffects");

// The statuses a registration converts rather than adds to.
const CONVERTS_SQL = `COALESCE(event_attendees.status, 'invited') IN ('invited', 'declined', 'cancelled', 'canceled')`;

// FIX-184: a sponsorship pledged is recorded too, against its pledge, so the next one can't make Steward forget it (the row
// keeps one pledge id). Only a gift's record is ever reversed.
async function recordRegistration(db, { orgId, giftId, pledgeId = null, donorId, attendee, wasRow, who }) {
  await WE.record(db, { orgId, kind: "registration", id: giftId || pledgeId, donorId, who: who && who.id ? who : { id: "system:event-registration", name: "Event registration" } },
    { kind: "attendee_quantity", table: "event_attendees", rowId: attendee.id, before: wasRow || null,
      after: { status: attendee.status, quantity: attendee.quantity, ...(giftId ? {} : { pledged_for_event: attendee.event_id }) } });
}

// Inside DELETE /gifts/:id's transaction: the attendee change this gift's registration made goes back.
function reverseForGift(db, orgId, giftId, who) {
  return WE.reverse(db, orgId, { parentKind: "registration", parentId: giftId }, who, { reason: "the registration's gift was deleted" });
}

// FIX-184: what registered these attendee rows (not only the last gift a row names), and which of `ids`, gifts or pledges,
// registered anybody. `pledgedFor` is the event of a pledge's record, null on a gift's; `undone` says the gift was deleted by
// hand and its registration went back with it.
const registeredBy = async (query, orgId, attendeeIds, ids = []) =>
  (await WE.parentsOf({ query }, orgId, "registration", "event_attendees", attendeeIds, ids))
    .map(r => ({ attendeeId: r.row_id, id: r.parent_id, undone: r.undone, pledgedFor: (r.after || {}).pledged_for_event || null }));

// FIX-325: has every place this guest holds had its money given back? One row holds every purchase, so places are counted:
// each registration's record says how many it bought, and a row that was only an invite, a decline or a cancel starts over.
// A gift given back is one marked refunded in full, or one Stripe took away (the row is gone and the refund is on file; a
// gift that is merely missing is not). No record: the gift the row names is asked.
const GIVEN_BACK_SQL = `SELECT x.id FROM unnest(?::text[]) AS x(id)
  WHERE EXISTS (SELECT 1 FROM gifts g WHERE g.org_id=? AND g.id=x.id AND g.refunded_in_full IS TRUE)
     OR (NOT EXISTS (SELECT 1 FROM gifts g WHERE g.org_id=? AND g.id=x.id)
         AND EXISTS (SELECT 1 FROM gift_refund_facts f WHERE f.org_id=? AND f.gift_id=x.id AND f.reversed_at IS NULL))`;
const ONLY_A_PLACE_ON_A_LIST = ["invited", "declined", "cancelled", "canceled"];   // CONVERTS_SQL, read from a record
async function placesGivenBack(query, orgId, row) {
  if (!row.registration_gift_id) return false;
  const recs = await query(
    `SELECT parent_id, before, after FROM write_effects WHERE org_id=? AND parent_kind='registration' AND kind='attendee_quantity'
      AND table_name='event_attendees' AND row_id=? AND undone_at IS NULL ORDER BY created_at, id`, [orgId, row.id]);
  const ids = recs.length ? recs.map(r => r.parent_id) : [row.registration_gift_id];
  const back = new Set((await query(GIVEN_BACK_SQL, [ids, orgId, orgId, orgId])).map(r => r.id));
  if (!recs.length) return back.has(row.registration_gift_id);
  let given = 0;
  for (const r of recs) {
    const fresh = !r.before || ONLY_A_PLACE_ON_A_LIST.includes(r.before.status || "invited");
    if (fresh) given = 0;
    if (back.has(r.parent_id)) given += Number((r.after || {}).quantity || 0) - (fresh ? 0 : Number(r.before.quantity || 0));
  }
  return given > 0 && given >= Number(row.quantity || 0);
}

module.exports = { CONVERTS_SQL, placesGivenBack, registeredBy, recordRegistration, reverseForGift };
