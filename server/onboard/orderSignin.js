// server/onboard/orderSignin.js · ORDER-4 item 3. SIGNING GIVES HER AN ACCOUNT.
//
// An order for an org with nobody in it (made from the deal, server/admin/sales/makeOrg.js) has no one to
// sign in as. So, for that order only:
//
//   1. The card step's Checkout carries a one-time key, FIX-32's for a new org: the success URL is
//      /signed-up?session_id={CHECKOUT_SESSION_ID}&k=<key>&o=1. Only the key's SHA-256 is kept: on the
//      order (start_links.signin_key_hash, the newest) and on the Checkout Session's own metadata (each
//      session keeps the hash of the key it was made with, so a second tab's Checkout still lands her).
//   2. When Stripe says the card went in (startComplete.js), the signer becomes the org's first admin:
//      her email and her name as she signed, a random password nobody is told until ORDER-5's first
//      screen asks her to choose one (firstPassword.js). Nothing is sent.
//   3. POST /public/order-signin trades the key, once, for a session: the key must hash to the session's,
//      Stripe must say the session is complete, the order must be completed, she must be the org's admin,
//      the key is under 24 hours old, and it is spent atomically. Two-step and super-admin accounts are
//      refused, as FIX-32 refuses them. She lands on /setup.
//   4. POST /public/order-signin/email: with the same key, even an expired or spent one, "Set your password"
//      goes to the signer's own address and nowhere else, and only once she has signed and her card is in.
//      It is the one mail this file sends, and only because she pressed for it on her own page.
//
// A GET never changes state; there is no GET here.
"use strict";
const crypto = require("crypto");
const express = require("express");
const { newId } = require("../shared/newId");

const routers = { r1: express.Router() };

const KEY_HOURS = 24;
const sha = k => crypto.createHash("sha256").update(String(k)).digest("hex");
const same = (a, b) => { const x = Buffer.from(String(a || "")), y = Buffer.from(String(b || "")); return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y); };
const BAD = { error: "signin_link_invalid", message: "This sign-in link has expired or was already used. We can email you a link to set your password." };
const MAKER = "system:onboard/order-signin";

let deps = null;

// Does this org have someone to sign in as already? (A super-admin visiting is not her.)
async function hasAdmin(query, orgId) {
  const [r] = await query(`SELECT 1 FROM users WHERE org_id = ? AND deactivated_at IS NULL AND COALESCE(is_super_admin, false) = false LIMIT 1`, [orgId]);
  return !!r;
}

// The signer's email belongs to a Steward account elsewhere: emails are unique, so she can't be made this
// org's first admin. Send to sign says so before a link goes out (sendToSign.canOrder).
async function emailTakenElsewhere(query, email, orgId) {
  const [u] = await require("../db/orgScope").acrossOrgs("a login belongs to one person, whichever organization made it",   // FIX-99
    () => query(`SELECT org_id FROM users WHERE lower(email) = lower(btrim(?)) LIMIT 1`, [email]));
  return !!u && u.org_id !== orgId;
}

// The card step's Checkout for an order on an org with nobody in it: a new key for this session.
// Returns null when the org has its admin (her Checkout then lands as ORDER-1's always did).
async function forCheckout({ query, run, publicAppUrl }, link) {
  if (await hasAdmin(query, link.org_id)) return null;
  const key = crypto.randomBytes(24).toString("base64url");
  const at = Date.now();
  await run(`UPDATE start_links SET signin_key_hash = ?, signin_key_at = ? WHERE id = ?`, [sha(key), new Date(at).toISOString(), link.id]);
  return {
    // Stripe puts the session id in; {CHECKOUT_SESSION_ID} must stay unencoded.
    successUrl: `${publicAppUrl()}/signed-up?session_id={CHECKOUT_SESSION_ID}&k=${encodeURIComponent(key)}&o=1`,
    metadata: { signinKeyHash: sha(key), signinKeyAt: String(at) },
  };
}

// Stripe says the card went in. The signer becomes the org's first admin, when the order carried a key and
// the org still has nobody. Idempotent: a redelivered event finds her there.
async function makeAdmin(d, link) {
  const { query, run } = d;
  if (!link.signin_key_at) return { made: false, reason: "had_admin_before" };
  if (await hasAdmin(query, link.org_id)) return { made: false, reason: "has_admin" };
  const [sig] = await query(`SELECT signer_name, signer_email FROM order_signatures WHERE start_link_id = ?`, [link.id]);
  if (!sig) { console.error(`[order-signin] CRITICAL: order ${link.order_number} completed with no signature; no account made`); return { made: false, reason: "unsigned" }; }
  const email = String(sig.signer_email || "").trim().toLowerCase();
  if (await emailTakenElsewhere(query, email, link.org_id)) {
    console.error(`[order-signin] CRITICAL: order ${link.order_number}: the signer's email is a Steward account in another org; no account made for org ${link.org_id}`);
    return { made: false, reason: "email_elsewhere" };
  }
  const userId = newId("user");
  const hash = require("bcryptjs").hashSync(crypto.randomBytes(24).toString("hex"), 12);   // never told to anyone: she signs in with the key, or sets her own
  // ORDER-5 item 1: first_password_due puts "Choose a password so you can sign in next time" on her first screen.
  const made = await query(`INSERT INTO users (id, org_id, email, password_hash, name, role, first_password_due) VALUES (?, ?, ?, ?, ?, 'admin', true) ON CONFLICT DO NOTHING RETURNING id`,
    [userId, link.org_id, email, hash, String(sig.signer_name || email).slice(0, 200)]);
  if (!made.length) return { made: false, reason: "raced" };
  await require("../connections/alertReach").newOrgAlertDefaults(run, userId);   // HONEST-3 item 2
  console.log(`[order-signin] order ${link.order_number}: the signer is org ${link.org_id}'s first admin (${MAKER})`);
  return { made: true, userId, email };
}

// "Set your Steward password", to the account's own address. The email route above sends it on request; a check
// order (PAYCHECK-1), which has no Checkout key to land her signed in, sends it once her account is made.
async function sendSetPassword({ run, resend, publicAppUrl }, link, user) {
  const token = crypto.randomBytes(32).toString("hex");
  await run(`INSERT INTO password_reset_tokens (id, user_id, token, expires_at) VALUES (?, ?, ?, NOW() + INTERVAL '1 hour')`,
    [newId("prt"), user.id, require("../auth/auth").resetTokenHash(token)]);
  const url = `${publicAppUrl()}/reset-password?token=${token}`;
  if (!resend || !process.env.RESEND_API_KEY) return false;
  try {
    const { error } = await resend.emails.send({ from: process.env.DEMO_SMTP_FROM || "noreply@stewardapp.dev", to: user.email, subject: "Set your Steward password",
      html: `<div style="font-family:'Jost',Helvetica,Arial,sans-serif;font-size:15px;color:#0F1A12;line-height:1.7">${require("../shared/stewardLogo").mailLogoLine()}<p>You signed ${String(link.org_name || "your organization").replace(/[<>&"]/g, "")}'s Steward order. Set your password to sign in. This link works for one hour.</p>`
        + `<p><a href="${url}" style="color:#0D5C3A">Set your password</a></p></div>`,
      _stewardKind: "password_reset", _stewardOrgId: link.org_id });
    if (error) console.error("[order-signin] the set-your-password email was not accepted:", error.message);
    return !error;
  } catch (e) { console.error("[order-signin] the set-your-password email failed:", e.message); return false; }
}

// The order, the session and her account, for a key. { link, session, user, expired } or { status, body }.
async function readKey(body) {
  const { query, billingStripe } = deps;
  const sessionId = String((body || {}).sessionId || "").trim(), key = String((body || {}).key || "").trim();
  if (!/^cs_[A-Za-z0-9_]{6,200}$/.test(sessionId) || key.length < 20 || key.length > 100) return { status: 410, body: BAD };
  if (!billingStripe) return { status: 503, body: { error: "stripe_not_configured", message: "Checkout is not available right now." } };
  let session;
  try { session = await billingStripe.checkout.sessions.retrieve(sessionId); }
  catch (e) { console.error("[order-signin] could not read the Checkout session:", e.message); return { status: 202, body: { status: "pending" } }; }
  const meta = (session && session.metadata) || {};
  if (!meta.startLinkId || !same(meta.signinKeyHash, sha(key))) return { status: 410, body: BAD };
  const [link] = await query(`SELECT l.*, o.name AS org_name FROM start_links l JOIN orgs o ON o.id = l.org_id WHERE l.id = ? AND l.stripe_session_id IS NOT NULL`, [meta.startLinkId]);
  if (!link || (meta.orgId && meta.orgId !== link.org_id)) return { status: 410, body: BAD };
  const expired = !(Number(meta.signinKeyAt) > Date.now() - KEY_HOURS * 3600000);
  const email = String((link.order_json || {}).signerEmail || link.contact_email || "").toLowerCase();
  const [user] = await query(`SELECT * FROM users WHERE org_id = ? AND lower(email) = ? AND deactivated_at IS NULL`, [link.org_id, email]);
  return { link, session, user: user || null, expired };
}

function mount(ctx) {
  deps = ctx;
  const { query, run, wrap, resend, publicAppUrl, signToken, registerLimiter, passwordResetLimiter } = ctx;
  const app = routers.r1;

  app.post("/public/order-signin", registerLimiter, wrap(async (req, res) => {
    const r = await readKey(req.body);
    if (r.status) return res.status(r.status).json(r.body);
    const { link, session, user, expired } = r;
    if (expired || link.signin_used_at) return res.status(410).json({ ...BAD, orgName: link.org_name });
    if (session.status !== "complete" || link.status !== "completed" || !user) return res.status(202).json({ status: "pending", orgName: link.org_name });
    // Never a way round two-step: that person signs in at the front door.
    const TF = require("../auth/twoFactor");
    if (user.mfa_enabled_at || user.is_super_admin || user.role !== "admin" || await TF.needsTwoFactorIn(user.id, user.org_id, user.role)) return res.status(410).json({ ...BAD, orgName: link.org_name });
    const spent = await query(`UPDATE start_links SET signin_used_at = NOW() WHERE id = ? AND signin_used_at IS NULL RETURNING id`, [link.id]);
    if (!spent.length) return res.status(410).json({ ...BAD, orgName: link.org_name });
    const [org] = await query(`SELECT * FROM orgs WHERE id = ?`, [user.org_id]);
    req.audit.org(user.org_id);
    req.audit.actor({ kind: "user", id: user.id, name: user.name || user.email });
    req.audit.entity("user", user.id, user.email);
    req.audit.action(`signed in after signing order ${link.order_number}`);
    const made = await TF.whileUnchanged(user, () => TF.issueSession(user, req, signToken));   // FIX-286
    if (!made) return res.status(410).json({ ...BAD, orgName: link.org_name });
    const { token } = made;
    res.json({ token, user: { id: user.id, email: user.email, name: user.name, role: user.role, isSuperAdmin: false, mfaEnabled: false },
      org: { ...require("../org/orgForBrowser").orgForBrowser(org, user.role), onboarding_complete: org.onboarding_complete ?? 0 } });
  }));

  app.post("/public/order-signin/email", passwordResetLimiter, wrap(async (req, res) => {
    const r = await readKey(req.body);
    if (r.status && r.status !== 202) return res.status(r.status).json(r.body);
    if (r.status) return res.json({ ok: true, sent: false, message: "We could not check your order just now. Try again in a minute." });
    const { link, user } = r;
    const masked = String(user ? user.email : link.contact_email).replace(/^(.).*(@.*)$/, "$1***$2");
    // Only because she signed: an order with a signature and a card in, and her account made from it.
    const [signed] = await query(`SELECT 1 FROM order_signatures WHERE start_link_id = ?`, [link.id]);
    if (!signed || link.status !== "completed" || !user) {
      return res.json({ ok: true, sent: false, to: masked, message: `${link.org_name} is still being set up. Try again in a minute, and we'll email ${masked} a link to set your password.` });
    }
    const sent = await sendSetPassword(ctx, link, user);
    if (req.audit) req.audit.label(`order ${link.order_number}: "Set your Steward password" ${sent ? "sent" : "not sent"} to the signer`);
    res.json({ ok: true, sent, to: masked, message: sent ? `We emailed a link to set your password to ${masked}.` : `The email service did not take it just now. Use "Forgot password" on the sign-in page with ${masked}.` });
  }));
}

module.exports = { routers, mount, forCheckout, makeAdmin, sendSetPassword, hasAdmin, emailTakenElsewhere, KEY_HOURS, sha };
