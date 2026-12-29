// server/erasure/alsoErase.js · MIGRATE-1. A NAME ANOTHER PRODUCT KEEPS, TAKEN OUT BY THE SAME ERASURE.
// erasePerson (server/donors/personData.js) runs each of these inside its own transaction. A product that keeps a
// person's name in a table of its own registers here, so the erasure never reaches into that product (PRODUCTS-1).
"use strict";
const steps = new Map();
// fn({ step, orgId, donorId, name, emails }), the addresses in small letters; name is null when it could be anybody's (one word, from a merged record); registered where the product's module loads, once per name.
const on = (key, fn) => { steps.set(key, fn); };
const run = async about => { for (const fn of steps.values()) await fn(about); };
module.exports = { on, run };
