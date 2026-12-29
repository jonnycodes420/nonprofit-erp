// server/imports/rowFacts.js · FIX-163. "TWO GIFTS" ON A FILE'S ROW WRITES WHAT THE IMPORT WOULD HAVE WRITTEN.
//
// A row that looks like a gift already here is kept as a question (server/connections/sameGiftFile.js), with what it said:
//   { credit, customFields }                                       the column-mapped doors, people by name
//   { tribute, anonymous, facts: { softCredits, pledgeId, match, deposited, auction } }   the spreadsheet reader, people by id
// Answered "Two gifts", the gift is saved and the rest is written here, by the writers the import uses, never a second copy of
// them. A question asked before FIX-163 has none of the new parts, and is answered with what it has.
//
// The answer can come weeks later. So a credited person who was merged since is the record that was kept, one in the Trash is
// credited nothing and not brought back, and a pledge is paid only if it still stands and is still that person's.
"use strict";
const GIFT = require("../core/importedGift");
const { whoNow, wentSince } = require("../core/whoNow");
const { storedCentsOr0 } = require("../money/cents");

// Rows of a mapped file name people. The names of those who went away since the rows were kept (`since`), already looked up; every
// other name is looked up, and made if there is nobody, as the import does (donorByNameOrCreate, whose cache `into` is).
async function namesSince(query, orgId, credits, since, into = new Map()) {
  const now = await wentSince(query, orgId, credits.flatMap(c => [(c.softCredit || {}).name, (c.tribute || {}).name, c.matchEmployer]), since);
  for (const [name, id] of now) for (const kind of ["p", "organisation"]) into.set(`${kind}:${name}`, id);
  return into;
}

// x: query, run, recalcPledgePayment, importGiftExtras. q: the question, row: its candidate. Safe to run again: a press that failed
// partway leaves the question open, and the next one comes back here with the same gift.
async function onQuestion(x, { orgId, q, row, giftId, importId, who }) {
  const { query, run } = x, gift = (await GIFT.giftsNow(query, orgId, [giftId])).get(giftId);
  if (!gift) return;
  if (row.customFields && Object.keys(row.customFields).length) await GIFT.answers(run, orgId, [{ giftId, customFields: row.customFields }]);
  if (row.credit) await x.importGiftExtras(orgId, [{ giftId, g: { credit: row.credit } }], who, await namesSince(query, orgId, [row.credit], q.created_at));
  const f = row.facts || {}, cents = storedCentsOr0(gift.amount);
  // The one row, as the plan writeGiftExtras reads. What it paid already, on a press before this one, is only worked out again.
  const people = await whoNow(query, orgId, (f.softCredits || []).map(c => c.donorId));
  const softCredits = (f.softCredits || []).map(c => ({ giftRowId: "row", personKey: people.get(c.donorId), cents: c.cents, role: c.role })).filter(c => c.personKey && c.personKey !== gift.donor_id);
  const pledgeId = gift.pledge_id || (f.pledgeId && await require("../core/pledgePaid").stands({ query }, orgId, f.pledgeId, gift.donor_id) ? f.pledgeId : null);
  await require("./giftExtrasWrite").writeGiftExtras(x, { orgId, who, giftIdByRow: new Map([["row", giftId]]), pledgeIdByRow: new Map(pledgeId ? [["pledge", pledgeId]] : []),
    personId: new Map([["giver", gift.donor_id], ...softCredits.map(c => [c.personKey, c.personKey])]),
    u: { softCredits, gifts: [{ rowId: "row", kind: "gift", personKey: "giver", cents, extras: { tribute: row.tribute, anonymous: row.anonymous }, pledgeOf: pledgeId ? "pledge" : null, match: f.match && !gift.pledge_id }] } });
  if (f.deposited) await GIFT.deposited(query, orgId, { giftId });
  if (f.auction) await require("../core/auctionPlaced").placeOnce({ query, run }, orgId, { eventId: gift.event_id, importId, who, gift: { giftId, item: f.auction.item, fmvCents: f.auction.fmvCents, cents } });
}

module.exports = { onQuestion, namesSince };
