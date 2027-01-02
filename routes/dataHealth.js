// routes/dataHealth.js · CLEAN-1. Clean data without the dread.
//
// After an import, or any Monday morning, a director opens Donors, Data
// health: one line per kind of mess, a count that opens its rows, a reason for
// each row, and one action per line. Steward suggests; staff apply. Nothing
// here sends anything to anybody.
//
//   GET  /data-health                      the lines and their counts
//   GET  /data-health/duplicates           likely pairs, reasons in words, high/medium/low
//   GET  /data-health/pair?a=&b=           both records side by side, the default choices,
//                                          and what would move
//   POST /data-health/merge                one pair, field by field
//   POST /data-health/pairs/dismiss        "Not a duplicate", remembered
//   GET  /data-health/bulk-preview         every high pair a bulk merge would take
//   POST /data-health/bulk-merge           those pairs, after the preview, one confirm
//   GET  /data-health/merges               merges that can still be undone (30 days)
//   POST /data-health/merges/:id/undo      both records and every moved row, exactly
//   GET  /data-health/addresses            proposed tidies, and the ones that can't be read
//   POST /data-health/addresses/apply      staff approve, in bulk or one by one
//   GET  /data-health/emails               bounced, invalid, typo domains, role addresses
//   POST /data-health/emails/fix           a person types or accepts the fix
//   POST /data-health/emails/clear-bounce  only after staff confirm
//   GET  /data-health/unreachable          no email, phone or mailable address
//   GET  /data-health/ncoa/file            the change-of-address file for a provider
//   POST /data-health/ncoa/results         the provider's returned file
//   GET  /data-health/ncoa/moves           the moves waiting for a person
//   POST /data-health/ncoa/apply|dismiss   staff approve, in bulk or one by one
//   GET  /data-health/notice               the one quiet Home item after a messy import
//   GET  /data-health/families             FIX-59: two people of one surname who share an
//                                          address, phone or email: a family, not a duplicate
//   POST /data-health/families/dismiss     "Not a family", remembered
//   GET  /data-health/businesses           POLISH-4: a person and an organization that look
//                                          like one giving unit (dataHealth.js businessLinks)
//   POST /data-health/businesses/link      link them as Owner; Undo deletes the link
//   POST /data-health/businesses/dismiss   "Not linked", remembered
//   GET  /data-health/event-pairs          FIX-59: two spellings of one person on one event's list
//   POST /data-health/event-pairs/answer   Same person (merged) or Different (remembered)
//   POST /data-health/pairs/undismiss      the Undo of "Different" / "Not a duplicate"
//   GET  /data-health/names                FIX-59: markup or a note inside a name
//   POST /data-health/names/apply|undo     cleaned on her click, the note moved to Notes
//
// The merge is the dangerous part, so it has one rule: every column in db.js
// that points at a person is in MERGE_REFS below or in NOT_MOVED with the
// reason. tests/clean1-merge.test.js reads db.js and fails on a column in
// neither, so a table added next month cannot be silently left behind.
"use strict";
const express = require("express");
const SIG = require("../server/core/signals");   // SIGNALS-1
const DH = require("../server/dataHealth/dataHealth"), DG = require("../server/dataHealth/groups");   // HONEST-16: three records of one name are one group
const NMONEY = require("../shared/numbers/money");   // NUMBERS-5
const MOVES = require("../server/donors/mergeMoves");   // SPEED-2: the merge's moves, set-based
const { newId } = require("../server/shared/newId");   // IDS-1: every new row id is prefix + 20 hex
const MG = require("../server/dataHealth/mergeGifts"), SAME = require("../shared/numbers/sameGifts");   // FIX-63 item 4: the gifts both records hold
const ANSWERED = require("../server/dataHealth/answered");   // FIX-307: "Not a duplicate" goes with a person who is merged
const MARKS = require("../server/dataHealth/mergeMarks"), TRASH = require("../server/dataHealth/mergeFromTrash");   // FIX-137: every true-or-false mark, and somebody merged straight from the Trash
const SPLIT = require("../server/dataHealth/coupleSplit"), NAME_UNDO = require("../server/dataHealth/nameFixUndo");   // FIX-179: a couple's record becomes two people, and its Undo
const GIFT_ROWS = require("../server/dataHealth/mergeGiftRows"), { againIfStuck } = require("../server/shared/againIfStuck");   // FIX-249
const { sql } = require("../server/db/sql");   // REDTEAM-2: SQL text only from the code

const routers = { r0: express.Router() };

// Every column that points at a person, and what a merge does with it.
//   move       the merged person's rows now point at the kept person
//   refuse     the same, but if the kept person already has the one row this
//              table allows (an active membership, a year-end statement for
//              the same year, an open proposal for the same fund), the merge
//              stops and says which, because one of the two is a real record
//              a person has to end first
// A move that would break a unique key on any other table sets the merged
// person's row aside (the kept person's twin wins). Set-aside rows are kept
// whole on the merge record and come back on undo.
const MERGE_REFS = [
  ["person_signals", "person_id"], ["agent_drafts", "donor_id"], ["atlas_actions", "donor_id"], ["auction_bidders", "donor_id"], ["auction_items", "donor_id"],   // AGENT-5: Atlas's lines follow the person
  ["auction_refund_flags", "donor_id"], ["bookkeeping_customers", "donor_id"], ["campaign_recipients", "donor_id"], ["campaign_recipients", "greeted_donor_id"],
  ["cultivation_plans", "donor_id", "refuse"], ["portfolio_members", "donor_id"], ["care_plans", "donor_id"], ["custom_field_values", "donor_id"], ["donor_account_links", "donor_id"],   // TOP100-1: Top 100 and plan of care follow the person; the kept twin wins
  ["donor_address_history", "donor_id"], ["person_changes", "donor_id"], ["donor_designations", "donor_id"], ["donor_materials", "donor_id"],
  ["donor_relationships", "donor_id_a"], ["donor_relationships", "donor_id_b"], ["donor_scores", "donor_id"],
  ["donor_rhythm", "donor_id"], ["group_crossings", "donor_id"], ["readout_events", "donor_id"],   // LIVE-1
  ["insight_reviews", "donor_id"],   // INSIGHTS-1: a row marked Not a gift follows the person (its Undo lands on them)
  ["privacy_holds", "donor_id"], ["client_email_removals", "donor_id"],   // CLIENT-SAFE-1
  ["email_marketing_activity", "donor_id"], ["event_attendees", "donor_id"], ["fin_transactions", "donor_id"],
  ["gift_duplicate_questions", "donor_id"], ["gift_soft_credits", "donor_id"], ["gifts", "donor_id"],
  ["gifts", "tribute_donor_id"], ["gifts", "match_employer_id"], ["giving_recurring", "donor_id", "refuse"],
  ["grants", "funder_donor_id"], ["grant_sends", "funder_donor_id"], ["group_members", "donor_id"], ["group_sweep_seen", "donor_id"],
  ["households", "primary_donor_id"], ["import_file_rows", "donor_id"], ["import_merges", "donor_id"], ["interaction_attachments", "donor_id"],
  ["interactions", "donor_id"], ["memberships", "donor_id", "refuse"], ["milestone_drafts", "donor_id"],
  ["moves", "donor_id"], ["ncoa_moves", "donor_id"], ["note_reminders", "donor_id"],
  ["opportunities", "donor_id", "refuse"], ["payment_recovery_events", "donor_id"], ["peer_fundraisers", "person_id"],
  ["offline_recurring_plans", "donor_id"], ["planned_gifts", "donor_id"], ["pledges", "donor_id"],   // PLEDGES-2: a recorded plan follows the person
  ["portal_audit_log", "donor_id"], ["pos_sales", "person_id"],
  ["receipts", "donor_id", "refuse"], ["reconnect_sends", "donor_id"], ["recurring_change_log", "donor_id"],
  ["public_filings", "donor_id"], ["recurring_proposals", "donor_id"], ["recurring_subscriptions", "donor_id"],
  ["screening_results", "donor_id"], ["sequence_enrollments", "donor_id"],
  ["sequence_sends", "donor_id"], ["supporter_links", "person_id"], ["supporter_sessions", "person_id"],
  ["survey_responses", "donor_id"], ["gift_starts", "donor_id"], ["tasks", "donor_id"], ["thank_you_drafts", "donor_id"], ["threads", "donor_id"],
  ["tribute_notices", "donor_id"], ["video_thanks", "donor_id"], ["volunteer_applications", "person_id"],
  ["volunteer_credentials", "person_id"], ["volunteer_group_members", "person_id"],
  ["volunteer_groups", "contact_person_id"], ["volunteer_magic_links", "person_id"], ["volunteer_notes", "person_id"],
  ["volunteer_qualifications", "person_id"], ["volunteer_shifts", "person_id"], ["volunteer_signups", "person_id"],
  ["volunteers", "donor_id"], ["workflow_runs", "donor_id"],
  // VOL-PAGE-1: what they told a volunteer page moves with the person.
  ["volunteer_page_signups", "person_id"],
  // VOL-3: the volunteer record (status, hours a week, days, roles); the kept twin wins.
  ["volunteer_records", "person_id"],
  // WIRE-1: a meeting's people, the Agent's undo ledger and custom field
  // history. Their shapes are in REF_SHAPE below.
  ["calendar_events", "person_ids"], ["agent_writes", "entity_id"], ["custom_field_events", "entity_id"],
  // FIX-33: what a booked meeting changed on the record moves with the person,
  // and a candidate on an unsure meeting is the kept person after a merge.
  ["meeting_effects", "donor_id"], ["calendar_events", "candidate_ids"],
  // QBO-IN: the person a QuickBooks line was matched to on a read's review.
  ["qbo_read_lines", "donor_id"],
  // AUTO-1: an email a journey step sends on its own, waiting or sent.
  ["journey_sends", "donor_id"],
  ["email_asked_again", "donor_id"], ["email_said_no", "donor_id"],   // FIX-123: read as its first owner's (server/core/ownNo.js)
  // FIX-200: how a name is printed goes with the person, then is asked again.
  ["print_names", "person_ids"], ["print_names", "speaks_for_person_ids"], ["print_names", "told_person_ids"],
];
// Pointers that are not a plain "column = person id".
//   array   the column holds several people (a meeting with two donors): the
//           merged id is replaced by the kept id, or dropped when the kept id
//           is already there, and undo puts the array back exactly
//   where   the column points at a person only on rows of one kind
const REF_SHAPE = {
  "calendar_events.person_ids": { array: true },
  "calendar_events.candidate_ids": { array: true },
  "print_names.person_ids": { array: true }, "print_names.speaks_for_person_ids": { array: true }, "print_names.told_person_ids": { array: true },
  "agent_writes.entity_id": { where: "entity_table='donors'" },
  "custom_field_events.entity_id": { where: "entity='donor'" },
};
// The WHERE clause that finds a person's rows in one pointer column. Takes the
// person id as its one placeholder.
function refMatch(t, c) {
  const s = REF_SHAPE[`${t}.${c}`] || {};
  if (s.array) return { sql: `?=ANY(${c})`, array: true };
  return { sql: `${c}=?${s.where ? ` AND ${s.where}` : ""}`, array: false };
}
// Columns whose names look like a person pointer but are not one.
const NOT_MOVED = {
  "import_person_changes.donor_id": "FIX-95: what an import changed on that one record, read only by the import's undo, which puts that record back; the kept person's own row says what it changed on them",
  "donor_drift.donor_id": "SCALE-2: a stored Drift answer worked out from the person's gifts; the merge moves the gifts, which makes the gifts trigger forget both people's answers, and the next read works out the kept person's again",
  "donor_gift_summary.donor_id": "SPEED-6: a cache of the person's gifts, kept by the gifts triggers; the merge moves the gifts, and the triggers add both people up again in the same transaction",
  "gift_summary_fixes.donor_id": "SPEED-6: the nightly check's record of a summary row it fixed, at the time; history is never rewritten",
  "mail_reply_steps.donor_id": "THREAD-3: a claim that one logged email already opened its reply step; the email (interactions) and the step (threads, tasks) move, and the claim only stops a second step for that email",
  "donors.external_donor_id": "the person's id in the system they came from, a value not a pointer; it is a field the merge screen offers",
  "donors.external_donor_ids": "the person's ids in other systems, values not pointers; the merge unites both lists onto the kept record",
  "email_log.donor_ids": "HARDEN-1: who a message went to at the time it went (scripts/ops/auto-mail-switches-readonly.sql reads it); a send log is history, and it is kept 30 days",
  "fin_audit_log.entity_id": "an append-only log of what happened to a record at the time; history is never rewritten",
  "workflow_runs.entity_id": "the run's dedupe key part; the person on a run is workflow_runs.donor_id, which moves",
  "asset_pointer_history.entity_id": "a log of photo and file pointer changes as they happened; history is never rewritten",
  "api_call_log.entity_id": "a log of public API calls as they were made; history is never rewritten",
  "insight_outcomes.donor_ids": "INSIGHTS-1: who a suggestion was about when she marked it Done, Not now or Doesn't fit; a record of what happened, never rewritten",
  "home_week_five.donor_id": "HOME-7: who was in one user's five for one week, kept so the week reads the same; a merged person's row stays a record of that week (next week's five reads the merged person)",
  "insight_shown.donor_ids": "INSIGHTS-1: who a suggestion showed when it was first shown, for What worked; a record of what happened, never rewritten",
  "events_outbox.donor_ids": "JOBS-1: who a change was about when it happened, for the handlers that follow it (they run within moments and the rows go after a week); a record of what happened, never rewritten",
  "name_fixes.donor_id": "IMPORT-5: the record a comma-couple fix renamed, for its Undo; a record of what that click did, never moved",
  "erasure_records.person_id": "ERASE-3: the erased record an erasure's proof belongs to; append-only, and an erased person is never merged (middleware/erasedGuard.js refuses any write naming them)",
  "name_fixes.created_donor_id":"IMPORT-5: the second person a comma-couple fix made, for its Undo; a record of what that click did, never moved",
};
// Tables with no `id` column: a row is found by these columns plus the pointer.
const KEY_COLS = { donor_scores: [], public_filings: [], group_members: ["group_id"], group_sweep_seen: ["group_id"], insight_reviews: ["gift_id"] };
const REFUSE_WORDS = {
  memberships: "Both people have a current membership. End one of them on the person's record, then merge.",
  receipts: "Both people have a year-end statement for the same year. Void one, then merge.",
  opportunities: "Both people have an open proposal for the same fund. Close one, then merge.",
  cultivation_plans: "Both people are on an active cultivation plan. End one, then merge.",
  giving_recurring: "Both people have the same recurring gift from the same giving source. Look at the two in Recurring, then merge.",
};
const { UNDO_DAYS } = require("../server/erasure/family");   // 30

// Donors columns that follow a fixed rule rather than a choice.
const FILL_IF_EMPTY = ["stripe_customer_id", "stripe_subscription_id", "stripe_subscription_status", "wealth_score",
  "capacity_tier", "score_confidence", "score_last_updated", "score_rationale", "deceased_date", "photo_asset_id",
  "funder_ein", "funder_type", "express_pm_id", "express_pm_brand", "express_pm_last4", "express_pm_saved_at",
  "wealth_screen_source", "wealth_screen_rating", "wealth_screen_capacity", "wealth_screen_date", "suggested_stage",
  "external_household_id"];

const cents = v => Math.round(Number(v || 0) * 100);
const dollars = c => `$${(c / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const isEmpty = v => v === null || v === undefined || (typeof v === "string" && v.trim() === "");
const parseJson = (v, d) => { if (v && typeof v === "object") return v; try { return JSON.parse(v); } catch { return d; } };

function mount(ctx) {
const { backgroundTicksDisabled, checkWriteAccess, markDonorsForGeocoding, orgToday, orgTz, query, recalcDonorSummary,
  recordTick, requireAuth, run, runTx, queryTx, withAdvisoryLock, withTransaction, wrap, openAdminTask } = ctx;
const app = routers.r0;

async function who(req) {
  const [u] = await query("SELECT name FROM users WHERE id=?", [req.user.userId]);
  return { id: req.user.userId, name: (u && u.name) || req.user.email || "", admin: !!req.user.support || await require("../server/auth/access").liveRoleIn(req.user.userId, req.user.orgId) === "admin" };   // the role here, as requireAdmin reads it (ACCESS-1)
}

// ── What the page reads ─────────────────────────────────────────────────────
const PERSON_COLS = `id, org_id, name, kind, person_types, email, email2, phone, mobile, address, address2, city, state, zip, country,
  employer, household_id, deceased, do_not_contact, do_not_mail, email_unreachable, email_unreachable_reason,
  address_unmailable, address_unmailable_reason, total_giving, gift_count, first_gift_date, last_gift_date, created_at, updated_at,
  created_import_id, deleted_at, erased_at, salutation, middle_name, suffix, file_name_as_written`;   // the last four: how the name was written (FIX-294)
// One person in a pair, as a pair's row shows them (declared above every reader: the TDZ rule).
const { shownName } = require("../server/dataHealth/inYourFile");   // FIX-294: "Mrs. Ned Ash and Ned Ash"
const brief = d => d && ({ id: d.id, name: d.name, shown: shownName(d), email: d.email, phone: d.phone || d.mobile || null,
  place: [d.city, d.state].filter(Boolean).join(", ") || null, householdId: d.household_id || null,
  lifetimeCents: cents(d.total_giving), giftCount: Number(d.gift_count || 0), lastGiftDate: d.last_gift_date || null });
const livePeople = orgId => query(`SELECT ${PERSON_COLS} FROM donors WHERE org_id=? AND deleted_at IS NULL AND erased_at IS NULL`, [orgId]);
async function dismissedKeys(orgId, kind) {
  if (ANSWERED.FOLLOWED.has(kind)) return ANSWERED.answeredPairs(query, orgId, kind);   // FIX-307: an answer about two people goes with them through a merge
  const rows = await query("SELECT key FROM data_health_dismissals WHERE org_id=? AND kind=?", [orgId, kind]);
  return new Set(rows.map(r => r.key));
}
// FIX-59: one near-duplicate reader for the import's preview and for Data
// health (shared/nearNames.js). It is an ES module, so it is loaded once here
// and handed to the pure rules.
const NN = () => import("../shared/nearNames.js");
const saysFor = orgId => require("../server/dataHealth/writtenApart").writtenApart(query, orgId);   // FIX-294: Mr. and Mrs., Sr. and Jr.
async function pairsAndFamilies(orgId, people, { sure = false } = {}) {
  const { nearDuplicate, surelyOneFirst } = await NN();
  return DH.findPairs(people || await livePeople(orgId), { orgId, near: nearDuplicate, oneFirst: surelyOneFirst, says: await saysFor(orgId), sure,
    sameGift: sure ? new Map() : await require("../shared/numbers/sameThanks").sameGiftPairs(require("../db").querySetwise, orgId), giftDismissed:   // FIX-75 item 1; FIX-126: a set read, so stale statistics can't slow it
    await dismissedKeys(orgId, "pair_gift"),
    dismissed: await dismissedKeys(orgId, "pair"), familiesDismissed: await dismissedKeys(orgId, "family"),
    linked: new Set((await query(`SELECT donor_id_a, donor_id_b FROM donor_relationships WHERE org_id = ? AND relationship_type IN ('spouse', 'partner')`, [orgId]))
      .map(r => (r.donor_id_a < r.donor_id_b ? `${r.donor_id_a}|${r.donor_id_b}` : `${r.donor_id_b}|${r.donor_id_a}`))) });
}
async function duplicatePairs(orgId, people) {
  return (await pairsAndFamilies(orgId, people)).pairs;
}
const judge = async (a, b) => DH.judgePair(a, b, { near: (await NN()).nearDuplicate, oneFirst: (await NN()).surelyOneFirst, says: await saysFor(a.org_id) });
async function bounceMap(orgId, people) {
  const emails = [...new Set(people.map(d => String(d.email || "").trim().toLowerCase()).filter(Boolean))];
  const sup = emails.length ? await query(
    `SELECT DISTINCT ON (email) email, reason FROM email_suppressions
      WHERE (org_id IS NULL OR org_id=?) AND reason IN ('bounced','complained') AND email = ANY(?)
      ORDER BY email, created_at DESC`, [orgId, emails]) : [];
  return new Map(sup.map(s => [s.email, s.reason]));
}
async function emailRows(orgId, people) {
  const sup = await bounceMap(orgId, people);
  const dismissed = await dismissedKeys(orgId, "email");
  const out = [];
  for (const d of people) {
    const e = String(d.email || "").trim().toLowerCase();
    if (!e) continue;
    const bounced = d.email_unreachable ? (d.email_unreachable_reason === "complained" ? "complained" : "bounced") : sup.get(e) || null;
    const issues = DH.emailIssues(d, { bounced }).filter(i => !dismissed.has(`${d.id}:${e}:${i.kind}`));
    if (issues.length) out.push({ donorId: d.id, name: d.name, email: d.email, issues, bounced: !!bounced });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}
async function addressRows(orgId, people) {
  const dismissed = await dismissedKeys(orgId, "address");
  const tidy = [], unreadable = [];
  for (const d of people) {
    const t = DH.tidyAddress(d);
    const key = `${d.id}:${DH.oneLine(t.current)}`;
    if (dismissed.has(key)) continue;
    if (t.status === "tidy") tidy.push({ donorId: d.id, name: d.name, current: t.current, proposed: t.proposed, currentLine: DH.oneLine(t.current), proposedLine: DH.oneLine(t.proposed) });
    if (t.status === "unreadable") unreadable.push({ donorId: d.id, name: d.name, current: t.current, currentLine: DH.oneLine(t.current), why: t.why });
  }
  const byName = (a, b) => a.name.localeCompare(b.name);
  return { tidy: tidy.sort(byName), unreadable: unreadable.sort(byName) };
}
function unreachableRows(people) {
  return people.filter(d => !d.deceased
    && isEmpty(d.email) && isEmpty(d.phone) && isEmpty(d.mobile)
    && (isEmpty(d.address) || d.address_unmailable))
    .map(d => ({ donorId: d.id, name: d.name, why: d.address_unmailable ? "no email or phone, and the address is marked not mailable" : "no email, phone or address" }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

// IMPORT-5 · couples written with a comma ("Alex, Brad Hollins", or the old
// reading "Brad Hollins Alex" on a record an import made), and FIX-59 with
// "or" and "and" ("Randy or Jessamy Barlow"). Proposed only. FIX-59: a
// record already in a household is proposed too (an import puts people at one
// address in one); its fix joins that household instead of making one.
const SR = () => import("../shared/sheetRead.js");
// FIX-179: never one marked deceased. Nobody can say which of the two died.
async function coupleRows(orgId, people, told = null) {
  const R = await SR();
  const dismissed = told || await dismissedKeys(orgId, "couple");
  const out = [];
  for (const d of people) {
    if (d.kind === "organization" || d.deceased || dismissed.has(`${d.id}:${d.name}`)) continue;
    const f = R.commaCoupleFix(d.name, { imported: !!d.created_import_id, together: !!d.household_id || !!(d.email && d.email2 && d.email.toLowerCase() !== d.email2.toLowerCase()) });
    if (f) out.push({ donorId: d.id, name: d.name, before: f.before, after: f.household, people: f.people });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

// FIX-59 · NAMES WITH MARKUP OR A NOTE IN THEM. "**Bryn Maylor", "Sadie
// (send with Tess's) Norwood": the name as a person reads it, the note moved
// to the person's Notes, only on her click (shared/nearNames.js nameAndNotes,
// the import's own reader). A row that is a note and not a person is left.
async function nameNoteRows(orgId, people) {
  const N = await NN();
  const dismissed = await dismissedKeys(orgId, "name_notes");
  const out = [];
  for (const d of people) {
    if (d.kind === "organization" || dismissed.has(`${d.id}:${d.name}`)) continue;
    const r = N.nameAndNotes(d.name);
    if (r.isNote || !r.name || !r.changed || !(r.hadMarkup || r.notes.length)) continue;
    out.push({ donorId: d.id, before: d.name, after: r.name, notes: r.notes });
  }
  return out.sort((a, b) => a.after.localeCompare(b.after));
}

// FIX-59 · TWO SPELLINGS OF ONE PERSON ON ONE EVENT'S LIST. The import asks
// "Is Fran Pell the same as Frances Pell?"; this is the same question
// for the lists already here, by the same reader. A pair answered Different is
// a "pair" dismissal, so the duplicates line never asks it either.
async function eventPairRows(orgId, people) {
  const { nearDuplicate } = await NN();
  const byId = new Map(people.map(d => [d.id, d]));
  const dismissed = await dismissedKeys(orgId, "pair");
  const rows = await query(
    `SELECT ea.event_id, e.name AS event_name, e.date::text AS event_date, ea.donor_id
       FROM event_attendees ea JOIN events e ON e.id = ea.event_id AND e.org_id = ea.org_id
      WHERE ea.org_id=? AND ea.donor_id IS NOT NULL ORDER BY e.date DESC, e.id`, [orgId]);
  const events = new Map();
  for (const r of rows) {
    if (!byId.has(r.donor_id)) continue;
    if (!events.has(r.event_id)) events.set(r.event_id, { id: r.event_id, name: r.event_name, date: r.event_date, ids: new Set() });
    events.get(r.event_id).ids.add(r.donor_id);
  }
  const words = d => DH.normName(d.name).split(" ").filter(Boolean);
  const out = [], seen = new Set();
  for (const ev of events.values()) {
    // only names that share a surname or a first name are compared
    const buckets = new Map();
    for (const id of ev.ids) {
      const w = words(byId.get(id));
      if (!w.length) continue;
      for (const k of new Set(["l:" + w[w.length - 1], "f:" + w[0]])) (buckets.get(k) || buckets.set(k, []).get(k)).push(id);
    }
    for (const ids of buckets.values()) {
      for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
        const key = DH.pairKey(ids[i], ids[j]);
        if (seen.has(key) || dismissed.has(key)) continue;
        const A = byId.get(ids[i]), B = byId.get(ids[j]);
        const nd = nearDuplicate(A.name, B.name);
        if (!nd) continue;
        seen.add(key);
        const [x, y] = [A, B].sort((p, q) => String(p.name).length - String(q.name).length || p.id.localeCompare(q.id));
        out.push({ key, eventId: ev.id, eventName: ev.name, eventDate: ev.date, a: x.id, b: y.id, why: nd.why, sentence: nd.sentence,
          question: `Is ${shownName(x)} the same as ${shownName(y)}?`, left: brief(x), right: brief(y) });
      }
    }
  }
  return out;
}
function eventPairCounts(rows) {
  const by = new Map();
  for (const r of rows) {
    if (!by.has(r.eventId)) by.set(r.eventId, { eventId: r.eventId, eventName: r.eventName, eventDate: r.eventDate, count: 0 });
    by.get(r.eventId).count++;
  }
  return [...by.values()];
}
// FIX-58 · pledges whose first installment is dated the event's own day (an
// import before Jonathan's 29 Oct rule), so a dinner pledge read overdue the
// week after the dinner. Proposed only: each installment dated on the event's
// day of the year moves to Dec 31 of its own year, the way an import dates it
// now. A pledge already moved, or whose event falls on Dec 31, is left alone.
const PLEDGE_EVENT_DAY_SQL = `
  SELECT p.id, p.donor_id, ${require("../shared/numbers/giftPerson").PERSON_NAME("d")} AS donor_name, p.amount, p.due_date AS pledge_due, ev.name AS event_name,
         to_char(ev.date, 'YYYY-MM-DD') AS event_day,
         json_agg(json_build_object('id', i.id, 'seq', i.seq, 'due', LEFT(i.due_date::text, 10), 'paid', i.paid_gift_id IS NOT NULL) ORDER BY i.seq) AS inst
    FROM pledges p
    JOIN events ev ON ev.id = p.event_id AND ev.org_id = p.org_id
    JOIN donors d ON d.id = p.donor_id AND d.org_id = p.org_id AND d.deleted_at IS NULL
    JOIN pledge_installments i ON i.pledge_id = p.id AND i.org_id = p.org_id
   WHERE p.org_id = ? AND p.status = 'open' AND to_char(ev.date, 'MM-DD') <> '12-31' AND p.id = ANY(COALESCE(?::text[], ARRAY[p.id]))
   GROUP BY p.id, d.name, d.erased_at, ev.name, ev.date
  HAVING MIN(LEFT(i.due_date::text, 10)) FILTER (WHERE i.seq = 1) = to_char(ev.date, 'YYYY-MM-DD')
   ORDER BY d.name, p.id`;
async function pledgeEventDayRows(orgId, onlyIds = null) {
  const rows = await query(PLEDGE_EVENT_DAY_SQL, [orgId, onlyIds]);
  return rows.map(r => {
    const md = r.event_day.slice(5);
    const moves = (r.inst || []).map(i => ({ id: i.id, seq: i.seq, paid: i.paid, before: i.due, after: i.due && i.due.slice(5) === md ? `${i.due.slice(0, 4)}-12-31` : i.due }));
    const pd = String(r.pledge_due || "").slice(0, 10);
    return { pledgeId: r.id, donorId: r.donor_id, name: r.donor_name, amount: Math.round(parseFloat(r.amount) * 100) / 100, eventName: r.event_name, eventDay: r.event_day,
             pledgeDueBefore: pd, pledgeDueAfter: pd.slice(5) === md ? `${pd.slice(0, 4)}-12-31` : pd, installments: moves };
  });
}

// The counts, computed once. The page, the nightly run and the import hook
// all read this, so a count and the rows it opens cannot disagree.
async function healthCounts(orgId) {
  const people = await livePeople(orgId);
  const [found, addresses, emails, moves, couples, names, eventPairs, pledgeDays, businesses] = await Promise.all([
    pairsAndFamilies(orgId, people), addressRows(orgId, people), emailRows(orgId, people),
    query("SELECT COUNT(*)::int AS n FROM ncoa_moves WHERE org_id=? AND status='pending'", [orgId]),
    coupleRows(orgId, people), nameNoteRows(orgId, people), eventPairRows(orgId, people), pledgeEventDayRows(orgId),
    businessRows(orgId, people),
  ]);
  const pairs = found.pairs, groups = DG.groupsOf(pairs, new Map(people.map(d => [d.id, d])));
  const DI = require("../server/dataHealth/integrity");   // INTEGRITY-1
  const [sharedEmails, identicalGifts] = await Promise.all([DI.sharedEmailRows(query, orgId), DI.identicalGiftRows(require("../db").querySetwise, orgId)]);   // FIX-126
  const [{ n: ncoaFiles } = { n: 0 }] = await query("SELECT COUNT(*)::int AS n FROM ncoa_batches WHERE org_id=?", [orgId]);
  return {
    people: people.length,
    duplicates: groups.length, duplicatesByConfidence: DG.byConfidence(groups),   // HONEST-16: groups, not pairs
    addressesToTidy: addresses.tidy.length,
    addressesUnreadable: addresses.unreadable.length,
    moved: moves[0].n,
    hasNcoaFile: ncoaFiles > 0,
    emails: emails.length,
    unreachable: unreachableRows(people).length,
    couples: couples.length,
    families: found.families.length,
    // LIST-2: people and their businesses, each person and each organization once
    // (a person proposed with two organizations is one person, not two rows).
    ...businessCounts(businesses),
    namesWithNotes: names.length,
    eventDuplicates: eventPairs.length,
    eventDuplicatesByEvent: eventPairCounts(eventPairs),
    pledgesOnEventDay: pledgeDays.length,
    sharedEmails: sharedEmails.length, identicalGifts: identicalGifts.length,   // INTEGRITY-1
    _pairs: pairs, _people: people, _couples: couples, _names: names, _eventPairs: eventPairs,
  };
}
const publicCounts = c => { const { _pairs, _people, _couples, _names, _eventPairs, ...rest } = c; return rest; };
// FIX-60 · A LINE'S EXAMPLES ARE THE ORG'S OWN ROWS. The sentence on a line
// quotes up to two names from the rows that line opens, as they are written on
// file, or quotes none. Never a name typed into the copy: a made-up example
// reads as a person this org doesn't have (and a real one is someone else's).
// Kept off the stored counts: a run row holds numbers, not names.
function healthExamples(c) {
  const eventPairs = {};
  for (const p of c._eventPairs) if (!eventPairs[p.eventId]) eventPairs[p.eventId] = [p.left.name, p.right.name];
  return {
    couples: c._couples.slice(0, 2).map(r => r.name),
    namesWithNotes: c._names.slice(0, 2).map(r => r.before),
    eventPairs,
  };
}

// After an import, once a night, or by hand. Stores the counts as they stood
// and how many possible duplicates involve people the import created.
// HOTFIX-RHYTHM: the import's pairs, and the Home notice counted with today's rule.
const { importPairs, noticeCount } = require("../server/dataHealth/noticeCount")({ query, livePeople: (...a) => livePeople(...a), pairsAndFamilies: (...a) => pairsAndFamilies(...a) });
async function runDataHealth(orgId, { trigger, importId = null, actorId = "system:data-health", actorName = "Steward (data health)" }) {
  // SAFE-EDIT-1 item 4: the words a run may name are one list (server/dataHealth/triggers.js), the constraint's own
  if (!require("../server/dataHealth/triggers").isTrigger(trigger)) throw new Error(`data health: "${trigger}" is not a trigger (server/dataHealth/triggers.js)`);
  const c = await healthCounts(orgId);
  const fresh = importId ? await importPairs(orgId, importId, c._people, c._pairs) : 0;
  const id = newId("dhr");
  await run(`INSERT INTO data_health_runs (id, org_id, trigger, import_id, counts, new_duplicates, created_by, created_by_name)
             VALUES (?,?,?,?,?::jsonb,?,?,?)`,
    [id, orgId, trigger, importId, JSON.stringify(publicCounts(c)), fresh, actorId, actorName]);
  // WIRE-1: new duplicates from an import are a job for an admin, not a count
  // nobody opens. One task per run (the open-task check stops a repeat).
  let taskId = null;
  // FIX-59: this run can be the background re-check after an import, racing
  // an Undo pressed straight away. Undo holds this lock while it reverses the
  // run (and removes this task); under it, a reversed run gets no task, so a
  // task can never outlive its import.
  if (importId && fresh > 0 && openAdminTask) {
    taskId = await withAdvisoryLock(`import-undo:${orgId}:${importId}`, async () => {
      const [imp] = await query("SELECT reversed_at FROM imports WHERE id=? AND org_id=?", [importId, orgId]);
      if (imp && imp.reversed_at) return null;
      return openAdminTask(orgId, {
        title: `Review ${fresh} possible duplicate${fresh === 1 ? "" : "s"} from the import in Data health`,
        actorId: `system:data-health/import/${importId}`, actorName,
      });
    }).catch(e => { console.error("[data-health] duplicates task:", e.message); return null; });
  }
  return { id, counts: publicCounts(c), newDuplicates: fresh, taskId };
}
const JOBS = require("../server/jobs/jobQueue"), { afterCommit } = require("../server/db/query");
const RECHECK_MS = 500, RECHECK = "dataHealthRecheck";
// Called by every import path once its run is recorded. Never blocks the
// import and never fails it: a health count is a read.
function afterImport(orgId, importId) {
  // MAIL-1: any import path, present or future, can be the first donor file.
  require("../server/mail/onboarded").stampOnboardedFromImport(query, orgId, importId)
    .catch(e => console.error("[mail-1] onboarded stamp:", e.message));
  // ONBOARD-3: a new org's first donor file makes "Does this match your old system?" due.
  require("../server/onboard/totals").markDue(query, orgId, importId)
    .catch(e => console.error("[onboard3] totals due:", e.message));
  // FIX-305: a job of its own, so what she does next never takes this import's check away.
  return afterCommit(`${RECHECK}:import:${importId}`, () => JOBS.enqueue({ name: RECHECK, orgId, key: `${RECHECK}:${orgId}:import:${importId}`, payload: { trigger: "import", importId }, priority: JOBS.PRIORITY.PERSON }));
}
// FIX-59 · DATA HEALTH IS CURRENT. After an import, its undo, a merge, a
// merge's undo and a bulk delete, the checks run again in the background and
// the page says when ("Checked 5:24 PM, after your import"). Calls close
// together are one run: a bulk merge of forty pairs checks once.
// FIX-305: it is a job on the queue, one waiting for each organization, so every web server knows one is coming (the page waits
// for the re-check's own answer, GET /changes/marks) and the check's own work is the background server's.
JOBS.handle(RECHECK, (p, job) => runDataHealth(job.org_id, { trigger: p.trigger, importId: p.importId || null }));
// Resolves once it is on the queue, never with an error: what she did is done. So wait for it before answering her.
async function recheckSoon(orgId, trigger) {
  if (!orgId) return;
  if (!require("../server/dataHealth/triggers").isTrigger(trigger)) return console.error(`[data-health] recheck: "${trigger}" is not a trigger`);
  const key = `${RECHECK}:${orgId}`;
  // After the commit, so a check never reads what isn't saved yet and its row holds nobody up.
  await afterCommit(key, async () => {
    for (let i = 0; i < 3; i++) {
      if (await JOBS.enqueue({ name: RECHECK, orgId, key, payload: { trigger }, runAfterMs: RECHECK_MS, priority: JOBS.PRIORITY.PERSON })) return;
      // One is waiting: it becomes this one, and waits again. Nothing to write when it has just started: then a new one goes in.
      if ((await query(`UPDATE job_queue SET run_after = NOW() + (?::int * INTERVAL '1 millisecond'), payload = ?::jsonb WHERE key = ? AND status = 'waiting' RETURNING id`, [RECHECK_MS, JSON.stringify({ trigger }), key])).length) return;
    }
  });
}
async function runDataHealthNightly() {
  // SCALE-5: live orgs only (server/orgs/liveOrgs.js).
  const orgs = await query(`SELECT DISTINCT org_id FROM donors WHERE deleted_at IS NULL AND org_id = ANY(?::text[])`, [await require("../server/orgs/liveOrgs").liveOrgIds(query)]);
  for (const { org_id } of orgs) {
    try { await runDataHealth(org_id, { trigger: "nightly" }); }
    catch (e) { console.error("[data-health] nightly", org_id, e.message); }
  }
  return `checked ${orgs.length} orgs`;
}
if (!backgroundTicksDisabled()) {
  // SCALE-1: a queue job (jobQueue.js), so one replica runs it, not each.
  require("../server/jobs/jobQueue").define("runDataHealthNightly", { everyMs: 24 * 60 * 60 * 1000, firstMs: 15 * 60 * 1000, long: true,   // SCALE-4: long
    run: () => recordTick("runDataHealthNightly", runDataHealthNightly) });
}

app.get("/data-health", requireAuth, wrap(async (req, res) => {
  const c = await healthCounts(req.user.orgId);
  const [last] = await query("SELECT trigger, created_at FROM data_health_runs WHERE org_id=? ORDER BY created_at DESC LIMIT 1", [req.user.orgId]);
  const [org] = await query("SELECT id, org_kind FROM orgs WHERE id=?", [req.user.orgId]);
  res.json({ counts: publicCounts(c), examples: healthExamples(c), lastRun: last || null, demo: require("../server/auth/twoFactor").isDemoOrg(org),
    ncoaNote: "Steward does not run the change-of-address check itself yet. The file it prepares works with any USPS-licensed NCOA provider." });
}));
app.post("/data-health/run", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const me = await who(req);
  res.status(201).json(await runDataHealth(req.user.orgId, { trigger: "manual", actorId: me.id, actorName: me.name }));
}));

// ── The one quiet item on Home ──────────────────────────────────────────────
const NOTICE_THRESHOLD = 10;
app.get("/data-health/notice", requireAuth, wrap(async (req, res) => {
  const [r] = await query(
    `SELECT r.id, r.import_id, r.new_duplicates, r.created_at, i.name AS import_name
       FROM data_health_runs r LEFT JOIN imports i ON i.id = r.import_id AND i.org_id = r.org_id
      WHERE r.org_id=? AND r.trigger='import' AND r.dismissed_at IS NULL AND r.created_at > NOW() - INTERVAL '14 days'
      ORDER BY r.created_at DESC LIMIT 1`, [req.user.orgId]);
  if (!r || r.new_duplicates <= NOTICE_THRESHOLD) return res.json({ notice: null });
  const n = await noticeCount(req.user.orgId, r);
  if (n <= NOTICE_THRESHOLD) return res.json({ notice: null });
  res.json({ notice: { id: r.id, count: n,
    sentence: `Your last import${r.import_name ? `, ${r.import_name},` : ""} left ${n} possible duplicates.`,
    step: "Review them in Data health" } });
}));
app.post("/data-health/notice/:id/dismiss", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const r = await run("UPDATE data_health_runs SET dismissed_at=NOW() WHERE id=? AND org_id=? AND dismissed_at IS NULL", [req.params.id, req.user.orgId]);
  if (!r.changes) return res.status(404).json({ error: "Not found" });
  res.json({ ok: true });
}));

// SWEEP-2: review lists page. 50 by default, 500 at most in one answer.
function pageOf(req) {
  const n = Number.parseInt(req.query.limit, 10), o = Number.parseInt(req.query.offset, 10);
  return { limit: Number.isFinite(n) && n > 0 ? Math.min(n, 500) : 50, offset: Number.isFinite(o) && o > 0 ? o : 0 };
}
// ── Duplicates ─────────────────────────────────────────────────────────────
app.get("/data-health/duplicates", requireAuth, wrap(async (req, res) => {
  const people = await livePeople(req.user.orgId);
  const pairs = await duplicatePairs(req.user.orgId, people);
  const byId = new Map(people.map(d => [d.id, d]));
  // AGENT-2: a pair somebody PROPOSED (the Agent, on an instruction) comes
  // first, saying who proposed it and why. It is still a person who merges.
  const proposed = await query(`SELECT a, b, reason, created_by_name FROM merge_proposals WHERE org_id=? ORDER BY created_at DESC`, [req.user.orgId]);
  const key = (x, y) => [x, y].sort().join("|");
  const seen = new Map(pairs.map(p => [key(p.a, p.b), p]));
  const top = proposed.filter(m => byId.has(m.a) && byId.has(m.b)).map(m => ({
    ...(seen.get(key(m.a, m.b)) || { a: m.a, b: m.b, reasons: [] }),
    proposed: { by: m.created_by_name || "Somebody", reason: m.reason || null } }));
  const topKeys = new Set(top.map(p => key(p.a, p.b)));
  const all = [...top, ...pairs.filter(p => !topKeys.has(key(p.a, p.b)))];
  // SWEEP-2: a page at a time (?limit=&offset=), with the total for the heading
  const { limit, offset } = pageOf(req);
  const groups = DG.groupsOf(all.map(p => ({ ...p, key: p.key || key(p.a, p.b) })), byId);   // what the panel lists; the pairs stay for Atlas and the API
  res.json({ total: all.length, offset, groupTotal: groups.length,
    groups: groups.slice(offset, offset + limit).map(g => ({ ...g, pairs: g.pairs.map(p => ({ a: p.a, b: p.b })), people: DG.keepFirst(g.ids.map(id => byId.get(id))).map(brief) })),
    pairs: all.slice(offset, offset + limit).map(p => ({ ...p, left: brief(byId.get(p.a)), right: brief(byId.get(p.b)) })) });
}));
// AGENT-2: propose that two people are one. Nothing merges here: the pair
// joins the duplicate queue above, and a person commits it with Merge.
app.post("/data-health/proposals", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const { a, b } = req.body || {};
  if (!a || !b || a === b) return res.status(400).json({ error: "Two different people are needed." });
  const own = await query("SELECT id, name FROM donors WHERE org_id=? AND id = ANY(?) AND deleted_at IS NULL", [req.user.orgId, [String(a), String(b)]]);
  if (own.length !== 2) return res.status(404).json({ error: "Donor not found" });
  const [x, y] = [String(a), String(b)].sort();
  const me = await who(req);
  const id = newId("mp");
  const ins = await query(`INSERT INTO merge_proposals (id, org_id, a, b, reason, created_by, created_by_name) VALUES (?,?,?,?,?,?,?)
                           ON CONFLICT (org_id, a, b) DO NOTHING RETURNING id`,
    [id, req.user.orgId, x, y, String(req.body.reason || "").slice(0, 300) || null, me.id, me.name]);
  res.status(ins.length ? 201 : 200).json({ id: ins.length ? id : null, already: !ins.length,
    sentence: `${own[0].name} and ${own[1].name} are at the top of the duplicate queue in Data health. Nothing is merged until somebody presses Merge there.` });
}));
app.post("/data-health/pairs/dismiss", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const { a, b } = req.body || {};
  if (!a || !b || a === b) return res.status(400).json({ error: "Two different people are needed." });
  const own = await query("SELECT id FROM donors WHERE org_id=? AND id = ANY(?)", [req.user.orgId, [a, b]]);
  if (own.length !== 2) return res.status(404).json({ error: "Donor not found" });
  const me = await who(req);
  await run(`INSERT INTO data_health_dismissals (id, org_id, kind, key, created_by, created_by_name) VALUES (?,?,?,?,?,?)
             ON CONFLICT (org_id, kind, key) DO NOTHING`,
    [newId("dhd"), req.user.orgId, "pair", DH.pairKey(a, b), me.id, me.name]);
  // FIX-75 item 1: said while both records hold the same gift, the answer covers the gift too (shared/numbers/sameThanks.js).
  const ST = require("../shared/numbers/sameThanks");
  const [both] = await query(`SELECT ${ST.SAME_GIFT_ON_BOTH("a", "b")} AS yes FROM donors a, donors b WHERE a.org_id=? AND a.id=? AND b.org_id=a.org_id AND b.id=?`, [req.user.orgId, String(a), String(b)]);
  if (both && both.yes) await run(`INSERT INTO data_health_dismissals (id, org_id, kind, key, created_by, created_by_name) VALUES (?,?,?,?,?,?)
             ON CONFLICT (org_id, kind, key) DO NOTHING`, [newId("dhd"), req.user.orgId, "pair_gift", DH.pairKey(a, b), me.id, me.name]);
  res.status(201).json({ ok: true, key: DH.pairKey(a, b) });
}));

// What a merge would move, per table, so the side-by-side screen can say it.
async function movingCounts(orgId, personId) {
  return MOVES.countRefs(query, orgId, personId, MERGE_REFS, refMatch);   // SPEED-2: one statement, not one per table
}
app.get("/data-health/pair", requireAuth, wrap(async (req, res) => {
  const { result: body, trips } = await require("../db").countRoundTrips(() => pairBody(req));
  if (trips != null) res.set("X-Steward-Round-Trips", String(trips));
  if (body.status) return res.status(body.status).json(body.json);
  res.json(body);
}));
async function pairBody(req) {
  const { a, b } = req.query;
  // ATLAS-24 item 5: a record is never compared with itself.
  if (!a || !b || String(a) === String(b)) return { status: 400, json: { error: "Choose two different people.", sentence: "Choose two different people." } };
  const { rows, extra, households: homes } = await TRASH.compared(query, req.user.orgId, [String(a), String(b)], async () => (await who(req)).admin);   // FIX-137
  const A = rows.find(d => d.id === a), B = rows.find(d => d.id === b);
  if (!A || !B) return { status: 404, json: { error: "Donor not found" } };
  // The default kept record: the one with more gifts, then the older one.
  // FLOWS-4 (W-1109-Donors-44X): a merge started from a record (More → Merge
  // with… on its profile) keeps that record; the swap link is still there.
  const keep = req.query.keep ? String(req.query.keep) : null;
  const keepA = keep === A.id ? true : keep === B.id ? false : Number(A.gift_count || 0) !== Number(B.gift_count || 0)
    ? Number(A.gift_count || 0) > Number(B.gift_count || 0)
    : new Date(A.created_at) <= new Date(B.created_at);
  const kept = keepA ? A : B, other = keepA ? B : A;
  // SPEED-2: the reads leave together (FLOWS-6: the owners by name, server/dataHealth/pairOwners.js)
  const [households, judged, movingA, movingB, users, now, shared] = await Promise.all([
    query("SELECT id, name FROM households WHERE org_id=? AND id = ANY(?)", [req.user.orgId, [A.household_id, B.household_id].filter(Boolean)]).catch(() => []),
    judge(A, B), movingCounts(req.user.orgId, A.id), movingCounts(req.user.orgId, B.id),
    require("../server/dataHealth/pairOwners").ownersByName(query, req.user.orgId, [A.assigned_to, B.assigned_to]), require("../shared/numbers/donorTotals").totalsNow(query, req.user.orgId, [A.id, B.id]),
    who(req).then(by => MG.pairs(query, req.user.orgId, kept.id, other.id, { by, keptId: kept.id }))]);   // ATLAS-24 item 5, FIX-63 item 4
  for (const d of [A, B]) Object.assign(d, { total_giving: now.get(d.id).cents / 100, gift_count: now.get(d.id).n });   // FIX-236: worked out now, so this screen promises what the merge will do
  return {
    keptId: kept.id, otherId: other.id,
    records: { [A.id]: { ...A, shown: shownName(A) }, [B.id]: { ...B, shown: shownName(B) } },
    fields: DH.MERGE_FIELDS.map(([key, label]) => ({ key, label })),
    // ADDRESS-1: every field starts on the kept record's value, and on the
    // other record's if she keeps that one instead (choicesFor, by kept id).
    choices: DH.keptFirstChoices(kept, other),
    choicesFor: { [kept.id]: DH.keptFirstChoices(kept, other), [other.id]: DH.keptFirstChoices(other, kept) },
    households: Object.fromEntries([...homes, ...households].map(h => [h.id, h.name])),
    users,
    reasons: judged ? judged.reasons : [], confidence: judged ? judged.confidence : null,
    crossHousehold: !!A.household_id && !!B.household_id && A.household_id !== B.household_id,
    moving: { [A.id]: { ...movingA, ...extra[A.id] }, [B.id]: { ...movingB, ...extra[B.id] } },
    lifetimeCents: { [A.id]: cents(A.total_giving), [B.id]: cents(B.total_giving) },
    // ATLAS-24 item 5: the gifts both records hold (one amount on one day), and Lifetime if each is one gift entered twice.
    sameGifts: shared,
    ifOneCents: shared.length ? SAME.ifOneCents(cents(A.total_giving) + cents(B.total_giving), shared) : null,
    undoDays: UNDO_DAYS,
  };
}

class MergeRefused extends Error { constructor(sentence) { super(sentence); this.sentence = sentence; } }
let donorColsCache = null;
async function donorCols() {
  if (!donorColsCache) {
    const rows = await query(`SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name='donors' AND column_name <> 'id' ORDER BY ordinal_position`);
    donorColsCache = rows.map(r => r.column_name);
  }
  return donorColsCache;
}
// One person's gift cents, or several people's at once (SPEED-2: one statement for both).
const giftCentsTx = async (client, orgId, id) => {
  const ids = Array.isArray(id) ? id : [id];
  const rows = await queryTx(client, "SELECT donor_id, COALESCE(SUM(round(amount*100)),0)::bigint AS c FROM gifts WHERE org_id=? AND donor_id = ANY(?) GROUP BY donor_id", [orgId, ids]);
  const of = x => Number((rows.find(r => r.donor_id === x) || { c: 0 }).c);
  return Array.isArray(id) ? ids.map(of) : of(id);
};

// THE MERGE. One transaction: snapshot both people, set aside the rows that
// would point a person at themselves, move every row in MERGE_REFS (setting
// aside a twin the kept person already has), write the chosen values onto the
// kept record, soft-delete the merged one, check the money foots to the cent,
// and record all of it so undo can put it back.
async function mergePeople(orgId, keptId, mergedId, { choices = null, me, confidence = null, reasons = null, bulk = false, oneGift = null, unseen = false, fromTrash = false }) {   // fromTrash: FIX-137, only the Merge screen, and only an admin
  if (!keptId || !mergedId || keptId === mergedId) throw new MergeRefused("Choose two different people.");
  const merged = await mergeInTx(orgId, keptId, mergedId, { choices, me, confidence, reasons, bulk, oneGift, unseen, fromTrash: fromTrash && me.admin === true, since: await require("./crm").reportHooks.thanksSince(orgId) });
  await recheckSoon(orgId, "merge");   // FIX-59
  return merged;
}
function mergeInTx(orgId, keptId, mergedId, { choices, me, confidence, reasons, bulk, oneGift, unseen, fromTrash, since }) {
  return withAdvisoryLock(`merge:${orgId}`, () => againIfStuck(() => withTransaction(async (raw) => {   // FIX-249
    const client = require("../db").countedClient(raw);   // SPEED-2: TEST_MODE counts each statement; prod: the same client
    const { kept: keptJ, merged: mergedJ, back } = await TRASH.lockPair(require("../db"), client, { orgId, keptId, mergedId, fromTrash });   // FIX-137
    if (!keptJ || !mergedJ) { const e = new MergeRefused("One of these people is no longer on file."); e.status = 404; throw e; }
    const [keptCentsBefore, mergedCentsBefore] = await giftCentsTx(client, orgId, [keptId, mergedId]);   // SPEED-2: one statement for both
    // FIX-236: each one's Lifetime and gift count worked out now, not read off the record.
    const now = await require("../shared/numbers/donorTotals").totalsNow((s, a) => queryTx(client, s, a), orgId, [keptId, mergedId]);
    const was = { cents: keptCentsBefore, life: now.get(keptId).cents, n: now.get(keptId).n }, wasOther = { cents: mergedCentsBefore, life: now.get(mergedId).cents, n: now.get(mergedId).n };
    // IMPORT-14 item 5: the dialog's Lifetime is the profile's: what donors.total_giving holds (donorSummary.js,
    // shared/numbers/lifetime.js's rule, scheduled gifts out per TRUTH-6), the figure the merge preview showed.
    // The raw row sums above stay the footing check: every row moves, scheduled or not. The fleet read
    // "Lifetime giving is now $1,055.25" off the raw sums, each donor's two scheduled December gifts in it.
    const moved = [], setAside = [];
    const pick = choices && typeof choices === "object" ? { ...DH.defaultChoices(keptJ, mergedJ), ...choices } : DH.defaultChoices(keptJ, mergedJ);
    for (const k of Object.keys(pick)) if (pick[k] !== "kept" && pick[k] !== "other") pick[k] = "kept";

    // 0. FIX-63 item 4: the copies she said are one gift, taken off (and kept on the merge for its Undo) before anything moves.
    const taken = await MG.takeCopies(client, { orgId, keptId, mergedId, answers: oneGift, unseen, by: me, Refused: MergeRefused });

    // 1. Rows that would make a person related to, or soft-credited on,
    //    themselves. Set aside whole, before anything moves.
    const selfRel = await queryTx(client,
      `SELECT to_jsonb(r.*) AS j FROM donor_relationships r WHERE org_id=? AND ((donor_id_a=? AND donor_id_b=?) OR (donor_id_a=? AND donor_id_b=?))`,
      [orgId, keptId, mergedId, mergedId, keptId]);
    const selfCredit = await queryTx(client,
      `SELECT to_jsonb(sc.*) AS j FROM gift_soft_credits sc JOIN gifts g ON g.id = sc.gift_id
        WHERE sc.org_id=? AND ((sc.donor_id=? AND g.donor_id=?) OR (sc.donor_id=? AND g.donor_id=?))`,
      [orgId, mergedId, keptId, keptId, mergedId]);
    for (const r of selfRel) { await runTx(client, "DELETE FROM donor_relationships WHERE id=? AND org_id=?", [r.j.id, orgId]); setAside.push({ table: "donor_relationships", why: "would relate the person to themselves", row: r.j }); }
    for (const r of selfCredit) { await runTx(client, "DELETE FROM gift_soft_credits WHERE id=? AND org_id=?", [r.j.id, orgId]); setAside.push({ table: "gift_soft_credits", why: "would soft-credit the person on their own gift", row: r.j }); }
    // CONNECT-1: an Introduced by or Guest of link the kept person already has is set aside, never doubled.
    setAside.push(...await require("../server/dataHealth/mergeConnections").setAsideTwins(client, { orgId, keptId, mergedId, queryTx, runTx }));

    // 2. Every pointer. SPEED-2: every table's rows read in one statement and
    //    the columns no unique key covers moved in one more
    //    (server/donors/mergeMoves.js); a keyed column whose key objects is
    //    done row by row, and the merged person's twin is set aside.
    const first = await MG.merging(client, { orgId, keptId, mergedId });   // FIX-93: a membership the other record went on with is one membership
    const mv = await MOVES.moveRefs(client, { orgId, keptId, mergedId, refs: MERGE_REFS, refMatch, keyCols: KEY_COLS,
      refuse: t => new MergeRefused(REFUSE_WORDS[t] || `Both people have a record in ${t} that only one person may hold.`) });
    moved.push(...mv.moved); setAside.push(...mv.setAside);

    // 3. The kept record's values. Chosen fields, both emails and phones kept,
    //    system ids filled where empty, every restriction OR'd, tags, person
    //    types, old-system ids and custom fields united.
    const other = mergedJ, kept = keptJ;
    const { vals, leftovers } = DH.resolveMergedValues(kept, other, pick);
    for (const f of FILL_IF_EMPTY) if (isEmpty(kept[f]) && !isEmpty(other[f])) vals[f] = other[f];
    Object.assign(vals, MARKS.carry(kept, other, vals));   // FIX-137
    if (other.email_unreachable && vals.email && String(vals.email).toLowerCase() === String(other.email || "").toLowerCase()) {
      vals.email_unreachable = true; vals.email_unreachable_at = other.email_unreachable_at; vals.email_unreachable_reason = other.email_unreachable_reason;
    }
    const addrFrom = pick.address === "other" ? other : kept;
    vals.address_unmailable = !!addrFrom.address_unmailable;
    vals.address_unmailable_reason = addrFrom.address_unmailable_reason || null;
    vals.address_unmailable_at = addrFrom.address_unmailable_at || null;
    if (pick.assigned_to === "other") vals.assigned_to_name = other.assigned_to_name || null;
    const firsts = [kept.first_gift_date, other.first_gift_date].filter(Boolean).sort();
    if (firsts.length) vals.first_gift_date = firsts[0];
    const arr = v => { const p = parseJson(v, []); return Array.isArray(p) ? p : []; };
    vals.tags = JSON.stringify([...new Set([...arr(kept.tags), ...arr(other.tags)])]);
    const types = [...new Set([...arr(kept.person_types), ...arr(other.person_types)])];
    vals.person_types = JSON.stringify(types.length > 1 ? types.filter(t => t !== "other") : types);
    const obj = v => { const p = parseJson(v, null); return p && typeof p === "object" ? p : null; };
    const kx = obj(kept.external_donor_ids), ox = obj(other.external_donor_ids);
    if (kx || ox) vals.external_donor_ids = JSON.stringify(Array.isArray(kx) || Array.isArray(ox) ? [...new Set([...(kx || []), ...(ox || [])])] : { ...(ox || {}), ...(kx || {}) });
    const kcf = obj(kept.custom_fields) || {}, ocf = obj(other.custom_fields) || {};
    vals.custom_fields = JSON.stringify({ ...ocf, ...kcf });
    const mergeId = newId("dm");
    await require("../server/core/importPeople").merged((q, a) => queryTx(client, q, a), orgId, mergeId, keptId, other);   // FIX-95: what the other record held outlives an import's undo
    // The merged record lets go of anything unique first (an EIN), then is
    // soft-deleted; the kept record takes the values.
    await runTx(client, "UPDATE donors SET funder_ein=NULL, deleted_at=NOW() WHERE id=? AND org_id=?", [mergedId, orgId]);
    const jsonCols = new Set(["tags", "person_types", "external_donor_ids", "custom_fields"]);
    const sets = Object.keys(vals).map(k => jsonCols.has(k) && k !== "tags" ? `${k}=?::jsonb` : `${k}=?`);
    await runTx(client, `UPDATE donors SET ${sets.join(", ")}, updated_at=NOW() WHERE id=? AND org_id=?`, [...Object.values(vals), keptId, orgId]);

    // 4. The money foots, to the cent, or nothing happened.
    const keptCentsAfter = await giftCentsTx(client, orgId, keptId);
    if (keptCentsAfter !== was.cents + wasOther.cents - taken.cents) {
      throw new Error(`merge did not foot: ${was.cents} + ${wasOther.cents} - ${taken.cents} != ${keptCentsAfter}`);
    }
    // NUMBERS-2: an imported total on either person is folded into one, so the
    // merged Lifetime is exactly the two Lifetimes added up. The covered days
    // end on the earlier of the two; the imported total is both Lifetimes less
    // the gifts now on file after that day (which the recompute adds back).
    // FIX-236: which gifts those are is asked by the recompute's own rule (AFTER_IMPORT), with the new covered day already saved, and the
    // import that stated the old total: without it, an undated gift from that file leaves Lifetime when somebody gives it its day (FEEL-1).
    if (kept.imported_total != null || other.imported_total != null) {
      const throughs = [kept, other].filter(x => x.imported_total != null && x.imported_through).map(x => String(x.imported_through).slice(0, 10)).sort();
      const through = throughs[0] || null;
      await runTx(client, "UPDATE donors SET imported_through=?, imported_import_id=? WHERE id=? AND org_id=?", [through, (kept.imported_total != null ? kept : other).imported_import_id || null, keptId, orgId]);
      const [aft] = (await queryTx(client,
        // NUMBERS-5: the recompute adds back only money rows (LIFETIME), so the
        // fold takes off only money rows; a credit row was never in a Lifetime.
        `SELECT ${NMONEY.MONEY_SUM("g")}::text AS t, (COUNT(*) FILTER (WHERE ${NMONEY.GIFT("g")}))::int AS n FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
          WHERE g.org_id = $1 AND g.donor_id = $2 AND ${require("../shared/numbers/lifetime").AFTER_IMPORT("g", "d")}`, [orgId, keptId]));
      const firsts = [kept.imported_first_gift_date, other.imported_first_gift_date].filter(Boolean).sort();
      const lasts = [kept, other].filter(x => x.imported_last_gift_date).sort((a, b) => (a.imported_last_gift_date < b.imported_last_gift_date ? 1 : -1));
      const srcs = [...new Set([kept, other].filter(x => x.imported_total != null).map(x => x.imported_source || "your old system"))];
      const n = was.n + wasOther.n - taken.lifeCount - (aft ? aft.n : 0);
      await runTx(client,
        `UPDATE donors SET imported_total = $3, imported_gift_count = $4, imported_first_gift_date = $5, imported_last_gift_date = $6,
                imported_last_gift_amount = $7, imported_through = $8, imported_source = $9,
                imported_on = COALESCE(imported_on, $10) WHERE id = $1 AND org_id = $2`,
        [keptId, orgId, (was.life + wasOther.life - taken.lifeCents - cents(aft ? aft.t : 0)) / 100, n > 0 ? n : null,
         firsts[0] || null, lasts[0] ? lasts[0].imported_last_gift_date : null, lasts[0] ? lasts[0].imported_last_gift_amount : null,
         through, srcs.join(" and "), other.imported_on || null]);
    }
    // NUMBERS-1: the kept person's summary by the one statement (donorSummary.js).
    await require("../shared/numbers/donorTotals").recomputeStoredTotals((s, a) => runTx(client, s, a), orgId, [keptId]);   // NUMBERS-6

    const [lifeAfter] = await queryTx(client, "SELECT total_giving FROM donors WHERE id=? AND org_id=?", [keptId, orgId]);
    const keptLifetimeAfter = cents(lifeAfter && lifeAfter.total_giving);
    // FIX-236: the two Lifetimes added up, less each copy taken off, or nothing happened.
    if (keptLifetimeAfter !== was.life + wasOther.life - taken.lifeCents) throw new Error(`merge changed Lifetime: ${was.life} + ${wasOther.life} - ${taken.lifeCents} != ${keptLifetimeAfter}`);
    const after = await MG.merged(client, { orgId, keptId, since }), parts = { undo: { ...first.undo, ...after.undo }, words: [...first.words, ...after.words] };   // FIX-63 item 4: each product's part (one thank-you per person)

    // 5. One line on the kept person's timeline, and the record undo reads.
    const movedCount = moved.reduce((n, m) => n + (m.ids ? m.ids.length : m.keys.length), 0);
    const today = orgToday(await orgTz(orgId));   // ORG_TZ_SEAM_OK
    const noteId = newId("int");
    const leftWords = leftovers.length ? ` Also on file for them: ${leftovers.join(", ")}.` : "";
    await runTx(client, "INSERT INTO interactions (id,org_id,donor_id,type,note,date,created_by,logged_by_name) VALUES (?,?,?,?,?,?,?,?)",
      [noteId, orgId, keptId, "note",
       `Merged "${other.name}"${other.email ? ` <${other.email}>` : ""} into this record: ${movedCount} linked row${movedCount === 1 ? "" : "s"} moved${setAside.length ? `, ${setAside.length} set aside because this record already had them` : ""}. Lifetime giving ${dollars(keptLifetimeAfter)}.${leftWords} The merge can be undone for ${UNDO_DAYS} days from Data health.`,
       today, me.id, me.name]);
    await runTx(client,
      `INSERT INTO donor_merges (id, org_id, kept_id, merged_id, kept_name, merged_name, kept_before, merged_before, moved, set_aside,
                                 choices, note_id, confidence, reasons, bulk, created_by, created_by_name, gift_undo, from_trash)
       VALUES (?,?,?,?,?,?,?::jsonb,?::jsonb,?::jsonb,?::jsonb,?::jsonb,?,?,?::jsonb,?,?,?,?::jsonb,?::jsonb)`,
      [mergeId, orgId, keptId, mergedId, kept.name, other.name, JSON.stringify(keptJ), JSON.stringify(mergedJ),
       JSON.stringify(moved), JSON.stringify(setAside), JSON.stringify(pick), noteId, confidence, JSON.stringify(reasons || []), bulk, me.id, me.name,
       taken.removed.length || parts.words.length ? JSON.stringify({ removed: taken.removed, parts: parts.undo }) : null, back && JSON.stringify(back)]);
    await require("../server/core/ownRules").ask("donors", "merged", (q, a) => queryTx(client, q, a), orgId, mergeId, keptId, mergedId);   // FIX-181
    await SIG.signal(keptId, "people.merged", { mergeId, date: today }, me, { orgId, sourceId: mergeId, on: client });
    return { mergeId, keptId, mergedId, ...(back ? { broughtBack: back.id } : {}), giftsRemoved: taken.removed.map(s => s.gift.id), giftWords: taken.words, partWords: parts.words, moved: moved.map(m => ({ table: m.table, column: m.column, rows: m.ids ? m.ids.length : m.keys.length })).filter(m => m.rows),
      setAside: setAside.map(s => ({ table: s.table, why: s.why })),
      lifetime: { keptBeforeCents: was.life, mergedBeforeCents: wasOther.life, keptAfterCents: keptLifetimeAfter, removedCents: taken.lifeCents } };
  })));
}

async function afterMerge(orgId, keptId) {
  try { await markDonorsForGeocoding(orgId, { donorIds: [keptId] }); } catch (e) { console.error("[geocode] mark after merge failed:", e.message); }
  await settleGroups(orgId, [keptId]);
  await require("../server/core/afterDeath").sweep(orgId).catch(e => console.error("[data-health] greetings after a merge:", e.message));   // FIX-302: a merge can carry the mark
}
// FIX-265: one record can meet a group's rule where neither did alone (two $300 lifetimes make $600). It was already so: they are
// marked, and no "joins a group" journey starts at the next hourly look.
async function settleGroups(orgId, ids) {
  try { await require("../server/groups/groups").settle(orgId, ids); } catch (e) { console.error("[data-health] groups after a merge:", e.message); }
}
function sendRefusal(res, e) {
  if (e instanceof MergeRefused) return res.status(e.status || 409).json({ error: "merge_refused", sentence: e.sentence });
  throw e;
}

app.post("/data-health/merge", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const { keptId, mergedId, choices, oneGift } = req.body || {};   // oneGift: the extra copies she said to take off
  const me = await who(req);
  try {
    // SPEED-2: under TEST_MODE the answer says how many statements the merge
    // sent (X-Steward-Round-Trips); the merge budget charges each at prod's round trip.
    const { result: out, trips } = await require("../db").countRoundTrips(async () => {
      const [a, b] = await Promise.all([keptId, mergedId].map(id => query("SELECT * FROM donors WHERE id=? AND org_id=?", [id, req.user.orgId]).then(r => r[0])));
      const judged = a && b ? await judge(a, b) : null;
      const merged = await mergePeople(req.user.orgId, keptId, mergedId, { choices, me, confidence: judged?.confidence || null, reasons: judged?.reasons || null, oneGift: Array.isArray(oneGift) ? oneGift.slice(0, 500) : null, fromTrash: true });
      await afterMerge(req.user.orgId, keptId);
      await TRASH.afterMerge(req.user.orgId, keptId, merged);
      return merged;
    });
    if (trips != null) res.set("X-Steward-Round-Trips", String(trips));
    MG.auditMerge(req.audit, out);
    res.status(201).json(out);
  } catch (e) { sendRefusal(res, e); }
}));

// Bulk: every HIGH pair, never two people from different households (those
// are merged one at a time, by hand), never one person in two pairs at once.
async function bulkCandidates(orgId) {
  const people = await livePeople(orgId);
  const byId = new Map(people.map(d => [d.id, d]));
  const pairs = (await duplicatePairs(orgId, people)).filter(p => p.confidence === "high" && !p.crossHousehold);
  const used = new Set(), out = [];
  for (const p of pairs) {
    if (used.has(p.a) || used.has(p.b)) continue;
    used.add(p.a); used.add(p.b);
    const A = byId.get(p.a), B = byId.get(p.b);
    const keepA = Number(A.gift_count || 0) !== Number(B.gift_count || 0) ? Number(A.gift_count || 0) > Number(B.gift_count || 0) : new Date(A.created_at) <= new Date(B.created_at);
    out.push({ ...p, keptId: keepA ? A.id : B.id, mergedId: keepA ? B.id : A.id, kept: brief(keepA ? A : B), merged: brief(keepA ? B : A),
      lifetimeAfterCents: cents(A.total_giving) + cents(B.total_giving) });
  }
  return out;
}
app.get("/data-health/bulk-preview", requireAuth, wrap(async (req, res) => {
  const all = await bulkCandidates(req.user.orgId);
  // FIX-63 item 4: two records that hold the same gift are a question for her, never merged in a batch.
  const ask = await SAME.pairsWithSameMoney(query, req.user.orgId, all.map(p => [p.keptId, p.mergedId]));
  const pairs = all.filter(p => !ask.has(`${p.keptId}|${p.mergedId}`)), left = all.length - pairs.length;
  res.json({ pairs, sentence: `${pairs.length} high-confidence pair${pairs.length === 1 ? "" : "s"} can be merged together. Pairs from two different households are left for you to merge one at a time.${left ? ` So ${left === 1 ? "is 1 more" : `are ${left} more`} where both records hold what looks like the same gift.` : ""}` });
}));
app.post("/data-health/bulk-merge", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const keys = Array.isArray(req.body?.keys) ? req.body.keys.map(String) : null;
  if (!keys || !keys.length) return res.status(400).json({ error: "Preview first, then confirm the pairs it listed." });
  const me = await who(req);
  // Re-decided now, not trusted from the preview: a pair that is no longer
  // high, or now spans two households, is skipped and named.
  const now = new Map((await bulkCandidates(req.user.orgId)).map(p => [p.key, p]));
  const merged = [], skipped = [], rows = [];
  for (const k of keys) {
    const p = now.get(k);
    if (!p) { skipped.push({ key: k, why: "no longer a high-confidence pair" }); continue; }
    try {
      const out = await mergePeople(req.user.orgId, p.keptId, p.mergedId, { me, confidence: p.confidence, reasons: p.reasons, bulk: true, unseen: true });
      await afterMerge(req.user.orgId, p.keptId);
      merged.push({ key: k, mergeId: out.mergeId, keptId: p.keptId, mergedId: p.mergedId }); rows.push(MG.auditOf(out));
    } catch (e) {
      if (!(e instanceof MergeRefused)) throw e;
      skipped.push({ key: k, why: e.sentence });
    }
  }
  if (req.audit && rows.length) req.audit.perRecord(rows);
  res.status(201).json({ merged, skipped });
}));

// ── Undo ───────────────────────────────────────────────────────────────────
app.get("/data-health/merges", requireAuth, wrap(async (req, res) => {
  const rows = await query(
    `SELECT id, kept_id, merged_id, kept_name, merged_name, confidence, reasons, bulk, created_by_name, created_at, undone_at, undone_by_name
       FROM donor_merges m WHERE org_id=? AND created_at > NOW() - INTERVAL '${UNDO_DAYS} days'
        AND NOT EXISTS (SELECT 1 FROM donors e WHERE e.org_id = m.org_id AND e.id IN (m.kept_id, m.merged_id) AND e.erased_at IS NOT NULL)   -- FIX-241: nothing to undo
      ORDER BY created_at DESC LIMIT 100`, [req.user.orgId]);
  res.json({ merges: rows, undoDays: UNDO_DAYS });
}));
// NODE-36: a Top 100 place the merge set aside comes back at the rank it had,
// and the places from that rank down move one lower (the end of the list, if
// it is shorter now). Any reorder since the merge closes the list up to 1..N
// (server/majorGifts/top100.js writeOrder), so the old rank is usually someone
// else's, and the unique (list_id, rank) key, checked at COMMIT, failed the
// whole Undo and the household split with a 500 (3 Dec). The list's row is
// locked first, as every Top 100 write does.
async function placeBackOnList(client, orgId, row) {
  if (!row || !row.list_id) return row;
  await queryTx(client, "SELECT id FROM portfolio_lists WHERE id=? AND org_id=? FOR UPDATE", [row.list_id, orgId]);
  const [{ n }] = await queryTx(client, "SELECT COUNT(*)::int AS n FROM portfolio_members WHERE org_id=? AND list_id=?", [orgId, row.list_id]);
  const rank = Math.min(Number(row.rank) || n + 1, n + 1);
  await runTx(client, "UPDATE portfolio_members SET rank = rank + 1 WHERE org_id=? AND list_id=? AND rank >= ?", [orgId, row.list_id, rank]);
  return { ...row, rank };
}
// HOUSEHOLD-1 item 5: the Undo's body, inside a caller's transaction, so
// "Split them back into a household" undoes the merge and makes the household
// in one step (server/donors/householdSplit.js). The route below is unchanged.
async function undoMergeIn(client, orgId, mergeId, me, { bothLive = false } = {}) {   // bothLive: FIX-137, the household split needs both on file
      const [m] = await queryTx(client, "SELECT * FROM donor_merges WHERE id=? AND org_id=? FOR UPDATE", [mergeId, orgId]);
      if (!m) { const e = new MergeRefused("That merge isn't on file."); e.status = 404; throw e; }
      if (m.undone_at) throw new MergeRefused("That merge was already undone.");
      if (Date.now() - new Date(m.created_at).getTime() > UNDO_DAYS * 86400000) throw new MergeRefused(`A merge can be undone for ${UNDO_DAYS} days. This one is older.`);
      const both = await queryTx(client, "SELECT id, deleted_at, erased_at FROM donors WHERE org_id=? AND id = ANY(?) ORDER BY id FOR UPDATE", [orgId, [m.kept_id, m.merged_id]]);   // in id order, as every writer (donorSummary.js LOCK_PEOPLE)
      const kept = both.find(d => d.id === m.kept_id), gone = both.find(d => d.id === m.merged_id);
      if ((kept && kept.erased_at) || (gone && gone.erased_at)) throw new MergeRefused("This person was erased, so the merge can't be undone.");   // FIX-241
      if (!kept || kept.deleted_at) throw new MergeRefused(`${m.kept_name} has since been merged or deleted. Undo that first.`);
      if (!gone || !gone.deleted_at) throw new MergeRefused(`${m.merged_name} is already back on file.`);
      const was = await MARKS.copiesToRestore(queryTx, client, orgId, m);   // both exactly as they were, but for a no set since (FIX-137)
      const cols = await donorCols();
      const restore = (snap, id) => runTx(client,
        `UPDATE donors SET (${cols.join(", ")}) = (SELECT ${cols.map(c => "r." + c).join(", ")} FROM jsonb_populate_record(NULL::donors, ?::jsonb) r) WHERE id=? AND org_id=?`,
        [JSON.stringify(snap), id, orgId]);
      await require("../server/core/importPeople").unmerged((q, a) => queryTx(client, q, a), orgId, m.id, m.kept_id);   // FIX-95
      // The kept record first: it may hold a unique value (an EIN) the merged one has to take back.
      await restore(was.kept, m.kept_id);
      await restore(was.merged, m.merged_id);
      // FIX-251: the giving rhythm a later save wrote for the record that was away gives way to the one going back (it is worked out from the gifts)
      if ([...(m.moved || []), ...(m.set_aside || [])].some(x => x.table === "donor_rhythm")) await runTx(client, "DELETE FROM donor_rhythm WHERE org_id=? AND donor_id=?", [orgId, m.merged_id]);
      // Every moved row points back at the person it came from.
      for (const mv of m.moved || []) {
        if (mv.arrays && mv.arrays.length) {
          // An array pointer goes back to the exact array it held, if the row
          // still names the kept person (it was not edited away since).
          for (const a of mv.arrays) {
            await runTx(client, `UPDATE ${mv.table} SET ${mv.column}=?::text[] WHERE org_id=? AND id=? AND ?=ANY(${mv.column})`,
              [a.before, orgId, a.id, m.kept_id]);
          }
        } else if (mv.ids && mv.ids.length) {
          await runTx(client, `UPDATE ${mv.table} SET ${mv.column}=? WHERE org_id=? AND ${mv.column}=? AND id = ANY(?)`, [m.merged_id, orgId, m.kept_id, mv.ids]);
        } else if (mv.keys && mv.keys.length) {
          for (const k of mv.keys) {
            const cols2 = Object.keys(k);
            await runTx(client, `UPDATE ${mv.table} SET ${mv.column}=? WHERE org_id=? AND ${mv.column}=?${cols2.map(c => ` AND ${c}=?`).join("")}`,
              [m.merged_id, orgId, m.kept_id, ...cols2.map(c => k[c])]);
          }
        }
      }
      const letters = await GIFT_ROWS.follow(client, orgId, m);   // FIX-249: and what was written since about the gifts that went back
      // Every row set aside comes back whole.
      // FIX-48: unless what it hung from has gone since. A soft credit set
      // aside on a gift that was then deleted would have gone with that gift
      // (the delete cascades), so it stays gone; re-inserting it broke the
      // foreign key and the whole Undo answered 500.
      // And a soft credit that comes back is sized to its gift as the gift is
      // NOW: a gift cut from $100.10 to $40 after the merge had its credit put
      // back at $100.10, more than the gift (numbers1-foot, 10-run CI).
      const resized = new Set();
      for (const s of m.set_aside || []) {
        await client.query("SAVEPOINT dh_aside");
        try {
          // REDTEAM-2: the table the merge record names (a MERGE_REFS table, or one an older
          // merge set aside), quoted as a name, so it can only ever be a table.
          const tbl = sql.ident(s.table);
          const row = s.table === "portfolio_members" ? await placeBackOnList(client, orgId, s.row) : s.row;
          await runTx(client, sql`INSERT INTO ${tbl} SELECT * FROM jsonb_populate_record(NULL::${tbl}, ${JSON.stringify(row)}::jsonb)`);
          await client.query("RELEASE SAVEPOINT dh_aside");
          if (s.table === "gift_soft_credits" && s.row && s.row.gift_id) resized.add(s.row.gift_id);
        } catch (e) {
          if (e.code !== "23503") throw e;
          await client.query("ROLLBACK TO SAVEPOINT dh_aside");
        }
      }
      for (const giftId of resized)
        for (const sql of require("../server/donors/donorSummary").SOFT_CREDIT_RESIZE) await client.query(sql, [giftId, orgId]);
      if (m.note_id) await runTx(client, "DELETE FROM interactions WHERE id=? AND org_id=?", [m.note_id, orgId]);
      // Gifts given to the kept person since the merge stay with them, and a
      // gift edited, split or refunded since changes what the snapshot says.
      // NUMBERS-1: so both summaries are recomputed by the one statement, which
      // writes only what differs: a person whose gifts did not change comes
      // back exactly as they were (the random test: merge, split, undo; merge,
      // edit a date, undo).
      await MG.putBack(client, orgId, m.gift_undo, me);   // FIX-63 item 4: the copies the merge took off, and each thank-you as it was
      await GIFT_ROWS.stepsOfGone(client, orgId, m);   // FIX-249
      for (const id of [m.kept_id, m.merged_id]) {
        {
          // NUMBERS-1: the whole summary, by the one statement. This set the
          // total, count and date but left the last gift's AMOUNT at the
          // snapshot's, so a refund between the merge and its undo left it wrong.
          await require("../shared/numbers/donorTotals").recomputeStoredTotals((s, a) => runTx(client, s, a), orgId, [id]);   // NUMBERS-6
        }
      }
      await runTx(client, "UPDATE donor_merges SET undone_at=NOW(), undone_by=?, undone_by_name=? WHERE id=? AND org_id=?", [me.id, me.name, m.id, orgId]);
      await require("../server/core/ownRules").ask("donors", "unmerged", (q, a) => queryTx(client, q, a), orgId, m.id, m.kept_id);   // FIX-181
      await SIG.forget(orgId, "people.merged", m.id, { on: client });
      const t = bothLive ? null : await TRASH.putBack(require("../db"), client, orgId, m, me);   // FIX-137: the one who came from the Trash goes back there
      return { undone: true, keptId: m.kept_id, mergedId: m.merged_id, letters, said: was.said, ...t, sentence: TRASH.undoSentence(t, was.marks) };
}
app.post("/data-health/merges/:id/undo", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const me = await who(req);
  try {
    const { letters, ...out } = await require("../server/core/afterDeath").around(orgId, () => withAdvisoryLock(`merge:${orgId}`, () => againIfStuck(() => withTransaction(client => undoMergeIn(client, orgId, req.params.id, me)))));   // FIX-302, FIX-249
    await GIFT_ROWS.lettersAgain(orgId, letters);
    // No geocode re-mark: both records came back with the coordinates and
    // geocode state they had, which belong to the addresses they came back with.
    await TRASH.afterUndo(orgId, out);
    await settleGroups(orgId, [out.keptId, out.mergedId]);
    if (req.audit) { req.audit.entity("donor", out.keptId); req.audit.summary(TRASH.undoWords(out)); req.audit.after({ merged_id: out.mergedId, merge_id: req.params.id }); }
    await recheckSoon(orgId, "merge_undo");   // FIX-59
    res.json(out);
  } catch (e) { sendRefusal(res, e); }
}));

// ── Addresses ──────────────────────────────────────────────────────────────
app.get("/data-health/addresses", requireAuth, wrap(async (req, res) => {
  res.json(await addressRows(req.user.orgId, await livePeople(req.user.orgId)));
}));
app.post("/data-health/addresses/apply", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const ids = Array.isArray(req.body?.donorIds) ? [...new Set(req.body.donorIds.map(String))].slice(0, 5000) : [];
  if (!ids.length) return res.status(400).json({ error: "Choose at least one address." });
  const me = await who(req);
  const orgId = req.user.orgId;
  // Re-decided from what is on file now, never from the screen.
  const rows = await query(`SELECT ${PERSON_COLS} FROM donors WHERE org_id=? AND id = ANY(?) AND deleted_at IS NULL`, [orgId, ids]);
  const applied = [], skipped = [];
  await withTransaction(async (client) => {
    const here = await require("../server/erasure/refused").stillHere(client, orgId, rows.map(r => r.id));   // FIX-283
    for (const d of rows.filter(r => here.has(r.id))) {
      const t = DH.tidyAddress(d);
      if (t.status !== "tidy") { skipped.push({ donorId: d.id, why: t.status === "unreadable" ? t.why : "already tidy" }); continue; }
      await runTx(client, `INSERT INTO donor_address_history (id, org_id, donor_id, source, before, after, created_by, created_by_name) VALUES (?,?,?,?,?::jsonb,?::jsonb,?,?)`,
        [newId("dah"), orgId, d.id, "tidy", JSON.stringify(t.current), JSON.stringify(t.proposed), me.id, me.name]);
      await runTx(client, "UPDATE donors SET address=?, address2=?, city=?, state=?, zip=?, updated_at=NOW() WHERE id=? AND org_id=?",
        [t.proposed.address, t.proposed.address2 || null, t.proposed.city, t.proposed.state, t.proposed.zip, d.id, orgId]);
      applied.push(d.id);
    }
  });
  for (const id of ids) if (!rows.find(r => r.id === id)) skipped.push({ donorId: id, why: "not on file" });
  res.status(201).json({ applied: applied.length, skipped });
}));
app.post("/data-health/addresses/dismiss", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const [d] = await query(`SELECT ${PERSON_COLS} FROM donors WHERE org_id=? AND id=?`, [req.user.orgId, String(req.body?.donorId || "")]);
  if (!d) return res.status(404).json({ error: "Donor not found" });
  const me = await who(req);
  await run(`INSERT INTO data_health_dismissals (id, org_id, kind, key, created_by, created_by_name) VALUES (?,?,?,?,?,?) ON CONFLICT (org_id, kind, key) DO NOTHING`,
    [newId("dhd"), req.user.orgId, "address", `${d.id}:${DH.oneLine(DH.tidyAddress(d).current)}`, me.id, me.name]);
  res.status(201).json({ ok: true });
}));
app.get("/donors/:id/address-history", requireAuth, wrap(async (req, res) => {
  // REDTEAM-1: another org's person (or none) is a 404, the one answer, never an empty 200.
  const [mine] = await query(`SELECT 1 FROM donors WHERE id=? AND org_id=?`, [req.params.id, req.user.orgId]);
  if (!mine) return res.status(404).json({ error: "Not found" });
  const rows = await query(`SELECT id, source, before, after, created_by_name, created_at FROM donor_address_history WHERE org_id=? AND donor_id=? ORDER BY created_at DESC`, [req.user.orgId, req.params.id]);
  res.json({ history: rows });
}));

// ── Couples written with a comma (IMPORT-5) ────────────────────────────────
app.get("/data-health/couples", requireAuth, wrap(async (req, res) => {
  const rows = await coupleRows(req.user.orgId, await livePeople(req.user.orgId));
  res.json({ rows, sentence: `${rows.length.toLocaleString("en-US")} ${rows.length === 1 ? "name looks like a couple" : "names look like couples"} written with a comma` });
}));
// Her click: each record becomes the first person, a second person is made
// beside them, and both share a new household. Re-decided from the record as
// it is now, never from the screen. One batch, undone whole.
app.post("/data-health/couples/apply", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const ids = Array.isArray(req.body?.donorIds) ? [...new Set(req.body.donorIds.map(String))].slice(0, 2000) : [];
  if (!ids.length) return res.status(400).json({ error: "Choose at least one name." });
  const orgId = req.user.orgId, me = await who(req);
  const batchId = newId("nfb"), told = await dismissedKeys(orgId, "couple");   // asked first: the save below holds one connection
  const { applied: n, touched } = await withTransaction(client => SPLIT.split(client, { orgId, ids, me, batchId, couplesIn: people => coupleRows(orgId, people, told) }));
  if (touched.length) await require("../server/effects/afterChange").afterChange(orgId, touched, { door: "data_health_couples" }).catch(e => console.error("[data-health] couples after change:", e.message));
  res.status(201).json({ applied: n, batchId: n ? batchId : null, sentence: `${n.toLocaleString("en-US")} ${n === 1 ? "name is" : "names are"} now two people in one household.` });
}));
// One Undo for a batch of name fixes, whichever kind. FIX-179: it leaves alone what has changed since (nameFixUndo.js).
async function undoNameFixes(orgId, batchId, kinds, door) {
  const out = await withTransaction(client => NAME_UNDO.undo(client, orgId, batchId, kinds, { refs: MERGE_REFS, refMatch }));
  if (out && out.undone) await require("../server/effects/afterChange").afterChange(orgId, out.donorIds, { door }).catch(() => {});
  return out;
}
app.post("/data-health/couples/undo", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const out = await undoNameFixes(req.user.orgId, String(req.body?.batchId || ""), ["comma_couple"], "data_health_couples_undo");
  if (!out) return res.status(404).json({ error: "Nothing to undo." });
  res.json(out);
}));

// ── Names with markup or a note in them (FIX-59) ───────────────────────────
// INTEGRITY-1: one email on two people; a person and their household with the same gifts (server/dataHealth/integrity.js)
app.get("/data-health/shared-emails", requireAuth, wrap(async (req, res) => {
  res.json({ rows: await require("../server/dataHealth/integrity").sharedEmailRows(query, req.user.orgId) });
}));
app.get("/data-health/identical-gifts", requireAuth, wrap(async (req, res) => {
  res.json({ rows: await require("../server/dataHealth/integrity").identicalGiftRows(require("../db").querySetwise, req.user.orgId) });
}));
app.get("/data-health/names", requireAuth, wrap(async (req, res) => {
  const rows = await nameNoteRows(req.user.orgId, await livePeople(req.user.orgId));
  res.json({ rows, sentence: `${rows.length.toLocaleString("en-US")} ${rows.length === 1 ? "name has" : "names have"} markup or a note written into ${rows.length === 1 ? "it" : "them"}` });
}));
app.post("/data-health/names/apply", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const ids = Array.isArray(req.body?.donorIds) ? [...new Set(req.body.donorIds.map(String))].slice(0, 2000) : [];
  if (!ids.length) return res.status(400).json({ error: "Choose at least one name." });
  const orgId = req.user.orgId, me = await who(req);
  const people = await query(`SELECT ${PERSON_COLS}, notes FROM donors WHERE org_id=? AND id = ANY(?) AND deleted_at IS NULL`, [orgId, ids]);
  const props = new Map((await nameNoteRows(orgId, people)).map(r => [r.donorId, r]));
  const batchId = newId("nfb");
  const touched = [];
  await withTransaction(async (client) => {
    const here = await require("../server/erasure/refused").stillHere(client, orgId, people.map(d => d.id));   // FIX-283
    for (const d of people.filter(x => here.has(x.id))) {
      const p = props.get(d.id);
      if (!p) continue;
      const add = p.notes.length ? `From the name "${d.name}": ${p.notes.join("; ")}` : null;
      const notes = add ? (String(d.notes || "").trim() ? `${String(d.notes).trim()}\n${add}` : add) : (d.notes ?? null);
      await runTx(client, "UPDATE donors SET name=?, notes=?, updated_at=NOW() WHERE id=? AND org_id=?", [p.after, notes, d.id, orgId]);
      await runTx(client, `INSERT INTO name_fixes (id, org_id, batch_id, kind, donor_id, before_name, before_notes, after_name, created_by, created_by_name)
                           VALUES (?,?,?,'name_notes',?,?,?,?,?,?)`,
        [newId("nf"), orgId, batchId, d.id, d.name, d.notes ?? null, p.after, me.id, me.name]);
      touched.push(d.id);
    }
  });
  if (touched.length) await require("../server/effects/afterChange").afterChange(orgId, touched, { door: "data_health_names" }).catch(e => console.error("[data-health] names after change:", e.message));
  const n = touched.length;
  res.status(201).json({ applied: n, batchId: n ? batchId : null, sentence: `${n.toLocaleString("en-US")} ${n === 1 ? "name is" : "names are"} cleaned; any note in ${n === 1 ? "it" : "them"} is in the person's Notes.` });
}));
app.post("/data-health/names/undo", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const out = await undoNameFixes(req.user.orgId, String(req.body?.batchId || ""), ["name_notes"], "data_health_names_undo");
  if (!out) return res.status(404).json({ error: "Nothing to undo." });
  res.json(out);
}));

// ── Possible families (FIX-59) ─────────────────────────────────────────────
// Two people of one surname, two different first names, sharing an address,
// a phone or an email: spouses, a parent and child. Never a duplicate.
app.get("/data-health/families", requireAuth, wrap(async (req, res) => {
  const people = await livePeople(req.user.orgId);
  const byId = new Map(people.map(d => [d.id, d]));
  const { families } = await pairsAndFamilies(req.user.orgId, people);
  const { limit, offset } = pageOf(req);   // SWEEP-2
  res.json({ total: families.length, offset, rows: families.slice(offset, offset + limit).map(f => ({ ...f, left: brief(byId.get(f.a)), right: brief(byId.get(f.b)) })),
    sentence: `${families.length.toLocaleString("en-US")} ${families.length === 1 ? "pair looks like one family" : "pairs look like families"}: one surname, two first names, one address, phone or email. They are never offered as duplicates.` });
}));
app.post("/data-health/families/dismiss", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const { a, b } = req.body || {};
  if (!a || !b || a === b) return res.status(400).json({ error: "Two different people are needed." });
  const own = await query("SELECT id FROM donors WHERE org_id=? AND id = ANY(?)", [req.user.orgId, [String(a), String(b)]]);
  if (own.length !== 2) return res.status(404).json({ error: "Donor not found" });
  const me = await who(req);
  await run(`INSERT INTO data_health_dismissals (id, org_id, kind, key, created_by, created_by_name) VALUES (?,?,?,?,?,?) ON CONFLICT (org_id, kind, key) DO NOTHING`,
    [newId("dhd"), req.user.orgId, "family", DH.pairKey(String(a), String(b)), me.id, me.name]);
  res.status(201).json({ ok: true });
}));

// ── People and their businesses (POLISH-4) ─────────────────────────────────
// dataHealth.js businessLinks: an organization and a person who look like one
// giving unit. One click links them as Owner (owns it, gives through it), the
// lapse rule's giving unit; Undo is the link's own delete (to the trash).
function businessCounts(rows) {
  const people = new Set(rows.map(r => r.a)).size, orgs = new Set(rows.map(r => r.b)).size;
  return { businesses: people + orgs, businessPeople: people, businessOrgs: orgs };
}
async function businessRows(orgId, people) {
  const linked = new Set((await query("SELECT donor_id_a, donor_id_b FROM donor_relationships WHERE org_id=?", [orgId])).map(r => DH.pairKey(r.donor_id_a, r.donor_id_b)));
  return DH.businessLinks(people, { linked, dismissed: await dismissedKeys(orgId, "business") });
}
app.get("/data-health/businesses", requireAuth, wrap(async (req, res) => {
  const people = await livePeople(req.user.orgId);
  const byId = new Map(people.map(d => [d.id, d]));
  const rows = await businessRows(req.user.orgId, people);
  const { limit, offset } = pageOf(req);
  const bc = businessCounts(rows);
  res.json({ total: rows.length, offset, ...bc, rows: rows.slice(offset, offset + limit).map(f => ({ ...f, person: brief(byId.get(f.a)), business: brief(byId.get(f.b)) })),
    sentence: `${bc.businessPeople.toLocaleString("en-US")} ${bc.businessPeople === 1 ? "person looks" : "people look"} linked to an organization on file: its name carries their last name and they share an address, phone or email domain, or their work email is at its domain. A last name alone is never enough.` });
}));
app.post("/data-health/businesses/link", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const { a, b } = req.body || {};
  const people = await query(`SELECT ${PERSON_COLS} FROM donors WHERE org_id=? AND id = ANY(?) AND deleted_at IS NULL`, [orgId, [String(a), String(b)]]);
  const p = people.find(d => d.id === a), o = people.find(d => d.id === b);
  if (!p || !o) return res.status(404).json({ error: "Donor not found" });
  if (!DH.isOrgPerson(o) || DH.isOrgPerson(p)) return res.status(400).json({ error: "bad_pair", sentence: "Link a person to an organization." });
  const [had] = await query(`SELECT id FROM donor_relationships WHERE org_id=? AND ((donor_id_a=? AND donor_id_b=?) OR (donor_id_a=? AND donor_id_b=?))`, [orgId, a, b, b, a]);
  if (had) return res.status(409).json({ error: "linked", sentence: `${p.name} and ${o.name} are already linked.` });
  const me = await who(req);
  const id = newId("drel");
  await run("INSERT INTO donor_relationships (id, org_id, donor_id_a, donor_id_b, relationship_type, notes, created_by, created_by_name) VALUES (?,?,?,?,?,?,?,?)",
    [id, orgId, p.id, o.id, "owner", "Linked from Data health: people and their businesses", me.id, me.name]);
  await require("../server/effects/afterChange").afterChange(orgId, [p.id, o.id], { door: "relationship", recalc: false, starts: false }).catch(e => console.error("[polish-4] link:", e.message));
  res.status(201).json({ id, sentence: `${p.name} now gives through ${o.name}. A gift from either keeps both off Lapsed.` });
}));
app.post("/data-health/businesses/dismiss", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const { a, b } = req.body || {};
  if (!a || !b || a === b) return res.status(400).json({ error: "Two different people are needed." });
  const own = await query("SELECT id FROM donors WHERE org_id=? AND id = ANY(?)", [req.user.orgId, [String(a), String(b)]]);
  if (own.length !== 2) return res.status(404).json({ error: "Donor not found" });
  const me = await who(req);
  await run(`INSERT INTO data_health_dismissals (id, org_id, kind, key, created_by, created_by_name) VALUES (?,?,?,?,?,?) ON CONFLICT (org_id, kind, key) DO NOTHING`,
    [newId("dhd"), req.user.orgId, "business", DH.pairKey(String(a), String(b)), me.id, me.name]);
  res.status(201).json({ ok: true });
}));

// ── Near-duplicates within an event (FIX-59) ───────────────────────────────
app.get("/data-health/event-pairs", requireAuth, wrap(async (req, res) => {
  const rows = await eventPairRows(req.user.orgId, await livePeople(req.user.orgId));
  const want = req.query.eventId ? String(req.query.eventId) : null;
  const list = want ? rows.filter(r => r.eventId === want) : rows;
  res.json({ rows: list, events: eventPairCounts(rows) });
}));
// Same person: merged by the one merge (the record with more gifts, then the
// older, is kept), undone from the merges list for 30 days. Different: a "pair"
// dismissal, so neither this nor the duplicates line asks again; Undo removes it.
app.post("/data-health/event-pairs/answer", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const a = String(req.body?.a || ""), b = String(req.body?.b || ""), answer = String(req.body?.answer || "");
  if (!a || !b || a === b || !["same", "different"].includes(answer)) return res.status(400).json({ error: "Two people and an answer (same or different) are needed." });
  const orgId = req.user.orgId, me = await who(req);
  const rows = await query("SELECT * FROM donors WHERE org_id=? AND id = ANY(?) AND deleted_at IS NULL", [orgId, [a, b]]);
  const A = rows.find(d => d.id === a), B = rows.find(d => d.id === b);
  if (!A || !B) return res.status(404).json({ error: "Donor not found" });
  if (answer === "different") {
    await run(`INSERT INTO data_health_dismissals (id, org_id, kind, key, created_by, created_by_name) VALUES (?,?,?,?,?,?) ON CONFLICT (org_id, kind, key) DO NOTHING`,
      [newId("dhd"), orgId, "pair", DH.pairKey(a, b), me.id, me.name]);
    return res.status(201).json({ answer, key: DH.pairKey(a, b), sentence: `${A.name} and ${B.name} are two people. Steward won't ask again.` });
  }
  const keepA = Number(A.gift_count || 0) !== Number(B.gift_count || 0) ? Number(A.gift_count || 0) > Number(B.gift_count || 0) : new Date(A.created_at) <= new Date(B.created_at);
  const kept = keepA ? A : B, other = keepA ? B : A;
  const nd = (await NN()).nearDuplicate(A.name, B.name);
  try {
    const out = await mergePeople(orgId, kept.id, other.id, { me, confidence: null, reasons: nd ? [`on one event's list: ${nd.sentence}`] : null, unseen: true });
    await afterMerge(orgId, kept.id);
    MG.auditMerge(req.audit, out);
    res.status(201).json({ answer, ...out, sentence: `${other.name} is merged into ${kept.name}. Undo it from the merges list for ${UNDO_DAYS} days.` });
  } catch (e) { sendRefusal(res, e); }
}));
app.post("/data-health/pairs/undismiss", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const { a, b } = req.body || {};
  if (!a || !b || a === b) return res.status(400).json({ error: "Two different people are needed." });
  const r = await run("DELETE FROM data_health_dismissals WHERE org_id=? AND kind IN ('pair','pair_gift') AND key = ANY(?::text[])",   // FIX-75: and its gift answer. FIX-307: and the answer that came with a merge
    [req.user.orgId, await ANSWERED.answersFor(query, req.user.orgId, ["pair", "pair_gift"], String(a), String(b))]);
  if (!r.changes) return res.status(404).json({ error: "Nothing to undo." });
  res.json({ ok: true });
}));

// ── Pledges whose first installment is the event's day (FIX-58) ──────────
const pledgeWord = n => `${n.toLocaleString("en-US")} ${n === 1 ? "pledge has" : "pledges have"}`;
app.get("/data-health/pledge-dates", requireAuth, wrap(async (req, res) => {
  const rows = await pledgeEventDayRows(req.user.orgId);
  res.json({ rows, sentence: `${pledgeWord(rows.length)} a first installment dated the event day` });
}));
// Her click: re-decided from the pledges as they are now, never from the
// screen. One batch, each date it changed kept, so Undo puts each one back.
app.post("/data-health/pledge-dates/apply", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const ids = Array.isArray(req.body?.pledgeIds) ? [...new Set(req.body.pledgeIds.map(String))].slice(0, 5000) : null;
  if (ids && !ids.length) return res.status(400).json({ error: "Choose at least one pledge." });
  const orgId = req.user.orgId, me = await who(req);
  const batchId = newId("pdf");
  const touched = new Set(), PL = require("../server/core/pledgeLines").pledgeLines();
  let n = 0, befores = new Map();
  // one click at a time per org, so two clicks cannot move one pledge twice
  await withAdvisoryLock(`pledge-dates:${orgId}`, () => withTransaction(async (client) => {
    const props = await pledgeEventDayRows(orgId, ids);
    befores = await PL.snapshot(orgId, props.map(p => p.pledgeId));   // FIX-150: each changed pledge gets its timeline line
    for (const p of props) {
      for (const i of p.installments) {
        if (i.after === i.before) continue;
        await runTx(client, "UPDATE pledge_installments SET due_date=? WHERE id=? AND org_id=? AND due_date=?", [i.after, i.id, orgId, i.before]);
        await runTx(client, `INSERT INTO pledge_date_fixes (id, org_id, batch_id, pledge_id, installment_id, before_due, after_due, created_by, created_by_name)
                             VALUES (?,?,?,?,?,?,?,?,?)`, [newId("pdx"), orgId, batchId, p.pledgeId, i.id, i.before, i.after, me.id, me.name]);
      }
      if (p.pledgeDueAfter !== p.pledgeDueBefore) await runTx(client, "UPDATE pledges SET due_date=?, updated_at=NOW() WHERE id=? AND org_id=?", [p.pledgeDueAfter, p.pledgeId, orgId]);
      // FIX-291: kept when it stays too, so Undo sees a later change to it and leaves the pledge whole.
      await runTx(client, `INSERT INTO pledge_date_fixes (id, org_id, batch_id, pledge_id, installment_id, before_due, after_due, created_by, created_by_name)
                           VALUES (?,?,?,?,NULL,?,?,?,?)`, [newId("pdx"), orgId, batchId, p.pledgeId, p.pledgeDueBefore, p.pledgeDueAfter, me.id, me.name]);
      touched.add(p.donorId); n++;
    }
  }));
  if (touched.size) await require("../server/effects/afterChange").afterChange(orgId, [...touched], { door: "data_health_pledge_dates" }).catch(e => console.error("[data-health] pledge dates after change:", e.message));
  await PL.recordMany({ orgId, befores, actorId: me.id });
  res.status(201).json({ applied: n, batchId: n ? batchId : null, sentence: `${pledgeWord(n)} ${n === 1 ? "its" : "their"} first installment on Dec 31 of the event's year now.` });
}));
// FIX-291: a date somebody changed since stays, and one that would bring on reminder emails asks first (server/pledges/healthDates.js).
app.post("/data-health/pledge-dates/undo", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const orgId = req.user.orgId, batchId = String(req.body?.batchId || "");
  // FIX-150: Undo writes its own line, so the timeline keeps what happened.
  const PL = require("../server/core/pledgeLines").pledgeLines();
  const moved = (await query("SELECT DISTINCT pledge_id FROM pledge_date_fixes WHERE org_id=? AND batch_id=?", [orgId, batchId])).map(r => r.pledge_id);
  const befores = await PL.snapshot(orgId, moved);
  const out = await withAdvisoryLock(`pledge-dates:${orgId}`, () => require("../server/core/pledgeDateFixes").undo(orgId, batchId, req.body?.confirm === true));
  if (!out) return res.status(404).json({ error: "Nothing to undo." });
  if (out.ask) return res.status(409).json({ error: "confirm_reminders", code: "confirm_reminders", sentence: out.ask, donors: out.donors, reminders: out.reminders });
  if (out.undone) await require("../server/effects/afterChange").afterChange(orgId, out.donorIds, { door: "data_health_pledge_dates_undo" }).catch(e => console.error("[data-health] pledge dates undo after change:", e.message));
  if (out.undone) await PL.recordMany({ orgId, befores, actorId: req.user.userId });
  res.json({ undone: out.undone, left: out.left, sentence: out.sentence });
}));

// ── Emails ─────────────────────────────────────────────────────────────────
app.get("/data-health/emails", requireAuth, wrap(async (req, res) => {
  res.json({ rows: await emailRows(req.user.orgId, await livePeople(req.user.orgId)) });
}));
// A person types the address, or accepts the suggestion. The bounce mark
// stays until they confirm the new address separately.
app.post("/data-health/emails/fix", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const donorId = String(req.body?.donorId || ""), email = String(req.body?.email || "").trim();
  if (!DH.isValidEmail(email)) return res.status(400).json({ error: "invalid_email", sentence: "That isn't a valid email address." });
  const [d] = await query("SELECT id, email, email_unreachable FROM donors WHERE org_id=? AND id=? AND deleted_at IS NULL", [req.user.orgId, donorId]);
  if (!d) return res.status(404).json({ error: "Donor not found" });
  await run("UPDATE donors SET email=?, updated_at=NOW() WHERE id=? AND org_id=?", [email, donorId, req.user.orgId]);
  const sup = await bounceMap(req.user.orgId, [{ email }]);
  res.json({ ok: true, email, stillMarkedBounced: !!d.email_unreachable,
    newAddressSuppressed: sup.has(email.toLowerCase()),
    sentence: d.email_unreachable ? "Saved. The bounce mark stays until you confirm the new address is right." : "Saved." });
}));
app.post("/data-health/emails/clear-bounce", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const donorId = String(req.body?.donorId || "");
  if (req.body?.confirm !== true) return res.status(400).json({ error: "confirm_required", sentence: "Confirm the new address is right before the bounce mark is cleared." });
  const r = await run("UPDATE donors SET email_unreachable=false, email_unreachable_at=NULL, email_unreachable_reason=NULL, updated_at=NOW() WHERE id=? AND org_id=? AND email_unreachable", [donorId, req.user.orgId]);
  if (!r.changes) return res.status(404).json({ error: "No bounce mark to clear." });
  res.json({ ok: true });
}));
app.post("/data-health/emails/dismiss", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const donorId = String(req.body?.donorId || ""), kind = String(req.body?.kind || "");
  if (!["role", "typo"].includes(kind)) return res.status(400).json({ error: "Only a role address or a suspected typo can be marked as right." });
  const [d] = await query("SELECT id, email FROM donors WHERE org_id=? AND id=?", [req.user.orgId, donorId]);
  if (!d || !d.email) return res.status(404).json({ error: "Donor not found" });
  const me = await who(req);
  await run(`INSERT INTO data_health_dismissals (id, org_id, kind, key, created_by, created_by_name) VALUES (?,?,?,?,?,?) ON CONFLICT (org_id, kind, key) DO NOTHING`,
    [newId("dhd"), req.user.orgId, "email", `${d.id}:${d.email.trim().toLowerCase()}:${kind}`, me.id, me.name]);
  res.status(201).json({ ok: true });
}));

app.get("/data-health/unreachable", requireAuth, wrap(async (req, res) => {
  res.json({ rows: unreachableRows(await livePeople(req.user.orgId)) });
}));

// ── People who moved (NCOA) ────────────────────────────────────────────────
// A GET that writes nothing: the file is built from what is on file now.
app.get("/data-health/ncoa/file", requireAuth, wrap(async (req, res) => {
  const people = await query(`SELECT id, name, kind, address, address2, city, state, zip, country, deceased, address_unmailable, deleted_at
                                FROM donors WHERE org_id=? AND deleted_at IS NULL AND erased_at IS NULL ORDER BY name`, [req.user.orgId]);
  const rows = people.filter(DH.mailable);
  if (await require("../server/auth/exportGuard").largeExportRefused(req, res, rows.length)) return;   // SECURE-2 item 8
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="address-update-file-${new Date().toISOString().slice(0, 10)}.csv"`);
  res.setHeader("X-Row-Count", String(rows.length));
  // FIX-25: the app reads this from another origin, and a browser hides every
  // header it is not told it may show. Unexposed, the count read as 0 on prod.
  res.setHeader("Access-Control-Expose-Headers", "X-Row-Count");
  res.send(DH.ncoaExportCsv(rows));
}));
app.post("/data-health/ncoa/results", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const text = String(req.body?.text || "");
  const read = DH.readNcoaReturn(text);
  if (read.error) return res.status(400).json({ error: "unreadable_file", sentence: read.error });
  const orgId = req.user.orgId;
  const me = await who(req);
  const ids = [...new Set(read.entries.map(e => e.recordId))];
  const people = ids.length ? await query(`SELECT ${PERSON_COLS} FROM donors WHERE org_id=? AND id = ANY(?) AND deleted_at IS NULL`, [orgId, ids]) : [];
  const byId = new Map(people.map(d => [d.id, d]));
  const counts = { rows: read.entries.length, moves: 0, noForwarding: 0, noMove: 0, unmatched: 0 };
  const batchId = newId("ncb");
  await withTransaction(async (client) => {
    await runTx(client, `INSERT INTO ncoa_batches (id, org_id, filename, created_by, created_by_name) VALUES (?,?,?,?,?)`,
      [batchId, orgId, String(req.body?.filename || "").slice(0, 200) || null, me.id, me.name]);
    for (const e of read.entries) {
      const d = byId.get(e.recordId);
      if (!d) { counts.unmatched++; continue; }
      if (e.kind === "none") { counts.noMove++; continue; }
      if (e.kind === "move") counts.moves++; else counts.noForwarding++;
      const old = { address: d.address || "", address2: d.address2 || "", city: d.city || "", state: d.state || "", zip: d.zip || "" };
      await runTx(client, `INSERT INTO ncoa_moves (id, org_id, batch_id, donor_id, kind, code, words, move_type, move_date, old_address, new_address, created_by, created_by_name)
                           VALUES (?,?,?,?,?,?,?,?,?,?::jsonb,?::jsonb,?,?)`,
        [newId("ncm"), orgId, batchId, d.id, e.kind, e.code, e.words, e.moveType, e.moveDate,
         JSON.stringify(old), e.newAddress ? JSON.stringify(e.newAddress) : null, me.id, me.name]);
    }
    await runTx(client, `UPDATE ncoa_batches SET rows_in=?, moves=?, no_forwarding=?, no_move=?, unmatched=? WHERE id=? AND org_id=?`,
      [counts.rows, counts.moves, counts.noForwarding, counts.noMove, counts.unmatched, batchId, orgId]);
  });
  res.status(201).json({ batchId, counts,
    sentence: `${counts.rows} rows read: ${counts.moves} moved with a new address, ${counts.noForwarding} moved with no forwarding address, ${counts.noMove} not moved${counts.unmatched ? `, ${counts.unmatched} ${counts.unmatched === 1 ? "row that matches" : "rows that match"} nobody on file` : ""}. Nothing has changed yet; approve the moves below.` });
}));
app.get("/data-health/ncoa/moves", requireAuth, wrap(async (req, res) => {
  const rows = await query(
    `SELECT m.id, m.donor_id, d.name, m.kind, m.code, m.words, m.move_type, m.move_date, m.old_address, m.new_address, m.created_at
       FROM ncoa_moves m JOIN donors d ON d.id = m.donor_id AND d.org_id = m.org_id
      WHERE m.org_id=? AND m.status='pending' AND d.deleted_at IS NULL ORDER BY d.name`, [req.user.orgId]);
  res.json({ moves: rows.map(r => ({ ...r, oldLine: DH.oneLine(r.old_address), newLine: r.new_address ? DH.oneLine(r.new_address) : null })) });
}));
app.post("/data-health/ncoa/apply", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? [...new Set(req.body.ids.map(String))] : [];
  if (!ids.length) return res.status(400).json({ error: "Choose at least one move." });
  const orgId = req.user.orgId;
  const me = await who(req);
  const today = orgToday(await orgTz(orgId));   // ORG_TZ_SEAM_OK
  let applied = 0;
  await withTransaction(async (client) => {
    const moves = await queryTx(client, `SELECT * FROM ncoa_moves WHERE org_id=? AND id = ANY(?) AND status='pending' FOR UPDATE`, [orgId, ids]);
    for (const m of moves) {
      const [d] = await queryTx(client, "SELECT id, address, address2, city, state, zip FROM donors WHERE id=? AND org_id=? AND deleted_at IS NULL", [m.donor_id, orgId]);
      if (!d) continue;
      const before = { address: d.address || "", address2: d.address2 || "", city: d.city || "", state: d.state || "", zip: d.zip || "" };
      const when = m.move_date ? ` (moved ${(await import("../shared/displayDate.js")).displayDate(m.move_date) || m.move_date})` : "";
      if (m.kind === "move") {
        const n = m.new_address;
        await runTx(client, `INSERT INTO donor_address_history (id, org_id, donor_id, source, before, after, ncoa_move_id, created_by, created_by_name) VALUES (?,?,?,?,?::jsonb,?::jsonb,?,?,?)`,
          [newId("dah"), orgId, d.id, "ncoa", JSON.stringify(before), JSON.stringify(n), m.id, me.id, me.name]);
        await runTx(client, `UPDATE donors SET address=?, address2=?, city=?, state=?, zip=?, address_unmailable=false, address_unmailable_reason=NULL, address_unmailable_at=NULL, updated_at=NOW() WHERE id=? AND org_id=?`,
          [n.address, n.address2 || null, n.city, n.state, n.zip, d.id, orgId]);
        await runTx(client, "INSERT INTO interactions (id,org_id,donor_id,type,note,date,created_by,logged_by_name) VALUES (?,?,?,?,?,?,?,?)",
          [newId("int"), orgId, d.id, "note", `Address updated from a change of address file${when}. Was: ${DH.oneLine(before)}.`, today, me.id, me.name]);
      } else {
        await runTx(client, `INSERT INTO donor_address_history (id, org_id, donor_id, source, before, after, ncoa_move_id, created_by, created_by_name) VALUES (?,?,?,?,?::jsonb,NULL,?,?,?)`,
          [newId("dah"), orgId, d.id, "ncoa_unmailable", JSON.stringify(before), m.id, me.id, me.name]);
        await runTx(client, `UPDATE donors SET address_unmailable=true, address_unmailable_reason=?, address_unmailable_at=NOW(), updated_at=NOW() WHERE id=? AND org_id=?`,
          [`Change of address file: ${m.words}${when}.`, d.id, orgId]);
        await runTx(client, "INSERT INTO interactions (id,org_id,donor_id,type,note,date,created_by,logged_by_name) VALUES (?,?,?,?,?,?,?,?)",
          [newId("int"), orgId, d.id, "note", `Address marked not mailable from a change of address file: ${m.words}${when}. The address on file was kept.`, today, me.id, me.name]);
      }
      await runTx(client, "UPDATE ncoa_moves SET status='applied', decided_at=NOW(), decided_by=?, decided_by_name=? WHERE id=? AND org_id=?", [me.id, me.name, m.id, orgId]);
      applied++;
    }
  });
  res.status(201).json({ applied });
}));
app.post("/data-health/ncoa/dismiss", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? [...new Set(req.body.ids.map(String))] : [];
  const me = await who(req);
  const r = await run("UPDATE ncoa_moves SET status='dismissed', decided_at=NOW(), decided_by=?, decided_by_name=? WHERE org_id=? AND id = ANY(?) AND status='pending'", [me.id, me.name, req.user.orgId, ids]);
  res.json({ dismissed: r.changes });
}));

// DATA-1: the suggestion queue (server/dataHealth/suggestionRoutes.js), writing through this file's paths
const SQ = { app, query, run, runTx, withTransaction, requireAuth, checkWriteAccess, wrap, markDonorsForGeocoding, who, livePeople, duplicatePairs, bounceMap, dismissedKeys, mergePeople, afterMerge, undoNameFixes, MergeRefused };
require("../server/dataHealth/suggestionRoutes").mount(SQ);
module.exports.suggestionsFor = SQ.suggestionsFor;   // DATA-1 item 2: the import receipt's count
require("../server/atlas/sameName").readPairsWith(async orgId =>   // ATLAS-26: Atlas's lists group by the pairs Data Health is sure of.
  (await pairsAndFamilies(orgId, await livePeople(orgId), { sure: true })).pairs.filter(p => p.confidence === "high"));   // one that only shares a name may be two people
module.exports.afterImport = afterImport;
module.exports.recheckSoon = recheckSoon;
module.exports.recheckPending = async orgId => (await query("SELECT COUNT(*)::int AS n FROM job_queue WHERE org_id=? AND name=? AND status IN ('waiting','running')", [orgId, RECHECK]))[0].n;
module.exports.runDataHealth = runDataHealth;
module.exports.mergePeople = mergePeople;
module.exports.undoMergeIn = undoMergeIn;   // HOUSEHOLD-1: split a merged couple back into a household
module.exports.MergeRefused = MergeRefused;
}

module.exports = { routers, mount, MERGE_REFS, NOT_MOVED, KEY_COLS, REF_SHAPE, refMatch, UNDO_DAYS };
