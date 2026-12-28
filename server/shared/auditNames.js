// server/shared/auditNames.js · FIX-121 item 3. THE AUDIT LOG HAS ONE NAME FOR EACH KIND OF THING.
//
// The filter offered "campaign" (4 rows) and "campaigns" (1): an edit is named by its route, and a removal was named
// by its table (routes/removal.js logged K.table), so half of a thing's history sat under each. One list, read by
// the removal routes when a row is written, and by the log's type column, its filter and the filter's choices
// (auditLog.js, server/org/integrations.js, and the CSV through auditQuery) for the rows already there, which can't
// be rewritten.
//
//   KIND_NAME   each removable kind (server/removal/) → the name every other route logs for it
//   OLD_NAME    a name an older row carries → the name it means now
//
// TWO DIFFERENT THINGS NEVER JOIN. An auction item and its winner share a table: a row that says which it is (its
// label, or the winner route in its path) is told apart, and one that doesn't stays "auction item". Ticket types and
// sponsorship levels are both "event level" on every other route, so that broader name is theirs. A volunteer role
// and an ask were both "opportunity"; a role's rows are known by their path or table, and read "volunteer role".
"use strict";

const KIND_NAME = {
  ticket_type: "event level", sponsor_level: "event level",
  guest: "attendee", waitlist: "waitlist", table: "table",
  auction_item: "auction item", auction_winner: "winner",
  p2p_page: "peer fundraiser", p2p_team: "p2p team",
  membership_level: "membership level",
  volunteer_role: "volunteer role", shift: "slot", volunteer_signup: "signup", volunteer_hours: "volunteer shift",
  group: "group", saved_block: "email saved block", saved_report: "saved report",
  fund: "fund", campaign: "campaign", tag: "tag",
  giving_page: "giving page", volunteer_page: "giving page",
  grant: "grant", transaction: "transaction", opportunity: "opportunity", program: "program", journey: "journey",
};

// Written with spaces: the reader turns "_" into a space first ("fin_funds" and "fin funds" are one).
const OLD_NAME = {
  // the tables a removal was logged by
  "event levels": "event level", "event attendees": "attendee", "event waitlist": "waitlist", "event tables": "table",
  "auction items": "auction item", "peer fundraisers": "peer fundraiser", "p2p teams": "p2p team",
  "membership levels": "membership level", "volunteer opportunities": "volunteer role", "volunteer slots": "slot",
  "volunteer signups": "signup", "volunteer shifts": "volunteer shift", "audiences": "group",
  "email saved blocks": "email saved block", "saved reports": "saved report", "fin funds": "fund",
  "campaigns": "campaign", "org tags": "tag", "giving pages": "giving page", "grants": "grant",
  "fin transactions": "transaction", "opportunities": "opportunity", "programs": "program",
  "cultivation templates": "journey",
  // the kinds an Undo was logged by, where the kind is not the name
  "ticket type": "event level", "sponsor level": "event level", "guest": "attendee", "auction winner": "winner",
  "p2p page": "peer fundraiser", "shift": "slot", "volunteer signup": "signup", "volunteer hours": "volunteer shift",
  "saved block": "email saved block", "volunteer page": "giving page",
  // two other routes over the same table as the one named
  "auctions": "auction", "audience": "group", "cultivation template": "journey",
};

const spaced = t => String(t == null ? "" : t).replace(/_/g, " ").trim();
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k) ? o[k] : null;
const nameForKind = kind => own(KIND_NAME, kind) || spaced(kind);
const nameNow = type => own(OLD_NAME, spaced(type)) || spaced(type);   // a filter's choice, or an old link's

// The same reading in SQL, over fin_audit_log's own columns. `path` is the request path with no query string.
// Fixed text only: nothing a person typed reaches it.
const lit = s => `'${String(s).replace(/'/g, "''")}'`;
const NAME_NOW_SQL = path => `(CASE
    WHEN REPLACE(entity_type, '_', ' ') = 'auction items' AND (entity_label LIKE 'Winner: %' OR ${path} LIKE '%/winner') THEN 'winner'
    WHEN entity_type = 'opportunity' AND ${path} LIKE '/volunteer-hub/opportunities%' THEN 'volunteer role'
    ELSE COALESCE((${lit(JSON.stringify(OLD_NAME))}::jsonb) ->> REPLACE(entity_type, '_', ' '), entity_type) END)`;

module.exports = { KIND_NAME, OLD_NAME, nameForKind, nameNow, NAME_NOW_SQL };
