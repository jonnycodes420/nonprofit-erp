// server/finance/recordDeposit.js · ATLAS-14 item 3. ONE BANK DEPOSIT, ITS GIFTS MARKED.
//
//   POST /finance/deposits/record   { giftIds, cents, depositedOn }
//
// A deposit slip names an amount and the checks it holds. This records it: each
// gift is marked deposited on the day the money reached the bank, under one
// deposit name, and only when every gift is still on Finance's "Not yet on a
// deposit" list (server/finance/notYetDeposited.js) and their money adds up to
// the slip's amount to the cent. Anything else changes nothing and says why.
// One deposit_marks row per gift, one batch per deposit, so Finance's own Undo
// (POST /finance/imported-deposited/undo) puts each gift back exactly as it was.
// Atlas's deposit match (server/atlas/inContext/deposit.js) approves through here.
"use strict";
const { newId } = require("../shared/newId");
const ND = require("./notYetDeposited");
const money = require("../money/money");

const DAY = /^\d{4}-\d{2}-\d{2}$/;
// The words a person reads in the Deposit column: the day and the amount.
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dayWords = d => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(d || "")); return m ? `${MON[+m[2] - 1]} ${+m[3]}, ${m[1]}` : String(d || ""); };
const refOf = (day, cents) => `Deposit of ${money.formatCents(cents)} on ${dayWords(day)}`;

function mount({ app, wrap, requireAuth, checkWriteAccess, actor, orgToday, orgTz }) {
  app.post("/finance/deposits/record", requireAuth, checkWriteAccess, wrap(async (req, res) => {
    const orgId = req.user.orgId, who = actor(req), b = req.body || {};
    const ids = [...new Set((Array.isArray(b.giftIds) ? b.giftIds : []).map(String))].slice(0, 500);
    const cents = Math.round(Number(b.cents));
    const day = String(b.depositedOn || "");
    if (!ids.length) return res.status(400).json({ error: "no_gifts", sentence: "Choose the gifts this deposit holds." });
    if (!(cents > 0)) return res.status(400).json({ error: "no_amount", sentence: "Say how much the deposit was." });
    if (!DAY.test(day)) return res.status(400).json({ error: "bad_day", sentence: "Say the day the deposit reached the bank." });
    if (day > orgToday(await orgTz(orgId))) return res.status(400).json({ error: "future", sentence: "A deposit can't be dated after today." });   // ORG_TZ_SEAM_OK
    const batchId = newId("dmb");
    const out = await require("../../db").withTransaction(async (client) => {
      const open = (await client.query(
        `SELECT g.id, g.deposited_on, g.deposit_ref, ROUND(g.amount * 100)::bigint AS cents
           FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
          WHERE g.org_id = $1 AND g.id = ANY($2::text[]) AND d.deleted_at IS NULL AND ${ND.SQL("g")}
          FOR UPDATE OF g`, [orgId, ids])).rows;
      if (open.length !== ids.length) return { refused: { status: 409, error: "not_open",
        sentence: `${ids.length - open.length === 1 ? "One of those gifts is" : `${ids.length - open.length} of those gifts are`} not on Not yet on a deposit any more, so nothing was recorded.` } };
      const held = require("../../shared/numbers/depositMatch").heldCents(open);
      if (held !== cents) return { refused: { status: 400, error: "does_not_foot",
        sentence: `Those gifts add up to ${money.formatCents(held)}, not ${money.formatCents(cents)}, so nothing was recorded.` } };
      const ref = refOf(day, cents);
      for (const g of open) {
        await client.query(`INSERT INTO deposit_marks (id, org_id, batch_id, gift_id, import_id, before_deposited_on, before_deposit_ref, created_by, created_by_name)
                            VALUES ($1,$2,$3,$4,NULL,$5,$6,$7,$8)`, [newId("dmk"), orgId, batchId, g.id, g.deposited_on, g.deposit_ref, who.id, who.name]);
        await client.query(`UPDATE gifts SET deposited_on = $1, deposit_ref = $2 WHERE id = $3 AND org_id = $4`, [day, ref, g.id, orgId]);
      }
      return { marked: open.length, ref };
    });
    if (out.refused) return res.status(out.refused.status).json(out.refused);
    if (req.audit) req.audit.summary(`Recorded a deposit of ${money.formatCents(cents)}: ${out.marked} ${out.marked === 1 ? "gift" : "gifts"}`, { count: out.marked });
    res.status(201).json({ batchId, marked: out.marked, cents, depositedOn: day, ref: out.ref,
      sentence: `Recorded the ${money.formatCents(cents)} deposit of ${dayWords(day)}: ${out.marked} ${out.marked === 1 ? "gift is" : "gifts are"} marked deposited. Undo puts ${out.marked === 1 ? "it" : "them"} back under Not yet on a deposit.` });
  }));
}

module.exports = { mount, refOf };
