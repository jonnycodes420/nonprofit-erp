// server/onboard/firstPassword.js · ORDER-5 item 1. SHE CHOOSES A PASSWORD BEFORE SHE LEAVES THE FIRST SCREEN.
//
// The signer an order made the first admin of a new org (orderSignin.makeAdmin) lands on /setup signed in by
// the one-time key, with a random password nobody is told (users.first_password_due). Until she chooses one,
// the next day she couldn't sign in without "Forgot password". So:
//
//   GET  /onboard/first-password        { due, skipped, welcome }: whether to ask, and the welcome screen's facts
//                                       (her first name, the org, the order number, the plan, the first charge,
//                                       the card), read from her org's signed order. A GET changes nothing.
//   POST /onboard/first-password        { password }: the house rule (8 characters or more). It replaces the
//                                       random hash, clears the flag, and revokes nothing else (this session and
//                                       any other stay signed in).
//   POST /onboard/first-password/skip   "Skip for now", allowed once; /setup then carries a brass line with
//                                       the same field until she sets one.
//   GET  /onboard/order.pdf             her signed order, for the welcome screen's "Download PDF" (an admin of
//                                       the org, the newest signed order).
//
// Forgot password and Settings → Security clear the flag too (routes/billing.js, server/org/me.js).
// THE PLANTED DEFECT (ORDER5_PLANT=randomhash, TEST_MODE=1): saving keeps the random hash, as main did, so the
// second sign-in fails (tests/order5-first-password.test.js goes red).
"use strict";
const express = require("express");
const bcrypt = require("bcryptjs");

const routers = { r1: express.Router() };
const MIN = 8;
const NOT_DUE = { error: "not_due", message: "Your password is already set. Change it in Settings, Your preferences, Sign-in." };
const PLANT = process.env.TEST_MODE === "1" ? process.env.ORDER5_PLANT || "" : "";

function mount(ctx) {
  const { query, run, wrap, requireAuth, requireAdmin } = ctx;
  const app = routers.r1;
  const me = async req => (await query(`SELECT id, org_id, email, name, first_password_due, first_password_skipped_at FROM users WHERE id = ?`, [req.user.userId]))[0];
  const latestOrder = async orgId => (await query(`SELECT * FROM order_signatures WHERE org_id = ? ORDER BY signed_at DESC LIMIT 1`, [orgId]))[0] || null;

  app.get("/onboard/first-password", requireAuth, wrap(async (req, res) => {
    const u = await me(req);
    if (!u || !u.first_password_due) return res.json({ due: false, skipped: false });
    const [org] = await query(`SELECT name, billing_card_brand, billing_card_last4 FROM orgs WHERE id = ?`, [u.org_id]);
    const sig = await latestOrder(u.org_id);
    const s = sig ? sig.snapshot : null;
    const brand = org && org.billing_card_brand ? org.billing_card_brand.charAt(0).toUpperCase() + org.billing_card_brand.slice(1) : null;
    res.json({ due: true, skipped: !!u.first_password_skipped_at, minLength: MIN,
      welcome: { firstName: String(u.name || "").split(" ")[0] || "", orgName: org ? org.name : "",
        order: s ? { number: s.orderNumber, plan: s.plan ? s.plan.price : (s.lines && s.lines[0] ? s.lines[0].amount : ""), reason: s.plan ? s.plan.reason : null,
          firstChargeOn: s.figures.firstChargeOn, card: org && org.billing_card_last4 ? `${brand || "Card"} ending ${org.billing_card_last4}` : null } : null } });
  }));

  app.post("/onboard/first-password", requireAuth, wrap(async (req, res) => {
    const u = await me(req);
    if (!u || !u.first_password_due) return res.status(409).json(NOT_DUE);
    const password = String((req.body || {}).password || "");
    if (password.length < MIN) return res.status(400).json({ error: "password_too_short", field: "password", message: `Your password needs at least ${MIN} characters.` });
    // FIX-286: only from a sign-in that stands, and only once.
    const TF = require("../auth/twoFactor"), hash = PLANT === "randomhash" ? null : bcrypt.hashSync(password, 12);
    const set = await TF.whileSignedIn(req.user, () => query(`UPDATE users SET password_hash = COALESCE(?, password_hash), first_password_due = false WHERE id = ? AND first_password_due RETURNING id`, [hash, u.id]));
    if (!set) { if (req.audit) req.audit.skip("session_revoked"); return res.status(401).json(TF.SIGNED_OUT); }
    if (!set.length) return res.status(409).json(NOT_DUE);
    if (req.audit) { req.audit.entity("user", u.id, u.email); req.audit.action("chose her first password"); }
    res.json({ ok: true, message: "Saved. Sign in next time with your email and this password." });
  }));

  app.post("/onboard/first-password/skip", requireAuth, wrap(async (req, res) => {
    const u = await me(req);
    if (!u || !u.first_password_due) return res.status(409).json({ error: "not_due", message: "Your password is already set." });
    const done = await query(`UPDATE users SET first_password_skipped_at = NOW() WHERE id = ? AND first_password_skipped_at IS NULL RETURNING id`, [u.id]);
    if (!done.length) return res.status(409).json({ error: "already_skipped", message: "You skipped this once already. Choose a password to keep signing in." });
    res.json({ ok: true });
  }));

  app.get("/onboard/order.pdf", requireAuth, requireAdmin, wrap(async (req, res) => {
    const sig = await latestOrder(req.user.orgId);
    if (!sig) return res.status(404).json({ error: "no_order", message: "There is no signed order for this organization." });
    const pdf = await require("./orderPdf").render(sig.snapshot, sig);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${sig.order_number}-signed.pdf"`);
    res.end(pdf);
  }));
}

// Any other way she sets a password (Forgot password, Settings) clears the flag.
const clearSql = `UPDATE users SET first_password_due = false WHERE id = ?`;

module.exports = { routers, mount, clearSql, MIN };
