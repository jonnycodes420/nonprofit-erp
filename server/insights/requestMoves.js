// server/insights/requestMoves.js · FIX-85. THE MOVES HOME MAKES AT THE REQUEST, FOR ONE PERSON OR TWENTY.
//
// Drift's people and an event's guests who came and didn't give are put on the deck when Home asks for it (insights.js
// withDrift, withEventGuests), because both are read live. The profile and its Next line read only the stored answer, so
// Home said "Drifting: ask them" while their own profile said nothing was due. Both read these now, made by the same two
// functions, so a person has one next step wherever it is said.
"use strict";
const { lazy } = require("../shared/lazy");   // FIX-304: each is looked up once, when it is first needed
const insights = lazy(() => require("./insights"));
const orgFacts = lazy(() => require("../orgs/orgFacts"));
const share = lazy(() => require("../boot/share"));
const personHas = lazy(() => require("../core/personHas"));
const { addDays } = require("../../shared/numbers/orgTime");
const CH = require("./channel");

// Drift's rows with the ask the one rule gives that person (shared/numbers/ask.js with nextMove.js's floor), as the profile
// says it. A drifting donor was asked "their usual gift" by a rule of its own, below their last twelve months at times.
async function withAsks(query, orgId, rows, today) {
  const ids = [...new Set((rows || []).map(r => r && r.donorId).filter(Boolean))];
  if (!ids.length) return rows || [];
  const I = insights();
  await I.ready;
  const from = await require("../../shared/numbers/askRows").askRows(query, orgId, ids, today);
  return rows.map(r => ({ ...r, ask: I.oneAsk(from.get(r.donorId)) }));
}

const goneFor = (query, orgId, kind, asOf) => orgFacts().rows(orgId, ["insight_outcomes"], `SELECT DISTINCT ON (item_key) item_key, state, until::text AS until FROM insight_outcomes WHERE org_id=? AND kind=? ORDER BY item_key, created_at DESC`, [orgId, kind], query)
  .then(rows => new Set(rows.filter(o => o.state !== "snoozed" || (o.until && o.until > asOf)).map(o => o.item_key)));

// donorId -> { kind, title, item, why } as nextMoveFor gives one, for the ids with a move of either kind today.
// `drift` (a map of assessments) and `events` when the caller has the org's already (suggestCheck.js).
async function requestMoves(query, orgId, ids, asOf, { drift = null, events = null } = {}) {
  const want = [...new Set((ids || []).filter(Boolean))], out = new Map();
  if (!want.length) return out;
  const I = insights(), driftFor = drift ? null : share().ctx.computeDriftForDonors;
  // FIX-96: the list is found by the person or by their household, so somebody in a household is always asked about
  const HAS = personHas();
  const noEvents = !events && await HAS.none("programs.guests", orgId, want) && !((await HAS.row(orgId, want[0])) || {}).household_id;
  const guests = () => noEvents ? [] : events || require("../../shared/numbers/events").eventFigures(query, orgId, { guests: want, from: addDays(asOf, -I.CAME_DAYS), to: asOf, asOf });
  const [map, evs, goneDrift, goneCame] = await Promise.all([drift || (driftFor ? driftFor(orgId, { donorIds: want, store: false }).then(r => r.map) : new Map()), guests(), goneFor(query, orgId, "drift", asOf), goneFor(query, orgId, "came_no_gift", asOf)]);
  const rows = await withAsks(query, orgId, want.map(id => map.get(id)).filter(a => a && a.state === "drifting" && !a.handled), asOf);
  let deck = { tabs: ["keep", "grow"].map(key => ({ key, moves: [], count: 0, cents: 0 })), open: "keep" };
  deck = I.withEventGuests(deck, evs, { asOf, gone: goneCame, cap: Infinity });
  deck = I.withDrift(deck, rows, { asOf, gone: goneDrift, cap: Infinity });
  const mine = deck.tabs.flatMap(t => t.moves).filter(m => m.ids.some(id => want.includes(id)));
  const people = await CH.waysFor(query, orgId, mine.flatMap(m => m.ids));
  for (const m of mine) {
    I.fitMove(m, CH.waysOf(m.ids.map(id => people.get(id))));
    for (const id of m.ids) if (want.includes(id) && !out.has(id)) out.set(id, { kind: m.kind, title: m.group.title, why: m.why,
      item: { key: m.itemKey, name: m.name, ids: m.ids, lead: m.lead, cents: m.cents, what: m.what, facts: m.facts, how: { who: m.who || "You", channel: m.channel, when: { words: m.when, from: m.whenFrom }, say: m.say, ask: m.ask } } });
  }
  return out;
}

module.exports = { requestMoves, withAsks };
