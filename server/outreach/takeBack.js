// server/outreach/takeBack.js · FIX-240. EMAILS, NEXT STEPS, TASKS AND GROUPS, FOR AN UNDO (server/core/takeBack.js).
"use strict";
const { query } = require("../db/query");
const { UNSURE } = require("./sendStates");

// The emails these journeys had already sent, one being handed over at this second (`going`: claimed, server/outreach/autoSend.js),
// and one that may have gone (`unsure`, FIX-258). Nothing can stop any of them. The rows outlive the plan, so a second press can still say it.
const sentBy = (orgId, planIds) => (planIds.length ? query(`SELECT donor_id, subject, status='claimed' AS going, ${UNSURE()} AS unsure FROM journey_sends WHERE org_id=? AND plan_id = ANY(?::text[])
    AND (status='sent' OR ${UNSURE()} OR (status='claimed' AND updated_at > NOW() - INTERVAL '10 minutes')) ORDER BY sent_at, id`, [orgId, planIds]) : []);
const closesOn = async (orgId, lineId) => (await query("SELECT 1 FROM threads WHERE org_id=? AND closing_interaction_id=? LIMIT 1", [orgId, lineId])).length > 0;
const groupKind = async (orgId, id) => ((await query("SELECT kind FROM audiences WHERE id=? AND org_id=?", [id, orgId]))[0] || {}).kind || null;
// A thank-you for this gift that somebody sent after a moment.
const thankedByDraft = async (orgId, giftId, after) => (await query(`SELECT 1 FROM thank_you_drafts WHERE org_id=? AND (gift_id=? OR ? = ANY(also_gift_ids)) AND sent_at > ?::timestamptz LIMIT 1`, [orgId, giftId, giftId, after])).length > 0;
// The hour milestones a journey can start at, past this many hours, as their keys.
const hourKeys = async hours => (await import("../../shared/journeyShape.js")).HOUR_MILESTONES.filter(n => n > hours).map(n => ({ key: `volunteer_hours:${n}` }));

// FIX-270: was this add to a journey undone (server/outreach/journeyBatch.js); one that is gone counts as undone.
const batchUndone = async (query, orgId, id) => !(await query("SELECT 1 FROM journey_batches WHERE id=? AND org_id=? AND undo_started_at IS NULL AND undone_at IS NULL", [id, orgId])).length;
// FIX-270 · A MEMBERSHIP'S REMINDER, for a renewal that is taken back (server/memberships/renewalBack.js). The step, if one of these
// timeline lines closed it; and that step opened again, or false. A person has one open step: if somebody opened another meanwhile the
// reminder stays closed. On its own savepoint, because a refusal must not spoil the undo it is part of.
const closedBy = async (query, orgId, threadId, lineIds) => (await query("SELECT * FROM threads WHERE id=? AND org_id=? AND close_kind='outcome' AND closing_interaction_id = ANY(?::text[])", [threadId, orgId, lineIds]))[0] || null;
// FIX-272: closed once more by the gift that had closed it, when that gift is back.
const closedAsWas = (run, orgId, t) => run("UPDATE threads SET closed_at = ?::timestamptz, close_kind = 'outcome', close_reason = NULL, closing_interaction_id = ? WHERE id = ? AND org_id = ? AND closed_at IS NULL",
  [t.closed_at, t.closing_interaction_id, t.id, orgId]);
async function openAgain({ query, run }, orgId, thread) {
  await run("SAVEPOINT step_back", []);
  try {
    const r = await query(`UPDATE threads SET closed_at=NULL, close_kind=NULL, closing_interaction_id=NULL WHERE id=? AND org_id=?
        AND NOT EXISTS (SELECT 1 FROM threads o WHERE o.org_id=? AND o.donor_id=? AND o.closed_at IS NULL) RETURNING id`, [thread.id, orgId, orgId, thread.donor_id]);
    await run("RELEASE SAVEPOINT step_back", []);
    return r.length > 0;
  } catch (e) {
    if (e.code !== "23505") throw e;   // anything else stops the undo, which is tried again
    await run("ROLLBACK TO SAVEPOINT step_back", []);
    return false;
  }
}

require("../core/takeBack").wire({ parts: { batchUndone, closedBy, openAgain, closedAsWas, sentBy, closesOn, groupKind, thankedByDraft, hourKeys, finishedLetters: require("./draftGifts").finishedLetters, letterWaits: require("./draftGifts").letterWaits },
  touched: {
    // A next step whose day somebody moved keeps its first day (original_due_date); one they closed is done with.
    threads: r => !!(r.closed_at || r.edited_at || r.original_due_date || r.snoozed_until),
    tasks: r => !!(Number(r.done) || r.edited_at || r.voided_at || r.snoozed_at || r.notes || r.reassign_note),
  } });
