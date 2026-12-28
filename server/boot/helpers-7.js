// SPLIT-2: moved VERBATIM from server.js (its functions from lines 9322-10776). server.js requires the boot modules in
// order: every helpers-N first (a function existed from the start, as hoisting made it), then
// steps-1, steps-2 … in the order the statements ran. Each "SPLIT-2 server.js piece N" block is
// server.js's own text; tests read server.js through readSource("server.js"), which puts the
// pieces back in order. The lines outside the blocks are the wiring: this module's copy of each
// server.js name it reads (bind), and __boot.share() after a declaration or a write, which
// refreshes every module's copy.
const __boot = require("./share");
const __share = __boot.share;
let PLEDGE_REMINDER_SCHEDULE_DAYS, _logOutboundEmail, mailPolicy, mailRefusal, newId, orgTime, orgToday, orgTz, query, run, sendPledgeReminderEmail;
__boot.register(c => {
  if ("PLEDGE_REMINDER_SCHEDULE_DAYS" in c) PLEDGE_REMINDER_SCHEDULE_DAYS = c.PLEDGE_REMINDER_SCHEDULE_DAYS;
  if ("_logOutboundEmail" in c) _logOutboundEmail = c._logOutboundEmail;
  if ("mailPolicy" in c) mailPolicy = c.mailPolicy;
  if ("mailRefusal" in c) mailRefusal = c.mailRefusal;
  if ("newId" in c) newId = c.newId;
  if ("orgTime" in c) orgTime = c.orgTime;
  if ("orgToday" in c) orgToday = c.orgToday;
  if ("orgTz" in c) orgTz = c.orgTz;
  if ("query" in c) query = c.query;
  if ("run" in c) run = c.run;
  if ("sendPledgeReminderEmail" in c) sendPledgeReminderEmail = c.sendPledgeReminderEmail;
});

// SPLIT-2 server.js piece 580

async function processPledgeReminders({ orgId = null } = {}) {   // TRUST-1: a request passes its org; only the hourly job runs all orgs
  const picked = [];
  try {
    // Step 1 — the trigger. Recurring dunning's cadence is initialized by a
    // Stripe webhook (invoice.payment_failed); a pledge due date has no
    // equivalent external event, so this scan IS the trigger: any open
    // pledge whose due date has just passed starts its cadence at "day 0"
    // (fires immediately, same as a fresh payment failure does).
    // ORG_TZ_SEAM_OK — "the due date has passed" is a comparison of TWO CIVIL
    // DATES in the org's own calendar. CURRENT_DATE is the Postgres session
    // zone, so a pledge in a western org used to start its dunning cadence
    // hours early — a reminder email about money, sent on the wrong day.
    // SCALE-5: the hourly pass (no orgId) is for live orgs only.
    // SENDS-3 item 1: "overdue" is pledgeSchedule.overdueOf (server/pledges/overdueNow.js),
    // the profile's own rule, never the pledge's single due_date.
    const ON = require("../pledges/overdueNow");
    const _overdueOrgs = await query(`SELECT id, timezone FROM orgs WHERE ${orgId ? "id = ?" : "id = ANY(?::text[])"}`, [orgId || await require("../orgs/liveOrgs").liveOrgIds(query)]);
    const _todayOf = new Map();
    for (const _o of _overdueOrgs) {
      _todayOf.set(_o.id, orgToday(_o));
      const cands = await query(`SELECT id, amount, due_date FROM pledges WHERE org_id=? AND status='open' AND first_overdue_at IS NULL
                                    AND COALESCE(is_match,false) = false`, [_o.id]);
      const od = await ON.overdueByPledge(query, _o.id, cands, _todayOf.get(_o.id));
      const late = cands.filter(p => (od.get(p.id) || {}).overdue).map(p => p.id);
      if (late.length) await run(`UPDATE pledges SET first_overdue_at=NOW(), next_reminder_at=NOW(), updated_at=NOW()
                                   WHERE org_id=? AND id = ANY(?) AND first_overdue_at IS NULL`, [_o.id, late]);
    }

    // Step 2 — send whatever's due, exactly like processDunning().
    // FIX-45: a demo org's pledges and a sample person's are never picked:
    // the mail gate used to refuse them every hour, forever (orgSendsSql).
    const rows = await query(
      `SELECT p.*, ${require("../../shared/numbers/giftPerson").PERSON_NAME("d")} AS donor_name, d.email AS donor_email
       FROM pledges p
       JOIN donors d ON d.id = p.donor_id AND d.org_id = p.org_id
       JOIN orgs o ON o.id = p.org_id
       WHERE p.status = 'open' AND p.next_reminder_at <= NOW()
         AND COALESCE(p.is_match,false) = false
         AND p.import_id IS NULL   -- SEND-GATE-1: an imported pledge is never reminded
         AND d.is_sample IS NOT TRUE AND d.deleted_at IS NULL
         AND ${mailPolicy.orgSendsSql("o")}${orgId ? " AND p.org_id = ?" : ""}`, orgId ? [orgId] : []
    );
    // SENDS-3 item 1: a stamp is not a reason. A pledge with nothing past due
    // on its schedule today gets no reminder, whatever its stamp says (the
    // stale stamps are listed by scripts/ops/sends3-pledge-stamps.js).
    const due = [];
    for (const org of [...new Set(rows.map(p => p.org_id))]) {
      const mine = rows.filter(p => p.org_id === org);
      const today = _todayOf.get(org) || orgToday(await orgTz(org));   // ORG_TZ_SEAM_OK
      const od = await ON.overdueByPledge(query, org, mine, today);
      due.push(...mine.filter(p => (od.get(p.id) || {}).overdue));
    }
    picked.push(...due.map(p => ({ orgId: p.org_id, pledgeId: p.id })));
    for (const p of due) {
      try {
        const orgRows = await query(
          "SELECT id, name, org_slug, pledge_reminder_enabled, pledge_reminder_subject, pledge_reminder_body FROM orgs WHERE id=?",
          [p.org_id]
        );
        const org = orgRows[0];
        if (!org) continue;
        // Org turned this off — leave the cadence/step where it is (so it
        // picks back up correctly if re-enabled) but don't send.
        if (org.pledge_reminder_enabled === false) continue;

        // FIX-15 Part 3: no "Pledge reminder sent" line, and no step forward,
        // for a reminder that did not go.
        // FIX-48: and a refusal is not an outage. A reminder Resend refused,
        // or one this person will never get (a hard bounce, unsubscribed,
        // deceased, no address), is marked failed with its reason ONCE, in the
        // send log and on the pledge, and never tried again. Only an outage is
        // retried, and then a day later, not on every hourly tick. The org's
        // own mail being off is neither: the reminder waits for it.
        const r = p.donor_email
          ? await sendPledgeReminderEmail(org, { name: p.donor_name, email: p.donor_email }, p)
          : { sent: false, refused: "no_email", error: null };
        if (!r.sent) {
          const kind = r.refused ? mailRefusal.classifyDecision(r.refused) : mailRefusal.classifyProviderError(r.error);
          if (kind === "wait") continue;
          const why = r.refused || mailRefusal.reasonText(r.error);
          if (kind === "permanent") {
            await run(`UPDATE pledges SET reminder_failed_at=NOW(), reminder_error=?, next_reminder_at=NULL, updated_at=NOW() WHERE id=?`, [why, p.id]);
            // A provider refusal is already in the send log (the client proxy
            // writes it); a refusal decided here never reached the provider.
            if (r.refused) await _logOutboundEmail({ to: p.donor_email || "", _stewardOrgId: p.org_id, _stewardKind: "pledge_reminder", subject: "Pledge reminder" }, null, { message: "refused: " + why }, "failed");
            console.error(`[pledge-reminder] ${p.id} failed for good: ${why}`);
          } else {
            await run(`UPDATE pledges SET reminder_error=?, next_reminder_at=NOW() + INTERVAL '1 day', updated_at=NOW() WHERE id=?`, [why, p.id]);
          }
          continue;
        }
        if (p.reminder_error) await run(`UPDATE pledges SET reminder_error=NULL WHERE id=?`, [p.id]);
        await run(
          "INSERT INTO interactions (id,org_id,donor_id,type,note,date,metadata) VALUES (?,?,?,?,?,?,?)",
          [newId("int"), p.org_id, p.donor_id, "pledge_reminder",
           `Pledge reminder sent · $${Number(p.amount).toLocaleString()} pledge due ${orgTime.civilLocale(p.due_date, { month: "short", day: "numeric", year: "numeric" })}`,
           orgToday(await orgTz(p.org_id)), JSON.stringify({ pledge_id: p.id, step: p.reminder_step })]   // ORG_TZ_SEAM_OK (FIX-14 Part 2b)
        );

        const nextStep = p.reminder_step + 1;
        const nextDelayDays = PLEDGE_REMINDER_SCHEDULE_DAYS[nextStep];
        const nextReminderAt = nextDelayDays != null
          ? new Date(new Date(p.first_overdue_at).getTime() + nextDelayDays * 86400000).toISOString()
          : null; // exhausted the cadence — stop sending; stays 'open' until fulfilled/written off manually
        await run(
          `UPDATE pledges SET reminder_step=?, next_reminder_at=?, updated_at=NOW() WHERE id=?`,
          [nextStep, nextReminderAt, p.id]
        );
      } catch (e) { console.error("[pledge-reminder] pledge", p.id, e.message); }
    }
  } catch (e) { console.error("[pledge-reminder] processPledgeReminders:", e.message); }
  return { picked };
}
// SPLIT-2 end

__share({ processPledgeReminders });
