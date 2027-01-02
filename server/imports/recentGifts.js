// server/imports/recentGifts.js — an import's recent gifts, recorded after the file lands (the importRecent job).
//
// SPLIT-1: moved VERBATIM from routes/crm.js. Nothing in it changed.
//
// routes/crm.js mounts it before the route modules, and what its mount()
// returns is on ctx for every module mounted after it.
// mount() runs once at the end of boot with server.js's ctx and what the helper
// modules hand back. A relative require() or import() reads from this folder.
// Tests read it through readSource("server.js") (scripts/lib/readSource.js).

const { storedCentsOr0, toDollars } = require("../money/cents");
const { gate, SOURCE_WAIT_MS } = require("../connections/giftGate");   // FIX-139
const { askAgain } = require("../connections/sameGiftFile");
const { giftsByKey, deletedKeys } = require("../core/giftsByKey");   // FIX-163
const STEPS = require("../money/finishGift");
const OWED = require("./owedCredits");
const { namesSince } = require("./rowFacts");

function mount(ctx) {
const {
  IT, JQ, RECENT_WORK_ACTOR, importGiftExtras, kickRecentWork, orgToday, orgTz, query,
  recalcDonorSummaryBatch, recentJobs, recordGift, run, withAdvisoryLock, writeImportReadoutOnce,
  applyGiftAsMembershipRenewal, giftFactsNow, onPledgeSettled, recalcPledgePayment,
} = ctx;
const finishing = { query, run, applyGiftAsMembershipRenewal, giftFactsNow, onPledgeSettled, recalcPledgePayment };   // FIX-163

// Set-based recalc for MANY donors in ONE query — the import hang fix. The
// per-donor recalcDonorSummary loop was ~2 round trips per donor; at 1,500+
// donors that's thousands of sequential queries whose latency (small locally,
// large against a remote Supabase) made a big import appear to hang on
// "Importing…". This computes total/count/last-gift-date and the amount of the
// most-recent gift (tie-break by created_at) for the whole set at once, matching
// recalcDonorSummary's semantics exactly. No-op on an empty set.
// LIVE-1 — recent imported gifts go through recordGift several people at a
// time (RECENT_GIFT_LANES), each person's own gifts in date order on one lane,
// so "is this their first gift" and the person's totals stay exact while a
// file with hundreds of recent gifts does not wait on them one by one.
const RECENT_GIFT_LANES = 6;
// What a file's recent gifts could set off, read ONCE for the file: the
// triggers with a journey switched on, the sequences that are live, and the
// people with an open pledge or a membership a gift could renew. recordGift
// skips the checks that cannot fire, which takes a recent imported gift from
// about two dozen round trips to about half that.
async function importGiftContext(orgId) {
  const safe = p => p.catch(() => []);
  const [j, sq, pl, mb] = await Promise.all([
    safe(query(`SELECT DISTINCT trigger_key AS k FROM cultivation_templates WHERE org_id=? AND journey_enabled=true AND archived_at IS NULL AND trigger_key IS NOT NULL`, [orgId])),
    safe(query(`SELECT DISTINCT trigger AS k FROM sequences WHERE org_id=? AND status='active' AND tracks IS NOT NULL`, [orgId])),
    safe(query(`SELECT DISTINCT donor_id AS d FROM pledges WHERE org_id=? AND status='open'`, [orgId])),
    safe(query(`SELECT DISTINCT donor_id AS d FROM memberships WHERE org_id=? AND status IN ('active','grace')`, [orgId])),
  ]);
  return { armed: { journeys: new Set(j.map(r => r.k)), sequences: new Set(sq.map(r => r.k)) },
           pledgers: new Set(pl.map(r => r.d)), members: new Set(mb.map(r => r.d)) };
}
function recentGiftHints(ctx, donorId) {
  return { armed: ctx.armed,
           ...(ctx.pledgers.has(donorId) ? {} : { applyInstallment: false }),
           ...(ctx.members.has(donorId) ? {} : { membershipRenewal: false }) };
}

async function forEachByDonor(list, fn) {
  const byDonor = new Map();
  for (const g of list) { if (!byDonor.has(g.donorId)) byDonor.set(g.donorId, []); byDonor.get(g.donorId).push(g); }
  const queues = [...byDonor.values()].map(q => q.sort((a, b) => String(a.date).localeCompare(String(b.date))));
  let next = 0;
  const lane = async () => { while (next < queues.length) { const q = queues[next++]; for (const g of q) await fn(g); } };
  await Promise.all(Array.from({ length: Math.min(RECENT_GIFT_LANES, queues.length) }, lane));
}
// The job never writes beside an import request for the same org: a chunked
// file sends its next chunk while the job works on the last one, and the two
// writing the same people at once deadlocked (import2-history, the battery).
// So the job waits until no import request for the org is in flight, then
// takes the import's own advisory lock for one small batch at a time; a new
// chunk's transaction waits for at most that one batch.
const RECENT_BATCH = 50;
// POLISH-6 (W-1107-Finance-40X): a short pause between batches, so a big file's
// background work leaves room for every other request (the institutional rule:
// small transactions, a pause between them, one import's work per org at a time,
// which the import lock below already makes so).
const BATCH_PAUSE_MS = () => Math.max(0, Number(process.env.IMPORT_BATCH_PAUSE_MS ?? 100));
// FIX-237: a request touches its mark while its server lives (runSaved.js), so one that stopped holds this up for a minute, not ten. Going on
// is safe: the import lock is taken for every batch, and each gift has its work row's own key (keyOf).
async function importsIdle(orgId) {
  for (;;) {
    const busy = await query(`SELECT 1 FROM import_in_flight WHERE org_id=? AND started_at > NOW() - INTERVAL '10 minutes'
      AND (beat_at IS NULL OR beat_at > NOW() - INTERVAL '1 minute') LIMIT 1`, [orgId]);
    if (!busy.length) return;
    await new Promise(r => setTimeout(r, 250));
  }
}
// FIX-163 · A STOP PARTWAY ADDS NOTHING TWICE AND LOSES NOTHING. A deploy or a crash can end this between any two statements,
// and the job starts again from the work rows that are left. So every row stays until the end, in batches of 50:
//   1. each gift, under a key made from its work row (keyOf). A row whose gift is in already isn't written again. Two real
//      gifts of one amount, person and day are two work rows, so two keys: nothing here compares person, amount and day.
//      One that was in and stopped before its last step (its pledge payment, its renewal: finishGift.js) gets the rest here,
//      in its place among that person's gifts, so a pledge that was paid reads as paid again at once.
//   2. only when no gift is left to write, what the rows said: her own fields, who else to credit, whose memory, which company
//      matches. It can name a person or a company's check that is further down the file, or in the file's next part.
//   3. in one statement with the end of each batch of 2, its rows are cleared and what went wrong with them is kept
// Stopped anywhere, the rows left come round again; the gifts are found by their keys and 2 is safe to write twice. `done` is
// the rows whose gift has been seen to, so it is worked out from the ones that haven't, never added to.
const keyOf = g => `import-work:${g._workId}`;
const MAX_ERRORS = 200;

JQ.handle("importRecent", async ({ orgId, runId }) => {
  const job = { cancelled: false };
  recentJobs.set(runId, job);
  try { await runRecentWork(orgId, runId, job); }
  finally { recentJobs.delete(runId); }
});

// FIX-138: a gift that wasn't saved says whose it is and how much. The id only: GET /imports/:id/progress reads the name as it is now.
const whose = g => ({ rows: `recent gift ${g.date}`, donorId: g.donorId, amount: toDollars(storedCentsOr0(g.amount)) });
// What the rows said about their gifts. mine: [{ giftId, g }]. One credit after another: two rows naming the same new person at
// the same moment would make them twice.
async function writeFacts(orgId, mine, failed, names) {
  const answers = mine.filter(x => x.g.customFields && Object.keys(x.g.customFields).length);
  await require("../core/importedGift").answers(run, orgId, answers.map(x => ({ giftId: x.giftId, customFields: x.g.customFields })));
  const credits = mine.filter(x => x.g.credit);
  if (!credits.length) return;
  try { await importGiftExtras(orgId, credits, RECENT_WORK_ACTOR, names); }
  catch {   // one of them can't be written: each on its own, so the rest still are
    for (const x of credits) await importGiftExtras(orgId, [x], RECENT_WORK_ACTOR, names).catch(e => { console.error("[import-recent] credit:", e.message); failed(x.g, e.message, { saved: true }); });
  }
}

async function undone(runId, job) {   // Undo may come from another process: the run's own row says so
  if (!job.cancelled) { const [st] = await query(`SELECT status FROM import_recent_jobs WHERE import_id=?`, [runId]); job.cancelled = !st || st.status === "cancelled"; }
  return job.cancelled;
}
// The credits of the file's older gifts that a stop left (owedCredits.js). Listed first, then no import may be in flight: what is
// still there belongs to a request that ended, never to one that is writing it now.
async function olderCredits(orgId, runId, job) {
  const ids = await OWED.owed(query, orgId, runId);
  if (!ids.length) return;
  await importsIdle(orgId);
  const names = new Map(), wrong = [];
  const failed = (g, e, more) => wrong.push({ ...whose(g), rows: `gift ${g.date}`, ...more, error: e });
  await OWED.writeAll({ query, run, withAdvisoryLock }, { orgId, importId: runId, ids, write: async list => {
    await namesSince(query, orgId, list.map(x => x.g.credit), list[0].since, names);   // somebody merged while Steward was stopped is the record that was kept
    await writeFacts(orgId, list, failed, names);
  }, stopped: () => undone(runId, job) });
  if (wrong.length) await run("UPDATE import_recent_jobs SET errors = errors || ?::jsonb WHERE import_id=? AND org_id=?", [JSON.stringify(wrong.slice(0, MAX_ERRORS)), runId, orgId]);
}

async function runRecentWork(orgId, runId, job) {
  const [jr] = await query(`SELECT * FROM import_recent_jobs WHERE import_id=? AND org_id=?`, [runId, orgId]);
  if (!jr || jr.status === "cancelled") return;
  const thanks = IT.cleanAnswer(typeof jr.thanks === "string" ? JSON.parse(jr.thanks) : jr.thanks);
  const today = orgToday(await orgTz(orgId));   // ORG_TZ_SEAM_OK
  const gctx = await importGiftContext(orgId);
  // Seen to by this run of the job, by work row: what went wrong with it, or null. `after`: the gifts are read from here on.
  const seen = new Map(), deleted = await deletedKeys(query, orgId, runId);   // she deleted it while Steward was stopped: it stays deleted
  const names = new Map();   // the people the rows named, looked up once
  let firstBatch = true, errorsKept = 0, after = 0;
  // The gifts of these work rows that are in: work row id -> gift id.
  const written = async list => {
    const at = await giftsByKey(query, orgId, list.map(keyOf));
    return new Map(list.filter(g => at.has(keyOf(g))).map(g => [g._workId, at.get(keyOf(g))]));
  };
  const batchFrom = async seq => (await query(`SELECT id, seq, gift, created_at::text AS since FROM import_recent_work WHERE import_id=? AND org_id=? AND seq > ? ORDER BY seq LIMIT ${RECENT_BATCH}`, [runId, orgId, seq]))
    .map(r => ({ ...(typeof r.gift === "string" ? JSON.parse(r.gift) : r.gift), _workId: r.id, _since: r.since, _seq: Number(r.seq) }));
  const failed = (g, e, more) => seen.set(g._workId, { ...whose(g), ...more, error: e });   // more: asked, or saved (the gift is in, its credit isn't)
  // 1. The gifts of one batch.
  const writeGifts = async list => {
    // The totals of the people these land on are brought up to date FIRST,
    // so recordGift's "is this their first gift" reads the file's older gifts.
    await recalcDonorSummaryBatch(list.map(g => g.donorId), orgId).catch(e => console.error("[import-recent] recalc:", e.message));
    const already = await written(list), owed = await STEPS.unfinished(query, orgId, runId, [...already.values()]);
    await forEachByDonor(list, async g => {
      if (job.cancelled || seen.has(g._workId)) return;
      seen.set(g._workId, null);
      if (already.has(g._workId)) {
        const ev = owed.get(already.get(g._workId)), wrong = ev ? await STEPS.finish(finishing, orgId, ev).catch(e => [e.message]) : [];
        if (wrong.length) failed(g, wrong.join(" "));
        return;
      }
      if (deleted.has(keyOf(g))) return;
      try {
        const isNew = IT.treatAsNew(thanks, g.amount);
        // FIX-139: asked again and written in one turn at the gate. The import's lock is held already: import, then gate.
        const w = await gate(orgId, g.amount * 100, async leave => {
        const asked = await askAgain({ query, run }, { orgId, importId: runId, gift: g, since: g._since, day: today, who: { id: jr.created_by, name: jr.created_by_name } });
        if (asked) return { asked };
        await require("../shared/raceHold").at(`gift-gap:recent:${orgId}`);
        return recordGift({
          orgId, donorId: g.donorId, amount: g.amount, date: g.date, type: g.type, campaign: g.campaign,
          campaignId: g.campaignId, eventId: g.eventId || null, notes: g.notes, fundId: g.fundId, paymentMethod: g.paymentMethod,
          externalId: g.externalId || null, conflict: g.externalId ? "external" : "idempotency", idempotencyKey: keyOf(g),   // FIX-163
          importId: runId, history: true, today, alreadyThanked: !isNew,
          onSaved: leave,
          post: false,             // BUILD-83 Part 6: an import never posts to the ledger
          actorId: jr.created_by, actorName: jr.created_by_name, source: "csv-import",
          door: "csv_import", afterChange: false,   // the step runs once for the whole run below
          ...recentGiftHints(gctx, g.donorId), ...(g.pays === undefined ? {} : { applyInstallment: g.pays, pledgePart: g.pledgePart || null }),   // FIX-269: said for the whole file, before it was queued
        });
        }, { waitMs: SOURCE_WAIT_MS });
        // JOBS-1: the draft is the gift's event's handler; GET /imports/:id/progress counts the drafts that exist.
        if (w.asked) failed(g, `${w.asked} Steward asks before adding it.`, { asked: true });
      } catch (e) {
        console.error("[import-recent] gift:", e.message);
        failed(g, e.message);
      }
    });
    if (job.cancelled) return;
    names.clear();   // these gifts' part of the file may have brought some of them
    after = list[list.length - 1]._seq;
    await run(`UPDATE import_recent_jobs SET done = GREATEST(done, total - (SELECT COUNT(*) FROM import_recent_work WHERE import_id=? AND org_id=? AND seq > ?)::int) WHERE import_id=? AND org_id=?`,
      [runId, orgId, after, runId, orgId]);
  };
  // 2 and 3. What one batch's rows said, and the rows cleared.
  const finishRows = async list => {
    await require("../shared/raceHold").at(`import-facts:${runId}`);
    // A gift that was here before by its own ID has no key of ours: nothing is added to it.
    const ours = await written(list);
    const credits = list.map(g => g.credit).filter(Boolean);
    if (credits.length) await namesSince(query, orgId, credits, list[0]._since, names);
    await writeFacts(orgId, list.filter(g => ours.has(g._workId)).map(g => ({ giftId: ours.get(g._workId), g })), failed, names);
    await require("../shared/raceHold").at(`import-rows:${runId}`);
    const kept = list.map(g => seen.get(g._workId)).filter(Boolean).slice(0, MAX_ERRORS - errorsKept); errorsKept += kept.length;
    await run(`WITH gone AS (DELETE FROM import_recent_work WHERE org_id=? AND id = ANY(?::text[]))
      UPDATE import_recent_jobs SET errors = errors || ?::jsonb WHERE import_id=? AND org_id=?`, [orgId, list.map(g => g._workId), JSON.stringify(kept), runId, orgId]);
  };
  for (;;) {
    if (job.cancelled) break;
    if (await undone(runId, job)) break;
    await importsIdle(orgId);
    if (!firstBatch && BATCH_PAUSE_MS()) await new Promise(r => setTimeout(r, BATCH_PAUSE_MS()));   // POLISH-6
    const gifts = await batchFrom(after), list = gifts.length ? gifts : await batchFrom(0);
    if (!list.length) break;
    // Another part of the file came in while rows were being cleared, and its numbers may start again: its gifts come first.
    if (!gifts.length && list.some(g => !seen.has(g._workId))) { after = 0; continue; }
    await withAdvisoryLock(`import:${orgId}`, () => (gifts.length ? writeGifts(list) : finishRows(list)));
    if (job.cancelled) return;   // Undo clears the rows, and these gifts with them
    if (!gifts.length) {
      if (list.length < RECENT_BATCH) after = 0;   // all cleared: a part that comes in now starts at 1 again
      await require("../shared/raceHold").at(`import-cleared:${runId}`);
    }
    // FLAKE-2: TEST_MODE only, a suite can hold the work here (testHold.js)
    if (firstBatch) { firstBatch = false; await require("./testHold").atFirstBatch(withAdvisoryLock, runId); }
  }
  await require("../core/importPeople").gaveDonorRole(run, orgId, runId);   // FIX-95
  if (job.cancelled) return;
  await olderCredits(orgId, runId, job);
  if (job.cancelled) return;
  // The one after-change step, once for everybody the run touched so far:
  // its gifts' people and the people it created.
  const [tj] = await query(`SELECT touched FROM import_recent_jobs WHERE import_id=?`, [runId]);
  const touchedRaw = tj ? (typeof tj.touched === "string" ? JSON.parse(tj.touched) : tj.touched) : [];
  const fromGifts = (await query(`SELECT DISTINCT donor_id AS id FROM gifts WHERE org_id=? AND import_id=?`, [orgId, runId])).map(r => r.id);
  const touched = [...new Set([...(touchedRaw || []), ...fromGifts])];
  await importsIdle(orgId);
  await withAdvisoryLock(`import:${orgId}`, () => require("../effects/afterChange").afterChangeNow(orgId, touched, { door: "csv_import", history: true, runTag: runId }))
    .catch(e => console.error("[import-recent] after-change:", e.message));
  const left = await query(`SELECT 1 FROM import_recent_work WHERE import_id=? LIMIT 1`, [runId]);
  if (left.length || job.cancelled) return;   // another chunk arrived; the loop runs again
  // Done, then the readout, then finished: the screen reads "done" only once
  // finished_at is set, so it never shows a finished run without its readout.
  await require("../core/signals").together(async () => {   // SIGNALS-1
    await run(`UPDATE import_recent_jobs SET status='done', finished_at=NULL WHERE import_id=? AND status='running'`, [runId]);
    await require("../core/importSignals").landed(orgId, runId, { id: jr.created_by || "system:import", name: jr.created_by_name || null });
  });
  await writeImportReadoutOnce(orgId, runId).catch(e => console.error("[readout] import job:", e.message));
  await run(`UPDATE import_recent_jobs SET finished_at=NOW() WHERE import_id=? AND status='done'`, [runId]);
}

// A run that was mid-way when SCALE-1 deployed has no queue row yet. Each one
// still running is enqueued once at boot (a second enqueue of a waiting key
// is a no-op, so every replica doing this is harmless).
async function resumeRecentWork() {
  const jobs = await query(`SELECT import_id, org_id FROM import_recent_jobs WHERE status='running'`).catch(() => []);
  for (const j of jobs) kickRecentWork(j.org_id, j.import_id);
}
require("../jobs/bootGate").afterMigrations(() => { resumeRecentWork().catch(e => console.error("[import-recent] resume:", e.message)); }, 8000, { unref: true });   // FIX-51
return {  };
}

module.exports = { mount };
