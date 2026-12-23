// server/core/deposits.js · FIX-86 item 5. PUTTING GIFTS ALREADY ON FILE ON A DEPOSIT, AND TAKING THEM OFF.
//
// Fleet (23 Dec): a $150 check sat under "Not yet on a deposit", the deposit window had no way to choose it, and a slip
// that recognised it recorded a $0.00 deposit with the check still off it. Every door that puts a gift on file onto a
// deposit goes through putOn, and every Undo through takeOff:
//   the ticked gifts and Atlas's deposit match   POST /finance/deposits/record (server/finance/recordDeposit.js)
//   a slip that names a gift on file             POST /deposits/commit (server/imports/gifts.js), the batch being its run
//   "They were already deposited", its Undo      server/finance/overview.js
//
// A gift is on one deposit only: putOn locks the rows and takes a gift only while it is on none (shared/numbers/
// deposited.js), so of two presses at once one finds it taken and changes nothing. deposit_marks keeps what each gift
// said before, one row a gift and one batch a deposit, so Undo puts it back exactly.
//
// It is Core's because Finance and Imports both record deposits. The slips themselves are Imports': it hands them over
// through onSlips (server/imports/depositSlips.js), so nothing here names an import's table.
"use strict";
const { newId } = require("../shared/newId");
const DEP = require("../../shared/numbers/deposited");
const { CAN_GO_ON } = DEP;

// One gift, its row already locked by the caller: what it said before is kept, then it says the new day and name.
async function mark(client, orgId, g, { batchId, importId = null, day, ref = null, who }) {
  await client.query(`INSERT INTO deposit_marks (id, org_id, batch_id, gift_id, import_id, before_deposited_on, before_deposit_ref, created_by, created_by_name)
                      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [newId("dmk"), orgId, batchId, g.id, importId, g.deposited_on, g.deposit_ref, who.id, who.name]);
  await client.query(`UPDATE gifts SET deposited_on = $1, deposit_ref = $2 WHERE id = $3 AND org_id = $4`, [day, ref, g.id, orgId]);
}

// Inside the caller's transaction. All of `giftIds` or none: { marked, cents } or { missing: how many could not go on }.
// `rule` is the SQL a gift must meet (CAN_GO_ON, or Finance's narrower list); `check(rows)` may refuse the set.
async function putOn(client, orgId, giftIds, { batchId, importId = null, day, ref = null, who, rule = CAN_GO_ON("g"), check = null }) {
  const ids = [...new Set(giftIds.map(String))];
  const rows = (await client.query(
    `SELECT g.id, g.deposited_on, g.deposit_ref, ROUND(g.amount * 100)::bigint AS cents
       FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
      WHERE g.org_id = $1 AND g.id = ANY($2::text[]) AND d.deleted_at IS NULL AND ${rule}
      ORDER BY g.id FOR UPDATE OF g`, [orgId, ids])).rows;
  if (rows.length !== ids.length) return { missing: ids.length - rows.length };
  const no = check && check(rows);
  if (no) return no;
  for (const g of rows) await mark(client, orgId, g, { batchId, importId, day, ref, who });
  return { marked: rows.length, cents: require("../../shared/numbers/depositMatch").heldCents(rows) };
}

// Inside the caller's transaction: how many gifts went back to what they said before. A second Undo finds none.
// A slip's gifts (their mark carries the run) come off with the slip and never without it, or its deposit would stand
// half empty: only the slip's own Undo passes { slip: true }.
async function takeOff(client, orgId, batchId, { slip = false } = {}) {
  const marks = (await client.query(`SELECT * FROM deposit_marks WHERE org_id=$1 AND batch_id=$2 AND undone_at IS NULL AND (import_id IS NOT DISTINCT FROM batch_id) = $3 FOR UPDATE`, [orgId, batchId, slip])).rows;
  for (const m of marks) {
    await client.query(`UPDATE gifts SET deposited_on=$1, deposit_ref=$2 WHERE id=$3 AND org_id=$4`, [m.before_deposited_on, m.before_deposit_ref, m.gift_id, orgId]);
    await client.query(`UPDATE deposit_marks SET undone_at=NOW() WHERE id=$1 AND org_id=$2`, [m.id, orgId]);
  }
  return marks.length;
}

// The name a slip's run gives every gift on it: what DEPOSIT_NAME says of a gift the run wrote, so the files and
// QuickBooks read the gifts on file and the new ones as one deposit.
const runRef = importId => `deposit run ${importId}`;

let SLIPS = null;
const onSlips = fn => { SLIPS = fn; };
const slipsOf = (...args) => { if (!SLIPS) require("../boot/signalReaders"); return SLIPS(...args); };

// THE DEPOSITS, NEWEST FIRST: each slip still standing and each deposit made from gifts on file, with the gifts it holds
// now, their total (added up from the gift rows) and its own Undo. `may(actorId)`: whether this reader may undo that one.
async function list(query, orgId, { may = () => true, now = new Date(), timeZone = "UTC", limit = 200 } = {}) {
  const [slips, made] = await Promise.all([slipsOf(query, orgId, { now, timeZone, limit }), DEP.madeFromGifts(query, orgId, limit)]);
  const holds = await DEP.heldBySlips(query, orgId, slips.map(s => s.id));
  const out = slips.map(({ actorId, open, undoPath, closedWords, ...s }) => {
    const mine = may(actorId);
    return { ...s, kind: "slip", ...(holds.get(s.id) || { gifts: 0, cents: 0 }), undo: open && mine ? { path: undoPath, body: {} } : null,
      undoWords: !open ? closedWords : mine ? "" : "Only an admin, or the person who recorded it, can undo it." };
  }).concat(made.map(m => ({ ...m, kind: "gifts", name: "Gifts already on file", lines: m.gifts, notGiftCents: 0,
    undo: { path: "/finance/imported-deposited/undo", body: { batchId: m.id } }, undoWords: "" })));
  return out.sort((a, b) => new Date(b.at) - new Date(a.at) || (a.id < b.id ? 1 : -1)).slice(0, limit);
}

module.exports = { mark, putOn, takeOff, list, onSlips, runRef, CAN_GO_ON };
