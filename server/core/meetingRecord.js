// server/core/meetingRecord.js · FIX-242. WHAT A MEETING'S NOTE READS AND WRITES OF THE PERSON.
//
// The note itself, its claim and the next steps are server/outreach/meetingNote.js. This is Core's half: the gift the
// meeting brought in, the line on each person's record, and the gift's own work told once more.
"use strict";
const { query, run } = require("../db/query");
const OUTBOX = require("../shared/outbox");

// The key the form sends with the gift it saves (meetingKey in the client's meetingSave.js): one for one meeting and person.
const giftKey = (eventId, donorId) => `meeting:${eventId}:${donorId}:gift`;

// This meeting's gifts, by person: when each was saved, to the microsecond.
async function giftsFrom(orgId, eventId, people) {
  const rows = await query(`SELECT id, donor_id, created_at::text AS at FROM gifts WHERE org_id=? AND idempotency_key = ANY(?::text[]) AND donor_id = ANY(?::text[])`,
    [orgId, people.map(d => giftKey(eventId, d)), people]);
  return new Map(rows.map(g => [g.donor_id, g]));
}

// The people, held before anything about them is written: a merge or an erasure holds the person first too.
const holdPeople = (orgId, people) => query(`SELECT id FROM donors WHERE org_id=? AND id = ANY(?::text[]) ORDER BY id FOR KEY SHARE`, [orgId, people]);

const writeLine = (orgId, donorId, l) => run(
  `INSERT INTO interactions (id, org_id, donor_id, type, note, date, created_by, logged_by_name, metadata)
   VALUES (?,?,?,'meeting',?,?,?,?,?)`, [l.id, orgId, donorId, l.text, l.date, l.who.id, l.userName, JSON.stringify(l.meta)]);

async function metaOf(orgId, interactionId) {
  const [i] = await query(`SELECT metadata FROM interactions WHERE id=? AND org_id=?`, [interactionId, orgId]);
  if (!i) return null;
  return typeof i.metadata === "string" ? JSON.parse(i.metadata) : (i.metadata || {});
}

const isThanked = async giftId => (await query(`SELECT 1 FROM gifts g WHERE g.id=? AND ${require("../../shared/numbers/thanks").THANKED("g")}`, [giftId])).length > 0;

// The gift's journeys and its thank-you step, once more, on the queue. Inside the caller's transaction, so it is told if
// the note is saved and not otherwise. Answers the event's id, to relay after the commit; null when there is nothing to do.
async function tellAgain(orgId, donorId, giftId, actor) {
  const [ev] = await query(
    `SELECT payload FROM events_outbox WHERE org_id=? AND type='gift.recorded' AND payload->>'giftId' = ? AND payload->>'thread' IS NOT NULL ORDER BY created_at LIMIT 1`, [orgId, giftId]);
  if (!ev) return null;
  const facts = typeof ev.payload === "string" ? JSON.parse(ev.payload) : ev.payload;
  const row = OUTBOX.rowFor(orgId, "gift.recorded", { ...facts, afterMeeting: true, only: ["journeys"] }, { donorIds: [donorId], actor, id: `ev_met_${giftId}`.slice(0, 64) });
  const put = await query(
    `INSERT INTO events_outbox (id, org_id, type, payload, donor_ids, ready, created_by, created_by_name)
     VALUES (?,?,?,?::jsonb,?::text[],TRUE,?,?) ON CONFLICT (id) DO NOTHING RETURNING id`,
    [row.id, row.orgId, row.type, row.payload, row.donorIds, row.by, row.byName]);
  return put.length ? row.id : null;
}

module.exports = { giftKey, giftsFrom, holdPeople, writeLine, metaOf, isThanked, tellAgain };
