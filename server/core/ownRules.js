// server/core/ownRules.js · WHAT A PRODUCT HAS TO SAY WHEN CORE CHANGES ONE OF ITS RECORDS. FIX-135.
//
// Core takes records out, puts them back and renames them (routes/removal.js, server/donors/records.js,
// server/reports/fundraising.js) and names no product. A product with a rule of its own about that registers it here, by
// table. A campaign has three (server/outreach/campaignYes.js):
//   mayMove(row, admin)                              may this person take it out, or put it back? null, or why not
//   back(runTx, client, id, orgId)                   it has just come back: what came back differently, or null
//   backMany(n)                                      the same said about n of several that came back together
//   renaming(queryTx, runTx, client, id, orgId, name, admin)   a new name is about to be written
// `back` and `renaming` run inside the caller's transaction, so if one fails nothing changed.
"use strict";

const RULES = {};
const register = (table, rules) => { RULES[table] = rules; };
const ask = async (table, what, ...x) => (RULES[table] && RULES[table][what] ? await RULES[table][what](...x) : null);

module.exports = { register, ask };
