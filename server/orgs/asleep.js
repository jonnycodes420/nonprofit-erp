// server/orgs/asleep.js · FIX-203. AN ARCHIVED ORGANIZATION IS ASLEEP.
//
// While it sleeps nothing Steward does by itself runs for it: no reading of its connected companies, no sending to them, no
// report, no sequence or journey. What a donor or their card does is still recorded (the donation webhook doesn't ask here).
// Restore writes the sleep down (org_sleeps) and queues `comeBack` (comeBack.js), which reads what was missed, puts away what
// piled up, and only then lets the ordinary jobs carry on.
//
// A NEW BACKGROUND JOB ASKS HERE BEFORE IT LISTS AN ORGANIZATION: AWAKE to read or to write for staff, CAUGHT_UP to send to a
// donor, post to the books or start something.
//
// org_sleeps: first_day..last_day are the organization's own civil days asleep. last_day is empty when it came back the same day.
"use strict";
const LONG_DAYS = 7;   // a shorter sleep puts nothing away: every job carries on from the same place (FIX-190)

// `o` is the alias of a joined orgs row.
const AWAKE = (o = "o") => `${o}.archived_at IS NULL`;
const CAUGHT_UP = (o = "o") => `(${AWAKE(o)} AND NOT EXISTS (SELECT 1 FROM org_sleeps zz WHERE zz.org_id = ${o}.id AND zz.caught_up_at IS NULL))`;
// The same two for a list with no orgs row in it: `id` is the column holding the row's organization.
const AWAKE_ORG = id => `${id} IN (SELECT o.id FROM orgs o WHERE ${AWAKE()})`;
const CAUGHT_UP_ORG = id => `${id} IN (SELECT o.id FROM orgs o WHERE ${CAUGHT_UP()})`;
// A civil day (a text or date column) before the day the organization was restored. The days before the sleep count too: a bank
// payment made just before it, that cleared meanwhile, was missed all the same. Compared as text, because a stored day is text
// and one unreadable value would stop the whole list.
// `long`: only a sleep of LONG_DAYS or more (what may go to a donor). The books ask about any night: a gift typed in by hand is
// typed in on the first day as well as the last.
const SLEPT_ON = (org, day, { long = false } = {}) => `EXISTS (SELECT 1 FROM org_sleeps zz WHERE zz.org_id = ${org}${long ? " AND zz.long" : ""} AND COALESCE(${day}::text, '') <> '' AND LEFT(${day}::text, 10) <= zz.last_day::text)`;

// asleepOn for one gift, as a condition inside the statement that saves it. `day` is a civil day (or null: only "archived now").
const GIFT_ASLEEP = (org, day) => `(EXISTS (SELECT 1 FROM orgs o WHERE o.id = ${org} AND NOT (${AWAKE()}))${/^\d{4}-\d{2}-\d{2}$/.test(day || "") ? ` OR ${SLEPT_ON(org, `'${day}'`, { long: true })}` : ""})`;

const isAsleep = async (query, orgId) => (await query(`SELECT 1 AS x FROM orgs WHERE id=? AND archived_at IS NOT NULL`, [orgId])).length > 0;
const isCaughtUp = async (query, orgId) => (await query(`SELECT 1 AS x FROM orgs o WHERE o.id=? AND ${CAUGHT_UP()}`, [orgId])).length > 0;
const dayOf = v => (v == null || v === "" ? null : require("../../shared/numbers/orgTime").civilOf(v) || String(v).slice(0, 10));

// Of these days, which were before the organization came back from a long sleep: day => boolean. Asleep now: all of them, and one
// with no day. What such a gift may start is decided once, when it is saved, and travels on its own event.
async function asleepOn(query, orgId) {
  const [r] = await query(`SELECT o.archived_at IS NOT NULL AS now, (SELECT MAX(z.last_day)::text FROM org_sleeps z WHERE z.org_id = o.id AND z.long) AS last FROM orgs o WHERE o.id=?`, [orgId]);
  if (!r || (!r.now && !r.last)) return () => false;
  return day => r.now || (!!dayOf(day) && dayOf(day) <= r.last);
}
// Of these people, the ones whose newest gift is from before the organization came back from a long sleep (or who have none): what
// a later read of an old gift does for them starts nothing. Nobody, for an organization that never slept.
async function newestAsleep(query, orgId, ids) {
  const asleep = await asleepOn(query, orgId);
  if (!asleep("0001-01-01")) return new Set();
  const last = await require("../../shared/numbers/lastGift").lastGifts(query, orgId, ids);
  return new Set(ids.filter(id => !last.get(id) || asleep(last.get(id).date)));
}
// Every day before the last Restore, whatever the sleep's length, for rows already in hand; `.wokeAt` is when it came back.
async function sleptDays(query, orgId) {
  const [r] = await query(`SELECT MAX(last_day)::text AS last, MAX(woke_at) FILTER (WHERE last_day IS NOT NULL) AS woke FROM org_sleeps WHERE org_id=?`, [orgId]);
  const on = day => !!(r && r.last) && !!dayOf(day) && dayOf(day) <= r.last;
  on.wokeAt = r && r.woke ? new Date(r.woke) : null;
  return on;
}
// The line above what waits for the books: how many, why auto-sync leaves them, and the figure that opens exactly those. `others`
// are the refunds and register sales waiting beside the gifts: with no gift from before, the line has no count, only the sentence.
const BOOKS = { quickbooks: { name: "QuickBooks", key: "qbo-pending" }, xero: { name: "Xero", key: "xero-pending" } };
async function sleptWaiting(query, orgId, rows, vendor, auto, since, others = []) {
  const slept = auto ? rows.filter(r => r.slept) : [], on = auto && others.length ? await sleptDays(query, orgId) : null, also = !!on && others.some(x => on(x.day));
  if (!slept.length && !also) return null;
  const [z] = await query(`SELECT (MAX(last_day) + 1)::text AS d FROM org_sleeps WHERE org_id=?`, [orgId]);
  const { displayDate } = await import("../../shared/displayDate.js"), b = BOOKS[vendor], n = slept.length, one = n === 1, more = "refunds, sales at the register, and any payout that holds one";
  if (!n) return { count: 0, sentence: `Auto-sync leaves what was made before your organization came back to Steward on ${displayDate(z.d)} for you: ${more}. It may already have been typed into ${b.name} by hand. Look there first, then press Sync, or Skip what is already there.` };
  return { count: n, cents: require("../../shared/numbers/money").sumCents(slept), label: "Made before your organization came back",
    definition: `Gifts waiting for ${b.name} that were made before your organization came back to Steward.`,
    source: { key: b.key, params: { since, slept: "true" } },
    sentence: `of these ${one ? "was" : "were"} made before your organization came back to Steward on ${displayDate(z.d)}. Auto-sync leaves ${one ? "it" : "them"} for you, because ${one ? "it" : "they"} may already have been typed into ${b.name} by hand. Look there first, then press Sync, or Skip the ones already there.${also ? ` The same goes for ${more}.` : ""}` };
}
module.exports = { LONG_DAYS, AWAKE, CAUGHT_UP, AWAKE_ORG, CAUGHT_UP_ORG, SLEPT_ON, GIFT_ASLEEP, isAsleep, isCaughtUp, asleepOn, newestAsleep, sleptDays, sleptWaiting };
