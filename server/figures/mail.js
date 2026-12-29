// server/figures/mail.js · HOUSE-1 item 4. THE MAIL FIGURE SOURCES.
//
// figureSources.js (FIX-2 A, "every number opens") split by domain, moved
// VERBATIM: each piece below is marked "// SPLIT-2 figureSources.js piece N"
// and readSource("figureSources.js") (scripts/lib/readSource.js) lays the
// pieces back in N order, which is figureSources.js as it was. The lines
// outside the pieces only wire the files together.
"use strict";
const { query, inOrgDays, orgDayOf, meetings } = require("./engine");
// Each piece is [its place in the original order, its sources].
module.exports = [
[8, {
// SPLIT-2 figureSources.js piece 8
  // What a connected inbox put on the record, for the connect page.
  // FIX-40 · EVERY EMAIL A CAMPAIGN SENT. One row per person a campaign went
  // to (campaign_recipients with a sent time), which is what each campaign's
  // recipient_count counts, so Communications' Total emails sent and each bar
  // of Sends per month foot to these rows. `from`/`to` narrow it to a month,
  // `campaign` to one campaign. Opens are never shown per person here.
  // FIX-159: the settings preview's number, before anybody goes to Mailchimp or Constant Contact.
  "email-tool-no-ask": {
    label: "Marked do not ask for money",
    measure: () => "count",
    params: { groups: "ids:required" },
    sentence: () => "Everyone in the groups you chose who can be added and is marked do not ask for money.",
    js: async (orgId, p) => (await require("../core/emailToolPeople").markedIn(orgId, p.groups))
      .map(d => ({ id: d.id, type: "person", donor_id: d.id, name: d.name, date: null, amount: null, detail: d.email }))
      .sort((a, b) => String(a.name).localeCompare(String(b.name))),
  },
  "emails-sent": {
    label: "Emails sent",
    measure: () => "count",
    params: { from: "date", to: "date", campaign: "id" },
    sentence: (p, dd) => `Every email a campaign sent, one row per person it went to${p.campaign ? ", for this campaign" : ""}${p.from ? `, from ${dd(p.from)}` : ""}${p.to ? ` to ${dd(p.to)}` : ""}. Who opened what is never shown.`,
    sql: (orgId, p) => {
      const args = [orgId];
      let w = "";
      if (p.campaign) { w += " AND cr.campaign_id = ?"; args.push(p.campaign); }
      if (p.from) { w += ` AND ${inOrgDays("cr.sent_at", "cr", "?", null)}`; args.push(p.from); }
      if (p.to) { w += ` AND ${inOrgDays("cr.sent_at", "cr", null, "?")}`; args.push(p.to); }
      return {
        sql: `SELECT cr.id, 'email' AS type, d.id AS donor_id, COALESCE(d.name, cr.email) AS name, ${orgDayOf('cr.sent_at', 'cr')} AS date,
                     NULL::numeric AS amount, c.name AS detail
                FROM campaign_recipients cr
                JOIN campaigns c ON c.id = cr.campaign_id AND c.org_id = cr.org_id
                LEFT JOIN donors d ON d.id = cr.donor_id AND d.org_id = cr.org_id AND d.deleted_at IS NULL
               WHERE cr.org_id = ? AND cr.sent_at IS NOT NULL${w}`,
        args, order: "date DESC NULLS LAST, id",
      };
    },
  },
  // FIX-40 · YOUR EMAIL TOOL'S "GIFTS WITHIN 30 DAYS". The gifts from the people
  // who opened or clicked this campaign, dated from the day it went out to 30
  // days after: giftsNearSend's window (shared/emailMarketing.js), so the cell
  // and these rows are the same gifts. Beside the campaign, never credited to it.
  "email-tool-gifts": {
    label: "Gifts within 30 days",
    measure: () => "sum",
    params: { campaign: "id:required" },
    sentence: () => "Gifts from the people who opened or clicked this campaign, dated from the day it went out to 30 days after. Shown beside it, not credited to it: Steward cannot know what made somebody give.",
    sql: (orgId, p) => ({
      sql: `SELECT g.id, 'gift' AS type, g.donor_id, d.name, g.date, ROUND(g.amount::numeric, 2) AS amount,
                   COALESCE(NULLIF(g.payment_method, ''), INITCAP(NULLIF(g.type, ''))) AS detail
              FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
             WHERE g.org_id = ? AND d.deleted_at IS NULL
              AND ${require("../../shared/numbers/money").GIFT("g")}
              AND g.donor_id IN (SELECT a.donor_id FROM email_marketing_activity a
                                  WHERE a.org_id = g.org_id AND a.campaign_id = ? AND a.donor_id IS NOT NULL)
              AND EXISTS (SELECT 1 FROM email_marketing_campaigns c
                           WHERE c.id = ? AND c.org_id = g.org_id AND c.sent_at IS NOT NULL
                             AND g.date >= to_char((c.sent_at AT TIME ZONE 'UTC')::date, 'YYYY-MM-DD')
                             AND g.date <= to_char((c.sent_at AT TIME ZONE 'UTC')::date + 30, 'YYYY-MM-DD'))`,
      args: [orgId, p.campaign, p.campaign],
      order: "date DESC NULLS LAST, id",
    }),
  },
  // FIX-40 · ONE OFFICER'S PORTFOLIO, the Donors page's chip "717 · $4,020,376.66":
  // donors assigned to them in a pipeline stage (prospect through ongoing care,
  // or lapsed), the same JOIN GET /portfolio/officers counts with.
  // FIX-60: the Directory draws two figures from it, how many people (count) and what they
  // gave (sum). FLOWS-14: its definition lives with the strip's footing (officer "none" is
  // the Unassigned row), server/majorGifts/portfolioFile.js.
  "officer-portfolio": require("../majorGifts/portfolioFile").OFFICER_PORTFOLIO_SOURCE,
  "mailbox-emails": {
    label: "Emails logged from your inbox",
    measure: () => "count",
    params: { staff: "id:required", since: "date:required" },
    sentence: (p, dd) => `Every email with someone on file that this person's connected inbox logged, dated ${dd(p.since)} or later. Nothing else in the inbox is counted or kept.`,
    sql: (orgId, p) => ({
      sql: `SELECT i.id, 'interaction' AS type, i.donor_id, d.name, i.date, NULL::numeric AS amount,
                   COALESCE(i.metadata->>'subject', 'Email') AS detail
              FROM interactions i JOIN donors d ON d.id = i.donor_id AND d.org_id = i.org_id
             WHERE i.org_id = ? AND d.deleted_at IS NULL AND i.type = 'email'
               AND i.metadata->>'logged_by' = ? AND i.date >= ?`,
      args: [orgId, p.staff, p.since], order: "date DESC NULLS LAST, id",
    }),
  },
  "mailbox-people": {
    label: "People who now have a history",
    measure: () => "count",
    params: { staff: "id:required", since: "date:required" },
    sentence: (p, dd) => `Each person on file with at least one email or meeting from this person's connected inbox or calendar, dated ${dd(p.since)} or later.`,
    sql: (orgId, p) => ({
      sql: `SELECT d.id, 'person' AS type, d.id AS donor_id, d.name, MAX(x.date) AS date, NULL::numeric AS amount,
                   COUNT(*) || ' logged' AS detail
              FROM (SELECT i.donor_id, i.date FROM interactions i
                     WHERE i.org_id = ? AND i.type = 'email' AND i.metadata->>'logged_by' = ? AND i.date >= ?
                    UNION ALL
                    SELECT unnest(c.person_ids), ${meetings.CAL_DATE} FROM calendar_events c
                     WHERE c.org_id = ? AND c.owner_user_id = ? AND ${meetings.CAL_DATE} >= ?) x
              JOIN donors d ON d.id = x.donor_id AND d.org_id = ? AND d.deleted_at IS NULL
             GROUP BY d.id, d.name`,
      args: [orgId, p.staff, p.since, orgId, p.staff, p.since, orgId], order: "date DESC NULLS LAST, id",
    }),
  },
  // ENGAGE-1 §4 — APPEAL-WHY. Every number on "How did it do?" opens these
  // rows, built by appealWhy.js's one gift set per campaign.
  "appeal-why": {
    label: "How did it do?",
    measure: p => (/^donors/.test(p.part) ? "count" : /^avg/.test(p.part) ? "avg" : "sum"),
    params: { campaign: "id:required", compare: "id", part: "word:required" },
    sentence: p => ({
      this: "Every gift attributed to this campaign, refunds subtracted.",
      last: "Every gift attributed to the campaign it is compared with.",
      notYet: "Each person who gave to last year's campaign and has not given to this one yet, with what they gave last time. Largest first.",
      less: "Each person who gave to both and gave less this time: this time minus last time.",
      more: "Each person who gave to both and gave more this time: this time minus last time.",
      newcomers: "Each person whose first gift to the organization came through this campaign, with what they gave.",
      returning: "Each person who gave to both campaigns, with what they gave this time.",
      donorsThis: "Each person who gave to this campaign, once, with what they gave in all.",
      donorsLast: "Each person who gave to the campaign it is compared with, once, with what they gave in all.",
      avgThis: "Every gift to this campaign; the average is their total divided by how many there are, to the dollar.",
      avgLast: "Every gift to the campaign it is compared with; the average is their total divided by how many there are, to the dollar.",
    }[p.part] || "The rows behind this number."),
    js: async (orgId, p) => {
      const out = await require("../ai/appealWhy").parts(orgId, p.campaign, p.compare || null);
      return (out && Array.isArray(out[p.part])) ? out[p.part] : [];
    },
  },
// SPLIT-2 end
}],
[10, {
// SPLIT-2 figureSources.js piece 10
  // SURVEY-1 — every number on a survey's results opens the responses behind
  // it: all of them, the ones that answered a question, or the ones that gave
  // one answer. A named response carries its person (a link on the screen);
  // an anonymous one is "Anonymous" and carries nobody, because it has nobody.
  "survey-answers": {
    label: "Survey responses",
    measure: () => "count",
    params: { survey: "id:required", question: "word", bucket: "word" },
    sentence: p => p.bucket ? "Each response that gave this answer." : p.question ? "Each response that answered this question." : "Every response to this survey.",
    js: async (orgId, p) => {
      const S = await import("../../shared/surveyShape.js");
      const [sv] = await query(`SELECT sections FROM surveys WHERE id = ? AND org_id = ?`, [p.survey, orgId]);
      if (!sv) return [];
      const qs = S.allQuestions({ sections: typeof sv.sections === "string" ? JSON.parse(sv.sections) : sv.sections });
      const q = p.question ? qs.find(x => x.id === p.question) : null;
      if (p.question && !q) return [];
      const { orgDayOf } = require("../../shared/numbers/orgTime"), [org] = await query("SELECT timezone FROM orgs WHERE id = ?", [orgId]);
      const rows = await query(
        `SELECT r.id, r.anonymous, r.answers, r.submitted_at, r.donor_id, COALESCE(d.name, r.respondent_name) AS person
           FROM survey_responses r LEFT JOIN donors d ON d.id = r.donor_id AND d.org_id = r.org_id
          WHERE r.org_id = ? AND r.survey_id = ? ORDER BY r.submitted_at DESC, r.id`, [orgId, p.survey]);
      const out = [];
      for (const r of rows) {
        const a = (typeof r.answers === "string" ? JSON.parse(r.answers) : r.answers) || {};
        if (q) {
          const v = a[q.id];
          const has = v !== undefined && v !== null && v !== "" && !(Array.isArray(v) && !v.length);
          if (!has) continue;
          if (p.bucket && !S.answerHits(q, v, p.bucket)) continue;
        }
        const ans = q ? (Array.isArray(a[q.id]) ? a[q.id].join(", ") : String(a[q.id])) : null;
        out.push({ id: r.id, type: "survey_response", donor_id: r.anonymous ? null : r.donor_id,
          name: r.anonymous ? "Anonymous" : (r.person || "Not matched to a record"),
          date: orgDayOf(new Date(r.submitted_at), org), amount: null, detail: ans });
      }
      return out;
    },
  },
// SPLIT-2 end
}],
];
