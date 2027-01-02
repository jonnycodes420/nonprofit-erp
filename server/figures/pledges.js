// server/figures/pledges.js · HOUSE-1 item 4. THE PLEDGES FIGURE SOURCES.
//
// figureSources.js (FIX-2 A, "every number opens") split by domain, moved
// VERBATIM: each piece below is marked "// SPLIT-2 figureSources.js piece N"
// and readSource("figureSources.js") (scripts/lib/readSource.js) lays the
// pieces back in N order, which is figureSources.js as it was. The lines
// outside the pieces only wire the files together.
"use strict";
const { CAMPAIGN_GIFT_MATCH, money, pledgesDueSql } = require("./engine");
// Each piece is [its place in the original order, its sources].
module.exports = [
[25, {
// SPLIT-2 figureSources.js piece 25

  // ── PLEDGES, GOALS, GRANTS, PIPELINE ────────────────────────────────────
  "pledges-open": {
    label: "Pledged, not yet paid",
    measure: () => "sum",
    params: { campaign: "id", donor: "id" },
    sentence: p => `Every open pledge${p.campaign ? " to this campaign" : ""}${p.donor ? " from this person" : " from a person still on file"}, at what is still to come on it. A pledge part-paid counts only the remainder.`,
    sql: (orgId, p) => require("../../shared/numbers/pledges").openRowsSql(orgId, p),   // PLEDGES-3: dated by the next installment, the five values said
  },
  "pledge-payments": {
    label: "Pledged and paid",
    measure: () => "sum",
    params: {},
    sentence: () => "Every gift that paid toward a pledge, whether or not that pledge is settled yet.",
    sql: orgId => ({
      sql: `SELECT g.id, 'gift' AS type, g.donor_id, d.name, g.date, ROUND(g.amount::numeric, 2) AS amount, 'Toward a pledge' AS detail
              FROM gifts g JOIN pledges p ON p.id = g.pledge_id AND p.org_id = g.org_id
              LEFT JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
             WHERE g.org_id = ? AND d.deleted_at IS NULL`,
      args: [orgId],
    }),
  },
// SPLIT-2 end
}],
[28, {
// SPLIT-2 figureSources.js piece 28
  // HOME-3 · "Are we on pace?": the pledged money due by a day (the end of the
  // fiscal year), beside the open balance over all years (pledges-open).
  "pledges-due": {
    label: "Pledged, due this year",
    measure: () => "sum",
    params: { to: "date:required" },
    sentence: (p, dd) => `What open pledges, from people still on file, were scheduled to pay by ${dd(p.to)} (overdue included), less what has been paid on them, never more than what is left on each. A pledge with no schedule counts what is left on it, by its due date.`,
    sql: (orgId, p) => pledgesDueSql(orgId, p.to, "<="),
  },
  // FUNDRAISING-2: the part of it already past due. Fundraising's Pledges,
  // its Overview and the event page read this beside pledges-due and
  // pledges-open (numbers.pledgeSummary).
  "pledges-overdue": {
    label: "Pledged, overdue",
    measure: () => "sum",
    params: { before: "date:required" },
    sentence: (p, dd) => `What open pledges, from people still on file, were scheduled to pay before ${dd(p.before)}, less what has been paid on them, never more than what is left on each. A pledge with no schedule counts what is left on it, by its due date.`,
    sql: (orgId, p) => pledgesDueSql(orgId, p.before, "<"),
  },
  "goal-raised": {
    label: "Raised toward the goal",
    measure: () => "sum",
    params: { campaign: "id:required", noGrants: "bool" },   // FIX-70: a public bar that leaves grants off opens the gifts alone
    sentence: p => p.noGrants ? "Every gift given to this goal, at the full amount the donor paid. Its grants are left off the public bar, so they are not here." : "Every gift given to this goal, at the full amount the donor paid, and every grant awarded toward it. Soft and matching credits are not counted.",
    sql: (orgId, p) => ({
      sql: `SELECT r.id, 'gift' AS type, g.donor_id, d.name, r.date,
                   ROUND(r.amount::numeric, 2) AS amount, 'Gift' AS detail
              FROM campaigns c
              JOIN gifts g ON g.org_id = c.org_id AND ${CAMPAIGN_GIFT_MATCH("g", "c")} ${require("../../shared/numbers/refunds").WITH_REFUNDS("g")}
              LEFT JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
             WHERE c.org_id = ? AND c.id = ?${p.noGrants ? "" : `
            UNION ALL
            SELECT gr.id, 'grant', gr.funder_donor_id, gr.funder, ${require("../../shared/numbers/orgTime").orgDayTextSql("gr.awarded_at", "gr.org_id")},
                   ROUND(COALESCE(gr.amount, 0)::numeric, 2), 'Grant awarded'
              FROM grants gr WHERE gr.org_id = ? AND gr.campaign_id = ? AND gr.awarded_at IS NOT NULL`}`,
      args: p.noGrants ? [orgId, p.campaign] : [orgId, p.campaign, orgId, p.campaign],
    }),
  },
// SPLIT-2 end
}],
[30, {
// SPLIT-2 figureSources.js piece 30
  // An umbrella goal's raised: its own gifts plus its children's, each once (FIX-49).
  "goal-rollup-raised": {
    label: "Raised across its goals",
    measure: () => "sum",
    params: { campaign: "id:required" },
    sentence: () => "Every gift and awarded grant given to this goal directly and to the goals it rolls up, each once, at the full amount the donor paid.",
    sql: (orgId, p) => ({
      // FIX-49: the parent's own gifts and its children's, each gift ONCE
      // (DISTINCT ON the gift) even when it matches two of those campaigns.
      sql: `SELECT * FROM (SELECT DISTINCT ON (r.id) r.id, 'gift' AS type, g.donor_id, d.name, r.date,
                   ROUND(r.amount::numeric, 2) AS amount, c.name AS detail
              FROM campaigns c
              JOIN gifts g ON g.org_id = c.org_id AND ${CAMPAIGN_GIFT_MATCH("g", "c")} ${require("../../shared/numbers/refunds").WITH_REFUNDS("g")}
              LEFT JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
             WHERE c.org_id = ? AND c.goal_amount > 0 AND (c.id = ? OR c.parent_goal_id = ?)
             ORDER BY r.id, (c.id = ?) DESC) gg
            UNION ALL
            SELECT gr.id, 'grant', gr.funder_donor_id, gr.funder, ${require("../../shared/numbers/orgTime").orgDayTextSql("gr.awarded_at", "gr.org_id")},
                   ROUND(COALESCE(gr.amount, 0)::numeric, 2), 'Grant awarded'
              FROM grants gr JOIN campaigns c ON c.id = gr.campaign_id AND c.org_id = gr.org_id
             WHERE gr.org_id = ? AND c.goal_amount > 0 AND (c.id = ? OR c.parent_goal_id = ?) AND gr.awarded_at IS NOT NULL`,
      args: [orgId, p.campaign, p.campaign, p.campaign, orgId, p.campaign, p.campaign],
    }),
  },
  "goal-rollup-progress": {
    label: "Progress across its goals",
    ratio: "share",
    params: { campaign: "id:required" },
    sentence: () => "What has been raised for this goal directly and across the goals it rolls up, each gift once, as a share of its own target.",
    parts: p => [
      { role: "numerator", label: "Raised", key: "goal-rollup-raised", params: { campaign: p.campaign } },
      { role: "denominator", label: "The goal", key: "campaign-goal", params: { campaign: p.campaign } },
    ],
  },
// SPLIT-2 end
}],
[32, {
// SPLIT-2 figureSources.js piece 32
  "goal-progress": {
    label: "Progress toward the goal",
    ratio: "share",
    params: { campaign: "id:required" },
    sentence: () => "What has been raised toward this goal, as a share of its target.",
    parts: p => [
      { role: "numerator", label: "Raised", key: "goal-raised", params: { campaign: p.campaign } },
      { role: "denominator", label: "The goal", key: "campaign-goal", params: { campaign: p.campaign } },
    ],
  },
// SPLIT-2 end
}],
];
