// server/figures/recurring.js · HOUSE-1 item 4. THE RECURRING FIGURE SOURCES.
//
// figureSources.js (FIX-2 A, "every number opens") split by domain, moved
// VERBATIM: each piece below is marked "// SPLIT-2 figureSources.js piece N"
// and readSource("figureSources.js") (scripts/lib/readSource.js) lays the
// pieces back in N order, which is figureSources.js as it was. The lines
// outside the pieces only wire the files together.
"use strict";
const { inOrgDays, orgDayOf, money, MONTHLY, STATUS_WORD } = require("./engine");
// NUMBERS-13 item 2: "running" and the month are the one headline's rule (shared/numbers/recurringPlans.js).
const RP = require("../../shared/numbers/recurringPlans");
const { PERSON } = require("../../shared/numbers/households");
const PLAN_ROWS = (amount, where) => `SELECT p.id, (CASE WHEN p.source = 'offline' THEN 'offline_plan' ELSE 'subscription' END) AS type, p.donor_id, d.name,
         ${require("../../shared/numbers/orgTime").orgDayTextSql("p.created_at", "p.org_id")} AS date, ${amount} AS amount,
         (CASE p.every WHEN 'year' THEN 'Yearly' WHEN 'quarter' THEN 'Quarterly' WHEN 'week' THEN 'Weekly' ELSE 'Monthly' END) || ' · ' || (CASE WHEN p.source = 'offline' THEN 'offline, recorded by staff' ELSE p.standing END) AS detail
    FROM ${RP.PLANS()} p JOIN donors d ON d.id = p.donor_id AND d.org_id = p.org_id
   WHERE p.org_id = ? AND ${PERSON("d")} AND ${where}`;
// FIX-88 item 4: where a plan stands, in the headline's own words (recurringPlans.js PLANS), so Reports' list and
// Fundraising's sentence count the same plans under the same names: charging + past due + offline = running.
const STANDING_SENTENCES = {
  charging: "Every recurring plan whose card is charging today.",
  past_due: "Every recurring plan whose last charge didn't go through and is being tried again. It is still counted as running.",
  offline: "Every offline plan recorded by staff that is active today.",
  paused: "Every recurring plan paused today. Paused plans are not running.",
  ended: "Every recurring plan that has ended, and any whose first charge never went through.",
};
// Each piece is [its place in the original order, its sources].
module.exports = [
[20, {
// SPLIT-2 figureSources.js piece 20

  // ── MONTHLY GIVING ───────────────────────────────────────────────────────
  recurring: {
    label: "Monthly gifts",
    measure: () => "count",
    params: { status: "word", standing: "word", endedSince: "date", recoveredSince: "date" },
    sentence: (p, dd) => p.endedSince ? `Every monthly gift that ended on or after ${dd(p.endedSince)}.`
      : p.recoveredSince ? `Every monthly gift whose card failed and then charged again, on or after ${dd(p.recoveredSince)}.`
      : p.standing ? STANDING_SENTENCES[p.standing] || "Every recurring plan that stands here today."
      : p.status === "running" ? "Every recurring plan running today: a card charging or past due, or an offline plan recorded by staff. Paused and ended plans are not counted."
      : p.status === "offline" ? "Every offline plan recorded by staff that is active today."
      : p.status === "giving" ? "Every monthly gift charging successfully today."
      : p.status ? "Every monthly gift in this state today." : "Every monthly gift on file.",
    sql: (orgId, p) => {
      if (p.status === "running" || p.status === "offline")
        return { sql: PLAN_ROWS("ROUND(p.amount, 2)", p.status === "running" ? "p.running" : "p.standing = 'offline'"), args: [orgId] };
      if (p.standing) return { sql: PLAN_ROWS("ROUND(p.amount, 2)", "p.standing = ?"), args: [orgId, p.standing.replace(/_/g, " ")] };
      const args = [orgId];
      let w = "";
      if (p.status === "giving") w += " AND s.status IN ('active','recovered')";
      else if (p.status) { w += " AND s.status = ?"; args.push(p.status); }
      if (p.endedSince) { w += " AND s.status = 'canceled' AND s.canceled_at >= ?"; args.push(p.endedSince); }
      if (p.recoveredSince) { w += " AND s.status = 'recovered' AND s.recovered_at >= ?"; args.push(p.recoveredSince); }
      return {
        sql: `SELECT s.id, 'subscription' AS type, s.donor_id, d.name, ${require("../../shared/numbers/orgTime").orgDayTextSql("s.created_at", "s.org_id")} AS date,
                     ROUND(s.amount::numeric, 2) AS amount,
                     (CASE WHEN s.interval = 'year' THEN 'Yearly' ELSE 'Monthly' END) || ' · ' || ${STATUS_WORD} AS detail
                FROM recurring_subscriptions s LEFT JOIN donors d ON d.id = s.donor_id AND d.org_id = s.org_id
               WHERE s.org_id = ?${w}`,
        args,
      };
    },
  },
  "recurring-monthly": {
    label: "Monthly giving",
    measure: () => "sum",
    params: {},
    sentence: () => "Every recurring plan running today (a card charging or past due, or an offline plan recorded by staff), at what it brings in each month. A yearly plan counts as a twelfth of its amount. Paused plans are not counted.",
    sql: orgId => ({
      sql: PLAN_ROWS("p.monthly", "p.running"),
      args: [orgId],
      order: "amount DESC, id",
    }),
  },
  // PARITY-4 Part 1 · CARDS THE BANK UPDATED. Stripe's card updater replaces a
  // reissued or expired card at the network and says so with
  // payment_method.automatically_updated (routes/webhooks.js logs each one as a
  // card_auto_updated recovery event). One row per monthly gift still giving
  // whose card was updated on or after `since`, at what it brings in a month:
  // the count is the rows, the money is their sum, from this one filter.
  "cards-auto-updated": {
    label: "Cards updated automatically",
    measure: p => p.measure || "sum",
    params: { since: "date:required", measure: "measure" },
    sentence: (p, dd) => `Monthly gifts still giving whose card the bank updated by itself on or after ${dd(p.since)}, at what each brings in a month. A yearly gift counts as a twelfth of its amount.`,
    sql: (orgId, p) => ({
      sql: `SELECT s.id, 'subscription' AS type, s.donor_id, d.name, ${orgDayOf('u.at', 's')} AS date,
                   ${MONTHLY} AS amount,
                   'Card updated by the bank' || COALESCE(', ends ' || u.last4, '') || COALESCE(', exp ' || u.exp, '') AS detail
              FROM recurring_subscriptions s
              JOIN (SELECT pre.subscription_id, MAX(pre.created_at) AS at,
                           (ARRAY_AGG(pre.detail->>'last4' ORDER BY pre.created_at DESC))[1] AS last4,
                           (ARRAY_AGG(pre.detail->>'exp' ORDER BY pre.created_at DESC))[1] AS exp
                      FROM payment_recovery_events pre
                     WHERE pre.org_id = ? AND pre.type = 'card_auto_updated' AND ${inOrgDays('pre.created_at', 'pre', '?', null)}
                     GROUP BY pre.subscription_id) u ON u.subscription_id = s.stripe_subscription_id
              LEFT JOIN donors d ON d.id = s.donor_id AND d.org_id = s.org_id
             WHERE s.org_id = ? AND s.status IN ('active','recovered')`,
      args: [orgId, p.since, orgId],
      order: "amount DESC, id",
    }),
  },
// SPLIT-2 end
}],
[22, {
// SPLIT-2 figureSources.js piece 22
  "recurring-change": {
    label: "Change in monthly giving",
    measure: () => "sum",
    params: { since: "date:required" },
    sentence: (p, dd) => `Monthly gifts started on or after ${dd(p.since)}, at what each adds a month, less those that ended in the same time.`,
    sql: (orgId, p) => ({
      sql: `SELECT s.id || ':started' AS id, 'subscription' AS type, s.donor_id, d.name, ${orgDayOf('s.created_at', 's')} AS date,
                   ${MONTHLY} AS amount, 'Started' AS detail
              FROM recurring_subscriptions s LEFT JOIN donors d ON d.id = s.donor_id AND d.org_id = s.org_id
             WHERE s.org_id = ? AND ${inOrgDays('s.created_at', 's', '?', null)}
            UNION ALL
            SELECT s.id || ':ended', 'subscription', s.donor_id, d.name, ${orgDayOf('s.canceled_at', 's')},
                   -${MONTHLY}, 'Ended'
              FROM recurring_subscriptions s LEFT JOIN donors d ON d.id = s.donor_id AND d.org_id = s.org_id
             WHERE s.org_id = ? AND ${inOrgDays('s.canceled_at', 's', '?', null)}`,
      args: [orgId, p.since, orgId, p.since],
    }),
  },
  "recurring-months": {
    label: "Months on file",
    measure: () => "avg",
    amountKind: "months",
    params: {},
    sentence: () => "Every monthly gift charging successfully today, with how many months it has been giving.",
    sql: orgId => ({
      sql: `SELECT s.id, 'subscription' AS type, s.donor_id, d.name, ${require("../../shared/numbers/orgTime").orgDayTextSql("s.created_at", "s.org_id")} AS date,
                   (EXTRACT(EPOCH FROM (NOW() - s.created_at)) / 2629800.0)::numeric AS amount, 'Months giving' AS detail
              FROM recurring_subscriptions s LEFT JOIN donors d ON d.id = s.donor_id AND d.org_id = s.org_id
             WHERE s.org_id = ? AND s.status IN ('active','recovered')`,
      args: [orgId],
      order: "amount DESC, id",
    }),
  },
// SPLIT-2 end
}],
];
