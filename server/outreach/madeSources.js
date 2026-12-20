// server/outreach/madeSources.js · COMMS-4. SENDING'S TWO NUMBERS THAT HAD NO ROWS TO OPEN.
// Registered in server/reports/sourceModules.js:
//   auto-mail-sent    each email Steward sent for her on its own, one row per email (auto_mail_sent,
//                     the record Going out › Sent lists), for one of its switches.
//   not-heard-since   the people the last campaign went to who have had no campaign email since.
"use strict";
const { inOrgDays } = require("../figures/engine");

module.exports = function madeSources() {
  return {
    "auto-mail-sent": {
      label: "Sent for you",
      measure: () => "count",
      params: { type: "word:required", from: "date", to: "date" },
      sentence: (p, dd) => `Each email of this kind Steward sent on its own, one row per email${p.from ? `, from ${dd(p.from)}` : ""}${p.to ? ` to ${dd(p.to)}` : ""}.`,
      sql: (orgId, p) => {
        const args = [orgId, p.type];
        let w = "";
        if (p.from) { w += ` AND ${inOrgDays("a.sent_at", "a", "?", null)}`; args.push(p.from); }
        if (p.to) { w += ` AND ${inOrgDays("a.sent_at", "a", null, "?")}`; args.push(p.to); }
        return { sql: `SELECT a.id, 'email' AS type, d.id AS donor_id, COALESCE(d.name, 'Someone no longer in Steward') AS name, a.sent_at::text AS date, NULL::numeric AS amount, a.subject AS detail
                         FROM auto_mail_sent a LEFT JOIN donors d ON d.id = a.donor_id AND d.org_id = a.org_id AND d.deleted_at IS NULL
                        WHERE a.org_id = ? AND a.type_key = ?${w}`, args, order: "date DESC NULLS LAST, id" };
      },
    },
    "not-heard-since": {
      label: "Haven't heard from you since",
      measure: () => "count",
      params: { campaign: "id:required" },
      sentence: () => "Each person this campaign went to who has had no later campaign email from Steward.",
      sql: (orgId, p) => ({
        sql: `SELECT d.id, 'donor' AS type, d.id AS donor_id, d.name, MAX(cr.sent_at)::text AS date, NULL::numeric AS amount, 'Last campaign email' AS detail
                FROM campaign_recipients cr JOIN donors d ON d.id = cr.donor_id AND d.org_id = cr.org_id AND d.deleted_at IS NULL AND d.erased_at IS NULL
               WHERE cr.org_id = ? AND cr.campaign_id = ? AND cr.sent_at IS NOT NULL
                 AND NOT EXISTS (SELECT 1 FROM campaign_recipients later WHERE later.org_id = cr.org_id AND later.donor_id = cr.donor_id AND later.campaign_id <> cr.campaign_id AND later.sent_at > cr.sent_at)
               GROUP BY d.id, d.name`,
        args: [orgId, p.campaign], order: "name ASC, id",
      }),
    },
  };
};
