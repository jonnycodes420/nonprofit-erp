// server/receipts/statementHours.js · JOURNEYS-5. "INCLUDE VOLUNTEER HOURS" ON A STATEMENT.
//
// A year-end statement (one person's, or a household's) may say what else the person gave:
// "You also gave 42 hours of your time this year." It is OFF unless the person making the
// statement ticks "Include volunteer hours", and it is never money: it sits under the tax lines,
// touches no total, deductible amount, line item or footing (receipts-and-tax.md), and is stored
// on the snapshot as its own field (`hoursGiven`) so a reissue makes the same choice.
//
// The hours are the person record's own: the `volunteer-hours` figure source (figureSources.js,
// shared/numbers/served.js's rule: a shift counts once its day has come), for the tax year, for
// each person on the statement, added together.
"use strict";

async function hoursFor(orgId, personIds, year) {
  const GS = require("../figures");
  let hundredths = 0;
  for (const id of personIds) {
    const f = await GS.figureValue(orgId, { key: "volunteer-hours", params: { from: `${year}-01-01`, to: `${year}-12-31`, donor: id } });
    hundredths += Math.round((Number(f.value) || 0) * 100);
  }
  return hundredths / 100;
}

// FIX-70: the same source, every person's hours of a year in one read (Map id -> hundredths of an hour), for a list.
async function hoursByPerson(orgId, year) {
  const { query } = require("../../db");
  const s = await require("../figures").SOURCES["volunteer-hours"].sql(orgId, { from: `${year}-01-01`, to: `${year}-12-31` });
  return new Map((await query(`SELECT x.donor_id AS id, x.amount AS hours FROM (${s.sql}) x`, s.args)).reduce((m, r) => m.set(r.id, (m.get(r.id) || 0) + Math.round(Number(r.hours) * 100)), new Map()));
}

function hoursWords(hours) {
  const h = Math.round(Number(hours) * 100) / 100;
  const n = h % 1 ? h.toFixed(2).replace(/0$/, "") : String(h);
  return `${n} ${h === 1 ? "hour" : "hours"}`;
}

// The sentence, for the statement's year: "this year" while it is the year now, else the year.
function hoursSentence(hours, year, thisYear) {
  return `You also gave ${hoursWords(hours)} of your time ${Number(year) === Number(thisYear) ? "this year" : `in ${year}`}.`;
}

// What a statement carries, or null when the box is off or there are no hours that year.
async function hoursGiven(orgId, personIds, year, { include = false, today } = {}) {
  if (!include) return null;
  const hours = await hoursFor(orgId, personIds, year);
  if (!(hours > 0)) return null;
  return { hours, sentence: hoursSentence(hours, year, String(today || "").slice(0, 4)) };
}

// A reissue makes the choice the statement it replaces made.
const includedOn = receipt => {
  const snap = receipt && (typeof receipt.snapshot === "string" ? JSON.parse(receipt.snapshot || "{}") : receipt.snapshot);
  return !!(snap && snap.hoursGiven);
};

module.exports = { hoursGiven, hoursFor, hoursByPerson, hoursSentence, includedOn };
