// twoFactor.js — SEC-1. TWO-FACTOR SIGN-IN AND THE SESSIONS IT GUARDS.
//
// BUILD-98 built the authenticator code (totp.js) and the switch that made
// admins use it. This is the rest of what a board means by "our donor data
// needs a password and a code": recovery codes, an emailed code for someone
// without an authenticator app, a trusted browser, a lockout, and sessions a
// person can see and end one by one.
//
// THE RULES, each enforced here or in the route that calls it:
//   · A session is a row. Every token carries its id (`sid`), requireAuth
//     checks the row on every request, and signing a session out takes effect
//     on its very next request on this instance (the cache entry is dropped).
//   · Recovery codes are shown once and stored hashed. Each works once.
//   · An emailed code goes to the person's own sign-in address only, lasts ten
//     minutes, and is stored hashed.
//   · Five wrong codes lock code entry for fifteen minutes and tell the person.
//   · "Trust this browser" is off by default and lasts thirty days. The token
//     lives in that browser; the server keeps only its hash.
//   · A password reset never turns two-factor off (nothing here is called by it).
"use strict";
const crypto = require("crypto");
const { query, run } = require("../../db");
const { inOneStep } = require("../db/query");
const { isBlockedAddress } = require("../mail/mailBlock");

const LOCK_AFTER = 5;
const LOCK_MINUTES = 15;
const TRUST_DAYS = 30;
const EMAIL_CODE_MINUTES = 10;
const RECOVERY_COUNT = 10;
// SECURE-2 item 7: a minute, so a 15-minute idle limit is measured to the minute.
const TOUCH_EVERY_MS = 60 * 1000;
const IDLE_MIN = 15, IDLE_MAX = 480, IDLE_DEFAULT = 60;
const DEMO_SENTENCE = "Two-factor is turned off for the shared demo login. In your own account it takes about a minute.";

const sha = s => crypto.createHash("sha256").update(String(s)).digest("hex");
// FIX-50: the one rule (an org is a demo only if its Kind is Demo).
const isDemoOrg = require("../orgs/orgKind").isDemoOrg;

// ── WHO MUST HAVE IT, AND WHERE (FIX-172) ──────────────────────────────────
// Asked by every door into an organization: sign-in, switching, joining, a first invitation, a tab that names one, and the
// two sign-ins after paying. `role` is the one held in THAT organization, never the home one.
// What an organization asks of a role: "everyone", "admins" or null. A demo organization never asks.
function orgRequires(org, role) {
  if (!org || isDemoOrg(org)) return null;
  return org.require_mfa ? "everyone" : role === "admin" && org.require_admin_mfa ? "admins" : null;
}
// Why this person can't come into this organization yet: "super", "reset", "everyone", "admins", or null when they can.
// `person` is a users row with mfa_enabled_at, mfa_must_setup and is_super_admin; `org` one with org_kind and both rules.
function needsTwoFactor(person, org, role) {
  if (isDemoOrg(org) || person.mfa_enabled_at) return null;
  return person.is_super_admin ? "super" : person.mfa_must_setup ? "reset" : orgRequires(org, role);
}
// The same, for a door that holds only ids. Somebody or somewhere that isn't there can't come in.
async function needsTwoFactorIn(userId, orgId, role) {
  const [[person], [org]] = await Promise.all([
    query("SELECT id, mfa_enabled_at, mfa_must_setup, is_super_admin FROM users WHERE id=?", [userId]),
    query("SELECT id, org_kind, require_mfa, require_admin_mfa FROM orgs WHERE id=?", [orgId])]);
  return person && org ? needsTwoFactor(person, org, role) : "reset";
}
const SETUP_URL = "/app/settings?section=preferences&subtab=signin";
// Is this account the shared demo login, which can't have two-factor? Their HOME organization says, never the one they are
// working in. A super-admin's never is: they always need it.
async function isSharedLogin(person) {
  if (!person || person.is_super_admin) return false;
  const [home] = await query("SELECT org_kind FROM orgs WHERE id=?", [person.org_id]);
  return isDemoOrg(home);
}
// The refusal a door gives. `then` is what to do once it is set up; a shared demo login can't, so it gets no link.
function twoFactorRefusal(why, orgName, then, shared) {
  if (shared) return { error: "two_factor_required",
    message: `${orgName} requires two-factor sign-in${why === "admins" ? " for admins" : ""}, and this is a shared demo login, which can't have it. Ask them to invite your own email address.` };
  const who = why === "super" ? "Super-admin accounts always use two-factor sign-in." : why === "reset" ? "Your two-factor sign-in was reset."
    : `${orgName} requires two-factor sign-in${why === "admins" ? " for admins" : ""}.`;
  return { error: "two_factor_required", message: `${who} ${then}`, setupUrl: SETUP_URL };
}

// ── WHAT A SESSION SAYS ABOUT ITSELF ───────────────────────────────────────
// The first three parts of an IPv4 address, or the first three groups of an
// IPv6 one. Enough to recognise "that is the office", not enough to locate a
// person.
function ipPrefix(ip) {
  const s = String(ip || "").replace(/^::ffff:/, "");
  if (/^\d+\.\d+\.\d+\.\d+$/.test(s)) return s.split(".").slice(0, 3).join(".") + ".x";
  if (s.includes(":")) return s.split(":").filter(Boolean).slice(0, 3).join(":") + ":…";
  return s || null;
}
function describeAgent(ua) {
  const u = String(ua || "");
  const browser = /Edg\//.test(u) ? "Edge" : /OPR\/|Opera/.test(u) ? "Opera" : /Firefox\//.test(u) ? "Firefox"
    : /Chrome\//.test(u) ? "Chrome" : /Safari\//.test(u) ? "Safari" : u ? "A browser" : "Unknown browser";
  const os = /iPhone|iPad/.test(u) ? "iOS" : /Android/.test(u) ? "Android" : /Mac OS X|Macintosh/.test(u) ? "macOS"
    : /Windows/.test(u) ? "Windows" : /Linux/.test(u) ? "Linux" : "Unknown system";
  return { browser, os };
}

// ── SESSIONS ───────────────────────────────────────────────────────────────
const alive = new Map();      // sid -> { ok, idle, at }
const ENDED = require("./signInsEnded");   // FIX-305: forgotten on every web server, through one function
ENDED.onForget(({ sids, all }) => { if (all) alive.clear(); else for (const s of sids || []) alive.delete(s); });
const touched = new Map();    // sid -> last touch ms
const cacheTtl = () => { const n = Number(process.env.SESSION_CACHE_TTL_MS); return Number.isFinite(n) ? n : 30000; };

async function createSession(user, req) {
  const id = "ses_" + crypto.randomBytes(12).toString("hex");
  const ua = req && req.headers ? String(req.headers["user-agent"] || "").slice(0, 400) : "";
  await run(
    `INSERT INTO user_sessions (id,user_id,org_id,user_agent,ip_prefix,created_at,last_active_at)
     VALUES (?,?,?,?,?,NOW(),NOW())`, [id, user.id, user.org_id, ua, ipPrefix(req && req.ip)]);
  return id;
}
// A full session token, always with a session row behind it.
async function issueSession(user, req, signToken) {
  const sid = await createSession(user, req);
  const token = signToken({ userId: user.id, orgId: user.org_id, email: user.email, role: user.role,
    isSuperAdmin: !!user.is_super_admin, sid });
  return { token, sid };
}
// SECURE-2 item 7: alive, and why not. A session with no request for longer
// than its org's idle minutes is signed out here (revoked_by system:idle), so
// a token left in a closed tab or a copied one stops working on its own. The
// browser does the same sooner, from real typing and clicking (IdleGuard.jsx),
// because background reads keep last_active_at fresh.
async function sessionState(sid, userId) {
  const now = Date.now();
  const hit = alive.get(sid);
  if (hit && hit.at + ENDED.keepMs(cacheTtl()) > now) return { ok: hit.ok, idle: !!hit.idle };
  const round = ENDED.round();
  const [row] = await query(
    `SELECT s.user_id, s.revoked_at, s.revoked_by, s.last_active_at, COALESCE(o.idle_minutes, ${IDLE_DEFAULT}) AS idle_minutes
       FROM user_sessions s LEFT JOIN orgs o ON o.id = s.org_id WHERE s.id=?`, [sid]);
  let ok = !!row && !row.revoked_at && row.user_id === userId;
  let idle = !!row && row.revoked_by === "system:idle";
  if (ok && row.last_active_at) {
    const mins = Math.min(IDLE_MAX, Math.max(IDLE_MIN, Number(row.idle_minutes) || IDLE_DEFAULT));
    if (now - new Date(row.last_active_at).getTime() > mins * 60 * 1000) {
      await run(`UPDATE user_sessions SET revoked_at=NOW(), revoked_by='system:idle' WHERE id=? AND revoked_at IS NULL`, [sid]).catch(() => {});
      await ENDED.forget({ sids: [sid] }).catch(() => {});
      ok = false; idle = true;
    }
  }
  if (round === ENDED.round()) alive.set(sid, { ok, idle, at: now });   // not when somebody was forgotten while this was read
  if (ok && (now - (touched.get(sid) || 0)) > TOUCH_EVERY_MS) {
    touched.set(sid, now);
    run(`UPDATE user_sessions SET last_active_at=NOW() WHERE id=?`, [sid]).catch(() => {});
  }
  return { ok, idle };
}
async function revokeSessions(where, args, by, { userId = null } = {}) {
  const rows = await query(
    `UPDATE user_sessions SET revoked_at=NOW(), revoked_by=? WHERE revoked_at IS NULL AND ${where} RETURNING id`, [by || null, ...args]);
  if (rows.length || userId) await ENDED.forget({ userId, sids: rows.map(r => r.id) });   // once it is saved, never before. `userId`: their own row with it, as one notice
  return rows.length;
}

// ── A SIGN-IN IS MOVED OR ENDED HERE, AND NOWHERE ELSE (FIX-286) ───────────
// Whatever ends all of a person's sign-ins, or makes a new one out of one they have, takes turns by person, as one step.
// A new door asks one of these. revokeSessions above is for one browser's own sign-in, by its id.
const MOVED = "system:switch-org";
const SIGNED_OUT = { error: "session_revoked", message: "This session was signed out. Please sign in again." };
const inTurn = (userId, fn) => inOneStep(async () => {
  await query("SELECT pg_advisory_xact_lock(hashtext(?))", ["sign-ins:" + userId]);
  return fn();
});
// Where the sign-in a request came with (req.user) stands NOW, never from the 30 seconds kept above: "on", "moved" (another
// tab of its browser switched organization with it, and the one it moved to is on) or "ended". The cut-off counts for every
// sign-in, with auth.js's second to spare. One with no row only opens two-factor's set-up, so it ends once two-factor is on.
// Asked inside a turn, the row is held until the turn is over.
async function signInState(from) {
  const [u] = await query("SELECT sessions_valid_after, mfa_enabled_at FROM users WHERE id=? AND deactivated_at IS NULL", [from.userId]);
  if (!u || (typeof from.iat === "number" && from.iat < Math.floor(new Date(u.sessions_valid_after).getTime() / 1000) - 1)) return "ended";
  if (!from.sid) return u.mfa_enabled_at && !from.supportSid ? "ended" : "on";
  for (let sid = from.sid; ;) {
    const [s] = await query("SELECT user_id, revoked_at, revoked_by FROM user_sessions WHERE id=? FOR UPDATE", [sid]);
    if (!s || s.user_id !== from.userId) return "ended";
    if (!s.revoked_at) return sid === from.sid ? "on" : "moved";
    if (!String(s.revoked_by).startsWith(MOVED + ":")) return "ended";
    sid = s.revoked_by.slice(MOVED.length + 1);   // the one it moved to
  }
}
// Whatever a sign-in changes about its person's sign-ins (a password, two-factor, a support session, a further organization) is
// written in here: only while that sign-in stands. Null when it doesn't, and nothing is written.
const whileSignedIn = (from, fn) => inTurn(from.userId, async () => ((await signInState(from)) === "on" ? fn() : null));
// A sign-in made from outside (a password, a one-time key): `user` is the row it was checked against, and it is made only while
// what ends sign-ins has not touched that row since. Null when it has, and nothing is made.
const whileUnchanged = (user, fn) => inTurn(user.id, async () => {
  const [now] = await query("SELECT sessions_valid_after, password_hash, mfa_enabled_at FROM users WHERE id=? AND deactivated_at IS NULL", [user.id]);
  const at = t => (t ? new Date(t).getTime() : 0);
  return now && now.password_hash === user.password_hash && at(now.mfa_enabled_at) === at(user.mfa_enabled_at) && at(now.sessions_valid_after) === at(user.sessions_valid_after) ? fn() : null;
});
const SIGN_IN_AGAIN = { error: "sign_in_again", message: "Something about this sign-in changed a moment ago. Please sign in again." };
// The old sign-in ends and the new one is made, as one step. Null when the old one had already ended: nothing is made.
const moveSession = (from, user, req, signToken) => whileSignedIn(from, async () => {
  if (from.sid && !(await revokeSessions("id=?", [from.sid], MOVED))) return null;
  const made = await issueSession(user, req, signToken);
  if (from.sid) await run("UPDATE user_sessions SET revoked_by=? WHERE id=?", [MOVED + ":" + made.sid, from.sid]);
  return made;
});
// Every sign-in of a person's ends, Steward's support sessions they opened with them; `keep` is the browser that goes on.
// With `orgId`, only the ones in that organization: they left it, and are still signed in elsewhere. `cutOff` moves the time
// before which nothing counts, for sign-ins with no row. clock_timestamp, because a turn may have waited.
const endSessions = (userId, { keep = "", orgId = null, by, cutOff = false } = {}) => inTurn(userId, async () => {
  if (cutOff) await run("UPDATE users SET sessions_valid_after=clock_timestamp() WHERE id=?", [userId]);
  const row = { userId };   // their row is forgotten too: every door that ends sign-ins passes here
  if (orgId) return revokeSessions("user_id=? AND org_id=?", [userId, orgId], by, row);
  const n = await revokeSessions("user_id=? AND id <> ?", [userId, keep || ""], by, row);
  await run("UPDATE support_sessions SET ended_at=NOW() WHERE user_id=? AND ended_at IS NULL", [userId]);
  return n;
});

// ── RECOVERY CODES ─────────────────────────────────────────────────────────
// Ten codes like "k7m2-9qx4". Shown once; only the hash is kept.
const RC_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";
function newRecoveryCode() {
  // randomInt, not a byte modulo the alphabet: 256 is not a multiple of 31,
  // so the modulo would favour the first letters (CodeQL caught it).
  let s = "";
  for (let i = 0; i < 8; i++) s += RC_ALPHABET[crypto.randomInt(RC_ALPHABET.length)];
  return s.slice(0, 4) + "-" + s.slice(4);
}
const normaliseRecovery = c => String(c || "").toLowerCase().replace(/[^a-z0-9]/g, "");
const looksLikeRecovery = c => normaliseRecovery(c).length === 8 && /[a-z]/.test(normaliseRecovery(c));
async function makeRecoveryCodes(user) {
  await run(`DELETE FROM mfa_recovery_codes WHERE user_id=?`, [user.id]);
  const codes = [];
  for (let i = 0; i < RECOVERY_COUNT; i++) {
    const c = newRecoveryCode();
    codes.push(c);
    await run(`INSERT INTO mfa_recovery_codes (id,user_id,org_id,code_hash) VALUES (?,?,?,?)`,
      ["mrc_" + crypto.randomBytes(8).toString("hex"), user.id, user.org_id, sha(user.id + ":" + normaliseRecovery(c))]);
  }
  return codes;
}
async function useRecoveryCode(user, code) {
  if (!looksLikeRecovery(code)) return false;
  const rows = await query(
    `UPDATE mfa_recovery_codes SET used_at=NOW() WHERE user_id=? AND code_hash=? AND used_at IS NULL RETURNING id`,
    [user.id, sha(user.id + ":" + normaliseRecovery(code))]);
  return rows.length > 0;
}
async function recoveryLeft(userId) {
  const [r] = await query(`SELECT COUNT(*)::int AS n FROM mfa_recovery_codes WHERE user_id=? AND used_at IS NULL`, [userId]);
  return r ? r.n : 0;
}

// ── EMAILED CODES ──────────────────────────────────────────────────────────
async function sendEmailCode(user, resend, purpose = "sign in") {
  const [recent] = await query(
    `SELECT 1 FROM mfa_email_codes WHERE user_id=? AND created_at > NOW() - INTERVAL '45 seconds' LIMIT 1`, [user.id]);
  if (recent) return { sent: false, reason: "too_soon" };
  const code = String(crypto.randomInt(0, 1e6)).padStart(6, "0");
  await run(`INSERT INTO mfa_email_codes (id,user_id,code_hash,expires_at) VALUES (?,?,?, NOW() + INTERVAL '${EMAIL_CODE_MINUTES} minutes')`,
    ["mec_" + crypto.randomBytes(8).toString("hex"), user.id, sha(user.id + ":" + code)]);
  // FIX-15 Part 3: what the provider said, so no screen says "we emailed a
  // code" that never left.
  const sent = await mailUser(user, resend, `Your Steward code: ${code}`,
    `Your code to ${purpose} is <strong style="font-size:22px;letter-spacing:0.12em">${code}</strong>. It works for ${EMAIL_CODE_MINUTES} minutes. If you did not just try to ${purpose}, change your password.`);
  return sent ? { sent: true } : { sent: false, reason: "not_delivered" };
}
async function useEmailCode(user, code) {
  const c = String(code || "").replace(/\D/g, "");
  if (c.length !== 6) return false;
  const rows = await query(
    `UPDATE mfa_email_codes SET used_at=NOW() WHERE user_id=? AND code_hash=? AND used_at IS NULL AND expires_at > NOW() RETURNING id`,
    [user.id, sha(user.id + ":" + c)]);
  return rows.length > 0;
}

// ── TRUSTED BROWSERS ───────────────────────────────────────────────────────
async function trustBrowser(user, req) {
  const token = crypto.randomBytes(24).toString("base64url");
  await run(`INSERT INTO mfa_trusted_browsers (id,user_id,token_hash,user_agent,expires_at) VALUES (?,?,?,?, NOW() + INTERVAL '${TRUST_DAYS} days')`,
    ["mtb_" + crypto.randomBytes(8).toString("hex"), user.id, sha(user.id + ":" + token),
     String((req && req.headers && req.headers["user-agent"]) || "").slice(0, 400)]);
  return token;
}
async function isTrusted(user, token) {
  if (!token) return false;
  const [r] = await query(`SELECT 1 FROM mfa_trusted_browsers WHERE user_id=? AND token_hash=? AND expires_at > NOW() LIMIT 1`,
    [user.id, sha(user.id + ":" + String(token))]);
  return !!r;
}

// ── LOCKOUT ────────────────────────────────────────────────────────────────
const lockedUntil = user => (user.mfa_locked_until && new Date(user.mfa_locked_until) > new Date()) ? new Date(user.mfa_locked_until) : null;
async function recordFailure(user, resend) {
  const [r] = await query(
    `UPDATE users SET mfa_failed_count = COALESCE(mfa_failed_count,0) + 1 WHERE id=? RETURNING mfa_failed_count`, [user.id]);
  const n = r ? Number(r.mfa_failed_count) : 0;
  if (n >= LOCK_AFTER) {
    await run(`UPDATE users SET mfa_failed_count=0, mfa_locked_until=NOW() + INTERVAL '${LOCK_MINUTES} minutes' WHERE id=?`, [user.id]);
    const mailed = await mailUser(user, resend, "Steward paused sign-in codes on your account",
      `Someone entered ${LOCK_AFTER} wrong two-factor codes for your Steward account. Code entry is paused for ${LOCK_MINUTES} minutes. If it was not you, change your password now; your password alone does not open your account.`);
    return { locked: true, mailed };
  }
  return { locked: false, left: LOCK_AFTER - n };
}
async function clearFailures(user) {
  await run(`UPDATE users SET mfa_failed_count=0, mfa_locked_until=NULL WHERE id=?`, [user.id]);
}

// ── MAIL TO THE PERSON THEMSELVES ──────────────────────────────────────────
// Only ever to the account's own sign-in address, never to a list or a donor,
// and never to an address on the mail block.
async function mailUser(user, resend, subject, sentenceHtml) {
  if (!user || !user.email || isBlockedAddress(user.email)) return false;
  if (!process.env.RESEND_API_KEY || !resend) { console.warn("[2fa] RESEND_API_KEY not set; not sent:", subject); return false; }
  try {
    const out = await resend.emails.send({
      from: process.env.DEMO_SMTP_FROM || "noreply@stewardapp.dev",
      to: user.email, subject,
      html: `<!DOCTYPE html><html><body style="margin:0;padding:32px 16px;background:#f0ede6;font-family:'Jost',Helvetica,Arial,sans-serif;color:#0f1a12">
<table width="100%" cellpadding="0" cellspacing="0"><tr><td align="center"><table width="100%" style="max-width:520px">
<tr><td style="padding-bottom:20px;text-align:center">${require("../shared/stewardLogo").mailLogo()}</td></tr>
<tr><td style="background:#ffffff;border-radius:16px;padding:32px;font-size:15px;line-height:1.6">${sentenceHtml}</td></tr>
<tr><td style="padding-top:16px;text-align:center;font-size:12px;color:#5a554f">Sent to ${user.email} because it is the sign-in address for this Steward account.</td></tr>
</table></td></tr></table></body></html>`,
    });
    // The client answers a refusal with { error }, it does not throw.
    if (out && out.error) { console.error("[2fa] mail refused:", out.error.message); return false; }
    return true;
  } catch (e) { console.error("[2fa] mail failed:", e.message); return false; }
}

// ── NEW DEVICES (SECURE-2 item 7) ─────────────────────────────────────────
// A browser is the long random id it keeps for itself (sent on sign-in as
// deviceId), or, without one, its user agent and the first three parts of its
// address. Only a one-way fingerprint is kept. The first browser a person
// ever signs in from is recorded quietly: there is nothing to compare it to,
// and "new sign-in" on someone's very first sign-in would teach them to
// ignore the email. Every browser after that is told once.
function deviceHash(user, req, deviceId) {
  const id = String(deviceId || "").trim();
  const basis = /^[A-Za-z0-9_-]{16,128}$/.test(id) ? "id:" + id
    : "ua:" + String((req && req.headers && req.headers["user-agent"]) || "") + "|" + (ipPrefix(req && req.ip) || "");
  return sha(user.id + ":" + basis);
}
function deviceLabel(req) {
  const { browser, os } = describeAgent(req && req.headers && req.headers["user-agent"]);
  const osWord = os === "macOS" ? "Mac" : os === "Unknown system" ? null : os;
  return osWord ? `${browser} on ${osWord}` : browser;
}
// Returns { isNew, first }: isNew when this user has signed in before and
// never from this browser.
async function rememberDevice(user, req, deviceId) {
  const h = deviceHash(user, req, deviceId);
  const [seen] = await query(`SELECT id FROM user_devices WHERE user_id=? AND device_hash=?`, [user.id, h]);
  if (seen) { await run(`UPDATE user_devices SET last_seen=NOW() WHERE id=?`, [seen.id]); return { isNew: false, first: false }; }
  const [any] = await query(`SELECT 1 FROM user_devices WHERE user_id=? LIMIT 1`, [user.id]);
  await run(`INSERT INTO user_devices (id,user_id,device_hash) VALUES (?,?,?) ON CONFLICT (user_id, device_hash) DO UPDATE SET last_seen=NOW()`,
    ["udv_" + crypto.randomBytes(8).toString("hex"), user.id, h]);
  return { isNew: !!any, first: !any };
}

module.exports = {
  LOCK_AFTER, LOCK_MINUTES, TRUST_DAYS, EMAIL_CODE_MINUTES, RECOVERY_COUNT, DEMO_SENTENCE,
  isDemoOrg, orgRequires, needsTwoFactor, needsTwoFactorIn, isSharedLogin, twoFactorRefusal, ipPrefix, describeAgent,
  createSession, issueSession, sessionState, revokeSessions, SIGNED_OUT, SIGN_IN_AGAIN, inTurn, signInState, whileSignedIn, whileUnchanged, moveSession, endSessions, IDLE_MIN, IDLE_MAX, IDLE_DEFAULT,
  rememberDevice, deviceLabel,
  makeRecoveryCodes, useRecoveryCode, recoveryLeft, looksLikeRecovery,
  sendEmailCode, useEmailCode, trustBrowser, isTrusted,
  lockedUntil, recordFailure, clearFailures, mailUser,
};
