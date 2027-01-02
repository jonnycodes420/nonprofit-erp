// server/pledges/putAway.js · FIX-203. AFTER A WEEK OR MORE ARCHIVED: LATE PLEDGES AND FAILING CARDS.
//
// The money half of putting away what piled up (server/outreach/putAway.js has the other). No pledge is closed or changed, and no
// plan is canceled. What was due is compared with the moment of Restore, never with now.
"use strict";
const { query, run } = require("../db/query");
const T = require("../../shared/numbers/orgTime");
const REASON = "org_archived";

async function putAway(orgId, { wokeAt, lastDay }, { openSustainerLapseThread }) {
  const wokeDay = T.addDays(lastDay, 1);
  // A pledge that is late: the person writes, with Resend reminder. `reminders_put_away_at` is what the profile's sentence reads.
  const open = await query(`SELECT id, amount, due_date FROM pledges WHERE org_id=? AND status='open' AND import_id IS NULL AND COALESCE(is_match, false) = false
                              AND (first_overdue_at IS NULL OR next_reminder_at IS NOT NULL)`, [orgId]);
  const od = await require("./overdueNow").overdueByPledge(query, orgId, open, wokeDay);
  const late = open.filter(p => (od.get(p.id) || {}).overdue).map(p => p.id);
  if (late.length) await run(`UPDATE pledges SET first_overdue_at=COALESCE(first_overdue_at, NOW()), next_reminder_at=NULL, reminders_put_away_at=NOW(), updated_at=NOW() WHERE org_id=? AND id = ANY(?)`, [orgId, late]);
  // A card still failing, whose next email came due meanwhile: a call, not a fortnight of old emails. The call is opened first:
  // a job that stops between the two asks again, and a person has one open thread at most.
  for (const r of await query(`SELECT id, donor_id, amount, interval FROM recurring_subscriptions WHERE org_id=? AND status IN ('past_due','recovering') AND next_dunning_at <= ?`, [orgId, wokeAt])) {
    await openSustainerLapseThread(orgId, r.donor_id, { amount: r.amount != null ? require("../money/cents").storedCents(r.amount) / 100 : null, interval: r.interval, reason: REASON });
    await run(`UPDATE recurring_subscriptions SET next_dunning_at=NULL, updated_at=NOW() WHERE id=? AND next_dunning_at <= ?`, [r.id, wokeAt]);
  }
}
require("../orgs/comeBack").register("money", putAway);
