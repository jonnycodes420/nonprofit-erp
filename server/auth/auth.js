const { lazy } = require("../shared/lazy");   // FIX-304: each is looked up once, when it is first needed
const tabOrg = lazy(() => require("./tabOrg"));
const twoFactor = lazy(() => require("./twoFactor"));
const roleRules = lazy(() => require("./roleRules"));
const jwt = require("jsonwebtoken");
const { query } = require("../../db");
const { sessionCache } = require("./sessionCache");
const SC = require("./sessionCookie");
const ORG_SCOPE = require("../db/orgScope");   // FIX-99
const OWN = require("../../shared/ownAccount.cjs");   // FIX-172
const { routedPath } = require("./routedPath");   // FIX-172

// SECURE-1 · THE SIGNING SECRET IS CHECKED BEFORE THE SERVER STARTS.
// It signs every session, unsubscribe, file and pass link. It used to be
// required only when NODE_ENV said "production", and otherwise fell back to a
// string that is in this repository, so a deploy without NODE_ENV would sign
// sessions anyone could forge. Now any server whose database is not on this
// machine refuses to start without a secret, or with one of the repo's own
// development strings; a short one starts with a loud warning (rotating it
// is on NEEDS-JONATHAN). Only a loopback database (a laptop, CI, the
// battery) may use the development fallback.
const PUBLIC_DEV_SECRETS = ["nonprofit_erp_secret_dev", "dev-secret", "local-test-secret", "survey-link-dev-secret"];
const MIN_SECRET_LENGTH = 32;
function jwtSecretProblem(env = process.env) {
  const local = require("../shared/localDatabase").databaseIsLocal(env.DATABASE_URL) && env.NODE_ENV !== "production";
  const s = env.JWT_SECRET || "";
  if (local) return null;
  if (!s) return { fatal: true, message: "JWT_SECRET is not set. Steward will not start without it." };
  if (PUBLIC_DEV_SECRETS.includes(s)) return { fatal: true, message: "JWT_SECRET is a development value from the repository. Steward will not start with it." };
  if (s.length < MIN_SECRET_LENGTH) return { fatal: false, message: `JWT_SECRET is shorter than ${MIN_SECRET_LENGTH} characters. Rotate it to a long random value.` };
  return null;
}
{
  const p = jwtSecretProblem();
  if (p && p.fatal) throw new Error(p.message);
  if (p) console.error("[security] " + p.message);
}
// SECURE-1 · a staff reset or set-password link's token is stored as its
// SHA-256, like every donor-side token, so a copy of the database (a backup,
// a leaked read) holds no live link. "h1:" marks a hashed row; a row written
// before the change is plaintext and matched as it is until it expires (seven
// days at most), and a value that itself starts "h1:" is never matched as
// plaintext, so the stored hash cannot be replayed as a token.
const RESET_HASH_PREFIX = "h1:";
function resetTokenHash(token) {
  return RESET_HASH_PREFIX + require("crypto").createHash("sha256").update(String(token)).digest("hex");
}
const RESET_TOKEN_MATCH = `(token = ? OR (token = ? AND token NOT LIKE 'h1:%'))`;
function resetTokenArgs(token) { return [resetTokenHash(token), String(token)]; }

const SECRET = process.env.JWT_SECRET;
const SIGNING_SECRET = SECRET || "nonprofit_erp_secret_dev";
// FIX-96: the same secret, prepared once at boot. Handed over as text, jwt.verify prepared it again on every check
// (34 microseconds against 9), and one donor's page checks her session 35 times. Every check still runs.
const VERIFY_KEY = require("crypto").createSecretKey(Buffer.from(SIGNING_SECRET, "utf8"));

function signToken(payload) {
  return jwt.sign(payload, SIGNING_SECRET, { expiresIn: "7d" });
}
// SCALE-2: a two-minute token for a recompute inside this process (the
// per-org summary's refresh and check). It is never sent anywhere.
function signInternalToken(payload) {
  return jwt.sign(payload, SIGNING_SECRET, { expiresIn: "2m" });
}

// FIX-57: a support session's token. Two hours, like the session row; the
// row (supportAccess.js) is what actually decides whether it lives.
function signSupportToken(payload) {
  return jwt.sign(payload, SIGNING_SECRET, { expiresIn: "2h" });
}

// FIX-22 · the user a request is signed in as, from its bearer token, or null.
// Used only to KEY a rate limiter (an office on one wifi must never share a
// limit): a valid signature is enough here, because requireAuth still decides
// whether the session is alive. A forged or expired token keys by IP.
function tokenUserId(req) {
  const auth = req.headers && req.headers.authorization;
  if (!auth || !auth.startsWith("Bearer ")) return null;
  try {
    const p = jwt.verify(auth.slice(7), VERIFY_KEY);
    return p && p.userId ? String(p.userId) : null;
  } catch { return null; }
}

// HARDEN-1 · the org a request's session is in, read the way requireAuth
// reads it (the live users row, through the same cache), or null when the
// token does not verify. middleware/orgBound.js compares it with the org the
// page was rendered for; requireAuth still decides whether the session lives.
async function sessionOrgOf(req) {
  const auth = req.headers && req.headers.authorization;
  if (!auth || !auth.startsWith("Bearer ")) return null;
  let p;
  try { p = jwt.verify(auth.slice(7), VERIFY_KEY); } catch { return null; }
  if (!p || !p.userId) return null;
  // FIX-57: a support session is in the org it was opened for.
  if (p.supportSid) {
    const s = await require("./supportAccess").liveSupportSession(p.supportSid, p.userId).catch(() => null);
    return s && s.orgId ? String(s.orgId) : null;
  }
  const info = await sessionCache.get(p.userId, loadUserSession);
  if (!info || !info.org_id) return null;
  // ACCESS-1: a session switched into another org is in that org.
  let orgId = String(info.org_id);
  if (p.orgId && String(p.orgId) !== String(info.org_id)) {
    const m = await require("./access").membershipFor(p.userId, p.orgId).catch(() => null);
    if (!m) return null;
    orgId = String(m.org_id);
  }
  // FRESH-3 item 4: the same person's tab keeps the org it was opened in (server/auth/tabOrg.js).
  const tab = await tabOrg().tabOrgFor(req, p, info, orgId).catch(() => null);
  return tab ? String(tab.orgId) : orgId;
}

// FIX-288 · who a request is signed in as: { id, name }, or null when that sign-in doesn't verify or has ended (the same
// questions requireAuth asks, which then refuses it in its own words). middleware/orgBound.js compares it with the tab's person.
async function sessionPersonOf(req) {
  const auth = req.headers && req.headers.authorization;
  if (!auth || !auth.startsWith("Bearer ")) return null;
  let p;
  try { p = jwt.verify(auth.slice(7), VERIFY_KEY); } catch { return null; }
  if (!p || !p.userId) return null;
  const info = await sessionCache.get(p.userId, loadUserSession);
  if (!info || info.deactivated_at) return null;
  if (typeof p.iat === "number" && p.iat < Math.floor(new Date(info.sessions_valid_after).getTime() / 1000) - 1) return null;
  if (p.sid && !(await twoFactor().sessionState(p.sid, p.userId)).ok) return null;
  if (p.supportSid && (await require("./supportAccess").liveSupportSession(p.supportSid, p.userId)).dead) return null;
  return { id: String(p.userId), name: String(info.name || "").trim(), setupOnly: !!p.mfaSetup };   // setupOnly: two-step sign-in not set up yet, so nothing else opens
}

// Loader for the session cache: the live revocation state for one user, or null
// if the row is gone (deleted/removed → no pass-through, ever).
async function loadUserSession(userId) {
  const rows = await query("SELECT id, sessions_valid_after, role, org_id, deactivated_at, name FROM users WHERE id = ?", [userId]);
  return rows.length ? rows[0] : null;
}

// BUILD-38 Part 1 — revocation-aware auth. After verifying the (stateless, 7-day)
// JWT, revalidate against the live users row via a 30s-TTL cache: reject if the
// user is gone, or if the token was issued before the user's sessions_valid_after
// (password reset/change, role change, removal, deactivation all bump that). The
// cache keeps this off the per-request DB path — worst-case revocation lag is the
// TTL, not 7 days. requireAdmin/requireSuperAdmin (server.js) still do an UNcached
// live read (BUILD-37) — correctness beats latency on that small route set.
async function requireAuth(req, res, next) {
  const auth = req.headers.authorization;
  // SECURE-3: a session cookie that stops working is cleared on its 401, so the
  // browser does not keep sending a dead one (server/auth/sessionCookie.js).
  if (req.sessionViaCookie && !res.locals.__cookieClearHooked) {
    res.locals.__cookieClearHooked = true;
    const status = res.status.bind(res);
    res.status = (code) => {
      if (code === 401) { try { SC.clearSessionCookies(res, { supportOnly: req.sessionViaCookie === "support" }); } catch { /* sent */ } }
      return status(code);
    };
  }
  if (!auth?.startsWith("Bearer ")) {
    return res.status(401).json({ error: "no_token", message: "No token provided" });
  }
  let payload;
  try {
    payload = jwt.verify(auth.slice(7), VERIFY_KEY);
  } catch (err) {
    // Distinguish verify failure modes so the client can react appropriately.
    if (err.name === "TokenExpiredError") {
      return res.status(401).json({ error: "token_expired", message: "Your session has expired" });
    }
    // JsonWebTokenError (bad signature / malformed) and anything else → invalid.
    return res.status(401).json({ error: "invalid_token", message: "Invalid or corrupted session token" });
  }
  try {
    const info = await sessionCache.get(payload.userId, loadUserSession);
    if (!info) {
      return res.status(401).json({ error: "user_not_found", message: "Your account no longer exists" });
    }
    // BUILD-75 C.3 — a removed (soft-detached) user authenticates nowhere.
    if (info.deactivated_at) {
      return res.status(401).json({ error: "account_deactivated", message: "This account has been removed from the organization" });
    }
    const validAfterSec = Math.floor(new Date(info.sessions_valid_after).getTime() / 1000);
    // iat is whole seconds; allow 1s of clock skew before rejecting.
    if (typeof payload.iat === "number" && payload.iat < validAfterSec - 1) {
      return res.status(401).json({ error: "session_revoked", message: "Your session is no longer valid, please log in again" });
    }
    // Overlay the LIVE role/org so requireAuth-derived context reflects the DB
    // within the TTL, not the (possibly stale) JWT claims.
    // SEC-1 — a token with a session id is only as alive as its session row.
    // Signing a session out (Settings, an owner, a password change) ends it on
    // its very next request. A token minted before SEC-1 has no sid and is
    // ended by sessions_valid_after, as before.
    if (payload.sid) {
      const st = await twoFactor().sessionState(payload.sid, payload.userId);
      if (!st.ok && st.idle) return res.status(401).json({ error: "session_idle", message: "You were signed out after a while with no activity. Sign in again to pick up where you left off." });
      if (!st.ok) return res.status(401).json({ error: "session_revoked", message: "This session was signed out. Please sign in again." });
    }
    // SECURE-3: a write made with the session cookie carries X-Steward-Org and
    // this session's CSRF token, or nothing is written.
    const csrfRefusal = SC.cookieWriteRefusal(req, res, payload);
    if (csrfRefusal) {
      if (req.audit) req.audit.skip(csrfRefusal.error);
      return res.status(403).json(csrfRefusal);
    }
    // FIX-57 · A SUPPORT SESSION is in the org it was opened for, and only
    // that one, as an admin; read-only until its second confirm
    // (supportAccess.js). The live row decides every request. isSuperAdmin
    // stays TRUE on purpose: every "a super-admin can't turn this on for
    // them" refusal (AUTO-1, SEND-GATE) still refuses support. What it does
    // NOT open is any /admin route: requireSuperAdmin refuses a support
    // session, so no other org is reachable from inside one.
    if (payload.supportSid) {
      const S = require("./supportAccess");
      const s = await S.liveSupportSession(payload.supportSid, payload.userId);
      if (s.dead) return res.status(401).json({ error: "support_session_ended", message: s.dead });
      req.user = { ...payload, role: "admin", orgId: s.orgId, isSuperAdmin: true,
                   support: { id: s.id, name: s.name, writable: s.writable } };
      ORG_SCOPE.name(s.orgId, { userId: payload.userId });   // FIX-99: inside one organization, so that one
      const refusal = S.readOnlyRefusal(req, req.user.support);
      if (refusal) {
        if (req.audit) req.audit.skip("support_read_only");
        return res.status(403).json(refusal);
      }
      return next();
    }
    // ACCESS-1: the session is in the org its token names. The home org's role
    // is on the users row; any other org's is its membership row, read live, so
    // a removed membership ends that org's session on its next request.
    let orgId = info.org_id, role = info.role;
    if (payload.orgId && String(payload.orgId) !== String(info.org_id)) {
      const m = await require("./access").membershipFor(payload.userId, payload.orgId);
      if (!m) return res.status(401).json({ error: "membership_ended", message: "You're no longer a member of that organization. Sign in again." });
      orgId = m.org_id; role = m.role;
    }
    // FRESH-3 item 4: a tab keeps the org it was opened in (server/auth/tabOrg.js).
    const tab = await tabOrg().tabOrgFor(req, payload, info, orgId);
    if (tab) { orgId = tab.orgId; role = tab.role; }
    // FIX-57: her name as set, so what she does is signed with it, not her email.
    req.user = { ...payload, role, orgId, name: String(info.name || "").trim() || null };
    ORG_SCOPE.name(orgId, { userId: payload.userId, superAdmin: payload.isSuperAdmin === true, url: routedPath(req) });   // FIX-99
    // SECURE-2: a Sentry event names the org and the user by id, never by name.
    if (process.env.SENTRY_DSN) { try { const sc = require("@sentry/node").getIsolationScope(); sc.setTag("org_id", info.org_id); sc.setUser({ id: payload.userId }); } catch { /* never fails a request */ } }
    // BUILD-98 (switch) Part 8 — a setup-only session (an admin whose org
    // requires two-step sign-in and who has not set it up) opens the setup
    // routes and nothing else.
    if (payload.mfaSetup) {
      const p = routedPath(req);
      if (!["/me/mfa", "/me/mfa/setup", "/me/mfa/enable", "/auth/logout"].includes(p)) {
        return res.status(403).json({ error: "mfa_setup_required", message: "Set up two-step sign-in to continue." });
      }
    }
    // ── VOL-1 · THE VOLUNTEER COORDINATOR ─────────────────────────────────
    // A coordinator sees volunteers and hours and does not see giving. That
    // is a SECURITY boundary, not a UI preference, so it is decided here —
    // the one place every authenticated request passes through, reading the
    // LIVE role rather than the JWT's, so a change of role takes effect on
    // the next request rather than in up to seven days.
    //
    // AN ALLOWLIST, DELIBERATELY. A deny-list of money routes is a list
    // somebody forgets to add to, and the thing they forget is a donor's
    // giving history. This names what a coordinator MAY reach; everything
    // else is refused, including every route added after today.
    if (req.user.role === VOLUNTEER_COORDINATOR) {
      const path = routedPath(req);
      if (!coordinatorMayReach(path, req.method)) {
        return res.status(403).json(COORDINATOR_SCOPE);
      }
    }
    // ── ACCESS-2 · A PORTFOLIO ────────────────────────────────────────────
    // Staff who see only the people assigned to them. Read live (users.sees,
    // or the membership's in a further org); an admin always sees everyone.
    // The gate runs here, after the route matched, so every route is checked
    // against its declaration (server/auth/portfolioRoutes.js) and every
    // person it names; outside the portfolio is a 404 (server/auth/portfolio.js).
    if (req.user.role !== "admin") {
      const PF = require("./portfolio");
      req.user.portfolio = await PF.accessFor(payload.userId, orgId);
      // ACCESS-2B: the app keeps its own copy of the flag in step, so it never
      // asks a portfolio user's closed routes (client/src/lib/portfolioRoutes.js).
      res.setHeader("X-Steward-Portfolio", PF.isScoped(req.user) ? "1" : "0");
      if (PF.isScoped(req.user)) {
        const refusal = await PF.gate(req);
        if (refusal) {
          if (req.audit) req.audit.skip("portfolio_scope");
          return res.status(refusal.status).json(refusal.body);
        }
      }
    }
    // ── ACCESS-1 · THE VIEWER ──────────────────────────────────────────────
    // A viewer changes nothing. Decided here, by method, so a write route added
    // tomorrow is refused tomorrow (shared/viewOnly.js holds the rule).
    if (req.user.role === "viewer") {
      const refusal = await require("./access").viewerRefusalFor(req);
      if (refusal) {
        if (req.audit) req.audit.skip("view_only");
        return res.status(refusal.status).json(refusal.body);
      }
    }
    // ── ACCESS-4 · THE TEAM TABLE (after the viewer, whose refusal says view-only) ──
    // Billing is an admin's; the Major Gifts page, and Giving strength wherever
    // it rides, are for admins and staff with the Major gifts tick. Decided by
    // the route that matched (server/auth/roleRules.js), so a new route is under
    // the rule the day it is added.
    {
      const RR = roleRules();
      req.user.majorGifts = req.user.role === "admin" || !!(req.user.portfolio && req.user.portfolio.canMajorGifts);
      const refusal = RR.refusalFor(req);
      if (refusal) {
        if (req.audit) req.audit.skip(refusal.body.error);
        return res.status(refusal.status).json(refusal.body);
      }
      RR.shapeAnswers(req, res);
      RR.doorTook(req);   // FIX-232: what this answer took to read, said on it
    }
    next();
  } catch (err) {
    next(err);
  }
}

// ── VOL-1 · WHAT A VOLUNTEER COORDINATOR MAY REACH ────────────────────────
// Everything a volunteer programme runs on, their own account
// (shared/ownAccount.cjs, FIX-172), and the shell's own chrome. Nothing that
// carries a gift, a pledge, a grant, a balance or a donor's giving history.
//
// A volunteer's own record is read through /volunteer-hub, whose routes leave
// giving out for this role (routes/volunteer*.js). Photos are the one read of
// /people here, and the volunteer facts below are all of /donors, each by its
// whole path and method.
const VOLUNTEER_COORDINATOR = "volunteer_coordinator";
const COORDINATOR_EXACT = new Set([
  "/health", "/org", "/org/welcome", "/org/welcome/seen", "/org/sample-data-status",
  "/billing/status", "/people/photos",
]);
// FIX-172: what the Volunteers screens ask about one person. Hours, qualifications, status and the link to log their own.
const COORDINATOR_VOLUNTEER = OWN.matcher([
  "GET /donors/:id/volunteer-hours", "POST /donors/:id/volunteer-hours", "GET /donors/:id/volunteer-hours.csv",
  "GET /donors/:id/volunteer-profile", "POST /donors/:id/volunteer-link", "POST /donors/:id/make-volunteer",
  "POST /donors/:id/volunteer-status", "POST /donors/:id/volunteer-status/undo",
  "PATCH /donors/:id/volunteer-record", "POST /donors/:id/volunteer-qualifications",
]);
// The one refusal, said by the gate and by whatever else a coordinator may not turn on (server/org/me.js).
const COORDINATOR_SCOPE = {
  error: "coordinator_scope",
  message: "Your account covers volunteers and hours. Giving, grants and finance are not part of it. "
    + "An admin can change your role in Settings.",
};
// MATCHED ON THE FIRST PATH SEGMENT, not on a string prefix. A raw prefix
// list let `/volunteer` match `/volunteers-of-other-things`, which is the
// whole failure mode an allowlist exists to avoid: a route added tomorrow
// whose name happens to start with an allowed word would be open. The first
// segment is the thing that names the surface, so that is what is checked.
const COORDINATOR_SEGMENTS = new Set([
  "volunteer",          // the public pages and the volunteer's own page
  "volunteers",         // the legacy roster read
  "volunteer-hub",      // everything the coordinator's hub calls
  "volunteer-shifts",   // one logged shift
  "volunteer-hours",    // the hours import
  "support",            // SUPPORT-1: the help assistant; it reads no giving for this role
]);
function coordinatorMayReach(path, method = "GET") {
  if (COORDINATOR_EXACT.has(path) || OWN.isCoordinatorsOwn(method, path) || COORDINATOR_VOLUNTEER(method, path)) return true;
  const first = String(path || "").split("?")[0].split("/")[1] || "";
  return COORDINATOR_SEGMENTS.has(first);
}

function requireSuperAdmin(req, res, next) {
  if (!req.user?.isSuperAdmin || req.user.support) return res.status(403).json({ error: "Forbidden" });
  next();
}

// FIX-20 Part 0: the session check for a FILE door. Same check as
// requireAuth, but a refusal is a plain 404, so a signed-out probe or another
// org cannot tell "this file exists" from "there is no such file". The org
// match itself is the route's job (it reads the org from the stored row).
//
// SALES-FIX-1 item 1: `reveal(req)` (optional, async) may answer true to let the
// real 401/403 through, with its own message ("Reload the page and try again"),
// instead of the 404. The /ops door passes one that is true only for a live
// super-admin's own token (opsRoutes.js), so everyone else still sees a plain 404.
function requireAuth404(req, res, next, { reveal = null } = {}) {
  const status = res.status.bind(res);
  const hide = () => status(404).json({ error: "not_found" });
  res.status = (code) => (code === 401 || code === 403)
    ? { json: (body) => {
        if (!reveal) return hide();
        Promise.resolve().then(() => reveal(req, code, body)).then(yes => (yes ? status(code).json(body) : hide()), hide);
        return res;
      } }
    : status(code);
  return requireAuth(req, res, (err) => { res.status = status; next(err); });
}

// The user a staff token names, its signature checked but its age not: a token
// that expired is still proof of who held it. null for a support session's
// token, a bad signature, or none. Used only to decide what a refusal SAYS,
// never to let anyone in.
const tokenHolderLoose = req => (tokenSessionLoose(req) || {}).userId || null;
// The same, with the sign-in it was for: { userId, sid }. FIX-119: Sign out ends a phone's alerts though the sign-in had already ended.
function tokenSessionLoose(req) {
  const auth = req.headers && req.headers.authorization;
  if (!auth || !auth.startsWith("Bearer ")) return null;
  try {
    const p = jwt.verify(auth.slice(7), VERIFY_KEY, { ignoreExpiration: true });
    return p && p.userId && !p.supportSid ? { userId: String(p.userId), sid: p.sid || null, payload: p } : null;
  } catch { return null; }
}

module.exports = {
  jwtSecretProblem, resetTokenHash, RESET_TOKEN_MATCH, resetTokenArgs, signToken, signInternalToken, signSupportToken, tokenUserId, tokenHolderLoose, tokenSessionLoose, sessionOrgOf, sessionPersonOf, requireAuth, requireAuth404, requireSuperAdmin, VOLUNTEER_COORDINATOR, COORDINATOR_SCOPE, coordinatorMayReach };
