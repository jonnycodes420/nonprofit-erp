// server/donors/giftUnconfirm.js · FIX-66 item 2. A SAFE WAY TO MAKE A GIFT NOBODY HAS CONFIRMED.
//
// Jarvis's retest of the $5,000,000 gift was blocked: the only way to make an unconfirmed gift was to type one past
// "Save anyway?". For orgs whose gifts arrive from a sync (and for checking the rule), an admin can now mark a gift
// not confirmed: Record a gift › More › "Mark as unconfirmed" (markUnconfirmed: true on POST /donors/:id/gifts), or
// on a gift already on file:
//   POST /gifts/:id/mark-unconfirmed    admin only; the gift leaves every total (countsInTotals.js) until someone
//                                       presses "The amount is right" (POST /gifts/:id/confirm-amount)
// Staff never see the control and the server refuses it for them (403), whatever the browser sends.
"use strict";
const express = require("express");
const routers = { r1: express.Router() };

// The role in this session's org, read live (requireAdmin's rule); true only for an admin or a support session.
async function isAdmin(req) {
  if (req.user && req.user.support) return true;
  return (await require("../auth/access").liveRoleIn(req.user.userId, req.user.orgId)) === "admin";
}
// POST /donors/:id/gifts: { refused } when a staff member sent markUnconfirmed, else { marked: bool }.
async function markFromForm(req) {
  if (!(req.body && req.body.markUnconfirmed === true)) return { marked: false };
  if (!(await isAdmin(req))) return { refused: { status: 403, body: { error: "admin_only", message: "Only an admin can mark a gift as not confirmed." } } };
  return { marked: true };
}

const ROW_WORDS = "Not confirmed · not in any total";

function mount(ctx) {
  const { query, requireAuth, requireAdmin, checkWriteAccess, wrap, actor } = ctx;
  routers.r1.post("/gifts/:id/mark-unconfirmed", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
    const orgId = req.user.orgId;
    const [g] = await query(
      `SELECT g.id, g.donor_id, g.amount, d.name FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
        WHERE g.id = ? AND g.org_id = ? AND d.deleted_at IS NULL AND d.erased_at IS NULL`, [req.params.id, orgId]);
    if (!g) return res.status(404).json({ error: "Gift not found" });
    const who = actor(req);
    await require("../core/signals").together(async () => {   // SIGNALS-1: one change, one signal
      const [now] = await query(
        `UPDATE gifts SET amount_asked_at = COALESCE(amount_asked_at, NOW()), amount_confirmed_at = NULL, amount_confirmed_by = NULL, amount_confirmed_by_name = NULL
          WHERE id = ? AND org_id = ? RETURNING *`, [g.id, orgId]);
      if (now) await require("./giftSignals").changed(orgId, "unconfirmed", null, now, who);
    });
    // The person's stored totals drop now: the one after-change step, with its recalc.
    await require("../effects/afterChange").afterChange(orgId, [g.donor_id], { door: "gift_form", starts: false })
      .catch(e => console.error("[gift-unconfirm] after-change:", e.message));
    req.audit && req.audit.action && req.audit.action(`marked gift ${g.id} not confirmed`);
    res.json({ id: g.id, unconfirmed: true, words: ROW_WORDS,
      sentence: `${g.name}'s gift is marked not confirmed. It is in no total until someone presses The amount is right.` });
  }));
}

module.exports = { routers, mount, markFromForm, isAdmin, ROW_WORDS };
