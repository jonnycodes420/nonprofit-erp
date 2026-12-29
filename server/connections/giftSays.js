// server/connections/giftSays.js · FIX-109. WHAT ANOTHER TOOL IS TOLD ABOUT A GIFT, SAID ONE WAY.
//
// GET /api/v1/gifts (server/org/integrations.js) and the gift.created message (webhooksOut.js) read the same row through here, so
// Zapier's instant trigger and the list it falls back on can't describe one gift two ways. The donor's name and email are left out
// altogether, not sent empty, unless the key may read people. `anonymous` always goes, so a tool can keep a name to itself.
"use strict";
const { storedCents } = require("../money/cents");
const { PERSON_FIELD, PERSON_ID, PERSON_NAME } = require("../../shared/numbers/giftPerson");
const CAMPAIGN = require("../core/campaignName");

// Somebody erased keeps their gifts and loses their name, email and id, as on every other list of gifts (giftPerson.js).
const SELECT = () => `SELECT g.id, ${PERSON_ID("d")} AS person_id, g.amount, g.date, g.type, g.payment_method, g.created_at, g.is_sample, g.anonymous, g.refund_of, g.amount_asked_at, g.amount_confirmed_at,
        f.name AS fund_name, COALESCE(${CAMPAIGN.nameSql("g")}, g.campaign) AS campaign_name, ${PERSON_NAME("d")} AS person_name, ${PERSON_FIELD("d", "d.email")} AS person_email, d.is_sample AS person_sample
   FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id AND d.deleted_at IS NULL
   LEFT JOIN fin_funds f ON f.id = g.fund_id AND f.org_id = g.org_id`;

const nameOf = r => ({ personName: r.person_id ? r.person_name || null : null, personEmail: r.person_email || null });
const facts = g => ({ amount: storedCents(g.amount) / 100, date: g.date, type: g.type || null, paymentMethod: g.payment_method || null,
  fund: g.fund_name || null, campaign: g.campaign_name || null, anonymous: g.anonymous === true });

const listed = (g, names) => ({ id: g.id, personId: g.person_id, ...(names ? nameOf(g) : {}), ...facts(g), sample: !!g.is_sample, createdAt: g.created_at });
// The message, as it waits: no name and no email in it. webhooksOut.js puts them in as it is sent.
const message = g => ({ giftId: g.id, personId: g.person_id, ...facts(g), createdAt: g.created_at });

async function one(query, orgId, giftId) {
  const [g] = await query(`${SELECT()} WHERE g.id = ? AND g.org_id = ?`, [giftId, orgId]);
  return g || null;
}
// SQL: `one` would find this gift. For asking about many at once.
const FOUND = (id, org) => `EXISTS (SELECT 1 FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id AND d.deleted_at IS NULL WHERE g.id = ${id} AND g.org_id = ${org})`;

module.exports = { FOUND, SELECT, listed, message, nameOf, one };
