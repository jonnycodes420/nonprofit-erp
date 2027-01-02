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
// The day, as the profile's banner writes it (client lib/money fmtDay): "Dec 10, 2026". `day` is the org's own day
// of the erasure, YYYY-MM-DD, read in SQL (erasedAmong's `day`), never through a Date in this process's zone.
function erasedDay(day) {
  if (!day) return "";
  const m = String(day).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return "";
  return `${MONTHS[Number(m[2]) - 1]} ${Number(m[3])}, ${m[1]}`;
}

// What any answer about them says, and nothing else.
const ONLY = at => `This person was erased${at ? ` on ${erasedDay(at)}` : ""}.`;
// What a write or send that names them is answered.
const REFUSAL = at => `${ONLY(at)} Nothing can be added to or sent from their record.`;
// The profile's one remaining line about money (item 6).
const GIFTS_KEPT = "Their gifts stay on your books, on Finance's erased line, and in no total.";
// Automatic emails, where the radio was.
const NEVER_INCLUDED = "Never included: this person was erased.";

// The day each of `ids` was erased, for those who are: a Map id -> "YYYY-MM-DD" (the org's own day), and the org
// each belongs to on `.orgs`. ONE indexed read: by id alone (ids are random and unique across orgs), so a write
// that names no erased person costs one statement; `orgId`, when given, keeps only that org's people.
const DAY = `to_char(d.erased_at AT TIME ZONE COALESCE(NULLIF(o.timezone, ''), 'America/New_York'), 'YYYY-MM-DD')`;
async function erasedAmong(ids, orgId) {
  const list = [...new Set((ids || []).filter(x => typeof x === "string" && x.length > 2 && x.length < 80))];
  const out = new Map(); out.orgs = new Map();
  if (!list.length) return out;
  const rows = await query(`SELECT d.id, d.org_id, ${DAY} AS day FROM donors d LEFT JOIN orgs o ON o.id = d.org_id
                             WHERE d.id = ANY(?) AND d.erased_at IS NOT NULL`, [list]);
  for (const r of rows) if (!orgId || r.org_id === orgId) { out.set(r.id, r.day); out.orgs.set(r.id, r.org_id); }
  return out;
}

// One person: the day they were erased, or null.
async function erasedAt(orgId, id) {
  const m = await erasedAmong([id], orgId);
  return m.size ? [...m.values()][0] : null;
}

// The answer an erased person gets from a surface that describes people (Atlas, Ask, Brief me, Next move).
const erasedAnswer = day => ({ erased: true, erasedOn: day, sentence: ONLY(day), message: ONLY(day) });

// FIX-241: was whoever gave these gifts, or is on these rows, erased after work on them began? `held`: [{ gift_id, person, updated_at }], the last
// when that began. An erasure is dated when it starts and seen once it is saved, hence the two minutes.
const sinceThen = async (q, orgId, held) => {
  if (!held.length) return false;
  const since = new Date(Math.min(...held.map(h => new Date(h.updated_at).getTime())) - 2 * 60000).toISOString(), list = k => held.map(h => h[k]).filter(Boolean);
  return (await q(`SELECT 1 AS x FROM donors d WHERE d.org_id = ? AND d.erased_at > ?::timestamptz AND (d.id = ANY(?::text[]) OR d.id IN (SELECT g.donor_id FROM gifts g WHERE g.org_id = ? AND g.id = ANY(?::text[]))) LIMIT 1`,
    [orgId, since, list("person"), orgId, list("gift_id")])).length > 0;
};

module.exports = { sinceThen, erasedDay, ONLY, REFUSAL, GIFTS_KEPT, NEVER_INCLUDED, erasedAmong, erasedAt, erasedAnswer };
