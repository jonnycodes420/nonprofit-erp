// server/insights/store.js · INSIGHTS-2. INSIGHTS ARE BUILT ON THE WORKER, AND
// A REQUEST ONLY READS THEM.
//
// LOAD-1 found the tail of every page under load: each recorded gift changed
// the org's Insights fingerprint, and the next profile open rebuilt the whole
// org's Insights inside the request (insights.computeInsights over every gift:
// 1 to 1.5 s of the web's one CPU on a 25,000-person org), while every other
// org's request waited behind it.
//
// Now:
//   build    the job `handler:insights` (key insights:<org>, one per org at a
//            time) reads the org's rows, runs computeInsights, and stores the
//            answer in stored_insights with the fingerprint it was built from.
//            The fingerprint is read BEFORE the rows, so a write that lands
//            while it builds leaves the stored answer stale, never wrongly
//            fresh.
//   schedule a change asks for a build (afterChange.js, the Insights buttons,
//            and a read that finds its answer stale). While one build waits,
//            another ask is the same build (the queue keeps one waiting row
//            per key); while one runs, an ask makes the one waiting row, so
//            ten gifts in a minute are one or two builds, never ten.
//            FIX-303: builds take turns over every org (jobQueue.js `turns`).
//   read     a request reads the stored answer and the org's fingerprint now.
//            Equal: fresh. Different: the stored answer is served with
//            stale: true and a build is queued. None stored yet: the caller
//            gets { preparing: true } and says "Insights are being prepared";
//            a build is queued. A request NEVER runs computeInsights.
//
// One wait, bounded: a request may wait for a queued build to land (the
// Insights buttons do, so the card she just closed is gone when the panel
// reloads; TEST_MODE reads do, so a suite reads what it just wrote). The wait
// is a poll of the stored row: the CPU work is the worker's.
//
// stored_insights is not watched by the org_summary change triggers (orgSummary.js
// UNWATCHED): it is derived from rows that are.
"use strict";
const { query, run } = require("../../db");
const JQ = require("../jobs/jobQueue");
const ERASE = require("../erasure/storedAnswers");   // FIX-62
const PP = require("./peopleParts");   // LOAD-2: the answer cut up by person

const BUILD_DEBOUNCE_MS = () => Number(process.env.INSIGHTS_BUILD_DEBOUNCE_MS ?? 1500);
const TEST_WAIT_MS = () => Number(process.env.INSIGHTS_TEST_WAIT_MS ?? 30000);
const PREPARING = "Insights are being prepared. They will be here in a moment.";
const KEEP_DAYS = 3;   // older days' answers are deleted when a newer one is stored

let ready = null;
function ensure() {
  return ready || (ready = (async () => {
    await query(`CREATE TABLE IF NOT EXISTS stored_insights (
        org_id TEXT NOT NULL,
        as_of TEXT NOT NULL,
        fingerprint TEXT NOT NULL,
        body TEXT NOT NULL,
        built_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        ms INTEGER,
        deck_moves INTEGER,
        PRIMARY KEY (org_id, as_of))`);   // FIX-128: with deck_moves from the start, or a read between the two statements asks for a column that isn't there yet
    // SECURE-3: locked like every public table (dbLock re-checks on each boot).
    await query(`ALTER TABLE stored_insights ENABLE ROW LEVEL SECURITY`);
    await PP.ensure();
    await require("./deckMoves").ensureColumn();   // MOPUP-3
  })().catch(e => { ready = null; throw e; }));
}

// The org's Insights inputs as one string (insightsData.fingerprint): any
// write to a gift, pledge, person or an Insights decision changes it.
const fingerprint = (orgId) => require("./insightsData").fingerprint(orgId);

async function orgTodayOf(orgId) {
  const [o] = await query("SELECT id, timezone FROM orgs WHERE id=?", [orgId]);
  return o ? require("../../shared/numbers/orgTime").orgToday(o) : null;
}

// THE BUILD (the worker's). `asOf` is the org's today unless a TEST_MODE read
// asked for another day.
async function build(orgId, asOf = null) {
  await ensure();
  const day = asOf || await orgTodayOf(orgId);
  if (!day) return null;
  const t0 = Date.now();
  const mark = await ERASE.mark(query);   // FIX-62: before any row is read
  const key = await fingerprint(orgId);
  const result = await require("./insightsData").computeFor(orgId, day);
  await require("../shared/raceHold").at(`insights-store:${orgId}`);
  const body = JSON.stringify(result);
  const ms = Date.now() - t0;
  // MOPUP-3: the deck's move count beside the body, for Home's first paint on a phone (deckMoves.js).
  const moves = require("./deckMoves").countOf(result);
  // LOAD-2: the answer and its parts by person, one statement, so a part's built_at is the answer's or it isn't read.
  const pieces = PP.cut(result), P = PP.insertSql(pieces);
  const stored = await run(`WITH main AS (INSERT INTO stored_insights (org_id, as_of, fingerprint, body, built_at, ms, deck_moves)
             SELECT ?::text,?::text,?::text,?::text,NOW(),?::int,?::int WHERE ${ERASE.MAY_STORE}
             ON CONFLICT (org_id, as_of) DO UPDATE SET fingerprint = EXCLUDED.fingerprint, body = EXCLUDED.body, built_at = NOW(), ms = EXCLUDED.ms, deck_moves = EXCLUDED.deck_moves
             RETURNING org_id, as_of, built_at) ${P.sql}`,
    [orgId, day, key, body, ms, moves, ...ERASE.args(orgId, mark), ...P.args]);
  // FIX-62: somebody was erased while this was worked out, so it was not kept: worked out again.
  if (!stored.changes) { await schedule(orgId, { asOf }); return { orgId, asOf: day, ms, bytes: 0, again: true }; }
  await PP.tidy(orgId, day, pieces.length - 1, asOf ? "" : shiftDay(day, -KEEP_DAYS));
  if (!asOf) await run(`DELETE FROM stored_insights WHERE org_id = ? AND as_of < ?`, [orgId, shiftDay(day, -KEEP_DAYS)]);
  stats.builds++; stats.lastMs = ms;
  return { orgId, asOf: day, ms, bytes: body.length };
}
const shiftDay = (d, n) => { const t = new Date(d + "T12:00:00Z"); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };

// FIX-303: the largest org's build is seconds, so ten minutes is one that hung: it gives its turn to the others then, not after an hour.
JQ.handle("handler:insights", (p) => build(p.orgId, p.asOf || null), { turns: true, timeoutMs: 10 * 60 * 1000 });

// Ask for a build. Never throws; resolves once the ask is on the queue. A
// build waits BUILD_DEBOUNCE_MS (asks in that time are the same build), and at
// least twice the org's last build time, so one busy org's builds never take
// more than a third of the worker. That holds for one org; over all of them the queue
// runs one build at a time and rests as long as it took, so together they take about half of one lane (FIX-303).
// FIX-80: never behind bulk work (PRIORITY.INSIGHTS, ahead of a person's own jobs and any import's, in its turn).
// `now`, or `laterMs: 0` (somebody is waiting for it): built at once, ahead of everything else and outside the
// turns (PRIORITY.NOW), a waiting build brought forward to it. An erasure (Core, server/donors/personData.js) asks for the same job by its key, at NOW, through the queue.
async function schedule(orgId, { asOf = null, laterMs = null, now = false } = {}) {
  if (!orgId) return null;
  try {
    let wait = now ? 0 : laterMs;
    const waited = wait === 0;
    if (wait == null) {
      await ensure();
      const [last] = await query(`SELECT MAX(ms)::int AS ms FROM stored_insights WHERE org_id = ?`, [orgId]);
      wait = Math.max(BUILD_DEBOUNCE_MS(), 2 * ((last && last.ms) || 0));
    }
    const key = asOf ? `insights:${orgId}:${asOf}` : `insights:${orgId}`;
    const priority = waited ? JQ.PRIORITY.NOW : JQ.PRIORITY.INSIGHTS;
    // A caller who will wait for the build (a button, a TEST_MODE read) brings a build already waiting
    // out its debounce, or its turn, forward to now.
    return await JQ.enqueue({ name: "handler:insights", orgId, key, payload: { orgId, asOf }, runAfterMs: wait, priority, forward: waited });
  } catch (e) { console.error("[insights] enqueue:", e.message); return null; }
}

// Parsed answers, one per stored build, so twenty reads of one build fetch and
// parse it once (the 25,000-person org's answer is ~26 MB: ~150 ms to parse).
const PARSED = new Map();   // org|asOf -> { builtAt, result }
async function parsed(orgId, row) {
  const k = `${orgId}|${row.as_of}`;
  const m = PARSED.get(k);
  if (m && m.builtAt === row.built_at) return m.result;
  await require("../shared/raceHold").at(`insights-read:${orgId}`);
  const [b] = await query(`SELECT body, built_at::text AS built_at FROM stored_insights WHERE org_id = ? AND as_of = ?`, [orgId, row.as_of]);
  // FIX-62: the stored answer is gone, so this process's older copy goes with it and the next read
  // builds one. It was handed out as the fresh answer: without the rows written since (a day's build
  // tidies old days away between the two reads; asks2, CI 16 Dec), or naming someone erased.
  if (!b) { PARSED.delete(k); return null; }
  const result = JSON.parse(b.body);
  PARSED.set(k, { builtAt: b.built_at, result });
  return result;
}

async function storedRow(orgId, day) {
  await ensure();
  // FRESH-5: built_from is when the build read its fingerprint and rows (built_at less its ms), so a
  // caller can tell which people changed after the stored answer was taken (server/insights/personAsk.js).
  const cols = `as_of, fingerprint, built_at::text AS built_at, (built_at - make_interval(secs => COALESCE(ms, 0) / 1000.0))::text AS built_from`;
  const [own] = await query(`SELECT ${cols} FROM stored_insights WHERE org_id = ? AND as_of = ?`, [orgId, day]);
  if (own) return own;
  // Another day's answer (yesterday's, before the morning build) is stale, not missing.
  const [any] = await query(`SELECT ${cols} FROM stored_insights WHERE org_id = ? ORDER BY as_of DESC LIMIT 1`, [orgId]);
  return any || null;
}

// THE READ. { result, stale, preparing, sentence? }. `waitMs`: how long to wait
// for a queued build to land (0 in production reads).
async function read(orgId, asOf, opts = {}) {
  const { row, stale } = await current(orgId, asOf, opts);
  return answer(row, stale, row && await parsed(orgId, row));
}
// LOAD-2: some people's lines of it, read from their parts ({ ...read's, result: peopleParts.shape }).
async function readPeople(orgId, asOf, ids, opts = {}) {
  const { row, stale } = await current(orgId, asOf, opts);
  if (!row || !ids.length) return answer(row, stale, row && PP.fromParts([{ people: {} }], []));
  const bodies = await PP.partsFor(orgId, row, ids);
  if (bodies) return answer(row, stale, PP.fromParts(bodies, ids));
  stats.wholeReads++;
  const whole = await parsed(orgId, row);
  return answer(row, stale, whole && PP.fromWhole(whole, ids));
}
// LOAD-2: the answer without its cards and units (Home's read of the deck).
async function readHead(orgId, asOf, opts = {}) {
  const { row, stale } = await current(orgId, asOf, opts);
  return answer(row, stale, row && (await PP.headOf(orgId, row) || await parsed(orgId, row)));
}
function answer(row, stale, result) {
  if (!result) { stats.preparing++; return { result: null, stale: false, preparing: true, sentence: PREPARING }; }
  stats.reads++;
  return { result, stale, preparing: false, builtAt: row.built_at, builtFrom: row.built_from };
}
// The stored answer's row and whether it is stale, asking for a build when it is.
async function current(orgId, asOf, { waitMs = 0, explicitDay = false } = {}) {
  let key = await fingerprint(orgId);
  let row = await storedRow(orgId, asOf);
  const fresh = r => !!r && r.as_of === asOf && r.fingerprint === key;
  if (!fresh(row)) {
    stats.staleReads++;
    await schedule(orgId, { asOf: explicitDay ? asOf : null, laterMs: waitMs > 0 ? 0 : null });
    const until = Date.now() + Math.max(0, waitMs);
    let seen = row && row.built_at;
    while (Date.now() < until) {
      await new Promise(r => setTimeout(r, 100));
      const r2 = await storedRow(orgId, asOf);
      row = r2;   // FIX-62: never an answer held from before the wait: an erasure may have deleted it
      if (fresh(r2)) break;
      // A build landed from rows newer than the ask (a write since): fresh if
      // nothing has changed since it was built.
      if (r2 && r2.as_of === asOf && r2.built_at !== seen) {
        seen = r2.built_at;
        key = await fingerprint(orgId);
        if (fresh(r2)) break;
      }
    }
  }
  return { row, stale: !fresh(row) };
}

// After her click on an Insights button: queue the build now and wait for it
// (bounded), so the panel she reloads no longer shows what she closed.
async function refreshAndWait(orgId, asOf, { waitMs = Number(process.env.INSIGHTS_BUTTON_WAIT_MS ?? 8000), explicitDay = false } = {}) {
  return read(orgId, asOf, { waitMs, explicitDay }).catch(e => { console.error("[insights] refresh:", e.message); return null; });
}

const stats = { builds: 0, lastMs: null, reads: 0, staleReads: 0, preparing: 0, wholeReads: 0 };

module.exports = { ensure, fingerprint, build, schedule, read, readPeople, readHead, refreshAndWait, stats, PREPARING, TEST_WAIT_MS };
