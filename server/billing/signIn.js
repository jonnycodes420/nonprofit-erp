// server/billing/signIn.js · signing in and out, a forgotten password, the closed sign-up door, and
// invites.
//
// SPLIT-7: moved VERBATIM from routes/billing.js. Nothing in it changed.
//
// routes/billing.js mounts it: its router sits inside routes/billing.js's r1, at the place
// its routes held in the one file, under the same middleware.
// mount() runs once at the end of boot with server.js's ctx and what the modules
// mounted before it hand back. A relative require() or import() reads from this folder.
// Tests read it through readSource("server.js") and splitText("routes/billing.js") (scripts/lib/readSource.js).
const express = require("express");
const { newId } = require("../shared/newId");   // IDS-1: every new row id is prefix + 20 hex

const routers = {
  r1: express.Router(),
};

function mount(ctx) {
const {
  bcrypt, billingCustomerColumn, billingStripe, checkPlanLimit, computeTrialEnd, crypto,
  displayNameCase, ensureOrgLedger, inviteeDisplayName, loginAccountLimiter, loginIpLimiter,
  mfaVerifyForUser, passwordResetLimiter, provisionNewOrgWorkflows, publicAppUrl, query,
  registerLimiter, requireAdmin, requireAuth, resend, run, sessionCache, signToken, uuid, wrap,
} = ctx;
let app = routers.r1;
// BUILD-38 Part 1 — kill all of a user's live sessions: stamp sessions_valid_after
// (auth.js rejects any token issued before it) and evict this instance's cache
// entry so revocation is immediate locally (other instances expire within TTL).
// Call on password reset/change, role change, removal, and deactivation. A future
// role-change/removal/deactivation route MUST call this.
async function invalidateUserSessions(userId) {
  await run("UPDATE users SET sessions_valid_after = NOW() WHERE id = ?", [userId]);
  sessionCache.evict(userId);
  // SEC-1 — and the rows, so the session list says what is true.
  await require("../auth/twoFactor").endSessions(userId, { by: "system:sessions-invalidated" }).catch(e => console.error("[sign-ins] ending a person's sign-ins failed; the cut-off above still ends the ones from before it:", e.message));
}

// ── Auth ───────────────────────────────────────────────────────────────────
app.post("/auth/login", loginIpLimiter, loginAccountLimiter, wrap(async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) return res.status(400).json({ error: "Email and password required" });

  const users = await query("SELECT * FROM users WHERE lower(email) = lower(btrim(?))", [email]);
  if (!users.length) return res.status(401).json({ error: "Invalid credentials" });

  const user = users[0];
  if (!bcrypt.compareSync(password, user.password_hash)) {
    return res.status(401).json({ error: "Invalid credentials" });
  }
  // BUILD-75 C.3 — a removed user cannot log in. Same generic message as a
  // wrong password: the login form is not the place to enumerate accounts.
  // BUILD-93 Part 2 — a deactivated account is told so, by name. The generic
  // message was deliberate (the login form is not the place to enumerate
  // accounts), but it only holds for a WRONG PASSWORD: here the password was
  // correct, so nothing is being disclosed that the person did not already
  // prove - and "Invalid credentials" sent somebody who still works there to
  // reset a password that was never the problem.
  if (user.deactivated_at) {
    return res.status(403).json({
      error: "account_deactivated",
      message: "This account has been deactivated. Contact your workspace admin.",
    });
  }

  const orgs = await query("SELECT * FROM orgs WHERE id = ?", [user.org_id]);
  const org = orgs[0];
  const isSuperAdmin = !!user.is_super_admin;

  // ── SEC-1 · TWO-FACTOR SIGN-IN ──────────────────────────────────────────
  // Password first (above), then the code. A correct password alone never
  // returns a session for someone with two-factor on: it returns
  // `mfa_required` and no token. The code can be the authenticator's, an
  // emailed one, or a recovery code. Five wrong codes lock code entry for
  // fifteen minutes. A browser she chose to trust skips the code for 30 days.
  const TF = require("../auth/twoFactor");
  const say = (verb, extra = {}) => {
    req.audit.org(user.org_id);
    req.audit.actor({ kind: "user", id: user.id, name: user.name || user.email });
    req.audit.entity("user", user.id, user.email);
    req.audit.action(verb);
    if (Object.keys(extra).length) req.auditLegacyChanges = { ...(req.auditLegacyChanges || {}), ...extra };
  };
  let trustToken = null;
  const must = TF.needsTwoFactor(user, org, user.role);   // FIX-172: the one question, asked by every door
  if (user.mfa_enabled_at) {
    const trusted = await TF.isTrusted(user, req.body.trustToken);
    if (!trusted) {
      const until = TF.lockedUntil(user);
      if (until) return res.status(429).json({ error: "mfa_locked", lockedUntil: until.toISOString(),
        message: `Too many wrong codes. Code entry opens again at ${until.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}.` });
      const code = String(req.body.code || "").trim();
      if (!code) {
        // FIX-15 Part 3: the sentence follows what actually happened to the code.
        const ec = user.mfa_method === "email" ? await TF.sendEmailCode(user, resend, "sign in") : null;
        return res.status(401).json({ error: "mfa_required", method: user.mfa_method || "totp",
          message: !ec ? "Enter the six-digit code from your authenticator app."
            : ec.sent ? `We emailed a six-digit code to ${user.email}. It works for ${TF.EMAIL_CODE_MINUTES} minutes.`
            : ec.reason === "too_soon" ? `A code went to ${user.email} a moment ago. Use that one; it works for ${TF.EMAIL_CODE_MINUTES} minutes.`
            : `Steward could not email a code to ${user.email} just now. Try again in a minute, or use a recovery code.` });
      }
      let how = null;
      if (TF.looksLikeRecovery(code) && await TF.useRecoveryCode(user, code)) how = "recovery";
      else if (user.mfa_method === "email" ? await TF.useEmailCode(user, code) : (await mfaVerifyForUser(user, code)) !== null) how = "code";
      if (!how) {
        const f = await TF.recordFailure(user, resend);
        if (f.locked) { say("two-factor locked after wrong codes"); return res.status(429).json({ error: "mfa_locked",
          message: `That was the ${TF.LOCK_AFTER}th wrong code. Code entry is paused for ${TF.LOCK_MINUTES} minutes${f.mailed ? ", and we emailed you" : ""}.` }); }
        return res.status(401).json({ error: "mfa_invalid", message: user.mfa_method === "email"
          ? "That code did not match, or it has expired." : "That code did not match. Codes change every 30 seconds." });
      }
      await TF.clearFailures(user);
      if (how === "recovery") {
        const left = await TF.recoveryLeft(user.id);
        say("signed in with a recovery code", { recoveryCodesLeft: left });
        await TF.mailUser(user, resend, "A recovery code was used on your Steward account",
          `Someone signed in to your Steward account with one of your recovery codes. ${left} ${left === 1 ? "code is" : "codes are"} left. If it was not you, change your password and make new codes in Settings, Your preferences, Sign-in.`);
      }
      if (req.body.trustBrowser === true) trustToken = await TF.trustBrowser(user, req);
    }
  } else if (must) {
    // Two-factor is required here and this person has not set it up (or an
    // owner reset it). The session opens ONLY the setup routes (auth.js), so
    // no donor data is reachable until it is done.
    const setupToken = signToken({ userId: user.id, orgId: user.org_id, email: user.email, role: user.role, isSuperAdmin, mfaSetup: true });
    return res.json({ mfaSetupRequired: true, token: setupToken,
      message: must === "super" ? "Super-admin accounts always use two-factor. Set it up to continue."
        : must === "reset" ? "Your two-factor was reset by an owner. Set it up again to continue."
        : "Your organization requires two-factor sign-in. Set it up to continue." });
  }

  const { token } = await TF.issueSession(user, req, signToken);
  // SECURE-2 item 7: a browser this person has not signed in from before
  // gets them one short email (sign-in mail: always on, only to themselves,
  // never on the shared demo login). The answer does not wait for it.
  try {
    const dev = await TF.rememberDevice(user, req, req.body && req.body.deviceId);
    if (dev.isNew && !TF.isDemoOrg(org)) {
      const where = TF.deviceLabel(req);
      const secure = `${publicAppUrl()}/app/settings?section=preferences&amp;subtab=signin`;
      TF.mailUser(user, resend, `New sign-in to Steward from ${where}`,
        `New sign-in to Steward from <strong>${where}</strong> on ${new Date().toUTCString()}.`
        + `<br><br>Not you? <a href="${secure}" style="color:#0D5C3A">Secure your account</a>: change your password, then sign out every other browser in Settings, Your preferences, Sign-in.`)
        .catch(e => console.error("[new-device] mail failed:", e.message));
    }
  } catch (e) { console.error("[new-device] could not record the browser:", e.message); }
  res.json({ token, trustToken, user: { id: user.id, email: user.email, name: user.name, role: user.role, isSuperAdmin, mfaEnabled: !!user.mfa_enabled_at, appearance: (await import("../../shared/appearance.js")).lookOf(user.appearance), portfolio: await require("../auth/portfolio").flagFor(user.id, user.org_id) }, org: { ...require("../org/orgForBrowser").orgForBrowser(org, user.role), onboarding_complete: org.onboarding_complete ?? 1 } });
}));

// SEC-1 — signing out ends THIS session on the server, not only in the browser.
// FIX-119: pressed, it ends this browser's phone alerts first, before the sign-in is asked for: one that had already ended for
// sitting idle is a 401 below, and her alerts must stop all the same. Signed out for sitting idle (`idle`), they stay.
const endAlertsHere = async (req, res, next) => {
  const held = req.body && req.body.idle === true ? null : require("../auth/auth").tokenSessionLoose(req);
  if (held && held.sid && !require("../auth/sessionCookie").cookieWriteRefusal(req, res, held.payload)) {
    try { await require("../core/phone/devices").signedOut(query, held.userId, held.sid, req.headers["user-agent"]); }
    catch (e) { console.error("[phone alerts] ending them at sign-out failed:", e.message); }   // the sign-out still goes on
  }
  next();
};
app.post("/auth/logout", endAlertsHere, requireAuth, wrap(async (req, res) => {
  if (req.user.sid) await require("../auth/twoFactor").revokeSessions("id=? AND user_id=?", [req.user.sid, req.user.userId], req.body && req.body.idle === true ? "system:idle" : req.user.userId);   // FIX-119: signed out for sitting idle, by the browser's own clock, is the same as by the server's
  req.audit.action("signed out");
  // SECURE-3: and the browser's session cookie goes with it.
  require("../auth/sessionCookie").clearSessionCookies(res, { supportOnly: req.sessionViaCookie === "support" });
  res.json({ ok: true });
}));

// SECURE-3 item 6 · THE TWO OLD SIGN-UP DOORS ARE CLOSED TO THE PUBLIC.
// /auth/register and /auth/register-org mint an account on the spot and say
// when an address is taken. No page calls them: a person signs up through
// /public/signup, which never says. Only the battery (TEST_MODE) and a
// signed-in super-admin provisioning an org (scripts/once/ckrh-provision.js)
// use them, so to anyone else they are not there (404, like any unknown path).
const legacyRegisterGate = (req, res, next) => {
  if (process.env.TEST_MODE === "1") return next();
  const { requireAuth404 } = require("../auth/auth");
  return requireAuth404(req, res, (err) => {
    if (err) return next(err);
    if (!req.user || !req.user.isSuperAdmin || req.user.support) {
      if (req.audit) req.audit.skip("not_found");
      return res.status(404).json({ error: "not_found" });
    }
    next();
  });
};

app.post("/auth/register", registerLimiter, legacyRegisterGate, wrap(async (req, res) => {
  // SECURE-2 item 3: a real email (with a "did you mean" hint) and a phone in one format.
  { const cv = await require("../shared/contactInputs").checkContact(req.body || {}, { email: ["email"] });
    if (cv.error) return res.status(400).json({ error: cv.error, message: cv.error, field: cv.field });
    if (req.body) Object.assign(req.body, cv.values); }
  const { email, password, name, orgName, orgMission, ein } = req.body;
  if (!email || !password || !orgName) {
    return res.status(400).json({ error: "Email, password, and org name required" });
  }
  if (password.length < 8) {
    return res.status(400).json({ error: "Password must be at least 8 characters" });
  }
  const normalizedEmail = email.trim().toLowerCase();

  const existing = await query("SELECT id FROM users WHERE lower(email) = lower(btrim(?))", [email]);
  if (existing.length) return res.status(409).json({ error: "Email already registered" });

  const orgId = newId("org");
  const userId = newId("user");
  const orgSlug = orgName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") + "-" + orgId.slice(4, 10);
  // BUILD-90: thirty days from signing, and for a self-serve path signing is
  // the moment the org row is written. `signed_at` is stamped here with the
  // same timestamp the trial end is derived from, so the date can always be
  // re-derived and shown never to have moved.
  const signedAt = new Date();
  const trialEndsAt = computeTrialEnd(signedAt).toISOString();
  // 2026-09-24 — MAIL IS OPT-IN PER ORG, BY A SUPER-ADMIN ONLY. Every org the
  // product creates starts with emails_enabled=false; POST /admin/orgs/:id/
  // email-switch is the one way on.
  await run("INSERT INTO orgs (id, name, mission, ein, onboarding_complete, org_slug, plan, subscription_status, signed_at, trial_ends_at, emails_enabled, staff_mail_enabled) VALUES (?,?,?,?,0,?,'trial','trialing',?,?,false,false)",
    [orgId, orgName, orgMission || "", ein || "", orgSlug, signedAt.toISOString(), trialEndsAt]);
  // BUILD-58 W-3: every org is born with a usable ledger (chart of accounts +
  // General Operating fund) — gift stamps must never no-op on a fresh org.
  await ensureOrgLedger(orgId).catch(e => console.error("[org] ledger provisioning:", e.message));
  const hash = bcrypt.hashSync(password, 12);
  await run("INSERT INTO users (id, org_id, email, password_hash, name, role) VALUES (?,?,?,?,?,?)",
    [userId, orgId, normalizedEmail, hash, name || email, "admin"]);
  await require("../connections/alertReach").newOrgAlertDefaults(run, userId);   // HONEST-3 item 2
  // BUILD-36 A1: new org → instant_gift_thanks ON by default.
  await provisionNewOrgWorkflows(orgId).catch(e => console.error("[org] provision workflows:", e.message));

  const { token } = await require("../auth/twoFactor").issueSession({ id: userId, org_id: orgId, email: normalizedEmail, role: "admin" }, req, signToken);
  res.status(201).json({
    token,
    user: { id: userId, email: normalizedEmail, name: name || email, role: "admin" },
    org: { id: orgId, name: orgName, onboarding_complete: 0 },
  });
}));

// POST /auth/forgot-password — generate reset token and email the user
app.post("/auth/forgot-password", passwordResetLimiter, wrap(async (req, res) => {
  const { email } = req.body;
  if (!email) return res.status(400).json({ error: "Email is required" });

  const users = await query("SELECT * FROM users WHERE lower(email) = lower(btrim(?))", [email]);
  // Always return 200 to avoid leaking whether the email exists
  if (!users.length) {
    console.log("[forgot-password] no matching user for submitted email — no email sent");
    return res.json({ success: true });
  }

  const user = users[0];
  const token = crypto.randomBytes(32).toString("hex");
  const id = newId("prt");
  await run(
    `INSERT INTO password_reset_tokens (id, user_id, token, expires_at) VALUES (?, ?, ?, NOW() + INTERVAL '1 hour')`,
    [id, user.id, require("../auth/auth").resetTokenHash(token)]
  );

  const frontendUrl = publicAppUrl();
  const resetLink = `${frontendUrl}/reset-password?token=${token}`;

  // SECURE-2 item 2: answer first, then send, so an address with an account
  // takes no longer to answer than one without.
  res.json({ success: true });
  if (process.env.RESEND_API_KEY) {
    const from = process.env.DEMO_SMTP_FROM || "noreply@stewardapp.dev";
    try {
      const { data, error } = await resend.emails.send({
        from,
        to: user.email,
        subject: "Reset your Steward password",
        html: `<!DOCTYPE html>
<html>
<head><meta charset="UTF-8"/></head>
<body style="margin:0;padding:0;background:#f0ede6;font-family:'Jost',Helvetica,Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#f0ede6;padding:40px 16px;">
    <tr><td align="center">
      <table width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;">
        <!-- Header: Steward's logo (server/shared/stewardLogo.js) -->
        <tr><td style="padding-bottom:24px;text-align:center;">
          ${require("../shared/stewardLogo").mailLogo()}
        </td></tr>
        <!-- Card -->
        <tr><td style="background:#ffffff;border-radius:16px;padding:40px 40px 36px;box-shadow:0 2px 20px rgba(15,26,18,0.08);">
          <h1 style="font-family:'Besley',Georgia,serif;margin:0 0 12px;font-size:26px;font-weight:700;color:#0f1a12;letter-spacing:-0.02em;line-height:1.2;">Reset your password</h1>
          <p style="margin:0 0 28px;font-size:15px;color:#6b7c72;line-height:1.6;">Click the button below to reset your password. This link expires in <strong style="color:#0f1a12;">1 hour</strong>.</p>
          <table cellpadding="0" cellspacing="0" style="margin-bottom:28px;">
            <tr><td style="border-radius:10px;background:#c9a84c;">
              <a href="${resetLink}" style="display:inline-block;padding:13px 28px;font-size:15px;font-weight:700;color:#0f1a12;text-decoration:none;letter-spacing:-0.01em;">Reset Password →</a>
            </td></tr>
          </table>
          <p style="margin:0 0 8px;font-size:13px;color:#6b6560;line-height:1.5;">If you didn't request this, you can safely ignore this email. Your password won't change.</p>
          <p style="margin:0;font-size:12px;color:#6b6560;">Or copy this link: <span style="color:#0f1a12;word-break:break-all;">${resetLink}</span></p>
        </td></tr>
        <!-- Footer -->
        <tr><td style="padding-top:20px;text-align:center;font-size:12px;color:#6b6560;">
          Steward · stewardapp.dev
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`,
      });
      if (error) {
        console.error("[forgot-password] resend error:", error);
      } else {
        console.log(`[forgot-password] reset email sent, resend id=${data?.id}`);
      }
    } catch (err) {
      console.error("[forgot-password] email send failed:", err.message);
    }
  } else {
    console.warn("[forgot-password] RESEND_API_KEY not set — reset email not sent");
  }
}));

// POST /auth/reset-password — validate token and update password
app.post("/auth/reset-password", passwordResetLimiter, wrap(async (req, res) => {
  const { token, password } = req.body;
  if (!token || !password) return res.status(400).json({ error: "Token and password are required" });
  if (password.length < 8) return res.status(400).json({ error: "Password must be at least 8 characters" });

  const rows = await query(
    `SELECT * FROM password_reset_tokens WHERE ${require("../auth/auth").RESET_TOKEN_MATCH} AND used = false AND expires_at > NOW()`,
    require("../auth/auth").resetTokenArgs(token)
  );
  if (!rows.length) return res.status(400).json({ error: "Invalid or expired reset link" });

  const prt = rows[0];
  const hash = bcrypt.hashSync(password, 12);
  await run("UPDATE users SET password_hash = ?, first_password_due = false WHERE id = ?", [hash, prt.user_id]);   // ORDER-5: she chose one
  // Invalidate this token plus any other outstanding, unused reset tokens for
  // the same user — an old link left in an inbox shouldn't still work after
  // the password has already been changed.
  await run("UPDATE password_reset_tokens SET used = true WHERE user_id = ? AND used = false", [prt.user_id]);
  // BUILD-38 Part 1 — a password reset kills every live session for this user
  // (a stolen/older token must not survive the reset the victim just performed).
  await invalidateUserSessions(prt.user_id);

  res.json({ success: true });
}));

// ── Self-serve org registration (SaaS signup) ──────────────────────────────
app.post("/auth/register-org", registerLimiter, legacyRegisterGate, wrap(async (req, res) => {
  // SECURE-2 item 3: a real email (with a "did you mean" hint) and a phone in one format.
  { const cv = await require("../shared/contactInputs").checkContact(req.body || {}, { email: ["email"] });
    if (cv.error) return res.status(400).json({ error: cv.error, message: cv.error, field: cv.field });
    if (req.body) Object.assign(req.body, cv.values); }
  // INCIDENT 2026-09-22 — `provisioned: true` is how an org gets created FOR
  // somebody rather than BY them. It is the difference between a signup and a
  // handover, and until tonight the route could not tell them apart: Allie's
  // organisation was provisioned through here and got the self-serve founder
  // drip in her inbox eight hours before anyone intended to contact her.
  //
  // A provisioned org is born with mail OFF and marked as fiction, because at
  // the moment of creation its data is invented and its owner has not agreed
  // to hear from us. Turning it on is a deliberate, separate act (PATCH
  // /orgs/:id) performed once the real data is in and she has signed in.
  //
  // The flag is deliberately NOT permission-gated. Its only effect is to make
  // the resulting org quieter and more clearly marked, so the worst a caller
  // can do by passing it is create an org that sends nothing — which is not a
  // capability worth a guard, and a guard here would be one more thing to get
  // wrong on the night somebody needs to provision in a hurry.
  const { orgName, userName, email, password, provisioned, demoData } = req.body;
  const isProvisioned = provisioned === true;
  // CKRH-1 — "CREATED FOR SOMEBODY" AND "FULL OF FICTION" ARE TWO DIFFERENT
  // FACTS, and this route conflated them because the org that prompted the
  // flag happened to be both. `is_demo_org` is not a quiet bookkeeping bit: it
  // puts a NON-DISMISSIBLE banner across the top of every screen reading "This
  // is a demonstration organisation. Everything in it is invented." On a real
  // customer's first sign-in that sentence is simply false, and it is the first
  // thing she would read after her welcome.
  //
  // So it stays the default for a provisioned org — the flag exists because
  // provisioning usually means invented data, and defaulting the other way
  // would silently un-mark every future demo — but a caller that KNOWS the org
  // holds nothing invented can say so. Mail is off either way: `emails_enabled`
  // is false for every new org regardless, so this changes what she is TOLD,
  // never what is sent.
  const isDemoData = demoData === undefined ? isProvisioned : demoData === true;
  if (!orgName || !userName || !email || !password) {
    return res.status(400).json({ error: "All fields are required" });
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ error: "Invalid email address" });
  }
  if (password.length < 8) {
    return res.status(400).json({ error: "Password must be at least 8 characters" });
  }
  const normalizedEmail = email.trim().toLowerCase();

  const existing = await query("SELECT id FROM users WHERE lower(email) = lower(btrim(?))", [email]);
  if (existing.length) return res.status(409).json({ error: "An account with that email already exists" });

  const orgId  = newId("org");
  const userId = newId("user");
  const orgSlug = orgName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") + "-" + orgId.slice(4, 10);
  // BUILD-90: thirty days from signing, full stop (trialEnd.js). This legacy
  // self-serve route is no longer reachable from the UI — /signup redirects to
  // the invitation request and the close link is the real door — but while it
  // is mounted it must produce the SAME billing date as every other path.
  const signedAt = new Date();
  const trialEndsAt = computeTrialEnd(signedAt).toISOString();

  // CKRH-1 — A PROVISIONED ORG HAS ALREADY BEEN ONBOARDED, BY THE PERSON
  // PROVISIONING IT. The wizard exists to collect the org's name, mission,
  // timezone and first funds; a handover arrives with every one of those
  // already filled in from the customer's own website, so sending her through
  // it would ask her to retype what is on the screen behind it — and, worse,
  // `POST /onboarding/complete` calls `seedOrgData`, which would put invented
  // donors and gifts into a REAL organisation's account. The first-run
  // greeting is what a provisioned org opens on instead, which is the whole
  // point of arming it. A self-serve signup is unchanged and still onboards.
  await run(
    `INSERT INTO orgs (id, name, onboarding_complete, org_slug, plan, subscription_status,
                       signed_at, trial_ends_at, emails_enabled, staff_mail_enabled, org_kind)
     VALUES (?,?,?,?,'trial','trialing',?,?,false,false,?)`,
    // 2026-09-24 — mail OFF for every new org (opt-in, super-admin only);
    // `provisioned` still marks the org as fiction. FIX-50: by its Kind, the
    // one thing that makes an org a demo (the trigger copies it to the flag).
    // FIX-53: both switches are literals, so the static guard can read them.
    [orgId, orgName, isProvisioned ? 1 : 0, orgSlug, signedAt.toISOString(), trialEndsAt,
     isDemoData ? "demo" : null]
  );
  // BUILD-58 W-3: every org is born with a usable ledger.
  await ensureOrgLedger(orgId).catch(e => console.error("[org] ledger provisioning:", e.message));
  const hash = bcrypt.hashSync(password, 12);
  await run(
    // BUILD-94 FIRST RUN — welcomed_at NULL, explicitly. The column DEFAULTS to
    // NOW() ("already welcomed" is the safe default, because the greeting is a
    // full-screen takeover and a NULL-means-greet column would throw one in
    // front of every existing user and every test fixture). THIS is the one
    // path where somebody is genuinely arriving for the first time, so it opts
    // into the greeting by name.
    "INSERT INTO users (id, org_id, email, password_hash, name, role, welcomed_at) VALUES (?,?,?,?,?,?,NULL)",
    [userId, orgId, normalizedEmail, hash, userName, "admin"]
  );
  await require("../connections/alertReach").newOrgAlertDefaults(run, userId);   // HONEST-3 item 2

  let stripeCustomerId = null;
  if (billingStripe) {
    try {
      const customer = await billingStripe.customers.create({
        email: normalizedEmail,
        name: orgName,
        metadata: { orgId },
      });
      stripeCustomerId = customer.id;
      // Persist to the column for the current billing mode (test vs live) so it
      // isn't reused cross-mode later — see ensureStripeCustomer.
      await run(`UPDATE orgs SET ${billingCustomerColumn()}=? WHERE id=?`, [stripeCustomerId, orgId]);
    } catch (err) {
      console.error("Stripe customer creation failed:", err.message);
    }
  }

  // BUILD-36 A1: a new org hears about gifts out of the box (instant_gift_thanks
  // ON, ED & assigned officer). Existing orgs are never re-created, so untouched.
  await provisionNewOrgWorkflows(orgId).catch(e => console.error("[org] provision workflows:", e.message));

  const { token } = await require("../auth/twoFactor").issueSession({ id: userId, org_id: orgId, email: normalizedEmail, role: "admin" }, req, signToken);
  res.status(201).json({
    token,
    user: { id: userId, email: normalizedEmail, name: userName, role: "admin" },
    org: { id: orgId, name: orgName, onboarding_complete: 0, plan: "trial", subscription_status: "trialing", trial_ends_at: trialEndsAt },
    stripeCustomerId,
  });
  // MAIL-1 (Jonathan, 4 Oct 2026): no onboarding sequence, for any signup.
  // Jonathan writes and sends onboarding himself, so nothing is queued here.
  console.log(`[mail-policy] org ${orgId} created; no onboarding sequence (off for good, MAIL-1)` +
    (isProvisioned ? (isDemoData ? ", provisioned as a demonstration org" : ", provisioned (REAL org, holds no invented data)") : ""));
}));

// ── Invite ─────────────────────────────────────────────────────────────────
app.post("/auth/invite", requireAuth, requireAdmin, wrap(async (req, res) => {
  // SECURE-2 item 3: a real email (with a "did you mean" hint) and a phone in one format.
  { const cv = await require("../shared/contactInputs").checkContact(req.body || {}, { email: ["email"] });
    if (cv.error) return res.status(400).json({ error: cv.error, message: cv.error, field: cv.field });
    if (req.body) Object.assign(req.body, cv.values); }
  const { email, role } = req.body;
  if (!email) return res.status(400).json({ error: "Email required" });
  // VOL-1 — three roles now. A volunteer coordinator sees volunteers and
  // hours and not giving; the boundary is enforced in auth.js, not here.
  const validRole = req.body && req.body.preset === "cabinet" ? "staff"   // ACCESS-2: the Campaign cabinet is Staff
    : ["admin", "volunteer_coordinator", "viewer"].includes(role) ? role : "staff";   // ACCESS-1: viewer, read only
  const normalizedEmail = email.trim().toLowerCase();

  // WALKB-2: a member, or an address with an invite already waiting, is refused in one sentence.
  const refused = await require("../org/invites").inviteRefusal(query, req.user.orgId, normalizedEmail);
  if (refused) return res.status(409).json(refused);

  // Seat limit: count active users + pending unexpired invites
  const orgForLimit = await query("SELECT * FROM orgs WHERE id=?", [req.user.orgId]);
  if (orgForLimit.length) {
    const seatCheck = await checkPlanLimit(orgForLimit[0], "seats");
    // FIX-10 F — "unlimited" is one answer, in shared/seats.js. The literal
    // 999999999 was spelled here as well as in PLAN_LIMITS, so the two could
    // drift and a plan that sells unlimited users could start counting seats.
    const { seatsAreUnlimited, SEAT_REFUSED_SENTENCE } = await import("../../shared/seats.js");
    if (!seatCheck.isTrial && !seatsAreUnlimited(seatCheck.limit)) {
      const pendingRow = await query(
        "SELECT COUNT(*) AS c FROM invites WHERE org_id=? AND accepted_at IS NULL AND expires_at > NOW()",
        [req.user.orgId]
      );
      const totalWithPending = seatCheck.current + Number(pendingRow[0]?.c || 0);
      if (totalWithPending >= seatCheck.limit) {
        return res.status(403).json({ error: "seat_limit", message: SEAT_REFUSED_SENTENCE, current: totalWithPending, limit: seatCheck.limit, plan: orgForLimit[0].plan, isTrial: false });
      }
    }
  }

  const token = uuid().replace(/-/g, "") + uuid().replace(/-/g, "");
  const id = newId("inv");
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

  // INTEGRITY-1: an expired invite to this address is closed, so the one
  // pending invite per address (invites_one_pending_per_email) is this one;
  // a second press at the same moment meets the index and is told so.
  await run(`UPDATE invites SET revoked_at=NOW() WHERE org_id=? AND lower(email)=? AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at <= NOW()`,
    [req.user.orgId, normalizedEmail]);
  try {
    await run(
      `INSERT INTO invites (id, org_id, email, token, role, invited_by, expires_at)
       VALUES (?,?,?,?,?,?,?)`,
      [id, req.user.orgId, normalizedEmail, token, validRole, req.user.userId, expiresAt]
    );
    // ACCESS-2: "Sees: Everyone / Only people assigned to them", or the Campaign cabinet preset.
    await require("../org/teamAccess").saveOnInvite(run, id, validRole === "admin" ? {} : req.body);
  } catch (e) {
    if (e.code !== "23505") throw e;
    return res.status(409).json({ error: "already_invited", message: `${normalizedEmail} already has an invite waiting. Resend it from Team, under Invited.` });
  }

  const inviteLink = `${publicAppUrl()}/invite/${token}`;

  const orgs = await query("SELECT * FROM orgs WHERE id = ?", [req.user.orgId]);
  const org = orgs[0];

  // COMMS-1: the one invitation email (server/org/inviteMail.js), shared with Resend:
  // an account email from Steward's own address, whether or not the org has SMTP.
  const sent = await require("../org/inviteMail").sendInvite({ query, run, resend }, { orgId: req.user.orgId, inviteId: id, email: normalizedEmail,
    role: validRole, link: inviteLink, orgName: displayNameCase(org.name), tz: org.timezone, actor: ctx.actor ? ctx.actor(req) : { id: req.user.userId, name: null } });
  const emailSent = sent.sent;

  // Return the invite id/email/derived name so the caller (e.g. the import
  // officer-mapping screen) can make the newly-invited officer immediately
  // selectable + assignable as PENDING, without re-running the import.
  res.json({ success: true, inviteLink, emailSent, emailMessage: sent.message, id, email: normalizedEmail, name: inviteeDisplayName(normalizedEmail) });
}));

app.get("/auth/invite/:token", wrap(async (req, res) => {
  const rows = await query(
    `SELECT i.*, o.name as org_name FROM invites i
     JOIN orgs o ON o.id = i.org_id
     WHERE i.token = ?`,
    [req.params.token]
  );
  if (!rows.length) return res.status(404).json({ error: "Invite not found or already used" });
  const invite = rows[0];
  if (invite.accepted_at) return res.status(410).json({ error: "This invite has already been accepted" });
  if (invite.revoked_at) return res.status(410).json({ error: "This invite was withdrawn. Ask your admin for a new one." });   // WALKB-2
  if (new Date(invite.expires_at) < new Date()) return res.status(410).json({ error: "This invite has expired" });
  // ACCESS-1: an address with an account already joins with its own password.
  const [has] = await query("SELECT 1 FROM users WHERE lower(email) = lower(btrim(?)) AND deactivated_at IS NULL", [invite.email]);
  res.json({ email: invite.email, orgName: invite.org_name, role: invite.role, existingAccount: !!has });
}));

app.post("/auth/invite/accept", wrap(async (req, res) => {
  const { token, name, password } = req.body;
  if (!token) return res.status(400).json({ error: "token, name, and password required" });

  const rows = await query(
    `SELECT i.*, o.onboarding_complete FROM invites i
     JOIN orgs o ON o.id = i.org_id
     WHERE i.token = ?`,
    [token]
  );
  if (!rows.length) return res.status(404).json({ error: "Invite not found" });
  const invite = rows[0];
  if (invite.accepted_at) return res.status(410).json({ error: "This invite has already been accepted" });
  if (invite.revoked_at || new Date(invite.expires_at) < new Date()) return res.status(410).json({ error: invite.revoked_at ? "This invite was withdrawn." : "This invite has expired" });

  const existing = await query("SELECT id, org_id, email, name, password_hash, is_super_admin, deactivated_at, mfa_enabled_at, mfa_must_setup FROM users WHERE lower(email) = lower(btrim(?))", [invite.email]);
  if (existing.length) {
    // ACCESS-1: someone who already has a Steward account joins this org as a
    // second one. She accepts SIGNED IN as that account (her sign-in, with its
    // two-step code), never with a password typed here: this page is public,
    // and a password check on it would be a guessing door around sign-in.
    const out = await require("../org/joinOrg").joinWithInvite({ query, run, invite, user: existing[0], req, res, signToken });
    if (out) return res.status(out.status).json(out.body);
    return;
  }
  if (!name || !password) return res.status(400).json({ error: "token, name, and password required" });
  if (password.length < 8) return res.status(400).json({ error: "Password must be at least 8 characters" });

  const userId = newId("user");
  const hash = bcrypt.hashSync(password, 12);
  await run(
    "INSERT INTO users (id, org_id, email, password_hash, name, role) VALUES (?,?,?,?,?,?)",
    [userId, invite.org_id, invite.email, hash, name, invite.role]
  );
  await require("../org/teamAccess").copyFromInvite(run, invite.id, { userId, orgId: invite.org_id, home: true });   // ACCESS-2: who they see
  await run("UPDATE invites SET accepted_at = NOW() WHERE id = ?", [invite.id]);

  // Resolve any donors an import routed to this (previously pending) officer —
  // their portfolio is populated the moment they log in (the magic moment for a
  // new gift officer). assigned_to fills in → they're in this officer's portfolio
  // AND on their pipeline board (assignment IS membership, BUILD-30), and the
  // pending pointer clears. Matched by EMAIL across every invite for this address
  // in the org (org-scoped) — so donors held against an earlier invite that
  // expired and was re-sent are still claimed, nothing orphans.
  const claimed = await run(
    `UPDATE donors
        SET assigned_to = ?, assigned_to_name = ?,
            pending_assignee_invite_id = NULL, pending_assignee_name = NULL
      WHERE org_id = ?
        AND pending_assignee_invite_id IN (
          SELECT id FROM invites WHERE org_id = ? AND lower(email) = lower(?)
        )`,
    [userId, name, invite.org_id, invite.org_id, invite.email]
  );
  if (claimed?.changes) console.log(`[invite-accept] populated ${claimed.changes} donor(s) into ${invite.email}'s portfolio`);

  const orgs = await query("SELECT * FROM orgs WHERE id = ?", [invite.org_id]);
  const org = orgs[0], TF = require("../auth/twoFactor");
  // FIX-172: the account is made, and the organization's rule is met before anything opens. Sign-in shows the setup.
  const must = TF.needsTwoFactor({}, org, invite.role);
  if (must) return res.status(201).json({ twoFactorRequired: true,
    message: TF.twoFactorRefusal(must, org.name, "Sign in once more, and Steward will walk you through setting it up.").message });
  const { token: jwtToken } = await TF.issueSession({ id: userId, org_id: invite.org_id, email: invite.email, role: invite.role }, req, signToken);
  res.status(201).json({
    token: jwtToken,
    user: { id: userId, email: invite.email, name, role: invite.role, portfolio: await require("../auth/portfolio").flagFor(userId, invite.org_id) },
    org: { ...require("../org/orgForBrowser").orgForBrowser(org, invite.role), onboarding_complete: org.onboarding_complete ?? 1 },
  });
}));
}

module.exports = {
  routers, mount,
};
