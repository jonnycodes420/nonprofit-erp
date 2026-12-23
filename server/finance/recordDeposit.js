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
const money = require("../money/cents");
const MARKS = require("../core/deposits");

const DAY = /^\d{4}-\d{2}-\d{2}$/;
// The words a person reads in the Deposit column: the day and the amount.
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dayWords = d => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(d || "")); return m ? `${MON[+m[2] - 1]} ${+m[3]}, ${m[1]}` : String(d || ""); };
const refOf = (day, cents) => `Deposit of ${money.formatCents(cents)} on ${dayWords(day)}`;

function mount({ app, wrap, requireAuth, checkWriteAccess, actor, orgToday, orgTz, query }) {
  // FIX-86 item 5: the gifts to tick, Finance's "Not yet on a deposit" list itself, newest first. Reads only.
  app.get("/finance/deposits/open", requireAuth, wrap(async (req, res) => {
    res.json({ gifts: await require("../../shared/numbers/deposited").openGifts(query, req.user.orgId, ND.SQL("g")),
      sentence: "Gifts recorded as a check, cash or a bank transfer in the last 90 days that are on no deposit yet." });
  }));
  // Every deposit still standing, a slip's or one made from gifts on file, each with its own Undo.
  app.get("/finance/deposits", requireAuth, wrap(async (req, res) => {
    const admin = (await require("../auth/access").liveRoleIn(req.user.userId, req.user.orgId)) === "admin", tz = await orgTz(req.user.orgId);
    res.json({ deposits: await MARKS.list(query, req.user.orgId, { may: by => admin || (!!by && by === req.user.userId), timeZone: (tz && tz.timezone) || "UTC" }) });
  }));
  app.post("/finance/deposits/record", requireAuth, checkWriteAccess, wrap(async (req, res) => {
    const orgId = req.user.orgId, who = actor(req), b = req.body || {};
    const ids = [...new Set((Array.isArray(b.giftIds) ? b.giftIds : []).map(String))].slice(0, 500);
    const cents = Number.isInteger(b.cents) ? b.cents : 0;
    const day = String(b.depositedOn || "");
    if (!ids.length) return res.status(400).json({ error: "no_gifts", sentence: "Choose the gifts this deposit holds." });
    if (!(cents > 0)) return res.status(400).json({ error: "no_amount", sentence: "Say how much the deposit was." });
    if (!DAY.test(day)) return res.status(400).json({ error: "bad_day", sentence: "Say the day the deposit reached the bank." });
    if (day > orgToday(await orgTz(orgId))) return res.status(400).json({ error: "future", sentence: "A deposit can't be dated after today." });   // ORG_TZ_SEAM_OK
    const batchId = newId("dmb");
    const out = await require("../../db").withTransaction(async (client) => {
      const ref = refOf(day, cents);
      // FIX-86: through the one door that puts gifts on a deposit (server/core/deposits.js), from Finance's own list only
      const r = await MARKS.putOn(client, orgId, ids, { batchId, day, ref, who, rule: ND.SQL("g"), check: rows => {
        const held = require("../../shared/numbers/depositMatch").heldCents(rows);
        return held === cents ? null : { refused: { status: 400, error: "does_not_foot",
          sentence: `Those gifts add up to ${money.formatCents(held)}, not ${money.formatCents(cents)}, so nothing was recorded.` } };
      } });
      if (r.missing) return { refused: { status: 409, error: "not_open",
        sentence: `${r.missing === 1 ? "One of those gifts is" : `${r.missing} of those gifts are`} not on Not yet on a deposit any more, so nothing was recorded.` } };
      if (r.refused) return r;
      return { marked: r.marked, ref };
    });
    if (out.refused) return res.status(out.refused.status).json(out.refused);
    if (req.audit) req.audit.summary(`Recorded a deposit of ${money.formatCents(cents)}: ${out.marked} ${out.marked === 1 ? "gift" : "gifts"}`, { count: out.marked });
    res.status(201).json({ batchId, marked: out.marked, cents, depositedOn: day, ref: out.ref,
      sentence: `Recorded the ${money.formatCents(cents)} deposit of ${dayWords(day)}: ${out.marked} ${out.marked === 1 ? "gift is" : "gifts are"} marked deposited. Undo puts ${out.marked === 1 ? "it" : "them"} back under Not yet on a deposit.` });
  }));
}

module.exports = { mount, refOf };
