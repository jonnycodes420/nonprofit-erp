// server/memberships/cancel.js · SAFE-4 item 2. AN ACTIVE MEMBERSHIP CAN BE CANCELLED, AND THE CANCEL UNDONE.
//
// Fleet (4 to 5 Dec): "Deleting the gift that paid for a membership does not cancel the membership,
// and no cancel or remove control for an active membership exists on any screen." POST
// /memberships/:id/cancel was there (BUILD-101) with no button. Now:
//   · when "today": the membership is cancelled now (status 'cancelled', cancelled_from keeps
//     active or grace for Undo);
//   · when "term_end": it stays current to its expiry and never renews (ends_at_term): no renewal
//     thread, no gift read as its renewal, and the sweep cancels it the day after it expires
//     (helpers-8 processMembershipRenewals). A lifetime membership has no term end to wait for.
//   · either way one timeline line, and a write_effects header whose Undo
//     (POST /memberships/:id/uncancel) puts it back as it was and takes the line away. Recent
//     changes lists it for 30 days (writeEffects.recentRows).
// Cancelling never refunds (a refund is its own act on the gift) and is never write-gated: a
// lapsed org can always stop a membership (decisions/memberships.md).
"use strict";

const WE = require("../effects/writeEffects");
const TL = require("../donors/timelineLine");
const SR = require("./stopReminders");   // HONEST-13 item 2: no renewal reminder outlives the cancel
const { newId } = require("../shared/newId");

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dayWords = d => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d || "")); return m ? `${MON[+m[2] - 1]} ${+m[3]}, ${m[1]}` : ""; };
const civil = d => String(d || "").slice(0, 10);   // callers select the day as text

async function load(query, orgId, id) {
  const [m] = await query(
    `SELECT m.*, m.expires_on::text AS expires_text, l.name AS level_name, ${require("../../shared/numbers/giftPerson").PERSON_FIELD("d", "d.name")} AS donor_name,
            (SELECT COUNT(*)::int FROM recurring_subscriptions rs WHERE rs.org_id = m.org_id AND rs.donor_id = m.donor_id
               AND rs.membership_level_id = m.level_id AND rs.status IN ('active','recovered','past_due','recovering')) AS auto_renew
       FROM memberships m JOIN membership_levels l ON l.id = m.level_id AND l.org_id = m.org_id
       LEFT JOIN donors d ON d.id = m.donor_id AND d.org_id = m.org_id
      WHERE m.id = ? AND m.org_id = ?`, [id, orgId]);
  return m || null;
}

// What the confirm says, read before she presses anything (GET /memberships/:id/cancel).
function question(m) {
  const level = `${m.level_name} membership`;
  const ends = m.expires_text ? dayWords(m.expires_text) : null;
  return {
    id: m.id, level: m.level_name, donorName: m.donor_name, expiresOn: m.expires_text || null, termEnd: !!m.expires_text,
    title: `Cancel ${m.donor_name ? `${m.donor_name}'s ` : "the "}${level}?`,
    body: [
      ends ? `Cancel it today, or let it run to the end of its term on ${ends} and not renew.` : "It has no end date, so it is canceled today.",
      "The gift that paid for it stays as it is: a refund is its own act on the gift. You can undo this from Recent changes.",
      m.auto_renew ? "Their yearly card renewal is separate. Stop it on the recurring gift too, or the next charge will start a new membership." : null,
    ].filter(Boolean).join(" "),
    today: "Cancel today", termLabel: ends ? `At term end (${ends})` : null,
  };
}

async function cancel(db, { orgId, id, when, who }) {
  const { query, run } = db;
  const m = await load(query, orgId, id);
  if (!m) return { status: 404, body: { error: "not_found", sentence: "That membership is no longer on file." } };
  if (!["active", "grace"].includes(m.status)) return { status: 409, body: { error: "not_current", sentence: `This membership is ${m.status}, so there is nothing to cancel.` } };
  const atEnd = when === "term_end";
  if (atEnd && !m.expires_text) return { status: 409, body: { error: "no_term_end", sentence: "This membership has no end date. Cancel it today instead." } };
  if (atEnd && m.ends_at_term) return { status: 200, body: { ok: true, already: true, sentence: `It already ends on ${dayWords(m.expires_text)} and won't renew.` } };
  const level = `${m.level_name} membership`;
  if (atEnd) await run(`UPDATE memberships SET ends_at_term = TRUE, updated_at = NOW() WHERE id = ? AND org_id = ?`, [id, orgId]);
  else {
    const r = await run(`UPDATE memberships SET status = 'cancelled', cancelled_from = status, cancelled_at = NOW(), updated_at = NOW()
                          WHERE id = ? AND org_id = ? AND status IN ('active','grace')`, [id, orgId]);
    if (!r || !r.changes) return { status: 409, body: { error: "not_current", sentence: "This membership changed since you opened it. Read it again." } };
  }
  const opId = newId("mcx");
  const stopped = await SR.stop({ query, run }, { orgId, membership: m, opId, who });
  const note = atEnd ? `${level} set to end on ${dayWords(m.expires_text)}; it won't renew.` : `${level} canceled.`;
  // In a caller's own transaction the line is part of it, and its failure is theirs (FIX-272).
  const line = await (db.client ? TL.writeTimelineLine : TL.timelineLine)({ on: db, orgId, donorId: m.donor_id, note, actorId: who.id, actorName: who.name,
    key: `membership_cancelled:${id}:${opId}`, metadata: { via: "membership", membership_id: id } });
  const sentence = atEnd ? `${m.donor_name || "Their"}'s ${level} ends on ${dayWords(m.expires_text)} and won't renew.` : `Canceled ${m.donor_name ? `${m.donor_name}'s ` : "the "}${level}.`;
  const undo = { label: "Undo", path: `/memberships/${encodeURIComponent(id)}/uncancel`, body: { op: opId, lineId: line && line.id || null, ...(stopped.planIds.length ? { planIds: stopped.planIds } : {}) } };
  await WE.begin({ query, run }, { orgId, kind: "membership_cancel", id: opId, donorId: m.donor_id, sentence, undo, who });
  return { status: 200, body: { ok: true, membershipId: id, when: atEnd ? "term_end" : "today", sentence, undo: { method: "POST", path: undo.path, body: undo.body } } };
}

async function uncancel({ query, run, advance }, { orgId, id, op, lineId, planIds, who }) {
  const m = await load(query, orgId, id);
  if (!m) return { status: 404, body: { error: "not_found", sentence: "That membership is no longer on file." } };
  if (m.status === "cancelled") {
    const back = ["active", "grace"].includes(m.cancelled_from) ? m.cancelled_from : "active";
    try {
      await run(`UPDATE memberships SET status = ?, cancelled_from = NULL, cancelled_at = NULL, ends_at_term = NULL, updated_at = NOW() WHERE id = ? AND org_id = ? AND status = 'cancelled'`, [back, id, orgId]);
    } catch (e) {
      if (/uq_memberships_current|unique/i.test(e.message)) return { status: 409, body: { error: "membership_current",
        sentence: `${m.donor_name || "This person"} holds another current membership now, so this one stays canceled.` } };
      throw e;
    }
  } else if (m.ends_at_term) {
    await run(`UPDATE memberships SET ends_at_term = NULL, updated_at = NOW() WHERE id = ? AND org_id = ?`, [id, orgId]);
  } else return { status: 409, body: { error: "not_cancelled", sentence: "This membership isn't canceled, so there is nothing to undo." } };
  if (lineId) await run(`DELETE FROM interactions WHERE id = ? AND org_id = ? AND metadata->>'membership_id' = ?`, [String(lineId), orgId, id]);
  await SR.restart({ query, run }, { orgId, membership: m, opId: op, planIds, who, advance });   // before finish: the step and the journey come back
  if (op) await WE.finish({ query, run }, orgId, "membership_cancel", String(op), who, "undone");
  return { status: 200, body: { ok: true, sentence: `${m.donor_name ? `${m.donor_name}'s ` : "The "}${m.level_name} membership is current again${m.expires_text ? `, to ${dayWords(m.expires_text)}` : ""}.` } };
}

module.exports = { cancel, uncancel, question, load, dayWords, civil };
