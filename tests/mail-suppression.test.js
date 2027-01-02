// BUILD-58 W-4 — transactional vs marketing mail, decided in ONE place, and
// no log line may record a send that did not happen.
//
// The walk found the failed-card recovery email honoring the MARKETING
// suppression list (a donor who unsubscribed from a newsletter silently got
// no card-recovery mail) while payment_recovery_events logged `dunning_sent`
// anyway. Two classes fixed here:
//
//  1. Suppressibility is decided by ONE policy (DONOR_MAIL_POLICY in
//     server.js): every donor-facing message kind is classified
//     transactional | marketing. Transactional mail (dunning, recovery
//     thank-you, receipts, year-end, recurring changes/proposals) NEVER
//     consults the marketing suppression list; marketing mail always does.
//     The raw suppression probe (getSuppressionReason) may be called ONLY by
//     the policy layer — pinned by source scan, so a new send site cannot
//     quietly consult the wrong list.
//  2. `dunning_sent` (and its class) is logged ONLY downstream of an actual
//     successful delivery. A provider failure logs nothing as "sent".
//
// Donor flags (deceased / do_not_contact — BUILD-58 Part 2's P0) plug into
// the same policy: deceased blocks ALL outbound mail; do_not_contact blocks
// marketing only.
//
// Verify-first: committed RED against the pre-BUILD-58 server.

const { ok, summary, aMinuteLater, api: helperApi, q, closeDb, BASE, SINK_PORT, login, waitFor } = require("./helpers");
// SEND-GATE-1: the people this suite mails are people the org turned
// automatic email on for (every person starts off). It tests the other rules.
const api = async (...a) => {
  const r = await helperApi(...a);
  if (a[0] === "POST" && a[1] === "/donors" && r.body && r.body.id) await q("UPDATE donors SET auto_email = true WHERE id = $1", [r.body.id]); await require("./helpers").mailTypesOnForDonor(r.body.id);
  // DEFINE-1: All donors is who has given; each person here stands for a donor, so each has imported history.
  if (a[0] === "POST" && a[1] === "/donors" && r.body && r.body.id) await require("./lib/hasGiven").hasGiven(r.body.id);
  return r;
};

const crypto = require("crypto");
const http = require("http");
const fs = require("fs");
const path = require("path");
const { readSource } = require("../scripts/lib/readSource");

const uniq = () => Math.random().toString(36).slice(2, 8);
const { testNow, civilDay, dayOffset } = require("./clock");
const today = () => civilDay();

// Capture sink on :5602 (the server's RESEND_BASE_URL). `mode` can be flipped
// to "fail" so the provider rejects — the log-honesty leg.
function startSink(port = SINK_PORT) {
  const state = { captured: [], mode: "ok", attempts: 0 };
  const srv = http.createServer((req, res) => {
    state.attempts++;
    let b = ""; req.on("data", c => b += c);
    req.on("end", () => {
      let parsed = {}; try { parsed = JSON.parse(b); } catch {}
      res.setHeader("Content-Type", "application/json");
      if (state.mode === "fail") { res.statusCode = 500; res.end(JSON.stringify({ error: "provider_down" })); return; }
      // FIX-48: Resend's own shape for a message it will never take.
      if (state.mode === "refuse") { res.statusCode = 422; res.end(JSON.stringify({ statusCode: 422, name: "validation_error", message: "Invalid `to` field: the address is not deliverable" })); return; }
      state.captured.push(parsed);
      res.end(JSON.stringify({ id: "sunk_" + state.captured.length }));
    });
  });
  return new Promise(resolve => {
    srv.on("error", e => { console.error("sink bind failed:", e.message); resolve(null); });
    srv.listen(port, () => resolve({ srv, state }));
  });
}
const settle = (ms = 700) => new Promise(r => setTimeout(r, ms));

(async () => {
  console.log("mail-suppression (BUILD-58 W-4)");
  const sink = await startSink();
  if (!sink) { console.error(`could not bind :${SINK_PORT} — another sink running?`); process.exit(1); }
  const { state } = sink;
  const to = addr => state.captured.filter(m => (Array.isArray(m.to) ? m.to : [m.to]).includes(addr));

  // ── fixture: org + suppressed donor with an at-risk recurring gift ───────
  const email = `b58w4-admin-${uniq()}@test.local`;
  const reg = await fetch(BASE + "/auth/register-org", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ orgName: "W4 Mailworks " + uniq(), userName: "W4 Admin", email, password: "loadtest1234" }),
  }).then(r => r.json());
  const tok = reg.token, orgId = reg.org.id;
  // Mail is opt-in per org, by a super-admin (2026-09-24): a new org starts
  // OFF. This suite is about what a mail-ON org does, so it opts in first,
  // standing in for POST /admin/orgs/:id/email-switch.
  // MAIL-1: and it has onboarded (its donor file is in), or nothing sends.
  // FIX-53: both switches, as the console toggle would leave them.
  await q("UPDATE orgs SET emails_enabled=true, staff_mail_enabled=true, onboarded_at=NOW(), onboarded_via='test' WHERE id=$1", [orgId]);
  // MAIL-1 §9's org: mail switched ON by a super-admin, but NO donor file yet.
  const m1Admin = `mail1-admin-${uniq()}@test.local`;
  const m1 = await fetch(BASE + "/auth/register-org", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ orgName: "MAIL-1 Not Yet " + uniq(), userName: "M1 Admin", email: m1Admin, password: "loadtest1234" }),
  }).then(r => r.json());
  const m1Tok = m1.token, m1Org = m1.org.id;
  await q(`UPDATE orgs SET emails_enabled=true, staff_mail_enabled=true, receipts_enabled=true, legal_name='MAIL-1 Org, Inc.', ein='12-3456789',
           receipt_address='1 Test Way, Testville, TS 00000' WHERE id=$1`, [m1Org]);
  // STAFF-MAIL-1: Week in Review is a switch the person turns on. §9 and §11
  // are about the org's gate, so its admin has turned it on.
  await api("PUT", "/me/notification-prefs", m1Tok, { weekInReview: true });
  // §9's demo org: every switch on and even stamped onboarded. It still sends only sign-in mail.
  const demoAdmin = `mail1-demo-${uniq()}@test.local`;
  const dm = await fetch(BASE + "/auth/register-org", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ orgName: "MAIL-1 Demo " + uniq(), userName: "Demo Admin", email: demoAdmin, password: "loadtest1234", provisioned: true }),
  }).then(r => r.json());
  const dmTok = dm.token, dmOrg = dm.org.id;
  await q("UPDATE orgs SET emails_enabled=true, staff_mail_enabled=true, onboarded_at=NOW() WHERE id=$1", [dmOrg]);
  // …and waits out the 5s mail-gate cache the signup's own gate check filled
  // (the real switch route clears it; SQL can't).
  await new Promise(r => setTimeout(r, 5100));
  await api("POST", "/onboarding/complete", tok, {});

  const donorEmail = `wren-w4-${uniq()}@test.local`;
  const dRes = await api("POST", "/donors", tok, { name: "Wren Suppressed", email: donorEmail });
  const donorId = dRes.body.id;
  // The donor unsubscribed from a campaign once — on the MARKETING list.
  await q("INSERT INTO email_suppressions (id, org_id, email, reason, source) VALUES ($1,$2,$3,'unsubscribe','campaign')",
    ["sup_" + uniq(), orgId, donorEmail]);
  // …and has a recurring gift with a failed card.
  const subId = "sub_w4_" + uniq();
  await q(`INSERT INTO recurring_subscriptions (id, org_id, donor_id, stripe_subscription_id, amount, "interval", status, failure_count, first_failed_at, last_failed_at, dunning_step, next_dunning_at)
           VALUES ($1,$2,$3,$4,20,'month','past_due',1,NOW(),NOW(),0,NOW())`,
    ["rs_" + uniq(), orgId, donorId, subId]);

  // ── §1 the policy is the ONE decision point (source) ─────────────────────
  console.log("\n§1 one suppressibility decision point, typed");
  const src = readSource("server.js");
  ok("DONOR_MAIL_POLICY classification table exists", /DONOR_MAIL_POLICY\s*=/.test(src), null);
  {
    // Raw suppression probe callable ONLY from the policy layer: definition +
    // exactly one call inside the policy decision function.
    const calls = [...src.matchAll(/getSuppressionReason\s*\(/g)].length;
    ok("getSuppressionReason has exactly 2 occurrences (definition + the policy layer)", calls === 2, { calls });
    // Every classified kind is transactional or marketing — no third state.
    const tableMatch = src.match(/DONOR_MAIL_POLICY\s*=\s*{([\s\S]*?)}/);
    const classes = tableMatch ? [...tableMatch[1].matchAll(/"(transactional|marketing)"/g)].length : 0;
    const kinds = tableMatch ? tableMatch[1].split("\n").filter(l => /:\s*"/.test(l)).length : 0;
    ok("every kind in the policy table is transactional|marketing", kinds > 0 && classes === kinds, { kinds, classes });
    for (const kind of ["dunning", "recovered_thankyou", "receipt", "year_end", "recurring_change", "campaign", "sequence", "workflow"])
      ok(`policy classifies "${kind}"`, tableMatch && new RegExp(`${kind}\\s*:`).test(tableMatch[1]), null);
  }

  // ── §2 dunning is TRANSACTIONAL — the suppression list cannot block it ───
  console.log("\n§2 dunning delivers to a marketing-suppressed donor");
  {
    state.captured.length = 0;
    const r = await api("POST", `/recurring/${donorId}/resend`, tok, {});
    ok("manual dunning resend returns 200 for a suppressed donor", r.status === 200, r.body);
    await settle();
    ok("the recovery email was DELIVERED despite the marketing suppression", to(donorEmail).length === 1, { delivered: to(donorEmail).length });
    const events = await q("SELECT type FROM payment_recovery_events WHERE org_id=$1 AND donor_id=$2 AND type='dunning_sent'", [orgId, donorId]);
    ok("dunning_sent logged — and this time it is TRUE", events.length === 1, { events: events.length });
  }

  // ── §3 the log never lies: provider failure ≠ dunning_sent ──────────────
  console.log("\n§3 a failed delivery is never logged as sent");
  {
    state.mode = "fail"; await aMinuteLater(orgId);
    const before = await q("SELECT COUNT(*)::int AS n FROM payment_recovery_events WHERE org_id=$1 AND type='dunning_sent'", [orgId]);
    const r = await api("POST", `/recurring/${donorId}/resend`, tok, {});
    await settle();
    const after = await q("SELECT COUNT(*)::int AS n FROM payment_recovery_events WHERE org_id=$1 AND type='dunning_sent'", [orgId]);
    ok("provider rejected → NO new dunning_sent row", after[0].n === before[0].n, { before: before[0].n, after: after[0].n, resp: r.body });
    ok("the route does not claim sent:true on a failed delivery", r.body?.sent !== true, r.body);
    state.mode = "ok";
  }

  // ── §4 donor flags ride the same policy ──────────────────────────────────
  console.log("\n§4 deceased blocks everything; do_not_contact blocks marketing only");
  {
    // do_not_contact: transactional still delivers
    const upd = await api("PUT", `/donors/${donorId}`, tok, { name: "Wren Suppressed", email: donorEmail, doNotContact: true });
    ok("PUT /donors/:id accepts doNotContact", upd.status === 200, upd.body);
    // to_jsonb so a pre-fix schema (no column yet) FAILS instead of crashing
    const flags = await q("SELECT to_jsonb(d) AS j FROM donors d WHERE id=$1", [donorId]);
    ok("do_not_contact stored on the donor row", flags[0]?.j?.do_not_contact === true, { do_not_contact: flags[0]?.j?.do_not_contact });
    state.captured.length = 0; await aMinuteLater(orgId);
    await api("POST", `/recurring/${donorId}/resend`, tok, {});
    await settle();
    ok("do-not-contact donor STILL gets the card-failure email (service mail)", to(donorEmail).length === 1, { delivered: to(donorEmail).length });

    // deceased: nothing goes out, and the route says why
    const upd2 = await api("PUT", `/donors/${donorId}`, tok, { name: "Wren Suppressed", email: donorEmail, deceased: true });
    ok("PUT /donors/:id accepts deceased", upd2.status === 200, upd2.body);
    state.captured.length = 0; await aMinuteLater(orgId);
    const r2 = await api("POST", `/recurring/${donorId}/resend`, tok, {});
    ok("resend to a deceased donor is refused", r2.status === 400, r2.body);
    await settle();
    ok("no email left for the deceased donor", to(donorEmail).length === 0, { delivered: to(donorEmail).length });
    await api("PUT", `/donors/${donorId}`, tok, { name: "Wren Suppressed", email: donorEmail, deceased: false });
  }

  // ── §5 marketing mail stays suppressed (both lists) ──────────────────────
  console.log("\n§5 campaigns still honor the suppression list AND the flags");
  // BUILD-94 Part 4 — NO ADDRESS, NO SEND. A campaign now refuses to go out
  // without the org's mailing address on file, so this fixture has to have one
  // before it can test anything about WHO a campaign reaches. (§6 sets the
  // same field further down for receipts; this pulls it earlier rather than
  // duplicating it.)
  await q(`UPDATE orgs SET receipt_address='1 Test Way, Testville, TS 00000' WHERE id=$1`, [orgId]);
  {
    // A clean donor + a DNC donor + the suppressed donor, one campaign to all.
    const cleanEmail = `clean-w4-${uniq()}@test.local`;
    await api("POST", "/donors", tok, { name: "Clean Reachable", email: cleanEmail });
    const dncEmail = `dnc-w4-${uniq()}@test.local`;
    const dnc = await api("POST", "/donors", tok, { name: "Dnc Donor", email: dncEmail });
    await api("PUT", `/donors/${dnc.body.id}`, tok, { name: "Dnc Donor", email: dncEmail, doNotContact: true });
    const deadEmail = `dead-w4-${uniq()}@test.local`;
    const dead = await api("POST", "/donors", tok, { name: "Deceased Donor", email: deadEmail });
    await api("PUT", `/donors/${dead.body.id}`, tok, { name: "Deceased Donor", email: deadEmail, deceased: true });

    const camp = await api("POST", "/campaigns", tok, { name: "W4 Blast " + uniq(), subject: "Hello", body: "Hi {{donor_name}}", audience: "all" });
    const campId = camp.body?.id || camp.body?.campaign?.id;
    ok("campaign created", !!campId, camp.body);
    // FIX-26: THE SHOWN COUNT IS THE SEND. The builder shows the server's
    // segment-preview count and nothing else; it must equal the messages this
    // send creates, and everyone it leaves out must carry a reason.
    const [campRow] = await q("SELECT segment FROM campaigns WHERE id=$1", [campId]);
    const pv = await api("POST", "/campaigns/segment-preview", tok, { segment: JSON.parse(campRow.segment || "{}") });
    ok("FIX-26 segment-preview answers", pv.status === 200 && typeof pv.body?.count === "number", pv.body);
    const reasons = new Map((pv.body?.leftOut || []).map(g => [g.reason, g]));
    const leftOutIds = new Set((pv.body?.leftOut || []).flatMap(g => g.people.map(p => p.id)));
    ok("FIX-26 the deceased and do-not-contact donors are left out, by name of reason",
      reasons.has("deceased") && reasons.has("do_not_contact") && leftOutIds.has(dead.body.id) && leftOutIds.has(dnc.body.id),
      pv.body?.leftOut);
    ok("FIX-26 the suppression-list donor is left out", leftOutIds.has(donorId), pv.body?.leftOut);
    ok("FIX-26 left out adds up", pv.body?.leftOutCount === (pv.body?.leftOut || []).reduce((n, g) => n + g.count, 0), pv.body);
    state.captured.length = 0;
    const send = await api("POST", `/campaigns/${campId}/send`, tok, {});
    ok("campaign send queued", send.status === 200, send.body);
    await settle(1500);
    {
      const made = await q("SELECT COUNT(*)::int AS n FROM campaign_recipients WHERE campaign_id=$1 AND (failure_reason IS NULL OR failure_reason NOT LIKE 'suppressed:%')", [campId]);
      ok("FIX-26 the shown count equals the messages the send created", pv.body?.count === made[0].n && made[0].n === state.captured.length,
        { shown: pv.body?.count, created: made[0].n, sink: state.captured.length });
      ok("FIX-26 the send answers with the same count", send.body?.recipientCount === pv.body?.count, { send: send.body, shown: pv.body?.count });
    }
    ok("clean donor received the campaign", to(cleanEmail).length === 1, { delivered: to(cleanEmail).length });
    // FIX-46: "Hi {{donor_name}}" greets by first name (shared/greeting.js);
    // it used to send "Hi Clean Reachable".
    const cleanHtml = String((to(cleanEmail)[0] || {}).html || "");
    ok("FIX-46 the campaign's greeting is the first name, not the full name", /Hi Clean\b/.test(cleanHtml) && !/Hi Clean Reachable/.test(cleanHtml), cleanHtml.slice(0, 300));
    ok("suppressed donor did NOT receive the campaign", to(donorEmail).length === 0, { delivered: to(donorEmail).length });
    ok("do-not-contact donor did NOT receive the campaign", to(dncEmail).length === 0, { delivered: to(dncEmail).length });
    ok("deceased donor did NOT receive the campaign", to(deadEmail).length === 0, { delivered: to(deadEmail).length });
    // WHY-1 Part 8 — a partial send says so: it is "sent", it counts only the
    // one the provider took, and the rows that did not go keep their reasons.
    const [cr] = await q("SELECT status, recipient_count FROM campaigns WHERE id=$1", [campId]);
    const fails = await q("SELECT COUNT(*)::int AS n FROM campaign_recipients WHERE campaign_id=$1 AND failure_reason IS NOT NULL", [campId]);
    ok("§8a a partial send is sent, counting only what the provider accepted", cr.status === "sent" && cr.recipient_count === 1 && fails[0].n >= 1, { cr, fails: fails[0] });
  }

  // ── §6 receipts are transactional too ────────────────────────────────────
  console.log("\n§6 a receipt reaches a marketing-suppressed donor");
  {
    await q(`UPDATE orgs SET receipts_enabled=true, legal_name='W4 Mailworks, Inc.', ein='12-3456789', receipt_address='1 Test Way, Testville, TS 00000' WHERE id=$1`, [orgId]);
    const gift = await api("POST", `/donors/${donorId}/gifts`, tok, { amount: 300, date: today(), idempotencyKey: crypto.randomUUID() });
    const giftId = gift.body?.gift?.id;
    state.captured.length = 0;
    const rc = await api("POST", `/gifts/${giftId}/receipt`, tok, {});
    ok("receipt issued for the suppressed donor", rc.status === 200 || rc.status === 201, rc.body);
    await settle();
    ok("receipt email DELIVERED despite marketing suppression", to(donorEmail).length === 1, { delivered: to(donorEmail).length });
    const rrow = await q("SELECT sent_to FROM receipts WHERE org_id=$1 AND gift_id=$2", [orgId, giftId]);
    ok("receipt row records the real delivery (sent_to set)", rrow[0]?.sent_to === donorEmail, rrow[0]);
  }

  // ── §7 volunteer mail rides the same decision (FIX-14 Part 4) ────────────
  // A volunteer is a row in donors, so a bounced or deceased volunteer gets
  // no shift reminder and no page link, while a clean one gets both. Reads
  // through the real sweep and the real route, captured in the local sink.
  console.log("\n§7 volunteer reminders and page links skip bounced and deceased people");
  {
    const CLEAN = "jonathan@stewardapp.dev";
    const bouncedEmail = `vol-bounced-${uniq()}@example.com`;
    const deadEmail = `vol-dead-${uniq()}@example.com`;
    const mk = async (name, em) => (await api("POST", "/donors", tok, { name, email: em })).body.id;
    const cleanId = await mk("Clean Volunteer", CLEAN);
    const bouncedId = await mk("Bounced Volunteer", bouncedEmail);
    const deadId = await mk("Deceased Volunteer", deadEmail);
    // Bounced: the global deliverability row the Resend webhook writes.
    await q("INSERT INTO email_suppressions (id, org_id, email, reason, source) VALUES ($1,NULL,$2,'bounced','resend_webhook')",
      ["sup_" + uniq(), bouncedEmail]);
    await api("PUT", `/donors/${deadId}`, tok, { name: "Deceased Volunteer", email: deadEmail, deceased: true });
    await q("UPDATE orgs SET volunteer_reminders_enabled=true WHERE id=$1", [orgId]);
    // "Tomorrow" is in the org's timezone; one of UTC today..today+2 is it,
    // so each person is confirmed on all three and exactly one is due.
    const oppId = "vo_" + uniq();
    await q(`INSERT INTO volunteer_opportunities (id, org_id, name, slug, created_by, created_by_name)
             VALUES ($1,$2,'Pantry Shift',$3,'system:test','Test')`, [oppId, orgId, "pantry-" + uniq()]);
    for (let k = 0; k < 3; k++) {
      const date = dayOffset(k);
      const slotId = "vs_" + uniq();
      await q(`INSERT INTO volunteer_slots (id, org_id, opportunity_id, date, start_time, end_time, created_by, created_by_name)
               VALUES ($1,$2,$3,$4,'09:00','12:00','system:test','Test')`, [slotId, orgId, oppId, date]);
      for (const pid of [cleanId, bouncedId, deadId])
        await q(`INSERT INTO volunteer_signups (id, org_id, slot_id, person_id, status, created_by, created_by_name)
                 VALUES ($1,$2,$3,$4,'confirmed','system:test','Test')`, ["su_" + uniq(), orgId, slotId, pid]);
    }
    state.captured.length = 0;
    // PARITY-3: the sweep DRAFTS (it sends nothing), and a person presses
    // Send. The suppression rules apply at that press, to every draft.
    const run = await api("POST", "/volunteer-hub/run-reminders", tok, {});
    ok("the reminder sweep runs", run.status === 200, run.body);
    await settle();
    ok("…and sends nothing by itself", to(CLEAN).length === 0 && to(bouncedEmail).length === 0 && to(deadEmail).length === 0,
      { clean: to(CLEAN).length });
    const sendAll = async () => {
      const d = await api("GET", "/volunteer-hub/drafts?kind=volunteer_reminder", tok);
      const ids = ((d.body && d.body.drafts) || []).map(x => x.id);
      // SENDS-2: more than one person goes through a send plan she is shown first.
      const plan = await api("POST", "/send-plans", tok, { kind: "volunteer", ids });
      return api("POST", `/send-plans/${plan.body && plan.body.planId}/commit`, tok, {});
    };
    const pressed = await sendAll();
    ok("staff press Send on the reminder drafts", pressed.status === 200, pressed.body);
    await settle();
    ok("the clean volunteer got exactly one shift reminder", to(CLEAN).length === 1, { delivered: to(CLEAN).length });
    ok("the bounced volunteer got NO shift reminder", to(bouncedEmail).length === 0, { delivered: to(bouncedEmail).length });
    ok("the deceased volunteer got NO shift reminder", to(deadEmail).length === 0, { delivered: to(deadEmail).length });

    state.captured.length = 0;
    const lb = await api("POST", "/volunteer-hub/magic-link", tok, { personId: bouncedId, send: true });
    ok("the page link to a bounced volunteer is not emailed, and says so", lb.status === 200 && lb.body.sent === false && /bounced/.test(lb.body.message || ""), lb.body);
    const lc = await api("POST", "/volunteer-hub/magic-link", tok, { personId: cleanId, send: true });
    ok("the page link to a clean volunteer is emailed", lc.status === 200 && lc.body.sent === true, lc.body);
    await settle();
    ok("…and only the clean one reached the sink", to(CLEAN).length === 1 && to(bouncedEmail).length === 0,
      { clean: to(CLEAN).length, bounced: to(bouncedEmail).length });

    // WHY-1 Part 8 (c) — a refused reminder is NOT sent: the claim is released,
    // the reason kept, and the next run inside a day does not try again.
    const lateEmail = `vol-late-${uniq()}@example.com`;
    const lateId = await mk("Late Volunteer", lateEmail);
    const lateSlots = await q(`SELECT DISTINCT slot_id FROM volunteer_signups WHERE org_id=$1 AND person_id=$2`, [orgId, cleanId]);
    for (const { slot_id } of lateSlots)
      await q(`INSERT INTO volunteer_signups (id, org_id, slot_id, person_id, status, created_by, created_by_name)
               VALUES ($1,$2,$3,$4,'confirmed','system:test','Test')`, ["su_" + uniq(), orgId, slot_id, lateId]);
    state.mode = "fail";
    await api("POST", "/volunteer-hub/run-reminders", tok, {});
    await sendAll();
    await settle();
    const lateRows = await q(`SELECT status, send_error FROM milestone_drafts WHERE org_id=$1 AND donor_id=$2 AND source='volunteer_reminder'`, [orgId, lateId]);
    ok("§8c a refused reminder is not marked sent, and keeps its reason", lateRows.length === 1 && lateRows[0].status === "failed" && !!lateRows[0].send_error, lateRows);
    const before = state.attempts;
    await api("POST", "/volunteer-hub/run-reminders", tok, {});
    await sendAll();
    await settle();
    ok("§8c the next run and the next press do not try it again (no storm)", state.attempts === before, { before, after: state.attempts });
    state.mode = "ok";
    await q("UPDATE orgs SET volunteer_reminders_enabled=false WHERE id=$1", [orgId]);
  }

  // ── §8 HONEST "SENT" (WHY-1 Part 8) ──────────────────────────────────────
  console.log("\n§8 a campaign nobody received is Failed; a refused onboarding email waits a day");
  {
    // (a) every recipient refused by the provider: Failed, never Sent.
    const lone = `lone-w4-${uniq()}@test.local`;
    await api("POST", "/donors", tok, { name: "Lone Reader", email: lone });
    const camp = await api("POST", "/campaigns", tok, { name: "W4 All Fail " + uniq(), subject: "Hello", body: "Hi", audience: "all" });
    const campId = camp.body?.id || camp.body?.campaign?.id;
    state.mode = "fail";
    await api("POST", `/campaigns/${campId}/send`, tok, {});
    // FIX-201: an email with no clear answer is asked for twice more, with its own key, before the campaign says how it ended.
    for (let i = 0; i < 120 && (await q("SELECT status FROM campaigns WHERE id=$1", [campId]))[0].status === "sending"; i++) await settle(500);
    state.mode = "ok";
    const [c] = await q("SELECT status, recipient_count FROM campaigns WHERE id=$1", [campId]);
    ok("§8a a campaign where every recipient failed is Failed, with nobody counted", c.status === "failed" && c.recipient_count === 0, c);

    // (b) MAIL-1: an onboarding enrolment left over from before is STOPPED by
    // the engine and sends nothing, provider up or down (this replaces WHY-1's
    // "retried a day later": the onboarding sequence is off for good).
    const seqId = "seq_w4_" + uniq(), enrId = "se_w4_" + uniq();
    await q(`INSERT INTO sequences (id, org_id, name, trigger, status, created_by, created_by_name) VALUES ($1,$2,'Onboarding','onboarding','active','system:test','Test')`, [seqId, orgId]);
    await q(`INSERT INTO sequence_steps (id, sequence_id, step_order, delay_days, subject, body) VALUES ($1,$2,0,0,'Welcome','Hi {{first_name}}'), ($3,$2,1,2,'Next','Hi')`,
      ["ss_w4a_" + uniq(), seqId, "ss_w4b_" + uniq()]);
    const [u] = await q("SELECT id FROM users WHERE org_id=$1 LIMIT 1", [orgId]);
    await q(`INSERT INTO sequence_enrollments (id, sequence_id, org_id, donor_id, current_step, status, next_send_at) VALUES ($1,$2,$3,$4,0,'active',NOW() - INTERVAL '1 minute')`,
      [enrId, seqId, orgId, u.id]);
    state.captured.length = 0;
    const att0 = state.attempts;
    await api("POST", "/sequences/process", tok, {});
    const [e1] = await q("SELECT current_step, status, last_error FROM sequence_enrollments WHERE id=$1", [enrId]);
    ok("§8b a leftover onboarding enrolment is stopped, with its reason", e1.status === "stopped" && /off for good/.test(e1.last_error || ""), e1);
    ok("§8b …and nothing reached the provider", state.attempts === att0, { attempts: state.attempts - att0 });
    await q("UPDATE sequence_enrollments SET status='completed' WHERE id=$1", [enrId]);
  }

  // ── §9 MAIL-1 · NOTHING UNTIL THE DONOR FILE IS IN ───────────────────────
  // An org whose mail a super-admin switched ON but which has imported no
  // donor file: no digest, no Week in Review, no onboarding mail, no donor
  // mail, and still a password reset. One real donor imported, and the digest,
  // a receipt and a campaign go (the unsubscribed donor still does not).
  // A demo org sends nothing but sign-in mail, whatever its switches say.
  // Proven able to fail: with the `not_onboarded` arm removed from
  // mailPolicy.orgMailDecision, §9a's digest and campaign assertions go red.
  console.log("\n§9 MAIL-1: nothing until the donor file is in");
  {
    const sentTo = addr => to(addr).length;
    const monday = (() => { const d = new Date(civilDay() + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.toISOString().slice(0, 10); })();
    const keep = `m1-keep-${uniq()}@test.local`, gone = `m1-gone-${uniq()}@test.local`;
    const dKeep = (await api("POST", "/donors", m1Tok, { name: "Kit Keeps", email: keep })).body.id;
    await api("POST", "/donors", m1Tok, { name: "Gil Gone", email: gone });
    await q("INSERT INTO email_suppressions (id, org_id, email, reason, source) VALUES ($1,$2,$3,'unsubscribe','campaign')", ["sup_" + uniq(), m1Org, gone]);
    const gift = await api("POST", `/donors/${dKeep}/gifts`, m1Tok, { amount: 50, date: today(), idempotencyKey: crypto.randomUUID() });
    const giftId = gift.body?.gift?.id;
    await settle(1500);
    state.captured.length = 0;

    // §9a before onboarding
    const [pre] = await q("SELECT onboarded_at FROM orgs WHERE id=$1", [m1Org]);
    ok("§9a an org with no import is not onboarded", pre.onboarded_at === null, pre);
    const dg = await api("POST", "/digests/run", m1Tok, { type: "weekly", weekStart: monday });
    ok("§9a the digest is refused, by name", dg.body?.weekly?.gated === "not_onboarded" || dg.body?.gated === "not_onboarded", dg.body);
    const camp0 = await api("POST", "/campaigns", m1Tok, { name: "M1 Early " + uniq(), subject: "Early", body: "Hi", audience: "all" });
    await api("POST", `/campaigns/${camp0.body?.id || camp0.body?.campaign?.id}/send`, m1Tok, {});
    await settle(2000);
    const seq = await q("SELECT COUNT(*)::int c FROM sequences WHERE org_id=$1 AND trigger='onboarding'", [m1Org]);
    ok("§9a no onboarding sequence exists for the new org", seq[0].c === 0, seq[0]);
    ok("§9a zero digests and zero Week in Review reached its admin", sentTo(m1Admin) === 0, { n: sentTo(m1Admin) });
    ok("§9a zero campaign mail reached its donors", sentTo(keep) === 0 && sentTo(gone) === 0, { keep: sentTo(keep), gone: sentTo(gone) });
    const fp = await fetch(BASE + "/auth/forgot-password", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: m1Admin }) });
    await settle();
    const hubPre = await api("GET", "/communications/hub", m1Tok);
    ok("§9a Communications says one sentence: email turns on once the donor file is in",
      hubPre.body?.mail?.sends === false && hubPre.body.mail.sentence === "Email turns on once your donor file is in.", hubPre.body?.mail);
    ok("§9a …and a password reset still goes", fp.status < 300 && sentTo(m1Admin) === 1, { s: fp.status, n: sentTo(m1Admin) });

    // §9b one real donor imported -> onboarded
    const runId = "imp_m1" + testNow().toString(36);
    const real = `m1-real-${uniq()}@test.local`;
    const im = await api("POST", "/donors/import-combined", m1Tok, { donors: [{ name: "Ivy Imported", email: real }], gifts: [], importId: runId });
    const rec = await api("POST", "/imports", m1Tok, { id: runId, name: "donors.csv", sourceFilename: "donors.csv", shape: "donors", donorsCreated: 1, rowsIn: 1 });
    const [post] = await q("SELECT onboarded_at, onboarded_via FROM orgs WHERE id=$1", [m1Org]);
    ok("§9b an import of one real donor onboards the org, dated", im.status < 300 && rec.status < 300 && !!post.onboarded_at && post.onboarded_via === "import:" + runId,
      { im: im.status, rec: rec.status, post });
    await settle(5200);   // the 5s org-gate cache
    state.captured.length = 0;
    const dg2 = await api("POST", "/digests/run", m1Tok, { type: "weekly", weekStart: monday });
    await settle();
    ok("§9b the digest now reaches the admin", !dg2.body?.weekly?.gated && sentTo(m1Admin) >= 1, { b: dg2.body, n: sentTo(m1Admin) });
    const hubPost = await api("GET", "/communications/hub", m1Tok);
    ok("§9b once onboarded, Communications shows the From address and no email-off sentence",
      hubPost.body?.mail?.sends === true && !!hubPost.body.mail.from && !/turns on|switched off/.test(hubPost.body.mail.sentence || ""), hubPost.body?.mail);
    const rc = await api("POST", `/gifts/${giftId}/receipt`, m1Tok, {});
    await settle();
    ok("§9b a receipt is sent", rc.status < 300 && sentTo(keep) === 1, { s: rc.status, b: rc.body, n: sentTo(keep) });
    state.captured.length = 0;
    const camp = await api("POST", "/campaigns", m1Tok, { name: "M1 After " + uniq(), subject: "After", body: "Hi", audience: "all" });
    await api("POST", `/campaigns/${camp.body?.id || camp.body?.campaign?.id}/send`, m1Tok, {});
    await settle(2500);
    // SEND-GATE-1: the imported person's automatic emails are off (an import never turns them on), so the campaign skips them too.
    ok("§9b a campaign to 3 donors (1 unsubscribed, 1 just imported) sends 1", sentTo(keep) === 1 && sentTo(real) === 0 && sentTo(gone) === 0,
      { keep: sentTo(keep), real: sentTo(real), gone: sentTo(gone) });
    ok("§9 the onboarding sequence sent nothing, in any case", !state.captured.some(m => /great decision for your mission/i.test(m.subject || "")), null);

    // §9c a demo org: switches on, stamped onboarded, still only sign-in mail
    state.captured.length = 0;
    const dd = `m1-demo-donor-${uniq()}@test.local`;
    await api("POST", "/donors", dmTok, { name: "Dee Demo", email: dd });
    const dcamp = await api("POST", "/campaigns", dmTok, { name: "Demo " + uniq(), subject: "Demo", body: "Hi", audience: "all" });
    await api("POST", `/campaigns/${dcamp.body?.id || dcamp.body?.campaign?.id}/send`, dmTok, {});
    await api("POST", "/digests/run", dmTok, { type: "weekly", weekStart: monday });
    await settle(2000);
    ok("§9c a demo org sends no donor mail and no digest", sentTo(dd) === 0 && sentTo(demoAdmin) === 0, { donor: sentTo(dd), admin: sentTo(demoAdmin) });
    await fetch(BASE + "/auth/forgot-password", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: demoAdmin }) });
    await settle();
    ok("§9c …but its login still gets a password reset", sentTo(demoAdmin) === 1, { n: sentTo(demoAdmin) });
    await require("./lib/demoOrgMail").demoOrgMail({ ok, api, q, BASE, uniq, settle, state, sentTo, dmTok, dmOrg });
  }

  // ── §10 FIX-48 · A REFUSED PLEDGE REMINDER IS FAILED ONCE, NEVER RETRIED ──
  // A reminder Resend refused never advanced its step, so the hourly sweep
  // sent it again every hour, forever. Now one refusal marks it failed with
  // its reason, the send log shows it, and the next sweep does not try it. A
  // hard-bounced address is never tried at all. An outage still retries, a
  // day later. Red on main: the second sweep reaches the provider again and
  // the pledge stays due.
  console.log("\n§10 FIX-48: a refused pledge reminder is failed once and never retried");
  {
    const pledgeOf = async id => (await q("SELECT to_jsonb(p) AS j FROM pledges p WHERE id=$1", [id]))[0].j;
    const mkPledge = async (donorId) => {
      const id = "pl_f48_" + uniq();
      await q(`INSERT INTO pledges (id,org_id,donor_id,amount,due_date,status,first_overdue_at,next_reminder_at,created_at)
               VALUES ($1,$2,$3,250,'2026-01-15','open',NOW() - INTERVAL '2 days',NOW() - INTERVAL '1 minute',NOW() - INTERVAL '40 days')`, [id, m1Org, donorId]);
      return id;
    };
    const sweep = () => api("POST", "/pledges/process-reminders", m1Tok, {});
    // The sweep is global: only THIS run's pledges may be due (an earlier
    // run's §10 fixtures in their own orgs would count as attempts here).
    await q("UPDATE pledges SET next_reminder_at=NULL WHERE org_id=$1 OR id LIKE 'pl_f48_%'", [m1Org]);

    // §10a Resend refuses (422)
    const rEmail = `f48-refused-${uniq()}@test.local`;
    const rDonor = (await api("POST", "/donors", m1Tok, { name: "Rae Refused", email: rEmail })).body.id;
    const rPledge = await mkPledge(rDonor);
    state.mode = "refuse";
    const att0 = state.attempts;
    await sweep();
    const att1 = state.attempts;
    const p1 = await pledgeOf(rPledge);
    ok("§10a the sweep tried the reminder once", att1 - att0 === 1, { tries: att1 - att0 });
    ok("§10a …and marked it failed with Resend's reason, never due again",
      !!p1.reminder_failed_at && /not deliverable/.test(p1.reminder_error || "") && p1.next_reminder_at === null && p1.reminder_step === 0, p1);
    const logged = await q(`SELECT status, error FROM email_log WHERE org_id=$1 AND status='failed' AND error LIKE '%not deliverable%'`, [m1Org]);
    ok("§10a the send log shows it as failed, with the reason", logged.length === 1, logged);
    await sweep(); await sweep();
    ok("§10a the next sweeps do not try it again", state.attempts === att1, { more: state.attempts - att1 });

    // §10b a hard bounce is never sent at all
    state.mode = "ok";
    const bEmail = `f48-bounced-${uniq()}@test.local`;
    const bDonor = (await api("POST", "/donors", m1Tok, { name: "Bo Bounced", email: bEmail })).body.id;
    await q("UPDATE donors SET email_unreachable=true WHERE id=$1", [bDonor]);
    const bPledge = await mkPledge(bDonor);
    const att2 = state.attempts;
    await sweep();
    const p2 = await pledgeOf(bPledge);
    ok("§10b a hard-bounced address: failed with its reason, nothing reached the provider",
      state.attempts === att2 && !!p2.reminder_failed_at && p2.reminder_error === "bounced" && p2.next_reminder_at === null, { tries: state.attempts - att2, p2 });
    const bLog = await q(`SELECT status FROM email_log WHERE org_id=$1 AND status='failed' AND error LIKE '%bounced%'`, [m1Org]);
    ok("§10b …and the send log says so", bLog.length === 1, bLog);
    await sweep();
    ok("§10b …and it is never tried again", state.attempts === att2, { tries: state.attempts - att2 });

    // §10c an outage is not a refusal: it waits a day and is tried again
    state.mode = "fail";
    const oEmail = `f48-outage-${uniq()}@test.local`;
    const oDonor = (await api("POST", "/donors", m1Tok, { name: "Oz Outage", email: oEmail })).body.id;
    const oPledge = await mkPledge(oDonor);
    await sweep();
    const p3 = await pledgeOf(oPledge);
    const [{ later }] = await q("SELECT next_reminder_at > NOW() + INTERVAL '20 hours' AS later FROM pledges WHERE id=$1", [oPledge]);
    ok("§10c an outage is not marked failed and is tried again a day later, not next hour",
      !p3.reminder_failed_at && later === true, p3);
    state.mode = "ok";
  }

  // ── §11 FIX-48 · STAFF, DONOR AND BILLING MAIL, EACH ITS OWN SWITCH ───────
  // Super-admin, per org, audit-logged. Staff mail off: Steward sends the
  // org's team nothing automatic, while the org's own donor mail still goes and
  // sign-in mail always does. Red on main: the route does not exist (404) and
  // the digest still reaches the admin.
  console.log("\n§11 FIX-48: the three mail switches");
  {
    const MP = require("../server/mail/mailPolicy");
    const sentTo = addr => to(addr).length;
    // Weeks §9 never sent, so a digest that does not arrive was refused, not deduplicated.
    const mondayAgo = weeks => (() => { const d = new Date(civilDay() + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7) - 7 * weeks); return d.toISOString().slice(0, 10); })();
    const supEmail = `f48-super-${uniq()}@test.local`;
    await fetch(BASE + "/auth/register-org", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orgName: "F48 HQ " + uniq(), userName: "F48 Super", email: supEmail, password: "loadtest1234" }) });
    await q("UPDATE users SET is_super_admin=true WHERE email=$1", [supEmail]);
    const supTok = await login(supEmail);
    const donorAddr = `f48-donor-${uniq()}@test.local`;
    await api("POST", "/donors", m1Tok, { name: "Dot Donor", email: donorAddr });

    state.captured.length = 0;
    const off = await api("POST", `/admin/orgs/${m1Org}/mail-switches`, supTok, { staff: false });
    ok("§11a a super-admin turns Staff mail off; donor and billing stay on",
      off.status === 200 && off.body?.switches?.staff === false && off.body.switches.donor === true && off.body.switches.billing === true, { s: off.status, b: off.body?.switches });
    const [row] = await q("SELECT staff_mail_enabled, emails_enabled, billing_mail_enabled FROM orgs WHERE id=$1", [m1Org]);
    ok("§11a …saved on the org", row && row.staff_mail_enabled === false && row.emails_enabled === true && row.billing_mail_enabled === true, row);
    // HARDEN-1: the audit row is written on the response's "finish", after the
    // body reached us, so read the moment the response lands it can be absent
    // (CI 27 Oct: red with an empty row). Wait, bounded, for the row itself.
    const aud = await waitFor(async () => (await q(`SELECT user_name, action, before_fields, after_fields FROM fin_audit_log
                             WHERE org_id=$1 AND request_path LIKE '%/mail-switches' ORDER BY created_at DESC LIMIT 1`, [m1Org]))[0],
      { timeout: 10000 });
    ok("§11a …and audit-logged in that org's log, staff mail on to off",
      !!aud && aud.before_fields?.staff_mail === true && aud.after_fields?.staff_mail === false, aud);
    const notMine = await api("POST", `/admin/orgs/${m1Org}/mail-switches`, m1Tok, { staff: true });
    ok("§11a an org admin cannot flip it", notMine.status === 403 || notMine.status === 404, { s: notMine.status });

    await api("POST", "/digests/run", m1Tok, { type: "weekly", weekStart: mondayAgo(1) });
    const camp = await api("POST", "/campaigns", m1Tok, { name: "F48 " + uniq(), subject: "F48", body: "Hi", audience: "all" });
    await api("POST", `/campaigns/${camp.body?.id || camp.body?.campaign?.id}/send`, m1Tok, {});
    await settle(2500);
    ok("§11b with Staff mail off the digest does not reach the admin", sentTo(m1Admin) === 0, { n: sentTo(m1Admin) });
    ok("§11b …and the org's own campaign still reaches its donor", sentTo(donorAddr) === 1, { n: sentTo(donorAddr) });
    await fetch(BASE + "/auth/forgot-password", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: m1Admin }) });
    await settle();
    ok("§11b …and sign-in mail still goes", sentTo(m1Admin) === 1, { n: sentTo(m1Admin) });

    // Staff on, donor off: the switches are independent both ways.
    state.captured.length = 0;
    const flip = await api("POST", `/admin/orgs/${m1Org}/mail-switches`, supTok, { staff: true, donor: false, confirm: true });
    await api("POST", "/digests/run", m1Tok, { type: "weekly", weekStart: mondayAgo(2) });
    const camp2 = await api("POST", "/campaigns", m1Tok, { name: "F48b " + uniq(), subject: "F48b", body: "Hi", audience: "all" });
    await api("POST", `/campaigns/${camp2.body?.id || camp2.body?.campaign?.id}/send`, m1Tok, {});
    await settle(2500);
    ok("§11c Staff on and Donor off: the digest goes, the campaign does not",
      flip.status === 200 && sentTo(m1Admin) >= 1 && sentTo(donorAddr) === 0, { s: flip.status, admin: sentTo(m1Admin), donor: sentTo(donorAddr) });

    ok("§11d Billing off refuses billing mail; sign-in mail has no switch",
      MP.orgMailDecision({ id: "x", billing_mail_enabled: false, onboarded_at: new Date(testNow()) }, "billing").reason === "billing_mail_off"
      && MP.orgMailDecision({ id: "x", billing_mail_enabled: false, staff_mail_enabled: false, emails_enabled: false }, "account").send === true, null);
    ok("§11d a staff switch never set follows the donor switch, as staff mail always did",
      MP.orgMailDecision({ id: "x", emails_enabled: false, onboarded_at: new Date(testNow()) }, "staff").reason === "org_emails_disabled"
      && MP.orgMailDecision({ id: "x", emails_enabled: true, onboarded_at: new Date(testNow()) }, "staff").send === true, null);
    await api("POST", `/admin/orgs/${m1Org}/mail-switches`, supTok, { donor: true, confirm: true });
  }

  // ── §12 STAFF-MAIL-1 · THE MORNING EMAIL IS THE ONLY ONE THAT SENDS UNASKED ──
  // Every other staff email is off until the person turns it on, and the
  // morning email comes at her hour, on her days, with her sections. Red on
  // main: /me reads gift and task alerts on for a new person, the Week in
  // Review reaches an admin who never asked for it, there is no hour or day
  // to pick, and the portal alert's prefKind names no switch (so it always sent).
  console.log("\n§12 STAFF-MAIL-1: one email unasked, the rest a switch");
  {
    const EM = require("../routes/email");
    const me = await api("GET", "/me", tok);
    const n = me.body?.notifications || {};
    // STAFF-MAIL-2 (Jonathan, 31 Oct 2026): a new person starts with the
    // weekly email on and every other staff email off, the daily morning email
    // too; someone added before keeps exactly what they had. Red on main: the
    // column had no default, so a new person read the daily email on, and
    // there was no weekly email.
    // HONEST-3 item 2: a new org's first admin also starts with "A connection stops working" on.
    ok("§12a a new person: the weekly email on, every other staff email off, the daily one too (a new org's first admin: connection alerts on)",
      n.morningEmail === false && n.weekly === true && n.connectionAlerts === true && ["portfolioGifts", "taskAssignments", "stepReminder", "meetingBrief", "weekInReview", "monthlyReport"].every(k => n[k] === false), n);
    {
      const myId = me.body?.user?.id;
      // A row from before this build: the two columns NULL, as the deploy leaves them.
      await q("UPDATE users SET notify_thread_nudge=NULL, notify_weekly=NULL WHERE id=$1", [myId]);
      const legacy = (await api("GET", "/me", tok)).body?.notifications || {};
      ok("§12a someone added before STAFF-MAIL-2 keeps exactly what they had: the daily email on, no weekly email",
        legacy.morningEmail === true && legacy.weekly === false, legacy);
      await q("UPDATE users SET notify_thread_nudge=false, notify_weekly=true WHERE id=$1", [myId]);
    }
    ok("§12a …at 6 AM on weekdays with every section in, until she changes it",
      n.brief?.hour === 6 && n.brief?.days === "weekdays" && Object.values(n.brief?.sections || {}).every(v => v === true), n.brief);

    const monday = (() => { const d = new Date(civilDay() + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7) - 21); return d.toISOString().slice(0, 10); })();
    state.captured.length = 0;
    const dg = await api("POST", "/digests/run", tok, { type: "weekly", weekStart: monday });
    await settle();
    ok("§12b Week in Review does not reach an admin who never turned it on",
      to(email).length === 0 && (dg.body?.weekly?.skipped || []).some(s => s.reason === "opted_out"), { n: to(email).length, b: dg.body?.weekly });

    // A weekday and a Saturday after the test clock, and the person's hour.
    const day = dow => { const d = new Date(civilDay() + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + ((dow - d.getUTCDay() + 7) % 7 || 7)); return d.toISOString().slice(0, 10); };
    const wed = day(3), sat = day(6);
    const why = r => ((r.body?.skipped || []).find(x => x.recipientUserId === reg.user?.id || x.recipientUserId === me.body?.user?.id) || {}).reason || null;
    ok("§12c off until she turns it on: nothing comes", why(await api("POST", "/nudges/run", tok, { today: wed, hour: 9, dryRun: true })) === "opted_out");
    const set = await api("PUT", "/me/notification-prefs", tok, { morningEmail: true, brief: { hour: 9 } });
    ok("§12c she picks 9 AM, and it is kept", set.status === 200 && set.body?.notifications?.brief?.hour === 9, set.body);
    ok("§12c at 7 AM it has not come yet", why(await api("POST", "/nudges/run", tok, { today: wed, hour: 7, dryRun: true })) === "not_yet");
    ok("§12c at 9 AM it is due", why(await api("POST", "/nudges/run", tok, { today: wed, hour: 9, dryRun: true })) !== "not_yet");
    ok("§12c on a Saturday, weekdays only, it does not come", why(await api("POST", "/nudges/run", tok, { today: sat, hour: 9, dryRun: true })) === "not_today");
    await api("PUT", "/me/notification-prefs", tok, { brief: { days: "every_day" } });
    ok("§12c …and with every day, it does", why(await api("POST", "/nudges/run", tok, { today: sat, hour: 9, dryRun: true })) !== "not_today");
    const secs = await api("PUT", "/me/notification-prefs", tok, { brief: { sections: { readouts: false, team: false } } });
    ok("§12c a section she turns off stays off, and the others stay in",
      secs.body?.notifications?.brief?.sections?.readouts === false && secs.body.notifications.brief.sections.team === false && secs.body.notifications.brief.sections.steps === true, secs.body?.notifications?.brief);
    const bad = await api("PUT", "/me/notification-prefs", tok, { brief: { hour: 24 } });
    ok("§12c an hour that is not on the clock is refused", bad.status === 400, { s: bad.status });
    await api("PUT", "/me/notification-prefs", tok, { morningEmail: false });
    ok("§12c turned off, nothing comes on any day", why(await api("POST", "/nudges/run", tok, { today: wed, hour: 9, dryRun: true })) === "opted_out");
    await api("PUT", "/me/notification-prefs", tok, { morningEmail: true, brief: { hour: 6, days: "weekdays", sections: { readouts: true, team: true } } });

    // Every staff alert names a switch that exists. A prefKind that names none
    // is refused, never sent (the portal-change alert named a column, not a
    // kind, and so went to everyone whatever they had chosen).
    const kinds = [];
    for (const f of ["server.js", ...fs.readdirSync(path.join(__dirname, "../routes")).filter(x => x.endsWith(".js")).map(x => "routes/" + x)]) {
      const src = f === "server.js" ? readSource("server.js") : fs.readFileSync(path.join(__dirname, "..", f), "utf8");
      for (const m of src.matchAll(/prefKind:\s*("[^"]*"|null)/g)) kinds.push(f + " " + m[1]);
    }
    const bad2 = kinds.filter(k => !EM.NOTIFY_PREF_COLUMN[JSON.parse(k.split(" ")[1])]);
    ok("§12d every staff alert names a switch that exists", kinds.length >= 4 && bad2.length === 0, { bad: bad2, n: kinds.length });
    ok("§12d a staff email kind with no switch is not sent", (await EM.userWantsEmail("u_none", "notify_portfolio_gifts")) === false, null);
  }

  // ── §13 STAFF-MAIL-2 · THE WEEKLY EMAIL IS THE DEFAULT ────────────────────
  // Everyone new (the person who signs up the org, and everyone they invite)
  // starts with the weekly email on and the daily one off. Turning the daily
  // one on turns the weekly one off, and Undo puts both back. The org's Staff
  // mail switch still stops it. Its numbers are Home's. Red on main: there is
  // no weekly switch, the invitee reads the daily email on, and the daily
  // switch turns nothing off.
  console.log("\n§13 STAFF-MAIL-2: the weekly email is the default");
  {
    const civil = d => d.toISOString().slice(0, 10);
    const monday = (() => { const d = new Date(civilDay() + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return civil(d); })();
    const tuesday = (() => { const d = new Date(monday + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + 1); return civil(d); })();
    // HONEST-3 item 2: a new org's first admin (a signup) starts with connection alerts on; an invitee doesn't.
    const wantNew = (x, firstAdmin = false) => x && x.weekly === true && x.morningEmail === false && x.connectionAlerts === firstAdmin
      && ["portfolioGifts", "taskAssignments", "stepReminder", "meetingBrief", "weekInReview", "monthlyReport"].every(k => x[k] === false);

    let signupEmail;
    const signup = await fetch(BASE + "/auth/register-org", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orgName: "SM2 New Org " + uniq(), userName: "Nia New", email: (signupEmail = `sm2-new-${uniq()}@test.local`), password: "loadtest1234" }) }).then(r => r.json());
    const sNotes = (await api("GET", "/me", signup.token)).body?.notifications;
    ok("§13a a new signup: the weekly email on, connection alerts on (HONEST-3), the daily email and everything else off", wantNew(sNotes, true), sNotes);

    const inviteeEmail = `sm2-invitee-${uniq()}@test.local`;
    const inv = await api("POST", "/auth/invite", tok, { email: inviteeEmail, role: "member" });
    const invToken = String(inv.body?.inviteLink || "").split("/invite/")[1];
    const acc = await api("POST", "/auth/invite/accept", null, { token: invToken, name: "Ivo Invitee", password: "loadtest1234" });
    const iTok = acc.body?.token;
    const iNotes = (await api("GET", "/me", iTok)).body?.notifications;
    ok("§13a a new invitee: the weekly email on, the daily email and everything else off", acc.status === 201 && wantNew(iNotes), { inv: inv.status, acc: acc.status, iNotes });

    // People who exist today keep exactly what they have: no row is written at deploy.
    const dbSrc = readSource("db.js");   // SPLIT-2: db.js is split under server/db/
    ok("§13b the build writes no person's email settings: schema only",
      !/UPDATE\s+users\s+SET[^`;]*notify_(weekly|thread_nudge)/i.test(dbSrc.split("STAFF-MAIL-2")[1] || dbSrc), null);

    const on = await api("PUT", "/me/notification-prefs", iTok, { morningEmail: true });
    ok("§13c turning the daily email on turns the weekly one off, and says so",
      on.status === 200 && on.body?.weeklyTurnedOff === true && on.body.notifications.morningEmail === true && on.body.notifications.weekly === false, on.body);
    const undo = await api("PUT", "/me/notification-prefs", iTok, { morningEmail: false, weekly: true });
    ok("§13c Undo puts both back", undo.status === 200 && undo.body?.notifications?.weekly === true && undo.body.notifications.morningEmail === false && !undo.body.weeklyTurnedOff, undo.body);
    await api("PUT", "/me/notification-prefs", iTok, { morningEmail: true });
    const both = await api("PUT", "/me/notification-prefs", iTok, { weekly: true });
    ok("§13c ticking both gets both", both.body?.notifications?.weekly === true && both.body.notifications.morningEmail === true, both.body?.notifications);

    // When: Monday at 7 AM in the org's time zone (dry runs compose, never send).
    // §12c turned this admin's daily email on, which turned the weekly one off.
    await api("PUT", "/me/notification-prefs", tok, { weekly: true });
    const why = r => (r.body?.skipped || [])[0]?.reason || null;
    ok("§13d not on a Tuesday", why(await api("POST", "/nudges/run", tok, { kind: "weekly", today: tuesday, hour: 9, dryRun: true })) === "not_today");
    ok("§13d not before 7 AM", why(await api("POST", "/nudges/run", tok, { kind: "weekly", today: monday, hour: 6, dryRun: true })) === "not_yet");
    const due = await api("POST", "/nudges/run", tok, { kind: "weekly", today: monday, hour: 7, dryRun: true });
    const mine = (due.body?.sent || []).find(s => s.email === email);
    ok("§13d Monday at 7 AM it is due, to the person who has it on", !!mine && /Open Home/.test(mine.html) && /Turn on the daily email/.test(mine.html), due.body?.skipped);

    // Its numbers are Home's: gifts last week and thank-yous owed, through the same figures.
    const g = await api("GET", `/figures/gifts/rows?from=${mine?.sources?.gifts?.params?.from}&to=${mine?.sources?.gifts?.params?.to}`, tok);
    const gN = await api("GET", `/figures/gifts/rows?from=${mine?.sources?.gifts?.params?.from}&to=${mine?.sources?.gifts?.params?.to}&measure=count`, tok);
    const home = await api("GET", "/dashboards/people", tok);
    ok("§13e last week's gifts are the gifts figure, to the cent", mine && Math.round(mine.giftDollars * 100) === Math.round(Number(g.body?.value || 0) * 100) && mine.giftCount === Number(gN.body?.value),
      { email: mine && [mine.giftCount, mine.giftDollars], fig: [gN.body?.value, g.body?.value] });
    const homeOwed = (home.body?.metrics || []).find(m => m.key === "giftsNotYetThanked");
    ok("§13e thank-yous owed is Home's number, from Home's start date", mine && homeOwed && mine.unthanked === Number(homeOwed.value)
      && mine.sources?.unthanked?.params?.since === homeOwed.source?.params?.since, { email: [mine?.unthanked, mine?.sources?.unthanked], home: homeOwed && [homeOwed.value, homeOwed.source] });

    // A week with nothing in it still sends: one line and the link to Home.
    const quiet = (await api("POST", "/nudges/run", signup.token, { kind: "weekly", today: monday, force: true, dryRun: true })).body?.sent?.[0];
    ok("§13f an empty week says nothing needs you, with one link to Home",
      quiet?.empty === true && /Nothing needs you this week/.test(quiet.html) && (quiet.html.match(/\/dashboard"/g) || []).length === 1, quiet && { subject: quiet.subject, empty: quiet.empty });

    // The same kind of follow-up is one line with its count: two Data health
    // tasks (1 and 2 duplicates) read "Review 3 possible duplicates". A task a
    // person wrote stays its own line. And a staff email never says the org
    // has no mailing address: with none on file there is no footer line.
    const [nu] = await q("SELECT id, org_id FROM users WHERE email=$1", [signupEmail]);
    const lastWeekDay = (() => { const d = new Date(monday + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() - 3); return civil(d); })();
    for (const [n, imp] of [[1, "imp_sm2a"], [2, "imp_sm2b"]])
      await q(`INSERT INTO tasks (id,org_id,title,due,priority,type,done,assigned_to,assigned_to_name,created_by,created_by_name)
               VALUES ($1,$2,$3,$4,'medium','admin',0,$5,'Nia New',$6,'Steward (automatic)')`,
        ["t_sm2" + imp.slice(-1) + uniq().slice(-4), nu.org_id, `Review ${n} possible duplicate${n === 1 ? "" : "s"} from the import in Data health`, lastWeekDay, nu.id, `system:data-health/import/${imp}`]);
    await q(`INSERT INTO tasks (id,org_id,title,due,priority,type,done,assigned_to,assigned_to_name,created_by,created_by_name)
             VALUES ($1,$2,'Call the bank about the deposit',$3,'medium','admin',0,$4,'Nia New',$4,'Nia New')`, ["t_sm2p" + uniq().slice(-4), nu.org_id, monday, nu.id]);
    const grouped = (await api("POST", "/nudges/run", signup.token, { kind: "weekly", today: monday, force: true, dryRun: true })).body?.sent?.[0];
    const [noAddr] = await q("SELECT receipt_address FROM orgs WHERE id=$1", [nu.org_id]);
    ok("§13h two Data health follow-ups are one line with the total: Review 3 possible duplicates",
      /Review 3 possible duplicates from the import in Data health/.test(grouped?.html || "") && (grouped.html.match(/possible duplicate/g) || []).length === 1
        && /Call the bank about the deposit/.test(grouped.html) && /2 things need you/.test(grouped.subject), grouped && { subject: grouped.subject, tasks: grouped.tasks });
    ok("§13h with no mailing address on file, the weekly email has no line about it",
      !String(noAddr?.receipt_address || "").trim() && !!grouped && !/mailing address/i.test(grouped.html), noAddr);
    const srvSrc = require("../scripts/lib/readSource").splitText("server.js");   // SPLIT-2: read whole
    ok("§13h no staff email can say the org has no mailing address", !/no mailing address on file for/.test(srvSrc), null);

    // The org's Staff mail switch still stops everything, the weekly email included.
    await q("UPDATE orgs SET staff_mail_enabled=false WHERE id=$1", [orgId]);
    await new Promise(r => setTimeout(r, 5100));   // the org gate's 5s cache
    state.captured.length = 0;
    const gated = await api("POST", "/nudges/run", tok, { kind: "weekly", today: monday, force: true });
    await settle();
    ok("§13g with Staff mail off the weekly email does not send", gated.body?.gated && !(gated.body.sent || []).length && to(email).length === 0, { gated: gated.body?.gated, n: to(email).length });
    await q("UPDATE orgs SET staff_mail_enabled=true WHERE id=$1", [orgId]);
    await new Promise(r => setTimeout(r, 5100));
    const sent = await api("POST", "/nudges/run", tok, { kind: "weekly", today: monday, force: true });
    await settle();
    ok("§13g …and with it on, the same run does (to the local sink)", (sent.body?.sent || []).some(s => s.email === email) && to(email).length === 1, { b: sent.body?.skipped, n: to(email).length });
  }

  sink.srv.close();
  await closeDb();
  summary();
})().catch(e => { console.error(e); process.exit(1); });
