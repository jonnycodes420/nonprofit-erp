// server/receipts/statementPlan.js · YEAREND-1. WHO GETS A STATEMENT, WHAT IS ON IT, AND WHO DOESN'T AND WHY.
//
// One read of the year's gifts, and one answer for every door: the readiness card, the preview, the run, its review,
// the profile's own statement and a reissue. A year is the calendar year, always, whatever the org's fiscal year is.
//
// A STATEMENT IS FOR  a person with money given in the year after refunds (statementTotals.js, net above $0), or a
//   household when its members share one mailing address and at least two of them are such people: one statement,
//   each giver named, addressed to the primary member.
// LEFT OUT, each with its reason (REASONS): erased (counted, never named), marked deceased (a family's statement is
//   made from the profile), the holding record for gifts that came with no name, refunded in full, or nothing but
//   credits, lost disputes or samples. And one who gave property nobody described waits until it is (YEAREND-1b): a
//   statement describes property and never values it, as a receipt does. People in Trash are in no list and no total, as everywhere.
// A gift marked anonymous by someone on file is on their own statement: it is a private paper to the giver.
// A gift dated later this year (scheduled) is on the statement, since it is a gift of that year, and the statement
//   can't go out before its day (`holdUntil`).
"use strict";
const { statementLines, offStatement } = require("./statementTotals");
const { toCents } = require("../money/cents");
const AM = require("../donors/addressMark");
const { canPrint } = require("../shared/pdfDoc");
const { add, yearGifts, refundParents } = require("../../shared/numbers/statementYear");

const cents = v => toCents(String(v ?? "0")) ?? 0;
const day = d => (d ? String(d).slice(0, 10) : "");

const isGift = l => l.kind === "gift" || l.kind === "property";

const PERSON_COLS = `d.id, d.name, d.email, d.kind, d.deceased, d.household_id, d.address, d.address2, d.city, d.state, d.zip, d.address_unmailable, d.updated_at, d.erased_at, d.deleted_at`;

// The one reason a person gets no statement, or null.
function personReason(d) {
  if (d.erased_at) return "erased";
  if (d.deleted_at) return "trash";
  if (String(d.kind || "") === "anonymous") return "no_name";
  if (d.deceased === true) return "deceased";
  return null;
}
// They gave this year and it came to nothing or less (FIX-211): was it these gifts that went back, or earlier ones? A
// refund tied to no gift (a file's) is taken for this year's only when it is exactly what was left of them.
function backReason(money) {
  const gave = money.filter(g => cents(g.amount) > 0), ids = new Set(gave.map(g => g.id)), refunds = money.filter(g => cents(g.amount) < 0);
  const back = pick => add(refunds, r => (pick(r) ? -cents(r.amount) : 0));
  const left = add(gave, g => Math.max(0, cents(g.amount) - back(r => r.refund_of === g.id)));
  const earlier = back(r => r.refund_of && !ids.has(r.refund_of)), loose = back(r => !r.refund_of);
  if (left === 0 || (left === loose && !earlier)) return "refunded";
  return earlier > add(gave, g => cents(g.amount)) ? "refunds_over" : "refunds_rest";
}
// Why nothing is left to state for someone who could have had one.
function emptyReason(gifts, refunded) {
  const parentOff = g => g.refund_of && refunded.get(g.refund_of) && offStatement(refunded.get(g.refund_of).gift);   // no line either (statementTotals.js)
  const money = gifts.filter(g => cents(g.amount) !== 0 && !offStatement(g) && !parentOff(g));
  if (money.some(g => cents(g.amount) < 0) && !money.some(g => cents(g.amount) > 0)) return "refunds_only";
  if (money.length) return backReason(money);
  // FIX-207: only what the bank took this year of an earlier year's gift is a refund of that gift, and not their only gift.
  const own = new Set(gifts.map(offStatement).filter(Boolean)), why = own.size ? own : new Set(gifts.map(parentOff).filter(Boolean));
  if (!own.size && why.has("lost_dispute")) return "refunds_only";
  if (why.has("lost_dispute")) return "lost_dispute";
  if (why.has("credit")) return "credits_only";
  return why.has("sample") ? "sample" : "zero";
}

const REASONS = {
  erased: "Erased. Their gifts are kept as anonymous gifts on Finance's erased line, in no total, and no statement can be made for them.",
  trash: "In Trash. Nothing of theirs counts until they are brought back.",
  no_name: "Gifts that came with no name, so there is nobody to send one to.",
  deceased: "Marked deceased. If the family asks for one, make it from their profile.",
  refunded: "Everything they gave this year was refunded, so nothing is left to state.",
  refunds_only: "Only a refund of an earlier year's gift this year, so nothing was given to state.",
  refunds_over: "Refunds of earlier gifts came to more than they gave this year, so nothing is left to state.",
  refunds_rest: "Refunds this year came to as much as they gave or more, so nothing is left to state.",
  lost_dispute: "Their only gift was lost to a card dispute, so the money went back.",
  credits_only: "Only soft or matching credits. Those are recognition, not money they gave.",
  sample: "Only sample gifts, which are not real.",
  no_description: "Gave property with no description, and a statement says what it was, never its value. Add a Description of property to the gift, then make the statements again.",
  no_letters: "Steward can't print the letters in this name yet, so a run leaves them out. Make theirs from their profile: it prints their email address where the name goes, or says you have the name on file. Or put the spelling you use on mail in the name on their record.",
  no_letters_address: "Steward can't print the letters in this address yet, so a run leaves them out. Make theirs from their profile: it prints their name and leaves the address off. Or put the address on their record the way you write it on mail.",
  no_letters_property: "Gave property described in letters Steward can't print yet, and a statement says what it was. Change the Description of property on the gift to letters it can print, then make the statements again.",
  on_household: "Already on their household's statement, with somebody whose name or address Steward can't print yet. A run leaves that statement as it is. If their gifts change, make the household's again from a member's profile.",
  zero: "Only $0 gifts, so there is nothing to state.",
};

// FIX-312: what of theirs the paper can't spell.
const ADDRESS = ["address", "address2", "city", "state", "zip"];
function unprinted(d) {
  if (!canPrint(d.name)) return "no_letters";
  return ADDRESS.every(k => canPrint(d[k])) ? null : "no_letters_address";
}

// One address for the household: every member (who can get one) has the same street, city, state and zip.
const addrKey = m => [m.address, m.address2, m.city, m.state, m.zip].map(x => String(x || "").trim().toLowerCase().replace(/\s+/g, " ")).join("|");
const hasStreet = m => !!String(m.address || "").trim();
const canMail = m => hasStreet(m) && !!(String(m.city || "").trim() || String(m.zip || "").trim());
const emailOf = m => (String(m.email || "").trim() || null);

// People (PERSON_COLS rows) + their gifts -> { entries, leftOut }. Pure. `households` is Map id -> { id, name, primary_donor_id }.
// `combine` false keeps everyone on their own (a statement asked for from one person's profile).
// `hand` is a statement somebody asked for by name: a run leaves out a name the paper can't spell (FIX-312), and one made by
// hand still gets made, with their email address where the name goes (receiptDraw.js).
// `held` (heldBy) is who a run leaves on the household's statement they are on already, and their households.
function assemble({ people, gifts, refunded, households, today, combine = true, hand = false, held = null }) {
  const byPerson = new Map();
  for (const g of gifts) { if (!byPerson.has(g.donor_id)) byPerson.set(g.donor_id, []); byPerson.get(g.donor_id).push(g); }
  const leftOut = [], able = [], stays = held || { people: new Map(), houses: new Set() };
  for (const d of people) {
    const mine = byPerson.get(d.id) || [];
    if (!mine.length) continue;
    const why = personReason(d);
    const ST = statementLines(mine, { year: true, refunded });
    const property = new Set(ST.propertyIds);   // what is left out is money in the books, property at the value on file
    const out = r => leftOut.push({ donorId: d.id, name: r === "erased" ? null : d.name, reason: r, trashed: !!d.deleted_at, cents: ST.totalCents + add(mine, g => (property.has(g.id) ? cents(g.amount) : 0)), gifts: ST.lines.filter(isGift).length });
    if (why) { out(why); continue; }
    if (ST.lines.some(l => l.kind === "property" && !l.description)) { out(ST.lines.some(l => l.kind === "property" && !l.description && !l.unprinted) ? "no_description" : "no_letters_property"); continue; }
    if (!(ST.totalCents > 0) && !ST.lines.some(l => l.kind === "property")) { out(emptyReason(mine, refunded)); continue; }
    if (stays.people.has(d.id)) { out("on_household"); continue; }
    const letters = hand ? null : unprinted(d);
    if (letters) { out(letters); continue; }
    able.push({ d, ST, gifts: mine });
  }
  const groups = new Map();
  if (combine) for (const p of able) if (p.d.household_id && households.has(p.d.household_id) && !stays.houses.has(p.d.household_id)) {
    if (!groups.has(p.d.household_id)) groups.set(p.d.household_id, []);
    groups.get(p.d.household_id).push(p);
  }
  const entries = [], done = new Set();
  for (const p of able) {
    if (done.has(p.d.id)) continue;
    const g = (p.d.household_id && groups.get(p.d.household_id)) || [];
    // FIX-312: a household whose own name can't be printed gets each member's own statement instead of one with a gap in it.
    if (g.length > 1 && (hand || canPrint(households.get(p.d.household_id).name)) && g.every(x => hasStreet(x.d)) && new Set(g.map(x => addrKey(x.d))).size === 1) {
      const hh = households.get(p.d.household_id);
      g.sort((a, b) => (b.d.id === hh.primary_donor_id) - (a.d.id === hh.primary_donor_id) || String(a.d.name).localeCompare(String(b.d.name)) || String(a.d.id).localeCompare(String(b.d.id)));
      g.forEach(x => done.add(x.d.id));
      entries.push(entryOf(g, hh, today));
    } else { done.add(p.d.id); entries.push(entryOf([p], null, today)); }
  }
  entries.sort((a, b) => b.totalCents - a.totalCents || String(a.name).localeCompare(String(b.name)) || a.key.localeCompare(b.key));
  return { entries, leftOut };
}

// One statement: who it is for, where it goes, its lines and its totals.
function entryOf(group, hh, today) {
  const lines = [];
  for (const p of group) for (const l of p.ST.lines) lines.push(hh ? { ...l, giver: p.d.name, giverId: p.d.id } : l);
  const last = lines.reduce((m, l) => (day(l.date) > m ? day(l.date) : m), "");
  const to = group.find(p => !p.d.died && emailOf(p.d));
  const post = group.find(p => canMail(p.d)), back = !!post && group.some(p => AM.held(p.d));   // FIX-183: one paper goes to one address, so one mark holds it
  const allGifts = group.flatMap(p => p.gifts);
  return {
    key: hh ? `h:${hh.id}` : `d:${group[0].d.id}`, type: hh ? "household_year_end" : "year_end",
    household: hh ? { id: hh.id, name: hh.name, primaryId: hh.primary_donor_id || null } : null,
    donorId: hh && group.some(p => p.d.id === hh.primary_donor_id) ? hh.primary_donor_id : group[0].d.id,
    name: hh ? hh.name : group[0].d.name,
    people: group.map(p => ({ id: p.d.id, name: p.d.name, totalCents: p.ST.totalCents, deductibleCents: p.ST.deductibleCents, gifts: p.ST.lines.filter(isGift).length, property: p.ST.lines.filter(l => l.kind === "property").length })),
    emailTo: to ? { donorId: to.d.id, name: to.d.name, email: emailOf(to.d) } : null,
    mailable: !!post && !back, returned: back,   // `returned`: mail came back from it. It is made like any other; only the paper is held
    lines, totalCents: add(lines, l => l.amountCents), deductibleCents: add(lines, l => l.deductibleCents),
    giftCount: lines.filter(isGift).length,
    holdUntil: today && last > today ? last : null,
    property: lines.filter(l => l.kind === "property").length, propertyIds: group.flatMap(p => p.ST.propertyIds),
    // a gift names its campaign by id, or (an older one) by the campaign's name
    campaigns: [...new Set(allGifts.filter(g => cents(g.amount) > 0 && !offStatement(g)).map(g => g.campaign_id || (g.campaign ? `name:${String(g.campaign).trim().toLowerCase()}` : null)).filter(Boolean))],
  };
}

async function householdsOf(query, orgId, people) {
  const ids = [...new Set(people.map(p => p.household_id).filter(Boolean))];
  if (!ids.length) return new Map();
  return new Map((await query(`SELECT id, name, primary_donor_id FROM households WHERE org_id = ? AND id = ANY(?::text[])`, [orgId, ids])).map(h => [h.id, h]));
}

// FIX-312: a household's standing statement (made by hand, or before a name changed) with somebody on it a run can't print.
// A statement of their own for the others would take its place and leave that person on none, so everyone on it stays on it.
// { people: Map id -> the household it is for, houses } or null.
async function heldBy(query, orgId, year, ids) {
  if (!ids.length) return null;
  const F = require("./statementFacts").FACTS("r");
  const rows = await query(`SELECT r.household_id, ${F} -> 'memberIds' AS ids FROM receipts r WHERE r.org_id = ? AND r.tax_year = ? AND r.type = 'household_year_end' AND r.voided_at IS NULL
      AND jsonb_exists_any(${F} -> 'memberIds', ?::text[])`, [orgId, year, ids]);
  return rows.length ? { people: new Map(rows.flatMap(r => r.ids.map(id => [id, r.household_id]))), houses: new Set(rows.map(r => r.household_id)) } : null;
}
// Would this run's statement for `on` (ids) take the place of a household's that somebody else still needs? `papers` is who is on each.
async function stillNeeded(query, orgId, year, papers, on, today) {
  const rest = [...new Set(papers.flatMap(ids => ids || []))].filter(id => !on.includes(id));
  if (!rest.length) return false;
  for (const id of rest) {
    const p = await planPerson(query, orgId, id, year, { today });
    if (p.entry && !personReason(p.person) && unprinted(p.person)) return true;
  }
  return false;
}

// The filters choose WHO; a statement always covers the person's whole year. { campaign, group, overCents }
async function filterIds(query, orgId, filter) {
  if (filter && filter.campaign) {
    const [c] = await query("SELECT id, name FROM campaigns WHERE id = ? AND org_id = ?", [filter.campaign, orgId]);
    if (!c) throw Object.assign(new Error("campaign_not_found"), { status: 404, sentence: "That campaign is not here any more. Pick another, or run it for everyone." });
    filter.campaignName = `name:${String(c.name || "").trim().toLowerCase()}`;
  }
  if (!filter || !filter.group) return null;
  const GR = require("../groups/groups");
  const g = await GR.groupById(orgId, filter.group);
  if (!g) throw Object.assign(new Error("group_not_found"), { status: 404, sentence: "That group is not here any more. Pick another, or run it for everyone." });
  return new Set(await GR.memberIds(orgId, g));
}
function chosen(entries, filter, ids) {
  if (!filter) return entries;
  return entries.filter(e => (!filter.campaign || e.campaigns.includes(filter.campaign) || e.campaigns.includes(filter.campaignName)) && (!ids || e.people.some(p => ids.has(p.id)))
    && (!(filter.overCents > 0) || e.totalCents > filter.overCents));
}

// The whole org's plan for a year. `entries` are the statements to make; `all` every statement the year could have.
async function planYear(query, orgId, year, { today, filter = null } = {}) {
  const gifts = await yearGifts(query, orgId, year);
  const ids = [...new Set(gifts.map(g => g.donor_id).filter(Boolean))];
  const people = ids.length ? await query(`SELECT ${PERSON_COLS} FROM donors d WHERE d.org_id = ? AND d.id = ANY(?::text[])`, [orgId, ids]) : [];
  const refunded = await refundParents(query, orgId, year, gifts);
  const households = await householdsOf(query, orgId, people);
  let { entries: all, leftOut } = assemble({ people, gifts, refunded, households, today });
  const held = await heldBy(query, orgId, year, leftOut.filter(x => x.reason === "no_letters" || x.reason === "no_letters_address").map(x => x.donorId));
  if (held) ({ entries: all, leftOut } = assemble({ people, gifts, refunded, households, today, held }));
  for (const x of leftOut) if (x.reason === "on_household") x.householdId = held.people.get(x.donorId);
  const entries = chosen(all, filter, await filterIds(query, orgId, filter));
  // YEAREND-2: someone erased who is in Trash too is in no list and no total, as everyone in Trash is. `leftOutAll` still
  // has them, so a run knows why a paper of theirs stands.
  return { year, gifts, people, refunded, households, all, entries, leftOut: leftOut.filter(x => !x.trashed), leftOutAll: leftOut, notChosen: all.length - entries.length };
}

// Asked for by hand, for a family: someone who has died is on it, and it is never addressed to them by email.
const byHand = d => (d.deceased === true ? { ...d, deceased: false, died: true } : d);

// One person's own statement for a year, read now. { entry } or { reason, sentence }.
async function planPerson(query, orgId, donorId, year, { today } = {}) {
  const [d] = await query(`SELECT ${PERSON_COLS} FROM donors d WHERE d.org_id = ? AND d.id = ?`, [orgId, donorId]);
  if (!d) return { reason: "not_found", sentence: "That person is not on file." };
  // A deceased person's statement is made by hand, for the family; nothing can be emailed (donorMailDecision).
  const block = personReason(d);
  if (block && block !== "deceased") return { reason: block, sentence: REASONS[block], person: d };
  const gifts = await yearGifts(query, orgId, year, [donorId]);
  if (!gifts.length) return { reason: "no_gifts", sentence: `No gifts found for ${year}.`, person: d };
  return personEntry(d, { gifts, refunded: await refundParents(query, orgId, year, gifts), today });
}
// The same from rows already read (statementOutOfDate.js asks it of a whole year's papers): `gifts` are this person's.
function personEntry(d, { gifts, refunded, today }) {
  const r = assemble({ people: [byHand(d)], gifts, refunded, households: new Map(), today, combine: false, hand: true });
  if (r.entries.length) return { entry: r.entries[0], person: d };
  const reason = r.leftOut.length ? r.leftOut[0].reason : "no_gifts";
  return { reason, sentence: REASONS[reason], person: d };
}

// One household's statement for a year. Members erased, in Trash or with nothing to state are not on it.
// `asked`: made from the household's own button, so it doesn't wait for a shared address or a second giver, and it has
// a member who died: the household files for the year they gave in. A run leaves them out, and says so.
async function planHousehold(query, orgId, householdId, year, { today, asked = false } = {}) {
  const [hh] = await query("SELECT id, name, primary_donor_id FROM households WHERE id = ? AND org_id = ?", [householdId, orgId]);
  if (!hh) return { reason: "not_found", sentence: "That household is not on file." };
  const found = await query(`SELECT ${PERSON_COLS} FROM donors d WHERE d.org_id = ? AND d.household_id = ?`, [orgId, householdId]);
  const gifts = found.length ? await yearGifts(query, orgId, year, found.map(p => p.id)) : [];
  return householdEntry(hh, { found, gifts, refunded: await refundParents(query, orgId, year, gifts), today, asked, year });
}
// Who has gifts or refunds in the year and isn't on the household's statement, the primary first, each with why (FIX-211).
// For staff, never the paper. Nobody erased or in Trash is named, as in every list.
const notOnIt = (hh, leftOut) => leftOut.filter(x => x.name && !x.trashed && x.reason !== "erased")
  .sort((a, b) => (b.donorId === hh.primary_donor_id) - (a.donorId === hh.primary_donor_id) || String(a.name).localeCompare(String(b.name)) || String(a.donorId).localeCompare(String(b.donorId)))
  .map(x => ({ id: x.donorId, name: x.name, reason: x.reason, why: REASONS[x.reason], sentence: `${x.name} isn't on it. ${REASONS[x.reason]}` }));
// The same from rows already read: `found` are its members, `gifts` theirs.
function householdEntry(hh, { found, gifts, refunded, today, asked = false, year }) {
  const people = asked ? found.map(byHand) : found;
  const r = assemble({ people, gifts, refunded, households: new Map([[hh.id, hh]]), today, hand: asked });
  const bare = asked && r.leftOut.find(x => x.reason === "no_description" || x.reason === "no_letters_property");   // asked for by hand: nobody is dropped from it in silence
  if (bare) return { reason: bare.reason, sentence: `${bare.name}: ${REASONS[bare.reason]}`, household: hh };
  const notOn = notOnIt(hh, r.leftOut);
  const whole = r.entries.find(e => e.household);
  if (whole) return { entry: { ...whole, notOn }, household: hh };
  if (asked && r.entries.length) {
    const able = people.filter(p => r.entries.some(e => e.people[0].id === p.id))
      .sort((a, b) => (b.id === hh.primary_donor_id) - (a.id === hh.primary_donor_id) || String(a.name).localeCompare(String(b.name)));
    const group = able.map(d => { const mine = gifts.filter(g => g.donor_id === d.id); return { d, gifts: mine, ST: statementLines(mine, { year: true, refunded }) }; });
    return { entry: { ...entryOf(group, hh, today), notOn }, household: hh };
  }
  if (notOn.length && !r.entries.length) return { reason: "no_gifts", notOn, household: hh,
    sentence: `Nobody in ${hh.name} has anything to state for ${year}. ${notOn.map(x => `${x.name}: ${x.why}`).join(" ")}` };
  return { reason: r.entries.length ? "not_combined" : "no_gifts", sentence: `No gifts found for ${year} from anyone in ${hh.name}.`, household: hh };
}

// The tax year this screen opens on.
const { defaultYear } = require("../../shared/numbers/statementYear");
// The readiness card's season: December 1 to January 31.
const inSeason = today => ["12", "01"].includes(String(today).slice(5, 7));

module.exports = { PERSON_COLS, planYear, planPerson, planHousehold, personEntry, householdEntry, assemble, stillNeeded, yearGifts, refundParents, REASONS, defaultYear, inSeason, emailOf };
