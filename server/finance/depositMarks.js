// server/finance/depositMarks.js · FIX-86 item 5. PUTTING GIFTS ALREADY ON FILE ON A DEPOSIT, AND TAKING THEM OFF.
//
// Fleet (23 Dec): a $150 check sat under "Not yet on a deposit", the deposit window had no way to choose it, and a slip
// that recognised it recorded a $0.00 deposit with the check still off it. Every door that puts a gift on file onto a
// deposit goes through putOn, and every Undo through takeOff:
//   the ticked gifts and Atlas's deposit match   POST /finance/deposits/record (recordDeposit.js)
//   a slip that names a gift on file             POST /deposits/commit (server/imports/gifts.js), the batch being its run
//   "They were already deposited", its Undo      server/finance/overview.js
//
// A gift is on one deposit only: putOn locks the rows and takes a gift only while it is on none (shared/numbers/
// deposited.js), so of two presses at once one finds it taken and changes nothing. deposit_marks keeps what each gift
// said before, one row a gift and one batch a deposit, so Undo puts it back exactly.
"use strict";
const { newId } = require("../shared/newId");
const DEP = require("../../shared/numbers/deposited");
const MONEY = require("../../shared/numbers/money").MONEY;

// SQL: gift `g` can still go on a bank deposit. A gift paid through Stripe arrives in Stripe's own payout, never on a slip.
const CAN_GO_ON = (g = "g") => `(${MONEY(g)} AND ${DEP.NOT_DEPOSITED(g)} AND ${g}.stripe_payment_id IS NULL)`;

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
  for (const g of rows) {
    await client.query(`INSERT INTO deposit_marks (id, org_id, batch_id, gift_id, import_id, before_deposited_on, before_deposit_ref, created_by, created_by_name)
                        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [newId("dmk"), orgId, batchId, g.id, importId, g.deposited_on, g.deposit_ref, who.id, who.name]);
    await client.query(`UPDATE gifts SET deposited_on = $1, deposit_ref = $2 WHERE id = $3 AND org_id = $4`, [day, ref, g.id, orgId]);
  }
  return { marked: rows.length, cents: require("../../shared/numbers/depositMatch").heldCents(rows) };
}

// Inside the caller's transaction: how many gifts went back to what they said before. A second Undo finds none.
async function takeOff(client, orgId, batchId) {
  const marks = (await client.query(`SELECT * FROM deposit_marks WHERE org_id=$1 AND batch_id=$2 AND undone_at IS NULL FOR UPDATE`, [orgId, batchId])).rows;
  for (const m of marks) {
    await client.query(`UPDATE gifts SET deposited_on=$1, deposit_ref=$2 WHERE id=$3 AND org_id=$4`, [m.before_deposited_on, m.before_deposit_ref, m.gift_id, orgId]);
    await client.query(`UPDATE deposit_marks SET undone_at=NOW() WHERE id=$1 AND org_id=$2`, [m.id, orgId]);
  }
  return marks.length;
}

// The name a slip's run gives every gift on it: what DEPOSIT_NAME says of a gift the run wrote, so the files and
// QuickBooks read the gifts on file and the new ones as one deposit.
const runRef = importId => `deposit run ${importId}`;

// THE DEPOSITS, NEWEST FIRST: each slip still standing and each deposit made from gifts on file, with the gifts it holds
// now, their total (added up from the gift rows) and its own Undo. `may(actorId)`: whether this reader may undo that one.
async function list(query, orgId, { may = () => true, now = new Date(), timeZone = "UTC", limit = 200 } = {}) {
  const IU = await import("../../shared/importUndo.js");
  const [slips, made] = await Promise.all([
    query(`SELECT i.id, i.name, i.committed_at AS at, i.actor_user_id, i.actor_user_name AS by, i.rows_in, i.summary_json,
                  h.n AS gifts, h.cents
             FROM imports i
             LEFT JOIN LATERAL (SELECT COUNT(*)::int AS n, COALESCE(SUM(ROUND(g.amount * 100)), 0)::bigint AS cents FROM gifts g
                                 WHERE g.org_id = i.org_id AND g.refund_of IS NULL AND (g.import_id = i.id
                                    OR g.id IN (SELECT m.gift_id FROM deposit_marks m WHERE m.org_id = i.org_id AND m.batch_id = i.id AND m.undone_at IS NULL))) h ON true
            WHERE i.org_id = ? AND i.shape = 'deposit' AND i.reversed_at IS NULL
            ORDER BY i.committed_at DESC, i.id DESC LIMIT ${Number(limit) | 0}`, [orgId]),
    // FIX-59's "already deposited" marks carry the gift's own import and are no deposit; a slip's marks are its run's
    query(`SELECT m.batch_id AS id, MAX(m.created_at) AS at, MAX(m.created_by) AS actor_user_id, MAX(m.created_by_name) AS by, MAX(g.deposited_on) AS day,
                  COUNT(*)::int AS gifts, COALESCE(SUM(ROUND(g.amount * 100)), 0)::bigint AS cents
             FROM deposit_marks m JOIN gifts g ON g.id = m.gift_id AND g.org_id = m.org_id
            WHERE m.org_id = ? AND m.undone_at IS NULL AND (m.import_id IS NULL OR m.import_id = m.batch_id)
              AND NOT EXISTS (SELECT 1 FROM imports i WHERE i.id = m.batch_id AND i.org_id = m.org_id)
            GROUP BY m.batch_id ORDER BY MAX(m.created_at) DESC LIMIT ${Number(limit) | 0}`, [orgId]),
  ]);
  const out = slips.map(r => {
    const s = typeof r.summary_json === "string" ? JSON.parse(r.summary_json || "{}") : r.summary_json || {};
    const until = IU.undoUntil("deposit", r.at), open = !!until && until > now, mine = may(r.actor_user_id);
    return { id: r.id, kind: "slip", name: r.name, day: s.depositDate || null, at: r.at, by: r.by || null, lines: Number(r.rows_in) || 0, gifts: Number(r.gifts), cents: Number(r.cents),
      notGiftCents: Number(s.notGiftCents) || 0,
      undo: open && mine ? { path: `/imports/${encodeURIComponent(r.id)}/reverse`, body: {} } : null,
      undoWords: !open ? IU.undoWords(until, { now, timeZone, shape: "deposit" }).replace("Undo window closed", "Undo closed") : mine ? "" : "Only an admin, or the person who recorded it, can undo it." };
  }).concat(made.map(r => ({ id: r.id, kind: "gifts", name: "Gifts already on file", day: r.day ? String(r.day).slice(0, 10) : null, at: r.at, by: r.by || null,
    lines: Number(r.gifts), gifts: Number(r.gifts), cents: Number(r.cents), notGiftCents: 0,
    undo: { path: "/finance/imported-deposited/undo", body: { batchId: r.id } }, undoWords: "" })));
  return out.sort((a, b) => new Date(b.at) - new Date(a.at) || (a.id < b.id ? 1 : -1)).slice(0, limit);
}

module.exports = { putOn, takeOff, list, runRef, CAN_GO_ON };
