// server/core/savedGiftFacts.js · FIX-212. WHAT AN IMPORT ASKS ABOUT GIFTS ALREADY SAVED, AND WHAT MOVING ONE TELLS THE IMPORTS.
//
// The gifts and the people are Core's. The papers that went out for a gift are Money's (server/receipts/giftPapers.js), and which day
// an import saved is Imports' (server/imports/savedDays.js): each registers here, from server/boot/signalReaders.js.
"use strict";
const { PERSON_NAME } = require("../../shared/numbers/giftPerson");
const held = {};
const register = parts => Object.assign(held, parts);
const from = name => { if (!held[name]) require("../boot/signalReaders"); return held[name]; };

const papers = (...a) => from("papers")(...a);
const days = () => from("days");

// Saved gifts by id, with whose they are. cents is text; somebody erased is an anonymous gift.
const withGivers = (query, orgId, ids) => (ids.length ? query(`SELECT g.id, g.donor_id, ${PERSON_NAME("d")} AS name, d.household_id, d.is_client, d.deleted_at, d.erased_at, g.stripe_payment_id, ROUND(g.amount*100)::bigint::text AS cents, LEFT(g.date::text, 10) AS date
    FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id WHERE g.org_id=? AND g.id = ANY(?::text[])`, [orgId, ids]) : []);
// The gifts already saved under a file row's key, gift ID or payment, of people who are still here.
const underRows = (query, orgId, { keys, ids, pays }) => query(`SELECT g.idempotency_key AS k, g.external_id, g.also_external_ids, g.stripe_payment_id, ROUND(g.amount*100)::bigint::text AS cents, LEFT(g.date::text, 10) AS day, d.id, d.name, d.is_client
    FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id WHERE g.org_id=? AND d.deleted_at IS NULL AND d.erased_at IS NULL AND g.refund_of IS NULL
     AND (g.idempotency_key = ANY(?::text[]) OR g.external_id = ANY(?::text[]) OR g.also_external_ids @> ANY(?::jsonb[]) OR g.stripe_payment_id = ANY(?::text[]))`, [orgId, keys, ids, ids.map(x => JSON.stringify([x])), pays]);
module.exports = { register, papers, days, withGivers, underRows };
