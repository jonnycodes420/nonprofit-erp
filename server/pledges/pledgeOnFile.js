// server/pledges/pledgeOnFile.js · FIX-246. IS THIS PLEDGE ALREADY ON FILE?
//
// An open pledge of the same person's, of the same total to the cent, recorded in the last 90 days or due within 7 days of
// this one. A paid or written-off one is finished, and an employer's match is somebody else's promise: neither is asked
// about. It asks and never blocks: two pledges of one amount can both be real. Asked by server/donors/giftAsks.js.
"use strict";
const T = require("../../shared/numbers/orgTime");
const { formatCents } = require("../money/cents");
const { recordedOn } = require("../core/firstReminder");

const RECORDED_DAYS = 90, DUE_DAYS = 7;
const ANSWERS = { yes: "Save as a second pledge", no: "It's the same, don't save" };
// "Dec 28", with its year once it is far enough away to be read as the wrong one.
const dayWords = (d, today) => T.civilLocale(d, { month: "short", day: "numeric", ...(Math.abs(T.daysBetween(today, d)) > 300 ? { year: "numeric" } : {}) });

async function askOnFile(query, { orgId, donorId, cents, due, org, today }) {
  const rows = await query(
    `SELECT p.id, LEFT(p.due_date, 10) AS due, p.created_at, p.created_by, p.created_by_name, p.import_id
       FROM pledges p
      WHERE p.org_id = ? AND p.donor_id = ? AND p.status = 'open' AND COALESCE(p.is_match, false) = false AND ROUND(p.amount * 100) = ?
      ORDER BY p.created_at DESC`, [orgId, donorId, cents]);
  const apart = (a, b) => { const n = a && b ? T.daysBetween(a, b) : null; return n == null || Number.isNaN(n) ? Infinity : Math.abs(n); };
  const p = rows.find(r => apart(recordedOn(r.created_at, org), today) <= RECORDED_DAYS || apart(T.civilOf(r.due), T.civilOf(due)) <= DUE_DAYS);
  if (!p) return null;
  const made = recordedOn(p.created_at, org), dueOn = T.civilOf(p.due);
  const by = p.import_id ? " from a file" : p.created_by_name && !/^system:/.test(String(p.created_by || "")) ? ` by ${p.created_by_name}` : "";
  const who = (await require("../core/orgRow").namesOf(query, orgId, [donorId])).get(donorId) || "This person";
  return { error: "pledge_on_file", code: "pledge_on_file", pledgeId: p.id, donorId, answers: ANSWERS,
    sentence: `${who} already has an open ${formatCents(cents).replace(/\.00$/, "")} pledge${made ? `, recorded ${dayWords(made, today)}${by}` : ""}${dueOn ? `, due ${dayWords(dueOn, today)}` : ""}. Is this a second one?` };
}

const isSaved = async (query, orgId, key) => (await query("SELECT 1 FROM pledges WHERE org_id=? AND idempotency_key=? LIMIT 1", [orgId, key])).length > 0;
module.exports = { askOnFile, isSaved, RECORDED_DAYS, DUE_DAYS };
