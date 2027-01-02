// JOBS-1 · THE OUTBOX. WHAT FOLLOWS A CHANGE IS AN EVENT, AND AN EVENT IS A ROW.
//
// Before JOBS-1, recordGift called its reactions (the thank-you draft, the
// sequences, the journeys, the after-change step) one after another, each in
// its own try/catch. When one threw, the gift saved, the step never happened,
// a line went to the log, and nothing tried again.
//
// Now a door writes an event in the same transaction as its row (recordGift
// writes it in the same statement as the gift), and the relay moves it onto
// the queue (jobQueue.js): one job per handler that applies, each tried again
// with a backoff and, after the last try, listed as stopped on /health, the
// Admin console's failed jobs and `npm run status`. Never silently.
//
//   events_outbox  one row per event: `gift.recorded`, `donor.changed`, ...
//                  `ready` is false while the door is still writing the facts
//                  its handlers read; a row left not ready (its process died
//                  mid-write) is relayed after STALE_MS and its handlers read
//                  the facts live.
//   the relay      one statement marks the event relayed AND inserts its jobs,
//                  so an event is moved once, however many processes relay.
//                  The door relays its own event the moment it is ready; a
//                  sweep in every process that runs jobs relays the rest.
//   a handler      `on(type, name, run, { applies })`, one file each under
//                  server/<domain>/handlers/. Its job is "handler:<name>",
//                  keyed "ev:<event id>:<name>", its round the event id. Every
//                  handler is idempotent: run twice, the same result.
"use strict";
const { query, uuid } = require("../../db");

const STALE_MS = () => Math.max(500, Number(process.env.OUTBOX_STALE_MS) || 60 * 1000);
const SWEEP_MS = () => Math.max(200, Number(process.env.OUTBOX_SWEEP_MS) || 5000);

const handlers = new Map();   // type -> [{ name, applies }]
let deps = {};
// server.js hands over what the handlers call (recordGift's old reactions live
// there), once, at boot.
function configure(d) { deps = { ...deps, ...d }; }
const dep = (name) => {
  if (typeof deps[name] !== "function") throw new Error(`outbox: ${name} is not configured in this process`);
  return deps[name];
};

// FIX-282 · THE WORK FOLLOWS THE GIFT. An event keeps who its gift was from when it was saved. Work can wait (a long queue, an amount
// nobody has confirmed, a gift dated ahead), and by then that record may have been merged into another: every handler looked for
// somebody nobody can see, and stopped without a word. So who it is about is read when the work runs, here, for the queued run and for
// `runNow` alike: the gift's own person, with the one saved beside it as `movedFrom` when they differ (outreach/handlers/giftFacts.js
// judges "first gift" again for them). An event that names people and no gift, or whose gift is gone, follows the merges themselves.
// `giver` is the gift's person as EVENT read it (one statement with the event: somebody is waiting on `runNow`), or nobody: no such gift.
async function peopleNow(p, giver = null) {
  const { keptNow } = require("../core/whoNow");
  if (!giver) {
    const donorIds = await keptNow(query, p.orgId, p.donorIds || []);
    return p.donorId ? { ...p, donorIds, donorId: (await keptNow(query, p.orgId, [p.donorId]))[0] } : { ...p, donorIds };
  }
  if (!p.donorId || giver === p.donorId) return p;
  return { ...p, donorId: giver, movedFrom: p.donorId, donorIds: [...new Set((p.donorIds || []).map(id => (id === p.donorId ? giver : id)))] };
}
const EVENT = `SELECT e.id, e.org_id, e.type, e.payload, e.donor_ids, e.ready, (SELECT g.donor_id FROM gifts g WHERE g.id = e.payload->>'giftId' AND g.org_id = e.org_id) AS giver
  FROM events_outbox e WHERE e.id = ?`;
// What a handler is given: the event's facts, about whoever they are about now.
async function handed(ev) {
  const payload = typeof ev.payload === "string" ? JSON.parse(ev.payload) : (ev.payload || {});
  return peopleNow({ ...payload, eventId: ev.id, orgId: ev.org_id, donorIds: ev.donor_ids || [], ready: ev.ready === true }, ev.giver);
}

const jobName = (name) => `handler:${name}`;
// One job name per handler name; a handler name may serve several event types
// (the after-change step follows both gift.recorded and donor.changed), so the
// job reads its event and runs that type's function.
const runs = new Map();   // `${type}|${name}` -> run
function on(type, name, run, { applies = () => true, maxAttempts = 5 } = {}) {
  const list = handlers.get(type) || [];
  if (!list.some(h => h.name === name)) list.push({ name, applies, maxAttempts });
  handlers.set(type, list);
  runs.set(`${type}|${name}`, run);
  require("../jobs/jobQueue").handle(jobName(name), async (p) => {
    const [ev] = await query(EVENT, [p.eventId]);
    if (!ev) return;   // pruned: it ran long ago
    const fn = runs.get(`${ev.type}|${name}`);
    if (!fn) throw new Error(`No ${name} handler for ${ev.type} in this process`);
    await fn(await handed(ev), deps);
  });
}

// SPEED-4 · TOLD ONCE PER ORG, NOT A JOB PER EVENT. Some work follows any
// change to an org, never one person's (the stored reports' refresh): a job
// per event was 2,125 jobs for one import's gifts, and the queue went through
// them at two a second while the undo waited behind. A listener here is called
// once per org each time the relay moves that org's events of its types; what
// it does is its own (it queues one folded job).
// FIX-233: inside a transaction (a file being imported) it is called once that has committed. The folded job is one row for
// the whole org: written inside, everybody else's gift waited for the file. A stop between the two loses only this: a stale
// report is worked out again when it is opened, and the hourly sweep closes the gifts people had started.
const relayedListeners = [];   // { types: Set, fn(orgId) }
function onRelayed(types, fn) { relayedListeners.push({ types: new Set(types), fn }); }
async function tellRelayed(rows) {
  const { afterCommit } = require("../db/query");
  for (const [n, l] of relayedListeners.entries()) {
    const orgs = new Set(rows.filter(ev => ev.org_id && l.types.has(ev.type)).map(ev => ev.org_id));
    for (const orgId of orgs) await afterCommit(`relayed:${n}:${orgId}`, () => l.fn(orgId));
  }
}

// FIX-80 · A PERSON'S WORK GOES FIRST. Every gift.recorded job had priority 3 whoever wrote the gift,
// so a gift typed now waited behind a whole import's thousands (staging, 22 Dec: 8,527 jobs, the
// oldest 4 h 45 min, no draft for the morning's gifts). What follows an import, a sync, an undo or a
// backfill now runs at BULK, after what follows a person's own action (PERSON), and takes at most one
// of its org's two places (jobQueue.js claim). Bulk is decided from the event itself:
//   · a gift an import or a read wrote (importId, or the import's own `fromImport`)
//   · a history read (`history`), or one of the bulk doors below
//   · a change to more than BULK_PEOPLE people at once (an undo, a merge sweep)
// A Stripe gift, a form gift, a capture, a click: a person's.
const BULK_DOORS = new Set(["csv_import", "sheet_import", "sheet_import_bring_back", "history_import", "old_reports_import",
  "giving_source_read", "qbo_read", "mail_calendar_sync"]);
const BULK_PEOPLE = 50;
function bulkOf(payload, donorIds = []) {
  const p = payload || {};
  return !!(p.bulk === true || p.importId || p.fromImport === true || p.history === true || BULK_DOORS.has(p.door)
    || (Array.isArray(donorIds) && donorIds.length > BULK_PEOPLE));
}
const priorityOf = (payload, donorIds) => {
  const { PRIORITY } = require("../jobs/jobQueue");
  return bulkOf(payload, donorIds) ? PRIORITY.BULK : PRIORITY.PERSON;
};

const ACTOR = { id: "system:outbox", name: "Steward (what follows a change)" };
const newId = () => "ev_" + uuid().replace(/-/g, "").slice(0, 20);

// The columns and values recordGift puts in its gift statement's CTE.
function rowFor(orgId, type, payload, { donorIds = [], ready = true, actor = null, id = newId() } = {}) {
  return { id, orgId, type, payload: JSON.stringify(payload || {}), donorIds: [...new Set(donorIds.filter(Boolean))], ready,
           by: (actor && actor.id) || ACTOR.id, byName: (actor && actor.name) || ACTOR.name };
}

// Write one event (a door that has no statement of its own to share). Inside
// an ambient transaction (an import) it commits, or not, with the import.
async function write(orgId, type, payload, opts = {}) {
  const r = rowFor(orgId, type, payload, opts);
  await query(
    `INSERT INTO events_outbox (id, org_id, type, payload, donor_ids, ready, created_by, created_by_name)
     VALUES (?,?,?,?::jsonb,?::text[],?,?,?)`, [r.id, r.orgId, r.type, r.payload, r.donorIds, r.ready, r.by, r.byName]);
  return r.id;
}

// The door has written the facts: merge them in and mark the event ready.
async function markReady(id, facts = {}) {
  await query(`UPDATE events_outbox SET payload = payload || ?::jsonb, ready = TRUE WHERE id = ?`, [JSON.stringify(facts), id]);
}

// FIX-255: the same for every gift of a bank slip, in one statement. list: [{ id, facts }].
async function markAllReady(list) {
  if (list.length) await query(`UPDATE events_outbox e SET payload = e.payload || v.facts::jsonb, ready = TRUE FROM unnest(?::text[], ?::text[]) AS v(id, facts) WHERE e.id = v.id`,
    [list.map(x => x.id), list.map(x => JSON.stringify(x.facts || {}))]);
}

// Move events onto the queue. `ids` relays those (a door's own, ready or not);
// without it, every ready event and every one left not ready past STALE_MS.
async function relay(ids = null) {
  const rows = ids
    ? await query(`SELECT id, org_id, type, payload, donor_ids, ready FROM events_outbox WHERE id = ANY(?::text[]) AND relayed_at IS NULL`, [ids])
    : await query(
      `SELECT id, org_id, type, payload, donor_ids, ready FROM events_outbox
        WHERE relayed_at IS NULL AND (ready OR created_at < NOW() - (?::int * INTERVAL '1 millisecond'))
        ORDER BY created_at LIMIT 500`, [STALE_MS()]);
  if (!rows.length) return 0;
  const J = { id: [], name: [], org: [], key: [], payload: [], round: [], max: [], pri: [] };
  for (const ev of rows) {
    const payload = typeof ev.payload === "string" ? JSON.parse(ev.payload) : (ev.payload || {});
    const pri = priorityOf(payload, ev.donor_ids);   // FIX-80
    for (const h of handlers.get(ev.type) || []) {
      if (!h.applies({ ...payload, ready: ev.ready })) continue;
      if (Array.isArray(payload.only) && !payload.only.includes(h.name)) continue;   // INPUT-1: a gift's day releases only what was held
      J.id.push("job_" + uuid().replace(/-/g, "").slice(0, 20)); J.name.push(jobName(h.name)); J.org.push(ev.org_id);
      J.key.push(`ev:${ev.id}:${h.name}`); J.payload.push(JSON.stringify({ eventId: ev.id })); J.round.push(ev.id); J.max.push(h.maxAttempts); J.pri.push(pri);
    }
  }
  // ONE statement: the events this call marks relayed get their jobs, and an
  // event another process marked first gets none from this one.
  const moved = await query(
    `WITH ev AS (UPDATE events_outbox SET relayed_at = NOW() WHERE id = ANY(?::text[]) AND relayed_at IS NULL RETURNING id),
          ins AS (INSERT INTO job_queue (id, name, org_id, key, payload, status, priority, run_after, round, max_attempts, created_by, created_by_name)
                  SELECT j.id, j.name, j.org, j.key, j.payload::jsonb, 'waiting', j.pri, NOW(), j.round, j.max, ?, ?
                    FROM unnest(?::text[], ?::text[], ?::text[], ?::text[], ?::text[], ?::text[], ?::int[], ?::int[]) AS j(id, name, org, key, payload, round, max, pri)
                   WHERE j.round IN (SELECT id FROM ev)
                  ON CONFLICT (key) WHERE status = 'waiting' DO NOTHING RETURNING id)
     SELECT (SELECT COUNT(*) FROM ev)::int AS events, (SELECT COUNT(*) FROM ins)::int AS jobs`,
    [rows.map(r => r.id), ACTOR.id, ACTOR.name, J.id, J.name, J.org, J.key, J.payload, J.round, J.max, J.pri]);
  const out = moved[0] || { events: 0, jobs: 0 };
  if (out.events && relayedListeners.length) await tellRelayed(rows);
  if (out.jobs) { const JQ = require("../jobs/jobQueue"); if (JQ.runsJobs()) JQ.poke(); }
  return out.events;
}
// A door relays its own event without making its caller wait on a failure:
// the sweep relays whatever this could not.
function relaySoon(id) {
  relay([id]).catch(e => console.error("[outbox] relay:", e.message));
}

// The sweep, in every process that runs jobs (the worker, or the one process).
let sweeping = false;
function startSweep() {
  if (sweeping) return;
  sweeping = true;
  const go = () => relay().catch(e => { if (!/does not exist/.test(e.message)) console.error("[outbox] sweep:", e.message); });
  const t = setTimeout(go, 1000); if (t.unref) t.unref();
  const i = setInterval(go, SWEEP_MS()); if (i.unref) i.unref();
  const p = setInterval(() => prune().catch(() => {}), 60 * 60 * 1000); if (p.unref) p.unref();
}
// Relayed events are kept a week (the job rows a day), then removed.
async function prune() {
  await query(`DELETE FROM events_outbox WHERE relayed_at < NOW() - INTERVAL '7 days'`);
}

// HONEST SCREENS: is a recompute still owed for these people (or, with no
// ids, anyone in the org)? An event not yet relayed, or its after-change job
// waiting or running, or the org's scores waiting or running (a percentile is
// the whole org's). A figure that reads true says "updating…" instead of
// showing the answer from before the change as current.
async function pending(orgId, donorIds = null) {
  const ids = donorIds ? [...new Set(donorIds.filter(Boolean))] : null;
  const [r] = await query(
    `SELECT EXISTS (
       SELECT 1 FROM events_outbox e
        WHERE e.org_id = ? ${ids ? "AND e.donor_ids && ?::text[]" : ""}
          AND e.created_at > NOW() - INTERVAL '1 day'
          AND (e.relayed_at IS NULL OR EXISTS (
                SELECT 1 FROM job_queue j WHERE j.round = e.id AND j.name = 'handler:afterChange'
                   AND j.status IN ('waiting','running'))))
        OR EXISTS (SELECT 1 FROM job_queue j WHERE j.key = 'scores:' || ? AND j.status IN ('waiting','running')) AS updating`,
    ids ? [orgId, ids, orgId] : [orgId, orgId]);
  return !!(r && r.updating);
}

// FIX-265 · WHOSE CHANGE HAS ITS AFTER-CHANGE STEP STILL TO RUN, for the hourly look at groups (server/groups/groups.js), which
// leaves them to it. `waiting`: not relayed yet, or its job waiting or running (a try that failed waits for its next one).
// `quiet`: the step was given up on, and it was one that starts no journey (a file, an Undo). A gift starts one unless it came
// from a file or is an old one, as the step's own handler decides (server/donors/handlers/afterChange.js).
async function stillToRun(orgId) {
  const rows = await query(
    `SELECT e.donor_ids, j.status, (CASE WHEN e.type = 'gift.recorded' THEN COALESCE(e.payload->>'history','') = 'true' OR COALESCE(e.payload->>'oldHistory','') = 'true' OR COALESCE(e.payload->>'fromImport','') = 'true'
                                         ELSE COALESCE(e.payload->>'startsJourneys','') <> 'true' END) AS quiet
       FROM job_queue j JOIN events_outbox e ON e.id = j.round AND e.org_id = j.org_id
      WHERE j.org_id = ? AND j.name = 'handler:afterChange' AND j.status IN ('waiting','running','dead')
     UNION ALL
     SELECT e.donor_ids, 'waiting', false FROM events_outbox e WHERE e.org_id = ? AND e.relayed_at IS NULL AND e.type IN ('gift.recorded','donor.changed')`, [orgId, orgId]);
  const out = { waiting: new Set(), quiet: new Set() };
  for (const r of rows) for (const id of r.donor_ids || []) if (r.status !== "dead") out.waiting.add(id); else if (r.quiet) out.quiet.add(id);
  return out;
}

// A door a person is waiting on (To confirm shows the thank-you draft in its
// answer) may run one handler now, in the request. Every handler is
// idempotent, so the queued copy finds the work done; a failure here is left
// to the queued copy, which tries again.
async function runNow(eventId, name) {
  const [ev] = await query(EVENT, [eventId]);
  const fn = ev && runs.get(`${ev.type}|${name}`);
  const h = ev && (handlers.get(ev.type) || []).find(x => x.name === name);
  if (!fn || !h) return false;
  const p = await handed(ev);
  if (!h.applies(p)) return false;
  try { await fn(p, deps); return true; } catch (e) { console.error(`[outbox] ${name} now (the queue will try again):`, e.message); return false; }
}

// For a door whose own follow-up must come after one handler (To confirm's
// "call to thank" goes on the Thread after the gift's journeys have had their
// turn, as it always did): resolves once that handler's job for the event has
// run (or failed for good), or there is none, or after `timeoutMs`.
async function handled(eventId, name, { timeoutMs = 30000 } = {}) {
  if (!eventId) return true;
  const until = Date.now() + timeoutMs;
  for (;;) {
    const [ev] = await query(`SELECT relayed_at FROM events_outbox WHERE id = ?`, [eventId]);
    if (!ev) return true;
    if (ev.relayed_at) {
      const [j] = await query(`SELECT 1 FROM job_queue WHERE key = ? AND status IN ('waiting','running') LIMIT 1`, [`ev:${eventId}:${name}`]);
      if (!j) return true;
    }
    if (Date.now() >= until) return false;
    await new Promise(r => setTimeout(r, 100));
  }
}

// FIX-80 item 3 · AN UNDONE IMPORT TAKES ITS WAITING JOBS WITH IT. Its events not yet relayed are
// marked relayed with no jobs, and its jobs not yet started are closed (done, with the reason), so the
// queue is not left to run thousands of them only to find each gift gone. A job already running
// finishes (every handler finds its gift gone and does nothing). Returns how many were closed.
const NOT_NEEDED = "Not needed: its import was undone before it ran.";
// FIX-270: a deposit's gifts don't say their import in the event (saying it would start nothing for them), so they are known by their own ids.
async function closeImport(orgId, importId) {
  if (!orgId || !importId) return 0;
  const ITS = "(payload->>'importId' = ? OR payload->>'giftId' IN (SELECT g.id FROM gifts g WHERE g.org_id = ? AND g.import_id = ?))";
  await query(`UPDATE events_outbox SET relayed_at = NOW() WHERE org_id = ? AND relayed_at IS NULL AND ${ITS}`, [orgId, importId, orgId, importId]);
  const r = await query(
    `UPDATE job_queue j SET status = 'done', finished_at = NOW(), last_error = ?
       FROM events_outbox e
      WHERE e.id = j.round AND e.org_id = ? AND ${ITS.replace(/payload/g, "e.payload")}
        AND j.org_id = ? AND j.status = 'waiting' AND j.name LIKE 'handler:%'
     RETURNING j.id`, [NOT_NEEDED, orgId, importId, orgId, importId, orgId]);
  return r.length;
}

// FIX-80 item 5: the gifts whose `name` handler job ("thankYouDraft") has waited or run past `olderThanMs`, with
// what a list shows of each (person, amount, day). Core reads its own tables; the caller (Outreach's
// draftsOnTheWay.js) keeps those it has not answered yet. `giftIds` when only some gifts matter. Reads only.
async function waitingFor(orgId, name, olderThanMs, giftIds = null) {
  return query(
    `SELECT DISTINCT ON (g.id) g.id AS gift_id, g.donor_id, d.name AS donor_name, g.amount::float AS amount, LEFT(g.date, 10) AS gift_date,
            j.created_at, (EXTRACT(EPOCH FROM NOW() - j.created_at) * 1000)::bigint AS waited_ms
       FROM job_queue j
       JOIN events_outbox e ON e.id = j.round AND e.org_id = j.org_id
       JOIN gifts g ON g.org_id = e.org_id AND g.id = e.payload->>'giftId'
       JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id AND d.deleted_at IS NULL AND d.erased_at IS NULL
      WHERE j.org_id = ? AND j.name = ? AND j.status IN ('waiting','running')
        AND j.created_at <= NOW() - (?::int * INTERVAL '1 millisecond')${giftIds ? " AND g.id = ANY(?::text[])" : ""}
      ORDER BY g.id, j.created_at`, [orgId, jobName(name), olderThanMs, ...(giftIds ? [giftIds] : [])]);
}

// FIX-103: which of these gifts still have `name`'s step ahead of them that waitingFor can't see yet: their event is saved and
// not relayed (the moment between a gift's save and its jobs), or the step is held for the gift's day (outreach/giftDay.js).
// The step's own rule (`applies`) is asked, never copied. A Set of gift ids.
async function stepAhead(orgId, type, name, giftIds) {
  const h = (handlers.get(type) || []).find(x => x.name === name);
  if (!h || !giftIds.length) return new Set();
  const [evs, held] = await Promise.all([
    query(`SELECT payload FROM events_outbox WHERE relayed_at IS NULL AND org_id = ? AND type = ? AND payload->>'giftId' = ANY(?::text[])`, [orgId, type, giftIds]),
    query(`SELECT gift_id FROM gift_day_holds WHERE released_at IS NULL AND org_id = ? AND handler = ? AND gift_id = ANY(?::text[])`, [orgId, name, giftIds]),
  ]);
  const facts = evs.map(e => (typeof e.payload === "string" ? JSON.parse(e.payload) : e.payload || {}));
  return new Set([...facts.filter(p => (!p.only || p.only.includes(name)) && h.applies(p)).map(p => p.giftId), ...held.map(x => x.gift_id)]);
}

module.exports = { peopleNow, stepAhead, waitingFor, closeImport, NOT_NEEDED, bulkOf, BULK_DOORS, handled, runNow, configure, dep, on, onRelayed, handlers, rowFor, write, markReady, markAllReady, relay, relaySoon, startSweep, prune, pending, stillToRun,
  ACTOR, STALE_MS, jobName };
