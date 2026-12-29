// server/outreach/meetingMoney.js · FIX-242. IS IT STILL THIS FORM'S TURN TO WRITE THE MEETING'S MONEY?
//
// The form saves the money before the note, so the note's own refusal comes too late to stop it. Two ways that doubled a
// pledge: the meeting was written up another way, with its pledge, while the form was open; and a couple on one meeting,
// saved from both profiles. So the pledge and gift routes ask here first, for a save that carries the form's key. A save
// whose money is already in under that key is a retry, and goes through to be answered with what is there.
"use strict";
const { query } = require("../db/query");
const OUTBOX = require("../shared/outbox");
const R = require("../core/meetingRecord");

// null: go on. Otherwise the 409 to answer with.
async function meetingMoneyRefused(orgId, donorId, key) {
  const m = /^meeting:(.+):(pledge|gift)$/.exec(String(key || "").trim());
  if (!m || !m[1].endsWith(`:${donorId}`)) return null;
  const kind = m[2];
  const [ev] = await query(`SELECT id, person_ids, logged_at FROM calendar_events WHERE org_id=? AND id=?`, [orgId, m[1].slice(0, -(String(donorId).length + 1))]);
  if (!ev) return null;
  const people = [...new Set([donorId, ...(ev.person_ids || [])])];
  const had = await (kind === "pledge" ? OUTBOX.dep("pledgesFromMeeting") : R.giftsFrom)(orgId, ev.id, people);
  if (had.has(donorId)) return null;
  if (ev.logged_at) return { error: "meeting_has_note", code: "meeting_has_note", sentence: `This meeting already has a note, so the ${kind} was not saved. Check Giving before you add it there.` };
  if (had.size) return { error: "meeting_money_elsewhere", code: "meeting_money_elsewhere", sentence: `A ${kind} from this meeting is already on another person's record, so this one was not saved.` };
  return null;
}

module.exports = { meetingMoneyRefused };
