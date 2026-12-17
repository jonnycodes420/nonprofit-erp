// server/money/takenOut.js · FIX-61. WHAT A PERSON DECIDED TAKES OUT OF AN IMPORT'S GIFTS, AFTER IT CAME IN.
// The import's check page names every dollar between its file and Steward. A product that can take money out of giving (Home's
// Review: not a gift, whole or in part) answers here, so the page never reaches into that product (PRODUCTS-1).
"use strict";
const answers = new Map();
// fn(query, orgId, importId) → { rows, cents, lines, words }; registered at boot (server/boot/steps-2.js), once per name.
const on = (name, fn) => { answers.set(name, fn); };
const takenOut = async (query, orgId, importId) => (await Promise.all([...answers.values()].map(fn => fn(query, orgId, importId)))).filter(x => x && x.rows);
module.exports = { on, takenOut };
