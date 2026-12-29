// server/outreach/takeBack.js · FIX-240. EMAILS, NEXT STEPS, TASKS AND GROUPS, FOR AN UNDO (server/core/takeBack.js).
"use strict";
const { query } = require("../db/query");

// The emails these journeys had already sent, and one being handed over at this second (`going`: claimed, server/outreach/autoSend.js),
// which nothing can stop. The rows outlive the plan, so a second press can still say it.
const sentBy = (orgId, planIds) => (planIds.length ? query(`SELECT donor_id, subject, status='claimed' AS going FROM journey_sends WHERE org_id=? AND plan_id = ANY(?::text[])
    AND (status='sent' OR (status='claimed' AND updated_at > NOW() - INTERVAL '10 minutes')) ORDER BY sent_at, id`, [orgId, planIds]) : []);
const closesOn = async (orgId, lineId) => (await query("SELECT 1 FROM threads WHERE org_id=? AND closing_interaction_id=? LIMIT 1", [orgId, lineId])).length > 0;
const groupKind = async (orgId, id) => ((await query("SELECT kind FROM audiences WHERE id=? AND org_id=?", [id, orgId]))[0] || {}).kind || null;
// A thank-you for this gift that somebody sent after a moment.
const thankedByDraft = async (orgId, giftId, after) => (await query(`SELECT 1 FROM thank_you_drafts WHERE org_id=? AND (gift_id=? OR ? = ANY(also_gift_ids)) AND sent_at > ?::timestamptz LIMIT 1`, [orgId, giftId, giftId, after])).length > 0;
// The hour milestones a journey can start at, past this many hours, as their keys.
const hourKeys = async hours => (await import("../../shared/journeyShape.js")).HOUR_MILESTONES.filter(n => n > hours).map(n => ({ key: `volunteer_hours:${n}` }));

require("../core/takeBack").wire({ parts: { sentBy, closesOn, groupKind, thankedByDraft, hourKeys },
  touched: {
    // A next step whose day somebody moved keeps its first day (original_due_date); one they closed is done with.
    threads: r => !!(r.closed_at || r.edited_at || r.original_due_date || r.snoozed_until),
    tasks: r => !!(Number(r.done) || r.edited_at || r.voided_at || r.snoozed_at || r.notes || r.reassign_note),
  } });
