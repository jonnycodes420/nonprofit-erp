// server/donors/theirView.js · FIX-232. ONE PERSON'S RECORD, AS THE PERSON READING IT MAY SEE IT.
//
// A record can point at other people: the household it is in, whoever gave the gift it is credited for, who a gift is
// credited to, who it honors, the employer that matches it. For staff who see only their own people (server/auth/portfolio.js),
// the record keeps what belongs to it, and a pointer to somebody else's record is left out of the answer itself, not
// only off the screen. For everyone else nothing here changes a thing, and nothing is read.
"use strict";
const PF = require("../auth/portfolio");

const metaOf = i => { try { return (typeof i.metadata === "string" ? JSON.parse(i.metadata || "{}") : i.metadata) || {}; } catch { return {}; } };
const hiddenSet = async (user, orgId, ids) => new Set(await PF.hiddenOf(user, orgId, ids));

// The lines that say somebody joined or left a household, kept only where that household is theirs.
async function lines(user, orgId, rows) {
  if (!PF.isScoped(user)) return rows;
  const of = i => { const m = metaOf(i); return m.via === "household" ? m.household_id || null : null; };
  const named = rows.map(of);
  const theirs = await PF.ownHouseholds(user, orgId, named);
  return rows.filter((i, n) => !named[n] || theirs.has(named[n]));
}

// Credits on this person for gifts other people gave. `real` is the giver's own id, for the check, and never leaves here.
async function credits(user, orgId, rows) {
  const hid = PF.isScoped(user) ? await hiddenSet(user, orgId, rows.map(r => r.real)) : new Set();
  return rows.map(({ real, ...r }) => (hid.has(real) ? { ...r, giver_id: null, giver_name: null, gift_cents: null, kept_cents: null, gift_id: null, anonymous: false } : r));
}

// Gifts given in this person's honor or memory. The row's id is the gift's, so it goes with the rest.
async function honors(user, orgId, rows) {
  if (!PF.isScoped(user)) return rows;
  const hid = await hiddenSet(user, orgId, rows.map(r => r.giver_id));
  return rows.map((r, n) => (hid.has(r.giver_id) ? { id: `honor${n + 1}`, amount_cents: null, date: r.date, tribute_type: r.tribute_type, giver_id: null, giver_name: null, anonymous: false } : r));
}

// Their own gifts: who each is credited to, honors and is matched by. The name typed on a tribute stays: it is the gift's own words.
async function gifts(user, orgId, rows) {
  if (!PF.isScoped(user)) return rows;
  const to = g => (Array.isArray(g.soft_credit_to) ? g.soft_credit_to : []);
  const hid = await hiddenSet(user, orgId, rows.flatMap(g => [g.tribute_donor_id, g.match_employer_id, ...to(g).map(c => c.donorId)]).filter(Boolean));
  if (!hid.size) return rows;
  return rows.map(g => ({ ...g, soft_credit_to: to(g).filter(c => !hid.has(c.donorId)),
    ...(hid.has(g.tribute_donor_id) ? { tribute_donor_id: null } : {}),
    ...(hid.has(g.match_employer_id) ? { match_employer_id: null, match_pledge_id: null } : {}) }));
}

module.exports = { lines, credits, honors, gifts, hiddenSet };
