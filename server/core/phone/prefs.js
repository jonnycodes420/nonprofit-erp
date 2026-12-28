// server/core/phone/prefs.js · FIX-119. WHAT ONE PERSON WANTS ON THEIR PHONE, IN ONE ORGANIZATION.
//
// Kept in push_prefs on her own row for her home organization and on her membership for another, so each is chosen apart.
// Only what she changed is kept; the rest starts as START says. `from` is when a kind was last turned on (or the gift line
// widened): an alert is for what comes after that, never the backlog.
"use strict";
const { bellGiftsSql, giftFloorCents } = require("../../../shared/numbers/bellMoney");
const P = require("../../auth/portfolio");

const SIZES = [10000, 25000, 50000, 100000, 250000, 500000, 1000000];   // cents
const START = { gift: true, assigned: false, card_failed: true, meeting: true, refund: false, import: false, names: false };
const DAYS = 30;

const home = "SELECT CASE WHEN u.org_id = ? THEN u.push_prefs ELSE (SELECT m.push_prefs FROM org_memberships m WHERE m.user_id = u.id AND m.org_id = ? AND m.revoked_at IS NULL) END AS p FROM users u WHERE u.id = ?";
async function prefsFor(query, orgId, userId) {
  const [[u], [org]] = await Promise.all([query(home, [orgId, orgId, userId]), query("SELECT call_gift_floor_cents, timezone FROM orgs WHERE id = ?", [orgId])]);
  const p = (u && u.p) || {}, on = Object.fromEntries(Object.keys(START).map(k => [k, typeof p[k] === "boolean" ? p[k] : START[k]]));
  return { ...on, giftCents: SIZES.includes(p.giftCents) ? p.giftCents : giftFloorCents(org), from: p.from || {}, bellCents: giftFloorCents(org), timezone: org && org.timezone };
}

// Only the people assigned to her: the same rule her portfolio would be under (server/auth/portfolio.js).
const assignedTo = (userId, orgId) => P.visiblePeople({ userId, role: "staff", portfolio: { sees: "assigned" } }, orgId);
const giftPeople = (user, prefs) => (prefs.assigned ? assignedTo(user.userId, user.orgId) : P.visiblePeople(user, user.orgId));

// How many alerts the gift line would have brought in the last 30 days: the bell's own read, at her size, without what she
// did herself. Its gifts open (server/core/phone/sources.js "phone-gifts"); a portfolio's drawers are closed, so no link there.
async function last30(query, user, prefs) {
  const b = bellGiftsSql(user.orgId, { floorCents: prefs.giftCents, tz: prefs.timezone, days: DAYS, people: giftPeople(user, prefs), notBy: user.userId });
  const [{ n }] = await query(`SELECT COUNT(*)::int AS n FROM (${b.sql}) x`, b.args);
  return { count: n, source: P.isScoped(user) ? null : { key: "phone-gifts", params: { size: String(prefs.giftCents), but: user.userId, ...(prefs.assigned ? { owner: user.userId } : {}) } } };
}

async function save(query, user, body) {
  const next = {};
  for (const k of Object.keys(START)) if (body && typeof body[k] === "boolean") next[k] = body[k];
  if (body && SIZES.includes(body.giftCents)) next.giftCents = body.giftCents;
  if (!Object.keys(next).length) return false;
  const was = await prefsFor(query, user.orgId, user.userId), from = {};
  for (const k of ["gift", "card_failed", "refund", "import"]) if (next[k] === true && !was[k]) from[k] = true;
  if (next.giftCents < was.giftCents || (next.assigned === false && was.assigned)) from.gift = true;
  // `from` is stamped by the database's clock, the one the notices are dated by.
  const stamp = Object.keys(from).map(k => `'${k}', NOW()`).join(", ");
  const set = `push_prefs = COALESCE(push_prefs, '{}'::jsonb) || ?::jsonb${stamp ? ` || jsonb_build_object('from', COALESCE(push_prefs->'from', '{}'::jsonb) || jsonb_build_object(${stamp}))` : ""}`;
  const mine = await query(`UPDATE users SET ${set} WHERE id = ? AND org_id = ? RETURNING id`, [JSON.stringify(next), user.userId, user.orgId]);
  if (!mine.length) await query(`UPDATE org_memberships SET ${set} WHERE user_id = ? AND org_id = ? AND revoked_at IS NULL RETURNING id`, [JSON.stringify(next), user.userId, user.orgId]);
  return true;
}
module.exports = { SIZES, START, DAYS, prefsFor, assignedTo, giftPeople, last30, save };
