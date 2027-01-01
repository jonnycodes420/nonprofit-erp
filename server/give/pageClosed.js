// server/give/pageClosed.js · PARITY-4 Part 2, FIX-289. A payment page that closed unpaid (checkout.session.expired).
//
// The donor's record was written when the page was made; this marks it. A gift with no record (one from before records
// existed, or a proposed monthly gift) gets one now, from the marks the form put on the payment page, with the form's name and
// address. A page whose record holds a newer one, or was erased, writes nothing (startOf.js).
"use strict";
const { query, run } = require("../db/query");
const { startOf, proposalToken, SAME_GIVER } = require("./startOf");
const { formOf, pickedOn } = require("./finishLink");
const { newId } = require("../shared/newId");   // IDS-1

// Only a gift: an auction payment, a ticket or a membership is not one. `who`: the actor on the row.
const isGift = md => !md.event_level_id && !md.membership_level_id && !md.auction_item_id && !md.auction_bid_id;

async function pageClosed(orgId, session, who) {
  const md = session.metadata || {};
  const email = String(md.donor_email || session.customer_email || (session.customer_details || {}).email || "").trim();
  const marked = await run("UPDATE gift_starts SET expired_at=COALESCE(expired_at, NOW()) WHERE org_id=? AND (checkout_session_id=? OR (id=? AND " + SAME_GIVER + " AND checkout_session_id IS NULL))",
    [orgId, session.id, md.gift_start_id || "", md.donor_email || ""]);
  if (marked.changes || !isGift(md) || !email) return;
  const its = await startOf(orgId, { sessionId: session.id, md });
  if (its.start || its.over) return;
  const form = await formOf(orgId, md), [first, ...rest] = String(md.donor_name || "").trim().split(/\s+/);
  await run(`INSERT INTO gift_starts (id, org_id, start_token, checkout_session_id, giving_page_id, form_name, form_path, amount, frequency, email, first_name, last_name,
                                      started_at, expired_at, created_by, created_by_name, picked_amount, picked_fund_id, picked_cover_fee)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?,to_timestamp(?),NOW(),?,?,?,?,?)
             ON CONFLICT (org_id, start_token) WHERE start_token IS NOT NULL DO NOTHING`,
    [newId("gs"), orgId, proposalToken(md), session.id, md.giving_page_id || null, form.name, form.path,
     session.amount_total != null ? session.amount_total / 100 : null, md.frequency || null, email,
     first || null, rest.join(" ") || null, session.created || Math.floor(Date.now() / 1000), who.id, who.name,
     ...pickedOn(md, session.amount_total)]);
}

module.exports = { pageClosed };
