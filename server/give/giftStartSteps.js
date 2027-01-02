// server/give/giftStartSteps.js · JOURNEYS-5. A GIFT LEFT UNFINISHED BECOMES A STEP FOR A PERSON.
//
// PARITY-4 records a gift started on one of Steward's own giving forms (`gift_starts`: the email
// step of the three-step form, or a Checkout session). Until now it lived only on Fundraising's
// "Gifts not finished" list. Now, once a start has stayed open for a day (giftStartOpenSql, the
// one definition: no gift from that email since, nobody set it aside), and its email belongs to a
// person already on file, the sweep below opens ONE task on that person's Thread:
//
//   "Started a $100 gift on the Year-End page and didn't finish"
//
// owned by their relationship owner (unassigned when they have none). The task carries the start
// (`tasks.gift_start_id`), and the Thread row offers the drafted note (GET /gift-starts/:id/draft)
// to read, change and Send, or Dismiss. NOTHING SENDS ON ITS OWN: the note goes only through POST
// /gift-starts/:id/send, a person's press (kind `gift_unfinished`, donorMailDecision, the one-note
// rule). Sending it marks the task done; dismissing it, or a gift arriving, takes the task away.
//
// What it can't see: a start whose email matches nobody on file stays on the Fundraising list (a
// public form never makes a person record), and a gift started on a connected platform is not seen.
"use strict";
const { query, run } = require("../../db");
const { newId } = require("../shared/newId");
const SF = require("./startForm");   // FIX-289: one form, one key

// AUDIT-3: the job's own actor, so the audit's "Who" filter for it finds every task it opened or closed.
const ACTOR = require("../jobs/jobAudit").jobActor("giftStartSteps");
const OPEN_FOR = "1 day";        // "didn't finish within a day"
const LOOK_BACK = "14 days";     // a start older than this is not raised as new

function money(n) {
  const v = Number(n);
  return "$" + v.toLocaleString("en-US", { minimumFractionDigits: v % 1 ? 2 : 0, maximumFractionDigits: 2 });
}
// The step's words. A page called "Year-End" reads "on the Year-End page"; the org's own giving
// form with no title reads "on your giving page".
function stepTitle(r) {
  const amount = Number(r.amount) > 0 ? ` ${money(r.amount)}` : "";
  const name = String(r.form_name || "").trim();
  const page = !name || /^giving (page|form)$/i.test(name) ? "your giving page"
    : /\bpage$/i.test(name) ? `the ${name}` : `the ${name} page`;
  const monthly = r.frequency === "monthly" ? " monthly" : "";
  return `Started a${amount}${monthly} gift on ${page} and didn't finish`;
}

// FIX-70 item 6 · CLOSED FOR GOOD, THE MOMENT A GIFT COMES. Every start a gift has finished is marked closed, with the
// gift, and its step closes with it: after any door writes a gift (server/give/handlers/giftStarts.js) and on the hourly
// sweep. So is one whose gift was deleted before anything marked it. Set-based: one read of the org's unclosed starts.
async function closeFinished(orgId) {
  const GS = require("../figures");
  const gave = await query(
    `UPDATE gift_starts s SET closed_at = COALESCE(s.closed_at, NOW()), closed_reason = 'gave', closed_gift_id = f.gift_id
       FROM (SELECT x.id, ${GS.giftStartFinishedSql("x")} AS gift_id FROM gift_starts x WHERE x.org_id = ? AND x.closed_gift_id IS NULL) f
      WHERE s.id = f.id AND f.gift_id IS NOT NULL RETURNING s.id`, [orgId]);
  const voided = await query(
    `UPDATE gift_starts s SET closed_at = NOW(), closed_reason = 'voided' WHERE s.org_id = ? AND s.closed_at IS NULL AND ${GS.giftStartVoidedSql("s")} RETURNING s.id`, [orgId]);
  const steps = gave.length || voided.length ? await settle(orgId) : 0;
  return { closed: gave.length + voided.length, steps };
}

// Settle: a step whose start is no longer open (a gift came, someone set it aside) is CLOSED,
// never voided (AUDIT-3): it moves to Done with the reason, and the audit has a row for it.
async function settle(orgId) {
  const GS = require("../figures");
  const gone = await query(
    `SELECT k.id, (s.closed_at IS NOT NULL OR (${GS.giftStartFinishedSql("s")}) IS NOT NULL) AS gave, s.dismissed_at IS NOT NULL AS set_aside, s.declined_at IS NOT NULL AS declined
       FROM tasks k JOIN gift_starts s ON s.id = k.gift_start_id AND s.org_id = k.org_id
      WHERE k.org_id = ? AND COALESCE(k.done, 0) = 0 AND k.voided_at IS NULL
        AND s.note_sent_at IS NULL AND NOT (${GS.giftStartOpenSql("s")})`, [orgId]);
  const ST = require("../tasks/systemTasks");
  const by = { gave: [], declined: [], aside: [], other: [] };
  for (const g of gone) by[g.gave ? (g.declined ? "declined" : "gave") : g.set_aside ? "aside" : "other"].push(g.id);
  // A declined card's step says they gave, whichever of this and the webhook (declinedGift.gaveAfterDecline) closes it first.
  return (await ST.closeTasks(orgId, by.gave, "a gift came from them after it was opened", ACTOR)).length
    + (await ST.closeTasks(orgId, by.declined, "a gift came from them after it was opened", ACTOR, { outcome: "gave" })).length
    + (await ST.closeTasks(orgId, by.aside, "someone set the unfinished gift aside", ACTOR)).length
    + (await ST.closeTasks(orgId, by.other, "the gift it was about is no longer open", ACTOR)).length;
}

// One pass, for one org or every org. Returns what it did, for the log and the tests.
async function sweep(orgId = null) {
  const GS = require("../figures");
  const orgs = orgId ? [{ id: orgId }]
    : await query(`SELECT DISTINCT org_id AS id FROM gift_starts WHERE started_at >= NOW() - INTERVAL '${LOOK_BACK}' AND ${require("../orgs/asleep").AWAKE_ORG("org_id")}`);
  let opened = 0, closed = 0;
  const changed = new Set();
  for (const o of orgs) {
    const landed = await closeFinished(o.id);
    // Raise: open for a day, a person on file, no note about this form yet, no step for it yet.
    const due = await query(
      `SELECT s.id, s.email, s.donor_id AS named_id, s.amount, s.frequency, ${SF.formNameSql("s")} AS form_name, s.started_at, d.id AS donor_id, d.assigned_to, d.assigned_to_name
         FROM gift_starts s
         JOIN LATERAL (SELECT x.id, x.assigned_to, x.assigned_to_name FROM donors x
                        WHERE x.org_id = s.org_id AND LOWER(x.email) = LOWER(s.email) AND x.deleted_at IS NULL
                          AND x.deceased IS NOT TRUE AND x.do_not_contact IS NOT TRUE
                        ORDER BY x.created_at LIMIT 1) d ON true
        WHERE s.org_id = ? AND s.started_at < NOW() - INTERVAL '${OPEN_FOR}' AND s.started_at >= NOW() - INTERVAL '${LOOK_BACK}'
          AND s.note_sent_at IS NULL AND ${GS.giftStartOpenSql("s")}
          AND NOT EXISTS (SELECT 1 FROM gift_starts n WHERE n.org_id = s.org_id AND LOWER(n.email) = LOWER(s.email)
                            AND ${SF.formKeySql("n")} = ${SF.formKeySql("s")} AND n.note_sent_at IS NOT NULL)
          AND NOT EXISTS (SELECT 1 FROM tasks k WHERE k.org_id = s.org_id AND k.gift_start_id = s.id)
        ORDER BY s.started_at`, [o.id]);
    if (due.length) {
      const [tz] = await query("SELECT timezone FROM orgs WHERE id=?", [o.id]);
      const today = require("../../shared/numbers/orgTime").orgToday({ timezone: tz && tz.timezone });   // ORG_TZ_SEAM_OK
      for (const r of due) {
        // FIX-159: no step to ask somebody marked, or at a marked person's address: the people the note itself is decided by.
        const by = await require("../shared/askRule").startedBy(query, o.id, r.email, r.named_id);
        if (by.marked || by.inTrash) continue;
        const ins = await run(
          `INSERT INTO tasks (id, org_id, title, due, priority, type, done, donor_id, assigned_to, assigned_to_name, updated_at,
                              created_by, created_by_name, gift_start_id)
           VALUES (?,?,?,?,?,?,0,?,?,?,NOW(),?,?,?) ON CONFLICT DO NOTHING`,
          [newId("t"), o.id, stepTitle(r), today, "medium", "email", r.donor_id, r.assigned_to || null, r.assigned_to_name || null,
           ACTOR.id, ACTOR.name, r.id]);
        if (ins && ins.changes) { opened++; changed.add(o.id); }
      }
    }
    const n = landed.steps + await settle(o.id);
    if (n) { closed += n; changed.add(o.id); }
  }
  // jobTick writes one "background job" row per org this changed.
  return { orgs: [...changed], opened, closed, scanned: orgs.length,
           detail: `${opened} opened, ${closed} closed`, counts: { opened, closed } };
}

// The note was sent (by a person): the step is done, by them.
async function markSent(orgId, giftStartId, who = {}) {
  await run(`UPDATE tasks SET done = 1, completed_at = NOW(), completed_by_name = ?, updated_at = NOW()
              WHERE org_id = ? AND gift_start_id = ? AND done = 0 AND voided_at IS NULL`,
    [who.name || null, orgId, giftStartId]).catch(e => console.error("[gift-unfinished] done:", e.message));
}
// Set aside: the step goes with it.
async function markDismissed(orgId, giftStartId) {
  await run(`UPDATE tasks SET voided_at = NOW(), voided_reason = 'gift_start_dismissed', updated_at = NOW()
              WHERE org_id = ? AND gift_start_id = ? AND done = 0 AND voided_at IS NULL`, [orgId, giftStartId])
    .catch(e => console.error("[gift-unfinished] dismiss:", e.message));
}

if (process.env.DISABLE_BACKGROUND_TICKS !== "1") {
  require("../jobs/jobQueue").define("giftStartSteps", { everyMs: 60 * 60 * 1000, firstMs: 5 * 60e3, run: () => sweep() });
}

module.exports = { sweep, closeFinished, markSent, markDismissed, stepTitle, ACTOR };
