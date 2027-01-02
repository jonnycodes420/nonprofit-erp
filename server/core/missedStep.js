// server/core/missedStep.js · FIX-273, FIX-280. SILENCE IS ONLY HEARD WHERE STEWARD CAN LISTEN.
//
// A monthly gift "did not arrive" only on the word of a good, whole read of the company it comes through. This file holds,
// once, for everything that reads that silence:
//
//   judged      which late plans may open a step now: the company could be read, and no payment Steward has seen and that
//               isn't a gift yet (not cleared, can't be read, "Same gift?") is this one
//   closePaid   the step closes when that plan's gift comes in. One somebody here worked on stays theirs
//   tie         a gift that was here already and turns out to be the plan's payment takes the plan's reference
//   blind       the connections that can't be read now, and the last day each one could
//   blindFor    the same, for the people who gave through them
//
// A failure the company itself reports is news, not silence, and never comes through `judged`.
"use strict";
const orgTime = require("../../shared/numbers/orgTime");
const { centsOf } = require("../../shared/numbers/money");

const REASON = "gift_arrived";
const TASK_REASON = "Closed when the gift came in";
const SEEN_DAYS = 10;   // a payment made this long before the expected day is this month's
const isCustom = p => String(p || "").startsWith("custom-");   // FIX-111: one people connected, which sends its gifts
const words = s => String(s || "").trim().toLowerCase().replace(/\s+/g, " ");
const parse = v => (typeof v === "string" ? JSON.parse(v) : v) || {};

// A source whose silence can be read at all: signed in, answering, and (one that sends its own gifts) turned on.
function listens(s, justRead) {
  if (s.source_status === "disconnected" || (s.source_status !== "active" && !justRead)) return false;
  if (!isCustom(s.provider)) return !!s.sealed;
  const c = parse(s.config);
  return !!c.onAt && !c.paused;
}

// `plans`: the late ones, each with donor_name, source_status, sealed, config. Answers the ones a step may be opened for.
// `justRead`: a whole read of their source has just gone through (its status is written after this).
async function judged(query, orgId, plans, { justRead = false, tz = null } = {}) {
  const open = plans.filter(r => listens(r, justRead));
  if (!open.length) return [];
  const CUSTOM = require("../connections/custom/waits");
  const own = [...new Set(open.filter(r => isCustom(r.provider)).map(r => r.source_id))];
  // Nothing is fetched from a company that sends its gifts. Its silence counts once it has sent something since the expected day.
  const heard = await CUSTOM.heardOn(query, orgId, own, tz);
  const late = open.filter(r => !isCustom(r.provider) || (heard.get(r.source_id) || "") >= String(r.expected_next).slice(0, 10));
  if (!late.length) return [];
  const ids = [...new Set(late.map(r => r.source_id))], from = late.map(r => String(r.expected_next).slice(0, 10)).sort()[0], since = orgTime.addDays(from, -SEEN_DAYS);
  const [asked, waiting, sent] = [await query(
    `SELECT source_id, donor_id, amount_cents::float8 AS cents, LEFT(occurred_at::text, 10) AS on_day FROM gift_duplicate_questions
      WHERE org_id=? AND source_id = ANY(?::text[]) AND status='open' AND LEFT(occurred_at::text, 10) >= ?`, [orgId, ids, since]),
  await require("../connections/waiting").rowsOf(query, orgId, (await query("SELECT id, provider, config FROM giving_sources WHERE org_id=? AND id = ANY(?::text[])", [orgId, ids])).map(s => ({ ...s, status: "active" }))),
  await CUSTOM.namedWaits(query, orgId, own)];
  // A payment with no name holds nobody back, or one unreadable row would hide every real miss.
  const byKey = new Map(), put = (k, x) => { if (!byKey.has(k)) byKey.set(k, []); byKey.get(k).push(x); };
  for (const q of asked) if (q.donor_id) put(`${q.source_id} d ${q.donor_id}`, { cents: q.cents, on: q.on_day });
  for (const w of [...waiting, ...sent]) if (words(w.who)) put(`${w.sourceId} n ${words(w.who)}`, { cents: w.cents, on: w.since });
  return late.filter(r => {
    const start = orgTime.addDays(String(r.expected_next).slice(0, 10), -SEEN_DAYS);
    return ![...(byKey.get(`${r.source_id} d ${r.donor_id}`) || []), ...(byKey.get(`${r.source_id} n ${words(r.donor_name)}`) || [])]
      .some(x => (x.cents == null || Number(x.cents) === Number(r.amount_cents)) && (!x.on || x.on >= start));
  });
}

// Every step the check opened whose plan has been paid since. A new day, new words, a snooze, a note, a logged call or a
// draft makes it somebody's own; handing it to somebody else, or a gift coming in on "Check now", does not.
const UNTOUCHED = `t.created_by LIKE 'system:%' AND t.edited_at IS NULL AND t.due_date = t.opened_on AND t.original_due_date IS NULL AND t.due_time IS NULL
  AND t.snoozed_until IS NULL AND t.followon_type IS NULL AND t.opening_interaction_id IS NULL AND t.calendar_event_id IS NULL AND t.draft_note IS NULL
  AND t.next_step_label LIKE '% did not arrive on the %'
  AND NOT EXISTS (SELECT 1 FROM tasks k WHERE k.org_id = t.org_id AND k.thread_id = t.id
                    AND (k.edited_at IS NOT NULL OR COALESCE(k.notes, '') <> '' OR k.snoozed_at IS NOT NULL OR COALESCE(k.checklist, '[]'::jsonb) <> '[]'::jsonb OR k.recur IS NOT NULL OR k.priority <> 'medium'))
  AND NOT EXISTS (SELECT 1 FROM interactions i WHERE i.org_id = t.org_id AND i.donor_id = t.donor_id AND i.created_at > t.created_at AND COALESCE(i.created_by, '') NOT LIKE 'system:%' AND i.type NOT IN ('activity', 'gift'))`;
// Its plan has moved on past the day the step is about.
const PAID = "r.status = 'active' AND (r.missed_for IS NULL OR r.expected_next > r.missed_for)";

async function closePaid(orgId, sourceId) {
  const { query, run } = require("../../db");
  return require("../db/query").inOneSave(async () => {
    const rows = await query(
      `UPDATE threads t SET closed_at = NOW(), close_kind = 'dismissed', close_reason = ?
         FROM giving_recurring r JOIN donors d ON d.id = r.donor_id AND d.org_id = r.org_id
        WHERE r.org_id = ? AND r.source_id = ? AND r.missed_thread_id = t.id AND ${PAID}
          AND t.org_id = r.org_id AND t.donor_id = r.donor_id AND t.closed_at IS NULL AND ${UNTOUCHED}
        RETURNING t.id, t.donor_id, r.id AS plan_id, r.amount_cents::float8 AS cents, r.last_gift_on, d.name`, [REASON, orgId, sourceId]);
    if (!rows.length) return [];
    const ids = rows.map(r => r.id);
    // The linked task is done by the thread's trigger; who and why are said here.
    await run(`UPDATE tasks SET completed_at = COALESCE(completed_at, NOW()), completed_by_name = COALESCE(completed_by_name, 'Steward'), closed_reason = ?
                WHERE org_id = ? AND thread_id = ANY(?::text[]) AND done = 1`, [TASK_REASON, orgId, ids]);
    // The plan lets go of it, so one somebody opens again stays open.
    await run("UPDATE giving_recurring SET missed_thread_id = NULL WHERE org_id = ? AND id = ANY(?::text[])", [orgId, rows.map(r => r.plan_id)]);
    const TL = require("../donors/timelineLine"), { displayDateShort } = await import("../../shared/displayDate.js"), { spokenFirst } = require("../../shared/spokenName.cjs");
    for (const r of rows) {
      const first = spokenFirst(r.name), on = String(r.last_gift_on).slice(0, 10);
      await TL.writeTimelineLine({ orgId, donorId: r.donor_id, actorId: "system:giving-source", actorName: "Steward", key: `gift_arrived:${r.id}`, inTurn: true,
        note: `${first ? `${first}'s` : "Their"} ${TL.lineMoney(r.cents / 100)} came in on ${displayDateShort(on, new Date(on + "T12:00:00"))}, so Steward closed this step.` });
    }
    return ids;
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
  const [plan] = seen.length ? await query("SELECT 1 FROM giving_recurring WHERE org_id=? AND source_id=? AND donor_id = ANY(?::text[]) LIMIT 1", [orgId, source.id, seen.map(s => s.donorId)]) : [];
  if (!plan || !refresh) return;
  await refresh(orgId, source.id, source.provider, [...new Set(seen.map(s => s.donorId))], day, seen);
  await closePaid(orgId, source.id);
}
// The last day one of these payments paid this plan: its own reference, or its amount where the plan is only a pattern.
const paidOn = (seen, plan) => seen.filter(s => centsOf({ cents: s.cents }) === centsOf({ cents: plan.amount_cents }) && (!plan.recurring_ref || s.ref === plan.recurring_ref)).reduce((a, s) => (!a || s.on > a ? s.on : a), null);

// The sources that send their own gifts and hold a plan that could be late: nothing fetches them, so the clock asks.
const sendTheirOwn = (query, orgId) => query(
  `SELECT DISTINCT s.org_id, s.id FROM giving_sources s JOIN giving_recurring r ON r.source_id = s.id AND r.status='active'
    WHERE s.status='active' AND s.provider LIKE 'custom-%' AND (?::text IS NULL OR s.org_id = ?)`, [orgId, orgId]);

// After a read: a step whose gift is here now closes, and then a gift may be late, only when the whole source was read. Not
// one page of many, one Square location, or what a look back found. `sweep` is sweepMissedRecurring.
async function afterRead(orgId, sourceId, { whole, sweep, today }) {
  await closePaid(orgId, sourceId);
  return whole ? (await sweep(orgId, { today, sourceId, justRead: true })).opened : 0;
}

// ── WHAT CAN'T BE READ NOW ─────────────────────────────────────────────────
// One somebody disconnected isn't here: they switched it off, and from then on its gifts are typed.
async function blind(query, orgId, tz = null) {
  const rows = await query(
    `SELECT s.id, s.provider, s.display_name, s.status, s.config, s.last_synced_at, a.stopped_at
       FROM giving_sources s LEFT JOIN source_addresses a ON a.source_id = s.id AND a.closed_at IS NULL
      WHERE s.org_id = ? AND (s.status = 'error' OR (s.status = 'active' AND a.stopped_at IS NOT NULL))`, [orgId]);
  if (!rows.length) return [];
  const zone = tz || ((await query("SELECT timezone FROM orgs WHERE id = ?", [orgId]))[0] || {}).timezone;
  const { sourceLabel } = await import("../../shared/givingSources.js");
  return rows.filter(s => !isCustom(s.provider) || (parse(s.config).onAt && !parse(s.config).paused)).map(s => {
    const at = s.status === "error" ? s.last_synced_at : s.stopped_at;
    return { id: s.id, name: sourceLabel(s), since: at ? orgTime.orgToday({ timezone: zone }, new Date(at)) : null };   // ORG_TZ_SEAM_OK: the org's own day it was last read
  }).sort((a, b) => ((a.since || "") < (b.since || "") ? -1 : (a.since || "") > (b.since || "") ? 1 : a.id < b.id ? -1 : 1));
}

// Of these people, who gave through one of them: donor id -> those connections, the longest unread first.
async function blindFor(query, orgId, donorIds, sources) {
  const out = new Map();
  if (!sources.length || !donorIds.length) return out;
  const via = new Set((await query(
    `SELECT DISTINCT donor_id, giving_source_id FROM gifts WHERE org_id = ? AND giving_source_id = ANY(?::text[]) AND donor_id = ANY(?::text[])`,
    [orgId, sources.map(s => s.id), donorIds])).map(r => `${r.donor_id} ${r.giving_source_id}`));
  for (const d of donorIds) { const mine = sources.filter(s => via.has(`${d} ${s.id}`)); if (mine.length) out.set(d, mine); }
  return out;
}

// ── AN EMAIL ABOUT SILENCE ─────────────────────────────────────────────────
// Was this journey started because somebody did not give? A group counts when its rule reads giving that isn't there: one
// kept by hand, or one of people who did give, doesn't. Started by a person (no event on the plan), it is never held.
const QUIET_TRIGGERS = ["lapsed", "lapsing", "email_engaged_no_gift"];
const QUIET_FIELDS = ["last_gift_date", "last_gift_amount", "lifetime", "largest_gift", "this_year", "gift_count"], LESS = ["before", "lte", "nlte", "blank"];
const loose = v => { try { return parse(v); } catch { return {}; } };
async function readsSilence(query, orgId, rules, depth = 0) {
  const r = loose(rules), gone = v => ["lapsed", "lapsing"].includes(String(v));
  if (r.lapsing || gone(r.lifecycle) || r.closeness === "cooling" || r.given === "never" || r.bunt || r.attendedNoGift || Object.keys(r).some(k => k.startsWith("notGave"))) return true;
  const where = (loose(r.where).conditions || []).filter(Boolean);
  if (where.some(c => c.field === "lapse" || (c.field === "lifecycle" && gone(c.value)) || (c.field === "closeness" && c.value === "cooling") || (QUIET_FIELDS.includes(c.field) && LESS.includes(c.op)))) return true;
  if (/laps|bunt|quiet|not.?give|stopped/i.test(JSON.stringify(loose(r.report)))) return true;
  const inside = [r.groupId, ...where.filter(c => c.field === "group").map(c => c.value)].filter(Boolean).map(String);
  if (depth < 3) for (const g of inside) if (await groupReadsSilence(query, orgId, g, depth + 1)) return true;
  return false;
}
async function groupReadsSilence(query, orgId, id, depth = 0) {
  const [g] = await query("SELECT kind, rules FROM audiences WHERE id = ? AND org_id = ?", [id, orgId]);
  return !!g && g.kind === "dynamic" && readsSilence(query, orgId, g.rules, depth);
}
// What an email of this plan does now: null (it goes), { why: "source_wait", name } or { why: "gave_after_all" }.
async function heldBySilence(query, orgId, donorId, planId, tz) {
  const [p] = planId ? await query("SELECT trigger_key, trigger_event, created_at FROM cultivation_plans WHERE id = ? AND org_id = ?", [planId, orgId]) : [];
  if (!p || !p.trigger_event) return null;
  if (!QUIET_TRIGGERS.includes(p.trigger_key) && !(p.trigger_key === "joined_group" && await groupReadsSilence(query, orgId, String(p.trigger_event).split(":")[1] || ""))) return null;
  const cant = (await blindFor(query, orgId, [donorId], await blind(query, orgId, tz))).get(donorId);
  if (cant) return { why: "source_wait", name: cant[0].name };
  // Recorded since it began, and newer than anything Steward knew of then: the reason is gone.
  const KEPT = require("../../shared/numbers/money").KEPT;
  const [gave] = await query(
    `SELECT 1 FROM gifts g WHERE g.org_id = ? AND g.donor_id = ? AND g.created_at > ? AND ${KEPT("g")}
        AND LEFT(g.date, 10) > COALESCE((SELECT MAX(LEFT(b.date, 10)) FROM gifts b WHERE b.org_id = g.org_id AND b.donor_id = g.donor_id AND b.created_at <= ? AND ${KEPT("b")}), '') LIMIT 1`,
    [orgId, donorId, p.created_at, p.created_at]);
  return gave ? { why: "gave_after_all" } : null;
}

// ── WHO ISN'T CALLED QUIET (FIX-280) ───────────────────────────────────────
// Has this organization any connection at all? A column for a read that is made anyway, so one with none asks nothing more.
const HAS_SOURCES = "EXISTS (SELECT 1 FROM giving_sources s WHERE s.org_id = ? AND s.status <> 'disconnected')";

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
      if (was && !quiet(was.a)) map.set(id, { state: "excluded", excludedReason: "cant_see", sourceId: s.id, sourceName: s.name, since: s.since, donorId: id, donorName: now.donorName });
    }
  }
}
// The line that says so, one for each connection: { name, since, people: [{ donorId, donorName }], words: [before, count, after] }
async function unseenLines(map, today) {
  const by = new Map();
  for (const a of map.values()) if (a.excludedReason === "cant_see") {
    if (!by.has(a.sourceId)) by.set(a.sourceId, { name: a.sourceName, since: a.since, people: [] });
    by.get(a.sourceId).people.push({ donorId: a.donorId, donorName: a.donorName });
  }
  if (!by.size) return [];
  const { notJudgedWords } = await import("../../shared/driftWords.js");
  return [...by.values()].map(l => ({ ...l, people: l.people.sort((x, y) => String(x.donorName).localeCompare(String(y.donorName))), words: notJudgedWords({ ...l, n: l.people.length, today }) }));
}

module.exports = { heldBySilence, afterRead, HAS_SOURCES, leaveOutUnseen, unseenLines, judged, closePaid, tie, registerRefresh, planPaid, paidOn, sendTheirOwn, blind, blindFor, PAID, UNTOUCHED, REASON, TASK_REASON };
