// server/events/pageOpen.js · FIX-192. IS THIS EVENT'S PAGE STILL TAKING PEOPLE?
//
// One answer, for the page and for every door behind it: registering, the waiting list, buying a ticket (from the
// event page, from /give/<org>?event=, and straight at /donate), and a place offered to somebody waiting. A page left
// open in a tab, or a form kept from last week, reaches the same answer as the page drawn now.
//
//   archived  nobody can buy, register, wait or give. The page still opens and says so.
//   over      past its LAST day, on the org's own calendar: no tickets, places or waiting. A gift still goes through.
//
// The webhook never asks. Somebody already on Stripe's page when an event is archived has paid, and keeps their place.
"use strict";
const { orgToday } = require("../../shared/numbers/orgTime");
const CLOSED = "Tickets and registration are closed.";
const HAPPENED = "This event has happened. Thank you to everybody who came.";

// `words` is what a visitor is told: "" while it is open. `closedWords` is the archived sentence whatever the date, for a gift.
async function stateOf(e, today) {
  const { galleryShows } = await import("../../shared/eventPage.js");   // the page's own rule for "it is over"
  const over = galleryShows({ date: e.date, endDate: e.end_date, today }), archived = !!e.archived_at;
  return { over, archived, closed: over || archived, words: over ? HAPPENED : archived ? CLOSED : "", closedWords: CLOSED };
}
// The doors ask it as ctx.eventPageOpen(event), wired in server/boot/steps-4.js with the org's clock.
async function pageOpen(e, orgTz) {
  return stateOf(e, orgToday(await orgTz(e.org_id)));   // ORG_TZ_SEAM_OK
}
module.exports = { stateOf, pageOpen, CLOSED, HAPPENED };
