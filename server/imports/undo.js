// server/imports/undo.js · IMPORT-7. AN IMPORT'S ONE UNDO, MOVED HERE FROM
// server/imports/routes.js when the big Undo went on the queue (that file
// would have passed 1,500 lines). routes/crm.js mounts it straight after
// routes.js, so the routes keep their order, and routes.js hands it the
// shapes, windows and the two steps it shares (ctx.importUndoParts).
// mount() runs once at the end of boot with server.js's ctx and what the helper
// modules hand back. A relative require() or import() reads from this folder.
"use strict";
const express = require("express");
const JQ = require("../jobs/jobQueue");
const BJ = require("./bigJobs");   // FIX-71: a big undo on Home, in the bell, and told to who started it

const routers = {
  r1: express.Router(),
};

function mount(ctx) {
const {
  DEPOSIT_REVERSE_HOURS, UNDO_NOT_YOURS, actor, checkWriteAccess, markDonorsForGeocoding, mayUndoImport, orgToday, orgTz, query,
  recalcPledgePayment, recomputeScoresForOrg, requireAuth, run, withAdvisoryLock, wrap,
} = ctx;
const tell = { query, notifyUserOnce: ctx.notifyUserOnce, appUrl: require("../shared/publicUrl").publicAppUrl() };
BJ.mount(routers.r1, { query, requireAuth, wrap });
const { cancelRecentWork, stopImportJourneys, WHOLE_IMPORT_SHAPES, SHAPE_REVERSE_HOURS } = ctx.importUndoParts;
const app = routers.r1;

// HARDEN-1: ONE UNDO. Two presses of "Yes, undo it" (a double-click, a retry
// after the answer was lost, a second tab) both read reversed_at as empty and
// both ran the whole undo, each answering "Undone. 40 gifts removed". The undo
// of one run now waits for any other undo of that run, then reads
// reversed_at again, so the second press is told it was already undone. Its
// own key, not `import:<org>`: the recent-gift work holds that one and the
// undo waits for that work (cancelRecentWork), which would wait forever.
//
// IMPORT-7 · A BIG UNDO FINISHES OR FAILS, NEVER HANGS. On 3 Nov a CI shard
// hung twice at perf-app's Undo of the 25,000-person workbook: one request,
// no limit, so a slow run held the request (and the shard) with nothing to
// say. Now an import of more than UNDO_INLINE_MAX rows (its gifts, its
// pledges and the people it made) is undone by the `importUndo` job on the
// queue, with its progress on `imports.undo_state`, and the answer is a 202
// the screen follows (GET /imports/:id/undo-status). Under that it runs in
// the request, with a time limit: past UNDO_INLINE_MS it stops at its next
// step and hands the rest to the same job. The undo is not one transaction,
// so before anything is removed the people and pledges it must recompute, and
// what it has removed so far, are written to undo_state: the job picks up
// from there and its sentence counts the whole undo, not the part it did.
const UNDO_INLINE_MAX = 5000;
const UNDO_INLINE_MS = () => Math.max(1, Number(process.env.IMPORT_UNDO_INLINE_MS) || 20000);
const UNDO_JOB_TIMEOUT_MS = 30 * 60 * 1000;
const UNDO_CHUNK = 2000;
class UndoHandOff extends Error {}
const stateOf = imp => (imp && imp.undo_state ? (typeof imp.undo_state === "string" ? JSON.parse(imp.undo_state) : imp.undo_state) : {});
const saveState = (orgId, id, patch, by = run) => by(`UPDATE imports SET undo_state = COALESCE(undo_state, '{}'::jsonb) || ?::jsonb WHERE id=? AND org_id=?`,
  [JSON.stringify(patch), id, orgId]);

// FIX-71: what a later run picks up from, written once each, beside the state and never in it: the progress written with
// every batch, and read by every look at it, carried 100,000 ids.
const saveCarry = (orgId, id, patch) => run(`UPDATE imports SET undo_carry = COALESCE(undo_carry, '{}'::jsonb) || ?::jsonb WHERE id=? AND org_id=?`,
  [JSON.stringify(patch), id, orgId]);
const carryOf = imp => { const c = imp && imp.undo_carry; return { ...(stateOf(imp)), ...(c ? (typeof c === "string" ? JSON.parse(c) : c) : {}) }; };   // an undo begun before this kept them in the state

// What the screen reads while a queued undo runs. A GET, and it writes nothing.
async function undoStatus(orgId, imp) {
  const st = stateOf(imp);
  const [job] = st.jobId ? await query("SELECT status, attempts, last_error FROM job_queue WHERE id=?", [st.jobId]) : [];
  // FLAKE-2: "done" only once the result is written with it. A run that set
  // reversed_at and was still finishing read as done with no count.
  const status = imp.reversed_at && st.status !== "running" ? "done" : st.status === "failed" || (job && job.status === "dead") ? "failed" : st.status === "running" ? "running" : "none";
  const done = Number(st.done) || 0, total = Number(st.total) || 0;
  const o = st.overall || null, left = status === "running" && o ? BJ.leftWords(BJ.minutesLeft(o)) : "";   // FIX-71: the whole undo, not one step of it
  return {
    status, percent: status === "running" && o && o.total ? Math.min(99, Math.floor((o.done / o.total) * 100)) : null, job: !!st.jobId, phase: st.phase || null, done, total, reversedAt: imp.reversed_at || null,
    result: status === "done" ? st.result || { reversed: true, sentence: "Undone. The whole import was removed." } : null,
    error: status === "failed" ? (st.error || (job && job.last_error) || "The undo stopped.") : null,
    sentence: status === "running" ? `Undoing: ${st.phase || "waiting for its turn"}${total ? `, ${done.toLocaleString("en-US")} of ${total.toLocaleString("en-US")}` : ""}.${left ? " " + left : ""}`
      : status === "failed" ? `The undo stopped before it finished: ${st.error || (job && job.last_error) || "no reason was given"}. Press Undo again to finish it; nothing is removed twice.`
      : status === "done" ? ((st.result && st.result.sentence) || "Undone. The whole import was removed.") : null,
  };
}
app.get("/imports/:id/undo-status", requireAuth, wrap(async (req, res) => {
  const [imp] = await query("SELECT id, reversed_at, undo_state FROM imports WHERE id=? AND org_id=?", [req.params.id, req.user.orgId]);
  if (!imp) return res.status(404).json({ error: "not_found", message: "That import is not on this organization." });
  res.json(await undoStatus(req.user.orgId, imp));
}));

// The rows an undo removes, counted before it starts.
async function undoSize(orgId, id) {
  const [r] = await query(`SELECT (SELECT COUNT(*) FROM gifts WHERE org_id=? AND import_id=?)::int
                                + (SELECT COUNT(*) FROM pledges WHERE org_id=? AND import_id=?)::int
                                + (SELECT COUNT(*) FROM donors WHERE org_id=? AND created_import_id=?)::int AS n`, [orgId, id, orgId, id, orgId, id]);
  return Number(r && r.n) || 0;
}
async function handOff(orgId, id, who, size, alsoMove = false, voidReceipts = false) {
  const jobId = await JQ.enqueue({ name: "importUndo", orgId, key: `importUndo:${id}`, payload: { orgId, importId: id, who: { id: who.id, name: who.name }, alsoMove: !!alsoMove, voidReceipts: !!voidReceipts }, priority: 2 });
  const [w] = jobId ? [{ id: jobId }] : await query(`SELECT id FROM job_queue WHERE key=? AND status IN ('waiting','running') ORDER BY created_at DESC LIMIT 1`, [`importUndo:${id}`]);
  await saveState(orgId, id, { status: "running", jobId: (w && w.id) || null, phase: "waiting for its turn", done: 0, total: size, size, overall: null, error: null, queuedAt: new Date().toISOString() });
  const [imp] = await query("SELECT id, reversed_at, undo_state FROM imports WHERE id=? AND org_id=?", [id, orgId]);
  return { status: 202, body: { ...(await undoStatus(orgId, imp)), queued: true } };
}

app.post("/imports/:id/reverse", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const orgId = req.user.orgId, id = req.params.id;
  const moved = [];   // INTEGRITY-3: everyone this request moved, one audit row each
  const onMoved = async m => { moved.push(...m); };
  const out = await withAdvisoryLock(`import-undo:${orgId}:${id}`, async () => {
    const [imp] = await query("SELECT * FROM imports WHERE id=? AND org_id=?", [id, orgId]);
    const refused = await undoRefusal(req, imp);
    if (refused) return refused;
    const st = stateOf(imp);
    // already on the queue: the same undo, followed by the screen
    if (st.status === "running" && st.jobId) {
      const [j] = await query("SELECT status FROM job_queue WHERE id=?", [st.jobId]);
      if (j && (j.status === "waiting" || j.status === "running")) return { status: 202, body: { ...(await undoStatus(orgId, imp)), queued: true } };
    }
    const size = await undoSize(orgId, id);
    const alsoMove = !!(req.body && req.body.alsoMove === true);   // INTEGRITY-2: her choice in the confirm
    // SENDS-3 item 5: moving people with live receipts asks first, once for the batch; yes voids them.
    const voidReceipts = alsoMove && req.body.voidReceipts === true;
    if (alsoMove && !voidReceipts) {
      const mr = await require("./undoReceipts").moveReceipts(query, orgId, imp);
      if (mr.receipts > 0 && req.audit && req.audit.skip) req.audit.skip("a refused undo changes nothing");
      if (mr.receipts > 0) return { status: 409, body: { error: "receipts_live", receipts: mr.receipts, people: mr.people, receiptQuestion: mr.receiptQuestion,
        message: `${mr.receiptQuestion.question} Nothing was undone yet.`, sentence: `${mr.receiptQuestion.question} Nothing was undone yet.` } };
    }
    if (size > UNDO_INLINE_MAX) return handOff(orgId, id, actor(req), size, alsoMove, voidReceipts);
    try { return await require("../core/afterDeath").around(orgId, () => undoImport(orgId, imp, actor(req), { deadline: Date.now() + UNDO_INLINE_MS(), alsoMove, voidReceipts, onMoved })); }   // FIX-302
    catch (e) {
      if (e instanceof UndoHandOff) return handOff(orgId, id, actor(req), size, alsoMove, voidReceipts);
      await saveState(orgId, id, { status: "failed", error: String(e.message || e).slice(0, 300) }).catch(() => {});
      throw e;
    }
  });
  if (out.status === 200) await require("../../routes/dataHealth").recheckSoon(orgId, "undo");   // FIX-59: Data health is current
  if (moved.length && req.audit) req.audit.perRecord(require("./undoMoves").rowsFor(id, moved));
  res.status(out.status).json(out.body);
}));
JQ.handle("importUndo", async (payload) => {
  const { orgId, importId: id, who, alsoMove, voidReceipts } = payload || {};
  if (!orgId || !id) return { skipped: true };
  return withAdvisoryLock(`import-undo:${orgId}:${id}`, async () => {
    const [imp] = await query("SELECT * FROM imports WHERE id=? AND org_id=?", [id, orgId]);
    if (!imp || imp.reversed_at) return { skipped: true };
    let last = 0;
    // FIX-71: how far the whole undo is, for the card on Home, beside the step it is on. `from` is this attempt's own start, so a
    // second try's estimate is not slowed by the wait before it.
    const size = Number(stateOf(imp).size) || 0, before = Number((stateOf(imp).overall || {}).done) || 0; let overall = null;
    const onSizes = parts => { const at = new Date().toISOString(), go = BJ.undoProgress({ size, ...parts }, { at, done: 0 }); let first = null;
      overall = (phase, n) => { const o = go(phase, n); if (first == null) first = o.done; return { ...o, done: Math.max(before, o.done), from: { at, done: Math.max(before, first) } }; }; };
    const onProgress = async (phase, done, total) => {
      if (Date.now() - last < 500) return;
      last = Date.now();
      await saveState(orgId, id, { phase, done, total, ...(overall ? { overall: overall(phase, done) } : {}) });
    };
    try {
      const actorOf = who || { id: "system:import-undo", name: "Steward (undo)" };
      // INTEGRITY-3: on the queue the job writes each person's row as they move
      const onMoved = m => require("./undoMoves").writeRows(orgId, actorOf, id, m);
      const { result: out, trips } = await require("../../db").countRoundTrips(() => require("../core/afterDeath").around(orgId, () => undoImport(orgId, imp, actorOf, { onProgress, onSizes, alsoMove: !!alsoMove, voidReceipts: !!voidReceipts, onMoved })));
      if (trips != null) await saveState(orgId, id, { roundTrips: trips });   // FIX-71: TEST_MODE only, as an import's job says
      if (out.status !== 200) await saveState(orgId, id, { status: "failed", error: out.body.message || out.body.error });
      else await require("../../routes/dataHealth").recheckSoon(orgId, "undo");
      if (size > BJ.BIG_ROWS) await BJ.tellStarter(tell, orgId, `undo:${id}`, actorOf.id).catch(e => console.error("[imports] telling the starter:", e.message));   // FIX-71: once, when it ends
      return { status: out.status };
    } catch (e) {
      await saveState(orgId, id, { error: String(e.message || e).slice(0, 300) }).catch(() => {});
      throw e;   // the queue tries again; Undo picks up where it stopped
    }
  });
}, { timeoutMs: UNDO_JOB_TIMEOUT_MS });

async function undoRefusal(req, imp) {
  if (!imp) return { status: 404, body: { error: "not_found", message: "That import is not on this organization." } };
  if (!WHOLE_IMPORT_SHAPES.has(imp.shape)) {
    return { status: 400, body: { error: "shape_not_reversible",
      message: "A deposit, a gift file, and a file with one row per gift reverse as a whole. Any other import is undone gift by gift, on the record." } };
  }
  if (!(await mayUndoImport(req, imp.actor_user_id))) return { status: 403, body: { error: "not_yours", message: UNDO_NOT_YOURS } };
  if (imp.reversed_at) return { status: 409, body: { error: "already_reversed", reversedAt: imp.reversed_at } };
  const st = stateOf(imp);
  const windowHours = SHAPE_REVERSE_HOURS[imp.shape] || DEPOSIT_REVERSE_HOURS;
  const ageHours = (Date.now() - new Date(imp.committed_at).getTime()) / 3600e3;
  // an undo already begun is finished, whatever the clock says now
  if (ageHours > windowHours && !st.status) {
    const what = imp.shape === "deposit" ? "deposit" : "import";
    return { status: 409, body: { error: "window_closed",
      message: `This ${what} was recorded ${Math.round(ageHours)} hours ago. It reverses as a whole for ${Math.round(windowHours)} hours; after that, correct it gift by gift so the correction is visible on the record.` } };
  }
  return null;
}

// FIX-270: a membership one of these gifts renewed goes back to the term before. A slip being recorded holds its people and then
// takes their membership's turn; this takes the turn first, so while there is one to give back the two go one after the other.
async function membershipsBack(client, orgId, giftIds) {
  const DB = require("../../db"), T = require("../core/renewalBack"), byGift = { source: "payment" };
  const x = { query: (s, a) => DB.queryTx(client, s, a), run: (s, a) => DB.runTx(client, s, a) }, is = await T.find(x, orgId, giftIds, byGift);
  if (!is.back) return { back: [], kept: is.kept };
  await x.query("SELECT pg_advisory_xact_lock(hashtext(?))", [`deposit:${orgId}`]);   // server/imports/gifts.js
  return T.giveBack(x, orgId, giftIds, byGift);
}

async function undoImport(orgId, imp, who, { deadline = null, onProgress = null, onSizes = null, alsoMove = false, voidReceipts = false, onMoved = async () => {} } = {}) {
  const id = imp.id;
  const st = carryOf(imp);
  const removed = { gifts: 0, pledges: 0, interactions: 0, tasks: 0, journeys: 0, people: 0, alreadyDeleted: 0, backToTrash: 0, movedToo: 0, discarded: 0, ...(st.removed || {}) };
  // a step boundary: past the request's limit, the rest goes to the queue
  const step = async (phase, done = 0, total = 0) => {
    if (deadline && Date.now() > deadline) throw new UndoHandOff();
    if (onProgress) await onProgress(phase, done, total);
  };
  const keep = async () => saveState(orgId, id, { removed });
  if (!st.status) await saveState(orgId, id, { status: "running", startedAt: new Date().toISOString() });

  // FIX-37: undo while the recent-gift work runs: stop it first, so nothing
  // is written after the undo has read what to remove.
  await cancelRecentWork(orgId, id);
  // FIX-80 item 3: and what its gifts left waiting on the queue (their drafts, journeys, the after-change step)
  // is closed as not needed, never run one by one to find each gift gone.
  await require("../shared/outbox").closeImport(orgId, id);
  // IMPORT-14: what each person holds from this file, read before it goes, so the trash says what Restore gives back
  const giftsByPerson = st.giftsByPerson || await require("../donors/restoreWords").removedByPerson(query, orgId, id);
  if (!st.giftsByPerson) await saveCarry(orgId, id, { giftsByPerson });
  const gifts = await query("SELECT id, donor_id, pledge_id FROM gifts WHERE org_id=? AND import_id=?", [orgId, id]);
  const giftIds = gifts.map(g => g.id);
  // LIVE-1 — the journeys this import's gifts started are stopped and taken
  // away (an undo is as if the file never came), their open step closed; and
  // the readout it wrote is removed.
  // FIX-270: what its gifts started goes first (server/core/giftStarts.js): their journeys, a deposit's too, and their email sequences.
  // Whose they are is kept before anything stops, so a run that picks this up later still says all of it.
  const STARTS = require("../core/giftStarts"), db = { query, run }, itsGifts = [...new Set([...(st.startGifts || []), ...giftIds])];
  const uniq = xs => [...new Map(xs.map(x => [x.id, x])).values()], started = { plans: [], enrollments: [], resumes: [], emailed: [], ...(st.started || {}) };
  const alsoStarted = async t => { for (const k of Object.keys(started)) started[k] = uniq([...started[k], ...t[k]]); await saveCarry(orgId, id, { startGifts: itsGifts, started }); };
  const startsOut = async () => alsoStarted(await STARTS.takeOut(db, orgId, itsGifts, who, { between: () => step("stopping what its gifts started") }));
  if (itsGifts.length) { await alsoStarted(await STARTS.find(db, orgId, itsGifts)); await startsOut(); }
  removed.journeys += await stopImportJourneys(orgId, id, who);
  await run(`UPDATE readouts SET removed_at=NOW() WHERE org_id=? AND source_kind='import' AND source_id=? AND removed_at IS NULL`,
    [orgId, id]);
  // IMPORT-7: who to recompute is kept before anything goes, so a run that
  // picks this up later still recomputes the people whose gifts are gone
  // HONOR-1: the gift IDs this import wrote are marked undone and kept, never removed with the gifts
  if (!st.giftIdsMarked) { await require("./giftIdLedger").markUndone(query, orgId, id, who); await saveState(orgId, id, { removed, giftIdsMarked: true }); }
  const GONE = require("../core/giftsGone"), keptBy = (await GONE.pointing(query, orgId, giftIds)).pledges || [];   // FIX-64: recomputed below too
  const pledgeIds = [...new Set([...(st.pledgeIds || []), ...gifts.map(g => g.pledge_id).filter(Boolean), ...keptBy])];
  const donorIds = [...new Set([...(st.donorIds || []), ...gifts.map(g => g.donor_id)])];
  const known = new Set(donorIds), alsoRecompute = ids => { for (const d of ids) if (d && !known.has(d)) { known.add(d); donorIds.push(d); } };   // FIX-71: a Set, never includes() over 100,000 ids
  await saveCarry(orgId, id, { donorIds, pledgeIds });
  await require("../core/keptAddresses").forget(run, orgId, id);   // FIX-189: first, so nobody added while this runs is marked from it
  const PEOPLE = require("../core/importPeople"), changed = await PEOPLE.source(query, orgId, imp);   // FIX-95: everyone already here this import changed
  if (onSizes) {   // FIX-71: the size of each step, so the whole has one progress
    const [made] = await query("SELECT COUNT(*)::int AS n FROM donors WHERE org_id=? AND created_import_id=?", [orgId, id]);
    onSizes({ gifts: giftIds.length, put: changed.ids.length, people: Number(made.n) || 0, totals: donorIds.length });
  }
  const OWES = require("../core/pledgePaid").rule(), paidOnOthers = st.paidOnOthers || await OWES.paidByImport(query, orgId, id);   // FIX-269
  if (!st.paidOnOthers) await saveCarry(orgId, id, { paidOnOthers });
  for (let k = 0; k < giftIds.length; k += UNDO_CHUNK) {
    await step("removing gifts", k, giftIds.length);
    const chunk = giftIds.slice(k, k + UNDO_CHUNK);
    // FLOWS-14 (W-1115-Finance-07X): one transaction per chunk, and a refund recorded
    // against one of these gifts goes with it (refundPairs.js), never left standing alone.
    const PAIRS = require("../donors/refundPairs");
    const gone = await require("../../db").withTransaction(async (client) => {
      const x = PAIRS.onClient(client);
      const terms = await membershipsBack(client, orgId, chunk);   // FIX-270: first, before any row of the gifts is held
      await require("../donors/manyGifts").holdGifts((sql, args) => require("../../db").queryTx(client, sql, args), orgId, chunk);   // FIX-212: with the pledges they pay, first, as every door takes them
      await x("UPDATE pledge_installments SET paid_gift_id=NULL, paid_at=NULL WHERE org_id=$1 AND paid_gift_id = ANY($2::text[])", [orgId, chunk]);
      await GONE.letGo(x, orgId, chunk);   // FIX-64 item 5: a pledge one of these gifts kept points at it, and the undo stopped half way
      const refunds = await PAIRS.removeRefundsOf(x, orgId, chunk);
      await x("DELETE FROM thank_you_drafts WHERE org_id=$1 AND gift_id = ANY($2::text[])", [orgId, chunk]);
      await x("DELETE FROM fin_transactions WHERE org_id=$1 AND gift_id = ANY($2::text[])", [orgId, chunk]);
      await x("DELETE FROM interactions WHERE org_id=$1 AND gift_id = ANY($2::text[])", [orgId, chunk]);
      await x("UPDATE receipts SET gift_id=NULL WHERE org_id=$1 AND gift_id = ANY($2::text[]) AND voided_at IS NOT NULL", [orgId, chunk]);
      // FIX-112: a refund this file put on a gift that was already here goes, and that gift is refunded in full only if the rest of its refunds say so
      const back = await x("DELETE FROM gifts WHERE org_id=$1 AND id = ANY($2::text[]) RETURNING refund_of", [orgId, chunk]);
      await require("../../shared/numbers/refunds").unmarkInFull(x, orgId, [...new Set(back.map(r => r.refund_of).filter(Boolean))]);
      // FIX-270: what went is written with its going, so an undo cut off right here still says it when it is picked up
      const now = { ...removed, gifts: removed.gifts + chunk.length, terms: (Number(removed.terms) || 0) + terms.back.length, refunds: (Number(removed.refunds) || 0) + refunds.count,
        ...(terms.kept.length ? { termsKept: [...(removed.termsKept || []), ...terms.kept.map(k => k.name)] } : {}) };
      await saveState(orgId, id, { removed: now }, (sql, args) => require("../../db").runTx(client, sql, args));
      return now;
    });
    Object.assign(removed, gone);
  }
  // FIX-272: a gift that was already here and that this file refunded in full stands again, and so does what it had started.
  const fileStopped = ((typeof imp.summary_json === "string" ? JSON.parse(imp.summary_json) : imp.summary_json || {}).giftExtras || {}).startsStopped;
  if (fileStopped && !removed.goOn) await require("../../db").withTransaction(async client => {
    const back = await require("../donors/refundedInFile").goOn(client, orgId, fileStopped);
    removed.goOn = back ? [STARTS.goOnWords(back, true), back.keptThreads ? "A newer next step is open for somebody, so the older one stays closed." : ""].filter(Boolean).join(" ") : "";
    await saveState(orgId, id, { removed }, (sql, args) => require("../../db").runTx(client, sql, args));
  });
  if (itsGifts.length) await startsOut();   // FIX-270: once more, for one that was starting as they went
  await step("removing the rest of the file");
  // FIX-86 item 5: the gifts on file a slip put on its deposit stay; each goes back to what it said before
  if (imp.shape === "deposit") removed.offDeposit = (Number(removed.offDeposit) || 0) + await require("../../db").withTransaction(client => require("../core/deposits").takeOff(client, orgId, id, { slip: true }));
  await require("../core/signals").dropImport(orgId, id);   // SIGNALS-1: what it told goes with what it wrote
  await require("../connections/sameGiftFile").undoQuestions(query, orgId, id);   // CONNECT-5: what it asked and nobody answered
  // The not-a-gift payments the deposit recorded, and the people it created —
  // a person created by a reversed deposit has no gift and no history, so
  // leaving them behind is leaving a record nobody asked for.
  await run("DELETE FROM interactions WHERE org_id=? AND import_id=? AND type='payment'", [orgId, id]);
  // IMPORT-2: everything else the run wrote and tagged. The notes a donor file
  // brought in (its Notes column) and a history file's whole timeline, its
  // tasks, its relationships, and the attachments put on its lines.
  const ixIds = (await query("SELECT id, donor_id FROM interactions WHERE org_id=? AND import_id=?", [orgId, id]));
  if (ixIds.length) {
    alsoRecompute(ixIds.map(i => i.donor_id));
    await saveCarry(orgId, id, { donorIds });
    await run("UPDATE interaction_attachments SET deleted_at=NOW(), deleted_by=? WHERE org_id=? AND interaction_id = ANY(?) AND deleted_at IS NULL",
      [who.name || who.id, orgId, ixIds.map(i => i.id)]).catch(() => {});
    await run("DELETE FROM interactions WHERE org_id=? AND import_id=?", [orgId, id]);
    removed.interactions += ixIds.length;
    await keep();
  }
  // HARDEN-1: the "Review N possible duplicates from the import" task its Data
  // health run opened is the run's too, while nobody has done it
  removed.tasks += (await query(`DELETE FROM tasks WHERE org_id=? AND (import_id=? OR (created_by=? AND COALESCE(done,0)::int = 0)) RETURNING id`,
    [orgId, id, `system:data-health/import/${id}`])).length;
  await run("DELETE FROM donor_relationships WHERE org_id=? AND import_id=?", [orgId, id]).catch(() => {});
  await run("DELETE FROM import_file_rows WHERE org_id=? AND import_id=?", [orgId, id]);   // MIGRATE-1: the file's rows go with it; a signed PDF stays
  const sj = imp.summary_json ? (typeof imp.summary_json === "string" ? JSON.parse(imp.summary_json) : imp.summary_json) : {};
  // HONOR-1: the soft credits this file put on gifts that were already here go; the gifts stay
  const heldSc = (sj.giftExtras && sj.giftExtras.heldSoftCreditIds) || [];
  if (heldSc.length) removed.softCredits = (await query("DELETE FROM gift_soft_credits WHERE org_id=? AND id = ANY(?::text[]) RETURNING id", [orgId, heldSc])).length;
  await require("../core/creditWords").takeOff(run, orgId, sj.giftExtras && sj.giftExtras.heldNotes);   // FIX-257: and what those credits' rows said, off the gifts' notes
  // IMPORT-13: a gift her "Update to the file's amount" edited takes its amount and date back
  // FIX-212: by the one step that moves a saved gift (server/donors/moveGift.js), so its books line and all that repeats it go back too
  let giftsKept = [];
  if ((sj.giftUpdates || []).length) {
    const MOVE = require("../donors/moveGift"), put = await MOVE.moveGifts(orgId, sj.giftUpdates, { who, importId: id, back: true });
    removed.giftsRestored = put.done.length; giftsKept = put.kept.filter(x => x.why !== "gone");
    alsoRecompute(put.done.map(x => x.donorId));
    await MOVE.redraft(orgId, put.done.map(x => x.giftId));
  }
  await require("./namelessRows").takeNamesBack(query, orgId, sj.namesFilled);
  // FIX-95: what the file changed on people who were already here goes back, whatever kind of file it was, unless somebody
  // changed it since (server/core/importPeople.js). FIX-71 item 3: a batch of people to a statement; one or two statements
  // a person was free on a laptop and 72 minutes for 100,000 rows on the hosted database.
  const DB = require("../../db"), putting = n => step("putting back what the file changed", n, changed.ids.length);
  await putting(0);
  const readdressed = await PEOPLE.putBack(DB, orgId, changed, putting);
  if (readdressed.length) await markDonorsForGeocoding(orgId, { donorIds: readdressed }).catch(e => console.error("[imports] undo, the map:", e.message));   // the map point follows the address
  // IMPORT-3: a spreadsheet import also made pledges, households and perhaps
  // the event its gifts were given at. Each goes, and what it changed on a
  // person who was already here (a household, the monthly-giver flag) is put back.
  // FIX-60: a history file's pledges (import-semantics) carry the run too, so
  // every shape takes the pledges its run wrote, and their installments go
  // with them (ON DELETE CASCADE): nothing is left scheduled for a pledge that
  // no longer exists, and a payment it linked that stays is unlinked.
  {
    const pl = await query("SELECT id, donor_id FROM pledges WHERE org_id=? AND import_id=?", [orgId, id]);
    if (pl.length) {
      alsoRecompute(pl.map(p => p.donor_id));
      await saveCarry(orgId, id, { donorIds });
      await run("UPDATE gifts SET pledge_id=NULL WHERE org_id=? AND pledge_id = ANY(?)", [orgId, pl.map(p => p.id)]);
      await run("DELETE FROM pledge_installments WHERE org_id=? AND pledge_id = ANY(?)", [orgId, pl.map(p => p.id)]);
      await run("DELETE FROM pledges WHERE org_id=? AND id = ANY(?)", [orgId, pl.map(p => p.id)]);
      removed.pledges += pl.length;
      await keep();
    }
  }
  if (imp.shape === "sheet") {
    // IMPORT-4: attendance, communication choices, kept columns and the
    // timeline lines that said where they came from go too.
    await run("DELETE FROM event_attendees WHERE org_id=? AND import_id=?", [orgId, id]);
    await run("DELETE FROM interactions WHERE org_id=? AND import_id=?", [orgId, id]);
    await require("../events/auctionImport").undoAuctionItems({ run }, orgId, id);   // ASKS-1: the auction items it placed
    // FIX-59: the tables the seating chart made, once nobody sits at them
    if ((sj.tablesCreated || []).length) await run(`DELETE FROM event_tables t WHERE t.org_id=? AND t.id = ANY(?)
                                                      AND NOT EXISTS (SELECT 1 FROM event_attendees a WHERE a.table_id = t.id)`, [orgId, sj.tablesCreated]);
    // FIX-95: an import from before it leaves its lines: before then a real unsubscribe from an address a file had listed was written nowhere else
    if (imp.keeps_people != null && (sj.suppressions || []).length) await run("DELETE FROM email_suppressions WHERE org_id=? AND id = ANY(?)", [orgId, sj.suppressions]);
  }
  // INTEGRITY-2: a line Steward wrote by itself (created_by system:…) is not
  // activity; it goes with the person (undoPeople.js).
  // FRESH-3: the same rule as the confirm's "activity since" (undoPeople.js ACTIVITY_LINE_SQL): the
  // run's own lines and a gift's line are not activity. They disagreed, and a person the confirm
  // said nothing about stayed ("another record holds them").
  // INTEGRITY-3: someone this undo already moved (a run picked up from the
  // queue) is not counted twice.
  const orphans = await query(
    `SELECT d.id, (d.deleted_at IS NOT NULL AND d.staged_import_id IS NULL) AS was_deleted, (d.staged_import_id IS NOT NULL) AS staged
       FROM donors d WHERE d.org_id=? AND d.created_import_id=?
       AND NOT EXISTS (SELECT 1 FROM gifts g WHERE g.donor_id=d.id)
       AND NOT EXISTS (SELECT 1 FROM interactions i WHERE i.donor_id=d.id AND ${require("./undoPeople").ACTIVITY_LINE_SQL("i")})
       AND NOT EXISTS (SELECT 1 FROM tasks t WHERE t.donor_id=d.id AND t.import_id IS DISTINCT FROM ? AND COALESCE(t.created_by, '') NOT LIKE 'system:%')
       AND NOT EXISTS (SELECT 1 FROM deleted_records r WHERE r.org_id=d.org_id AND r.table_name='donors' AND r.record_id=d.id
                         AND r.restored_at IS NULL AND (r.row_data ->> '__importUndo') = ?)`, [orgId, id, id, id, id]);
  // INTEGRITY-3 (W-Fiona): the people this file created go to the TRASH,
  // restorable for 30 days, never deleted outright; anyone of them already in
  // the trash stays there as they are, trash row and all (undoMoves.js).
  // FIX-52's count of the ones already deleted is kept.
  await step("moving the people this file created to the trash", 0, orphans.length);
  const made = await require("./undoMoves").trashCreated(require("../../db"), orgId, imp, orphans, who);
  await require("../donors/restoreWords").stampRemoved(require("../../db"), orgId, id, giftsByPerson, made.moved.map(m => m.id));
  await onMoved([...made.moved, ...made.discarded]);
  removed.discarded = (Number((st.removed || {}).discarded) || 0) + made.discarded.length;
  removed.people = (Number((st.removed || {}).people) || 0) + made.moved.length + made.alreadyInTrash.length + made.discarded.length;
  removed.alreadyDeleted = (Number((st.removed || {}).alreadyDeleted) || 0) + made.alreadyInTrash.length;
  await keep();
  const goneIds = new Set([...made.moved.map(m => m.id), ...made.alreadyInTrash, ...made.discarded.map(m => m.id)]);
  // IMPORT-8 · UNDO NEVER QUIETLY KEEPS PEOPLE. Someone this file made who
  // has a gift, note, call or task added since (or whom another record holds)
  // stays; the result names each one and why, and the receipt offers to
  // remove them too (the ordinary delete, to the trash).
  // INTEGRITY-2: who stayed, and why, by the one definition (undoPeople.js).
  // A record holding gifts from before the import was here first: it stays,
  // named, and is never offered to move.
  const UP = require("./undoPeople");
  const active = (await UP.peopleWithActivity(query, orgId, imp)).filter(r => !goneIds.has(r.id));
  const held = (await query(`SELECT id, name FROM donors WHERE org_id=? AND created_import_id=? AND deleted_at IS NULL ORDER BY name, id`, [orgId, id]))
    .filter(r => !goneIds.has(r.id) && !active.some(a => a.id === r.id))
    .map(r => ({ id: r.id, name: r.name, why: "another record holds them", movable: true }));
  const stayed = [...active, ...held];
  // IMPORT-9: the people this run brought back from the trash go back to it
  // (restoredPeople.js), unless something was added to them since
  {
    await step("putting back the people it brought back from the trash");
    const back = await require("./restoredPeople").sendBackToTrash(require("../../db"), orgId, imp, sj, who);
    await onMoved(back.moved);
    removed.backToTrash = (Number((st.removed || {}).backToTrash) || 0) + back.trashed.length;
    stayed.push(...back.stayed.map(p => ({ ...p, movable: true })));
    await keep();
  }
  // INTEGRITY-2 (W-1107-Finance-17): she chose in Undo's confirm to move the
  // people with activity since too. Only the ones this run created or
  // restored (movable), through the one door out, in this same undo.
  let movedToo = [];
  if (alsoMove && stayed.some(p => p.movable)) {
    await step("moving the people with activity since to the trash");
    const moved = await require("../donors/personTrash").trashPeople(orgId, stayed.filter(p => p.movable).map(p => p.id), who,
      { why: { kind: "undo_moved_too", importId: id }, voidReceipts });   // SENDS-3: void only on her yes; else the route asked first
    await onMoved(moved.map(m => ({ id: m.id, from: "active", to: "trash", how: "moved_too" })));
    const movedIds = new Set(moved.map(m => m.id));
    removed.movedToo = (Number((st.removed || {}).movedToo) || 0) + moved.length;
    for (let k = stayed.length - 1; k >= 0; k--) if (movedIds.has(stayed[k].id)) stayed.splice(k, 1);
    movedToo = [...movedIds];
    await keep();
  }
  await stopImportJourneys(orgId, id, who, { gone: [...goneIds, ...movedToo] });   // FIX-116: a reminder that started again while this ran. Not counted twice
  if (imp.shape === "sheet") {
    await run(`DELETE FROM households h WHERE h.org_id=? AND h.import_id=? AND NOT EXISTS (SELECT 1 FROM donors d WHERE d.household_id=h.id)`, [orgId, id]);
    await run(`DELETE FROM events e WHERE e.org_id=? AND e.import_id=? AND NOT EXISTS (SELECT 1 FROM gifts g WHERE g.event_id=e.id)
                 AND NOT EXISTS (SELECT 1 FROM pledges p WHERE p.event_id=e.id)
                 AND NOT EXISTS (SELECT 1 FROM event_attendees a WHERE a.event_id=e.id)`, [orgId, id]);
    // a custom field this import made, once no one holds a value in it
    for (const fid of (sj.customFieldsCreated || [])) {
      await require("../core/importPutBack").fieldGone({ query, run }, orgId, id, fid);
    }
    for (const fid of (sj.fundsCreated || [])) {
      if (await require("../core/fundPlaces").inUse(query, orgId, fid)) continue;   // FIX-170: a page or a plan names it by now
      await run(`DELETE FROM fin_funds f WHERE f.org_id=? AND f.id=? AND NOT EXISTS (SELECT 1 FROM gifts g WHERE g.fund_id=f.id)
                   AND NOT EXISTS (SELECT 1 FROM fin_transactions t WHERE t.fund_id=f.id)`, [orgId, fid]).catch(() => {});
    }
  }
  // Totals RECOMPUTED from what remains, never decremented. A person this
  // undo removed (now, or in the run it picks up from) has nothing to recompute.
  const left = new Set((await query("SELECT id FROM donors WHERE org_id=? AND id = ANY(?)", [orgId, donorIds])).map(r => r.id));
  const recompute = donorIds.filter(d => left.has(d) && !goneIds.has(d));
  // INTEGRITY-3: a person moved to the trash keeps their row, so their totals
  // are recomputed too (a Restore shows what is really theirs)
  // MONEY-1 item 4: through the one writer, 500 people a statement (donorSummary.js
  // BATCH), not one statement per person: 25,000 people were 25,000 round trips
  // and about 80 of the Undo's 105 s.
  const TOTALS = require("../../shared/numbers/donorTotals");
  const RECOMPUTE_PART = 500;
  const trashed = donorIds.filter(x => left.has(x) && goneIds.has(x));
  for (let k = 0; k < trashed.length; k += RECOMPUTE_PART) {
    await TOTALS.recomputeStoredTotals(run, orgId, trashed.slice(k, k + RECOMPUTE_PART)).catch(() => {});
  }
  for (let k = 0; k < recompute.length; k += RECOMPUTE_PART) {
    await step("recomputing totals", k, recompute.length);
    await TOTALS.recomputeStoredTotals(run, orgId, recompute.slice(k, k + RECOMPUTE_PART)).catch(() => {});
  }
  await require("../core/giftsGone").afterGone({ query, run, recalcPledgePayment }, orgId, { pledges: pledgeIds });
  await OWES.waitAWeek(run, orgId, paidOnOthers);   // FIX-269
  // FIX-95: the totals are what is left now, so a stage Steward moved because of this file goes back when they don't call for
  // it, and the suggested stage is worked out again from them.
  await step("putting stages back");
  const today = orgToday(await orgTz(orgId));   // ORG_TZ_SEAM_OK
  const restaged = await PEOPLE.stagesBack(DB, orgId, id, today);
  await require("../core/suggestStage").suggestStages(run, orgId, recompute, today, { again: true }).catch(e => console.error("[imports] undo, suggested stage:", e.message));
  const kept = await PEOPLE.look(query, orgId, changed), older = await PEOPLE.olderNote(query, orgId, imp);
  const marksOff = await PEOPLE.marksOff(query, orgId, changed);   // FIX-138: people already here whose marks it took off
  const marksSaid = marksOff ? ` The marks it put on ${marksOff === 1 ? "1 person who was" : `${marksOff.toLocaleString("en-US")} people who were`} already here are off.` : "";
  const keptSaid = [PEOPLE.sentences(kept).result, older].filter(Boolean).map(s => " " + s).join("") + require("./lateDays").keptSaid(giftsKept);
  // FIX-319: somebody the file made and this undo keeps is as they were; a deceased mark it put on them is said
  const SAYS = require("./undoSays"), stayMarked = await SAYS.markedByTheFile(query, orgId, id, stayed.map(p => p.id));
  const markedSaid = SAYS.staysMarked(stayMarked);
  await step("finishing");
  // FLAKE-2 (import7 §4): the import is marked undone in the SAME statement
  // that writes its sentence. reversed_at used to be written here, before the
  // after-change step, so a screen polling while a long undo finished read
  // "done" with the stand-in sentence and no count.
  const n = (k, one, many) => `${k.toLocaleString("en-US")} ${k === 1 ? one : many}`;
  const done = async body => {
    await PEOPLE.forget(run, orgId, id);   // FIX-95: the copy of everyone's details goes with the import
    await run(`UPDATE imports SET reversed_at=COALESCE(reversed_at, NOW()), reversed_by=COALESCE(reversed_by, ?),
                 undo_carry = NULL, undo_state = (COALESCE(undo_state, '{}'::jsonb) - 'giftsByPerson' - 'donorIds' - 'pledgeIds') || ?::jsonb WHERE id=? AND org_id=?`,
      [who.name || who.id, JSON.stringify({ status: "done", phase: null, error: null, result: body }), id, orgId]);
    return { status: 200, body };
  };
  if (imp.shape === "history") {
    await recomputeScoresForOrg(orgId).catch(() => {});
    return done({ reversed: true, gifts: 0, interactions: removed.interactions, tasks: removed.tasks, donorsRemoved: removed.people,
      sentence: `Undone. ${removed.interactions.toLocaleString()} history ${removed.interactions === 1 ? "line" : "lines"}, ${removed.tasks} ${removed.tasks === 1 ? "task" : "tasks"}`
        + " removed"
        + (removed.people ? `; ${removed.people} ${removed.people === 1 ? "person" : "people"} this file created ${removed.people === 1 ? "is" : "are"} in the trash, restorable for 30 days` : "")   // INTEGRITY-3
        + "." + markedSaid + marksSaid + (keptSaid || " Nothing else was touched.") });
  }
  // LIVE-1 — the people it touched are recomputed by the one after-change step.
  await require("../effects/afterChange").afterChange(orgId, [...new Set([...recompute, ...restaged])], { door: "csv_import", history: true });
  // what was there leads (a file of people only says its people, never "0 gifts removed")
  const money = [removed.gifts && n(removed.gifts, "gift", "gifts"), removed.pledges && n(removed.pledges, "pledge", "pledges")].filter(Boolean).join(" and ");
  // INTEGRITY-3: the people it created go to the trash, and the sentence says so
  const ppl = removed.people ? `${n(removed.people, "person", "people")} ${imp.shape === "deposit" ? "this deposit added" : "this file created"}`
    + (removed.alreadyDeleted ? ` (${removed.alreadyDeleted.toLocaleString("en-US")} of them already deleted)` : "") : "";
  const pplTo = !removed.people ? "" : removed.discarded >= removed.people ? " removed (the import was staged, so they were never shown)"
    : ` ${removed.people === 1 ? "is" : "are"} in the trash, restorable for 30 days`;
  const movedSaid = removed.movedToo ? `; ${n(removed.movedToo, "person", "people")} with activity since moved to the trash too, as you chose` : "";
  const backSaid = removed.backToTrash ? `${n(removed.backToTrash, "person", "people")} it brought back from the trash ${removed.backToTrash === 1 ? "is" : "are"} back in the trash` : "";
  const owedSaid = OWES.owedWords(paidOnOthers);   // FIX-269
  const what = (money ? ` ${money} removed${ppl ? `; ${ppl}${pplTo}` : ""}` : ppl ? ` ${ppl}${pplTo}` : backSaid ? "" : " Nothing it wrote was left to remove")
    + (backSaid ? `${money || ppl ? ";" : ""} ${backSaid}` : "");   // IMPORT-9
  const already = (k, back) => (k ? `${n(k, "gift", "gifts")} already on file ${k === 1 ? "is" : "are"} back ${back}` : "");
  const offSaid = [already(removed.giftsRestored, removed.giftsRestored === 1 ? "as it was" : "as they were"), already(removed.offDeposit, "under Not yet on a deposit")].filter(Boolean).join("; ");   // FIX-212, FIX-86
  // FIX-270: what its gifts started, and the memberships they renewed (undoSays.js)
  const journeys = removed.journeys + started.plans.length, stopped = SAYS.stopped({ journeys, sequences: started.enrollments.length });
  const goesOn = SAYS.goesOn((await require("../core/takeBack").part("running")(query, orgId, started.resumes.map(r => r.id))).map(r => r.donor_id));
  const onlyMarks = !!marksOff && !money && !ppl && !backSaid && !offSaid && !stopped && !movedSaid;   // FIX-138: a file whose marks were all it wrote
  const list = (xs, k) => xs.slice(0, k).map(x => `${x.name} (${x.why})`).join("; ") + (xs.length > k ? `; and ${(xs.length - k).toLocaleString("en-US")} more` : "");
  // IMPORT-13: a partial undo says so first, naming who she kept and why ("Undone, except 1 person you kept: Leah (a note was added Nov 27).")
  // FIX-71: more than the lead has named are counted here, not listed again (the card and the bell read this sentence)
  const named = xs => (stayed.length > 5 ? "" : `: ${list(xs, 5)}`);
  const lead = stayed.length ? `Undone, except ${n(stayed.length, "person", "people")} you kept: ${list(stayed, 5)}.` : "Undone.";
  return done({ reversed: true, gifts: removed.gifts, donorsRemoved: removed.people, journeysStopped: journeys, sequencesStopped: started.enrollments.length, membershipsBack: removed.terms || 0, emailsGone: started.emailed.length,
    pledgesRemoved: removed.pledges, alreadyDeleted: removed.alreadyDeleted, backToTrash: removed.backToTrash, movedToo: removed.movedToo,
    stayed: stayed.slice(0, 500), stayedCount: stayed.length,
    offDeposit: removed.offDeposit || 0, detailsKept: kept.kept,
    sentence: lead
      // FIX-319: nothing removed beside a mark that stays is not "nothing it wrote was left"
      + (onlyMarks || (stayMarked.length && !money && !ppl && !backSaid && !offSaid && !stopped && !movedSaid) ? "" : (!offSaid ? what : money || ppl ? `${what}; ${offSaid}` : ` ${offSaid}`)
      + (stopped ? `, ${stopped} it started stopped` : "") + movedSaid + ".")
      // INTEGRITY-2: a record that was here before the import is named apart; it never moves
      + ((a => a.length ? ` ${n(a.length, "person", "people")} stayed because they have activity since the import${named(a)}.` : "")(stayed.filter(p => p.movable !== false)))
      + ((h => h.length ? ` ${n(h.length, "record", "records")} stayed because ${h.length === 1 ? "it was" : "they were"} here before the import${named(h)}.` : "")(stayed.filter(p => p.movable === false)))
      + owedSaid + markedSaid + marksSaid + keptSaid   // FIX-95: what somebody changed since, and stays
      + (removed.goOn ? ` ${removed.goOn}` : "") + SAYS.termsBack(removed.terms, removed.termsKept) + SAYS.emailsGone(started.emailed, removed.gifts)
      + (started.emailed.length ? " Undo sent nothing." : " Nothing was sent.") + (goesOn || (stayed.length || keptSaid || owedSaid ? "" : " Nothing else was touched.")) });
}
}

module.exports = { routers, mount };
