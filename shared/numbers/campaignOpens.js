// shared/numbers/campaignOpens.js · COMMS-4. HOW MANY OF A CAMPAIGN'S EMAILS WERE OPENED.
// Counts only, per campaign (never who opened what), over the emails that went out: the rows the
// emails-sent figure lists. Takes the org and the campaign ids.
"use strict";
const OPENS_SQL = `SELECT campaign_id, COUNT(opened_at)::int AS opened FROM campaign_recipients
  WHERE org_id = ? AND campaign_id = ANY(?::text[]) AND sent_at IS NOT NULL GROUP BY campaign_id`;
module.exports = { OPENS_SQL };
