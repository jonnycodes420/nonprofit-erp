// LIVE-1 · THE ONE AFTER-CHANGE STEP.
//
// Every door that adds or changes donor data (a gift at the form, Stripe, a
// giving page, a CSV, a history file, a giving-source read, QuickBooks, a
// logged touch, hours, a check-in, a synced email or meeting) calls this once
// after it writes, with the people it touched and whether what it wrote was
// LIVE or HISTORY. Before this, some doors woke Steward up and some did not:
// a Stripe gift moved the person's totals, groups and scores, and the same
// gift in a CSV moved only the totals.
//
// For those people only, it recomputes:
//   · lifetime giving, gift count, last gift (the batch recalc the importer
//     already used, moved here so there is one)
//   · this year's and last year's giving, and their largest gift
//   · their rhythm and expected next gift, and Drift's status, read from
//     drift.js (Drift already measures "late" against each donor's own
//     cadence; this does not compute a second one, it remembers the answer)
//   · group membership by rule, recording who crossed into a group
//   · engagement (scheduled for the org: a percentile is relative, so one
//     person's change can move everyone's)
//
// ONE BATCH, NOT ONE PER ROW. A 5,000-row import calls this once with every
// person it touched: a fixed number of statements, whatever the count.
"use strict";

const { uuid } = require("../../db");
const drift = require("../../shared/numbers/drift");
const { newId } = require("../shared/newId");   // IDS-1: every new row id is prefix + 20 hex

const ACTOR = { id: "system:after-change", name: "Steward (after a change)" };

// Every door, by name. tests/live1-alive.test.js asserts each one calls this.
const DOORS = [
  "gift_form", "stripe_webhook", "giving_page", "csv_import", "history_import", "old_reports_import",
  "giving_source_read", "qbo_read", "event_checkin", "volunteer_hours", "logged_touch", "mail_calendar_sync",
  "capture", "pledge", "relationship", "person_flag",   // PEOPLE-1: marked deceased, or not
  "api_person",   // FIX-110: another tool filled a blank on somebody already here
  // FIX-66 item 6: a person moved to the trash or brought back. Their groups, the org's stored Home figures and
  // Insights (the five, the portfolios' moves) counted them; without this step they kept counting them until the next
  // unrelated change.
  "person_trash", "person_restore", "trash_restore",
  "returned_gifts",   // FIX-261: once per organization, as history (returnedGifts.js)
  // FIX-265: the doors that called the step and were never named here.
  "list_tag", "wealth_score", "unrecorded_charge", "sheet_import", "sheet_import_bring_back",
  "data_health_suggestions", "data_health_suggestions_undo", "data_health_couples", "data_health_couples_undo",
  "data_health_names", "data_health_names_undo", "data_health_pledge_dates", "data_health_pledge_dates_undo",
  "merge_undo",   // FIX-275: two people again
  "repair", "script",   // scripts/ops, run by hand
];

// FIX-265 · WHICH DOORS START A "JOINS A GROUP" JOURNEY. The one list; every door above is marked, either way.
// true: what somebody did today put them in the group. false: it was already so, and Steward (or the group) only just learned it: a
// file, a first read, the Trash, a repair. Those people are marked seen and no journey starts, now or at the hourly look.
// A door shared by both kinds of work is true here, and the caller whose work is an Undo, a merge or a file says `starts: false` (or
// `history: true`). A door that isn't named starts nothing.
// A gift has its own rule (`gift.recorded`, server/donors/handlers/afterChange.js): every gift but an import's and an old one's.
const STARTS_JOURNEYS = {
  gift_form: true, stripe_webhook: true, giving_page: true, event_checkin: true, volunteer_hours: true, logged_touch: true,
  capture: true, pledge: true, relationship: true, wealth_score: true, list_tag: true, api_person: true,
  csv_import: false, history_import: false, old_reports_import: false, sheet_import: false, sheet_import_bring_back: false,
  giving_source_read: false, qbo_read: false,   // the read itself hands the step a `fire` for what is new (helpers-2.js)
  mail_calendar_sync: false,   // a new mailbox reads months of old mail: the sync says `starts: true` for what is from the last two days
  unrecorded_charge: false, person_flag: false, person_trash: false, person_restore: false, trash_restore: false,
  data_health_suggestions: false, data_health_suggestions_undo: false, data_health_couples: false, data_health_couples_undo: false,
  data_health_names: false, data_health_names_undo: false, data_health_pledge_dates: false, data_health_pledge_dates_undo: false,
  returned_gifts: false,   // FIX-261: a stored day put right months late
  merge_undo: false, repair: false, script: false,
};
// `starts`: what the caller says, over the list. History never starts one, whatever is said.
const startsJourneys = ({ door, history = false, starts = null }) => !history && (starts === null ? Object.hasOwn(STARTS_JOURNEYS, door) && STARTS_JOURNEYS[door] === true : starts === true);

// FIX-302: the doors a death (or a link to somebody who died) can arrive by. Waiting drafts stop greeting them.
const DEATH_DOORS = new Set(["person_flag", "api_person", "relationship", "csv_import", "history_import", "old_reports_import", "sheet_import",
  "sheet_import_bring_back", "trash_restore", "person_restore", "data_health_suggestions", "data_health_couples", "data_health_names", "repair", "script"]);

// The doors that write gifts: after any of them, an old report's check may move.
const GIFT_DOORS = new Set(["gift_form", "stripe_webhook", "giving_page", "csv_import", "history_import", "giving_source_read", "qbo_read", "capture"]);

let deps = null;
// server.js hands its helpers over at boot (this file is required by routes
// that load after server.js has defined them; a require cycle is avoided).
function configure(d) { deps = d; }

// The last few runs, for /test/after-change-log (TEST_MODE) and the timing in
// the LIVE-1 report. Never read by a screen.
const LOG = [];
function logRun(entry) { LOG.push(entry); if (LOG.length > 500) LOG.shift(); }

// Lifetime, count, last gift: one statement for the whole set.
async function recalcDonorSummaryBatch(query, donorIds, orgId) {
  const ids = [...new Set(donorIds)].filter(Boolean);
  if (!ids.length) return;
  // NUMBERS-1: the one statement (donorSummary.js), which also zeroes a person
  // whose last gift was removed (the old one only touched people with gifts).
  // NUMBERS-4: in batches, so 25,000 people after an import is linear.
  // NUMBERS-6: through the one writer (shared/numbers/donorTotals.js).
  await require("../../shared/numbers/donorTotals").recomputeStoredTotals(query, orgId, ids);
}

// Who is newly in a group by rule. Every group by rule is compared, not only
// the ones a journey watches, so a readout can say "3 people crossed into Mid
// donors". The seen-set is the journeys' own (group_sweep_seen), so a person
// is "new" to a group exactly once, whichever looked first.
// FIX-265: a journey starts before its person is marked (GR.join), so a start that fails is tried again. One person's failure
// leaves everybody else's work done; `failed` says whose it was.
async function groupCrossings(orgId, ids, { door, today, fire }) {
  const { query } = deps;
  const GR = deps.GR;
  const groups = (await GR.listGroups(orgId)).filter(g => g.kind === "dynamic");
  if (!groups.length) return { crossings: [], failed: [] };
  const watched = new Set((await GR.watchedDynamicGroups(orgId)).map(g => g.id));
  const out = [], failed = [];
  for (const g of groups) {
    if (!(await GR.hasBaseline(g))) { await GR.baselineGroup(orgId, g, today); continue; }
    const m = await GR.memberSql(orgId, g);
    const now = (await query(`SELECT gx.id FROM (${m.sql}) gx WHERE gx.id = ANY(?)`, [...m.args, ids])).map(r => r.id);
    const nowSet = new Set(now);
    const seen = new Set((await query(
      `SELECT donor_id FROM group_sweep_seen WHERE group_id=? AND donor_id = ANY(?)`, [g.id, ids])).map(r => r.donor_id));
    for (const id of now) {
      if (seen.has(id)) continue;
      try {
        const joined = await GR.join(orgId, g.id, id, { today, fire: watched.has(g.id) ? fire : null, crossing: { door, actor: ACTOR } });
        if (joined) out.push({ groupId: g.id, groupName: g.name, donorId: id });
      } catch (e) { failed.push(`${id} into ${g.id}: ${e.message}`); }
    }
    // Somebody who left is forgotten, so coming back in is a crossing again.
    const left = [...seen].filter(id => !nowSet.has(id));
    if (left.length) await query(`DELETE FROM group_sweep_seen WHERE group_id=? AND donor_id = ANY(?)`, [g.id, left]);
  }
  return { crossings: out, failed };
}

// The person-level figures and the rhythm, for the whole set in two reads
// and one write.
async function rhythmFor(orgId, ids, { door, today }) {
  const { query } = deps;
  // LEDGER-1: this year and last are the org's FISCAL years (shared/numbers/fiscalYear.js),
  // as the profile's This fiscal year counts them; they were calendar years here.
  const FY = require("../../shared/numbers/fiscalYear");
  const [orgRow] = await query(`SELECT vocabulary_json FROM orgs WHERE id=?`, [orgId]);
  const sm = FY.startMonth(orgRow || {});
  const year = FY.startYearOf(today, sm);
  // TIDY-1: the print of each person's gifts, read BEFORE the gifts, so the
  // write below lands only if nothing changed since (server/donors/rhythmGuard.js).
  const GUARD = require("../donors/rhythmGuard");
  const prints = await GUARD.readPrints(query, orgId, ids);
  const rows = await query(
    // STATUS-1: money only (no soft or matching credit row), as the profile's live read (engagement.givingRows)
    // FIX-261: and not a gift given back in full
    `SELECT g.donor_id, array_agg(g.date ORDER BY g.date) AS dates, array_agg(g.amount ORDER BY g.date) AS amounts
       FROM gifts g WHERE g.org_id=? AND g.donor_id = ANY(?) AND ${require("../../shared/numbers/money").GIFT("g")} GROUP BY g.donor_id`, [orgId, ids]);
  const byDonor = new Map(rows.map(r => [r.donor_id, r]));
  const { map: driftMap } = await deps.computeDriftForDonors(orgId, { donorIds: ids });
  const prior = new Map((await query(
    `SELECT donor_id, drift_state FROM donor_rhythm WHERE org_id=? AND donor_id = ANY(?)`, [orgId, ids]))
    .map(r => [r.donor_id, r.drift_state]));
  const becameLate = [];
  const vals = [], tuples = [];
  for (const id of ids) {
    const r = byDonor.get(id);
    const gifts = r ? r.dates.map((d, i) => ({ date: String(d).slice(0, 10), amount: Number(r.amounts[i]) || 0 })) : [];
    let thisYear = 0, lastYear = 0, largest = 0;
    for (const g of gifts) {
      const day = g.date, y = FY.startYearOf(day, sm);
      if (y === year && day <= today) thisYear += g.amount; else if (y === year - 1) lastYear += g.amount;
      if (g.amount > largest) largest = g.amount;
    }
    const a = drift.assessDrift(gifts, today);
    const rhythm = drift.rhythmOf(a);
    const d = driftMap.get(id);
    const state = d ? d.state : a.state;
    if (state === "drifting" && prior.get(id) !== "drifting") becameLate.push(id);
    // STATUS-1: the stored date is the last day they are on time, which today cannot move.
    // MONEY-3: rhythm.js storedThrough, the one calculation the scores store too.
    const RHY = require("../../shared/numbers/rhythm");
    vals.push(orgId, id, rhythm, a.cadenceDays || null, RHY.storedThrough(RHY.rhythmFor(gifts, today)), state,
              Math.round(thisYear * 100) / 100, Math.round(lastYear * 100) / 100, largest, door, today,
              ACTOR.id, ACTOR.name, prints.get(id));
    tuples.push(id);
  }
  const written = new Set(await GUARD.writeGuarded(query, vals, tuples.length));
  const skipped = ids.filter(id => !written.has(id));
  return { becameLate: becameLate.filter(id => written.has(id)), skipped };
}

// THE STEP. `door` names who called (one of DOORS); `history` is true when
// what was written is history (an import, a first read) rather than live.
// `fire(donorId, groupId)` starts a "joins a group" journey; a history write
// passes none, so an import never starts a journey by moving someone into a
// group (FIX-36's rule, applied here too).
// `recalc: false` skips the totals: when the caller just wrote them itself
// (recordGift), and on EVERY door that writes no gift (hours, touches, mail,
// meetings, check-in, history notes). A recompute that writes no news is not
// free: it reads the gifts, then waits on the person's row, and if a merge
// commits in between it writes the totals from before the merge (found by
// wire-journey §8 on CI's slower runner).
async function afterChangeNow(orgId, donorIds, { door, history = false, fire = null, recalc = true, runTag = null } = {}) {
  const ids = [...new Set((donorIds || []).filter(Boolean))];
  // The run a readout will look for: "csv_import:imp_123" on every crossing
  // and every rhythm row this call wrote.
  const stamp = runTag ? `${door}:${runTag}` : door;
  const started = Date.now();
  const result = { door, history, recalc, donors: ids.length, crossings: [], becameLate: [], ms: 0 };
  if (!deps || !orgId || !ids.length) { logRun({ ...result, orgId, at: new Date().toISOString() }); return result; }
  const today = deps.orgToday(await deps.orgTz(orgId));   // ORG_TZ_SEAM_OK
  try {
    // FIX-261: what the old rule stored is put right first, as history, or this change would look like the one that moved them.
    if (door !== "returned_gifts") await require("./returnedGifts").putRight(orgId).catch(e => console.error("[after-change]", e.message));
    if (recalc) await recalcDonorSummaryBatch(deps.query, ids, orgId);
    // FIX-60: a pledge is giving activity; an automatic Lapsed it outlived goes.
    if (deps.unlapseHeldByPledge) await deps.unlapseHeldByPledge(orgId, ids);
    const r = await rhythmFor(orgId, ids, { door: stamp, today });
    result.becameLate = r.becameLate;
    if (r.skipped.length) result.rhythmSkipped = r.skipped;   // TIDY-1: their gifts moved; the newer call writes
    const joins = await groupCrossings(orgId, ids, { door: stamp, today, fire: history ? null : fire });
    result.crossings = joins.crossings;
    // SCORES-1: the people it touched are rescored; history (an import, a
    // first read) asks for the one full pass, folded to the import's end.
    await deps.scheduleScores(orgId, history ? null : ids);
    // SCALE-2: the org's stored Home figures are recomputed off the request path.
    require("../orgs/orgSummary").scheduleRefresh(orgId);
    // INSIGHTS-2: and the org's Insights are rebuilt on the worker, folded per org.
    await require("../insights/store").schedule(orgId);
    // RECONCILE-1: a door that writes gifts re-checks the org's old reports
    // against Steward, once, a moment later ("Checked Oct 14, 2026").
    if (GIFT_DOORS.has(door)) require("../reports/reconcile").scheduleRecheck(orgId);
    // POLISH-3: a gift (or receipt) Atlas was waiting to record, now written
    // through any door, stops asking for its tap.
    if (!history) await require("../../routes/atlas").settleForDonors(orgId, ids).catch(e => console.error("[after-change] atlas settle:", e.message));
    if (joins.failed.length) throw new Error(`a journey did not start for ${joins.failed.length}: ${joins.failed[0]}`);   // FIX-265: last, so the rest is done; the queue tries again
  } catch (e) {
    console.error(`[after-change] ${door} for ${ids.length}:`, e.message);
    result.error = e.message;
  }
  result.ms = Date.now() - started;
  logRun({ ...result, orgId, at: new Date().toISOString() });
  return result;
}

// JOBS-1 · THE DOOR WRITES THE EVENT; A HANDLER RUNS THE STEP. afterChange()
// writes `donor.changed` (server/shared/outbox.js) and relays it onto the
// queue, and server/donors/handlers/afterChange.js runs afterChangeNow() for
// it, tried again when it fails. Inside an import's ambient transaction the
// event commits, or not, with the import. The totals (`recalc`) are part of the
// write, as recordGift's rollup is, so they are written here, before the
// answer; what follows them (rhythm, Drift, groups, scores, the stored
// figures) is the handler's. Whether a "joins a group" journey may start travels
// as `startsJourneys`: the door's mark above, or what the caller says (`starts`). A door whose own readout needs the step's answer before it
// is written (a giving-source read, a QuickBooks read, an import's recent
// gifts, all background work already) calls afterChangeNow() itself.
async function afterChange(orgId, donorIds, { door, history = false, starts = null, recalc = true, runTag = null } = {}) {
  const ids = [...new Set((donorIds || []).filter(Boolean))];
  const result = { door, history, recalc, donors: ids.length, crossings: [], becameLate: [], queued: false, ms: 0 };
  if (!deps || !orgId || !ids.length) return result;
  const started = Date.now();
  if (recalc) await recalcDonorSummaryBatch(deps.query, ids, orgId);
  if (DEATH_DOORS.has(door)) await require("../core/afterDeath").sweep(orgId).catch(e => console.error("[after-change] greetings:", e.message));   // FIX-302
  // FRESH-5 item 3: a stage Steward set to Lapsed that the change outlived goes before the answer, so the
  // Donors list's Stage and the profile's Current agree on the re-read (it waited for the queue, 4 s on
  // staging, and for an edited or restored gift it never went). The handler runs it again; it is a no-op then.
  if (!history && deps.unlapseHeldByPledge) await deps.unlapseHeldByPledge(orgId, ids).catch(e => console.error("[after-change] unlapse:", e.message));
  const OUTBOX = require("../shared/outbox");
  const id = await OUTBOX.write(orgId, "donor.changed", { door, history, runTag, startsJourneys: startsJourneys({ door, history, starts }) }, { donorIds: ids });
  await OUTBOX.relay([id]).catch(e => console.error("[after-change] relay (the sweep will):", e.message));
  return { ...result, queued: true, eventId: id, ms: Date.now() - started };
}

// For a door that writes one row at a time (a shift, a synced email, a
// check-in) and must not wait: the people are collected per org and door for
// a moment and the step runs ONCE for all of them, so a 1,000-row hours file
// is one recompute, not 1,000. Errors are logged, never thrown.
const COALESCE_MS = Number(process.env.AFTER_CHANGE_COALESCE_MS || 400);
const pending = new Map();
function afterChangeSoon(orgId, donorIds, opts = {}) {
  if (!orgId) return;
  const key = `${orgId}|${opts.door}|${opts.history ? 1 : 0}|${startsJourneys(opts) ? 1 : 0}`;
  let p = pending.get(key);
  if (!p) {
    p = { ids: new Set(), opts };
    pending.set(key, p);
    const t = setTimeout(() => {
      pending.delete(key);
      afterChange(orgId, [...p.ids], p.opts).catch(e => console.error("[after-change]", e.message));
    }, COALESCE_MS);
    if (t.unref) t.unref();
  }
  for (const id of donorIds || []) if (id) p.ids.add(id);
}

module.exports = { ACTOR, DOORS, STARTS_JOURNEYS, startsJourneys, COALESCE_MS, configure, afterChange, afterChangeNow, rhythmFor, afterChangeSoon, recalcDonorSummaryBatch, LOG };
