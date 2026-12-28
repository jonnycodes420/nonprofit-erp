// server/donors/offlineRoster.js · MONEY-4 (W-1107-Finance-24). EVERY PLAN ON RECURRING GIVING.
// FLOWS-19 item 2 (W-1118-Finance-24): a cancelled offline plan is listed too, under Canceled.
//
// A staff-recorded offline monthly plan (PLEDGES-2, offline_recurring_plans)
// never appeared in Recurring giving, which listed card subscriptions only.
// The list now carries every active plan, card and offline, with a Source,
// and MRR includes the offline plans, labeled: "$1,250 a month: $1,000 by
// card, $250 offline". An offline plan's monthly equivalent is its amount
// per period over the months in that period (weekly × 52 / 12).
//   OFFLINE_MRR_SQL   the offline monthly equivalent, in dollars, one row
//   offlineRosterRows(query, orgId, today)  roster rows shaped like a card plan's
"use strict";
const { planState, LABEL } = require("./offlinePlans");

const { OFFLINE_MRR_SQL, OFFLINE_ACTIVE, MONTHLY_OF } = require("../../shared/numbers/offlineMrr");
const INTERVAL = { weekly: "week", monthly: "month", quarterly: "quarter", annually: "year" };
// The roster's status for an offline plan: the same three words a card plan's row can carry.
// NUMBERS-13 item 2: a plan more than GRACE_DAYS past its date is Past due, the word and the filter a card's
// failure has; inside the grace it is Waiting, with the sentence that says why.
const OFFLINE_STATUS = st => st.status === "cancelled" ? "canceled" : st.status === "behind" ? "past_due" : st.status === "waiting" ? "waiting" : "active";

// HONEST-8 item 5 (fleet: "Deleting a donor erases its recurring plan from Recurring history: the Wave 15 canceled $17 plan
// row is gone ... while gift history survives in Trash counts"): a cancelled plan whose person is in the Trash stays in
// Recurring history, said so; Restore brings the person back and the note goes. Plan rows are never touched by a delete.
// FIX-151: a card plan that still runs, or is paused, for somebody in the Trash says what the card can still do. An erased
// person is named nowhere and can't be restored, so their plan can only be canceled.
// Told by `erased`, not by the Trash: erasing somebody on file leaves them out of the Trash and their plan running.
const trashNote = (inTrash, name, plan = null) => (inTrash || (plan && plan.erased)) && plan && plan.canCharge
  ? { inTrash: !!inTrash, erased: !!plan.erased, trashLive: true, canRestore: !plan.erased,
      trashNote: `${plan.erased ? "This person was erased" : "In the Trash"}, ${plan.paused ? "and this plan is paused. It can start charging again." : "but the plan is still running and the card can be charged."} ${plan.erased ? "Cancel the plan." : "Restore them, or cancel the plan."}` }
  : inTrash
  ? { inTrash: true, trashNote: `${name || "This person"} is in the Trash, and this plan is with them. Restore them to bring it back to their record.` }
  : { inTrash: false };

// FIX-151: may Steward write to somebody in the Trash, or erased, that their plan is canceled? The mail gates read only people
// on file, so the person's own marks are read here, by the Cancel confirm and by the cancel itself. The gates still decide after.
const offFile = r => !!(r.in_trash || r.erased);
const mayTell = r => !!r.donor_email && !r.erased && !r.is_sample && !r.deceased && !r.email_unreachable && !r.auto_email_never;

async function offlineRosterRows(query, orgId, today) {
  const plans = await query(
    `SELECT pl.id, ${require("../../shared/numbers/giftPerson").PERSON_ID("d", "pl.donor_id")} AS donor_id, pl.amount::float AS amount, pl.frequency, pl.start_date, pl.end_date, pl.status, pl.fund_id, pl.method,
            pl.created_at, pl.canceled_at, ${require("../../shared/numbers/giftPerson").PERSON_NAME("d")} AS donor_name, d.email AS donor_email, f.name AS fund_name, (d.deleted_at IS NOT NULL) AS in_trash
       FROM offline_recurring_plans pl
       JOIN donors d ON d.id = pl.donor_id AND d.org_id = pl.org_id AND (d.deleted_at IS NULL OR pl.status = 'cancelled')
       LEFT JOIN fin_funds f ON f.id = pl.fund_id AND f.org_id = pl.org_id
      WHERE pl.org_id = ? AND (${OFFLINE_ACTIVE("pl")} OR pl.status = 'cancelled')
      ORDER BY pl.created_at DESC`, [orgId, today]);
  if (!plans.length) return [];
  const { MONEY_SUM, GIFT } = require("../../shared/numbers/money");
  const pays = await query(
    `SELECT g.offline_plan_id AS id, ${MONEY_SUM("g")} AS total, COUNT(*) FILTER (WHERE ${GIFT("g")})::int AS cnt,
            json_agg(json_build_object('amount', g.amount) ) FILTER (WHERE ${GIFT("g")}) AS paid
       FROM gifts g WHERE g.org_id = ? AND g.offline_plan_id = ANY(?::text[]) GROUP BY g.offline_plan_id`, [orgId, plans.map(p => p.id)]);
  const by = new Map(pays.map(p => [p.id, p]));
  return plans.map(p => {
    const pay = by.get(p.id) || {};
    const st = planState(p, (pay.paid || []).map(x => ({ amount: Number(x.amount) })), today);
    return {
      id: p.id, source: "offline", sourceLabel: LABEL, donorId: p.donor_id, donorName: p.donor_name, donorEmail: p.donor_email,
      amount: p.amount, interval: INTERVAL[p.frequency] || p.frequency, frequency: p.frequency,
      // FLOWS-19 item 2: a cancelled plan stays listed, with the status a cancelled card plan has
      // ("canceled", Stripe's word) and the day it was cancelled. MRR and the sustainer count read
      // OFFLINE_ACTIVE only (offlineMrr.js), so they still leave it out.
      status: OFFLINE_STATUS(st), displayStatus: OFFLINE_STATUS(st), canceledAt: p.canceled_at || null,
      fundId: p.fund_id || null, fundName: p.fund_name || null, method: p.method || null,
      nextChargeAt: st.nextExpected, startedAt: p.start_date, totalGiven: Number(pay.total) || 0, linkedGiftCount: Number(pay.cnt) || 0,
      stateSentence: st.sentence, pendingProposal: null, ...trashNote(p.in_trash, p.donor_name),
    };
  });
}

// The roster: the card plans marked as such, then every active offline plan.
async function withOffline(query, orgId, today, cardRows) {
  for (const r of cardRows) { r.source = "card"; r.sourceLabel = "Card on file · Stripe"; }
  const rows = [...cardRows, ...(await offlineRosterRows(query, orgId, today))];
  // FIX-87 item 5: a plan whose gift was removed says what it charged, never "No gifts yet".
  const PH = require("./planHistory"), removed = await PH.removedByPlan(orgId, rows.map(r => r.id));
  // FIX-89 item 6: what the plan charged is every charge, a removed gift's too, so removing a gift never rewrites the plan.
  // totalGiven and linkedGiftCount stay the gifts on file, which is what every money total counts.
  for (const r of rows) {
    const gone = removed.get(r.id);
    r.removedLine = PH.removedLine(gone, { offline: r.source === "offline" });
    r.chargedTotal = (Math.round((r.totalGiven || 0) * 100) + (gone ? gone.cents : 0)) / 100;
    r.chargedCount = (r.linkedGiftCount || 0) + (gone ? gone.count : 0);
  }
  // FLOWS-19 item 2: the day a plan was cancelled, in the org's own calendar (an 11pm Eastern
  // cancel is that day, not the next day in UTC). The screen reads `canceledOn`.
  const [o] = rows.some(r => r.canceledAt) ? await query("SELECT timezone FROM orgs WHERE id=?", [orgId]) : [];
  for (const r of rows) r.canceledOn = r.canceledAt ? require("../../shared/numbers/orgTime").orgToday({ timezone: o && o.timezone }, new Date(r.canceledAt)) : null;   // ORG_TZ_SEAM_OK
  return rows;
}
// NUMBERS-13 item 2: MRR with the offline plans is shared/numbers/recurringPlans.js recurringHeadline.
// HONEST-8 item 3 (fleet: the Recurring banner read "Nothing needs you" while the Rufus plan on the same page was past
// due): an offline plan past due on its card is past due on the banner, by the same rows and rule (planState).
async function offlinePastDue(query, orgId, today) {
  return (await offlineRosterRows(query, orgId, today)).filter(r => r.displayStatus === "past_due")
    .map(r => ({ id: r.id, donorId: r.donorId, donorName: r.donorName, amount: r.amount, interval: r.interval, detail: r.stateSentence || null }));
}

module.exports = { offFile, mayTell, offlinePastDue, offlineRosterRows, withOffline, trashNote, OFFLINE_MRR_SQL, OFFLINE_ACTIVE, MONTHLY_OF };
