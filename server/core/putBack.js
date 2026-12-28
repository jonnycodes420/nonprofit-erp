// server/core/putBack.js · WHAT A PRODUCT STILL HAS TO DO TO A RECORD COMING OUT OF THE TRASH. FIX-135.
//
// Core puts the row back (server/donors/records.js) and names no product. A product that has to look at its own record
// again registers here: a campaign whose send time passed in the trash comes back as a draft (server/outreach/campaignYes.js).
// It runs inside the restore's own transaction, so if it fails nothing came back.
"use strict";

const PARTS = {};
// fn(runTx, client, recordId, orgId) -> a sentence saying what came back differently, or null
const register = (table, fn) => { PARTS[table] = fn; };
const finish = async (table, ...x) => (PARTS[table] ? await PARTS[table](...x) : null);

module.exports = { register, finish };
