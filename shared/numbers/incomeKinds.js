// shared/numbers/incomeKinds.js · QBO-2 item 2. WHAT KIND OF INCOME A GIFT ROW IS, read from the gift and what it paid for.
// server/qbo/kinds.js has the kinds' names and what each means in QuickBooks.
"use strict";
// What gift row `g` is, most specific first. Anything else that gave something back is a sale.
const KIND_SQL = (g = "g") => `CASE
    WHEN EXISTS (SELECT 1 FROM event_attendees ea WHERE ea.org_id = ${g}.org_id AND ea.registration_gift_id = ${g}.id) THEN 'ticket'
    WHEN EXISTS (SELECT 1 FROM memberships mb WHERE mb.org_id = ${g}.org_id AND mb.gift_id = ${g}.id) THEN 'membership'
    WHEN EXISTS (SELECT 1 FROM auction_items ai WHERE ai.org_id = ${g}.org_id AND ai.paid_gift_id = ${g}.id) THEN 'sale'
    WHEN ${g}.event_id IS NOT NULL AND COALESCE(${g}.quid_pro_quo_value, 0) > 0 THEN 'ticket'
    WHEN COALESCE(${g}.quid_pro_quo_value, 0) > 0 THEN 'sale'
    WHEN EXISTS (SELECT 1 FROM pledges mp WHERE mp.org_id = ${g}.org_id AND mp.id = ${g}.pledge_id AND mp.is_match = true) THEN 'matching'
    WHEN ${g}.peer_fundraiser_id IS NOT NULL THEN 'peer'
    WHEN ${g}.recurring_subscription_id IS NOT NULL OR ${g}.provider_recurring_ref IS NOT NULL OR ${g}.offline_plan_id IS NOT NULL THEN 'recurring'
    ELSE 'gift' END`;
// The cents given back in return, never more than the gift.
const GIVEN_BACK_SQL = (g = "g") => `LEAST(GREATEST(ROUND(COALESCE(${g}.quid_pro_quo_value, 0) * 100), 0), ROUND(${g}.amount::numeric * 100))::bigint`;

module.exports = { KIND_SQL, GIVEN_BACK_SQL };
