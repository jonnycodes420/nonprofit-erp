// server/mail/oneSend.js · FIX-308. AN EMAIL A PERSON SENDS GOES TO THE DONOR ONCE.
//
// Each press of Send asks for a yes by name: `about` says which email it is ("draft:…", "task:…:email", "pledge:…"). One yes at
// a time for each name, kept in send_confirms with what became of it. Two different emails to one person have two names, so
// neither waits for the other.
//
// claim()   gives the yes, or throws SendOnce (a 409 that carries its own sentence, answered by the server's one error handler).
//           It holds its lock only while it reads and writes that one row, never while the mail service is asked.
// leaving() is the last thing before the mail service: this yes is being used now. False = it was given up, so nothing goes.
// settle()  writes the answer, once, in the one mail door (server/boot/steps-1.js), for every place that sends.
// letGo()   gives back a yes whose email never reached the mail door. It changes nothing on one that did.
"use strict";
const { query, run, uuid, withTransaction, queryTx, runTx } = require("../../db");
const SCOPE = require("./confirmScope");
const { SendOnce, GIVEN_UP } = require("../core/oneSend");   // what she is told, where every product can read it

const JUST = 60, STOPPED = 120;   // seconds: "it just went"; and how long a yes with no answer counts as still going

// What the last yes for this email means for a new press, or null to go ahead.
// `pressed` is how long ago the press now asking began: an email that went after that went for the same press as far as she knows.
function verdict(last, pressed, since) {
  if (!last) return null;
  if (last.outcome === "sent") return last.ago < Math.max(JUST, pressed) ? "just_sent" : since && last.after_since ? "already_sent" : null;
  if (last.outcome === "unknown") return last.ago < pressed ? "unconfirmed" : null;
  if (last.outcome) return null;
  if (last.age < STOPPED) return "being_sent";
  return last.used_at ? "stopped" : "never_left";
}

// `since`: when the thing being sent was written. One email that can only go once (a draft) was already sent if its last yes went after that.
async function claim({ orgId, about, to, what = null, by, planId = null, since = null }) {
  const id = "sc_" + uuid().replace(/-/g, "").slice(0, 16), name = about ? String(about).slice(0, 200) : null;
  let last = null;
  const no = await withTransaction(async t => {
    if (name) {
      await queryTx(t, "SELECT pg_advisory_xact_lock(hashtextextended(?, 0))", [`send:${orgId}:${name}`]);
      [last = null] = await queryTx(t,
        `SELECT id, what, outcome, outcome_at, used_at, created_at, created_by, created_by_name, EXTRACT(EPOCH FROM clock_timestamp() - created_at)::float8 AS age,
                EXTRACT(EPOCH FROM clock_timestamp() - outcome_at)::float8 AS ago, created_at >= ?::timestamptz AS after_since
           FROM send_confirms WHERE org_id = ? AND about = ? ORDER BY created_at DESC LIMIT 1`, [since, orgId, name]);
      const v = verdict(last, SCOPE.pressedFor(), since);
      if (v === "stopped") {   // said once: the next press sends it
        const { changes } = await runTx(t, `UPDATE send_confirms SET outcome = 'unknown', outcome_at = clock_timestamp() WHERE id = ? AND outcome IS NULL`, [last.id]);
        return changes ? v : "being_sent";
      }
      if (v === "never_left") {   // it never reached the mail service, so it is taken over; if it is leaving this moment, it keeps its place
        const { changes } = await runTx(t, `UPDATE send_confirms SET outcome = 'refused', outcome_at = clock_timestamp() WHERE id = ? AND outcome IS NULL AND used_at IS NULL`, [last.id]);
        if (!changes) return "being_sent";
      } else if (v) return v;
    }
    await runTx(t, `INSERT INTO send_confirms (id, org_id, recipient, what, created_by, created_by_name, plan_id, about, created_at) VALUES (?,?,?,?,?,?,?,?,clock_timestamp())`,
      [id, orgId, String(to || "").trim().toLowerCase(), what ? String(what).slice(0, 300) : null, (by && by.id) || "unknown", (by && by.name) || null, planId, name]);
    return null;
  });
  if (no) throw new SendOnce(no, last);
  return id;
}

async function leaving(id) {
  const { changes } = await run(`UPDATE send_confirms SET used_at = COALESCE(used_at, NOW()) WHERE id = ? AND (about IS NULL OR outcome IS NULL)`, [String(id)]);
  return changes > 0;
}

// An answer that comes after the yes was given up as unanswered is still the answer.
async function settle(id, outcome) {
  try { await run(`UPDATE send_confirms SET outcome = ?, outcome_at = clock_timestamp() WHERE id = ? AND about IS NOT NULL AND (outcome IS NULL OR outcome = 'unknown')`, [outcome, String(id)]); }
  catch (e) { console.error("[one-send] the answer was not written:", e.message); }
}
async function letGo(id) {
  if (!id) return;
  try { await run(`UPDATE send_confirms SET outcome = 'refused', outcome_at = clock_timestamp() WHERE id = ? AND about IS NOT NULL AND outcome IS NULL AND used_at IS NULL`, [String(id)]); }
  catch (e) { console.error("[one-send] the yes was not given back:", e.message); }
}

module.exports = { claim, leaving, settle, letGo, verdict, GIVEN_UP };
