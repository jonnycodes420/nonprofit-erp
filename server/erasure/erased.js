// server/erasure/erased.js · SAFE-7. AN ERASED PERSON IS SAID ONE WAY, AND REACHED NO WAY.
//
// Fleet (Dec 12 to 13): an erased person was reachable through the profile, top search, the report builder,
// Reports Ask and Atlas, with live outreach controls, and Brief me wrote a full brief from the erased record.
// Once a person is erased (server/donors/personData.js erasePerson) nothing can draft to them, contact them,
// enroll them, add to their record or describe them. What is left is the money the books must keep and the
// erasure notice. This file holds the two sentences and the one lookup every door asks:
//   · middleware/erasedGuard.js refuses a write or send that names an erased person (410, REFUSAL)
//   · Atlas, Reports Ask, Brief me and Next move answer an erased person with ONLY (no facts)
// The SQL rule for "not erased" stays in its one home, shared/numbers/pickable.js NOT_ERASED.
"use strict";
const { query } = require("../../db");

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
// The day, as the profile's banner writes it (client lib/money fmtDay): "Dec 10, 2026".
function erasedDay(at) {
  if (!at) return "";
  const s = at instanceof Date ? at.toISOString() : String(at);
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return "";
  return `${MONTHS[Number(m[2]) - 1]} ${Number(m[3])}, ${m[1]}`;
}

// What any answer about them says, and nothing else.
const ONLY = at => `This person was erased${at ? ` on ${erasedDay(at)}` : ""}.`;
// What a write or send that names them is answered.
const REFUSAL = at => `${ONLY(at)} Nothing can be added to or sent from their record.`;
// The profile's one remaining line about money (item 6).
const GIFTS_KEPT = "Their gifts stay in your totals because your books must keep them.";
// Automatic emails, where the radio was.
const NEVER_INCLUDED = "Never included: this person was erased.";

// The erased_at of the people among `ids` who are erased, in `orgId` (or by id alone when the org is not
// known yet: ids are random and unique across orgs). A Map id -> erased_at; empty when none is.
async function erasedAmong(ids, orgId) {
  const list = [...new Set((ids || []).filter(x => typeof x === "string" && x.length > 2 && x.length < 80))];
  if (!list.length) return new Map();
  const rows = orgId
    ? await query(`SELECT id, erased_at FROM donors WHERE id = ANY(?) AND org_id = ? AND erased_at IS NOT NULL`, [list, orgId])
    : await query(`SELECT id, erased_at FROM donors WHERE id = ANY(?) AND erased_at IS NOT NULL`, [list]);
  return new Map(rows.map(r => [r.id, r.erased_at]));
}

// One person: their erased_at, or null.
async function erasedAt(orgId, id) {
  const m = await erasedAmong([id], orgId);
  return m.size ? [...m.values()][0] : null;
}

// The answer an erased person gets from a surface that describes people (Atlas, Ask, Brief me, Next move).
const erasedAnswer = at => ({ erased: true, erasedAt: at, sentence: ONLY(at), message: ONLY(at) });

module.exports = { erasedDay, ONLY, REFUSAL, GIFTS_KEPT, NEVER_INCLUDED, erasedAmong, erasedAt, erasedAnswer };
