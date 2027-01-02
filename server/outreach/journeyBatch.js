// server/outreach/journeyBatch.js · DATES-1, FIX-206. MANY PEOPLE INTO ONE JOURNEY AT ONCE, AND ONE UNDO FOR ALL OF THEM.
//
// "Add to a journey" on the Donors list, "Apply to people who already qualify" on a journey's page, and Ask why. Each person goes
// through the one start path (maybeStartJourney, by hand): the same rules, the same reasons. A preview first, which writes nothing.
//
// FIX-206 · AN ADD FINISHES, OR SAYS IT STOPPED, AND ITS UNDO TAKES OUT EVERYBODY IT PUT IN.
//   · Each person carries the add's mark (cultivation_plans.batch_id) from the statement that starts them. The mark is the only
//     record of who an add started: the next try, the numbers and Undo all read it.
//   · The add and its job are saved together. Up to INLINE_MAX people the request does the work, for INLINE_MS; the job takes over
//     what is left, and all of it, TAKEOVER_MS after the press, if this server is gone.
//   · The place reached is saved only where it is still the place this runner read, so two of them never count anybody twice.
//   · An add that says `running` with no job waiting or running has stopped. That is worked out when it is read (stateOf).
//   · Undo works a group of people at a time, each group whole, and keeps its count, so a second press finishes one that was cut off.
"use strict";
const crypto = require("crypto");
const JQ = require("../jobs/jobQueue");
const DBQ = require("../db/query");
const { withPersonLock } = require("../shared/personLock");
const JBO = require("./journeyBatchOptions");   // FLOWS-1: who of the checked people can start each journey
const JA = require("./journeyActive");          // FLOWS-3: only an Active journey starts people
const JBP = require("./journeyBatchPeople");    // FLOWS-3: the batch preview, person by person
const WHO = require("./journeyAddPeople");      // who an add started, who it didn't reach: one definition for the numbers, their rows and Undo

const INLINE_MAX = 2000;
const MAX = 50000;
const UNDO_DAYS = 30;
const GROUP = WHO.GROUP;
const IN_A_ROW = 3;                     // this many people failing one after another isn't about them: the queue tries later
const ms = (name, plain) => Math.max(1, Number(process.env[name]) || plain);   // a test shortens these
const INLINE_MS = () => ms("JOURNEY_ADD_INLINE_MS", 5000);
const TAKEOVER_MS = () => ms("JOURNEY_ADD_TAKEOVER_MS", 30000);
const UNDO_TRY_MS = 60000;              // how long Undo keeps trying for people somebody else is saving
const ID = /^jb_[a-z0-9]{16,32}$/;
const FROM = { page: "Added from this page.", why: "Added from Ask why." };   // came_from null: the Donors list
const num = n => Number(n).toLocaleString("en-US");
const ppl = n => `${num(n)} ${Number(n) === 1 ? "person" : "people"}`;
const taken = (n, name) => `${ppl(n)} ${Number(n) === 1 ? "was" : "were"} taken out of ${name}.`;
const jobKey = id => `journeyBatch:${id}`;

const idsFrom = body => {
  const raw = Array.isArray(body && body.donorIds) ? body.donorIds : [];
  return [...new Set(raw.map(x => String(x || "").trim()).filter(x => /^[A-Za-z0-9_-]{1,64}$/.test(x)))];
};
const countsOf = skips => Object.fromEntries(Object.entries(skips).map(([k, v]) => [k, Array.isArray(v) ? v.length : Number(v) || 0]));
// The same press: this journey, these people, this choice.
const askKey = (journeyId, ids, joinOthers) => crypto.createHash("sha256").update(JSON.stringify([journeyId, !!joinOthers, [...ids].sort()])).digest("hex");

function make(ctx) {
  const { actor, advanceCultivationPlan, checkWriteAccess, journeyMod, maybeStartJourney, orgToday, orgTz, planMod, query, requireAuth, run, takeOutPlans, uuid, wrap } = ctx;
  const one = async (sql, args) => (await query(sql, args))[0];
  const batch = (orgId, id) => one("SELECT * FROM journey_batches WHERE id=? AND org_id=?", [id, orgId]);
  // The journey this add already started for them, and whether its first step ever opened. Asked by the start path, under that person's lock.
  const startedBy = (orgId, id, donorId) => one(`SELECT p.id, p.template_id, p.template_name, p.status, ${WHO.stepOpened} AS opened
      FROM ${WHO.mine} AND p.donor_id=? LIMIT 1`, [orgId, id, donorId]);
  const journeyOf = async (orgId, id) => (await one(WHO.journey, [id, orgId])) || null;

  // Who the add would start and who it would not, by the start path's own rules, in one read of the people and one of the
  // journeys they are in. FLOWS-1: the split lives in journeyBatchOptions.js, so the box's rows and this use one set of rules.
  async function split(orgId, t, ids, joinOthers = true) {
    const J = await journeyMod();
    return JBO.splitFor(J, t, ids, await JBO.loadFacts(query, orgId, ids, [t], orgToday(await orgTz(orgId))), joinOthers);   // ORG_TZ_SEAM_OK
  }
  // The lines under the count, largest first, in the shared words. A tie keeps the order SKIP_REASONS lists, so the preview and
  // the result read the same way round.
  async function linesOf(skipCounts) {
    const J = await journeyMod();
    const rank = k => { const i = Object.keys(J.SKIP_REASONS).indexOf(k); return i < 0 ? 99 : i; };
    return Object.entries(skipCounts).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1] || rank(a[0]) - rank(b[0]))
      .map(([reason, n]) => ({ reason, count: n, sentence: J.skipLine(reason, n) + "." }));
  }

  // ── STARTING THEM ─────────────────────────────────────────────────────────
  // From where the add got to, one person at a time. Whoever runs it (the request, the job, the next worker) ends in one of:
  // { finished }, { more } (time is up, or this server is stopping), { taken } (somebody else is running it, or it was undone).
  async function runAdd(orgId, id, { deadline = Infinity, stopping = () => false, each = () => {} } = {}) {
    await markStrays(orgId, id);
    const b = await batch(orgId, id);
    if (!b || b.status !== "running" || b.undone_at || b.undo_started_at) return { taken: true };
    const ids = Array.isArray(b.donor_ids) ? b.donor_ids : [];
    const at = { done: Number(b.done) || 0, started: Number(b.started) || 0, skipped: Number(b.skipped) || 0, skips: { ...(b.skip_counts || {}) } };
    let from = at.done;
    // Saved only where it is still what this runner read. Otherwise another is on the same people, and this one stops.
    // Somebody this one passed over can have been started meanwhile by another runner of the same add (they left the journey that
    // kept them out). The mark says so, so with the add held they are counted as started. Once saved, nobody starts them for it.
    let passed = [];
    const save = async p => {
      if (p.done === from) return true;
      const { changes } = await DBQ.withAmbientTransaction(async () => {
        const mine = passed.filter(x => x.place < p.done);
        passed = passed.filter(x => x.place >= p.done);
        if (mine.length) {
          await query("SELECT 1 FROM journey_batches WHERE id=? AND org_id=? FOR UPDATE", [id, orgId]);
          const got = new Set((await query(`SELECT p.donor_id FROM ${WHO.mine} AND p.donor_id = ANY(?::text[])`, [orgId, id, mine.map(x => x.donorId)])).map(x => x.donor_id));
          for (const x of mine) if (got.has(x.donorId)) for (const c of new Set([p, at])) { c.started++; c.skipped--; if (!--c.skips[x.reason]) delete c.skips[x.reason]; }
        }
        return run(`UPDATE journey_batches SET done=?, started=?, skipped=?, skip_counts=?::jsonb, error=NULL
                                      WHERE id=? AND org_id=? AND status='running' AND undone_at IS NULL AND undo_started_at IS NULL AND done=?`,
          [p.done, p.started, p.skipped, JSON.stringify(p.skips), id, orgId, from]);
      });
      from = p.done;
      return changes > 0;
    };
    const copy = () => ({ ...at, skips: { ...at.skips } });
    let good = copy(), failing = 0;      // `good`: the place before the people failing now
    while (at.done < ids.length) {
      if (Date.now() > deadline || stopping()) return (await save(good)) ? { more: true } : { taken: true };
      const donorId = ids[at.done];
      const go = () => maybeStartJourney(orgId, donorId, "by_hand", { forceJourneyId: b.template_id, joinOthers: b.join_others !== false, batchId: id, batchPlace: at.done, alreadyMine: () => startedBy(orgId, id, donorId) });
      let r, clean = true;
      try { r = await go().catch(go); }   // once more, for a moment's trouble
      catch (e) {
        clean = false;
        console.error(`[journey-add] ${id}: one person could not start: ${e.message}`);
        // Their start can be saved and only their first step not opened. Then they are in the journey, and started; the hourly
        // check opens the step (server/outreach/firstSteps.js).
        const inIt = await startedBy(orgId, id, donorId).catch(() => null);
        if (inIt) r = { started: true, planId: inIt.id, journeyId: inIt.template_id, name: inIt.template_name };
        if (++failing >= IN_A_ROW) { await save(good); throw e; }   // they are tried again with the rest, and not counted now
      }
      at.done++;
      if (r && r.started) at.started++;
      else { at.skipped++; const k = (r && r.reason) || "could_not_start"; at.skips[k] = (at.skips[k] || 0) + 1; passed.push({ donorId, place: at.done - 1, reason: k }); }
      each(donorId, r || { started: false, reason: "could_not_start" });
      if (clean) { failing = 0; good = copy(); }
      if (good.done - from >= GROUP && !(await save(good))) return { taken: true };
    }
    if (!(await save(at))) return { taken: true };
    // plan_ids: what the version before this one reads to undo it, should it ever be put back.
    const { changes } = await run(`UPDATE journey_batches SET status='done', finished_at=NOW(), donor_ids=NULL, error=NULL,
        plan_ids=(SELECT COALESCE(jsonb_agg(p.id), '[]'::jsonb) FROM ${WHO.mine})
      WHERE id=? AND org_id=? AND status='running' AND undo_started_at IS NULL AND done=?`, [orgId, id, id, orgId, ids.length]);
    return changes ? { finished: true } : { taken: true };
  }
  JQ.handle("journeyBatch", async payload => {
    if (!payload || !payload.orgId || !payload.batchId) return { skipped: true };
    try {
      const out = await runAdd(payload.orgId, payload.batchId, { stopping: JQ.isStopping });
      if (out.more) throw Object.assign(new Error("Handed back: its worker was shutting down."), { handBack: true });
      return out;
    } catch (e) {
      if (!e.handBack) await run(`UPDATE journey_batches SET error=? WHERE id=? AND org_id=?`, [String(e.message || e).slice(0, 300), payload.batchId, payload.orgId]).catch(() => null);
      throw e;
    }
  }, { long: true, timeoutMs: 3 * 60 * 60 * 1000 });

  // People a version before this build started and never marked (journeyAddPeople.js says which). Once per add.
  async function markStrays(orgId, id) {
    const b = await one(`SELECT 1 FROM journey_batches jb WHERE jb.id=? AND jb.org_id=? AND ${WHO.OLDER("jb")}`, [id, orgId]);
    if (!b) return;
    await DBQ.withAmbientTransaction(async () => {
      const s = WHO.straysSql(orgId, id);
      const strays = await query(`SELECT s.id FROM (${s.sql}) s`, s.args);
      if (strays.length) await run(WHO.mark, [id, orgId, strays.map(x => x.id)]);
      await run("UPDATE journey_batches SET ask_key='older', plan_ids='[]'::jsonb WHERE id=? AND org_id=?", [id, orgId]);
    });
  }

  // The add and the job that finishes it, saved together. Returns null when the id is taken.
  async function begin(req, t, ids, { joinOthers, id, from = null }) {
    const orgId = req.user.orgId, inline = ids.length <= INLINE_MAX;
    const made = await DBQ.withAmbientTransaction(async () => {
      const { changes } = await run(`INSERT INTO journey_batches (id, org_id, template_id, template_name, status, asked, donor_ids, join_others, came_from, ask_key, created_by, created_by_name)
                 VALUES (?,?,?,?, 'running', ?, ?::jsonb, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
        [id, orgId, t.id, t.name, ids.length, JSON.stringify(ids), joinOthers, from, askKey(t.id, ids, joinOthers), actor(req).id, actor(req).name]);
      if (!changes) return false;
      const jobId = await JQ.enqueue({ name: "journeyBatch", orgId, key: jobKey(id), payload: { orgId, batchId: id }, runAfterMs: inline ? TAKEOVER_MS() : 0 });
      await run(`UPDATE journey_batches SET job_id=? WHERE id=? AND org_id=?`, [jobId, id, orgId]);
      return true;
    });
    if (made && req.audit) { req.audit.entity("journey", t.id, t.name); req.audit.summary(`Started ${t.name} for ${ppl(ids.length)} from ${from === "page" ? "the journey's page" : from === "why" ? "Ask why" : "the Donors list"}.`, { count: ids.length, batchId: id }); }
    return made;
  }
  // Does the work here for a few seconds, up to INLINE_MAX people. False: the job has it, and starts on it now.
  async function workHere(orgId, id, count, each) {
    let out = { more: true };
    if (count <= INLINE_MAX) {
      try { out = await runAdd(orgId, id, { deadline: Date.now() + INLINE_MS(), each }); }
      catch (e) { console.error(`[journey-add] ${id}: ${e.message}`); }
    }
    if (out.finished) return true;
    if (out.more) await JQ.enqueue({ name: "journeyBatch", orgId, key: jobKey(id), payload: { orgId, batchId: id }, forward: true });
    return false;
  }
  const newBatchId = () => "jb_" + uuid().replace(/-/g, "").slice(0, 16);

  // ── WHAT A SCREEN READS ───────────────────────────────────────────────────
  // done · running · stopped · undoing · undone. Nothing is written.
  async function stateOf(b) {
    if (b.undone_at) return "undone";
    if (b.undo_started_at) return "undoing";
    if (b.status !== "running") return b.status;
    return (await JQ.keyBusy(jobKey(b.id))) ? "running" : "stopped";
  }
  const countOf = async q => Number((await one(`SELECT COUNT(*)::int AS n FROM (${q.sql}) x`, q.args)).n);
  async function show(orgId, b) {
    const status = await stateOf(b), name = b.template_name;
    const until = b.created_at ? new Date(new Date(b.created_at).getTime() + UNDO_DAYS * 86400000) : null;
    let started = Number(b.started) || 0, parts;
    const fig = (n, source) => ({ text: ppl(n), value: n, unit: n === 1 ? "person" : "people", source: { key: source, params: { batch: b.id } } });   // drawn as a <Figure>
    if (status === "stopped") {
      started = await countOf(WHO.startedSql(orgId, b.id));
      const left = await countOf(WHO.notReachedSql(orgId, b.id));
      parts = left
        ? ["It stopped partway. ", fig(started, "journey-add-started"), ` started ${name}, and `, fig(left, "journey-add-not-reached"), ` ${left === 1 ? "wasn't" : "weren't"} reached. To finish, add the same people again. Nobody starts twice.`]
        : [fig(started, "journey-add-started"), ` started ${name}.`];
    } else if (status === "undoing") {
      const out = Number(b.undone_people) || 0;
      parts = [`Undo has taken out ${num(out)} of ${ppl(out + await stillIn(orgId, b.id))} so far. If it stopped, press Undo again to finish.`];
    } else if (status === "undone") parts = [`Undone. ${taken(b.undo_started_at || Number(b.undone_people) ? b.undone_people : started, name)}`];   // one undone before this build kept no count
    else if (status === "running") parts = [`Starting ${name}: ${num(b.done)} of ${num(b.asked)} people so far.`];
    else parts = [`${ppl(started)} started ${name}.`];
    return {
      batchId: b.id, journeyId: b.template_id, name, status, asked: Number(b.asked) || 0, done: Number(b.done) || 0, started, skipped: Number(b.skipped) || 0,
      lines: await linesOf(b.skip_counts || {}), from: FROM[b.came_from] || "Added from the Donors list.",
      canUndo: status === "undoing" || (["done", "stopped"].includes(status) && !!until && until > new Date()), undoUntil: until ? until.toISOString() : null, error: b.error || null,
      parts, sentence: parts.map(p => (typeof p === "string" ? p : p.text)).join(""),
    };
  }
  const stillIn = async (orgId, id) => Number((await one(`SELECT COUNT(*)::int AS n FROM ${WHO.mine} AND p.status='active'`, [orgId, id])).n);
  const answer = async (res, orgId, id) => {
    const s = await show(orgId, await batch(orgId, id)), job = s.status === "running";
    return res.status(job ? 202 : 200).json({ ...s, job });
  };

  // ── UNDO ──────────────────────────────────────────────────────────────────
  // Every journey the add started is stopped: the steps not yet done go, with their open Thread and any draft waiting for review,
  // and a step already done stays done. A journey nobody has done a step of comes back out entirely, as if it had not started.
  // Anything the start moved or replaced is put back, and each person's soonest remaining step takes their Thread again.
  //
  // One group is one transaction, for people in the order of their ids, each under their own journey lock. A person somebody else
  // is saving is not waited for with the others held: the group lets go and is tried again, so an import is never the one to give way.
  async function takeOutGroup(orgId, b, donorIds, who) {
    await run("SET LOCAL lock_timeout = '250ms'");
    const locked = async rest => {
      if (rest.length) return withPersonLock("journey", orgId, rest[0], () => locked(rest.slice(1)));
      const live = await query(`SELECT p.* FROM ${WHO.mine} AND p.donor_id = ANY(?::text[]) AND p.status='active'`, [orgId, b.id, donorIds]);
      if (live.length) await takeOut(orgId, b, live, who);
      return live.length;
    };
    return locked(donorIds);
  }
  async function takeOut(orgId, b, live, who) {
    await takeOutPlans(orgId, live, { keepDone: `${WHO.STOPPED_BY_UNDO} ${who.name || "a person"}. Steps already done stay done.`, between: [b.created_at, b.finished_at] });
    await run(`UPDATE journey_sends SET status='skipped', reason='batch_undone', updated_at=NOW() WHERE org_id=? AND plan_id = ANY(?::text[]) AND ${require("./sendStates").WAITS()}`, [orgId, live.map(p => p.id)]);
    for (const donorId of [...new Set(live.map(p => p.donor_id))].sort()) await advanceCultivationPlan(orgId, donorId, { actorId: who.id, actorName: who.name });
    await run("UPDATE journey_batches SET undone_people = undone_people + ? WHERE id=? AND org_id=?", [live.length, b.id, orgId]);
  }
  // Somebody else is saving one of them (a lock not given in time, or the two of them waiting on each other).
  const busy = e => e && ["55P03", "40P01"].includes(e.code);
  async function takeOutThese(orgId, b, donorIds, who) {
    const until = Date.now() + UNDO_TRY_MS;
    for (;;) {
      try { return await DBQ.withAmbientTransaction(() => takeOutGroup(orgId, b, donorIds, who)); }
      catch (e) {
        if (!busy(e) || Date.now() > until) throw e;
        await new Promise(r => setTimeout(r, 200));
      }
    }
  }
  // A group that fails for any other reason is taken one person at a time. Whoever fails alone is passed over, never the whole
  // Undo: they are left out of the next ask, and still in the journey for the next press.
  async function takeOutAll(orgId, b, who) {
    const passed = [];
    for (;;) {
      const next = (await query(`SELECT DISTINCT p.donor_id FROM ${WHO.mine} AND p.status='active' AND NOT (p.donor_id = ANY(?::text[])) ORDER BY p.donor_id LIMIT ?`, [orgId, b.id, passed, GROUP])).map(r => r.donor_id);
      if (!next.length) return passed.length;
      try { await takeOutThese(orgId, b, next, who); continue; }
      catch (e) { if (busy(e)) throw e; }
      for (const donorId of next) {
        try { await takeOutThese(orgId, b, [donorId], who); }
        catch (e) { if (busy(e)) throw e; passed.push(donorId); console.error(`[journey-add] undo ${b.id}: one person could not be taken out: ${e.message}`); }
      }
    }
  }
  // Who an Undo had to pass over, by name while they are few enough to read.
  async function passedOver(orgId, b) {
    const names = await require("../core/personNames").names(query, orgId, (await query(`SELECT p.donor_id FROM ${WHO.mine} AND p.status='active'`, [orgId, b.id])).map(r => r.donor_id));
    const n = names.length, who = n > 3 ? ppl(n) : n === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[n - 1]}`;
    const out = Number(b.undone_people) || 0;
    return `Undo took out ${num(out)} of ${ppl(out + n)}. ${who} ${n === 1 ? "is" : "are"} still in ${b.template_name}, because taking them out failed. Press Undo again to try again.`;
  }
  async function undo(req, res) {
    const orgId = req.user.orgId, id = req.params.batchId, who = actor(req);
    let b = await batch(orgId, id);
    if (!b) return res.status(404).json({ error: "Not found" });
    const now = await show(orgId, b);
    if (now.status === "undone") return res.status(409).json({ error: "already_undone", sentence: "This batch has already been undone." });
    if (now.status === "running") return res.status(409).json({ error: "still_running", sentence: "It is still starting people. Undo it when it finishes." });
    if (!now.canUndo) return res.status(409).json({ error: "too_late", sentence: `A batch can be undone for ${UNDO_DAYS} days. This one is older than that.` });
    await markStrays(orgId, id);
    // From here this add starts nobody else (journeyStart.js asks, in the statement that starts them). finished_at of one that
    // stopped is when it last started somebody, so a Thread she opens herself afterwards is never taken for its own.
    // And from here nothing of its is mailed, even to somebody this Undo is cut off before it reaches: what is waiting to send is
    // skipped in the same save, and what would schedule, draft or send another asks first (beingUndone in journeys.js).
    await DBQ.withAmbientTransaction(async () => {
      await run(`UPDATE journey_batches SET undo_started_at = COALESCE(undo_started_at, NOW()),
                   finished_at = COALESCE(finished_at, (SELECT MAX(p.created_at) FROM ${WHO.mine}), created_at)
                  WHERE id=? AND org_id=?`, [orgId, id, id, orgId]);
      await run(`UPDATE journey_sends SET status='skipped', reason='batch_undone', updated_at=NOW()
                  WHERE org_id=? AND plan_id IN (SELECT p.id FROM ${WHO.mine}) AND ${require("./sendStates").WAITS()}`, [orgId, orgId, id]);
    });
    b = await batch(orgId, id);
    let left = 0;
    try { left = await takeOutAll(orgId, b, who); }
    catch (e) {
      console.error(`[journey-add] undo ${id}: ${e.message}`);
      b = await batch(orgId, id);
      const out = Number(b.undone_people) || 0;
      return res.status(503).json({ error: "undo_stopped", undone: out, sentence: `Undo stopped after taking out ${num(out)} of ${ppl(out + await stillIn(orgId, id))}. Press Undo again to finish.` });
    }
    if (left && await stillIn(orgId, id)) {
      b = await batch(orgId, id);
      return res.status(503).json({ error: "undo_unfinished", undone: Number(b.undone_people) || 0, sentence: await passedOver(orgId, b) });
    }
    await run(`UPDATE journey_batches SET undone_at=NOW(), undone_by=?, undone_by_name=? WHERE id=? AND org_id=? AND undone_at IS NULL`, [who.id, who.name, id, orgId]);
    const n = Number((await batch(orgId, id)).undone_people) || 0;
    const stopped = Number((await one(`SELECT COUNT(*)::int AS n FROM ${WHO.mine} AND p.status='abandoned' AND starts_with(p.replaced_reason, ?)`, [orgId, id, WHO.STOPPED_BY_UNDO])).n);
    if (req.audit) { req.audit.entity("journey", b.template_id, b.template_name); req.audit.summary(`Undid adding ${ppl(n)} to ${b.template_name}.`, { batchId: id, count: n }); }
    res.json({ batchId: id, undone: n, removed: n - stopped, stopped,
      sentence: taken(n, b.template_name) + (stopped ? ` ${num(stopped)} had a step done already; that step stays done.` : "") });
  }
  // The undo a tab opened before this build presses (POST /journeys/:id/apply/undo) takes people out itself. An add it has emptied
  // is closed, so the journey's page doesn't offer to undo it again.
  async function closeIfEmptied(req, batchIds) {
    for (const id of batchIds) {
      const b = await batch(req.user.orgId, id);
      if (!b || b.undone_at || (await stateOf(b)) === "running" || await stillIn(b.org_id, id)) continue;
      await run(`UPDATE journey_batches SET undo_started_at=COALESCE(undo_started_at, NOW()), undone_at=NOW(), undone_people=GREATEST(undone_people, started), undone_by=?, undone_by_name=? WHERE id=? AND org_id=?`,
        [actor(req).id, actor(req).name, id, b.org_id]);
    }
  }

  // POST /journeys/:id/apply for more than one person. Finished here, the answer is what it always was, with the add's id.
  // Not finished, it is where the add has got to, and no plan ids: nothing to undo yet.
  async function apply(req, res, t, ids, { joinOthers, from }) {
    const orgId = req.user.orgId, id = newBatchId(), detail = { started: [], skipped: [] };
    await begin(req, t, ids, { joinOthers, id, from });
    const finished = await workHere(orgId, id, ids.length, (donorId, r) => { (r.started ? detail.started : detail.skipped).push({ donorId, ...r }); });
    const s = await show(orgId, await batch(orgId, id));
    if (!finished) return res.status(202).json({ journeyId: t.id, name: t.name, batchId: id, job: true, status: s.status, started: s.started, skipped: s.skipped, detail: { started: [], skipped: [] }, planIds: [], sentence: s.sentence });
    res.json({ journeyId: t.id, name: t.name, batchId: id, job: false, status: s.status, started: detail.started.length, skipped: detail.skipped.length, detail,
      planIds: detail.started.map(r => r.planId), sentence: `${num(detail.started.length)} ${detail.started.length === 1 ? "person" : "people"} joined ${t.name}.` });
  }

  function register(app) {
    const tooMany = `That is more than ${num(MAX)} people at once. Narrow the list first.`;
    JBO.register(app, { query, journeyMod, requireAuth, wrap, batchIdsFrom: idsFrom, BATCH_MAX: MAX, orgToday, orgTz });   // FLOWS-1 item 1

    // THE PREVIEW. A POST because the list can be thousands of ids long; it writes nothing.
    app.post("/journeys/:id/batch/preview", requireAuth, wrap(async (req, res) => {
      const orgId = req.user.orgId;
      const t = await journeyOf(orgId, req.params.id);
      if (!t) return res.status(404).json({ error: "Not found", message: "That journey no longer exists." });
      const ids = idsFrom(req.body);
      if (!ids.length) return res.status(400).json({ error: "no_donors", sentence: "Check at least one person first." });
      if (ids.length > MAX) return res.status(400).json({ error: "too_many", sentence: tooMany });
      const joinOthers = !(req.body && req.body.joinOthers === false);
      const PL = await planMod();
      const J = await journeyMod();
      if (await JA.refuseNotActive(res, query, J, orgId, t)) return;   // FLOWS-3
      const DDj = await import("../../shared/displayDate.js");
      const who = await split(orgId, t, ids, joinOthers);
      const today = orgToday(await orgTz(orgId));                 // ORG_TZ_SEAM_OK
      const v = PL.validateTemplate({ name: t.name, steps: t.steps });
      // FLOWS-3: per person, and from the journey's own date when it has one.
      const per = await JBP.batchPeople(query, orgId, t, ids, who, today, v.ok ? v.steps : null);
      // FLOWS-12 item 4: one date only when everyone's own first step falls on it.
      const own = per.people.find(p => p.firstStep);
      const first = own && per.oneDate ? own.firstStep : null;
      const n = who.willStart.length;
      const lines = await linesOf(countsOf(who.skips));
      const sends = await require("./journeySendState").journeySends(query, orgId, t.id);
      res.json({
        journeyId: t.id, name: t.name, asked: ids.length, willStart: n, joinOthers,
        firstStep: first ? { label: first.label, dueDate: first.dueDate, dueLabel: DDj.displayDate(first.dueDate) } : null,
        oneDate: per.oneDate,
        lines, runsAsJob: ids.length > INLINE_MAX, breakdown: per.breakdown, people: per.people, anchorNote: per.anchorNote,
        touches: J.touchesSentence(t.steps || []),
        sentence: `${num(n)} ${n === 1 ? "person" : "people"} will start ${t.name}.`
          + (first ? ` The first step is "${first.label}", due ${DDj.displayDate(first.dueDate)}.`
            : own ? ` The first step is "${own.firstStep.label}", due on each person's own date (listed below).` : "")
          + " " + sends.sentence, sends: sends.sends,   // FIX-73 item 3
      });
    }));

    // THE START. The box makes the id before it sends (FIX-206), so a press whose answer was lost can be looked up, or pressed again,
    // and is still one add. An id that is anything else's is refused, in words that say nothing about what it is.
    app.post("/journeys/:id/batch", requireAuth, checkWriteAccess, wrap(async (req, res) => {
      const orgId = req.user.orgId;
      const t = await journeyOf(orgId, req.params.id);
      if (!t) return res.status(404).json({ error: "Not found", message: "That journey no longer exists." });
      const ids = idsFrom(req.body);
      if (!ids.length) return res.status(400).json({ error: "no_donors", sentence: "Check at least one person first." });
      if (ids.length > MAX) return res.status(400).json({ error: "too_many", sentence: tooMany });
      const joinOthers = !(req.body && req.body.joinOthers === false);
      const asked = req.body && req.body.batchId;
      if (asked != null && !(typeof asked === "string" && ID.test(asked))) return res.status(400).json({ error: "bad_id", sentence: "Close this box and press Add to a journey again." });
      const id = asked || newBatchId();
      // Null: the id is free. True: answered.
      const again = async () => {
        const [b] = asked ? await query("SELECT org_id, ask_key FROM journey_batches WHERE id=?", [id]) : [];
        if (!b) return null;
        if (b.org_id !== orgId || b.ask_key !== askKey(t.id, ids, joinOthers)) res.status(409).json({ error: "id_taken", sentence: "Nobody was started. Close this box and press Add to a journey again." });
        else await answer(res, orgId, id);
        return true;
      };
      if (await again()) return;
      if (await JA.refuseNotActive(res, query, await journeyMod(), orgId, t)) return;   // FLOWS-3
      if (!(await begin(req, t, ids, { joinOthers, id }))) return again();
      await workHere(orgId, id, ids.length);
      await answer(res, orgId, id);
    }));

    // An add's progress and counts. A GET, and it writes nothing.
    app.get("/journeys/batches/:batchId", requireAuth, wrap(async (req, res) => {
      const b = await batch(req.user.orgId, req.params.batchId);
      if (!b) return res.status(404).json({ error: "Not found" });
      res.json(await show(req.user.orgId, b));
    }));
    // The adds this org can still undo or is still running, newest first (the 30 days).
    app.get("/journeys/batches", requireAuth, wrap(async (req, res) => {
      const rows = await query(`SELECT * FROM journey_batches WHERE org_id=? AND created_at > NOW() - (?::int * INTERVAL '1 day')
                                 ORDER BY created_at DESC LIMIT 50`, [req.user.orgId, UNDO_DAYS]);
      res.json({ batches: await Promise.all(rows.map(b => show(req.user.orgId, b))) });
    }));
    app.post("/journeys/batches/:batchId/undo", requireAuth, checkWriteAccess, wrap(undo));
  }

  return { register, apply, closeIfEmptied };
}

module.exports = { make };
