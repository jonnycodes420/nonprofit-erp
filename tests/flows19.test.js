// tests/flows19.test.js · FLOWS-19 (lead-2026-11-18). The build's one new suite: it guards donor
// email (what a starter card thanks a donor for), money (a cancelled plan that leaves no record, the
// count of who to re-engage) and what a journey does to a donor while it is paused.
//
// §1 The starter card (W-1118-Fundraising-T1, third night). New campaign's Thank-you card, for a
//    giver whose newest gift is $25 refunded in full, reads his last real gift ($5,801), and the
//    card, the editor's preview and the test-as-person all take it from one fill
//    (server/outreach/previewPerson.js → emailCompose.personFields).
// §2 A cancelled offline plan (W-1118-Finance-24). Cancelled, it stays on Recurring giving under
//    Canceled (the card plan's status) with the day it was cancelled; MRR and the sustainer count
//    leave it out.
// §3 A paused journey never acts (Area 1 Explore 8). Paused mid-run: finishing step 1 opens no step
//    2 (no Thread, no task, no timeline line, no draft); nobody is started by hand, by plan, or by
//    the birthday sweep; turned back on, step 2 opens.
// §4 Steps skipped (W-1115-Fundraising-32). A one-step journey's skipped step is "step 1", the
//    editor's numbering; a skip names no step the journey doesn't have.
// §5 Re-engage's change (W-1118-Donors-T6). Against the day kept before, the line names who moved
//    and why (crossed 12 months; gave), and the count it explains is the badge's.
//
// PROVEN ABLE TO FAIL (each planted, each red, then put back):
//   · the gallery's own fill back (newest gift row, its raw amount) → §1 card red.
//   · FIX-151: impact.js pWatch back on its own query -> §2 "plans watched" red; LISTED without the Trash's running plans -> §2 listed red.
//   · offlineRoster back on OFFLINE_ACTIVE only → §2 Canceled red.
//   · advance without the paused check → §3 "no step 2" red.
//   · skipRows back on `seq + 1` → §4 red.
//   · change() with no moves (a count with no reason) → §5 red.
"use strict";
const { ok, summary, api, q, closeDb, civilToday, mailTypesOn } = require("./helpers");

const BASE = process.env.BASE || "http://localhost:5601";
const PASSWORD = "loadtest1234";
const addDays = require("../shared/numbers/orgTime").addDays;

(async () => {
  console.log("flows19 (FLOWS-19)");
  const run = require("crypto").randomBytes(4).toString("hex");
  const reg = await fetch(BASE + "/auth/register-org", { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ orgName: `Flows Nineteen Corrowmere Trust ${run}`, userName: "Philippa Strand", email: `owner-${run}@flows19.local`, password: PASSWORD, provisioned: true, demoData: false }) });
  const rb = await reg.json();
  if (reg.status !== 201 || !rb.token) throw new Error(`register-org: ${reg.status} ${JSON.stringify(rb).slice(0, 200)}`);
  const tok = rb.token, ORG = rb.org.id, today = civilToday();
  await q(`UPDATE orgs SET onboarding_complete=1, onboarded_at=NOW() WHERE id=$1`, [ORG]);
  await q(`UPDATE users SET welcomed_at=NOW() WHERE org_id=$1`, [ORG]);
  const person = async (name, extra = {}) => {
    const r = await api("POST", "/donors", tok, { name, email: `${name.split(" ")[0].toLowerCase()}-${run}@flows19.invalid`, ...extra });
    if (!r.body || !r.body.id) throw new Error(`fixture ${name}: ${r.status} ${JSON.stringify(r.body).slice(0, 160)}`);
    return r.body.id;
  };
  const give = async (id, amount, date) => {
    const g = await api("POST", `/donors/${id}/gifts`, tok, { amount, date, type: "cash", paymentMethod: "Check" });
    const gid = g.body && (g.body.gift ? g.body.gift.id : g.body.id);
    if (!gid) throw new Error(`gift: ${g.status} ${JSON.stringify(g.body).slice(0, 160)}`);
    return gid;
  };

  // ── §1 the starter card ──────────────────────────────────────────────────
  console.log("\n§1 the Thank-you starter card");
  const silas = await person("Silas Penhallow");
  await give(silas, 5801, addDays(today, -108));
  const g25 = await give(silas, 25, addDays(today, -3));
  const rf = await api("POST", `/gifts/${g25}/refund`, tok, { amount: 25, date: addDays(today, -2), reason: "Given twice by mistake" });
  ok("§1 fixture: Silas's newest gift, $25, is refunded in full", rf.status < 300, rf.body);
  const gal = (await api("GET", "/campaigns/templates", tok)).body || {};
  const ty = (gal.templates || []).find(t => t.key === "thank_you");
  const T = await import("../shared/emailTemplates.js");
  // The card's own render, as Communications.jsx draws it (renderPreview → renderMergeFields).
  const sd = gal.sampleDonor || {};
  const card = ty ? T.renderMergeFields(ty.body, { first_name: sd.firstName || "Margaret", donor_name: sd.name || "", org_name: gal.orgName,
    gift_amount: sd.giftAmount || "", total_giving: sd.totalGiving || "" }).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ") : "";
  ok("§1 the card names Silas and his last real gift: \"Thank you for your gift of $5,801\" (staging: \"$25\")",
    sd.id === silas && sd.giftAmount === "$5,801" && /Thank you for your gift of \$5,801/.test(card) && !/\$-?25\b/.test(card), { sampleDonor: sd, card: card.slice(0, 200) });
  await mailTypesOn(ORG, "everyone");   // so the editor's audience has a first recipient, as Harborlight's does
  const seg = (await api("POST", "/campaigns/segment-preview", tok, { segment: { mode: "everyone" } })).body || {};
  const asSilas = await require("../server/outreach/testAsPerson").personFields(require("../db").query, ORG, silas);
  const ec = await require("../server/mail/emailCompose").personFields({ orgId: ORG, orgName: "", base: "", orgSlug: "" }, { id: silas, name: "Silas Penhallow" });
  ok("§1 one fill: the card, the editor's preview person and the test-as-person read the send's own $5,801",
    seg.first && seg.first.id === silas && seg.first.giftAmount === "$5,801" && asSilas && asSilas.fields.last_gift_amount === "$5,801" && ec.last_gift_amount === "$5,801",
    { segFirst: seg.first, test: asSilas && asSilas.fields, send: ec.last_gift_amount });

  // ── §2 a cancelled offline plan ──────────────────────────────────────────
  console.log("\n§2 a cancelled offline plan stays on Recurring giving");
  const bertie = await person("Bertilde Okonkwo-Vane");
  const pl = await api("POST", `/donors/${bertie}/offline-plans`, tok, { amount: 40, frequency: "monthly", startDate: addDays(today, -20), method: "Check" });
  const plan = pl.body && pl.body.id;
  const card2 = await person("Rosalind Thackery");
  await q(`INSERT INTO recurring_subscriptions (id,org_id,donor_id,stripe_subscription_id,amount,interval,status,canceled_at,created_at) VALUES ($1,$2,$3,$4,25,'month','canceled',NOW() - INTERVAL '3 days',NOW() - INTERVAL '90 days')`,
    [`rs_f19_${run}`, ORG, card2, `sub_f19_${run}`]);
  const before = (await api("GET", "/recurring/movement", tok)).body || {};
  // HONEST-8 item 3 (fleet: "The Recurring page banner still reads 'Nothing needs you ...' while the Rufus plan on the
  // same page is past due"): twenty days in with nothing paid, the plan is Past due on its card and on the banner.
  const exBefore = (await api("GET", "/recurring/exceptions", tok)).body || {};
  const rowBefore = (((await api("GET", "/recurring/roster", tok)).body || {}).subs || []).find(s => s.id === plan);
  ok("§2 HONEST-8 a past-due offline plan is counted by the banner, by the plan card's own rule",
    rowBefore && rowBefore.displayStatus === "past_due" && exBefore.counts && exBefore.counts.offlinePastDue === 1
      && (exBefore.offlinePastDue || []).some(r => r.id === plan && r.donorId === bertie), { row: rowBefore && rowBefore.displayStatus, counts: exBefore.counts });
  const cx = await api("POST", `/offline-plans/${plan}/cancel`, tok, { confirmed: true });
  const exAfter = (await api("GET", "/recurring/exceptions", tok)).body || {};
  ok("§2 HONEST-8 cancelled, it no longer needs anyone", exAfter.counts && exAfter.counts.offlinePastDue === 0, exAfter.counts);
  const roster = ((await api("GET", "/recurring/roster", tok)).body || {}).subs || [];
  const off = roster.find(s => s.id === plan), cardRow = roster.find(s => s.id === `rs_f19_${run}`);
  // The cancel day in the org's own calendar (New York), from the stored instant: at 11pm Eastern it is that day, not UTC's next.
  const [cr] = await q(`SELECT canceled_at FROM offline_recurring_plans WHERE id=$1`, [plan]);
  const cancelDay = cr && cr.canceled_at ? new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date(cr.canceled_at)) : null;
  ok("§2 cancelled, the offline plan is listed under Canceled, with the day it was cancelled (staging: gone)",
    pl.status === 201 && cx.status === 200 && off && off.displayStatus === "canceled" && off.status === "canceled" && !!cancelDay && off.canceledOn === cancelDay && off.source === "offline",
    { created: pl.status, cancel: cx.status, row: off });
  ok("§2 the cancelled card plan and the cancelled offline plan carry the same status, so the Canceled filter shows both",
    cardRow && cardRow.displayStatus === "canceled" && roster.filter(s => s.displayStatus === "canceled").length === 2, roster.map(s => [s.donorName, s.displayStatus]));
  const after = (await api("GET", "/recurring/movement", tok)).body || {};
  ok("§2 MRR and the sustainer count leave it out once cancelled ($40 → $0, one plan → none)",
    before.mrrOffline === 40 && before.offlineCount === 1 && after.mrrOffline === 0 && (after.offlineCount || 0) === 0, { before: [before.mrrOffline, before.offlineCount], after: [after.mrrOffline, after.offlineCount] });
  // HONEST-8 item 5 (fleet: "Deleting a donor erases its recurring plan from Recurring history: the Wave 15 canceled $17 plan
  // row is gone ... while gift history survives in Trash counts"): the plan goes to the Trash with its person, stays in
  // Recurring history with a note, and comes back on Restore.
  const del = await api("DELETE", `/donors/${card2}`, tok);
  const rosterT = ((await api("GET", "/recurring/roster", tok)).body || {}).subs || [];
  const inT = rosterT.find(s => s.id === `rs_f19_${run}`);
  const trash = (((await api("GET", "/trash/people", tok)).body || {}).people || []).find(p => p.id === card2);
  ok("§2 HONEST-8 deleted, the person's cancelled plan stays in Recurring history with a Trash note, and the Trash counts it",
    del.status < 300 && inT && inT.displayStatus === "canceled" && inT.inTrash === true && /is in the Trash, and this plan is with them/.test(inT.trashNote || "")
      && rosterT.filter(s => s.displayStatus === "canceled").length === 2 && trash && trash.plans === 1 && /with no gifts and 1 recurring plan$/.test(trash.comesBack || ""),
    { del: del.status, row: inT, trash });
  const rbH8 = await api("POST", "/trash/people/restore", tok, { ids: [card2] });
  const backH8 = (((await api("GET", "/recurring/roster", tok)).body || {}).subs || []).find(s => s.id === `rs_f19_${run}`);
  ok("§2 HONEST-8 restored, the plan is back on their record with no note", rbH8.status < 300 && backH8 && backH8.inTrash === false && !backH8.trashNote, { rbH8: rbH8.body, backH8 });

  // FIX-151 item 2: a card plan still charging somebody in the Trash was on no screen, while Billing, Organization and
  // Home "watched" it from a query of their own. RED ON MAIN: not listed, and /impact disagrees with the headline.
  const RP = require("../shared/numbers/recurringPlans"), dbq = require("../db").query;
  const seen = async () => {
    const [ros, mov, imp] = [(await api("GET", "/recurring/roster", tok)).body || {}, (await api("GET", "/recurring/movement", tok)).body || {}, (await api("GET", "/impact", tok)).body || {}];
    const h = await RP.recurringHeadline(dbq, ORG, today), csv = await require("../server/org/recurringExport").recurringRows(dbq, ORG, today);
    return { ros, mov, h, watching: imp.watchingRecurringCount, row: (ros.subs || []).find(x => x.id === `rs_f151_${run}`), inCsv: csv.some(x => x.id === `rs_f151_${run}`) };
  };
  const row151 = await person("Ottoline Farquharson");
  await q(`INSERT INTO recurring_subscriptions (id,org_id,donor_id,stripe_subscription_id,amount,interval,status,created_at) VALUES ($1,$2,$3,$4,15,'month','active',NOW() - INTERVAL '40 days')`,
    [`rs_f151_${run}`, ORG, row151, `sub_f151_${run}`]);
  const setPlan = st => q(`UPDATE recurring_subscriptions SET status=$1, canceled_at=CASE WHEN $1='canceled' THEN NOW() END WHERE id=$2`, [st, `rs_f151_${run}`]);
  const live = {}, gone = {};
  for (const st of ["active", "past_due", "recovering", "recovered", "paused", "canceled"]) { await setPlan(st); live[st] = await seen(); }
  ok("§2 FIX-151 on file: the plans watched for a failed card are the headline's card plans, for every status (main: recovered read 0)",
    Object.entries(live).every(([st, x]) => x.watching === (["paused", "canceled"].includes(st) ? 0 : 1) && x.watching === x.h.charging + x.h.pastDue), Object.fromEntries(Object.entries(live).map(([k, x]) => [k, [x.watching, x.h.charging, x.h.pastDue]])));
  await q(`UPDATE donors SET deleted_at=NOW() WHERE id=$1`, [row151]);   // as a plan that was there before the Trash refused one
  for (const st of ["active", "past_due", "recovering", "recovered", "paused", "canceled"]) { await setPlan(st); gone[st] = await seen(); }
  const RUN = "In the Trash, but the plan is still running and the card can be charged. Restore them, or cancel the plan.";
  const PAUSED = "In the Trash, and this plan is paused. It can start charging again. Restore them, or cancel the plan.";
  const running = ["active", "past_due", "recovering", "recovered"];
  ok("§2 FIX-151 in the Trash, a running or paused card plan is listed with what it can still do; a canceled one keeps its words",
    running.every(st => gone[st].row && gone[st].row.inTrash && gone[st].row.trashNote === RUN) && gone.paused.row && gone.paused.row.trashNote === PAUSED
      && /is in the Trash, and this plan is with them/.test(gone.canceled.row && gone.canceled.row.trashNote || ""), Object.fromEntries(Object.entries(gone).map(([k, x]) => [k, x.row && x.row.trashNote])));
  ok("§2 FIX-151 recurring.csv has it too, by the one rule", Object.values(gone).every(x => x.inCsv));
  ok("§2 FIX-151 it is in no total: not the headline, the month, the row's count or the plans watched",
    Object.values(gone).every(x => x.h.plans === 0 && x.h.monthlyCents === 0 && x.mov.mrr === 0 && x.watching === 0 && !(x.row && x.row.counted)), Object.fromEntries(Object.entries(gone).map(([k, x]) => [k, [x.h.plans, x.h.monthlyCents, x.mov.mrr, x.watching]])));
  ok("§2 FIX-151 the headline says it is running, not counted",
    running.every(st => gone[st].h.sentence === "No recurring plan is running for anybody on file. 1 is running for somebody in the Trash, not counted.") && gone.canceled.h.sentence === "No recurring plan is running.", [gone.active.h.sentence, gone.canceled.h.sentence]);
  ok("§2 FIX-151 the list's own line names it, never a sample record",
    running.every(st => gone[st].ros.listSentence === "3 plans are listed below: 1 running for somebody in the Trash and 2 canceled, not counted."), gone.active.ros.listSentence);
  ok("§2 FIX-151 one plan alone reads as the picture does",
    RP.listSentence([{ displayStatus: "active", inTrash: true }]) === "1 plan is listed below: 1 running for somebody in the Trash, not counted.");
  await setPlan("past_due");
  const other = await person("Leocadia Brandreth");
  await q(`INSERT INTO recurring_subscriptions (id,org_id,donor_id,stripe_subscription_id,amount,interval,status,created_at) VALUES ($1,$2,$3,$4,20,'month','active',NOW() - INTERVAL '40 days')`, [`rs_f151b_${run}`, ORG, other, `sub_f151b_${run}`]);
  const two = await seen();
  ok("§2 FIX-151 with somebody else's running, \"1 more\", and the month is theirs alone",
    two.h.sentence === "1 plan running, $20 a month by card. 1 more is running for somebody in the Trash, not counted." && two.mov.mrr === 20 && two.watching === 1, [two.h.sentence, two.mov.mrr, two.watching]);
  const AT = require("../server/atlas/recurringTrouble"), said = await AT.run(null, { get: async p => { const r = await api("GET", p, tok); return { status: r.status, body: r.body }; } });
  ok("§2 FIX-151 Atlas never says nothing needs attention while a card in the Trash can be charged, and counts it in no past due total",
    !/past due, as each/.test(said.line) && !/^Nothing needs attention/.test(said.line) && /1 recurring plan is still running for somebody in the Trash/.test(said.line)
      && require("../shared/numbers/chosenSums").pastDueCents(two.ros.subs) === 0, said.line);
  await q(`UPDATE donors SET erased_at=NOW(), name='Erased person', email=NULL WHERE id=$1`, [row151]);
  const er = await seen();
  ok("§2 FIX-151 an erased person's plan can still be stopped, and names nobody", er.row && er.row.donorName === "Anonymous gift" && !er.row.donorId && er.row.canRestore === false && !/Ottoline/.test(JSON.stringify(er.row)) && er.row.trashNote === "This person was erased, but the plan is still running and the card can be charged. Cancel the plan.", er.row);
  // Erasing doesn't put anybody in the Trash, so the plan is told by "erased" and never by where the person is.
  await q(`UPDATE donors SET deleted_at=NULL WHERE id=$1`, [row151]);
  const ef = await seen(), saidErased = await AT.run(null, { get: async p => { const r = await api("GET", p, tok); return { status: r.status, body: r.body }; } });
  ok("§2 FIX-151 erased while on file reads the same: the note, cancel only, nobody emailed", ef.row && ef.row.trashNote === er.row.trashNote && ef.row.trashLive === true && ef.row.canRestore === false && ef.row.canTell === false && !ef.row.inTrash, ef.row);
  ok("§2 FIX-151 ...and the headline, the list and Atlas say it, in no total and never as a sample record",
    [er, ef].every(x => x.h.sentence === "1 plan running, $20 a month by card. 1 more is running for somebody who was erased, not counted." && /1 running for somebody who was erased/.test(x.ros.listSentence) && !/sample|Trash,/.test(x.ros.listSentence) && x.mov.mrr === 20 && x.watching === 1)
      && /1 recurring plan is still running for somebody who was erased/.test(saidErased.line) && !/past due, as each/.test(saidErased.line), [er.h.sentence, ef.h.sentence, ef.ros.listSentence, saidErased.line]);
  await q(`UPDATE donors SET erased_at=NULL, deleted_at=NOW(), is_sample=true WHERE id=$1`, [row151]);
  const sm = await seen();
  ok("§2 FIX-151 a sample record in the Trash is nobody whose card can be charged", !sm.row && !/Trash,/.test(sm.h.sentence), [sm.row, sm.h.sentence]);
  await q(`UPDATE donors SET is_sample=false WHERE id=$1`, [row151]);
  await q(`UPDATE donors SET erased_at=NULL, deleted_at=NULL, name='Ottoline Farquharson' WHERE id=$1`, [row151]);
  const b151 = await seen();
  ok("§2 FIX-151 restored, it is counted again with no note", b151.row && !b151.row.trashNote && b151.row.counted && b151.watching === 2 && b151.h.plans === 2, b151.h.sentence);

  // ── §3 a paused journey never acts ───────────────────────────────────────
  console.log("\n§3 a paused journey never acts");
  const step = (label, offsetDays) => ({ type: "follow_up", label, offsetDays });
  const jr = await api("POST", "/journeys", tok, { name: "Corrowmere birthday card", trigger: "by_hand", enabled: true, steps: [step("Write the card", 0), step("Mail a birthday card", 3)] });
  const J = jr.body && jr.body.id;
  const marg = await person("Margarethe Quennell");
  const ap = await api("POST", `/journeys/${J}/apply`, tok, { donorIds: [marg] });
  const steps = async () => q(`SELECT s.seq, s.status, s.thread_id FROM cultivation_plan_steps s JOIN cultivation_plans p ON p.id=s.plan_id WHERE p.org_id=$1 AND p.template_id=$2 AND p.donor_id=$3 ORDER BY s.seq`, [ORG, J, marg]);
  const s1 = await steps();
  ok("§3 fixture: Margarethe is in the journey, step 1 open", jr.status < 300 && ap.status === 200 && s1[0] && s1[0].status === "open" && !!s1[0].thread_id, { j: jr.status, ap: ap.body, s1 });
  const pz = await api("PATCH", `/journeys/${J}`, tok, { enabled: false });
  const counts = async () => (await q(`SELECT (SELECT COUNT(*) FROM threads WHERE org_id=$1 AND donor_id=$2)::int AS threads,
      (SELECT COUNT(*) FROM tasks WHERE org_id=$1 AND donor_id=$2)::int AS tasks,
      (SELECT COUNT(*) FROM interactions WHERE org_id=$1 AND donor_id=$2 AND note LIKE 'Journey%')::int AS lines,
      (SELECT COUNT(*) FROM milestone_drafts WHERE org_id=$1 AND donor_id=$2)::int AS drafts`, [ORG, marg]))[0];
  const c0 = await counts();
  const done = await api("POST", `/threads/${s1[0].thread_id}/done`, tok, {});
  const s2 = await steps(), c1 = await counts();
  ok("§3 paused mid-run: finishing step 1 opens no step 2: no Thread, no task, no timeline line, no draft",
    pz.status === 200 && done.status === 200 && s2[0].status === "done" && s2[1].status === "pending" && !s2[1].thread_id
      && c1.threads === c0.threads && c1.tasks === c0.tasks && c1.lines === c0.lines && c1.drafts === c0.drafts,
    { pause: pz.status, done: done.status, s2, c0, c1 });
  const ned = await person("Nedra Albescu");
  const apP = await api("POST", `/journeys/${J}/apply`, tok, { donorIds: [ned] });
  const byPlan = await api("POST", `/donors/${ned}/plan`, tok, { templateId: J });
  const nIn = Number((await q(`SELECT COUNT(*)::int AS n FROM cultivation_plans WHERE org_id=$1 AND donor_id=$2`, [ORG, ned]))[0].n);
  ok("§3 paused: nobody is started by hand or by applying it as a plan", apP.status === 409 && byPlan.status === 409 && nIn === 0, { apply: apP.status, plan: [byPlan.status, byPlan.body], nIn });
  const bj = await api("POST", "/journeys", tok, { name: "Corrowmere birthdays", trigger: "birthday", enabled: true, steps: [step("Mail a birthday card", 0)] });
  await api("PATCH", `/journeys/${bj.body && bj.body.id}`, tok, { enabled: false });
  const bday = await person("Cosima Ferrandino");
  await q(`UPDATE donors SET birth_month=$1, birth_day=$2 WHERE id=$3`, [Number(today.slice(5, 7)), Number(today.slice(8, 10)), bday]);
  const sw = await api("POST", "/journeys/run-sweep", tok, {});
  const bIn = Number((await q(`SELECT COUNT(*)::int AS n FROM cultivation_plans WHERE org_id=$1 AND donor_id=$2`, [ORG, bday]))[0].n);
  ok("§3 paused: the birthday sweep starts nobody on their birthday", sw.status === 200 && bIn === 0, { sweep: sw.body, bIn });
  const on = await api("PATCH", `/journeys/${J}`, tok, { enabled: true });
  const s3 = await steps();
  ok("§3 turned back on, Margarethe's step 2 opens", on.status === 200 && s3[1].status === "open" && !!s3[1].thread_id && on.body.resumedPeople === 1, { on: on.body && on.body.resumedPeople, s3 });

  // ── §4 steps skipped ─────────────────────────────────────────────────────
  console.log("\n§4 a skipped step names the editor's step number");
  const one = await api("POST", "/journeys", tok, { name: "Corrowmere one card", trigger: "by_hand", enabled: true, steps: [step("Mail a birthday card", 0)] });
  const O = one.body && one.body.id;
  const ivo = await person("Ivo Delacorte");
  await api("POST", `/journeys/${O}/apply`, tok, { donorIds: [ivo] });
  const [pi] = await q(`SELECT id FROM cultivation_plans WHERE org_id=$1 AND template_id=$2 AND donor_id=$3`, [ORG, O, ivo]);
  const stop = await api("POST", `/plans/${pi && pi.id}/stop`, tok, {});
  const sk = (await api("GET", `/journeys/${O}/rows?rows=skipped`, tok)).body || {};
  const rows4 = sk.donors || [];
  ok("§4 the one-step journey's skipped row is \"step 1, Mail a birthday card\", with its reason (staging: \"step 2\")",
    stop.status < 300 && rows4.length === 1 && / · step 1, Mail a birthday card$/.test(rows4[0].entry) && rows4[0].recorded === true && /^Stopped by Philippa/.test(rows4[0].reason),
    { stop: stop.status, rows4 });
  const SR = require("../server/outreach/skipRows");
  const removed = SR.entryLine({ entered: today, seq: 2, step_label: "Send the photo" }, today.slice(0, 4), [{ label: "Mail a birthday card" }]);
  ok("§4 a step since deleted from the journey gets no number, and says so", !/step \d/.test(removed) && /no longer in this journey/.test(removed), removed);

  // ── §5 Re-engage's change ────────────────────────────────────────────────
  console.log("\n§5 Re-engage says why its count moved");
  const old = await person("Aurelio Vantongeren"), cross = await person("Tamsin Ollerenshaw"), back = await person("Gideon Marchbank");
  await give(old, 300, addDays(today, -500));
  await give(cross, 120, addDays(today, -365));       // turns 12 months old today
  await give(back, 90, addDays(today, -400));
  const RC = require("../server/donors/reengageChange");
  const at = d => new Date(`${d}T17:00:00Z`);   // midday in the org's zone (America/New_York)
  const kept = await RC.snapshot(ORG, { at: at(addDays(today, -1)) });
  const again = await RC.snapshot(ORG, { at: at(addDays(today, -1)) });
  const [snap] = await q(`SELECT n, people, created_by FROM reengage_snapshots WHERE org_id=$1 AND day=$2`, [ORG, addDays(today, -1)]);
  const keptIds = (snap && snap.people || []).map(p => p.id).sort();
  ok("§5 yesterday's list is kept once, by a system actor: Aurelio and Gideon (Tamsin was not yet 12 months)",
    kept.wrote === true && again.wrote === false && JSON.stringify(keptIds) === JSON.stringify([old, back].sort()) && /^system:/.test(snap.created_by), { kept, again, snap });
  await give(back, 75, today);
  const ch = (await api("GET", "/donors/reengage-change", tok)).body || {};
  const badge = ((await api("GET", "/donors/counts", tok)).body || {}).reengage;
  const yd = RC.joinedWhy({ name: "x", last: addDays(today, -365) }, addDays(today, -1), today);
  ok("§5 the line names who moved and why: Tamsin crossed 12 months today, Gideon gave today",
    ch.since === addDays(today, -1) && ch.moves && ch.moves.some(m => m.id === cross && m.kind === "calendar" && m.dir === "joined")
      && ch.moves.some(m => m.id === back && m.kind === "gave" && m.dir === "left") && /^The same 2 as \w{3} \d+: /.test(ch.sentence || "")
      && /Tamsin Ollerenshaw crossed 12 months without a gift on/.test(ch.sentence) && /Gideon Marchbank gave on/.test(ch.sentence) && yd.on === today,
    ch);
  ok("§5 the count the line explains is the badge's own", ch.now === badge && ch.now === 2, { line: ch.now, badge });

  await closeDb();
  summary();
})().catch(async e => { console.error(e); try { await closeDb(); } catch {} process.exit(1); });
