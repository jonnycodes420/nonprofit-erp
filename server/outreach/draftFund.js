// server/outreach/draftFund.js · FIX-236. WHAT A THANK-YOU DRAFT MAY SAY ABOUT WHERE THE GIFT WENT.
//
// The fund's public name, "where it's needed most" for the general fund, or the gift's own campaign or event. Never the fund's own
// name. giftText.js restateFund puts it in the words; the thank-you list (thanks.js), Waiting for you (routes/agent.js) and Home's
// lead (routes/homeLead.js) all read it here.
"use strict";
const TB = require("../../shared/numbers/thankBacklog");
const { GIFT_FUND_NAME, GIFT_SPLIT, everyFundName } = require("../shared/publicFacts");
const { restateFund } = require("../../shared/numbers/giftText");

// SQL columns for the gift `g`.
const COLUMNS = (g = "g") => `${GIFT_FUND_NAME(g)} AS fund_public, ${GIFT_SPLIT(g)} AS fund_split,
            ARRAY(SELECT n FROM (SELECT ${g}.campaign AS n UNION SELECT ${require("../core/campaignName").nameSql(g)} UNION SELECT ${require("../core/eventName").nameSql(g)}) k WHERE n <> '') AS known_names`;

// `oneFund`: every gift the draft thanks for went to the one fund. `generalId`: the organization's general fund. `names`: everyFundName.
const said = (r, oneFund, generalId, names) => ({
  fund: oneFund ? r.fund_public || null : null,
  general: oneFund && !r.fund_split && !r.fund_public && !!generalId && r.fund_id === generalId,
  known: r.known_names || [], names,
});

// The drafts' bodies ([{ id, body }]) as a donor may read them: Map id → body.
async function bodiesForDonors(query, orgId, drafts) {
  if (!drafts.length) return new Map();
  const [generalId, names, rows] = await Promise.all([
    require("../../shared/numbers/defaultFund").defaultFundId(query, orgId),
    everyFundName(orgId),
    query(
      `SELECT t.id, g.fund_id, ${COLUMNS("g")},
              NOT EXISTS (SELECT 1 FROM ${TB.GIFTS_OF("t", "ag")} WHERE ag.id <> g.id AND (ag.fund_id IS DISTINCT FROM g.fund_id OR ${GIFT_SPLIT("ag")} OR ${GIFT_SPLIT("g")}) AND ${TB.WAITING("ag", "d", `'${TB.EVER}'`)}) AS one_fund
         FROM thank_you_drafts t ${TB.OF_DRAFT("t", "g", "d")}
        WHERE t.org_id = ? AND t.id = ANY(?::text[])`, [orgId, drafts.map(d => d.id)]),
  ]);
  const by = new Map(rows.map(r => [r.id, said(r, r.one_fund, generalId, names)]));
  return new Map(drafts.map(d => [d.id, restateFund(d.body, by.get(d.id) || { known: [], names })]));
}

require("../core/draftWords").register(bodiesForDonors);
module.exports = { COLUMNS, said, bodiesForDonors };
