// shared/numbers/onePerson.js · FIX-67 item 3. WHICH RECORDS ARE ONE PERSON ON A LIST OF PEOPLE.
//
// TRUST-3 item 3 made This week's five pick people: records that share an email are one person (an import that made
// four copies of one donor is one slot, not four). The Thread, "one open next step per person", still grouped by the
// record, so Jarvis saw Ledger Recheck One on two lines (17-18 Dec). Both lists read this now: a record with an email
// is the person at that email (case and spaces ignored); a record with none is itself. Nothing is merged: each record
// keeps its steps, and the person's other records ride inside their one line. Merging them stays in Data health.
"use strict";

const emailKey = email => String(email || "").trim().toLowerCase();
// The same key, in SQL (FIX-132). A change to one is a change to both.
const EMAIL_KEY_SQL = col => `LOWER(TRIM(COALESCE(${col}, '')))`;
// The key of the person record `id` is, given its email.
const personKey = (id, email) => (emailKey(email) ? "email:" + emailKey(email) : "id:" + id);

module.exports = { personKey, emailKey, EMAIL_KEY_SQL };
