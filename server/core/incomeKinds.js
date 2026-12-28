// server/core/incomeKinds.js · QBO-2 item 2. WHAT KIND OF INCOME A GIFT ROW IS, read from the gift and what it paid for.
//
// A gift row says some of it itself. What it bought is kept by the product that sold it, and each product says so for its
// own tables: paidFor("ticket", g => `EXISTS (...)`), where `g` is the gift row's alias. server/boot/signalReaders.js loads
// them, on the first read, so a script or the seed has them too. server/qbo/kinds.js has the kinds' names.
"use strict";
// "installment" is no kind of income: it is asked by the thank-you and the gift triggers (PAID_AN_INSTALLMENT below).
const ORDER = ["ticket", "membership", "sale", "matching", "installment"], PAID = {};
let loaded = false;
function load() { if (!loaded) { loaded = true; require("../boot/signalReaders"); } }
function paidFor(kind, sql) { if (!ORDER.includes(kind) || PAID[kind]) throw new Error(`incomeKinds: "${kind}" is not a kind, or was already answered`); PAID[kind] = sql; }
function bought(kind, g) { load(); if (!PAID[kind]) throw new Error(`incomeKinds: nothing answers for "${kind}"`); return PAID[kind](g); }

// What gift row `g` is, most specific first. Anything else that gave something back is a sale.
const KIND_SQL = (g = "g") => `CASE
    WHEN ${bought("ticket", g)} THEN 'ticket' WHEN ${bought("membership", g)} THEN 'membership' WHEN ${bought("sale", g)} THEN 'sale'
    WHEN ${g}.event_id IS NOT NULL AND COALESCE(${g}.quid_pro_quo_value, 0) > 0 THEN 'ticket'
    WHEN COALESCE(${g}.quid_pro_quo_value, 0) > 0 THEN 'sale'
    WHEN ${bought("matching", g)} THEN 'matching'
    WHEN ${g}.peer_fundraiser_id IS NOT NULL THEN 'peer'
    WHEN ${g}.recurring_subscription_id IS NOT NULL OR ${g}.provider_recurring_ref IS NOT NULL OR ${g}.offline_plan_id IS NOT NULL THEN 'recurring'
    ELSE 'gift' END`;
// The cents given back in return, never more than the gift.
const GIVEN_BACK_SQL = (g = "g") => `LEAST(GREATEST(ROUND(COALESCE(${g}.quid_pro_quo_value, 0) * 100), 0), ROUND(${g}.amount::numeric * 100))::bigint`;

// SQL: gift row `g` paid an installment of a pledge. FIX-130: the pledge's schedule says so, never the gift's type: a check or
// a card paying one keeps its own type, and asking for the type "pledge payment" missed both.
const PAID_AN_INSTALLMENT = (g = "g") => bought("installment", g);

module.exports = { paidFor, PAID_AN_INSTALLMENT, KIND_SQL, GIVEN_BACK_SQL };
