// server/donors/giftPutBackOn.js · FIX-249. A DELETED GIFT GOES BACK TO WHOEVER ITS PERSON IS NOW.
//
// The kept copy names the people of the day it was deleted. One of them may have been merged into another record since.
//   hold(...)     everybody the copy names, followed through the merges that still stand, held before the gift is (as a merge does)
//   rewrite(...)  the copy, about the people and the campaign as they are now
//   joined(...)   once it is back, the rows join those merges, so undoing one takes them back to their own person
"use strict";
const MANY = require("./manyGifts"), MERGES = require("../shared/followMerges"), ROWS = require("../dataHealth/mergeGiftRows"), CAMPAIGN = require("../core/campaignName");

const credits = s => (s.cascade || []).filter(c => c.table === "gift_soft_credits").flatMap(c => c.rows);
const named = s => [s.gift.donor_id, s.gift.tribute_donor_id, s.gift.match_employer_id, ...credits(s).map(r => r.donor_id)].filter(Boolean);

// -> { now: Map id -> the one kept, people: Map id -> person }
// `read`: the copy as it is now. The Undo of a merge corrects it while it holds the same people, so it is read again once we do.
async function hold(db, orgId, read) {
  const people = new Map();
  let ids = named(await read()), now = await MANY.keptPeople(db.query, orgId, ids);
  for (let turn = 0; ids.length && turn < 5; turn++) {
    for (const d of await MANY.holdPeople(db.query, orgId, [...ids, ...now.values()])) people.set(d.id, d);
    const next = named(await read()), again = await MANY.keptPeople(db.query, orgId, next), same = next.every(id => people.has(id) && again.get(id) === now.get(id));
    ids = next; now = again;
    if (same) break;
  }
  return { now, people };
}

// Changes `s` in place. -> what joined() needs.
async function rewrite(db, orgId, s, now) {
  const from = s.gift.donor_id, to = now.get(from) || from, moves = [], aside = [];
  if (to !== from) {
    for (const r of [s.gift, ...(s.ledger || []), ...(s.timeline || []), ...(s.cascade || []).filter(c => c.table !== "gift_soft_credits").flatMap(c => c.rows)])
      if (r.donor_id === from) r.donor_id = to;
    moves.push(["gifts", s.gift.id, "donor_id", from]);
  }
  for (const col of ["tribute_donor_id", "match_employer_id"]) {
    const was = s.gift[col], is = was && now.get(was);
    if (is && is !== was) { s.gift[col] = is; moves.push(["gifts", s.gift.id, col, was]); }
  }
  // Nobody is credited on their own gift: that credit is set aside, as a merge does.
  for (const c of s.cascade || []) if (c.table === "gift_soft_credits") c.rows = c.rows.filter(r => {
    const was = r.donor_id, is = now.get(was) || was;
    if (is === to && (was !== is || to !== from)) { aside.push({ a: from, b: was, row: { ...r } }); return false; }
    if (is !== was) { r.donor_id = is; moves.push(["gift_soft_credits", r.id, "donor_id", was]); }
    return true;
  });
  const camp = s.gift.campaign_id, at = camp ? (await MERGES.follow(db.query, orgId, MERGES.CAMPAIGN, [camp])).get(String(camp)) : null;
  if (at && at !== camp) {
    const [c] = await db.query(`SELECT ${CAMPAIGN.nameSql("g")} AS name FROM (SELECT ?::text AS campaign_id, ?::text AS org_id) g`, [at, orgId]);
    if (c && c.name) { s.gift.campaign_id = at; s.gift.campaign = c.name; }
  }
  return { moves, aside, camp: at !== camp ? camp : null, to, moved: to !== from };
}

async function joined(db, orgId, giftId, r) {
  for (const [table, id, column, was] of r.moves) await ROWS.join(db.query, db.run, orgId, was, table, id, column);
  for (const x of r.aside) await ROWS.setAside(db.query, db.run, orgId, x.a, x.b, { table: "gift_soft_credits", why: "would soft-credit the person on their own gift", row: x.row });
  if (r.camp) await MERGES.join(db.query, db.run, orgId, MERGES.CAMPAIGN, "gifts", [[giftId, r.camp]]);
}

module.exports = { hold, rewrite, joined };
