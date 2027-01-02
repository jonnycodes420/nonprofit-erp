// server/core/missedStep.js · FIX-273, FIX-280. SILENCE IS ONLY HEARD WHERE STEWARD CAN LISTEN.
//
// A monthly gift "did not arrive" only on the word of a good, whole read of the company it comes through. This file holds,
// once, for everything that reads that silence:
//
//   judged      which late plans may open a step now: the company could be read, and no payment Steward has seen and that
//               isn't a gift yet (not cleared, can't be read, "Same gift?") is this one
//   closePaid   the step closes when that plan's gift comes in. One somebody here worked on stays theirs
//   tie         a gift that was here already and turns out to be the plan's payment takes the plan's reference
//   blind       the connections whose silence can't be believed now, why, and the last day it could
//   blindFor    the same, for the people who gave through them
//   seenOf      the payments Steward has seen that aren't gifts yet: `judged` and an email about silence both look here
//
// A failure the company itself reports is news, not silence, and never comes through `judged`.
// Giving, Tasks and the journeys each answer for their own rows and register here (server/give/lateGifts.js, server/tasks/lateSteps.js,
// server/tasks/quietTask.js, server/majorGifts/planBegan.js).
"use strict";
const orgTime = require("../../shared/numbers/orgTime");
const { centsOf } = require("../../shared/numbers/money");

const REASON = "gift_arrived";
const TASK_REASON = "Closed when the gift came in";
const SEEN_DAYS = 10;   // a payment made this long before the expected day is this month's
const ASKED = {};
const register = part => Object.assign(ASKED, part);
const ask = () => { if (!ASKED.planBegan) require("../boot/signalReaders"); return ASKED; };
const isCustom = p => String(p || "").startsWith("custom-");   // FIX-111: one people connected, which sends its gifts
const words = s => String(s || "").trim().toLowerCase().replace(/\s+/g, " ");
const parse = v => (typeof v === "string" ? JSON.parse(v) : v) || {};

// A source whose silence can be read at all: signed in, answering, and (one that sends its own gifts) turned on.
function listens(s, justRead) {
  if (s.source_status === "disconnected" || ((s.source_status !== "active" || s.half_read) && !justRead)) return false;
  if (!isCustom(s.provider)) return !!s.sealed;
  const c = parse(s.config);
  return !!c.onAt && !c.paused;
}

// `plans`: the late ones, each with donor_name, source_status, sealed, config. Answers the ones a step may be opened for.
// `justRead`: a whole read of their source has just gone through (its status is written after this).
async function judged(query, orgId, plans, { justRead = false, tz = null } = {}) {
  const open = plans.filter(r => listens(r, justRead));
  if (!open.length) return [];
  const own = [...new Set(open.filter(r => isCustom(r.provider)).map(r => r.source_id))];
  // Nothing is fetched from a company that sends its gifts. Its silence counts once it has sent something since the expected day.
  const heard = await require("../connections/custom/waits").heardOn(query, orgId, own, tz), lastOf = id => { const h = heard.get(id); return h && !h.stopped && !h.unread ? h.on || "" : ""; };
  const late = open.filter(r => !isCustom(r.provider) || lastOf(r.source_id) >= String(r.expected_next).slice(0, 10));
  if (!late.length) return [];
  const from = late.map(r => String(r.expected_next).slice(0, 10)).sort()[0];
  const seen = await seenOf(query, orgId, [...new Map(late.map(r => [r.source_id, { id: r.source_id, provider: r.provider, config: r.config }])).values()], orgTime.addDays(from, -SEEN_DAYS));
  return late.filter(r => {
    const start = orgTime.addDays(String(r.expected_next).slice(0, 10), -SEEN_DAYS);
    return !seen({ id: r.donor_id, name: r.donor_name }, r.source_id).some(x => (x.cents == null || centsOf({ cents: x.cents }) === centsOf({ cents: r.amount_cents })) && (!x.on || x.on >= start));
  });
}

// The payments of these connections that Steward has seen and that aren't gifts yet: not cleared, can't be read, or asked about
// ("Same gift?"). Answers a look: (person, one connection or any) -> [{ sourceId, cents, on }].
// A payment with no name holds nobody back, or one unreadable row would hide every real miss.
async function seenOf(query, orgId, sources, since = "") {
  const ids = sources.map(s => s.id), by = new Map(), put = (k, x) => { if (!by.has(k)) by.set(k, []); by.get(k).push(x); };
  if (!ids.length) return () => [];
  for (const q of await query(
    `SELECT source_id, donor_id, amount_cents::float8 AS cents, LEFT(occurred_at::text, 10) AS on_day FROM gift_duplicate_questions
      WHERE org_id=? AND source_id = ANY(?::text[]) AND status='open' AND LEFT(occurred_at::text, 10) >= ?`, [orgId, ids, since]))
    if (q.donor_id) put(`d ${q.donor_id}`, { sourceId: q.source_id, cents: q.cents, on: q.on_day });
  const named = [...await require("../connections/waiting").rowsOf(query, orgId, sources.map(s => ({ ...s, status: "active" }))),
    ...await require("../connections/custom/waits").namedWaits(query, orgId, sources.filter(s => isCustom(s.provider)).map(s => s.id))];
  for (const w of named) if (words(w.who)) put(`n ${words(w.who)}`, { sourceId: w.sourceId, cents: w.cents, on: w.since });
  return (who, sourceId = null) => [...(by.get(`d ${who.id}`) || []), ...(by.get(`n ${words(who.name)}`) || [])].filter(x => !sourceId || x.sourceId === sourceId);
}

// Somebody here logged something with this person since the step `t` opened: a gift coming in, on "Check now" too, isn't that.
const WORKED_ON = t => `EXISTS (SELECT 1 FROM interactions i WHERE i.org_id = ${t}.org_id AND i.donor_id = ${t}.donor_id AND i.created_at > ${t}.created_at
  AND COALESCE(i.created_by, '') NOT LIKE 'system:%' AND i.type NOT IN ('activity', 'gift'))`;

// Every step the check opened whose plan has been paid since closes, unless it is somebody's own by now.
async function closePaid(orgId, sourceId) {
  const paid = await ask().paidSteps(orgId, sourceId);
  if (!paid.length) return [];
  return require("../db/query").inOneSave(async () => {
    const { query } = require("../../db"), closed = new Map((await ask().closeLate(orgId, paid, { reason: REASON, taskReason: TASK_REASON })).map(t => [t.id, t.donor_id]));
    const done = paid.filter(r => closed.get(r.step_id) === r.donor_id);
    if (!done.length) return [];
    await ask().letGo(orgId, done.map(r => r.plan_id));
    await ask().judgeAgain(orgId, done.map(r => r.donor_id));   // another plan of theirs, missed while this step was open, has none
    const names = new Map((await query("SELECT id, name FROM donors WHERE org_id = ? AND id = ANY(?::text[])", [orgId, done.map(r => r.donor_id)])).map(d => [d.id, d.name]));
    const TL = require("../donors/timelineLine"), { displayDateShort } = await import("../../shared/displayDate.js"), { spokenFirst } = require("../../shared/spokenName.cjs");
    for (const r of done) {
      const first = spokenFirst(names.get(r.donor_id)), on = String(r.last_gift_on).slice(0, 10);
      await TL.writeTimelineLine({ orgId, donorId: r.donor_id, actorId: "system:giving-source", actorName: "Steward", key: `gift_arrived:${r.step_id}`, inTurn: true,
        note: `${first ? `${first}'s` : "Their"} ${TL.lineMoney(r.cents / 100)} came in on ${displayDateShort(on, new Date(on + "T12:00:00"))}, so Steward closed this step.` });
    }
    return done.map(r => r.step_id);
  });
}

// Gifts that were here already (typed, or from the company's own file) are these payments: [{ giftId, ref, cents, on }]. Each
// takes its plan's reference, and keeps the source it is counted under: a gift from a file didn't come in through the
// connection. One statement, and nothing is written for a gift that has its reference. Answers them with who gave.
async function tie(query, orgId, sourceId, seen) {
  if (!seen.length) return [];
  const ids = [...new Set(seen.map(s => s.giftId))], named = [...new Map(seen.filter(s => s.ref).map(s => [s.giftId, { id: s.giftId, ref: s.ref }])).values()];
  if (named.length) await query(
    `UPDATE gifts g SET provider_recurring_ref = x.ref FROM jsonb_to_recordset(?::jsonb) AS x(id text, ref text)
      WHERE g.id = x.id AND g.org_id = ? AND g.provider_recurring_ref IS NULL AND g.stripe_payment_id IS NULL AND (g.giving_source_id IS NULL OR g.giving_source_id = ?) RETURNING g.id`,
    [JSON.stringify(named), orgId, sourceId]);
  const who = new Map((await query("SELECT id, donor_id FROM gifts WHERE org_id = ? AND id = ANY(?::text[])", [orgId, ids])).map(g => [g.id, g.donor_id]));
  return seen.filter(s => who.get(s.giftId)).map(s => ({ ...s, donorId: who.get(s.giftId) }));
}

// The plans of one source, brought up to date (server/boot/helpers-1.js refreshRecurringForDonors), for a door that isn't the read.
let refresh = null;
const registerRefresh = fn => { refresh = fn; };
async function planPaid(query, orgId, source, seen, day) {
  if (!refresh || !seen.length || !await ask().hasPlan(orgId, source.id, seen.map(s => s.donorId))) return;
  await refresh(orgId, source.id, source.provider, [...new Set(seen.map(s => s.donorId))], day, seen);
  await closePaid(orgId, source.id);
}
// The last day one of these payments paid this plan: its own reference, or its amount where the plan is only a pattern.
const paidOn = (seen, plan) => seen.filter(s => centsOf({ cents: s.cents }) === centsOf({ cents: plan.amount_cents }) && (!plan.recurring_ref || s.ref === plan.recurring_ref)).reduce((a, s) => (!a || s.on > a ? s.on : a), null);

// After a read: a step whose gift is here now closes, and then a gift may be late, only when the whole source was read. Not
// one page of many, one Square location, or what a look back found. `sweep` is sweepMissedRecurring.
async function afterRead(orgId, sourceId, { whole, sweep, today }) {
  await closePaid(orgId, sourceId);
  return whole ? (await sweep(orgId, { today, sourceId, justRead: true })).opened : 0;
}

// ── WHAT CAN'T BE READ NOW ─────────────────────────────────────────────────
// One somebody disconnected isn't here: they switched it off, and from then on its gifts are typed.
// Each one's `kind` is why, and `since` the last day its silence meant anything:
//   error    it refuses, or doesn't answer                  the last good check
//   half     the last read stopped at its page limit        the last whole one
//   unread   what it sends can't be read                    the first payment that couldn't, or the last message that could
//   paused, stopped   somebody paused it, or its address stopped taking messages      that day
//   silent   it sends its own gifts and has sent nothing since. Nothing is fetched from it, so this looks just like a fault
async function blind(query, orgId, tz = null) {
  const all = await ask().maybeBlind(query, orgId);
  if (!all.length) return [];
  const zone = tz || ((await query("SELECT timezone FROM orgs WHERE id = ?", [orgId]))[0] || {}).timezone;
  const dayOf = at => (at ? orgTime.orgToday({ timezone: zone }, new Date(at)) : null);   // ORG_TZ_SEAM_OK: the org's own day
  const WAIT = require("../connections/waiting"), fetched = all.filter(s => !isCustom(s.provider) && s.status !== "error" && !s.half_read), own = all.filter(s => isCustom(s.provider));
  const unread = new Map();
  for (const w of await WAIT.rowsOf(query, orgId, fetched)) if (w.state === "open" && w.reason !== "pending") { if (!unread.has(w.sourceId)) unread.set(w.sourceId, []); unread.get(w.sourceId).push(w); }
  const heard = await require("../connections/custom/waits").heardOn(query, orgId, own.map(s => s.id), zone), today = dayOf(Date.now());
  const why = s => {
    const c = parse(s.config);
    if (!isCustom(s.provider)) {
      if (s.status === "error") return { kind: "error", since: dayOf(s.last_synced_at) };
      if (s.half_read) return { kind: "half", since: dayOf(c.wholeAt || null) };
      const rows = unread.get(s.id) || [];
      return WAIT.needsYou(rows) ? { kind: "unread", since: rows.map(r => r.since).sort()[0] || null } : null;
    }
    if (!c.onAt) return null;
    const h = heard.get(s.id) || {}, last = [h.on, String(s.quiet_incident || "").startsWith("quiet:2") ? s.quiet_incident.slice(6, 16) : null].filter(Boolean).sort().pop() || dayOf(c.onAt);
    return h.stopped ? { kind: "stopped", since: dayOf(h.stopped) } : c.paused ? { kind: "paused", since: dayOf(c.paused.at) || last } : h.unread ? { kind: "unread", since: last }
      : last < today ? { kind: "silent", since: last } : null;
  };
  return all.map(s => { const w = why(s); return w && { id: s.id, name: s.name, provider: s.provider, ...w }; }).filter(Boolean)
    .sort((a, b) => ((a.since || "") < (b.since || "") ? -1 : (a.since || "") > (b.since || "") ? 1 : a.id < b.id ? -1 : 1));
}

// Of these people, who gave through one of them: donor id -> those connections, the longest unread first. Through it is counted
// under it, or carries one of that company's payment ids: a gift typed, or from the company's own file, that the connection
// matched keeps the source it came by. An organization has one live connection to a company, so an id from the one before it,
// since disconnected, is this company's too.
async function blindFor(query, orgId, donorIds, sources) {
  const out = new Map();
  if (!sources.length || !donorIds.length) return out;
  const via = new Set((await query(
    `SELECT DISTINCT g.donor_id, s.id FROM gifts g JOIN jsonb_to_recordset(?::jsonb) AS s(id text, provider text)
         ON g.giving_source_id = s.id
         OR (g.external_id IS NOT NULL AND split_part(g.external_id, ':', 1) = s.provider)
         OR (g.also_external_ids IS NOT NULL AND EXISTS (SELECT 1 FROM jsonb_array_elements_text(g.also_external_ids) k WHERE split_part(k, ':', 1) = s.provider))
      WHERE g.org_id = ? AND g.donor_id = ANY(?::text[])`,
    [JSON.stringify(sources.map(s => ({ id: s.id, provider: s.provider }))), orgId, donorIds])).map(r => `${r.donor_id} ${r.id}`));
  for (const d of donorIds) { const mine = sources.filter(s => via.has(`${d} ${s.id}`)); if (mine.length) out.set(d, mine); }
  return out;
}

// ── AN EMAIL ABOUT SILENCE ─────────────────────────────────────────────────
// Was this journey started because somebody did not give? A group counts when its rule reads giving that isn't there: one
// kept by hand, or one of people who did give, doesn't. Started by a person (no event on the plan), it is never held.
const QUIET_TRIGGERS = ["lapsed", "lapsing", "email_engaged_no_gift"];
// A last gift before some day is silence. An amount or a count is only when it is nothing at all: "gave $500 at most" gave.
const AMOUNTS = ["last_gift_amount", "lifetime", "largest_gift", "this_year", "gift_count"];
const isSilence = c => (c.field === "last_gift_date" && ["before", "blank"].includes(c.op))
  || (AMOUNTS.includes(c.field) && (c.op === "blank" || (["lte", "nlte", "eq"].includes(c.op) && c.value !== "" && c.value != null && Number(c.value) === 0)));
const loose = v => { try { return parse(v); } catch { return {}; } };
async function readsSilence(query, orgId, rules, depth = 0) {
  const r = loose(rules), gone = v => ["lapsed", "lapsing"].includes(String(v));
  if (r.lapsing || gone(r.lifecycle) || r.closeness === "cooling" || r.given === "never" || r.bunt || r.attendedNoGift || Object.keys(r).some(k => k.startsWith("notGave"))) return true;
  const where = (loose(r.where).conditions || []).filter(Boolean);
  if (where.some(c => c.field === "lapse" || (c.field === "lifecycle" && gone(c.value)) || (c.field === "closeness" && c.value === "cooling") || isSilence(c))) return true;
  if (/laps|bunt|quiet|not.?give|stopped/i.test(JSON.stringify(loose(r.report)))) return true;
  const inside = [r.groupId, ...where.filter(c => c.field === "group").map(c => c.value)].filter(Boolean).map(String);
  if (depth < 3) for (const g of inside) if (await groupReadsSilence(query, orgId, g, depth + 1)) return true;
  return false;
}
async function groupReadsSilence(query, orgId, id, depth = 0) {
  const g = await ask().groupRule(query, orgId, id);
  return !!g && g.kind === "dynamic" && readsSilence(query, orgId, g.rules, depth);
}
// What an email of this plan does now: null (it goes), { why: "source_wait", waits } or { why: "gave_after_all" }.
// `kept`: what is the same for the whole organization, asked once by a caller with many of them.
async function heldBySilence(query, orgId, donorId, planId, tz, kept = {}) {
  const p = planId ? await ask().planBegan(query, orgId, planId) : null;
  if (!p || !p.trigger_event) return null;
  const once = (k, f) => (kept[k] = kept[k] || f()), group = String(p.trigger_event).split(":")[1] || "";
  if (!QUIET_TRIGGERS.includes(p.trigger_key) && !(p.trigger_key === "joined_group" && await once("group " + group, () => groupReadsSilence(query, orgId, group)))) return null;
  // One that sends its own gifts has to have sent something since the plan began. Then the silence it began for was real.
  const began = orgTime.orgToday({ timezone: tz }, new Date(p.created_at));   // ORG_TZ_SEAM_OK
  const cant = (await blindFor(query, orgId, [donorId], (await once("blind", () => blind(query, orgId, tz))).filter(s => s.kind !== "silent" || s.since < began))).get(donorId);
  if (cant) return { why: "source_wait", waits: cant[0].kind === "silent" ? `Waits until ${cant[0].name} sends something` : cant[0].kind === "paused" ? `Waits until ${cant[0].name} is turned back on` : `Waits until Steward can read ${cant[0].name} again` };
  // Recorded since it began, and newer than anything Steward knew of then: the reason is gone.
  const KEPT = require("../../shared/numbers/money").KEPT;
  const [g] = await query(
    `SELECT d.name, MAX(LEFT(g.date, 10)) AS last, MAX(LEFT(g.date, 10)) FILTER (WHERE g.created_at <= ?) AS knew, MAX(LEFT(g.date, 10)) FILTER (WHERE g.created_at > ?) AS since
       FROM donors d LEFT JOIN gifts g ON g.org_id = d.org_id AND g.donor_id = d.id AND ${KEPT("g")} WHERE d.org_id = ? AND d.id = ? GROUP BY d.id, d.name`, [p.created_at, p.created_at, orgId, donorId]);
  if (!g) return null;
  if (g.since && g.since > (g.knew || "")) return { why: "gave_after_all" };
  // And one Steward has seen, of any amount, that may be their gift.
  const sources = await once("all", () => ask().maybeBlind(query, orgId)), look = await once("seen", () => seenOf(query, orgId, sources));
  const seen = look({ id: donorId, name: g.name }).find(x => !x.on || x.on > (g.last || ""));
  return seen ? { why: "source_wait", waits: `Waits for a payment at ${(sources.find(s => s.id === seen.sourceId) || {}).name} that isn't a gift yet` } : null;
}

// ── WHO ISN'T CALLED QUIET (FIX-280) ───────────────────────────────────────
// An organization with no connection asks nothing more: this is a column for a read that is made anyway.
const hasSources = () => ask().HAS_SOURCES;

// `map` is Drift's answer for today. Somebody quiet today who gives through a company that can't be read, and who wasn't
// quiet on the last day it could, isn't judged: their gifts may be there. Quiet by then already, and nothing changes.
// `asOf(day, ids)` is Drift's own answer for an earlier day, which is never kept as today's.
async function leaveOutUnseen(query, orgId, map, { tz, asOf }) {
  const quiet = a => a.state === "drifting" || a.state === "lapsed";
  const ids = [...map.values()].filter(quiet).map(a => a.donorId);
  const sources = ids.length ? (await blind(query, orgId, tz)).filter(s => s.since) : [];
  if (!sources.length) return;
  const byDay = new Map();
  for (const [id, mine] of await blindFor(query, orgId, ids, sources)) { const s = mine[0]; if (!byDay.has(s.since)) byDay.set(s.since, []); byDay.get(s.since).push([id, s]); }
  for (const [day, people] of byDay) {
    const then = await asOf(day, people.map(([id]) => id));
    for (const [id, s] of people) {
      const was = then.get(id), now = map.get(id);
      if (was && !quiet(was.a)) map.set(id, { state: "excluded", excludedReason: "cant_see", sourceId: s.id, sourceName: s.name, since: s.since, kind: s.kind, donorId: id, donorName: now.donorName });
    }
  }
}
// The line that says so, one for each connection: { name, since, people: [{ donorId, donorName }], words: [before, count, after] }
async function unseenLines(map, today) {
  const by = new Map();
  for (const a of map.values()) if (a.excludedReason === "cant_see") {
    if (!by.has(a.sourceId)) by.set(a.sourceId, { name: a.sourceName, since: a.since, kind: a.kind, people: [] });
    by.get(a.sourceId).people.push({ donorId: a.donorId, donorName: a.donorName });
  }
  if (!by.size) return [];
  const { notJudgedWords } = await import("../../shared/driftWords.js");
  return [...by.values()].map(l => ({ ...l, people: l.people.sort((x, y) => String(x.donorName).localeCompare(String(y.donorName))), words: notJudgedWords({ ...l, n: l.people.length, today }) }));
}

// A whole check has just gone through: what the connection's "stopped working" task said is over, so it closes now (server/tasks/quietTask.js).
const readAgain = (source, by) => ask().quietReadAgain(source, by);
const sendTheirOwn = orgId => ask().sendTheirOwn(orgId);
module.exports = { register, ask, WORKED_ON, heldBySilence, afterRead, hasSources, leaveOutUnseen, unseenLines, judged, closePaid, tie, registerRefresh, planPaid, paidOn, sendTheirOwn, readAgain, blind, blindFor };
