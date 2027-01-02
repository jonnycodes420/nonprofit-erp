// server/billing/orders.js · close links, the sign-in a paid order lands on, and the order pages
// (server/onboard/), which it mounts.
//
// SPLIT-7: moved VERBATIM from routes/billing.js. Nothing in it changed.
//
// routes/billing.js mounts it: its router sits inside routes/billing.js's r1, at the place
// its routes held in the one file, under the same middleware.
// mount() runs once at the end of boot with server.js's ctx and what the modules
// mounted before it hand back. A relative require() or import() reads from this folder.
// Tests read it through readSource("server.js") and splitText("routes/billing.js") (scripts/lib/readSource.js).
const express = require("express");
const BILL1 = require("./bill1Routes");
const { newId } = require("../shared/newId");   // IDS-1: every new row id is prefix + 20 hex

const routers = {
  r1: express.Router(),
};

function mount(ctx) {
const {
  billingStripe, CLOSE_PLANS, crypto, handleBillingConfigError, passwordResetLimiter, planAmountUsd,
  planInterval, publicAppUrl, query, registerLimiter, requireAuth, requireSuperAdmin, resend, run,
  signToken, wrap,
} = ctx;
let app = routers.r1;

// POST /admin/close-links — mint one. Super-admin only.
// CLOSE-1: the body lives in server/billing/closeMint.js, the one close path
// both this route and the HubSpot deal sync call.
app.post("/admin/close-links", requireAuth, requireSuperAdmin, wrap(async (req, res) => {
  const out = await require("./closeMint").mintCloseLink({
    body: req.body, actor: { id: req.user.userId, name: req.user.email } });
  res.status(out.status).json(out.json);
}));
require("./hubspotRoutes").mount(app, { ...ctx, handleBillingConfigError, mintSigninKey, signinSuccessUrl });   // CLOSE-1: configures closeMint; the HubSpot sync's /ops routes
BILL1.mount(app, { ...ctx, mintSigninKey, signinSuccessUrl });   // BILL-1: Next charges, the close link's page, a fresh link

// ── FIX-32 · CHECKOUT SIGNS HER IN ─────────────────────────────────────────
// After paying she used to land on /login with no password. Now the success
// URL carries a one-time key (only its sha256 is stored). The page trades it,
// together with Stripe's {CHECKOUT_SESSION_ID}, for a session. Neither half is
// trusted alone: the key must hash to the close link's, the session id must be
// that link's, Stripe must say the session is complete, and the key is spent
// on first use and dies SIGNIN_KEY_HOURS after the link was made.
const SIGNIN_KEY_HOURS = 24;
function mintSigninKey() {
  const key = crypto.randomBytes(24).toString("base64url");
  return { key, hash: crypto.createHash("sha256").update(key).digest("hex") };
}
function signinSuccessUrl(key) {
  // Stripe substitutes {CHECKOUT_SESSION_ID} itself; it must stay unencoded.
  return publicAppUrl() + "/signed-up?session_id={CHECKOUT_SESSION_ID}&k=" + encodeURIComponent(key);
}
async function checkoutSigninLink(b) {
  const sessionId = String(b.sessionId || "").trim(), key = String(b.key || "").trim();
  if (!sessionId || !key) return null;
  const hash = crypto.createHash("sha256").update(key).digest("hex");
  const rows = await query(
    `SELECT * FROM close_links WHERE stripe_session_id=? AND signin_key_hash=? AND target_org_id IS NULL
        AND COALESCE(session_at, created_at) > NOW() - (? * INTERVAL '1 hour')`, [sessionId, hash, SIGNIN_KEY_HOURS]);
  return rows[0] || null;
}
const CHECKOUT_SIGNIN_BAD = { error: "signin_link_invalid",
  message: "This sign-in link has expired or was already used. We can email you a fresh one." };

// GET /public/checkout-signin: the prod smoke's read-only proof that the
// route Checkout depends on is deployed (scripts/ci/status.js). Says nothing else.
app.get("/public/checkout-signin", (req, res) => res.json({ ok: true, route: "checkout-signin" }));

// POST /public/checkout-signin { sessionId, key }
//   200 { token, user, org }       signed in, once
//   202 { status:"pending", orgName }  Stripe has the card, the org is still being made
//   410 signin_link_invalid        wrong, expired or already spent
app.post("/public/checkout-signin", registerLimiter, wrap(async (req, res) => {
  const link = await checkoutSigninLink(req.body || {});
  if (!link) return res.status(410).json(CHECKOUT_SIGNIN_BAD);
  if (link.signin_used_at) return res.status(410).json({ ...CHECKOUT_SIGNIN_BAD, orgName: link.org_name });
  if (!billingStripe) return res.status(503).json({ error: "stripe_not_configured", message: "Checkout is not available right now." });
  // Stripe is the witness that this browser finished paying for THIS link.
  let session;
  try { session = await billingStripe.checkout.sessions.retrieve(link.stripe_session_id); }
  catch (e) {
    console.error("[checkout-signin] could not read the Checkout session:", e.message);
    return res.status(202).json({ status: "pending", orgName: link.org_name });
  }
  if (!session || session.status !== "complete" || session.metadata?.closeLinkId !== link.id) {
    return res.status(202).json({ status: "pending", orgName: link.org_name });
  }
  if (!link.org_id) return res.status(202).json({ status: "pending", orgName: link.org_name });
  const users = await query(
    `SELECT * FROM users WHERE org_id=? AND lower(email)=lower(btrim(?)) AND deactivated_at IS NULL`,
    [link.org_id, link.contact_email]);
  if (!users.length) return res.status(202).json({ status: "pending", orgName: link.org_name });
  const user = users[0], TF = require("../auth/twoFactor");
  if (user.mfa_enabled_at || user.is_super_admin || await TF.needsTwoFactorIn(user.id, user.org_id, user.role)) {
    // Never a way round two-step: that person signs in at the front door.
    return res.status(410).json({ ...CHECKOUT_SIGNIN_BAD, orgName: link.org_name });
  }
  // Spent here, atomically: two tabs racing get one session between them.
  const spent = await query(
    `UPDATE close_links SET signin_used_at=NOW() WHERE id=? AND signin_used_at IS NULL RETURNING id`, [link.id]);
  if (!spent.length) return res.status(410).json({ ...CHECKOUT_SIGNIN_BAD, orgName: link.org_name });
  const [org] = await query("SELECT * FROM orgs WHERE id=?", [user.org_id]);
  req.audit.org(user.org_id);
  req.audit.actor({ kind: "user", id: user.id, name: user.name || user.email });
  req.audit.entity("user", user.id, user.email);
  req.audit.action("signed in after Checkout");
  const made = await TF.whileUnchanged(user, () => TF.issueSession(user, req, signToken));   // FIX-286
  if (!made) return res.status(410).json({ ...CHECKOUT_SIGNIN_BAD, orgName: link.org_name });
  const { token } = made;
  res.json({
    token,
    user: { id: user.id, email: user.email, name: user.name, role: user.role, isSuperAdmin: false, mfaEnabled: false },
    org: { ...require("../org/orgForBrowser").orgForBrowser(org, user.role), onboarding_complete: org.onboarding_complete ?? 0 },
  });
}));

// POST /public/checkout-signin/email { sessionId, key }: the fallback when the
// page gave up waiting. Sends the same set-your-password link the welcome
// email carries, to the address on the close link and nowhere else.
app.post("/public/checkout-signin/email", passwordResetLimiter, wrap(async (req, res) => {
  const link = await checkoutSigninLink(req.body || {});
  if (!link) return res.status(410).json(CHECKOUT_SIGNIN_BAD);
  const masked = String(link.contact_email).replace(/^(.).*(@.*)$/, "$1***$2");
  if (!link.org_id) {
    // The welcome email goes out the moment the org exists; nothing to add.
    return res.json({ ok: true, sent: false, to: masked,
      message: `We will email ${masked} a sign-in link as soon as ${link.org_name} is ready.` });
  }
  const [user] = await query(`SELECT id, email FROM users WHERE org_id=? AND lower(email)=lower(btrim(?))`,
    [link.org_id, link.contact_email]);
  if (!user) return res.json({ ok: true, sent: false, to: masked,
    message: `We will email ${masked} a sign-in link as soon as ${link.org_name} is ready.` });
  const mail = await sendSigninLinkEmail(user);
  res.json({ ok: true, sent: mail.sent, to: masked,
    message: mail.sent ? `We emailed a sign-in link to ${masked}.`
      : `The email service did not take it just now. Use "Forgot password" on the sign-in page with ${masked}.` });
}));

async function sendSigninLinkEmail(user) {
  const token = crypto.randomBytes(32).toString("hex");
  await run(`INSERT INTO password_reset_tokens (id, user_id, token, expires_at) VALUES (?, ?, ?, NOW() + INTERVAL '1 hour')`,
    [newId("prt"), user.id, require("../auth/auth").resetTokenHash(token)]);
  const link = `${publicAppUrl()}/reset-password?token=${token}`;
  if (!process.env.RESEND_API_KEY) {
    console.error(`[checkout-signin] MAIL IS NOT CONFIGURED (RESEND_API_KEY unset): the sign-in link for ${user.email} was NOT sent.`);
    return { sent: false };
  }
  try {
    const { error } = await resend.emails.send({
      from: process.env.DEMO_SMTP_FROM || "noreply@stewardapp.dev", to: user.email,
      subject: "Your Steward sign-in link",
      html: `<div style="font-family:'Jost',Helvetica,Arial,sans-serif;font-size:15px;color:#0f1a12;line-height:1.7">`
        + require("../shared/stewardLogo").mailLogoLine()
        + `<p>Set your password to sign in to Steward. This link works for one hour.</p>`
        + `<p><a href="${link}" style="color:#0D5C3A">Set your password</a></p></div>`,
    });
    if (error) throw new Error(error.message);
    return { sent: true };
  } catch (e) {
    console.error("[checkout-signin] sign-in email failed:", e.message);
    return { sent: false };
  }
}

// ONBOARD-4 item 1 · PUBLIC SIGNUP IS CLOSED (Jonathan, 23 Nov 2026). Onboarding is a real
// commitment with a setup fee, so nobody signs up cold on the website: the site's one action is
// Book a call (/book), and every org that signs does it after that call, through the close link
// Jonathan sends (POST /admin/close-links, untouched). This door refuses every body the same way,
// with the same words, and writes nothing and sends nothing. Everything it shared with the close
// link (the plans, the Stripe price check, Checkout, the agreement, provisioning) stays where it
// is; only the public door went. Orgs that signed up publicly before this keep their accounts.
const SIGNUP_CLOSED = Object.freeze({
  error: "signup_closed",
  message: "Steward starts with a call. Book one at www.stewardgives.com/book and we'll set Steward up with you.",
  book: "/book",
});
// THE PLANTED DEFECT (ONBOARD4_PLANT=signupopen, tests only): the door answers as if it were open.
const SIGNUP_PLANT = process.env.TEST_MODE === "1" ? process.env.ONBOARD4_PLANT || "" : "";
app.post("/public/signup", registerLimiter, wrap(async (req, res) => {
  if (SIGNUP_PLANT === "signupopen") return res.status(202).json({ sent: true });
  res.status(410).json(SIGNUP_CLOSED);
}));

// GET /admin/close-links — what has been handed out, and what it became.
app.get("/admin/close-links", requireAuth, requireSuperAdmin, wrap(async (req, res) => {
  const rows = await query(
    `SELECT c.*, o.name AS created_org_name, o.trial_ends_at,
            t.name AS target_org_name, t.timezone
       FROM close_links c
       LEFT JOIN orgs o ON o.id = c.org_id
       LEFT JOIN orgs t ON t.id = c.target_org_id
      ORDER BY c.created_at DESC LIMIT 100`, []);
  // "Configured" is not "correct" — production proved that: every price id was
  // set and every AMOUNT was the retired one. So this reports what Stripe
  // actually holds, and whether it matches what the page would quote.
  const plans = await Promise.all(CLOSE_PLANS.filter(p => !p.legacy).map(async p => {   // PRICING-3: a held band is not offered
    const priceId = process.env[p.env] || null;
    // GTM-1a — the amount and the CADENCE both come off the plan now. A
    // yearly tier charges the yearly figure on a `year` interval, and
    // comparing it against a monthly one would report every yearly price as
    // broken.
    const want = planAmountUsd(p), wantInterval = planInterval(p);
    const row = { id: p.id, name: p.name, monthlyUsd: p.monthlyUsd, amountUsd: want,
                  interval: wantInterval, internal: !!p.internal, env: p.env,
                  configured: !!priceId, ready: false };
    if (!priceId || !billingStripe) return row;
    try {
      const price = await billingStripe.prices.retrieve(priceId);
      row.stripeAmountUsd = price.unit_amount != null ? price.unit_amount / 100 : null;
      row.stripeInterval = price.recurring ? `${price.recurring.interval_count || 1} ${price.recurring.interval}` : null;
      row.ready = price.unit_amount === want * 100 && price.currency === "usd"
        && !!price.recurring && price.recurring.interval === wantInterval && (price.recurring.interval_count || 1) === 1;
    } catch (e) { row.error = "price_unreadable"; }
    return row;
  }));
  // BILL-1 item 2: each link's state is the one its own page shows (closeTerms.closeState), orders included.
  const more = await BILL1.adminLinks({ query, billingStripe, publicAppUrl }, rows);
  res.json({
    plans, orderLinks: more.orderLinks,
    links: rows.map(r => ({
      id: r.id, orgName: r.org_name, contactEmail: r.contact_email, plan: r.plan,
      status: r.status, orgId: r.org_id,
      trialEndsAt: r.trial_ends_at, createdAt: r.created_at, completedAt: r.completed_at,
      createdByName: r.created_by_name,
      // GTM-1a 5 — every signup lists here. `signupSource` is 'public' when
      // the visitor pressed the button themselves and null when Jonathan
      // minted the link, so the console can tell a deal he closed from one
      // that closed itself. The estimate is what they said their size was,
      // which is the number GTM-1b 1 checks against a real count after the
      // import.
      signupSource: r.signup_source || null,
      contactName: r.contact_name || null,
      estimatedDonors: r.estimated_donors == null ? null : Number(r.estimated_donors),
      billingInterval: r.billing_interval || null,
      // Which EXISTING org this link attaches to, if any. A link with a target
      // reads differently in the list - it did not create the organisation it
      // names, it put one that was already here onto a plan.
      targetOrgId: r.target_org_id || null,
      targetOrgName: r.target_org_name || null,
      ...more.of(r),   // CLOSE-1: the deal, its owner and what HubSpot was told; BILL-1: the link, its terms and its state
    })),
    hubspot: more.hubspot,
  });
}));
require("../onboard/routes").mount(ctx);   // ONBOARD-1
}

module.exports = {
  routers, mount,
};
