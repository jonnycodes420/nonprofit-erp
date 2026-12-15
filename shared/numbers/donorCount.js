// shared/numbers/donorCount.js · NUMBERS-11 item 3 (W-1128-Finance-02). ONE DONOR COUNT FOR A SPAN.
//
// The fleet: "The Annual report says 45 donors for stagewalk FY2026-27 while Year over year says 46 donors
// for the same year." Reproduced by read-only SQL on staging's org_stagewalk: in every fiscal window the
// two differed by one, a person whose only gift in the span was refunded in full. The Annual report counts
// donors through the `givers` source (money.js GIVERS: a gift above $0, not refunded in full, from a
// person not erased); Year over year counted any row above $0 (`amount > 0`), so a refunded gift still
// made its giver a donor there.
//
// A row makes its person a donor when it is a gift above $0 that was not refunded in full (money.js
// GIFT's refund rule; a $0 row, a refund row or a gift netted to $0 makes nobody a donor), and the person
// is not erased. Every report's donor count reads this file: the Annual report and the `givers` source
// through GIVERS, Year over year and its drawer (`yoy-donors`) through GIVER_ROW.
"use strict";

// SQL: gift row `g` makes its person a donor (the span and money rules are the caller's).
// Read when called: money.js requires this file for GIVERS.
const GIVER_ROW = (g = "g") => require("./money").KEPT(g);
// SQL: how many distinct donors a set of rows holds. Needs person alias `d` joined.
const GIVERS = (g = "g", d = "d") => `COUNT(DISTINCT ${g}.donor_id) FILTER (WHERE ${GIVER_ROW(g)} AND ${d}.erased_at IS NULL)`;

const SENTENCE = "A donor is a person with a gift above $0 in the span that was not refunded in full. A $0 row, a refund, or a gift refunded in full makes nobody a donor.";

module.exports = { GIVER_ROW, GIVERS, SENTENCE };
