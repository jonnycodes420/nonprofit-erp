// server/core/afterDeath.js · FIX-302. WHAT FOLLOWS A DEATH BEYOND THE PERSON'S OWN RECORD.
//
// A waiting draft stops greeting them, however the death arrived, and greets them again on Undo; a monthly or yearly gift still running is said and
// given a task. Giving owns the gifts, Outreach the tasks and thank-yous, Programs the milestone drafts: each registers
// its part here (server/boot/signalReaders.js loads them) and server/donors/deceased.js asks.
"use strict";
const { query } = require("../../db");
const { greetable } = require("./livingSpouse");

const parts = { drafts: {} };
const on = ({ drafts, ...rest }) => { Object.assign(parts, rest); Object.assign(parts.drafts, drafts); };
const ready = () => { require("../boot/signalReaders"); return parts; };
const writers = () => Object.values(ready().drafts);   // each: { ids(orgId), read(orgId, donorId), write(orgId, id, body, was) }

// Map donor id -> { raw, live }: how a draft to them opens by the record, and how it opens without the dead. Only
// people with a draft waiting and a name to lose are read.
async function greetings(orgId, ids = null) {
  const asked = ids || [...new Set((await Promise.all(writers().map(w => w.ids(orgId)))).flat())];
  if (!asked.length) return new Map();
  const rows = await query(`SELECT id, name, kind, salutation, spouse_name, contact_name FROM donors
      WHERE org_id = ? AND id = ANY(?::text[]) AND (COALESCE(spouse_name, '') <> '' OR COALESCE(salutation, '') <> '')`, [orgId, asked]);
  const G = await import("../../shared/greeting.js");
  const said = p => { const q = { name: p.name, kind: p.kind, salutation: p.salutation, spouseName: p.spouse_name, contactName: p.contact_name }; return [G.greetingName(q), G.firstNames(q)]; };
  const raw = new Map(rows.map(p => [p.id, said(p)]));
  await greetable(orgId, rows);
  return new Map(rows.map(p => [p.id, { raw: raw.get(p.id), live: said(p) }]));
}

// A draft's greeting line, whatever words open it ("Dear", "Hello", "Thank you,", inside HTML tags or not), with one
// set of names put for another. Anything else in the draft is left. Null when the names aren't there.
const regex = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const html = s => s.replace(/&/g, "&amp;");
function swapGreeting(body, from, to) {
  for (let i = 0; i < from.length; i++) {
    if (!from[i] || !to[i] || from[i] === to[i]) continue;
    for (const [was, now] of [[from[i], to[i]], [html(from[i]), html(to[i])]]) {
      const line = new RegExp(`^((?:\\s|<[^>]*>)*(?:[\\p{L}'’]+,? +){0,3}?)${regex(was)}(?=[ \\t]*(?:[,!:;.<\\r\\n\\u2014\\u2013]|$))`, "u");
      if (line.test(body)) return body.replace(line, (m, lead) => lead + now);
    }
  }
  return null;
}
async function apply(orgId, id, from, to) {
  if (from.every((f, i) => f === to[i])) return;
  for (const w of writers()) await rewriteOne(w, orgId, id, body => swapGreeting(body, from, to));
}
// A write lands only on the draft as it was read and while it still waits: words saved, or a send, in between are never
// written over. When one misses, it is read again once.
async function rewriteOne(w, orgId, donorId, fn) {
  for (let again = 0; again < 2; again++) {
    let missed = false;
    for (const r of await w.read(orgId, donorId)) {
      const body = fn(r.body);
      if (body != null && !(await w.write(orgId, r.id, body, r.body)).changes) missed = true;
    }
    if (!missed) return;
  }
}

// A death that arrived by any door (the mark, a file, a merge, a link): every waiting draft that still greets them is
// written again. An organization with nobody marked costs one read.
async function sweep(orgId) {
  const [any] = await query("SELECT 1 FROM donors WHERE org_id = ? AND deceased IS TRUE AND erased_at IS NULL LIMIT 1", [orgId]);
  if (!any) return;
  for (const [id, g] of await greetings(orgId)) await apply(orgId, id, g.raw, g.live);
}
// Round a change that can bring a name back (Undo of a mark, a file or a merge): what opened one way now opens the other.
async function around(orgId, change) {
  const log = e => console.error("[after-death] greetings:", e.message);
  const before = await greetings(orgId).catch(e => (log(e), new Map()));
  try { return await change(); }
  finally {
    if (before.size) await greetings(orgId, [...before.keys()])
      .then(async now => { for (const [id, g] of now) await apply(orgId, id, before.get(id).live, g.live); }).catch(log);
  }
}

module.exports = {
  on, sweep, around, swapGreeting,
  chargingPlans: async (orgId, donorId) => {
    const [org] = await query("SELECT timezone FROM orgs WHERE id = ?", [orgId]);
    return ready().chargingPlans(orgId, donorId, org);
  },
  openTasks: (...a) => ready().openTasks(...a),
  voidTasks: (...a) => ready().voidTasks(...a),
};
