// server/core/fundClash.js · FIX-264. WHAT TWO FUNDS CAN'T BOTH HOLD ONCE THEY ARE ONE, for a merge that has to say why.
// The product that keeps the asks registers its own reader (server/majorGifts/fundAsks.js). A reader that fails, fails the
// merge: "nothing stands in the way" is never guessed.
"use strict";
const { peopleById } = require("./peopleById");
let READER = null;
const register = fn => { READER = fn; };

// People with an open ask for more than one of these funds, those still here first, by name: [{ name, trashed, erased, funds }].
async function twoOpenAsks(query, orgId, funds) {
  if (!READER) require("../boot/signalReaders");
  const rows = await READER(query, orgId, funds);
  if (!rows.length) return [];
  const who = new Map((await peopleById(query, orgId, "d.id, d.deleted_at, d.erased_at, CASE WHEN d.erased_at IS NULL THEN d.name END AS name", rows.map(r => r.donor_id))).map(d => [d.id, d]));
  return rows.map(r => { const d = who.get(r.donor_id) || {};
    return { id: r.donor_id, funds: r.funds, name: String(d.name || "").trim(), erased: !!d.erased_at, trashed: !!d.deleted_at }; })
    .sort((a, b) => a.erased - b.erased || a.trashed - b.trashed || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}
// id -> what the account is called.
async function accountNames(query, orgId, ids) {
  return new Map((await query("SELECT id, name FROM accounts WHERE org_id = ? AND id = ANY(?::text[])", [orgId, ids])).map(a => [a.id, a.name]));
}
module.exports = { register, twoOpenAsks, accountNames };
