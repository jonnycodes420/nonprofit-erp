// server/insights/fiveAccount.js · FIX-89 item 5. THE FIVE AND THE WAITING COUNT ACCOUNT FOR EVERYBODY.
//
// Fleet, 24 Dec: Home said "5 to reach this week, with 6 more waiting" for an organization of 12, and the one left out was
// tied for the largest stake. The deck counts people with a next move, and nothing said that somebody had none. So the
// line under the five now says who isn't counted: by name and reason when they are few, as a count when they are many.
//
// Everybody is shared/numbers/everyone.js. A household is one move for all its people, so this counts people, by the ids on
// each move; `persons` on a deck tab (insights.js) counts the ones past the 150 moves a tab carries.
"use strict";
const { everyoneIds, whoAre } = require("../../shared/numbers/everyone");

const n0 = n => Number(n || 0).toLocaleString("en-US");
const plural = (n, one, many) => `${n0(n)} ${n === 1 ? one : many}`;
const NAMED = 3;
const REASON = {
  deceased: "has died", dnc: "is marked do not contact", none: "has no gift on file", check: "has a gift whose amount nobody has confirmed",
  thank: "is waiting for a thank-you", marked: "is marked do not ask for money", marked_home: "has someone in the household marked do not ask for money", wait: "gave for the first time under 90 days ago", asked: "was asked in the last 90 days", due: "has nothing due",
};
const reasonOf = (p, hold) => (p.deceased ? "deceased" : p.do_not_contact ? "dnc" : !Number(p.gift_count) ? "none" : REASON[hold] ? hold : "due");

// parts: { total, five, done, aside, more, rest } in people, always adding up to total. Pure.
function partsOf({ everyone, moveIds, restPersons = 0, five, done, aside, noCall = [] }) {
  const seen = new Set(), take = ids => { let n = 0; for (const id of ids) if (everyone.has(id) && !seen.has(id)) { seen.add(id); n++; } return n; };
  const p = { total: everyone.size, five: take(five), done: take(done), aside: take(aside), more: 0 };
  p.noCall = take(noCall); p.aside += p.noCall;   // the Call List: marked do not call, one kind of aside
  p.more = take(moveIds);
  p.more += Math.min(restPersons, Math.max(0, p.total - seen.size));
  p.rest = p.total - p.five - p.done - p.aside - p.more;
  return { parts: p, left: [...everyone].filter(id => !seen.has(id)) };
}

// The sentence after "N more people have a next move ...": who is set aside, and who has no move. "" when nobody is.
function restWords(parts, named, lead = "Not counted here") {
  const out = [];
  if (parts.aside) out.push(`${plural(parts.aside, "person is", "people are")} set aside for this week.`);
  if (parts.rest && named && named.length === parts.rest) out.push(`${lead}: ${named.map(x => `${x.name} (${REASON[x.reason]})`).join(", ")}.`);
  else if (parts.rest) out.push(`The other ${n0(parts.rest)} of your ${plural(parts.total, "person", "people")} have no next move this week: nothing is due, or they are not to be contacted or asked yet.`);
  return out.join(" ");
}

async function accountFor(query, orgId, { deck, asOf, five, done, aside, noCall }) {
  const tabs = (deck && deck.tabs) || [];
  const everyone = new Set(await everyoneIds(query, orgId));
  const idsOf = t => (t.moves || []).flatMap(m => m.ids || [m.lead]);
  const restPersons = tabs.reduce((n, t) => n + Math.max(0, (Number(t.persons) || 0) - idsOf(t).length), 0);
  const { parts, left } = partsOf({ everyone, moveIds: tabs.flatMap(idsOf), restPersons, five, done, aside, noCall });
  let named = null;
  if (parts.rest && parts.rest <= NAMED && left.length === parts.rest) {
    const [rows, held] = await Promise.all([
      whoAre(query, orgId, left),
      require("../../shared/numbers/mayAsk").holdsFor(query, orgId, left, asOf)]);
    named = rows.map(r => ({ donorId: r.id, name: r.name, reason: reasonOf(r, held.get(r.id)) }));
  }
  return { parts, notCounted: named || [], sentence: restWords(parts, named) };
}

module.exports = { accountFor, partsOf, restWords };
