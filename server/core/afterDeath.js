// server/core/afterDeath.js · FIX-302. WHAT FOLLOWS A DEATH BEYOND THE PERSON'S OWN RECORD.
//
// A waiting draft stops greeting them and greets them again on Undo; a monthly or yearly gift still running is said and
// given a task. Giving owns the gifts, Outreach the tasks and thank-yous, Programs the milestone drafts: each registers
// its part here (server/boot/signalReaders.js loads them) and server/donors/deceased.js asks.
"use strict";
const { query } = require("../../db");
const { greetable, namingThem } = require("./livingSpouse");

const parts = { drafts: {} };
const on = ({ drafts, ...rest }) => { Object.assign(parts, rest); Object.assign(parts.drafts, drafts); };
const ready = () => { require("../boot/signalReaders"); return parts; };

const WORDS = ["Dear", "Hi"];
// Map donor id -> { Dear: "Dear Ruth,", Hi: "Hi Ruth," }: how a draft to anybody who could name this person opens now.
async function linesFor(orgId, personId) {
  const G = await import("../../shared/greeting.js");
  const people = await greetable(orgId, await namingThem(orgId, personId));
  return new Map(people.map(p => [p.id, Object.fromEntries(WORDS.map(w => [w,
    G.greetingLine({ name: p.name, kind: p.kind, salutation: p.salutation, spouseName: p.spouse_name, contactName: p.contact_name }, { word: w })]))]));
}
// `before` is linesFor() from before the change.
async function rewrite(orgId, personId, before) {
  const writers = Object.values(ready().drafts);
  for (const [id, lines] of await linesFor(orgId, personId)) {
    const was = before.get(id);
    if (!was) continue;
    for (const w of WORDS) if (was[w] !== lines[w]) for (const swap of writers) await swap(orgId, id, was[w], lines[w]);
  }
}

module.exports = {
  on, linesFor, rewrite,
  chargingPlans: async (orgId, donorId) => {
    const [org] = await query("SELECT timezone FROM orgs WHERE id = ?", [orgId]);
    return ready().chargingPlans(orgId, donorId, org);
  },
  openTasks: (...a) => ready().openTasks(...a),
  voidTasks: (...a) => ready().voidTasks(...a),
};
