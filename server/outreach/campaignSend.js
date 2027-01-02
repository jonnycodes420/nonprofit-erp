// server/outreach/campaignSend.js · FIX-201. A CAMPAIGN SOMEBODY SENT REACHES ITS WHOLE LIST, EVEN WHEN STEWARD RESTARTS PARTWAY.
//
// The web server used to send it itself, after answering the press. A deploy gives it a few seconds, so a campaign on its
// way was cut off, said "Sending" for good, and nobody was told. Now a press saves three things together or not at all
// (keep()): the campaign's mark, its KEPT LIST (campaign_sends: who, who was left out and why, the words) and a job.
//
// THE JOB is the worker's. It goes in turns of about two minutes, stops between two people, and puts itself back on the
// queue; one whose worker was killed is given back by the queue. Each turn mails the kept list with the kept words, and
// asks everybody's own marks again. Who already has it is their row's to say (onePerAddress.js), so no number of turns,
// workers or restarts mails one address twice.
//
// IT STOPS AND WAITS FOR A PERSON when going on by itself wouldn't be right (STOPPED). Then "Send the rest" or "Don't send
// the rest" is a person's press. One cut off before this was built kept no list, and never starts again by itself.
//
// ANYTHING NEW THAT SENDS A CAMPAIGN calls keep() in the transaction that marks it `sending`, and nothing else.
"use strict";
const { query, run, withAmbientTransaction } = require("../../db");
const JQ = require("../jobs/jobQueue");
const GATE = require("../jobs/bootGate");
const OPA = require("./onePerAddress");
const { newId } = require("../shared/newId");
const { emailKey } = require("../../shared/numbers/onePerson");
const { peopleById } = require("../core/peopleById");
const { keptNow } = require("../core/whoNow");
const { orgRow } = require("../core/orgRow");
const { addedFirst } = require("../../shared/numbers/audienceReasons");

const NAME = "campaignSend";
const BY = { id: "system:campaign-send", name: "Steward (automatic)" };
const TURN_MS = () => Number(process.env.CAMPAIGN_TURN_MS) || 2 * 60 * 1000;
const TOO_LATE = "1 hour", QUIET = "15 minutes";   // QUIET: one with no kept list that hasn't moved in this long was cut off
const ASK_AGAIN_MS = [5000, 30000];   // somebody whose email got no answer, asked for again with the same key
const SLOW_DOWN_MS = 30000;
const STOPPED = {
  too_late: "It was cut off partway, and more than an hour went by, so Steward waited for you.",
  quota: "The email service reached its limit for now.",
  kept_failing: "Steward tried five times and couldn't finish it.",
  read_only: "Your subscription isn't active.",
  no_address: "Your organization has no mailing address, and every group email needs one.",
  mail_off: "Donor mail is off in Settings.",
  archived: "Your organization is archived.",
  before: "It was cut off partway, and some people may not have had it.",
};

let S = {};   // campaignAudience, runCampaignSend, bulkSendAddressGate, getOrgAccessState, orgMaySendEmail, openAdminTask
const wire = s => { S = s; };

const json = v => (typeof v === "string" ? JSON.parse(v || "{}") : v || {});
const jobKey = campaignId => `${NAME}:${campaignId}`;
const queue = (s, runAfterMs = 0) => JQ.enqueue({ name: NAME, orgId: s.org_id, key: jobKey(s.campaign_id), payload: { orgId: s.org_id, sendId: s.id }, priority: JQ.PRIORITY.PERSON, runAfterMs });
const wordsOf = c => ({ name: c.name, subject: c.subject, preheader: c.preheader, body: c.body, email_blocks: json(c.email_blocks || null) || null });
const hadIt = async id => (await query("SELECT COUNT(sent_at)::int AS n FROM campaign_recipients WHERE campaign_id = ?", [id]))[0].n;
const openSend = async id => (await query("SELECT * FROM campaign_sends WHERE campaign_id = ? AND ended_at IS NULL", [id]))[0] || null;
const SAID = ["no_email", "same_address", "type_off"];   // why somebody is left out, with no row of their own

// Inside the transaction that marks the campaign `sending`. `emails`: what the person pressing said yes to.
async function keep(campaign, aud, by, emails = null) {
  if (emails == null) emails = await OPA.stillTo(campaign.id, aud);   // a scheduled one: nobody is looking, so it is the count now
  const people = [...new Set([...aud.sharing.values()].flat().map(d => d.id))];
  const leftOut = aud.leftOut.filter(g => !SAID.includes(g.reason)).flatMap(g => g.people.map(d => ({ id: d.id, reason: g.reason })));
  const s = { id: newId("cs"), org_id: campaign.org_id, campaign_id: campaign.id };
  await run("UPDATE campaign_sends SET state = 'done', ended_at = NOW() WHERE campaign_id = ? AND ended_at IS NULL", [campaign.id]);
  await run(`INSERT INTO campaign_sends (id, org_id, campaign_id, people, left_out, words, emails, created_by, created_by_name) VALUES (?,?,?,?::jsonb,?::jsonb,?::jsonb,?,?,?)`,
    [s.id, s.org_id, s.campaign_id, JSON.stringify(people), JSON.stringify(leftOut), JSON.stringify(wordsOf(campaign)), emails + await hadIt(campaign.id), by.id, by.name || null]);
  await OPA.keepUsed(campaign.id, campaign.org_id, await OPA.already(campaign.id));
  await queue(s);
  return s;
}

// ── THE KEPT LIST, AS ITS PEOPLE ARE NOW ───────────────────────────────────
// Somebody merged since is the person they were merged into. An erased person is nobody any more.
const peopleNow = async s => (await peopleById(query, s.org_id, "d.*", await keptNow(query, s.org_id, json(s.people)))).filter(d => !d.erased_at);

// The send's own audience, for the kept list: nobody joins it, and nobody falls off it for a group or a stage.
async function audienceNow(s, campaign) {
  const all = await peopleNow(s), here = all.filter(d => !d.deleted_at), was = json(campaign.segment);
  // asIfOn: with Campaign emails switched off since, each one still has its turn, and the send gate holds it where a person sees it.
  const aud = await S.campaignAudience({ ...campaign, segment: { mode: "everyone", asks: was.asks, includeNeverGiven: was.includeNeverGiven } }, s.org_id, { among: here, asIfOn: true });
  const listed = new Set(all.map(d => d.id)), out = json(s.left_out).filter(l => !listed.has(l.id));
  const byId = new Map((await peopleById(query, s.org_id, "d.*", out.map(l => l.id))).filter(d => !d.erased_at).map(d => [d.id, d]));
  aud.leftOut.push(...out.filter(l => byId.has(l.id)).map(l => ({ reason: l.reason, people: [byId.get(l.id)], atThePress: true })));
  // Who was at the address at the press still counts there, so the email greets the names the preview did (whoIsGreeted.js).
  for (const d of byId.values()) { const k = emailKey(d.email); if (k && !d.deleted_at && aud.at.has(k)) aud.at.set(k, [...aud.at.get(k), d]); }
  const trash = all.filter(d => d.deleted_at);
  if (trash.length) aud.leftOut.push({ reason: "in_trash", people: trash });
  return aud;
}

// Who of the list hasn't had it: one person an address, whatever their marks say today. The row's number, the rows it
// opens and the box's sum are this one list. Somebody whose email may have gone isn't waiting: it isn't sent again.
async function waiting(s) {
  const done = await OPA.already(s.campaign_id), by = new Map();
  for (const d of await peopleNow(s)) { const k = emailKey(d.email) || "id:" + d.id; by.set(k, [...(by.get(k) || []), d]); }
  const out = [];
  for (const [key, people] of by) if (!done.addresses.has(key) && !people.some(p => done.people.has(p.id))) out.push({ key, people: people.sort(addedFirst), why: people.map(p => done.said.get(p.id)).find(Boolean) || null });
  return out;
}

// ── STOPPING ───────────────────────────────────────────────────────────────
async function stopFor(s, why) {
  await withAmbientTransaction(async () => {
    const [got] = await query("UPDATE campaign_sends SET state = 'stopped', stopped_at = NOW(), stopped_why = ? WHERE id = ? AND state = 'going' AND ended_at IS NULL RETURNING id, task_id", [why, s.id]);
    if (got && why !== "archived") await run("UPDATE campaign_sends SET task_id = ? WHERE id = ?", [await openTask(s.org_id, json(s.words).name) || got.task_id, s.id]);   // nobody is there to finish an archived one's
  });
  console.warn(`[campaign:${s.campaign_id}] stopped: ${why}`);
}
async function openTask(orgId, name) {
  const title = `Finish sending ${name || "your email"}`;
  const made = await S.openAdminTask(orgId, { title, priority: "high", actorId: BY.id, actorName: BY.name,
    notes: "This email stopped partway, and some people haven't had it. Open Communications, then Sending, to send the rest or end it." });
  return made || (await openTasks(orgId, name))[0] || null;
}
const openTasks = async (orgId, name) => (await query("SELECT id FROM tasks WHERE org_id = ? AND title = ? AND created_by = ? AND COALESCE(done, 0) = 0 AND voided_at IS NULL", [orgId, `Finish sending ${name || "your email"}`, BY.id])).map(t => t.id);
// Closed with the send, unless another stopped email of the same name still needs it.
async function closeTask(s, c, why) {
  const ids = s ? [s.task_id] : await openTasks(c.org_id, c.name);
  const held = new Set((await query("SELECT task_id FROM campaign_sends WHERE org_id = ? AND campaign_id <> ? AND ended_at IS NULL AND task_id IS NOT NULL", [c.org_id, c.id])).map(r => r.task_id));
  await require("../tasks/systemTasks").closeTasks(c.org_id, ids.filter(id => id && !held.has(id)), why, BY);
}

async function whyNot(s, org) {
  if (!org.id || org.archived_at) return "archived";
  if (S.getOrgAccessState(org) === "read_only") return "read_only";
  if (!(await S.bulkSendAddressGate(s.org_id)).ok) return "no_address";
  S.forgetMailGate(s.org_id);   // this process remembers the answer for five seconds, and somebody may have just turned it on and pressed
  const gate = await S.orgMaySendEmail(s.org_id);
  if (gate.reason === "org_gate_unreadable") throw new Error("whether donor mail is on could not be read");
  if (!gate.send) return "mail_off";
  const [{ late }] = await query(`SELECT moved_at < NOW() - INTERVAL '${TOO_LATE}' AS late FROM campaign_sends WHERE id = ?`, [s.id]);
  return late ? "too_late" : null;
}

// ── A TURN ─────────────────────────────────────────────────────────────────
// With nobody left to reach there is nothing to wait for.
const haltFor = async (s, c, why) => ((await waiting(s)).length ? stopFor(s, why) : finish(s, c));
const moved = s => run("UPDATE campaign_sends SET moved_at = NOW() WHERE id = ? AND state = 'going'", [s.id]);
JQ.handle(NAME, async ({ orgId, sendId }) => {
  const [s] = await query("SELECT * FROM campaign_sends WHERE id = ? AND org_id = ? AND state = 'going' AND ended_at IS NULL", [sendId, orgId]);
  if (!s) return;
  const [c] = await query("SELECT * FROM campaigns WHERE id = ? AND org_id = ?", [s.campaign_id, orgId]);
  // Deleted on its way: it waits with its list, in case it is brought back.
  if (!c) return run("UPDATE campaign_sends SET state = 'stopped', stopped_at = NOW(), stopped_why = 'too_late' WHERE id = ?", [s.id]);
  if (c.status !== "sending") return run("UPDATE campaign_sends SET state = 'done', ended_at = NOW() WHERE id = ?", [s.id]);
  const { org } = await orgRow(query, orgId), why = await whyNot(s, org);
  if (why) return haltFor(s, c, why);
  const campaign = { ...c, ...json(s.words) }, aud = await audienceNow(s, campaign), until = Date.now() + TURN_MS();   // the clock starts once the list is read
  const r = await S.runCampaignSend(campaign, org, aud, { round: s.asked_again, since: s.pressed_at, alive: () => moved(s), stop: () => GATE.isDraining() || Date.now() > until });
  if (r.stopped) return haltFor(s, c, r.stopped);
  if (r.went) await moved(s);
  if (r.cut) return queue(s, r.slowDown ? SLOW_DOWN_MS : 0);
  if (s.asked_again < ASK_AGAIN_MS.length && await OPA.askable(c.id)) {
    await run("UPDATE campaign_sends SET asked_again = asked_again + 1 WHERE id = ?", [s.id]);
    return queue(s, ASK_AGAIN_MS[s.asked_again]);
  }
  await finish(s, c);
}, { long: true });

// Said as it is (WHY-1 Part 8, HONEST "SENT"): recipient_count is how many the provider accepted, and a campaign none of whose
// people got it is "failed", never "sent".
const finish = (s, c) => withAmbientTransaction(() => finishHere(s, c));
// Inside the caller's transaction: a second one would wait for the first for good.
async function finishHere(s, c, by = null) {
  const [t] = await query("SELECT COUNT(*)::int AS m, COUNT(sent_at)::int AS n FROM campaign_recipients WHERE campaign_id = ?", [c.id]);
  const [got] = await query("UPDATE campaigns SET status = ?, sent_at = NOW(), recipient_count = ?, updated_at = NOW() WHERE id = ? AND status = 'sending' RETURNING id", [t.m > 0 && t.n === 0 ? "failed" : "sent", t.n, c.id]);
  if (!got) return false;
  if (s) await run("UPDATE campaign_sends SET state = 'done', ended_at = NOW(), ended_by = ?, ended_by_name = ? WHERE id = ?", [by && by.id, by && by.name, s.id]);
  if (t.n > 0 || !t.m) await run("DELETE FROM campaign_used WHERE campaign_id = ?", [c.id]);   // one that reached nobody can be pressed again
  await closeTask(s, c, by ? "the rest of the email was ended." : "the rest of the email was sent.");
  return true;
}

// The five-minute pass: one that says it is going and has no job (its job failed for good, or was lost), and an older one
// that was cut off, whose admin is told once.
async function sweep() {
  for (const s of await query(`SELECT s.* FROM campaign_sends s WHERE s.state = 'going' AND s.ended_at IS NULL AND s.created_at < NOW() - INTERVAL '1 minute'`)) try {
    if (await JQ.keyBusy(jobKey(s.campaign_id))) continue;
    if (await JQ.failedSince(jobKey(s.campaign_id), s.moved_at)) await stopFor(s, "kept_failing"); else await queue(s);
  } catch (e) { console.error(`[campaign:${s.campaign_id}] could not be put back on the queue:`, e.message); }
  for (const c of await query(`SELECT c.org_id, c.name FROM campaigns c
      WHERE c.status = 'sending' AND c.updated_at < NOW() - INTERVAL '${QUIET}' AND NOT EXISTS (SELECT 1 FROM campaign_sends s WHERE s.campaign_id = c.id)
        AND NOT EXISTS (SELECT 1 FROM tasks t WHERE t.org_id = c.org_id AND t.created_by = ? AND t.title = 'Finish sending ' || COALESCE(NULLIF(c.name, ''), 'your email'))`, [BY.id])) if (!(await orgRow(query, c.org_id)).org.archived_at) await openTask(c.org_id, c.name);
}

// ── WHAT A SCREEN SAYS ─────────────────────────────────────────────────────
// campaign id -> { emails, startedAt, stopped, why, left } for the ones marked `sending`. `left` is waiting()'s own count.
async function wayOf(campaigns) {
  const going = campaigns.filter(c => c.status === "sending").map(c => c.id), out = new Map();
  if (!going.length) return out;
  const rows = await query(`SELECT c.id AS cid, c.updated_at AS quiet_since, c.updated_at < NOW() - INTERVAL '${QUIET}' AS quiet, s.* FROM campaigns c
     LEFT JOIN campaign_sends s ON s.campaign_id = c.id AND s.ended_at IS NULL WHERE c.id = ANY(?::text[])`, [going]);
  const first = new Map((await query("SELECT campaign_id, MIN(created_at) AS at FROM campaign_recipients WHERE campaign_id = ANY(?::text[]) GROUP BY 1", [rows.filter(r => !r.id).map(r => r.cid)])).map(r => [r.campaign_id, r.at]));
  for (const r of rows) {
    const id = r.cid;
    if (!r.id) { out.set(id, { kept: false, emails: null, stopped: r.quiet, why: r.quiet ? STOPPED.before : null, left: null, startedAt: first.get(id) || r.quiet_since }); continue; }
    const stopped = r.state === "stopped";
    out.set(id, { kept: true, emails: r.emails, stopped, why: stopped ? STOPPED[r.stopped_why] || STOPPED.before : null, left: stopped ? (await waiting(r)).length : null, startedAt: r.created_at });
  }
  return out;
}

// ── A PERSON'S TWO WAYS ON, for one that stopped ───────────────────────────
// { c, s, campaign, aud }, or null when it isn't stopped. One with no kept list: its people are who the email goes to today.
async function stopped(orgId, id) {
  const [c] = await query(`SELECT *, updated_at < NOW() - INTERVAL '${QUIET}' AS quiet FROM campaigns WHERE id = ? AND org_id = ? AND status = 'sending'`, [id, orgId]);
  if (!c) return null;
  const s = await openSend(id);
  if (s ? s.state !== "stopped" : !c.quiet) return null;
  const campaign = s ? { ...c, ...json(s.words) } : c;
  return { c, s, campaign, aud: s ? await audienceNow(s, campaign) : await S.campaignAudience(c, orgId, { asIfOn: true }) };
}
// What the box says beside the number: how many already have it, and who of the list isn't included now, one an address.
async function restFor(st, count) {
  const had = await hadIt(st.c.id), word = require("../mail/campaignDelivery").reasonWord, n = new Map();
  if (!st.s) return { had, kept: false, notNow: [] };
  const going = new Set(OPA.addressesOf(st.aud).map(a => a.key)), why = new Map(st.aud.leftOut.filter(g => !g.atThePress).flatMap(g => g.people.map(p => [p.id, g.reason])));
  const wait = await waiting(st.s);
  for (const w of wait) if (!going.has(w.key)) { const r = word("suppressed: " + (w.people.map(p => why.get(p.id)).find(Boolean) || "no_email")); n.set(r, (n.get(r) || 0) + 1); }
  return { had, kept: true, left: wait.length, notNow: [...n].map(([reason, k]) => ({ reason, n: k })).sort((a, b) => b.n - a.n) };
}

// Each answers false when it isn't stopped any more: another press was first.
async function goOn(st, by, count) {
  return withAmbientTransaction(async () => {
    if (!st.s) {
      const got = await query(`UPDATE campaigns SET updated_at = NOW() WHERE id = ? AND status = 'sending' AND updated_at < NOW() - INTERVAL '${QUIET}' RETURNING id`, [st.c.id]);
      // Its task was made before it had a kept list, so the list is told which one to close.
      if (got.length) await run("UPDATE campaign_sends SET task_id = ? WHERE id = ?", [(await openTasks(st.c.org_id, st.c.name))[0] || null, (await keep(st.c, st.aud, by, count)).id]);
      return got.length > 0;
    }
    const got = await query("UPDATE campaign_sends SET state = 'going', stopped_at = NULL, stopped_why = NULL, asked_again = 0, moved_at = NOW(), pressed_at = clock_timestamp() WHERE id = ? AND state = 'stopped' AND ended_at IS NULL RETURNING id", [st.s.id]);
    if (got.length) await queue(st.s);
    return got.length > 0;
  });
}
async function end(st, by) {
  // Taken first, so a press of Send the rest at the same moment finds it gone. A row that says why already keeps it.
  return withAmbientTransaction(async () => {
    const [got] = st.s ? await query("UPDATE campaign_sends SET ended_by = ? WHERE id = ? AND state = 'stopped' AND ended_at IS NULL RETURNING id", [by.id, st.s.id])
      : await query("SELECT id FROM campaigns WHERE id = ? AND status = 'sending' FOR UPDATE", [st.c.id]);
    if (!got) return false;
    const rows = OPA.rowsOf(st.campaign, st.c.org_id, await OPA.already(st.c.id));
    if (st.s) {
      await rows.leaveOut(st.aud.leftOut.filter(g => g.atThePress).flatMap(g => g.people.map(donor => ({ donor, reason: g.reason }))));
      await rows.leaveOut((await waiting(st.s)).filter(w => !/^suppressed:/.test(w.why || "")).flatMap(w => w.people.map(donor => ({ donor, reason: "ended" }))));
    }
    return finishHere(st.s, st.c, by);
  });
}

module.exports = { wire, keep, sweep, wayOf, waiting, openSend, stopped, goOn, restFor, end, STOPPED };
