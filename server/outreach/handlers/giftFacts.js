// JOBS-1 · THE FACTS A GIFT'S TRIGGERS ARE DECIDED ON (not a handler: the
// sequences and journeys handlers share it).
//
// recordGift states them in its event once the rollup has happened, which is
// where the triggers always read them: "first gift" is gift_count reaching 1,
// "lapsed return" a lapsed status at the moment the gift landed. A handler
// that runs later must not read them again, or a second gift that landed in
// between would make the first one look like a next gift.
//
// An event whose door died before stating them (not `ready`) is decided on the
// record as it stands now, which is the best answer left.
//
// FIX-282 · A GIFT THAT WAITED, OR WHOSE PERSON CHANGED, IS JUDGED WHEN IT RUNS. The facts saved with a gift that waits for its day or
// for a yes say nobody had given (it counted nowhere, so not even itself: a first gift never started a welcome), and the facts saved
// before a merge are the other record's. For those, and only those, `judged` asks again, for the person the gift is on now.
"use strict";
const { PAID_AN_INSTALLMENT } = require("../../core/incomeKinds");
const { wasPutBack } = require("../../core/planBack");
const { giftPlace, CAME_BEFORE } = require("../../../shared/numbers/giftCount");
const { LAPSED_DAYS } = require("../../../shared/numbers/lapseRule");
const { addDays } = require("../../../shared/numbers/orgTime");

// A gift removed before its handlers ran (an undo, a delete) starts nothing.
async function giftFacts(p, { query }) {
  const [g] = await query(`SELECT id, recurring_subscription_id AS plan FROM gifts WHERE id = ? AND org_id = ?`, [p.giftId, p.orgId]);
  if (!g) return null;
  // FIX-161: a plan Steward lost track of and put back isn't new, and neither is whoever gives it.
  if (g.plan && await wasPutBack(p.orgId, g.plan)) p = { ...p, planPutBack: true };
  if (p.ready) return judged(p, query);
  const [d] = await query(
    `SELECT d.gift_count, d.stage, d.status, d.stripe_subscription_status,
            (SELECT COUNT(*)::int FROM gifts x WHERE x.org_id = d.org_id AND x.donor_id = d.id AND x.id <> ?
                AND (x.notes ILIKE '%recurring%' OR x.type = 'recurring')) AS prior_recurring_noted,
            (SELECT COUNT(*)::int FROM gifts x WHERE x.org_id = d.org_id AND x.donor_id = d.id AND x.id <> ? AND x.amount > 0
                AND (x.recurring_subscription_id IS NOT NULL OR x.type = 'recurring')) AS prior_recurring,
            EXISTS (SELECT 1 FROM gifts x WHERE x.id = ? AND ${PAID_AN_INSTALLMENT("x")}) AS installment
       FROM donors d WHERE d.id = ? AND d.org_id = ?`, [p.giftId, p.giftId, p.giftId, p.donorId, p.orgId]);
  if (!d) return null;
  return { ...p, giftCount: Number(d.gift_count), status: d.status, stage: d.stage, subscriptionStatus: d.stripe_subscription_status || null,
           priorRecurringNoted: d.prior_recurring_noted, priorRecurring: d.prior_recurring, appliedInstallment: d.installment,
           appliedMembership: false };
}

async function judged(p, query) {
  // Every merge onto this person since the gift was saved, or undone since: the gift may be the kept record's own, and its facts
  // from before somebody who had already given was merged in.
  const merges = await query(
    `SELECT m.kept_before->>'stage' AS k_stage, m.kept_before->>'status' AS k_status, m.merged_before->>'stage' AS m_stage, m.merged_before->>'status' AS m_status
       FROM gifts g JOIN donor_merges m ON m.org_id = g.org_id AND m.kept_id = g.donor_id AND (m.created_at >= g.created_at OR m.undone_at >= g.created_at)
      WHERE g.id = ? AND g.org_id = ?`, [p.giftId, p.orgId]);
  if (!p.movedFrom && p.dayCame !== true && !merges.length) return p;
  const at = await giftPlace(query, p.orgId, p.giftId);
  if (!at) return p;   // no date: nobody can say what came before it
  const [d] = await query(
    `SELECT LEFT(g.date, 10) AS day, d.stage, d.status, d.stripe_subscription_status AS sub,
            (SELECT array_agg(DISTINCT c.trigger_key) FROM cultivation_plans c WHERE c.org_id = g.org_id AND c.donor_id = g.donor_id AND c.source_gift_id = g.id) AS started,
            (SELECT COUNT(*)::int FROM gifts x WHERE x.org_id = g.org_id AND x.donor_id = g.donor_id AND x.id <> g.id
                AND ${CAME_BEFORE("x", "g")} AND (x.notes ILIKE '%recurring%' OR x.type = 'recurring')) AS noted,
            (SELECT COUNT(*)::int FROM gifts x WHERE x.org_id = g.org_id AND x.donor_id = g.donor_id AND x.id <> g.id AND x.amount > 0
                AND ${CAME_BEFORE("x", "g")} AND (x.recurring_subscription_id IS NOT NULL OR x.type = 'recurring')) AS monthly
       FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id WHERE g.id = ? AND g.org_id = ?`, [p.giftId, p.orgId]);
  if (!d) return p;
  // What this gift has already started stands: a second run after a merge must not add a next-gift journey to its welcome.
  const started = d.started || [];
  const giftCount = started.includes("first_gift") ? 1 : started.includes("next_gift") || started.includes("lapsed_return") ? Math.max(2, at.place) : at.place;
  const counts = { ...p, giftCount, subscriptionStatus: p.subscriptionStatus || d.sub || null, priorRecurringNoted: d.noted, priorRecurring: d.monthly };
  // It only waited: its person was marked Lapsed or not when it was saved, which is what any other gift goes by.
  if (!p.movedFrom && !merges.length) return counts;
  // Back after lapsing, once somebody was merged: one of the records was marked Lapsed, and neither had given in the year before this gift.
  const marked = [p, d, ...merges.flatMap(m => [{ stage: m.k_stage, status: m.k_status }, { stage: m.m_stage, status: m.m_status }])].some(x => x.stage === "lapsed" || x.status === "lapsed");
  const cameBack = marked && !!at.lastDate && at.lastDate <= addDays(d.day, -LAPSED_DAYS);
  const not = v => (v === "lapsed" ? null : v || null);
  return { ...counts, status: cameBack ? "lapsed" : not(p.status), stage: cameBack ? "lapsed" : not(p.stage) };
}

// The live gift triggers: never for history, an import, or a gift already
// thanked elsewhere (FIX-36, SEND-GATE-1, FIX-37).
// FLOWS-14 (W-1116-Fundraising-15X): a refund is recorded through recordGift as a negative
// row and is never a gift, so it fires no gift trigger (first gift, next gift, a sequence's).
const fires = (p) => !p.oldHistory && !p.thankedElsewhere && !p.fromImport && Number(p.amount) > 0;

module.exports = { giftFacts, fires };
