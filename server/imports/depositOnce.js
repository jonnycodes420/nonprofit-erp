// server/imports/depositOnce.js · FIX-255. PRESSING RECORD AGAIN NEVER RECORDS A DEPOSIT TWICE.
//
// The deposit sheet makes one id when it opens and sends it on every press (client/src/components/DepositSheet.jsx). It is the
// id of the deposit's `imports` row, so a second press finds the first:
//
//   the same slip                nothing is written, and she is told what is in
//   she changed the slip         nothing is written: what is in isn't what she sees now, so she is told that
//   it was undone since          nothing is written: she undid it, so an old press doesn't bring it back
//   it is somebody else's id     never said. The id is made over into one of this organization's own, the same one every time.
//
// And a slip entered fresh, under a new id, is asked about once when a deposit of that day and total stands already.
// Reads only.
"use strict";
const crypto = require("crypto");
const { query } = require("../db/query");
const { formatCents } = require("../money/cents");
const shortDay = d => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

// { id, was }: the id this press records under, and the deposit already in under it, if there is one.
async function find(orgId, given) {
  const read = async id => (await query("SELECT * FROM imports WHERE id=?", [id]))[0];
  const row = await read(given);
  if (!row) return { id: given, was: null };
  if (row.org_id === orgId && row.shape === "deposit") return { id: given, was: row };
  const id = "imp_" + crypto.createHash("sha256").update(`${orgId}|${given}`).digest("hex").slice(0, 20);
  const own = await read(id);
  return { id, was: own && own.org_id === orgId ? own : null };
}

// What she sees on the slip, as one short mark: its date, total and lines, her answers to them, and the photographs. Not her
// yes to a question (a line far larger than usual), which isn't a change to the slip.
const tidy = v => {
  if (Array.isArray(v)) return v.map(tidy);
  if (v && typeof v === "object") return Object.fromEntries(Object.keys(v).sort().filter(k => v[k] != null && v[k] !== "" && v[k] !== false).map(k => [k, tidy(v[k])]).filter(([, x]) => !(x && typeof x === "object" && !Object.keys(x).length)));
  return typeof v === "string" ? v.trim() : v;
};
const mark = (body, depositDate, rows, slipCents) => crypto.createHash("sha256").update(JSON.stringify(tidy({
  day: depositDate, slipCents, rows, answers: body.resolutions, name: body.name, method: body.paymentMethod,
  lines: (Array.isArray(body.lines) ? body.lines : []).filter(Boolean).sort((a, b) => Number(a.line) - Number(b.line)).filter(l => Object.keys(tidy(l)).length > 1),
}))).digest("hex").slice(0, 32);

const no = (code, sentence) => ({ status: 409, body: { error: code, code, sentence, message: sentence } });
// The answer to a press whose deposit is in already: { status, body }.
async function answer(orgId, was, slipMark) {
  if (was.reversed_at || was.undo_state) return no("deposit_undone", "That deposit was undone. Read the slip again to record it.");
  const s = (typeof was.summary_json === "string" ? JSON.parse(was.summary_json) : was.summary_json) || {};
  if (s.slipMark !== slipMark) return no("deposit_changed", "This slip was already recorded, before your last change. Undo that deposit first, then record it again.");
  const held = (await require("../../shared/numbers/deposited").heldBySlips(query, orgId, [was.id])).get(was.id) || { gifts: 0, cents: 0 };
  return { status: 200, body: { id: was.id, name: was.name, already: true, depositDate: s.depositDate, depositGifts: held.gifts, depositCents: held.cents,
    slipCents: s.slipCents, gifts: Number(was.gifts_created) || 0, donorsCreated: Number(was.donors_created) || 0, written: [] } };
}

// A deposit of the same day and the same slip total stands already: the question, or null.
async function second(orgId, depositDate, slipCents) {
  const [d] = await query(
    `SELECT actor_user_name AS who FROM imports WHERE org_id=? AND shape='deposit' AND reversed_at IS NULL
        AND summary_json->>'depositDate' = ? AND summary_json->>'slipCents' = ? ORDER BY committed_at DESC NULLS LAST, id LIMIT 1`, [orgId, depositDate, String(slipCents)]);
  if (!d) return null;
  return no("second_deposit", `A deposit of ${formatCents(slipCents)} for ${shortDay(depositDate)} is already recorded${d.who ? `, by ${d.who}` : ""}. If this is the same slip, go back.`);
}

module.exports = { find, mark, answer, second };
