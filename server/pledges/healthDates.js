// server/pledges/healthDates.js · FIX-291. UNDO PUTS BACK THE DATES DATA HEALTH MOVED, AND NEVER ONE CHANGED SINCE.
// Core asks through server/core/pledgeDateFixes.js.
//
// "Move to Dec 31" keeps every date it changed in pledge_date_fixes: the pledge's own (installment_id NULL; kept, before and after the
// same, when the move left it alone, so a later change to it is seen) and each installment's.
// Undo wrote the old ones back whatever they were by now, so a date somebody had set since was lost and nothing said so.
//
//   what leaves a pledge alone   one of its dates isn't the one the fix wrote; an installment the fix moved is gone (a new schedule),
//                                or the pledge is; or Data health has moved the pledge again since, which is the newer press's to undo
//   whole or not at all          a pledge and its installments go back together, so it never has dates from two different times
//   asked once                   undone_at is set on every row of the press. On one left alone it is the row's own created_at, so a
//                                date nobody put back can be told apart. Offered again, the old date could go over a later choice
//   asks before it emails        a date that is past again makes the pledge late, and the reminder pass emails that donor, now or on the next step's day. So it
//                                counts them first, changes nothing, and waits for her yes
"use strict";
const { queryTx, withTransaction } = require("../db/query");
const { orgRow } = require("../core/orgRow"), { peopleById } = require("../core/peopleById");
const { wouldGo } = require("../core/planTold");
const { overdueByPledge } = require("./overdueNow"), FR = require("../core/firstReminder");
const donorMailDecision = (...a) => require("../boot/share").ctx.donorMailDecision(...a);

const PRESS = "SELECT f.* FROM pledge_date_fixes f WHERE f.org_id = ? AND f.batch_id = ? AND f.undone_at IS NULL";

const num = v => v.toLocaleString("en-US");
// The words, with how many pledges went back and how many stay.
function words(back, left) {
  if (!back) return "Nothing was undone. These dates were changed since.";
  return `Undone. ${num(back)} ${back === 1 ? "pledge is back as it was" : "pledges are back as they were"}.`
    + (left ? ` ${num(left)} ${left === 1 ? "was changed since, so it stays as it is" : "were changed since, so they stay as they are"}.` : "");
}

// A pledge recorded in the last 14 days has its first reminder later than the rest (FIX-246).
const askWords = (donors, emails, later) => `${num(donors)} ${donors === 1 ? "donor" : "donors"} will get ${donors === emails ? "a pledge reminder" : `${num(emails)} pledge reminders`} in the next ${later ? "two weeks" : "few days"}, because these dates have passed. Undo anyway?`;

// Which of these pledges the next reminder passes email, by the rule of the pass itself (processPledgeReminders,
// server/boot/helpers-7.js): open, promised by the donor, not from a file, somebody on file, late today, and never reminded or with a
// step left, whichever day it falls on (days 0, 3, 7 and 14). fix291Checks.js holds the count to what the pass really sends. Read inside the save.
async function remindable(q, orgId, ids) {
  const { org, today } = await orgRow(q, orgId);
  if (!ids.length || org.pledge_reminder_enabled === false) return [];
  const open = await q(`SELECT p.id, p.amount, p.due_date, p.donor_id, p.created_at, p.reminder_step FROM pledges p
     WHERE p.org_id = ? AND p.id = ANY(?) AND p.status = 'open' AND COALESCE(p.is_match, false) = false AND p.import_id IS NULL
       AND (p.first_overdue_at IS NULL OR p.next_reminder_at IS NOT NULL)`, [orgId, ids]);
  const who = new Map((await peopleById(q, orgId, "d.id, d.email, d.is_sample, d.deleted_at", [...new Set(open.map(p => p.donor_id))])).map(d => [d.id, d]));
  const late = await overdueByPledge(q, orgId, open, today);
  return open.map(p => ({ ...p, donor: who.get(p.donor_id), waits: FR.waits(p, org, today) }))
    .filter(p => p.donor && p.donor.email && p.donor.is_sample !== true && !p.donor.deleted_at && (late.get(p.id) || {}).overdue);
}
// …and of those, whose email would go: the donor's own marks, then the organization's switch for pledge reminders.
async function wouldBeEmailed(orgId, pledges) {
  const goes = new Map();
  for (const p of pledges) if (!goes.has(p.donor_id)) goes.set(p.donor_id, (await donorMailDecision("pledge_reminder", p.donor.email, orgId, { donorId: p.donor_id })).send
    && await wouldGo({ orgId, kind: "pledge_reminder", to: p.donor.email }));
  return pledges.filter(p => goes.get(p.donor_id));
}

// The whole press. Asked first, it is made, counted and taken back, so the count is of the pledges as the Undo leaves them.
class NotYet extends Error {}
async function undo(orgId, batchId, confirmed = false) {
  if (!confirmed) {
    let late = [];
    try {
      return await withTransaction(async client => {
        const q = (sql, params) => queryTx(client, sql, params);
        const already = new Set((await remindable(q, orgId, (await q(PRESS, [orgId, batchId])).map(f => f.pledge_id))).map(p => p.id));
        const out = await putBack(client, orgId, batchId);
        late = out ? (await remindable(q, orgId, out.back)).filter(p => !already.has(p.id)) : [];   // late either way: not this Undo's doing
        if (late.length) throw new NotYet();
        return out;
      });
    } catch (e) { if (!(e instanceof NotYet)) throw e; }
    const told = await wouldBeEmailed(orgId, late), donors = new Set(told.map(p => p.donor_id)).size;
    if (donors) return { ask: askWords(donors, told.length, told.some(p => p.waits)), donors, reminders: told.length };
  }
  return withTransaction(client => putBack(client, orgId, batchId));
}

// Her presses of the last `days` that nobody has undone, for Recent changes.
const recent = (q, orgId, userId, days, limit) => q(`SELECT f.batch_id, MIN(f.created_at) AS at, COUNT(DISTINCT f.pledge_id)::int AS n FROM pledge_date_fixes f
   WHERE f.org_id = ? AND f.created_by = ? AND f.undone_at IS NULL AND f.created_at > NOW() - make_interval(days => ?)
   GROUP BY f.batch_id ORDER BY at DESC LIMIT ?`, [orgId, userId, days, limit]);

// Inside the save. Null when there is nothing to undo; else how many pledges went back, whose, how many were left, and the line.
async function putBack(client, orgId, batchId) {
  const press = [orgId, batchId];
  // Held first, installments before their pledge as a new schedule takes them, so what the next statement reads is what it writes over.
  if (!(await queryTx(client, `${PRESS} ORDER BY f.id FOR UPDATE`, press)).length) return null;
  await queryTx(client, "SELECT id FROM pledge_installments WHERE org_id = ? AND pledge_id IN (SELECT pledge_id FROM pledge_date_fixes WHERE org_id = ? AND batch_id = ?) ORDER BY id FOR UPDATE", [orgId, ...press]);
  await queryTx(client, "SELECT id FROM pledges WHERE org_id = ? AND id IN (SELECT pledge_id FROM pledge_date_fixes WHERE org_id = ? AND batch_id = ?) ORDER BY id FOR UPDATE", [orgId, ...press]);
  // One statement decides and writes: a pledge goes back when every date the press wrote on it is still there.
  const rows = await queryTx(client, `
    WITH press AS (${PRESS}),
    whole AS (
      SELECT f.pledge_id FROM press f
        LEFT JOIN pledges p ON f.installment_id IS NULL AND p.id = f.pledge_id AND p.org_id = f.org_id
        LEFT JOIN pledge_installments i ON i.id = f.installment_id AND i.pledge_id = f.pledge_id AND i.org_id = f.org_id
       GROUP BY f.pledge_id
      HAVING BOOL_AND(CASE WHEN f.installment_id IS NULL THEN p.id IS NOT NULL AND LEFT(COALESCE(p.due_date, ''), 10) = f.after_due ELSE COALESCE(i.due_date = f.after_due, false) END)
         AND NOT EXISTS (SELECT 1 FROM pledge_date_fixes n WHERE n.org_id = MIN(f.org_id) AND n.pledge_id = f.pledge_id AND n.batch_id <> MIN(f.batch_id)
                            AND (n.undone_at IS NULL OR n.undone_at = n.created_at) AND n.created_at > MAX(f.created_at))),
    inst AS (UPDATE pledge_installments i SET due_date = f.before_due FROM press f JOIN whole w ON w.pledge_id = f.pledge_id WHERE i.id = f.installment_id AND i.org_id = f.org_id),
    own AS (UPDATE pledges p SET due_date = f.before_due, updated_at = NOW() FROM press f JOIN whole w ON w.pledge_id = f.pledge_id
             WHERE f.installment_id IS NULL AND f.before_due <> f.after_due AND p.id = f.pledge_id AND p.org_id = f.org_id),
    asked AS (UPDATE pledge_date_fixes x SET undone_at = CASE WHEN x.pledge_id IN (SELECT pledge_id FROM whole) THEN NOW() ELSE x.created_at END
               FROM press f WHERE x.id = f.id AND x.org_id = f.org_id)
    SELECT DISTINCT f.pledge_id, w.pledge_id IS NOT NULL AS back, p.donor_id
      FROM press f LEFT JOIN whole w ON w.pledge_id = f.pledge_id LEFT JOIN pledges p ON p.id = f.pledge_id AND p.org_id = f.org_id`, press);
  const back = rows.filter(r => r.back), left = rows.length - back.length;
  return { undone: back.length, left, back: back.map(r => r.pledge_id), donorIds: [...new Set(back.map(r => r.donor_id))], sentence: words(back.length, left) };
}

require("../core/pledgeDateFixes").register({ undo, recent });
module.exports = { undo, recent };
