// server/events/programList.js · FIX-184 item 1. THE PROGRAM LIST KEEPS A DONOR'S WISH.
//
// Staff copy "For the program" into a printed program. The gift form promises "Public pages and donor lists say
// Anonymous" (shared/anonymousWords.js), but the line was written once, at registration, with the name in it.
// Now it is decided each time the list is read, from the gifts, so marking or unmarking one later moves the line.
//
// Whose line says Anonymous:
//   · anybody with an anonymous gift among those that registered them for this event. Not only the gift the row names: a
//     sponsor who then buys a seat has the seat's gift and level on the row, and a merge brings a gift from another row.
//   · anybody with an anonymous payment on a sponsorship of this event they pledged.
//   · anybody whose registration's gift is gone (a full refund or a lost dispute deletes it): what they asked can't be
//     read any more, and a missing answer is never "print the name". A gift staff deleted took its registration back.
// Nothing here is caught: if the gifts can't be read, the list fails rather than print a name.
"use strict";

const { markedAnonymous } = require("../../shared/numbers/anonymousGifts");
const { registeredBy } = require("./registrationEffects");

async function programList(query, { event, orgId, guests }) {
  const lines = guests.filter(g => g.recognition && g.status !== "cancelled");
  if (!lines.length) return [];
  const own = await registeredBy(query, orgId, lines.map(g => g.id));
  // The gifts each line still stands on, which must be on file for the answer to be known.
  const standing = g => [g.registration_gift_id, ...own.filter(r => r.attendeeId === g.id && !r.undone && !r.pledgedFor).map(r => r.id)].filter(Boolean);
  const { known, marked } = await markedAnonymous(query, orgId, { giftIds: [...new Set(lines.flatMap(standing))], donorIds: [...new Set(lines.map(g => g.donor_id).filter(Boolean))] });
  const by = await registeredBy(query, orgId, [], marked.flatMap(x => [x.id, x.pledge_id]).filter(Boolean));
  const registering = new Set(by.filter(r => !r.pledgedFor).map(r => r.id));
  const pledgedHere = new Set(by.filter(r => r.pledgedFor === event.id).map(r => r.id));
  const hides = g => {
    const on = standing(g);
    return on.some(id => !known.has(id)) || marked.some(x => on.includes(x.id) || (x.pledge_id && x.pledge_id === g.sponsor_pledge_id)
      || (x.donor_id === g.donor_id && ((x.event_id === event.id && registering.has(x.id)) || pledgedHere.has(x.pledge_id))));
  };
  const hide = new Set(lines.filter(hides).map(g => g.id));
  if (!hide.size) return lines.map(g => g.recognition);
  const { anonymousLine } = await import("../../shared/eventShape.js");
  const levels = new Map((await query(
    `SELECT a.id, l.kind, l.name, l.recognition FROM event_attendees a JOIN event_levels l ON l.id = a.level_id AND l.org_id = a.org_id
      WHERE a.org_id = ? AND a.event_id = ? AND a.id = ANY(?::text[])`, [orgId, event.id, [...hide]])).map(l => [l.id, l]));
  return lines.map(g => (hide.has(g.id) ? anonymousLine(levels.get(g.id)) : g.recognition));
}

module.exports = { programList };
