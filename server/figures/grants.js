// server/figures/grants.js · HOUSE-1 item 4. THE GRANTS FIGURE SOURCES.
//
// figureSources.js (FIX-2 A, "every number opens") split by domain, moved
// VERBATIM: each piece below is marked "// SPLIT-2 figureSources.js piece N"
// and readSource("figureSources.js") (scripts/lib/readSource.js) lays the
// pieces back in N order, which is figureSources.js as it was. The lines
// outside the pieces only wire the files together.
"use strict";
const { query, CAMPAIGN_GIFT_MATCH, orgTime, FigureParamError, grantShapeMod, grantMsMod, GRANT_DEADLINE_WINDOWS, grantBaseSql, funderTypeFilter, funderTypeWords, figure } = require("./engine");
let _gs = null;
require("./engine")._gsReady.then(m => (_gs = m));   // HOUSE-1: set when the engine's is
// Each piece is [its place in the original order, its sources].
module.exports = [
[29, {
// SPLIT-2 figureSources.js piece 29
  grant: {
    label: "The grant",
    measure: () => "sum",
    params: { id: "id:required" },
    sentence: () => "The grant as it stands on its record, at the amount it asks for.",
    sql: (orgId, p) => ({
      sql: `SELECT gr.id, 'grant' AS type, gr.funder_donor_id AS donor_id, gr.funder AS name, gr.deadline AS date,
                   ROUND(COALESCE(gr.amount, 0)::numeric, 2) AS amount, gr.program AS detail
              FROM grants gr WHERE gr.org_id = ? AND gr.id = ?`,
      args: [orgId, p.id],
    }),
  },
  "campaign-goal": {
    label: "The goal",
    measure: () => "sum",
    params: { campaign: "id:required" },
    sentence: () => "The target set on this goal's record.",
    sql: (orgId, p) => ({
      sql: `SELECT c.id, 'goal' AS type, NULL::text AS donor_id, c.name, c.end_date AS date,
                   ROUND(c.goal_amount::numeric, 2) AS amount, 'Target' AS detail
              FROM campaigns c WHERE c.org_id = ? AND c.id = ? AND c.goal_amount IS NOT NULL`,
      args: [orgId, p.campaign],
    }),
  },
  "grants-due": {
    label: "Grant deadlines",
    measure: p => p.measure || "count",
    params: { from: "date:required", to: "date:required", measure: "measure", unsent: "bool" },
    // FIX-243: `unsent` leaves out a grant already sent in, whose deadline going by is not one she missed.
    sentence: (p, dd) => `Every grant still being pursued${p.unsent === true ? ", and not sent in yet," : ""} whose deadline ${p.unsent === true ? "fell" : "falls"} ${dd(p.from)} to ${dd(p.to)}. A grant already awarded or closed is not listed.`,
    sql: (orgId, p) => ({
      sql: `SELECT gr.id, 'grant' AS type, gr.funder_donor_id AS donor_id, gr.funder AS name, gr.deadline AS date,
                   ROUND(COALESCE(gr.amount, 0)::numeric, 2) AS amount, gr.program AS detail
              FROM grants gr
             WHERE gr.org_id = ? AND gr.deadline IS NOT NULL AND gr.deadline <> '' AND gr.deadline >= ? AND gr.deadline <= ?
               AND gr.status NOT IN ('awarded','reporting','active','closed','rejected','declined'${p.unsent === true ? ",'submitted','applied','draft','pending'" : ""})`,
      args: [orgId, p.from, p.to],
      order: "date ASC, id",
    }),
  },
  // FIX-27 Part 1: the Campaigns list and the campaign page open every
  // figure. The donor count is the people behind the gifts (grants are not
  // donors here), one row each with what they gave to it.
  "campaign-donors": {
    label: "Donors to this campaign",
    measure: () => "count",
    params: { campaign: "id:required" },
    sentence: () => "Each person who gave to this campaign, once, with what they gave to it in all.",
    sql: (orgId, p) => ({
      sql: `SELECT d.id, 'person' AS type, d.id AS donor_id, d.name, ${require("../../shared/numbers/notGivers").LAST_DAY("g")} AS date,
                   ROUND(SUM(${require("../../shared/numbers/refunds").KEPT_AMOUNT("g")})::numeric, 2) AS amount, 'Gave to this campaign' AS detail
              FROM campaigns c
              JOIN gifts g ON g.org_id = c.org_id AND ${CAMPAIGN_GIFT_MATCH("g", "c")}
              JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
             WHERE c.org_id = ? AND c.id = ?
             GROUP BY d.id, d.name HAVING BOOL_OR(${require("../../shared/numbers/money").GIFT("g")})`,   // FIX-70: a gift refunded in full takes its giver off, as on the page
      args: [orgId, p.campaign],
      order: "amount DESC NULLS LAST, id",
    }),
  },
  "campaign-grants": {
    label: "Grants awarded toward this campaign",
    measure: () => "sum",
    params: { campaign: "id:required" },
    sentence: () => "Every grant awarded toward this campaign.",
    sql: (orgId, p) => ({
      sql: `SELECT gr.id, 'grant' AS type, gr.funder_donor_id AS donor_id, gr.funder AS name, ${require("../../shared/numbers/orgTime").orgDayTextSql("gr.awarded_at", "gr.org_id")} AS date,
                   ROUND(COALESCE(gr.amount, 0)::numeric, 2) AS amount, 'Grant awarded' AS detail
              FROM grants gr WHERE gr.org_id = ? AND gr.campaign_id = ? AND gr.awarded_at IS NOT NULL`,
      args: [orgId, p.campaign],
    }),
  },
  // ── GRANTS-1 · THE GRANTS REPORTS SCREEN ────────────────────────────────
  // Every number on Grants → Reports (routes/grantReports.js GET
  // /grant-overview) is one of these, read through figure() there and opened
  // here, so the screen and the drawer are one computation.
  "grants-stage": {
    label: "Grants at this stage",
    measure: () => "sum",
    params: { status: "word:required" },
    sentence: p => {
      const s = _gs ? _gs.statusFor(p.status) : null;
      if (!s) return "Every grant at this stage.";
      const at = _gs.AWARDED_STATUS_KEYS.includes(s.key) ? "what the funder awarded" : "what was asked for";
      return `Every grant at ${s.label} (${s.blurb}), counted at ${at}. An older spelling of the stage counts here too.`;
    },
    sql: async (orgId, p) => {
      const G = await grantShapeMod();
      const key = G.normalizeStatus(p.status);
      if (!key) throw new FigureParamError("status is not a grant stage Steward knows.");
      return {
        sql: `SELECT g.id, 'grant' AS type, g.funder_donor_id AS donor_id, COALESCE(d.name, g.funder) AS name,
                     CASE WHEN g.awarded_at IS NOT NULL THEN ${require("../../shared/numbers/orgTime").orgDayTextSql("g.awarded_at", "g.org_id")} ELSE NULLIF(g.deadline, '') END AS date,
                     g.pv AS amount, g.program AS detail
                FROM ${grantBaseSql(G)} g
                LEFT JOIN donors d ON d.id = g.funder_donor_id AND d.org_id = g.org_id
               WHERE g.st = ?`,
        args: [orgId, key],
        order: "amount DESC NULLS LAST, id",
      };
    },
  },
  "grants-awarded-year": {
    label: "Awarded this year",
    measure: () => "sum",
    params: { from: "date:required", to: "date:required", fiscal: "bool" },
    sentence: (p, dd) => `Every grant marked awarded ${dd(p.from)} to ${dd(p.to)}${p.fiscal ? ", your fiscal year" : ""}, at what the funder awarded. It stays counted when the grant moves on to Reporting or Closed.`,
    sql: async (orgId, p) => {
      const G = await grantShapeMod();
      const [o] = await query(`SELECT timezone FROM orgs WHERE id = ?`, [orgId]);
      const tz = orgTime.normalizeTimezone(o && o.timezone);
      return {
        sql: `SELECT g.id, 'grant' AS type, g.funder_donor_id AS donor_id, COALESCE(d.name, g.funder) AS name,
                     TO_CHAR(g.awarded_at AT TIME ZONE ?, 'YYYY-MM-DD') AS date, g.pv AS amount, g.program AS detail
                FROM ${grantBaseSql(G)} g
                LEFT JOIN donors d ON d.id = g.funder_donor_id AND d.org_id = g.org_id
               WHERE g.st IN (${G.AWARDED_STATUS_KEYS.map(k => `'${k}'`).join(",")}) AND g.awarded_at IS NOT NULL
                 AND TO_CHAR(g.awarded_at AT TIME ZONE ?, 'YYYY-MM-DD') BETWEEN ? AND ?`,
        args: [tz, orgId, tz, p.from, p.to],
        order: "date DESC NULLS LAST, id",
      };
    },
  },
  "grant-goal": {
    label: "Grant goal",
    measure: () => "sum",
    params: {},
    sentence: () => "The amount the organization means to win in grants this year, as an admin set it on Grants reports.",
    sql: orgId => ({
      sql: `SELECT o.id, 'goal' AS type, NULL::text AS donor_id, 'Grant goal' AS name, NULL::text AS date,
                   ROUND(o.grant_goal_cents / 100.0, 2) AS amount, 'Set on Grants reports' AS detail
              FROM orgs o WHERE o.id = ? AND o.grant_goal_cents IS NOT NULL`,
      args: [orgId],
    }),
  },
  "grant-goal-progress": {
    label: "Toward the grant goal",
    ratio: "share",
    params: { from: "date:required", to: "date:required", fiscal: "bool" },
    sentence: (p, dd) => `What was awarded ${dd(p.from)} to ${dd(p.to)}${p.fiscal ? ", your fiscal year" : ""}, as a share of the year's grant goal.`,
    parts: p => [
      { role: "numerator", label: "Awarded this year", key: "grants-awarded-year", params: { from: p.from, to: p.to, ...(p.fiscal ? { fiscal: "true" } : {}) } },
      { role: "denominator", label: "Grant goal", key: "grant-goal", params: {} },
    ],
    blank: async (orgId, p, deps, parts) => (parts[1] && parts[1].totalRows ? null
      : "No grant goal is set yet, so there is nothing to measure the awards against."),
  },
  "grants-won": {
    label: "Awarded",
    measure: () => "count",
    params: { funderType: "word" },
    sentence: p => `Every grant ${funderTypeWords(p.funderType)} awarded: Awarded, Reporting and Closed.`,
    sql: async (orgId, p) => {
      const G = await grantShapeMod();
      const f = await funderTypeFilter(p);
      return {
        sql: `SELECT g.id, 'grant' AS type, g.funder_donor_id AS donor_id, COALESCE(d.name, g.funder) AS name,
                     ${require("../../shared/numbers/orgTime").orgDayTextSql("g.awarded_at", "g.org_id")} AS date, g.pv AS amount, g.program AS detail
                FROM ${grantBaseSql(G)} g
                LEFT JOIN donors d ON d.id = g.funder_donor_id AND d.org_id = g.org_id
               WHERE g.st IN (${G.AWARDED_STATUS_KEYS.map(k => `'${k}'`).join(",")})${f.sql}`,
        args: [orgId, ...f.args],
      };
    },
  },
  "grants-decided": {
    label: "Decided",
    measure: () => "count",
    params: { funderType: "word" },
    sentence: p => `Every grant ${funderTypeWords(p.funderType)} have answered: awarded (Awarded, Reporting, Closed) or Declined. A grant still waiting is not here.`,
    sql: async (orgId, p) => {
      const G = await grantShapeMod();
      const f = await funderTypeFilter(p);
      return {
        sql: `SELECT g.id, 'grant' AS type, g.funder_donor_id AS donor_id, COALESCE(d.name, g.funder) AS name,
                     CASE WHEN g.st = 'declined' THEN NULLIF(g.declined_on, '') ELSE ${require("../../shared/numbers/orgTime").orgDayTextSql("g.awarded_at", "g.org_id")} END AS date,
                     g.pv AS amount, CASE WHEN g.st = 'declined' THEN 'Declined' ELSE 'Awarded' END AS detail
                FROM ${grantBaseSql(G)} g
                LEFT JOIN donors d ON d.id = g.funder_donor_id AND d.org_id = g.org_id
               WHERE g.st IN (${[...G.AWARDED_STATUS_KEYS, "declined"].map(k => `'${k}'`).join(",")})${f.sql}`,
        args: [orgId, ...f.args],
      };
    },
  },
  "grant-win-rate": {
    label: "Win rate",
    ratio: "share",
    params: { funderType: "word" },
    sentence: p => `Of the grants ${funderTypeWords(p.funderType)} have answered, the share they awarded. A grant still waiting is neither a win nor a loss.`,
    parts: p => [
      { role: "numerator", label: "Awarded", key: "grants-won", params: p.funderType ? { funderType: p.funderType } : {} },
      { role: "denominator", label: "Decided", key: "grants-decided", params: p.funderType ? { funderType: p.funderType } : {} },
    ],
    blank: async (orgId, p, deps, parts) => (parts[1] && parts[1].totalRows ? null
      : `No grant from ${funderTypeWords(p.funderType)} has been decided yet, so there is no win rate to show.`),
  },
  // Counted through grantMilestones' ONE window (deadlinesInWindow), the one
  // Home's line and the Deadlines screen use: overdue and not done is owed.
  "grant-deadlines": {
    label: "Grant deadlines ahead",
    measure: () => "count",
    params: { days: "word:required", today: "date:required" },
    sentence: (p, dd) => `Every open grant deadline due by ${dd(orgTime.addDays(p.today, Number(p.days)))}, the next ${p.days} days from ${dd(p.today)}. One already past and not marked done is still owed, so it is counted too.`,
    js: async (orgId, p) => {
      if (!GRANT_DEADLINE_WINDOWS.includes(String(p.days))) throw new FigureParamError("days is 30, 60 or 90.");
      const GM = await grantMsMod();
      const rows = await query(
        `SELECT m.id, m.kind, m.label, m.due_date, g.program, g.funder, g.funder_donor_id, d.name AS funder_name
           FROM grant_milestones m
           JOIN grants g ON g.id = m.grant_id AND g.org_id = m.org_id
           LEFT JOIN donors d ON d.id = g.funder_donor_id AND d.org_id = g.org_id
          WHERE m.org_id = ? AND m.state NOT IN ('done','skipped') AND g.is_sample IS NOT TRUE
          ORDER BY m.due_date ASC, m.id`, [orgId]);
      return GM.deadlinesInWindow(rows.map(r => ({ ...r, dueDate: r.due_date })), p.today, { windowDays: Number(p.days) })
        .map(r => ({ id: r.id, type: "deadline", donor_id: r.funder_donor_id || null, name: r.funder_name || r.funder || "",
                     date: r.due_date, amount: null, detail: [GM.milestoneName(r), r.program].filter(Boolean).join(" · ") }));
    },
  },
  "grant-reports-due": {
    label: "Grant reports owed",
    measure: () => "count",
    params: {},
    sentence: () => "Every grant report still owed: each report deadline not yet done, and each draft report with a due date that is not already one of those deadlines.",
    sql: orgId => ({
      sql: `SELECT m.id, 'report' AS type, g.funder_donor_id AS donor_id, COALESCE(d.name, g.funder) AS name, m.due_date AS date,
                   NULL::numeric AS amount, CONCAT_WS(' · ', 'Report due', NULLIF(g.program, '')) AS detail
              FROM grant_milestones m
              JOIN grants g ON g.id = m.grant_id AND g.org_id = m.org_id
              LEFT JOIN donors d ON d.id = g.funder_donor_id AND d.org_id = g.org_id
             WHERE m.org_id = ? AND m.kind = 'report_due' AND m.state NOT IN ('done','skipped') AND g.is_sample IS NOT TRUE
            UNION ALL
            SELECT r.id, 'report', g.funder_donor_id, COALESCE(d.name, g.funder), r.due_date,
                   NULL::numeric, CONCAT_WS(' · ', 'Draft report', NULLIF(r.title, ''))
              FROM grant_reports r
              JOIN grants g ON g.id = r.grant_id AND g.org_id = r.org_id
              LEFT JOIN donors d ON d.id = g.funder_donor_id AND d.org_id = g.org_id
             WHERE r.org_id = ? AND r.status = 'draft' AND r.due_date IS NOT NULL AND r.due_date <> '' AND g.is_sample IS NOT TRUE
               AND NOT EXISTS (SELECT 1 FROM grant_milestones m2
                                WHERE m2.id = r.milestone_id AND m2.org_id = r.org_id AND m2.kind = 'report_due'
                                  AND m2.state NOT IN ('done','skipped'))`,
      args: [orgId, orgId],
      order: "date ASC NULLS LAST, id",
    }),
  },
// SPLIT-2 end
}],
];
