// server/donors/giftConfirm.js · HONEST-16 item 1. "THE AMOUNT IS RIGHT", ON THE PROFILE.
//
//   POST /gifts/:id/confirm-amount      a person says the amount of a gift saved through "Save anyway?" is right
//
// Until then the gift is money on file and in no ask (shared/numbers/giftCheck.js). Pressed twice it answers the same.
// An edit that changes the amount asks and marks again by the same rule (afterAmountEdit), so an amount corrected to an
// ordinary one needs no confirming.
// ponytail: a confirmed amount has no undo of its own; editing the amount starts the question over.
//   GET, PUT /settings/gift-check       the amount a typed gift asks from ({ over }: dollars, or blank for Steward's line)
"use strict";
const express = require("express");
const GA = require("./giftAsks");
const O = require("../../shared/numbers/giftOutlier");
const CHECK = require("../../shared/numbers/giftCheck");
const { usd } = O;
const { centsOf } = require("../../shared/numbers/money");
const { toCents } = require("../money/cents");

const routers = { r1: express.Router() };
// What else runs once an amount is confirmed, registered at boot by the product that holds it. fn(deps, { orgId, giftId }).
const listeners = new Map();
const onConfirmed = (name, fn) => { listeners.set(name, fn); };

// After PUT /gifts/:id wrote a new amount. g is the gift as it was; newCents what it is now.
async function afterAmountEdit({ query, run }, { orgId, g, newCents, answers }) {
  if (newCents === centsOf(g)) return;
  const marked = await GA.savedAnyway(query, { orgId, donorId: g.donor_id, cents: newCents, except: g.id,
    answers: { confirmFarOutside: answers.confirmFarOutside === true || CHECK.isUnconfirmed(g) } });
  await run(`UPDATE gifts SET amount_asked_at = ${marked ? "NOW()" : "NULL"}, amount_confirmed_at = NULL, amount_confirmed_by = NULL, amount_confirmed_by_name = NULL
              WHERE id = ? AND org_id = ?`, [g.id, orgId]);
}

// The one step for somebody whose newest big gift nobody has confirmed.
const CHECK_DO = "A gift on file is far larger than usual and nobody has confirmed its amount. Open Giving and press The amount is right, or edit the gift.";
const checkStep = mark => require("../../shared/numbers/holdWords").orMarked(mark, `${CHECK_DO} Steward suggests no ask until then.`, CHECK_DO);   // FIX-290: `mark` is holdWords.js markOf

// The org's line today, and the one sentence that says it.
async function lineFor(query, orgId) {
  const p = await O.orgPattern(query, orgId);
  const how = p.setCents ? "the amount set here"
    : p.gifts >= O.ORG_PATTERN && p.typicalCents > 0 && p.line > O.ORG_TIMES * p.typicalCents ? `the lowest amount Steward checks on its own (${O.ORG_TIMES} times your usual large gift of the last ${O.RECENT_YEARS} years, ${usd(p.typicalCents)}, is less)`
    : p.gifts >= O.ORG_PATTERN && p.typicalCents > 0 ? `${O.ORG_TIMES} times your usual large gift of the last ${O.RECENT_YEARS} years (${usd(p.typicalCents)}: ${Math.round(O.TYPICAL * 100)} of every 100 gifts are that size or smaller)`
    : `Steward's first line, until you have ${O.ORG_PATTERN} gifts from the last ${O.RECENT_YEARS} years to compare with`;
  return { setCents: p.setCents, lineCents: p.line, typicalCents: p.typicalCents,
    sentence: `When somebody types a gift of ${usd(p.line)} or more, Steward asks before it saves: ${how}. One very large gift does not move this amount. A gift saved that way is on file and in no total or suggested ask until someone confirms the amount on the person's Giving tab.` };
}

function mount(ctx) {
  const { query, run, requireAuth, requireAdmin, checkWriteAccess, wrap, actor } = ctx;
  routers.r1.get("/settings/gift-check", requireAuth, wrap(async (req, res) => res.json(await lineFor(query, req.user.orgId))));
  routers.r1.put("/settings/gift-check", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
    const typed = String((req.body && req.body.over) ?? "").replace(/[$,\s]/g, "");
    let cents = null;
    if (typed) {
      if (!/^\d{1,10}(\.\d{1,2})?$/.test(typed) || !(Number(typed) > 0))
        return res.status(400).json({ error: "invalid_amount", message: "Type a dollar amount above zero, like 25,000, or leave it empty for Steward's own line.", field: "over" });
      cents = toCents(typed);
    }
    await run("UPDATE orgs SET gift_ask_over_cents = ? WHERE id = ?", [cents, req.user.orgId]);
    res.json(await lineFor(query, req.user.orgId));
  }));
  routers.r1.post("/gifts/:id/confirm-amount", requireAuth, checkWriteAccess, wrap(async (req, res) => {
    const orgId = req.user.orgId;
    const [g] = await query(
      `SELECT g.id, g.donor_id, g.import_id, g.amount, g.amount_asked_at, g.amount_confirmed_at, d.name FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
        WHERE g.id = ? AND g.org_id = ? AND d.deleted_at IS NULL AND d.erased_at IS NULL`, [req.params.id, orgId]);
    if (!g) return res.status(404).json({ error: "Gift not found" });
    const amount = usd(centsOf(g));
    if (CHECK.isUnconfirmed(g)) {
      const who = actor(req);
      await require("../core/signals").together(async () => {   // SIGNALS-1
        const [now] = await query("UPDATE gifts SET amount_confirmed_at = NOW(), amount_confirmed_by = ?, amount_confirmed_by_name = ? WHERE id = ? AND org_id = ? AND amount_confirmed_at IS NULL RETURNING *",
          [who.id, who.name, g.id, orgId]);
        if (now) await require("./giftSignals").changed(orgId, "confirmed", null, now, who);
      });
      // FIX-66: a confirmed gift starts counting in every total (countsInTotals.js), so the stored totals recompute.
      await require("../effects/afterChange").afterChange(orgId, [g.donor_id], { door: "gift_form", starts: !g.import_id })
        .catch(e => console.error("[gift-confirm] after-change:", e.message));
      // FIX-70 item 5: and what waited for the yes (its thank-you draft, its step, its journeys) runs now.
      for (const [name, fn] of listeners) await Promise.resolve(fn({ query, orgToday: ctx.orgToday, orgTz: ctx.orgTz }, { orgId, giftId: g.id }))
        .catch(e => console.error(`[gift-confirm] ${name}:`, e.message));
    }
    res.json({ id: g.id, confirmed: true, sentence: `${g.name}'s ${amount} gift is confirmed. It counts in every total and in their suggested ask from now on.` });
  }));
}

module.exports = { onConfirmed, checkStep, routers, mount, afterAmountEdit };
