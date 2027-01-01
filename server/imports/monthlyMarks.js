// server/imports/monthlyMarks.js · FIX-292. WHAT PEOPLE GIVE EACH MONTH, SAVED BY THE ORDINARY IMPORT.
//
// The reader (shared/monthlyGivers.js) says who a sheet calls a monthly giver. This puts the mark on them through the workbook
// screen's own function (server/core/importSaved.js keepMarks): the amount, the last charge, and the tag when a card failed or
// the giving may have stopped. A mark already there is left alone, and nobody Steward already charges gets one. The answer is
// what the receipt says, from what was really written.
"use strict";
const { monthlyTotalCents } = require("../../shared/numbers/monthlyTotal");

const SHOWN = 500;

// x: one statement in the import's own transaction. personId: a person in the file -> their record. -> null, or the receipt's part.
async function saveMonthly(x, orgId, { u, personId, names }) {
  const W = await import("../../shared/monthlyGivers.js"), M = u.monthlyGivers, listed = (M && M.marks) || [];
  // "Monthly" beside a gift is a claim too, after what a sheet of monthly givers says about the same person.
  const said = new Set(listed.map(m => m.personKey)), all = [...listed, ...u.flags.filter(f => !said.has(f.personKey))].map(m => ({ ...m, id: personId.get(m.personKey) })).filter(m => m.id);
  const ids = [...new Set(all.map(m => m.id))];
  const rows = all.map(m => ({ importedSustainer: true, importedSustainerAmount: m.cents == null ? null : m.cents / 100, importedSustainerLastGift: m.last || null, tags: m.tags || [] }));
  const { charged, had } = await require("../core/importSaved").keepMarks(x, orgId, { rows, idOf: i => all[i].id, matched: new Set(ids), names });
  if (!M) return null;
  const put = [], here = [], live = [], others = [...M.others], seen = new Set();
  for (const m of listed) {
    const id = personId.get(m.personKey);
    if (!id) { others.push({ ...m, why: "nobody was imported for this row" }); continue; }
    if (seen.has(id)) { others.push({ ...m, why: "another row for the same person" }); continue; }
    seen.add(id);
    (had.has(id) ? here : charged.has(id) ? live : put).push({ ...m, id });
  }
  const got = { people: put.length, cents: monthlyTotalCents(put) }, many = M.sheets.length > 1, k = kind => put.filter(m => m.kind === kind).length;
  const are = n => (n === 1 ? "is" : "are"), num = n => n.toLocaleString("en-US");
  return { ...got, here: here.length, charged: live.length, failed: k("failed"), stopped: k("stopped"), notMarked: others.length,
    words: put.length ? W.monthlyWords(got) : null,
    lines: [
      put.length && `${W.monthlyWords(got)}, marked for your staff. No gifts were added for them, and nobody is charged.`,
      k("failed") && `${num(k("failed"))} of them ${are(k("failed"))} marked as a card that failed.`,
      k("stopped") && `${num(k("stopped"))} of them ${k("stopped") === 1 ? "says" : "say"} Active, with no charge for 100 days or more, so ${k("stopped") === 1 ? "it is" : "they are"} marked as may have stopped.`,
      k("failedBefore") && `${num(k("failedBefore"))} of them ${k("failedBefore") === 1 ? "says" : "say"} Failed, with no charge in the last 200 days in the file. Check ${k("failedBefore") === 1 ? "that one" : "those"} by hand.`,
      here.length && `${num(here.length)} ${are(here.length)} already marked as ${here.length === 1 ? "a monthly giver" : "monthly givers"}. Nothing was changed.`,
      live.length && `${num(live.length)} already ${live.length === 1 ? "gives" : "give"} each month through Steward, so they weren't marked.`,
    ].filter(Boolean),
    others: others.slice(0, SHOWN).map(o => ({ sheet: o.sheet, line: o.line, who: o.who, sentence: W.otherLine(o, many) })) };
}

module.exports = { saveMonthly };
