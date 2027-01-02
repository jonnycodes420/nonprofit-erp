// server/core/onlinePerson.js · FIX-93. WHO MONEY THAT ARRIVED ONLINE BELONGS TO.
//
// Fleet: a donor in the Trash gave $15 a month and $20 once with the same email, and neither gift showed anywhere. Each
// webhook looked the person up by email in its own words; none asked whether they were in the Trash, and all of them used
// ILIKE, where "_" matches any letter, so jo_lee@ could land on joxlee@.
//
// Every door that money from Stripe comes in by asks here now:
//   liveByEmail  the person on file with exactly this address: not in the Trash, not erased; the oldest of two. A record
//                merged into another answers with the one that was kept.
//   personFor    that person, or a new one, under the one per-email lock, so two events of one new plan make one person.
//   planOwner    who a plan's next charge belongs to: its own person, or what is known about one she can't see.
//   planPerson   the same, and when that person is in the Trash or erased, the plan moves to the live one in the same step.
//
// The plan's own rows are giving's (server/give/planMove.js), which registers them here (onPlan).
//
// What she marked on the person in the Trash still holds: a new person made in their place starts with their do-not marks
// (the database's own rule since FIX-104; marksFor). And a plan that has ended stays ended: it never moves, and `over` tells a door that nothing is left to do.
//
// It NEVER brings anybody back from the Trash and never changes their record: that is hers to do (server/donors/trashTwin.js
// asks her). Of an erased person it says nothing: no name, no address and no line about where the plan was.
"use strict";
const { query, run, withAdvisoryLock, runTx } = require("../../db");
const { newId } = require("../shared/newId");

const SYS = { id: "system:stripe-webhook", name: "Stripe (online)" };
const norm = e => String(e || "").trim().toLowerCase();
const { LIVE } = require("../../shared/numbers/money");
const { IN_TRASH } = require("../../shared/numbers/trash");
let PLAN = null;
const onPlan = p => { PLAN = p; };
const plans = () => { if (!PLAN) require("../boot/signalReaders"); return PLAN; };
const lockOf = (orgId, email) => `donor:${orgId}:${norm(email)}`;

async function liveByEmail(orgId, email, q = query) {
  const e = norm(email);
  if (!e) return null;
  const [hit] = await q(`SELECT d.id, d.name, d.email FROM donors d WHERE d.org_id = ? AND ${LIVE("d")} AND LOWER(TRIM(d.email)) = ? ORDER BY d.created_at ASC NULLS LAST, d.id LIMIT 1`, [orgId, e]);
  if (hit) return hit;
  const [gone] = await q(`SELECT d.id FROM donors d JOIN donor_merges m ON m.org_id = d.org_id AND m.merged_id = d.id AND m.undone_at IS NULL
                           WHERE d.org_id = ? AND d.erased_at IS NULL AND LOWER(TRIM(d.email)) = ? ORDER BY m.created_at DESC LIMIT 1`, [orgId, e]);
  return gone ? keptOf(orgId, gone.id, q) : null;
}
// Everybody on file with exactly this name (two at most: one is an answer, two are not).
const liveByName = (orgId, name, q = query) => q(`SELECT d.id, d.email FROM donors d WHERE d.org_id = ? AND ${LIVE("d")} AND LOWER(TRIM(d.name)) = LOWER(TRIM(?)) ORDER BY d.id LIMIT 2`, [orgId, name]);
// The live record a merged one went into, however many merges since; null when there is none.
async function keptOf(orgId, id, q = query) {
  for (let at = id, k = 0; k < 10; k++) {
    const [m] = await q("SELECT kept_id FROM donor_merges WHERE org_id = ? AND merged_id = ? AND undone_at IS NULL ORDER BY created_at DESC LIMIT 1", [orgId, at]);
    if (!m) return null;
    const [d] = await q(`SELECT d.id, d.name, d.email FROM donors d WHERE d.id = ? AND d.org_id = ? AND ${LIVE("d")}`, [m.kept_id, orgId]);
    if (d) return d;
    at = m.kept_id;
  }
  return null;
}
// The record at the end of a merged one's chain, in whatever state; the record itself when it was never merged.
async function endOf(orgId, id) {
  let at = id;
  for (let k = 0; k < 10; k++) {
    const [m] = await query("SELECT kept_id FROM donor_merges WHERE org_id = ? AND merged_id = ? AND undone_at IS NULL ORDER BY created_at DESC LIMIT 1", [orgId, at]);
    if (!m) break;
    at = m.kept_id;
  }
  return (await query("SELECT * FROM donors WHERE id = ? AND org_id = ?", [at, orgId]))[0] || null;
}

// THE MARKS A NEW PERSON STARTS WITH. Every "do not" on a deleted record with this address is put on them by the database, as
// for every other door (FIX-104: server/db/changes/2026-12-28-fix104.js, trg_new_person_keeps_marks). What it can't know is
// `ownId`, the person a monthly plan was on, when their email is another one or none: those marks are read here. Deceased too:
// they are that person. A bounce is about an address, so only when it is this one. An erased person's marks are never read.
// The words go in marks_kept with the database's own, so one line on their timeline says them all (trg_kept_marks_line).
const DO_NOTS = { do_not_contact: "do not contact", do_not_solicit: "do not solicit", do_not_mail: "do not mail", do_not_email: "do not email", do_not_call: "do not call",
  auto_email_never: "never send automatic email", is_client: null };   // a client is kept private, so the line doesn't say it
async function marksFor(orgId, { email, ownId = null }) {
  if (!ownId) return {};
  const e = norm(email);
  const [own] = await query("SELECT * FROM donors WHERE org_id = ? AND id = ? AND deleted_at IS NOT NULL AND erased_at IS NULL AND staged_import_id IS NULL", [orgId, ownId]);
  const end = own ? await endOf(orgId, own.id) : null;   // merged into somebody since: that record's marks count too, unless it was erased
  if (!own || (end && end.erased_at)) return {};
  const of = end && end.id !== own.id ? [own, end] : [own];
  const set = {}, words = [];
  for (const [col, w] of Object.entries(DO_NOTS)) if (of.some(r => r[col] === true)) { set[col] = true; if (w) words.push(w); }
  if (set.auto_email_never) Object.assign(set, { auto_email_by: "system:kept-marks", auto_email_by_name: "Steward", auto_email_at: new Date().toISOString() });
  const bounced = of.find(r => r.email_unreachable === true && e && norm(r.email) === e);
  if (bounced) { Object.assign(set, { email_unreachable: true, email_unreachable_at: bounced.email_unreachable_at, email_unreachable_reason: bounced.email_unreachable_reason }); words.push("email not reaching them"); }
  if (own.deceased === true) { Object.assign(set, { deceased: true, deceased_date: own.deceased_date }); words.push("deceased"); }
  return words.length ? { ...set, marks_kept: words.join(", ") } : set;
}
async function insertPerson(orgId, { id, name, email, ownId = null, who }) {
  const m = await marksFor(orgId, { email, ownId }), cols = Object.keys(m);
  await run(`INSERT INTO donors (id, org_id, name, email, status, stage, total_giving, gift_count, created_by, created_by_name${cols.map(c => ", " + c).join("")}${m.marks_kept ? ", marks_kept_at" : ""})
             VALUES (?,?,?,?,'active','steward',0,0,?,?${cols.map(() => ",?").join("")}${m.marks_kept ? ",NOW()" : ""})`, [id, orgId, name, email, who.id, who.name, ...Object.values(m)]);
}

// Caller holds the lock. `ownId`: the person in the Trash a plan was on.
async function findOrMake(orgId, { email, name, ownId = null, who }) {
  const found = await liveByEmail(orgId, email);
  if (found) return { ...found, created: false };
  const id = newId("d"), e = norm(email) || null, called = String(name || "").trim() || e || "Online donor";
  await insertPerson(orgId, { id, name: called, email: e, ownId, who });
  return { id, name: called, email: e, created: true };
}
const personFor = (orgId, { email, name, ownId = null, who = SYS }) => withAdvisoryLock(lockOf(orgId, email), () => findOrMake(orgId, { email, name, ownId, who }));

// { live: the person } or { live: null, trashed, email, name }. An erased person's name and address are gone, and stay gone.
async function planOwner(orgId, donorId) {
  const [d] = await query("SELECT id, name, email, deleted_at, erased_at FROM donors WHERE id = ? AND org_id = ?", [donorId, orgId]);
  if (d && !d.deleted_at && !d.erased_at) return { live: d };
  const kept = await keptOf(orgId, donorId);
  if (kept) return { live: kept };
  return d && !d.erased_at ? { live: null, trashed: true, email: norm(d.email) || null, name: d.name } : { live: null, trashed: false, email: null, name: null };
}

// The plan Steward already holds for a Stripe subscription, or null.
const planOf = (orgId, subscriptionId) => plans().of(orgId, subscriptionId);

// A plan that ended, on somebody she can't see: a late event about it makes nobody and changes nothing. (A payment that really
// went through is still a gift: planPerson finds or makes its person, and leaves the plan where it ended.)
const ENDED = ["canceled", "incomplete_expired"];
const over = async (orgId, plan) => ENDED.includes(plan.status) && !(await planOwner(orgId, plan.donor_id)).live;

// The live person a plan's money lands on. `plan`: { id, donor_id }; `email` and `name`: what this event knows of them.
// `to`: the live person this charge is already on, when the event named one itself.
async function planPerson(orgId, plan, { email = null, name = null, to = null, who = SYS } = {}) {
  const own = await planOwner(orgId, plan.donor_id);
  if (own.live && own.live.id === plan.donor_id) return own.live;
  const e = own.email || norm(email) || null, called = own.name || name;
  return withAdvisoryLock(e ? lockOf(orgId, e) : `plan-person:${plan.id}`, async () => {
    // A sibling event may have moved it while this one waited.
    const at = await plans().holder(orgId, plan.id);
    const [now] = at ? await query(`SELECT d.id, d.name, d.email FROM donors d WHERE d.id = ? AND d.org_id = ? AND ${LIVE("d")}`, [at, orgId]) : [];
    if (now) return now;
    const goes = own.live || (to ? { id: to } : await findOrMake(orgId, { email: e, name: called, ownId: own.trashed ? plan.donor_id : null, who }));
    if (!own.live && ENDED.includes(await plans().statusOf(orgId, plan.id))) return goes;
    await movePlan(orgId, plan.id, plan.donor_id, goes.id, { trashed: !!own.trashed, who });
    return goes;
  });
}

// FIX-161: a plan put back on somebody (server/core/planBack.js) is on their own record too, as one started online is.
const nowGives = (orgId, id, { subscriptionId, customerId = null }) =>
  run("UPDATE donors SET stripe_subscription_id = ?, stripe_customer_id = COALESCE(?, stripe_customer_id), stripe_subscription_status = 'active', updated_at = NOW() WHERE id = ? AND org_id = ?", [subscriptionId, customerId, id, orgId]);

// The gifts already on the other record stay there, and that record isn't touched.
async function movePlan(orgId, planId, fromId, toId, { trashed, who }) {
  const moved = await plans().move(orgId, planId, fromId, toId, (c, p) =>
    runTx(c, `UPDATE donors SET stripe_subscription_id = ?, stripe_customer_id = COALESCE(?, stripe_customer_id),
                     stripe_subscription_status = CASE WHEN ? IN ('past_due','recovering') THEN 'past_due' WHEN ? = 'canceled' THEN 'canceled' ELSE 'active' END, updated_at = NOW() WHERE id = ? AND org_id = ?`,
      [p.stripe_subscription_id, p.stripe_customer_id, p.status, p.status, toId, orgId]));
  if (!moved) return;
  const TL = require("../donors/timelineLine");
  const plan = `${TL.lineMoney(moved.dollars)} ${TL.intervalWords(moved.interval)}`;
  await TL.timelineLine({ orgId, donorId: toId, actorId: who.id, actorName: who.name, key: `plan_moved:${planId}:${toId}`, metadata: { via: "recurring" },
    note: trashed ? `Gives ${plan}. The plan was on a record in the Trash, so it moved here with this charge.` : `Gives ${plan}.` });
  const [d] = await query("SELECT name FROM donors WHERE id = ? AND org_id = ?", [toId, orgId]);
  await require("../../middleware/auditTrail").insertAuditRow({ orgId, actorId: who.id, actorName: who.name, actorKind: "system", action: "moved a monthly plan",
    entityType: "donor", entityId: toId, entityLabel: d ? d.name : null, changes: { plan_id: planId }, before: null, after: null,
    summary: trashed ? `A ${plan} plan moved here from a record in the Trash, so its charges can be seen. The record in the Trash didn't change.` : `A ${plan} plan was put on this person, so its charges can be seen.`,
    recordCount: 1, method: null, path: null, status: null, ip: null }).catch(e => console.error("[plan] audit:", e.message));
}

// THE MEMBERSHIP A GIFT RENEWS when its giver's old record is in the Trash. Those records: the ones with a gift on the same
// plan, then the ones with this address and this name. Memberships' own rows are its own (server/memberships/trashTerm.js),
// which registers what reads them here (onTerm). Answers that term, or null.
let TERM = null;
const onTerm = f => { TERM = f; };
async function termToContinue(orgId, { donorId, giftId }) {
  const rows = await query(
    `SELECT x.id FROM (
       SELECT t.id, t.deleted_at,
              EXISTS (SELECT 1 FROM gifts g JOIN gifts n ON n.id = ? AND n.org_id = g.org_id AND n.recurring_subscription_id = g.recurring_subscription_id
                       WHERE g.org_id = t.org_id AND g.donor_id = t.id) AS same_plan,
              (TRIM(COALESCE(d.email, '')) <> '' AND LOWER(TRIM(d.email)) = LOWER(TRIM(t.email)) AND LOWER(TRIM(d.name)) = LOWER(TRIM(t.name))) AS same_person
         FROM donors t JOIN donors d ON d.id = ? AND d.org_id = t.org_id AND d.erased_at IS NULL
        WHERE t.org_id = ? AND t.erased_at IS NULL AND ${IN_TRASH("t")}) x
      WHERE x.same_plan OR x.same_person ORDER BY x.same_plan DESC, x.deleted_at DESC, x.id`, [giftId, donorId, orgId]);
  if (!rows.length) return null;
  if (!TERM) require("../boot/signalReaders");
  return TERM ? TERM(query, { orgId, people: rows.map(r => r.id) }) : null;
}

module.exports = { onPlan, onTerm, termToContinue, liveByEmail, liveByName, insertPerson, personFor, planOf, planOwner, planPerson, nowGives, over, SYS };
