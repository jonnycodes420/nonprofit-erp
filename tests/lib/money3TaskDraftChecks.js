// tests/lib/money3TaskDraftChecks.js · MONEY-3 item 6, §11 to §13 of tests/thanks1-receipt-vs-thanks.test.js.
// A THANK-YOU'S TASK AND ITS DRAFT MOVE TOGETHER (server/thanks/thankPair.js).
//
// §11 fleet W138: "Marking the task done leaves the gift unthanked in the queue." Done asks first; "Yes, they were
//    thanked" thanks the gift and takes the draft out of the queue; "No thank-you needed" takes the draft out and
//    leaves the gift not thanked; the tick's Undo puts both back. The Thread's Done (no answer) means thanked.
// §12 fleet W150: "deleting a pledge-payment gift removes the Next step while its draft remains." A draft for the
//    day's gifts keeps its step: the delete moves both to the gift that remains, the draft says why, and Undo puts
//    both back. Every surface agrees before and after (assertSurfacesAgree).
// §13 fleet W151: "marking a donor deceased cancels the task but the draft still waits ... journeys still offered,
//    Next move copy still says 'thank them', Automatic emails not forced to Never." The mark takes the draft out
//    (retired_reason 'deceased'), sets Automatic emails to Never and the Next move says why; Undo puts them back.
// PLANTED (proven able to fail): run against origin/main, where none of this was so (§11 to §13 red there).
"use strict";
const crypto = require("crypto");

async function money3TaskDraft({ ok, api, q, ORG, tok, TODAY, assertSurfacesAgree }) {
  const one = async (sql, a) => (await q(sql, a))[0] || {};
  const person = async name => {
    const r = await api("POST", "/donors", tok, { name, email: `${name.toLowerCase().replace(/[^a-z]+/g, ".")}@money3.invalid` });
    return r.body && (r.body.id || (r.body.donor && r.body.donor.id));
  };
  const gift = async (donor, body) => {
    const r = await api("POST", `/donors/${donor}/gifts`, tok, { idempotencyKey: crypto.randomUUID(), date: TODAY, type: "cash", payment_method: "check", ...body });
    return r.body && (r.body.gift ? r.body.gift.id : r.body.id);
  };
  const queueIds = async () => (((await api("GET", "/thank-yous", tok)).body || {}).drafts || []).map(d => d.id);
  const draftOf = gid => one(`SELECT * FROM thank_you_drafts WHERE org_id=$1 AND (gift_id=$2 OR $2 = ANY(COALESCE(also_gift_ids, ARRAY[]::text[])))`, [ORG, gid]);
  const thanked = async gid => !!(await one(`SELECT thanked_at FROM gifts WHERE id=$1`, [gid])).thanked_at;
  const stepTask = donor => one(`SELECT t.id, t.done, t.thread_id FROM tasks t JOIN threads th ON th.id = t.thread_id
      WHERE t.org_id=$1 AND t.donor_id=$2 AND t.voided_at IS NULL ORDER BY t.created_at DESC LIMIT 1`, [ORG, donor]);
  const openStep = donor => one(`SELECT id, opening_gift_id FROM threads WHERE org_id=$1 AND donor_id=$2 AND closed_at IS NULL`, [ORG, donor]);

  // ── §11 W138: the task's Done moves the draft and the gift ─────────────────
  const ROO = await person("Rosalind Okonkwo-Barre");
  const gR = await gift(ROO, { amount: 30 });
  const dR = await draftOf(gR), tR = await stepTask(ROO);
  ok("§11 fixture: a $30 gift has a waiting draft and an open thank-you task", !!dR.id && !!tR.id && tR.done === 0 && (await queueIds()).includes(dR.id), { dR: dR.id, tR });
  const ask = (await api("GET", `/tasks/${tR.id}/thanks-pair`, tok)).body || {};
  ok("§11 Done asks first whether the thank-you went another way, naming the gift", ask.ask === true && /\$30 gift on [A-Z][a-z]{2} \d{1,2}, \d{4}/.test(ask.sentence || "")
    && ask.yes === "Yes, they were thanked" && ask.alt === "No thank-you needed", ask);
  const tick = await api("POST", `/tasks/${tR.id}/complete`, tok, { done: true, thanks: "elsewhere" });
  const dR1 = await draftOf(gR);
  ok("§11 'Yes, they were thanked': the gift is thanked and its draft leaves the queue", tick.status === 200 && (await thanked(gR))
    && !!dR1.skipped_at && dR1.retired_reason === "thanked_elsewhere" && !(await queueIds()).includes(dR.id), { status: tick.status, dR1 });
  const untick = await api("POST", `/tasks/${tR.id}/complete`, tok, { done: false });
  const dR2 = await draftOf(gR);
  ok("§11 the tick's Undo puts the gift back to waiting and the draft back in the queue", untick.status === 200 && !(await thanked(gR))
    && !dR2.skipped_at && !dR2.retired_reason && (await queueIds()).includes(dR.id), { dR2 });
  await api("POST", `/tasks/${tR.id}/complete`, tok, { done: true, thanks: "not_needed" });
  const dR3 = await draftOf(gR);
  ok("§11 'No thank-you needed': the draft leaves the queue and the gift stays not thanked", !(await thanked(gR)) && dR3.retired_reason === "not_needed"
    && !(await queueIds()).includes(dR.id), dR3);
  await api("POST", `/tasks/${tR.id}/complete`, tok, { done: false });
  // HONEST-12 item 4 (fleet: "Mark task done clears the draft without asking 'were they thanked?'"): a Done with no
  // answer (the profile rail's Mark done sent {}) is refused with the question, and nothing moves. Red on main: 200,
  // the gift thanked and the draft out, unasked.
  const ivo = await person("Ivo Castellane");
  const gI = await gift(ivo, { amount: 45 });
  const thI = await openStep(ivo), dI0 = await draftOf(gI);
  const bare = await api("POST", `/threads/${thI.id}/done`, tok, {});
  const dIb = await draftOf(gI);
  ok("§11 HONEST-12: a step's Done with no answer is refused with the question, and nothing moves", bare.status === 409 && bare.body
    && bare.body.error === "needs_thanks" && bare.body.question && bare.body.question.title === "Was Ivo thanked?" && !(await thanked(gI))
    && !dIb.skipped_at && !!(await openStep(ivo)).id, { status: bare.status, body: bare.body, dIb });
  const tBare = await api("POST", `/tasks/${tR.id}/complete`, tok, { done: true });
  ok("§11 HONEST-12: …and so is a task's", tBare.status === 409 && tBare.body && tBare.body.error === "needs_thanks"
    && (await one(`SELECT done FROM tasks WHERE id=$1`, [tR.id])).done === 0, { status: tBare.status, body: tBare.body });
  const tdone = await api("POST", `/threads/${thI.id}/done`, tok, { thanks: "elsewhere" });
  const dI = await draftOf(gI);
  ok("§11 the Thread's Done, answered, thanks the gift and takes its draft out", tdone.status === 200 && (await thanked(gI)) && dI.retired_reason === "thanked_elsewhere", { status: tdone.status, dI });
  await api("POST", `/threads/${thI.id}/done`, tok, { done: false });
  ok("§11 …and reopening the step puts both back", !(await thanked(gI)) && !(await draftOf(gI)).skipped_at);
  // HONEST-12 item 4: "undoing via Mark not thanked restores the draft but not the task, while Mark sent undo restores
  // both." Mark not thanked takes the Done back the way the Done's Undo does: the step and its task open again, the
  // draft waits again. Red on main: the draft came back and the step stayed closed.
  await api("POST", `/threads/${thI.id}/done`, tok, { thanks: "elsewhere" });
  const nt = await api("POST", `/gifts/${gI}/not-thanked`, tok, {});
  const dIn = await draftOf(gI), stIn = await openStep(ivo);
  ok("§11 HONEST-12: Mark not thanked after the step's Done opens the step again and puts the draft back", nt.status === 200 && !(await thanked(gI))
    && stIn.id === thI.id && !dIn.skipped_at && !dIn.retired_reason && (await queueIds()).includes(dI0.id) && /task is open again/.test((nt.body && nt.body.sentence) || ""),
    { nt: nt.body, stIn, dIn });
  const tIn = await stepTask(ivo);
  ok("§11 HONEST-12: …and its task is open too", tIn.done === 0, tIn);
  // The same through the task's tick (Tasks, the profile's Tasks tab, the Calendar).
  await api("POST", `/tasks/${tR.id}/complete`, tok, { done: true, thanks: "elsewhere" });
  const nt2 = await api("POST", `/gifts/${gR}/not-thanked`, tok, {});
  const dR4 = await draftOf(gR);
  ok("§11 HONEST-12: Mark not thanked after the task's tick opens the task again and puts the draft back", nt2.status === 200 && !(await thanked(gR))
    && (await one(`SELECT done FROM tasks WHERE id=$1`, [tR.id])).done === 0 && !dR4.skipped_at && !dR4.retired_reason && (await queueIds()).includes(dR.id),
    { nt2: nt2.body, dR4 });

  // ── §12 W150: a pledge payment deleted keeps the day's draft and its step together ──
  const LOR = await person("Lorne Abbeywood");
  const pl = await api("POST", `/donors/${LOR}/pledges`, tok, { amount: 100, dueDate: TODAY });
  const pledgeId = pl.body && (pl.body.id || (pl.body.pledge && pl.body.pledge.id));
  const gPay = await gift(LOR, { amount: 25, pledgeId });
  const gKeep = await gift(LOR, { amount: 15 });
  const dL = await draftOf(gKeep), sL = await openStep(LOR);
  ok("§12 fixture: one draft thanks for the payment and the day's other gift; the payment opened the step",
    dL.gift_id === gPay && (dL.also_gift_ids || []).includes(gKeep) && sL.opening_gift_id === gPay, { dL, sL, pledge: pl.status });
  const s0 = await assertSurfacesAgree(ORG, { token: tok, soft: true, label: "MONEY-3 §12 before the delete" });
  const del = await api("DELETE", `/gifts/${gPay}`, tok);
  const dL1 = await one(`SELECT * FROM thank_you_drafts WHERE id=$1`, [dL.id]), sL1 = await openStep(LOR);
  ok("§12 after the delete the draft and the step both stay, for the $15 gift that remains", del.status === 200 && dL1.id && dL1.gift_id === gKeep
    && !(dL1.also_gift_ids || []).length && !dL1.skipped_at && sL1.id === sL.id && sL1.opening_gift_id === gKeep && (await queueIds()).includes(dL.id), { dL1, sL1 });
  ok("§12 …the draft says why it changed, and the delete does not say the thank-you was cancelled",
    /^Changed after a gift was removed: the \$25 gift of [A-Z][a-z]{2} \d{1,2}, \d{4} is no longer on file/.test(dL1.amount_note || "") && !/thank-you was cancelled/.test((del.body && del.body.sentence) || ""),
    { note: dL1.amount_note, sentence: del.body && del.body.sentence });
  const s1 = await assertSurfacesAgree(ORG, { token: tok, soft: true, label: "MONEY-3 §12 after the delete" });
  const un = await api("POST", `/gifts/${gPay}/restore`, tok, {});
  const dL2 = await one(`SELECT * FROM thank_you_drafts WHERE id=$1`, [dL.id]), sL2 = await openStep(LOR);
  const s2 = await assertSurfacesAgree(ORG, { token: tok, soft: true, label: "MONEY-3 §12 after Undo" });
  // The truth check: the delete and its Undo make no surface disagree that agreed before (an earlier section's
  // fixture may already leave one; its words, numbers aside, are the same before, between and after).
  const shape = r => JSON.stringify([...new Set((r.diffs || []).map(x => String(x).replace(/[\d,.$]+/g, "#")))].sort());
  ok("§12 Undo puts the draft and the step back as they were, and the surfaces agree as they did before", un.status === 200 && dL2.gift_id === gPay
    && (dL2.also_gift_ids || []).includes(gKeep) && !dL2.amount_note && sL2.opening_gift_id === gPay && shape(s1) === shape(s0) && shape(s2) === shape(s0),
    { un: un.status, gift: dL2.gift_id === gPay, also: (dL2.also_gift_ids || []).includes(gKeep), note: dL2.amount_note, step: sL2.opening_gift_id === gPay, d0: shape(s0), d1: shape(s1), d2: shape(s2) });
  // One gift alone: its draft and step go with it (the cascade), as before.
  const solo = await person("Mirela Fenwright");
  const gS = await gift(solo, { amount: 20 });
  const dS = await draftOf(gS);
  await api("DELETE", `/gifts/${gS}`, tok);
  ok("§12 a gift's own draft and step go with it", !(await one(`SELECT id FROM thank_you_drafts WHERE id=$1`, [dS.id])).id && !(await openStep(solo)).id);

  // ── §13 W151: marked deceased ─────────────────────────────────────────────
  const MER = await person("Merrit Vanecourt");
  await api("POST", `/donors/${MER}/auto-email`, tok, { mode: "always", confirm: true });
  const ae0 = await one(`SELECT auto_email, auto_email_never FROM donors WHERE id=$1`, [MER]);
  ok("§13 fixture: Merrit is set to Always include", ae0.auto_email === true && ae0.auto_email_never === false, ae0);
  const gM = await gift(MER, { amount: 40 });
  const dM = await draftOf(gM), tM = await stepTask(MER);
  const mark = await api("POST", `/donors/${MER}/deceased`, tok, {});
  const dM1 = await draftOf(gM), tM1 = await one(`SELECT done FROM tasks WHERE id=$1`, [tM.id]);
  const ae1 = await one(`SELECT auto_email, auto_email_never FROM donors WHERE id=$1`, [MER]);
  const nm = (await api("GET", `/insights/donor/${MER}`, tok)).body || {};
  ok("§13 marked deceased: the thank-you task closes and its draft leaves the queue with it", mark.status === 200 && tM1.done === 1
    && dM1.retired_reason === "deceased" && !!dM1.skipped_at && !(await queueIds()).includes(dM.id), { mark: mark.body, tM1, dM1 });
  ok("§13 …Automatic emails are Never, and the sentence says both", ae1.auto_email === false && ae1.auto_email_never === true
    && /thank-you draft taken out of the queue/.test((mark.body && mark.body.sentence) || "") && /automatic emails set to Never/.test((mark.body && mark.body.sentence) || ""),
    { ae0, ae1, sentence: mark.body && mark.body.sentence });
  ok("§13 …the Next move says why nothing is suggested, never 'thank them'", !!(nm.after && nm.after.deceased) && /Marked deceased/.test((nm.after && nm.after.why) || "")
    && !(nm.after && nm.after.thank), nm.after);
  const undo = await api("POST", `/donors/${MER}/not-deceased`, tok, {});
  const dM2 = await draftOf(gM), ae2 = await one(`SELECT auto_email, auto_email_never FROM donors WHERE id=$1`, [MER]);
  ok("§13 'Undo: they're not deceased' puts the draft back in the queue and Automatic emails back as they were", undo.status === 200
    && !dM2.skipped_at && !dM2.retired_reason && (await queueIds()).includes(dM.id) && ae2.auto_email === ae0.auto_email && ae2.auto_email_never === ae0.auto_email_never,
    { undo: undo.body, dM2, ae0, ae2 });
}

module.exports = { money3TaskDraft };
