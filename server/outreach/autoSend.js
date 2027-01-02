// server/outreach/autoSend.js — a journey step sent automatically (AUTO-1), what sends tomorrow, and journey sends.
//
// SPLIT-1: moved VERBATIM from routes/crm.js. Nothing in it changed.
//
// routes/crm.js mounts it: each router below sits inside crm.js's r0 or r1 at the
// place its routes held in the one file, so Express tries them in the same order.
// mount() runs once at the end of boot with server.js's ctx and what the helper
// modules hand back. A relative require() or import() reads from this folder.
// Tests read it through readSource("server.js") (scripts/lib/readSource.js).
const express = require("express");
const TL = require("../donors/timelineLine");
const DBQ = require("../db/query"), PE = require("../effects/planEffects"), { withPersonLock } = require("../shared/personLock");   // FIX-258
const { moveOn, here } = require("./firstSteps"), { orgOpenSql } = require("../core/orgOpen");
const { newId } = require("../shared/newId");   // IDS-1: every new row id is prefix + 20 hex
// EMAIL-1 — a template rendered for one person (the send, the test, drafts).
const emailCompose = require("../mail/emailCompose");
const UNFILLED = require("../../shared/numbers/unfilled"), LEFT = require("../shared/emailLeft");   // FIX-277
const SENDS_OFF = require("./sendsOff");   // SENDS-1: Off means nothing goes out
const { beingUndone } = require("./journeys").ADD_SQL;   // FIX-206: an add somebody pressed Undo on sends nothing
const AWAY = require("./dueWhileAway");   // FIX-272
const JP = require("../shared/journeyPaused");   // FLOWS-19 item 3: a paused journey never acts

const routers = {
  r1: express.Router(),
};

function mount(ctx) {
const {
  AUTO_ACTOR, AUTO_WINDOW, actor, advanceCultivationPlan, autoStepOn, bulkSendAddressGate, checkWriteAccess,
  donorMailDecision, journeyTemplateDraft, nextAutoSendDay, openAdminTask, orgSendClock, orgTime, orgToday,
  orgTz, query, registerJourneyNudge, requireAdmin, requireAuth, run, runJourneySweep, runLifecycleTriggers, fieldDates, firstSteps,
  sendStaffWrittenEmail, testMode, uuid, wrap,
} = ctx;
const AUTO_DAILY_CAP = () => Math.max(1, Number(process.env.AUTO_SEND_DAILY_CAP) || 200);
const AUTO_GIFT_QUIET_DAYS = 3;
const { AUTO_TOUCH_DAYS } = require("../mail/goingOut");
const AUTO_SKIP_WORDS = {
  client: "they are marked as a client, and privacy mode never writes to clients",
  unsubscribed: "they unsubscribed", bounced: "their email bounced", no_email: "there is no email address on file",
  do_not_contact: "they are marked do not contact", do_not_email: "they are marked do not email", deceased: "they are marked deceased",
  touched_this_week: "they already had a journey email this week", gave_recently: `they gave in the last ${AUTO_GIFT_QUIET_DAYS} days, so an ask must not cross a thank-you`,
  skipped_by_person: "somebody here skipped it", switched_off: "the step was switched off before it went",
  words_changed: "its words changed after it was turned on", step_closed: "the step was already done",
  email_off: "email is off for your organization, so it waits as a draft for you to send",
};
const AUTO_ORG_REASONS = new Set(["not_onboarded", "org_emails_disabled", "demo_org", "org_not_found", "org_gate_unreadable", "no_org"]);
Object.assign(AUTO_SKIP_WORDS, { org_archived: "it was due while your organization was archived" });   // FIX-203
Object.assign(AUTO_SKIP_WORDS, { do_not_ask: "they are marked do not ask for money, and this email asks" });   // FIX-125
Object.assign(AUTO_SKIP_WORDS, { address_touched_this_week: "someone at the same address had a journey email this week" });   // FIX-132
Object.assign(AUTO_SKIP_WORDS, { blocked_address: "the address is on Steward's never-mail list", sample_donor: "they are sample data" });
Object.assign(AUTO_SKIP_WORDS, { unfilled: "the email has a field nobody filled in it" });   // FIX-277
Object.assign(AUTO_SKIP_WORDS, { gift_back: "it came due while the gift that started it was away, so it waits as a draft for you to send" });   // FIX-272
Object.assign(AUTO_SKIP_WORDS, { gave_after_all: "they gave after all" });   // FIX-273
const MISSED = require("../core/missedStep");
const crypto_ = require("crypto");
const wordsHash = t => crypto_.createHash("sha256").update(String(t.subject || "") + "\u0000" + JSON.stringify(t.blocks || [])).digest("hex").slice(0, 32);
const inAutoWindow = c => !!c && AUTO_WINDOW.days.includes(c.weekday) && c.hour >= AUTO_WINDOW.startHour && c.hour < AUTO_WINDOW.endHour;
async function autoTimeline(orgId, donorId, send, note) {
  await DBQ.aside(() => TL.writeTimelineLine({ orgId, donorId, actorId: AUTO_ACTOR.id, actorName: AUTO_ACTOR.name, note,
    key: `journey-auto:${send.id}:${send.status}`, metadata: { via: "journey_auto", send_id: send.id, step_id: send.step_id } })).catch(e => console.error("[auto-send] timeline:", e.message));
}

// FIX-258: what the line says after the reason. A step somebody finished is not on the Thread any more, and saying so was false.
Object.assign(AUTO_SKIP_WORDS, { step_skipped: "the step was already skipped", journey_over: "this journey has ended for them", step_waiting: "another step comes first for them" });
const STEP_LEFT = { step_closed: "", step_skipped: "", journey_over: "", step_waiting: " When this one's turn comes, it waits as a draft for you to send." };
const whatIsLeft = reason => (reason in STEP_LEFT ? STEP_LEFT[reason] : " The step stays on the Thread for you.");
const UNSURE = "Steward may have sent the email for this step. The email service didn't confirm it, so check with them before you write again.";

// FIX-277: {first name} typed in the words is in everybody's copy, so the template is read, for somebody who gave and for somebody
// who hasn't, never the person's own name. A real field with nothing in it, and "Dear ,", are the merge check's below.
// Named as she typed them first: a heading's copy reads {FIRST NAME}.
const unfilledIn = async (orgId, t) => {
  const w = await emailCompose.templateTextFor(orgId, t, { id: null, name: "Margaret Chen", email: "" });
  const typed = (await emailCompose.campaignPreflight({ email_blocks: t.blocks, subject: t.subject, name: t.name }, orgId)).unfilled.filter(l => l[0] !== "[");
  const all = await LEFT.leftBesideNames(query, orgId, null, [w.subject, w.body, ...typed.map(UNFILLED.asHtml)]);
  const field = [...typed.filter(l => all.includes(l)), ...all].filter(l => !LEFT.NO_NAME.test(l) && !UNFILLED.spelledRight(l).length);
  return [...new Map(field.reverse().map(l => [l.toLowerCase(), l])).values()].reverse();
};
const unfilledSentence = (t, left) => `This email has ${UNFILLED.andList(left)} in it, which would reach people as ${left.length === 1 ? "it is" : "they are"} written. Open "${t.name}", choose the field from Personal fields, and save it.`;

// The person's own reasons not to send, in the order the brief names them. `t` is the email itself:
// one that asks for a gift is not sent to someone marked do not ask for money (FIX-125).
// FIX-273: `silent.plan` is the plan the email belongs to. One that began because somebody stopped giving waits while Steward
// can't read where they give (`silent.waits` says so), and is skipped when they gave after all.
async function autoSkipReason(orgId, donor, priv, today, t, silent = {}) {
  if (!donor) return "step_closed";
  if (priv.on && (priv.clientIds.has(donor.id) || (donor.email && priv.clientEmails && priv.clientEmails.has(String(donor.email).toLowerCase())))) return "client";
  if (donor.deceased === true) return "deceased";
  if (donor.do_not_contact === true) return "do_not_contact";
  if (donor.do_not_email === true) return "do_not_email";
  if (!donor.email) return "no_email";
  const d = await donorMailDecision("sequence", donor.email, orgId, { donorId: donor.id, asks: !!t && await require("../shared/askRule").emailAsks(t) });
  if (!d.send) {
    // The org's own mail being off is not this person's answer: it waits.
    if (AUTO_ORG_REASONS.has(d.reason)) return "org_wait";
    return AUTO_SKIP_WORDS[d.reason] ? d.reason : /bounc|unreach|complain/.test(String(d.reason)) ? "bounced" : "unsubscribed";
  }
  const held = await MISSED.heldBySilence(query, orgId, donor.id, silent.plan, (await orgTz(orgId)).timezone, silent.kept);
  if (held) { if (held.waits) silent.waits = held.waits; return held.why; }
  // FIX-258: one that may have gone counts as one that went.
  // FIX-132: one a week to an inbox, not to each person in it.
  const touched = (await query(`SELECT DISTINCT donor_id FROM journey_sends WHERE org_id=? AND ${require("./sendStates").WENT()} AND COALESCE(sent_at, updated_at) > NOW() - INTERVAL '${AUTO_TOUCH_DAYS} days'`, [orgId])).map(r => r.donor_id);
  if (touched.includes(donor.id)) return "touched_this_week";
  if ((await require("../core/atAddress").whoHas(orgId, donor.email, touched)).length) return "address_touched_this_week";
  const [gift] = await query(`SELECT 1 FROM gifts WHERE org_id=? AND donor_id=? AND amount > 0 AND LEFT(date,10) >= ? LIMIT 1`, [orgId, donor.id, orgTime.addDays(today, -AUTO_GIFT_QUIET_DAYS)]);
  if (gift) return "gave_recently";
  if (t && (await unfilledIn(orgId, t)).length) return "unfilled";   // last: it leaves a draft, and nobody above gets one
  return null;
}

// SEND-GATE-2: Going out asks the same question about a step that is due
// in the next 7 days, so what it lists is what this runner would send.
require("../mail/goingOut").setJourneySkip(async (orgId, donor, day, templateId, planId) => {
  const silent = { plan: planId };
  const why = await autoSkipReason(orgId, donor, await require("../shared/clientSafe").privacyFor(orgId), day, templateId ? await emailCompose.templateFor(orgId, templateId) : null, silent);
  return { why, waits: silent.waits || null };
});

async function skipAutoSend(orgId, send, reason, byName = null) {
  return DBQ.inOneSave(async () => {   // FIX-258: the skip and its line
  const took = await run(`UPDATE journey_sends SET status='skipped', reason=?, decided_by_name=?, updated_at=NOW() WHERE id=? AND org_id=? AND ${require("./sendStates").WAITS()}`,   // one that may have gone is never a draft again
    [reason, byName, send.id, orgId]);
  if (!took || !took.changes) return false;
  await autoTimeline(orgId, send.donor_id, { ...send, status: "skipped" },
    `Journey email not sent automatically: ${AUTO_SKIP_WORDS[reason] || reason}.${byName ? ` Skipped by ${byName}.` : ""}${whatIsLeft(reason)}`);
  return true;
  });
}
// FIX-258: and it goes back to a draft a person sends, in the same save, so a step never has neither. When the draft can't be
// written the email still waits, and the next run does this again.
const skipToDraft = (orgId, send, step, reason, byName = null) => DBQ.inOneSave(async () => {
  if (!(await skipAutoSend(orgId, send, reason, byName))) return false;
  if (step) await journeyTemplateDraft(orgId, send.donor_id, step);
  return true;
});

// FIX-203: due while the organization was archived. It goes back to a draft, as every skip that leaves the step open does.
_putAway = async (orgId, send) => { const step = await stepOf(orgId, send); return skipToDraft(orgId, send, step && step.status === "open" ? step : null, "org_archived"); };

// FIX-258 · ASKED JUST BEFORE IT GOES: is this step still waiting for its email? Steward never writes to somebody whose step a
// person already finished or skipped. A step that reads open while its Thread is closed was finished by a door that moved no
// journey, or by one a restart cut off: the journey moves on now, and the line says how the step ended.
async function notWaiting(orgId, send, step, today) {
  const isOpen = s => !!s && s.status === "open" && s.plan_status === "active";
  const isShut = async s => isOpen(s) && !!s.thread_id && !(await query("SELECT 1 FROM threads WHERE id=? AND org_id=? AND closed_at IS NULL", [s.thread_id, orgId])).length;
  if (isOpen(step) && !(await isShut(step))) return false;
  // Asked again in the person's own turn: an Undo half saved a moment ago may have opened the step and its Thread since.
  return PE.oneSave(orgId, send.donor_id, async () => {
    let now = await stepOf(orgId, send);
    const shut = await isShut(now);
    if (isOpen(now) && !shut) return false;
    if (shut) { await moveOn({ query, advanceCultivationPlan }, orgId, send.donor_id, now.thread_id, today); now = await stepOf(orgId, send); }
    await skipAutoSend(orgId, send, !now || now.status === "done" || now.status === "open" ? "step_closed" : now.status === "skipped" ? "step_skipped"
      : now.plan_status === "active" ? "step_waiting" : "journey_over");
    return true;
  });
}

// FIX-258 · AFTER IT WENT. "Sent" is saved by itself first (FIX-190), so it never goes twice. What follows from it is one save: its
// line, the Thread closed, the step done, the next one opened. finishCutOff runs the same again for one a stop left out, which is
// how interaction_id says it: empty until this is saved.
const finishSent = (orgId, send, { subject, day }) => PE.oneSave(orgId, send.donor_id, async () => {
  const [step, [on]] = [await stepOf(orgId, send),
    await query("SELECT turned_on_at, turned_on_by_name FROM journey_auto_steps WHERE id=? AND org_id=?", [send.auto_step_id, orgId])];
  const iid = newId("i");
  const { changes } = await run("UPDATE journey_sends SET interaction_id=?, updated_at=NOW() WHERE id=? AND interaction_id IS NULL", [iid, send.id]);
  if (!changes || !step) return;
  const by = (on && on.turned_on_by_name) || "someone here", turnedOn = on && on.turned_on_at ? orgToday(await orgTz(orgId), new Date(on.turned_on_at)) : "";   // ORG_TZ_SEAM_OK · DEFINE-1: the org's civil day, never UTC's
  // FIX-190: a line that can't be saved never leaves the step stuck. The Thread then closes without one.
  const line = await DBQ.aside(() => run(`INSERT INTO interactions (id,org_id,donor_id,type,note,date,created_by,logged_by_name,metadata) VALUES (?,?,?,'email',?,?,?,?,?)`,
    [iid, orgId, send.donor_id, `Journey: ${step.template_name}, step ${Number(send.seq) + 1}, sent automatically, turned on by ${by}${turnedOn ? ` on ${turnedOn}` : ""} · ${subject}`,
     day, AUTO_ACTOR.id, AUTO_ACTOR.name, JSON.stringify({ via: "journey_auto", send_id: send.id, step_id: step.id, plan_id: step.plan_id, sent_automatically: true, direction: "outbound" })]))
    .then(() => iid, e => { console.error("[auto-send] timeline:", send.id, e.message); return null; });
  // The step is done, as a person's logged email makes it, and the next one opens. One that gave its place to a sooner step while
  // the email was going is done too, and the Thread it gave up is left alone.
  if (step.status === "open" && step.thread_id) await run(`UPDATE threads SET closed_at=NOW(), close_kind=?, close_reason=?, closing_interaction_id=? WHERE id=? AND org_id=? AND closed_at IS NULL`,
    [line ? "outcome" : "dismissed", line ? null : "done", line, step.thread_id, orgId]);
  await run(`UPDATE cultivation_plan_steps SET status='done', closed_at=NOW(), closed_by=?, closed_by_name=?, done_note=? WHERE id=? AND status IN ('open','pending')`,
    [AUTO_ACTOR.id, AUTO_ACTOR.name, "Sent automatically.", step.id]);
  await DBQ.aside(() => require("../../middleware/auditTrail").insertAuditRow({ orgId, actorId: AUTO_ACTOR.id, actorName: AUTO_ACTOR.name, actorKind: "system",
    action: "send", entityType: "journey_send", entityId: send.id, entityLabel: step.template_name,
    summary: `Sent automatically: "${subject}" to one person, journey "${step.template_name}" step ${Number(send.seq) + 1}, turned on by ${by}`,
    changes: { donor_id: send.donor_id }, method: "TICK", path: "processJourneyAutoSends", status: 200 })).catch(e => console.error("[auto-send] audit:", e.message));
  // What the donor got stays said even when the journey can't move on now: the hourly check moves it (firstSteps.js).
  if (await here(query, orgId, send.donor_id)) await DBQ.aside(() => advanceCultivationPlan(orgId, send.donor_id, { actorId: AUTO_ACTOR.id, actorName: AUTO_ACTOR.name, today: day }))
    .catch(e => console.error("[auto-send] advance:", send.id, e.message));
});

// FIX-190: it may have gone: out of tries, and the step stays open for a person. FIX-258: and the person is told.
const mayHaveGone = (orgId, send, why) => DBQ.inOneSave(async () => {
  const { changes } = await run(`UPDATE journey_sends SET status='failed', attempts=3, error=?, updated_at=NOW() WHERE id=? AND status='claimed'`, [("unsure: " + why).slice(0, 300), send.id]);
  if (changes) await autoTimeline(orgId, send.donor_id, { ...send, status: "unsure" }, UNSURE);
});
// What a stop left, before anything new goes. An email cut off while it was being handed over is never sent again by itself.
async function finishCutOff(orgId) {
  const mine = `${orgId ? " AND js.org_id = ?" : ""} AND ${orgOpenSql("js.org_id")} AND NOT ${beingUndone("js.plan_id")}`, args = orgId ? [orgId] : [];
  for (const s of await query(`SELECT js.* FROM journey_sends js WHERE js.status='claimed' AND js.updated_at < NOW() - INTERVAL '10 minutes'${mine}`, args))
    await mayHaveGone(s.org_id, s, "Steward stopped while this was being sent, so it may have arrived.").catch(e => console.error("[auto-send] cut off:", s.id, e.message));
  for (const s of await query(`SELECT js.* FROM journey_sends js WHERE js.status='sent' AND js.interaction_id IS NULL
      AND js.sent_at BETWEEN NOW() - INTERVAL '2 days' AND NOW() - INTERVAL '1 minute'${mine}`, args))
    await finishSent(s.org_id, s, { subject: s.subject, day: s.sent_day }).catch(e => console.error("[auto-send] finish:", s.id, e.message));
}

const stepOf = async (orgId, send) => (await query(`SELECT s.*, p.status AS plan_status, p.template_name FROM cultivation_plan_steps s JOIN cultivation_plans p ON p.id = s.plan_id WHERE s.id=? AND s.org_id=?`, [send.step_id, orgId]))[0] || null;
// THE TICK. `now` is pinned only under TEST_MODE (the BUILD-94 rule).
async function processJourneyAutoSends({ orgId = null, now = new Date(), limit = 500, cap = null } = {}) {
  const MP = require("../mail/mailPolicy");
  const out = { sent: 0, skipped: 0, held: 0, waited: 0, failed: 0, capped: 0 };
  await finishCutOff(orgId);   // FIX-258
  // `limit` is how many one run acts on. One that waits stays due for as long as it waits, so it never counts, or a few hundred
  // behind one broken company would stop everybody's: the run reads on past them, a page at a time (FIX-273).
  const tomorrow = orgTime.addDays(now.toISOString().slice(0, 10), 1), waiting = new Set();   // ORG_TZ_SEAM_OK: no day on earth is later. And the organizations with nothing more to do today
  const acted = () => out.sent + out.skipped + out.held + out.failed + (out.drafted || 0);
  for (let after = null, due; acted() < limit; after = due[due.length - 1]) {
    due = await query(
      `SELECT js.*, js.created_at::text AS created_key, o.auto_send_paused_at, o.timezone_confirmed_at FROM journey_sends js JOIN orgs o ON o.id = js.org_id
        WHERE js.status IN ('scheduled','failed') AND js.attempts < 3 AND js.send_on <= ? AND NOT ${beingUndone("js.plan_id")} ${orgId ? "AND js.org_id = ?" : ""} AND ${MP.orgSendsSql("o")}
          AND NOT js.org_id = ANY(?::text[]) ${after ? "AND (js.send_on, js.created_at, js.id) > (?, ?::timestamptz, ?)" : ""}
        ORDER BY js.send_on, js.created_at, js.id LIMIT ${Number(limit) | 0}`, [tomorrow, ...(orgId ? [orgId] : []), [...waiting], ...(after ? [after.send_on, after.created_key, after.id] : [])]);
    if (!due.length) break;
    await sendPage(due, { out, now, cap, waiting });
    if (due.length < (Number(limit) | 0)) break;
  }
  return out;
}
async function sendPage(due, { out, now, cap, waiting }) {
  const byOrg = new Map();
  for (const r of due) { if (!byOrg.has(r.org_id)) byOrg.set(r.org_id, []); byOrg.get(r.org_id).push(r); }
  for (const [oid, all] of byOrg) {
    // SENDS-1: with the org's email Off, a due step goes back to a draft she sends herself. Nothing sends.
    // FIX-272: with it on, so does one that came due while the gift that started it was deleted.
    const off = !(await SENDS_OFF.master(oid)).on, late = off ? null : await AWAY.ofSends(query, oid, all), list = off ? all : all.filter(s => !late.has(s.id));
    if (off || late.size) {
      const today = (await orgSendClock(oid, now)).date;
      const back = off ? all : all.filter(s => late.has(s.id)), held = await JP.pausedJourneyIds(query, oid, back.map(s => s.template_id));
      for (const send of back.filter(s => String(s.send_on) <= today && !held.has(s.template_id))) {
        try {
          const step = await stepOf(oid, send);
          if (await notWaiting(oid, send, step, today)) { out.skipped++; continue; }
          if (await skipToDraft(oid, send, step, off ? "email_off" : "gift_back")) out.drafted = (out.drafted || 0) + 1;
        } catch (e) { console.error("[auto-send]", send.id, e.message); out.failed++; }
      }
      if (off || !list.length) continue;
    }
    if (list[0].auto_send_paused_at || !list[0].timezone_confirmed_at) { out.waited += list.length; waiting.add(oid); continue; }
    const clock = await orgSendClock(oid, now);
    const ready = list.filter(s => String(s.send_on) <= clock.date);
    if (!ready.length) continue;
    if (!inAutoWindow(clock)) { out.waited += ready.length; waiting.add(oid); continue; }
    if (!(await bulkSendAddressGate(oid)).ok) { out.waited += ready.length; waiting.add(oid); continue; }
    const priv = await require("../shared/clientSafe").privacyFor(oid);
    const [{ n: sentToday }] = await query(`SELECT COUNT(*)::int AS n FROM journey_sends WHERE org_id=? AND status='sent' AND sent_day=?`, [oid, clock.date]);
    const dayCap = cap != null ? Number(cap) : AUTO_DAILY_CAP();
    let room = dayCap - sentToday;
    const kept = {};   // what holds an email about silence, asked once for all of these
    for (const send of ready) {
      try {
        const step = await stepOf(oid, send);
        if (await notWaiting(oid, send, step, clock.date)) { out.skipped++; continue; }
        // FLOWS-19 item 3: a paused journey sends nothing; the step waits and goes once it is resumed.
        if ((await JP.pausedJourneyIds(query, oid, [send.template_id])).size) { out.waited++; continue; }
        const on = await autoStepOn(oid, send.template_id, send.seq);
        const t = await emailCompose.templateFor(oid, send.email_template_id);
        if (!on || on.id !== send.auto_step_id || !t) {
          await skipToDraft(oid, send, step, "switched_off"); out.skipped++;   // back to a draft she sends herself
          continue;
        }
        if (wordsHash(t) !== on.words_hash) {
          await skipToDraft(oid, send, step, "words_changed"); out.skipped++;
          continue;
        }
        const [donor] = await query(`SELECT * FROM donors WHERE id=? AND org_id=? AND deleted_at IS NULL`, [send.donor_id, oid]);
        const why = await autoSkipReason(oid, donor, priv, clock.date, t, { plan: send.plan_id, kept });
        if (why === "org_wait" || why === "source_wait") { out.waited++; continue; }
        if (why === "unfilled") {   // back to a draft a person finishes, and one task for the email, not one for each person
          await skipToDraft(oid, send, step, why); out.skipped++;
          if (openAdminTask) await openAdminTask(oid, { title: `Fix the "${t.name}" email: "${step.template_name}" stopped sending it`,
            notes: `${unfilledSentence(t, await unfilledIn(oid, t))} Until then, each one waits as a draft for you to finish and send.`,
            actorId: AUTO_ACTOR.id, actorName: AUTO_ACTOR.name }).catch(e => console.error("[auto-send] task:", e.message));
          continue;
        }
        if (why) { await skipAutoSend(oid, send, why); out.skipped++; continue; }
        // AN EMPTY OR BROKEN MERGE FIELD: held for this person, and a task.
        const gaps = await emailCompose.templateMergeGaps(oid, t, donor);
        if (gaps.length) {
          const fieldList = gaps.map(g => `{{${g.token}}}`).join(", ");
          const took = await run(`UPDATE journey_sends SET status='held', reason=?, updated_at=NOW() WHERE id=? AND status IN ('scheduled','failed')`, [`merge:${gaps.map(g => g.token).join(",")}`, send.id]);
          if (took && took.changes) {
            await autoTimeline(oid, send.donor_id, { ...send, status: "held" }, `Journey email held, not sent: ${fieldList} ${gaps.length === 1 ? "is" : "are"} empty or unknown for this person. A task asks someone to write it by hand.`);
            if (openAdminTask) await openAdminTask(oid, { title: `Write to ${donor.name} by hand: the "${step.template_name}" email needs ${fieldList}, which their record does not have`,
              donorId: donor.id, actorId: AUTO_ACTOR.id, actorName: AUTO_ACTOR.name }).catch(() => {});
          }
          out.held++; continue;
        }
        // THE DAILY CAP: the rest wait for the next morning, and the owner hears once.
        if (room <= 0) {
          out.capped++; waiting.add(oid);
          const [o] = await query(`SELECT auto_send_cap_noted_on FROM orgs WHERE id=?`, [oid]);
          if (o && o.auto_send_cap_noted_on !== clock.date) {
            await run(`UPDATE orgs SET auto_send_cap_noted_on=? WHERE id=?`, [clock.date, oid]);
            if (openAdminTask) await openAdminTask(oid, { title: `Steward sent ${dayCap} journey emails today, its daily limit. The rest wait for the next weekday morning.`,
              actorId: AUTO_ACTOR.id, actorName: AUTO_ACTOR.name }).catch(() => {});
          }
          continue;
        }
        // THE CLAIM, before the provider. A second tick finds it taken. FIX-258: in the person's own turn, and only while the step
        // and its Thread are still open, so a Done or a Skip that was saved first always wins; the next run says why it didn't go.
        const claim = await withPersonLock("journey", oid, donor.id, async () => {
          const s = await stepOf(oid, send);
          if (!s || s.status !== "open" || s.plan_status !== "active") return null;
          return run(`UPDATE journey_sends SET status='claimed', attempts=attempts+1, updated_at=NOW() WHERE id=? AND status IN ('scheduled','failed') AND NOT ${beingUndone("journey_sends.plan_id")} AND ${orgOpenSql("journey_sends.org_id")}
            AND NOT EXISTS (SELECT 1 FROM threads th WHERE th.id=? AND th.closed_at IS NOT NULL)`, [send.id, s.thread_id]);
        });
        if (!claim || !claim.changes) continue;
        const words = await emailCompose.templateTextFor(oid, t, donor);
        const r = await sendStaffWrittenEmail(oid, donor, words.subject || step.label, words.body, "sequence");
        if (r.mayHaveGone) { await mayHaveGone(oid, send, r.errText || "no answer"); out.failed++; continue; }
        if (r.left) {   // FIX-277: the send gate found one in this person's own copy, as when their name on file is {First Name}
          const words = UNFILLED.andList(r.left);
          await run(`UPDATE journey_sends SET status='held', reason='unfilled', updated_at=NOW() WHERE id=?`, [send.id]);
          await autoTimeline(oid, send.donor_id, { ...send, status: "held" }, `Journey email held, not sent: it would have said ${words}. A task asks someone to write it by hand.`);
          if (openAdminTask) await openAdminTask(oid, { title: `Write to ${donor.name} by hand: the "${step.template_name}" email would have said ${words}`,
            donorId: donor.id, actorId: AUTO_ACTOR.id, actorName: AUTO_ACTOR.name }).catch(e => console.error("[auto-send] task:", e.message));
          out.held++; continue;
        }
        if (!r.delivered) {
          await run(`UPDATE journey_sends SET status='failed', error=?, updated_at=NOW() WHERE id=?`, [String(r.errText || "unknown").slice(0, 300), send.id]);
          console.error(`[auto-send] ${send.id} failed: ${r.errText}`);
          out.failed++; continue;
        }
        room--;
        // FIX-190: saved as sent before anything else is. FIX-258: the rest is one save, which the next run makes when this one can't.
        await run(`UPDATE journey_sends SET status='sent', sent_at=NOW(), sent_day=?, subject=?, interaction_id=NULL, error=NULL, updated_at=NOW() WHERE id=?`, [clock.date, r.subject, send.id]);
        await finishSent(oid, send, { subject: r.subject, day: clock.date }).catch(e => console.error("[auto-send] finish:", send.id, e.message));
        out.sent++;
      } catch (e) { console.error("[auto-send]", send.id, e.message); out.failed++; }
    }
  }
}
if (process.env.DISABLE_BACKGROUND_TICKS !== "1") {
  require("../jobs/jobQueue").define("processJourneyAutoSends", { everyMs: 5 * 60 * 1000, firstMs: 60000, run: () => processJourneyAutoSends() });
}

// ── AUTO-1 · THE ROUTES ────────────────────────────────────────────────────
// Who may turn a step on: an owner or admin of this org, signed in as
// themselves. Never a super-admin (support) and never the Agent.
// The person's own name for "turned on by" (actor() carries the sign-in email).
async function staffName(req) {
  const [u] = await query(`SELECT name FROM users WHERE id=? AND org_id=?`, [req.user.userId, req.user.orgId]).catch(() => []);
  return (u && u.name) || actor(req).name;
}
function autoTurnOnRefusal(req) {
  if (req.user.isSuperAdmin) return { status: 403, body: { error: "turn_on_must_be_theirs", sentence: "Turning automatic sending on has to be done by an owner or admin of this organization." } };
  if (req.headers["x-steward-agent"]) return { status: 403, body: { error: "not_the_agent", sentence: "The Agent cannot turn automatic sending on. A person here has to." } };
  return null;
}
const dayWordsAuto = (day, today) => {
  if (day === orgTime.addDays(today, 1)) return "tomorrow";
  const d = new Date(day + "T12:00:00Z");
  return "on " + d.toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" });
};
async function journeyRow(orgId, id) {
  const [t] = await query(`SELECT * FROM cultivation_templates WHERE id=? AND org_id=? AND archived_at IS NULL`, [id, orgId]);
  return t || null;
}
const stepsOf = t => (Array.isArray(t.steps) ? t.steps : (() => { try { return JSON.parse(t.steps || "[]"); } catch { return []; } })());
// What turning step `seq` on would mean: its words, who saved them, and roughly
// how many people it reaches in the next seven days.
async function autoStepState(orgId, t, seq) {
  const st = stepsOf(t)[seq];
  if (!st) return null;
  const tid = String(st.draft || "").startsWith("template:") ? String(st.draft).slice(9) : null;
  const on = await autoStepOn(orgId, t.id, seq);
  const out = { seq, label: st.label, email: !!tid, on: !!on, turnedOnByName: on ? on.turned_on_by_name : null, turnedOnAt: on ? on.turned_on_at : null };
  if (t.trigger_key === "field_date") return { ...out, canTurnOn: false, reason: (await import("../../shared/fieldDate.js")).NO_AUTO };   // FIX-116
  if (!tid) return { ...out, canTurnOn: false, reason: "Only a step that sends one of your email templates can send itself." };
  const tpl = await emailCompose.templateFor(orgId, tid);
  if (!tpl) return { ...out, canTurnOn: false, reason: "This step's email template is not there any more." };
  const [org] = await query(`SELECT timezone_confirmed_at, auto_send_paused_at, org_kind FROM orgs WHERE id=?`, [orgId]);
  const words = await emailCompose.templateTextFor(orgId, tpl, { id: null, name: "Margaret Chen", email: "" });
  const today = orgToday(await orgTz(orgId));
  const [{ n }] = await query(
    `SELECT COUNT(DISTINCT s.plan_id)::int AS n FROM cultivation_plan_steps s JOIN cultivation_plans p ON p.id = s.plan_id JOIN donors d ON d.id = p.donor_id
      WHERE s.org_id=? AND p.template_id=? AND s.seq=? AND p.status='active' AND s.status IN ('pending','open') AND s.due_date <= ?
        AND d.deleted_at IS NULL AND d.erased_at IS NULL AND COALESCE(d.email,'') <> ''`, [orgId, t.id, seq, orgTime.addDays(today, 7)]);
  const changed = on && on.words_hash !== wordsHash(tpl), left = await unfilledIn(orgId, tpl);
  let reason = null;
  if (!org || !org.timezone_confirmed_at) reason = "Confirm your organization's time zone in Settings first: automatic emails go on weekday mornings where you are.";
  else if (!tpl.words_saved_by) reason = `Open "${tpl.name}" and save its words yourself first. Only words someone here has saved can send automatically; starting words and drafted suggestions cannot.`;
  else if (left.length) reason = unfilledSentence(tpl, left);
  return { ...out, canTurnOn: !reason, reason, wordsChanged: !!changed,
    template: { id: tpl.id, name: tpl.name, savedByName: tpl.words_saved_by_name || null, savedAt: tpl.words_saved_at || null },
    words: { subject: words.subject, body: words.body, sampleName: "Margaret Chen" },
    aboutNext7Days: n, demo: require("../mail/mailPolicy").isDemoOrg(org || {}), paused: !!(org && org.auto_send_paused_at),
    sentence: `About ${n} ${n === 1 ? "person" : "people"} will get this in the next 7 days.` };
}
let app = routers.r1;

app.get("/journeys/:id/auto", requireAuth, wrap(async (req, res) => {
  const t = await journeyRow(req.user.orgId, req.params.id);
  if (!t) return res.status(404).json({ error: "Journey not found" });
  const steps = [];
  for (let i = 0; i < stepsOf(t).length; i++) steps.push(await autoStepState(req.user.orgId, t, i));
  res.json({ steps: steps.filter(Boolean) });
}));

app.post("/journeys/:id/steps/:seq/auto", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const no = autoTurnOnRefusal(req);
  if (no) return res.status(no.status).json(no.body);
  const t = await journeyRow(orgId, req.params.id);
  if (!t) return res.status(404).json({ error: "Journey not found" });
  const seq = Number(req.params.seq);
  const state = Number.isInteger(seq) ? await autoStepState(orgId, t, seq) : null;
  if (!state) return res.status(404).json({ error: "Step not found" });
  const who = { id: actor(req).id, name: await staffName(req) };
  if (req.body && req.body.on === true) {
    if (!state.canTurnOn) return res.status(409).json({ error: "cannot_turn_on", sentence: state.reason });
    if (req.body.confirm !== true) return res.status(400).json({ error: "confirm_first", sentence: "Read the email and confirm before turning this on." });
    const tpl = await emailCompose.templateFor(orgId, state.template.id);
    if (state.on) await run(`UPDATE journey_auto_steps SET turned_off_at=NOW(), turned_off_by_name=? WHERE org_id=? AND template_id=? AND seq=? AND turned_off_at IS NULL`, [who.name, orgId, t.id, seq]);
    await run(`INSERT INTO journey_auto_steps (id,org_id,template_id,seq,email_template_id,words_hash,turned_on_by,turned_on_by_name,created_by,created_by_name)
               VALUES (?,?,?,?,?,?,?,?,?,?)`,
      [newId("jauto"), orgId, t.id, seq, tpl.id, wordsHash(tpl), who.id, who.name, who.id, who.name]);
    if (req.audit) req.audit.summary(`Turned on automatic sending for "${t.name}" step ${seq + 1}: "${state.words.subject}". ${state.sentence}`);
  } else {
    await run(`UPDATE journey_auto_steps SET turned_off_at=NOW(), turned_off_by_name=? WHERE org_id=? AND template_id=? AND seq=? AND turned_off_at IS NULL`, [who.name, orgId, t.id, seq]);
    // What was waiting goes back to a draft she sends herself.
    const waiting = await query(`SELECT * FROM journey_sends WHERE org_id=? AND template_id=? AND seq=? AND status IN ('scheduled','failed')`, [orgId, t.id, seq]);
    for (const s of waiting) {
      // One that can't go back to a draft now still waits, and the next run finds the switch off and does it.
      const step = await stepOf(orgId, s);
      await skipToDraft(orgId, s, step && step.status === "open" ? step : null, "switched_off", who.name).catch(e => console.error("[auto-send] draft:", s.id, e.message));
    }
    if (req.audit) req.audit.summary(`Turned off automatic sending for "${t.name}" step ${seq + 1}`);
  }
  res.json({ step: await autoStepState(orgId, t, seq) });
}));

// SENDING TOMORROW: every send waiting for the next weekday morning.
async function sendingNext(orgId, templateId = null) {
  const today = orgToday(await orgTz(orgId));
  // The next morning anything goes: tomorrow, or the first later weekday a
  // waiting send is due on (a step due Friday shows as "on Friday").
  const soonest = nextAutoSendDay(today, null);
  const rows = await query(   // FIX-169: nobody in the Trash, in the list or in the day it is read for
    `SELECT * FROM (SELECT js.id, js.donor_id, js.seq, js.send_on, js.template_id, d.name, t.name AS journey_name, et.subject AS subject, MIN(js.send_on) OVER () AS first_on
       FROM journey_sends js JOIN donors d ON d.id = js.donor_id JOIN cultivation_templates t ON t.id = js.template_id
       LEFT JOIN email_templates et ON et.id = js.email_template_id
      WHERE js.org_id=? AND d.deleted_at IS NULL AND js.status='scheduled' ${templateId ? "AND js.template_id = ?" : ""}) w
      WHERE w.send_on <= GREATEST(w.first_on, ?::text) ORDER BY w.name`, templateId ? [orgId, templateId, soonest] : [orgId, soonest]);
  const day = rows.length && String(rows[0].first_on) > soonest ? String(rows[0].first_on) : soonest;
  const [org] = await query(`SELECT auto_send_paused_at, auto_send_paused_by_name, org_kind FROM orgs WHERE id=?`, [orgId]);
  return { day, when: dayWordsAuto(day, today), time: "9 AM", paused: !!(org && org.auto_send_paused_at), pausedByName: org && org.auto_send_paused_by_name,
    demo: require("../mail/mailPolicy").isDemoOrg(org || {}),
    sends: await Promise.all(rows.map(async (r, i) => ({ id: r.id, donorId: r.donor_id, name: r.name, journey: r.journey_name, step: Number(r.seq) + 1,
      // Each person's own subject line, as it will read (the first hundred; past that, the template's).
      subject: i < 100 ? await subjectForPerson(orgId, r).catch(() => r.subject || "") : (r.subject || "") }))) };
}
async function subjectForPerson(orgId, r) {
  const [js] = await query(`SELECT email_template_id FROM journey_sends WHERE id=? AND org_id=?`, [r.id, orgId]);
  const t = js && await emailCompose.templateFor(orgId, js.email_template_id);
  const [d] = t ? await query(`SELECT * FROM donors WHERE id=? AND org_id=?`, [r.donor_id, orgId]) : [];
  return t && d ? (await emailCompose.templateTextFor(orgId, t, d)).subject : (r.subject || "");
}
app.get("/journeys/:id/sending-tomorrow", requireAuth, wrap(async (req, res) => {
  if (!(await journeyRow(req.user.orgId, req.params.id))) return res.status(404).json({ error: "Journey not found" });
  res.json(await sendingNext(req.user.orgId, req.params.id));
}));
app.post("/journey-sends/:id/skip", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const [s] = await query(`SELECT * FROM journey_sends WHERE id=? AND org_id=?`, [req.params.id, req.user.orgId]);
  if (!s) return res.status(404).json({ error: "Not found" });
  if (!(await skipAutoSend(req.user.orgId, s, "skipped_by_person", await staffName(req)))) return res.status(409).json({ error: "not_waiting", sentence: "This one is not waiting to send any more." });
  res.json({ ok: true, sentence: "Skipped. It will not send, and the step stays on the Thread." });
}));
app.post("/journeys/:id/sending-tomorrow/skip-all", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  if (!(await journeyRow(req.user.orgId, req.params.id))) return res.status(404).json({ error: "Journey not found" });
  const list = await sendingNext(req.user.orgId, req.params.id);
  // FIX-169: somebody in the Trash isn't on the list or in the count, but theirs is skipped too, so Restore doesn't let it go.
  const shown = new Set(list.sends.map(s => s.id)), by = await staffName(req);
  let n = 0;
  for (const row of await query(`SELECT * FROM journey_sends WHERE org_id=? AND template_id=? AND status='scheduled' AND send_on <= ?`, [req.user.orgId, req.params.id, list.day])) {
    if (await skipAutoSend(req.user.orgId, row, "skipped_by_person", by) && shown.has(row.id)) n++;
  }
  if (req.audit) req.audit.summary(`Skipped all ${n} automatic emails waiting to send`, { count: n });
  res.json({ ok: true, skipped: n, sentence: `Skipped ${n}. None of them will send.` });
}));
// The one line on the Thread the night before.
app.get("/journey-sends/notice", requireAuth, wrap(async (req, res) => {
  const s = await sendingNext(req.user.orgId);
  if (!s.sends.length) return res.json({ notice: null });
  const n = s.sends.length, em = n === 1 ? "email" : "emails";
  res.json({ notice: { count: n, sentence: s.demo ? `${n} journey ${em} would send ${s.when}, but this is a demonstration organization, so nothing is sent.`
    : s.paused ? `Automatic sending is paused: ${n} journey ${em} ${n === 1 ? "is" : "are"} waiting.`
    : `Steward will send ${n} ${em} ${s.when} at 9 AM.`, step: "See who" } });
}));
// PAUSE ALL AUTOMATIC SENDING. It takes effect at once: the tick reads it on
// every pass, before anything is claimed.
app.get("/auto-send/settings", requireAuth, wrap(async (req, res) => {
  const [o] = await query(`SELECT auto_send_paused_at, auto_send_paused_by_name FROM orgs WHERE id=?`, [req.user.orgId]);
  const [{ n }] = await query(`SELECT COUNT(*)::int AS n FROM journey_auto_steps WHERE org_id=? AND turned_off_at IS NULL`, [req.user.orgId]);
  res.json({ paused: !!(o && o.auto_send_paused_at), pausedAt: o && o.auto_send_paused_at, pausedByName: o && o.auto_send_paused_by_name, stepsOn: n });
}));
app.post("/auto-send/pause", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  const paused = !!(req.body && req.body.paused);
  await run(`UPDATE orgs SET auto_send_paused_at=${paused ? "NOW()" : "NULL"}, auto_send_paused_by_name=? WHERE id=?`, [paused ? await staffName(req) : null, req.user.orgId]);
  if (req.audit) req.audit.summary(paused ? "Paused all automatic sending" : "Turned automatic sending back on");
  res.json({ paused, sentence: paused ? "All automatic sending is paused. Nothing sends until you turn it back on." : "Automatic sending is back on." });
}));
// The tick by hand. `now` is pinned only under TEST_MODE.
app.post("/journey-sends/run", requireAuth, requireAdmin, wrap(async (req, res) => {
  const pinned = (testMode() && req.body && req.body.now) ? new Date(req.body.now) : undefined;
  const cap = (testMode() && req.body && Number.isInteger(req.body.cap)) ? req.body.cap : null;   // a suite proves the cap without 201 people
  res.json(await processJourneyAutoSends({ orgId: req.user.orgId, ...(pinned ? { now: pinned } : {}), ...(cap != null ? { cap } : {}) }));
}));

// JOURNEYS-4 · AT ONCE, NOT AN HOUR LATER. A staff write (recording a winner,
// marking a no-show, finishing a call) checks this org's armed sweep triggers
// a moment later. Coalesced per org, so a burst of writes is one check. The
// event keys make it safe beside the hourly sweep: nothing enrols twice.
const _journeyNudges = new Map();
function nudgeJourneys(orgId) {
  if (!orgId || _journeyNudges.has(orgId)) return;
  const t = setTimeout(async () => {
    // RACE-1: the nudge takes the sweep's own lock, so it never runs beside a
    // sweep of the same org (it was the second writer in FLAKE-2's lost step).
    try {
      await require("./journeyTurn").journeyTurn(orgId, async () => {   // FIX-166: its turn, and the lock
        // Only now: saves made while it waited are this check's, and one made from here on is the next one's.
        _journeyNudges.delete(orgId);
        const today = orgToday(await orgTz(orgId));             // ORG_TZ_SEAM_OK
        await fieldDates.runFieldDates(orgId, today);           // FIX-116: a date saved, imported or put back by an undo
        await runLifecycleTriggers(orgId, today);
        await firstSteps(orgId, today);
      });
    }
    catch (e) { console.error(`[journey] nudge ${orgId}:`, e.message); }
    finally { if (_journeyNudges.get(orgId) === t) _journeyNudges.delete(orgId); }   // it failed before its turn: the next save asks again
  }, 1200);
  if (t.unref) t.unref();
  _journeyNudges.set(orgId, t);
}
registerJourneyNudge(nudgeJourneys);
if (process.env.DISABLE_BACKGROUND_TICKS !== "1") {
  // SCALE-1: a queue job (jobQueue.js), so one replica runs it, not each.
  require("../jobs/jobQueue").define("runJourneySweep", { everyMs: 60 * 60 * 1000, firstMs: 90000, run: () => runJourneySweep() });
}
}

let _putAway = null;
module.exports = { routers, mount, putAway: (...a) => _putAway(...a) };   // FIX-203: comeBack puts away what came due while archived
