// server/core/ownRules.js · WHAT A PRODUCT HAS TO SAY WHEN CORE CHANGES ONE OF ITS RECORDS. FIX-135.
//
// Core takes records out, puts them back and renames them (routes/removal.js, server/donors/records.js,
// server/reports/fundraising.js) and names no product. A product with a rule of its own about that registers it here, by
// table. A campaign has three (server/outreach/campaignYes.js):
//   mayYes(req)                                      may this person say yes to one of these? The `admin` of the lines below
//   mayMove(row, admin)                              may this person take it out, or put it back? null, or why not
//   back(runTx, client, id, orgId)                   it has just come back: what came back differently, or null
//   backMany(n)                                      the same said about n of several that came back together
//   renaming(queryTx, runTx, client, id, orgId, name, admin, by)   a new name is about to be written
// `back` and `renaming` run inside the caller's transaction, so if one fails nothing changed.
//
// FIX-181 · and four about what an email, or anything else a product keeps, leans on. `q(sql, params)` is the caller's transaction:
//   changing(q, req, id)       a row is about to change. Answers what to run after the change, which gives the sentence to add,
//                              or null. around() below does both ends; anything that writes the table goes through it
//   leaving(q, { orgId, row, mode, admin })   it is being taken out: { refuse } stops it, { said } is added to what she is told
//   leftMany(n)                `said` for n of several taken out together
//   usedBy(q, orgId, id), usedWords(list, many)   what is set to use it, and what the box before removing it says about that
// mayMove also answers { refuse } when nobody can now, and is told { back: true } when the record is being put back.
"use strict";

const RULES = {};
const register = (table, rules) => { RULES[table] = { ...RULES[table], ...rules }; };
const ask = async (table, what, ...x) => (RULES[table] && RULES[table][what] ? await RULES[table][what](...x) : null);
// The same, for one that answers at once.
const say = (table, what, ...x) => (RULES[table] && RULES[table][what] ? RULES[table][what](...x) : null);

// The change and what follows from it, or neither. `work` writes through the ordinary query() and run(); { result, said }.
async function around(table, req, id, work) {
  const { withAmbientTransaction, query } = require("../../db");
  return withAmbientTransaction(async () => {
    const after = await ask(table, "changing", query, req, id);
    const result = await work();
    return { result, said: after ? await after() : null };
  });
}

module.exports = { register, ask, say, around };
