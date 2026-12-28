// server/core/phone/devices.js · FIX-119. WHOSE PHONES AN ALERT MAY REACH, ASKED AGAIN AT EVERY SEND.
//
// STANDS is the one rule, read off the rows as they stand, so nothing that ends a sign-in has to remember to tell a phone:
//   · the sign-in it was turned on in still stands. A sign-out, from the phone or anywhere, ends it; so does everything that
//     moves users.sessions_valid_after (a new password, Sign out everywhere, a change of role, access turned off).
//     Being signed out for sitting idle does not: a phone is in a pocket for hours, and that is when an alert is for.
//   · the person is active and still in that organization, and the organization isn't archived;
//   · the device was added under the key pair Steward has now.
// A row that isn't live is deleted by the next run (purge). One phone belongs to one person: adding it, or signing in on it,
// takes it from anybody else.
"use strict";
const crypto = require("crypto");
const { newId } = require("../../shared/newId");
const { addressProblem } = require("./address");

const MOST = 10;   // devices a person, an organization
const STANDS = `EXISTS (SELECT 1 FROM users lu JOIN orgs lo ON lo.id = d.org_id AND lo.archived_at IS NULL
      JOIN user_sessions ls ON ls.id = d.session_id AND ls.user_id = d.user_id
     WHERE lu.id = d.user_id AND lu.deactivated_at IS NULL AND d.tied_at >= lu.sessions_valid_after
       AND (ls.revoked_at IS NULL OR ls.revoked_by = 'system:idle')
       AND (lu.org_id = d.org_id OR EXISTS (SELECT 1 FROM org_memberships lm WHERE lm.user_id = lu.id AND lm.org_id = d.org_id AND lm.revoked_at IS NULL)))
     AND d.vapid_id = ?`;

const sha = s => crypto.createHash("sha256").update(String(s)).digest("hex");
const box = () => import("../../../shared/secretBox.js");
const aad = (orgId, userId) => `phone:${orgId}:${userId}`;

// The key pair, or null when it isn't set (or isn't one): then the card is hidden and the job does nothing.
let warned = false;
function vapid(env = process.env) {
  const publicKey = (env.VAPID_PUBLIC_KEY || "").trim(), privateKey = (env.VAPID_PRIVATE_KEY || "").trim(), subject = (env.VAPID_SUBJECT || "").trim();
  if (!publicKey || !privateKey || !subject || String(env.STEWARD_CREDENTIAL_KEY || "").trim().length < 32) return null;
  if (Buffer.from(publicKey, "base64url").length !== 65 || Buffer.from(privateKey, "base64url").length !== 32 || !/^(mailto:.+@.+|https:\/\/.+)$/.test(subject)) {
    if (!warned) { warned = true; console.error("[phone alerts] VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY or VAPID_SUBJECT is not the right shape, so phone alerts are off"); }
    return null;
  }
  return { publicKey, privateKey, subject, id: sha(publicKey).slice(0, 16) };
}

// What a browser hands over: { endpoint, keys: { p256dh, auth } }, or null when it isn't one we would send to.
function readDevice(body) {
  const endpoint = body && body.endpoint, k = (body && body.keys) || {};
  if (addressProblem(endpoint)) return null;
  const b64 = v => (typeof v === "string" && /^[A-Za-z0-9_\-+/=]{1,200}$/.test(v) ? Buffer.from(v, "base64url") : Buffer.alloc(0));
  const point = b64(k.p256dh), auth = b64(k.auth);
  if (point.length !== 65 || point[0] !== 4 || auth.length !== 16) return null;
  return { endpoint, keys: { p256dh: point.toString("base64url"), auth: auth.toString("base64url") } };
}

// "iPhone", "Android phone", "Windows computer", from the browser's own words for itself.
function nameOf(userAgent) {
  const u = String(userAgent || "");
  if (/iPhone/.test(u)) return { name: "iPhone", kind: "phone" };
  if (/iPad/.test(u)) return { name: "iPad", kind: "phone" };
  if (/Android/.test(u)) return { name: /Mobile/.test(u) ? "Android phone" : "Android tablet", kind: "phone" };
  if (/Macintosh|Mac OS X/.test(u)) return { name: "Mac", kind: "computer" };
  if (/Windows/.test(u)) return { name: "Windows computer", kind: "computer" };
  if (/CrOS/.test(u)) return { name: "Chromebook", kind: "computer" };
  return { name: /Linux/.test(u) ? "Linux computer" : "Computer", kind: "computer" };
}

const add = async (query, user, device, userAgent, key) => {
  const { seal } = await box(), hash = sha(device.endpoint), { name, kind } = nameOf(userAgent);
  // Anybody else's hold on this phone ends, and so does a stopped one of hers: it starts again from now.
  await query(`DELETE FROM push_devices d WHERE d.endpoint_hash = ? AND (d.user_id <> ? OR NOT (${STANDS})) RETURNING d.id`, [hash, user.userId, key.id]);
  const [{ n }] = await query(`SELECT COUNT(*)::int AS n FROM push_devices d WHERE d.org_id = ? AND d.user_id = ? AND d.endpoint_hash <> ? AND ${STANDS}`, [user.orgId, user.userId, hash, key.id]);
  if (n >= MOST) return null;
  const [row] = await query(`INSERT INTO push_devices (id, org_id, user_id, endpoint_hash, device_sealed, vapid_id, name, kind, session_id, created_by, created_by_name)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT (endpoint_hash, org_id, user_id) DO UPDATE SET device_sealed = EXCLUDED.device_sealed, vapid_id = EXCLUDED.vapid_id, name = EXCLUDED.name, kind = EXCLUDED.kind, session_id = EXCLUDED.session_id, tied_at = NOW()
      RETURNING id`, [newId("pd"), user.orgId, user.userId, hash, seal(JSON.stringify(device), { aad: aad(user.orgId, user.userId) }), key.id, name, kind, user.sid, user.userId, user.name || user.email || user.userId]);
  return row.id;
};

// Her browser says it is here again, in a new sign-in: anybody else's on it end, whoever she is, and hers are tied to it (`tie`:
// not in a sign-in that can't have alerts, such as a volunteer coordinator's or Steward's support).
const here = async (query, user, endpoint, key, tie) => {
  const hash = sha(endpoint);
  await query(`DELETE FROM push_devices d WHERE d.endpoint_hash = ? AND d.user_id <> ? RETURNING d.id`, [hash, user.userId]);
  if (tie) await query(`UPDATE push_devices d SET session_id = ?, tied_at = NOW() WHERE d.endpoint_hash = ? AND d.user_id = ? AND ${STANDS} RETURNING d.id`, [user.sid, hash, user.userId, key.id]);
};
// She signed out everywhere else, or changed her password: only this browser's stay, in every organization she is in.
const keepOnly = async (query, userId, sid) => {
  await query("DELETE FROM push_devices WHERE user_id = ? AND session_id IS DISTINCT FROM ? RETURNING id", [userId, sid || null]);
  if (sid) await move(query, sid, sid);
};
// She pressed Sign out. The server ends this browser's alerts by itself: the ones tied to this sign-in, and the ones tied to a
// sign-in of hers that sat idle and could be this browser (the same kind of device, or a browser that doesn't say what it is).
const signedOut = async (query, userId, sid, userAgent) => {
  const { name } = nameOf(userAgent);
  await query(`DELETE FROM push_devices d WHERE d.user_id = ? AND (d.session_id = ? OR ((d.name = ? OR ? = 'Computer')
      AND EXISTS (SELECT 1 FROM user_sessions s WHERE s.id = d.session_id AND s.revoked_by = 'system:idle'))) RETURNING d.id`, [userId, sid, name, name]);
};
// The same browser under a new session: she switched organization.
const move = (query, fromSid, toSid) => query("UPDATE push_devices SET session_id = ?, tied_at = NOW() WHERE session_id = ? RETURNING id", [toSid, fromSid]);

const live = (query, orgId, userId, key) => query(`SELECT d.* FROM push_devices d WHERE d.org_id = ? AND d.user_id = ? AND ${STANDS} ORDER BY d.added_at, d.id`, [orgId, userId, key.id]);
const open = async row => { const { open: unseal } = await box(); return JSON.parse(unseal(row.device_sealed, { aad: aad(row.org_id, row.user_id) })); };
const remove = (query, orgId, userId, id) => query("DELETE FROM push_devices WHERE id = ? AND org_id = ? AND user_id = ? RETURNING id", [id, orgId, userId]);
const used = (query, id) => query("UPDATE push_devices SET last_used_at = NOW() WHERE id = ? RETURNING id", [id]);

// Everybody with a live device, one row a person and organization; `from` is when the first of them was turned on, and `now`
// is the database's clock, which is the one every notice is dated by.
const listeners = (query, key) => query(`SELECT d.org_id, d.user_id, MIN(d.added_at) AS from_at, NOW() AS now, o.name AS org_name, o.timezone,
      (SELECT CASE WHEN u.org_id = d.org_id THEN u.role ELSE (SELECT m.role FROM org_memberships m WHERE m.user_id = u.id AND m.org_id = d.org_id AND m.revoked_at IS NULL) END FROM users u WHERE u.id = d.user_id) AS role,
      (SELECT COUNT(*) FROM org_memberships m JOIN orgs mo ON mo.id = m.org_id AND mo.archived_at IS NULL WHERE m.user_id = d.user_id AND m.revoked_at IS NULL)::int AS others
    FROM push_devices d JOIN orgs o ON o.id = d.org_id WHERE ${STANDS} GROUP BY d.org_id, d.user_id, o.name, o.timezone`, [key.id]);
const purge = (query, key) => query(`DELETE FROM push_devices d WHERE NOT (${STANDS}) RETURNING d.id`, [key.id]);

module.exports = { MOST, vapid, readDevice, nameOf, add, here, move, signedOut, keepOnly, live, open, remove, used, listeners, purge };
