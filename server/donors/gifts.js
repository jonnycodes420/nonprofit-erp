// server/donors/gifts.js — gifts, pledges, receipts, soft credits and designations.
//
// SPLIT-1: moved VERBATIM from routes/crm.js. Nothing in it changed.
//
// routes/crm.js mounts it: each router below sits inside crm.js's r0 or r1 at the
// place its routes held in the one file, so Express tries them in the same order.
// mount() runs once at the end of boot with server.js's ctx and what the helper
// modules hand back. A relative require() or import() reads from this folder.
// Tests read it through readSource("server.js") (scripts/lib/readSource.js).
const express = require("express");
const SIG = require("../core/signals");   // SIGNALS-1
const GSIG = require("./giftSignals");   // SIGNALS-1
const { newId } = require("../shared/newId");   // IDS-1: every new row id is prefix + 20 hex
// FIX-11 Part 1 — the audit log's own vocabulary (the sentence a row reads as).
// The WRITING of a row happens in middleware/auditTrail.js and nowhere else.
const auditTrailMod = require("../shared/auditTrail");
const WNS = require("../core/whyNotSent");   // FIX-90 item 2: a send that did not go says why
const SEND_GATE = require("../mail/sendGate");   // SEND-GATE-1: a staff click is the confirm for one message
const TL = require("./timelineLine");
const NUM = require("../money/campaignMatch");
const RCE = require("./receiptEmail");   // FLOWS-1: a receipt or statement emailed only on its own click
const PW = require("../pledges/pledgeWrite");   // FIX-60: the one writer of a pledge and its installments
const EG = require("../events/eventGifts");   // GIFTS-1: the event a gift was given at
const GFL = require("./giftFundLines");   // GIFTS-2: a gift split across funds
const MOVE = require("./moveGift");   // FIX-212: everything that repeats a gift's amount and day moves with it
const GE = require("./giftEdit");   // SAFE-2 item 2: "Gift edited", no audit row for a save that changed nothing, the tribute's removal
const GA = require("./giftAsks");   // SAFE-6 item 2: the one step that asks before a person-typed gift
const KEPT = require("../core/keptFund");   // FIX-170
const { isLoss, noUndo } = require("../../shared/numbers/disputeRows");   // FIX-207
const { atTheGate } = require("../connections/giftGate");   // FIX-139

const routers = {
  r0: express.Router(),
  r1: express.Router(),
};
const giftForm = { body: null };   // QUICKADD-1: set at mount, read by server/donors/quickAdd.js

function mount(ctx) {
const {
  NOT_YOURS, SYS_AUTO, TF, UNDO_SECONDS, actor, allocateReceiptNumber, applyReceiptTokens, calcWealthScore,
  checkGiftExtras, checkWriteAccess, donorCreditTotals, donorMailDecision, donorPhotoUrl, editStamp,
  ensureOrgLedger, fireWorkflows, issueGiftReceipt, mayEditLogged, money, normalizeGiftDate, openGiftThread,
  orgForYears, orgOwns, orgTime, orgToday, orgTz, parseMoneyOrThrow, pledgeDisplayStatus,
  processPledgeInstallmentReminders, processPledgeReminders, query, recalcDonorSummary, recalcPledgePayment,
  recordAssetPointerHistory, recordAutoMove, recordGift, renderReceiptPdf, requireAdmin, requireAuth,
  resolveOrgBrandTheme, resolvePdfLogo, round2, run, runTx, sendPledgeReminderEmail, sendReceiptEmail,
  staffWho, storeChequeImage, toDollars, trashRow, uuid, withAdvisoryLock, withTransaction, wrap,
  writeGiftExtras, giftHooks, queueThankYouDraft,
} = ctx;
MOVE.mount({ recalcPledgePayment, queueThankYouDraft });
let app = routers.r0;
const RD = require("../receipts/drift");
const RP1 = require("../receipts/receiptParts");   // RECEIPTS-1: in-kind receipts describe the property

// POST /pledges/run-reminders — drive the sweep for the caller's org now
// (ops/test hook, the /nudges/run bar). {today} pins the date.
app.post("/pledges/run-reminders", requireAuth, requireAdmin, wrap(async (req, res) => {
  const today = (req.body && /^\d{4}-\d{2}-\d{2}$/.test(String(req.body.today))) ? String(req.body.today) : null;
  const out = await processPledgeInstallmentReminders({ orgId: req.user.orgId, today });
  res.json(out);
}));
// FIX-51 · ONE QUIET RULE. "Going quiet" is lapseRule.js and nothing else:
// Lapsing (last gift 9 to 12 months ago) and Lapsed (12 months and more).
// The 180-day clock that the going-quiet suggestion, the Communications
// segment and Home's re-engage list each kept is gone; each reads the rule.

// Auto-un-lapse: a lapsed donor just gave, so move them out of Lapsed to
// Steward automatically ("they just gave"), logged, editable. Called from every
// gift-insert path with the donor's PRE-gift stage. No-op unless they were
// lapsed. The UPDATE is guarded on stage='lapsed' so a concurrent human move
// can't be clobbered.
async function autoUnlapseOnGift(orgId, donorId, preStage) {
  if (preStage !== "lapsed") return false;
  const upd = await query(
    "UPDATE donors SET stage='steward', updated_at=NOW() WHERE id=? AND org_id=? AND stage='lapsed' RETURNING id",
    [donorId, orgId]);
  if (!upd.length) return false; // someone moved them first — respect it
  await recordAutoMove(orgId, donorId, "lapsed", "steward", "Auto: new gift after a year-long gap");
  return true;
}
app = routers.r1;

// QUICKADD-1: the body is kept as giftForm.body so "+ New person" (server/donors/quickAdd.js)
// records its gift through exactly this door, after the person is added.
// FIX-139: from the questions to the save is one turn at the gate, so two people saving the same gift can't both hear "no".
// FIX-242: the after-meeting form saves its money before its note (server/outreach/meetingMoney.js).
const { joinSaved } = require("../dataHealth/mergeGiftRows"), { followedNow, typedFor } = require("../../middleware/mergedGuard");   // FIX-251
const meetingMoneyRefused = (...a) => require("../shared/outbox").dep("meetingMoneyRefused")(...a);
app.post("/donors/:id/gifts", requireAuth, checkWriteAccess, wrap(giftForm.body = atTheGate(async (req, res, atGate) => {
  const { amount, date, type, notes, pledgeId } = req.body;
  // GIFTS-3 item 1: the body is read by the one reader the edit uses too
  // (giftShape.js): both spellings of every field, a method in its one name
  // (a blank one is stored as nothing), and a campaign named in words resolved
  // to the campaign it names or refused, never stored as loose text.
  const GS = require("./giftShape");
  const G = await GS.readGiftBody(req.body);
  let fundId = G.fundId || null;
  const cc = await GS.chosenCampaign(query, req.user.orgId, G);
  if (cc.error) return res.status(cc.status).json({ error: cc.error, code: cc.code });
  const campaignId = await KEPT.keptCampaign(query, req.user.orgId, cc.campaignId || null);   // FIX-170
  const paymentMethodIn = G.paymentMethod || null;
  // MONEY-1: the guard reads the money seam, not Number(): "$6,345.50" typed on
  // the form was refused as "A positive amount is required" (BUILD-88b fixed the
  // same guard on pledges). A negative keeps its own sentence (INPUT-1).
  { const neg = require("../money/negativeGift").giftAmountRefusal(money.toCents(amount)); if (neg) return res.status(400).json(neg); }
  if (amount === undefined || amount === null || String(amount).trim() === "") return res.status(400).json({ error: "A positive amount is required" });
  let typedCents;
  { let probe; try { probe = parseMoneyOrThrow(amount, "amount"); }
    catch (e) { return res.status(400).json({ error: e.message, code: e.code }); }
    if (probe <= 0) return res.status(400).json({ error: "A positive amount is required" });
    typedCents = probe; }
  const propIn = RP1.propertyFields(req.body);   // RECEIPTS-1: an in-kind gift says what it was
  if (RP1.inKindMissingDescription(type, propIn, notes)) return res.status(400).json({ error: RP1.IN_KIND_NEEDS_DESCRIPTION, code: "property_description" });

  const donorExists = await query(
    "SELECT id, stage FROM donors WHERE id = ? AND org_id = ?",
    [req.params.id, req.user.orgId]
  );
  if (!donorExists.length) return res.status(404).json({ error: "Donor not found" });
  { const no = await meetingMoneyRefused(req.user.orgId, req.params.id, req.body.idempotencyKey); if (no) return res.status(409).json(no); }   // FIX-242
  let preGiftStage = donorExists[0].stage;  // BUILD-22 auto-unlapse
  // SAFE-6 item 2: the two questions (far outside the pattern, already on file) are asked by the one step every
  // person-typed door calls (giftAsks.js), before any other refusal can hide them: a blank date refused first was
  // why the fleet's $750,000 was never asked about. On file is asked when the form says askIfOnFile; an API caller
  // that sends neither is asked only far outside, as before.
  await atGate.enter(req.user.orgId, typedCents);
  {
    const ask = await GA.askBeforeGift(query, { orgId: req.user.orgId, donorId: req.params.id, cents: typedCents, date: normalizeGiftDate(date),
      answers: GA.answersOf(req.body), replayKey: req.body.idempotencyKey, ask: { onFile: req.body.askIfOnFile === true } });   // FIX-75 item 2: the exact copy is asked of every caller
    if (ask) return res.status(409).json(ask); }
  await require("../shared/raceHold").at(`gift-gap:form:${req.user.orgId}`);
  // FIX-66 item 2: an admin's "Mark as unconfirmed" (More, on Record a gift) saves the gift outside every total.
  const unconfirm = await require("./giftUnconfirm").markFromForm(req);
  if (unconfirm.refused) return res.status(unconfirm.refused.status).json(unconfirm.refused.body);
  const amountAsked = unconfirm.marked || await GA.savedAnyway(query, { orgId: req.user.orgId, donorId: req.params.id, cents: typedCents, answers: GA.answersOf(req.body) });   // HONEST-16

  // Optional fund designation (the client's "Finance Fund" selector). Validated
  // org-scoped so a foreign fund id can't be pinned onto this gift's ledger row.
  // BUILD-21 Part 3: the gift carries its own fund and stamps the ledger ONCE
  // with it — replacing the old client behavior that logged the gift AND made a
  // second manual /finance/transactions call (the double-stamp bug).
  fundId = await KEPT.keptFund(query, req.user.orgId, fundId);   // FIX-170: a form opened before a merge
  if (fundId && !(await orgOwns("fin_funds", fundId, req.user.orgId))) {
    return res.status(404).json({ error: "Fund not found" });
  }

  // BUILD-32 — real campaign attribution. `campaign_id` is the structured
  // reference a thermometer/roll-up reads (fundraisingCampaignRows matches
  // campaign_id OR the legacy free-text campaign name). Validated org-scoped so
  // a foreign campaign id can't be pinned on. Optional (a gift may be
  // unattributed). We also copy the campaign NAME into the legacy `campaign`
  // text column so name-based reports/exports stay consistent.
  let campaignName = "";
  let effectiveCampaignId = campaignId;

  // Optional: this gift is a payment against a specific pledge — the "gift
  // recorded against it" stop condition (see processPledgeReminders()).
  // Validated up front so a stale/foreign pledgeId 400s before any insert.
  //
  // BUILD-72 Part 3 — an ALREADY-FULFILLED pledge still accepts payments. The
  // old `status='open'` filter rejected them, which is one of the three ways a
  // donor's money could fail to land: a final payment arriving after the pledge
  // was completed by an earlier one is a real event, and the brief is explicit
  // that an overpayment is neither capped nor rejected. It becomes surplus.
  // A WRITTEN-OFF pledge is still refused: that is a deliberate human decision
  // and a payment against it should be recorded as a plain gift instead.
  let pledgeRow = null;
  if (pledgeId) {
    const pledgeRows = await query(
      "SELECT * FROM pledges WHERE id=? AND donor_id=? AND org_id=? AND status IN ('open','fulfilled')",
      [pledgeId, req.params.id, req.user.orgId]
    );
    if (!pledgeRows.length) return res.status(400).json({ error: "This pledge is not open for this donor." });
    pledgeRow = pledgeRows[0];
    // Attribution FIX — a payment against a campaign-attributed pledge
    // inherits the pledge's campaign automatically (an explicit campaignId on
    // the gift still wins). This is how a pledge converts from the campaign's
    // "pledged" figure into its "raised" figure as payments arrive — the
    // pledge itself is never summed into raised.
    if (!effectiveCampaignId && pledgeRow.campaign_id) effectiveCampaignId = pledgeRow.campaign_id;
  }

  if (effectiveCampaignId) {
    const camp = await query("SELECT id, name, start_date, end_date FROM campaigns WHERE id=? AND org_id=?", [effectiveCampaignId, req.user.orgId]);
    if (!camp.length) return res.status(404).json({ error: "Campaign not found" });
    // NUMBERS-1 · a gift counts toward a campaign only inside its dates. A
    // campaign somebody chose is refused with the sentence; one inherited from
    // a pledge is simply not inherited, because nobody chose it.
    const refusal = normalizeGiftDate(date) ? NUM.campaignWindowRefusal(camp[0], normalizeGiftDate(date)) : null;
    if (refusal && campaignId) return res.status(400).json({ error: refusal, code: "campaign_window" });
    if (refusal) effectiveCampaignId = null;
    else campaignName = camp[0].name;
  }

  // GIFTS-1: the event this gift was given at, org-scoped like the fund.
  const eventIn = req.body.eventId || req.body.event_id || null;
  const giftEvent = eventIn ? await EG.eventOf(query, req.user.orgId, eventIn) : null;
  if (eventIn && !giftEvent) return res.status(404).json({ error: "Event not found" });
  // QUICKADD-1: the appeal and the fundraiser / giving page, org-scoped like the event.
  const attr = await require("./giftAttribution").checkAttribution(query, req.user.orgId, req.body);
  if (attr.error) return res.status(attr.status).json({ error: attr.error });

  const giftId = newId("g");
  const giftDate = normalizeGiftDate(date);              // enforce ISO YYYY-MM-DD
  if (!giftDate) return res.status(400).json({ error: "A valid gift date (YYYY-MM-DD) is required, an unparseable date is an error, never today's date." });
  // BUILD-73 Part 2 — the money seam. The comment that used to sit here said
  // "INTEGER column", which stopped being true at the cover-fees migration and
  // is the likeliest reason the rounding outlived its justification.
  let amt;
  try { amt = toDollars(parseMoneyOrThrow(amount, "amount")); }
  catch (e) { return res.status(400).json({ error: e.message, code: e.code }); }
  { const neg = require("../money/negativeGift").giftAmountRefusal(amt); if (neg) return res.status(400).json(neg); }   // INPUT-1
  // IMPORT-11, SAFE-5: the far-outside and on-file questions were asked here; SAFE-6 asks them above (giftAsks.js).

  // PLEDGES-2 · A PAYMENT ABOVE WHAT IS STILL OWED ASKS (W-1107-Finance-25X):
  // record what is over as an extra gift, or reduce the payment to the balance.
  // Nothing is written until the person has said which.
  let extraCents = 0;
  if (pledgeRow) {
    const over = await require("./pledgePayments").overBalance(req.user.orgId, pledgeRow.id, Math.round(amt * 100));
    const how = req.body.overBalance;
    if (over && !over.choices.includes(how))
      return res.status(409).json({ error: "over_balance", code: "over_balance", sentence: over.sentence, choices: over.choices,
                                    balance: over.balanceCents / 100, extra: over.extraCents / 100 });
    if (over && Array.isArray(req.body.fundLines) && req.body.fundLines.length)
      return res.status(400).json({ error: "Record the pledge payment first, then split the extra gift across funds.", code: "over_balance_split" });
    if (over && over.balanceCents === 0) pledgeRow = null;   // nothing owed: the whole payment is a plain gift
    else if (over) { if (how === "extra_gift") extraCents = over.extraCents; amt = toDollars(over.balanceCents); }
  }

  // GIFTS-2: "Split across funds". Two or more lines, each a fund of this org's,
  // adding up to the gift to the cent, checked before the gift exists.
  let fundLines = null;
  if (Array.isArray(req.body.fundLines) && req.body.fundLines.length) {
    const ck = await GFL.checkLines(query, req.user.orgId, amt, req.body.fundLines);
    if (ck.notFound) return res.status(404).json({ error: ck.error });
    if (ck.error) return res.status(400).json({ error: ck.error, code: "fund_lines" });
    fundLines = ck.lines;
    if (ck.fundId) fundId = ck.fundId;   // FIX-170: its parts are one fund now
  }

  // §1.1 F-3 — client-generated idempotency key, enforced by uq_gifts_idem at
  // the DATABASE (not an app-layer check). A double-tapped Save, a replayed
  // request, or 50 parallel identical submits produce exactly one gift row;
  // every replay returns the original gift with duplicate:true and runs ZERO
  // side effects (no donor delta, no ledger stamp, no interaction, no
  // workflow fire, no pledge application).
  const idemKey = typeof req.body.idempotencyKey === "string" && req.body.idempotencyKey.trim()
    ? req.body.idempotencyKey.trim().slice(0, 128) : null;

  // BUILD-98 Part 1 — soft credits, a tribute, an expected match. All checked
  // before the gift exists: a refused extra refuses the gift.
  let giftExtras = null;
  if (req.body.softCredits || req.body.tribute || req.body.match) {
    const ck = await checkGiftExtras(req.user.orgId, req.params.id, Math.round(amt * 100),
      { softCredits: req.body.softCredits, tribute: req.body.tribute, match: req.body.match });
    if (ck.notFound) return res.status(404).json({ error: "Donor not found" });
    if (ck.errors) return res.status(400).json({ error: ck.errors.join("; ") });
    giftExtras = ck.extras;
  }

  await joinSaved(req, "gifts", giftId);   // FIX-251: typed for somebody merged away since, so undoing that merge gives it to them
  // BUILD-88a A.1 — THROUGH THE ONE FUNCTION. The insert, the donor rollup,
  // the ledger stamp and the timeline entry all lived here as four separate
  // statements, each with its own idea of a gift; they are recordGift's now.
  const written = await recordGift({
    orgId: req.user.orgId, donorId: req.params.id, typedFor: typedFor(req), giftId, amount: amt, date: giftDate,
    type: type || "cash", campaign: campaignName || "", campaignId: effectiveCampaignId || null,
    notes: notes || "", fundId: fundLines ? fundLines[0].fundId : (fundId || null), fundLines, paymentMethod: paymentMethodIn,
    pledgeId: pledgeRow ? pledgeRow.id : null, idempotencyKey: idemKey, conflict: "idempotency",
    eventId: giftEvent ? giftEvent.id : null,
    appealId: attr.appealId, givingPageId: attr.givingPageId, peerFundraiserId: attr.peerFundraiserId,
    actorId: actor(req).id, actorName: actor(req).name, source: "gift_form", ...propIn,
    anonymous: G.anonymous === true,   // GIFTS-3 item 6
    amountAsked, onSaved: atGate.leave,
    extras: giftExtras, thread: { id: req.user.userId, name: actor(req).name },
  });
  atGate.leave();
  if (await followedNow(req, res, written)) preGiftStage = "lapsed";   // the move below asks the person it is for now · FIX-251: merged, or a merge undone, while it was being saved
  if (written.duplicate) {
    const dupGift = await query("SELECT * FROM gifts WHERE org_id=? AND idempotency_key=?", [req.user.orgId, idemKey]);
    const dupDonor = await require("../auth/portfolio").asSeen(req.user, req.user.orgId, await query("SELECT * FROM donors WHERE id=? AND org_id=?", [req.params.id, req.user.orgId]));
    return res.status(200).json({ gift: dupGift[0] || null, donor: dupDonor[0] || null, duplicate: true });
  }
  if (G.thanked === true) await require("./giftThankedBox").markThankedOnCreate(run, req.user.orgId, giftId, actor(req));   // THANKS-1: the box she ticked
  // PLEDGES-2: what was over the balance, as its own gift through the one gift path.
  let extraGift = null;
  if (extraCents > 0) {
    const extraId = newId("g");
    await joinSaved(req, "gifts", extraId);   // FIX-251
    let extra;
    try { extra = await recordGift({
      orgId: req.user.orgId, donorId: req.params.id, typedFor: typedFor(req), giftId: extraId, amount: toDollars(extraCents), date: giftDate,
      type: type && type !== "pledge payment" ? type : "cash", campaign: campaignName || "", campaignId: effectiveCampaignId || null,
      notes: "Given over the pledge balance.", fundId: fundId || null, paymentMethod: paymentMethodIn,
      idempotencyKey: idemKey ? `${idemKey}:extra`.slice(0, 128) : null, conflict: "idempotency", applyInstallment: false,
      eventId: giftEvent ? giftEvent.id : null, actorId: actor(req).id, actorName: actor(req).name, source: "gift_form", amountAsked,
    }); }
    catch (e) {   // FIX-283: erased between the two, so the first is on the books and this one is refused
      const REFUSED = require("../erasure/refused");
      if (!REFUSED.isErased(e)) throw e;
      return res.status(410).json(REFUSED.answer(await REFUSED.dayOf(req.user.orgId, e), null, `The ${require("../money/cents").formatCents(Math.round(amt * 100))} before it was saved, and stays on your books.`));
    }
    await followedNow(req, res, extra);
    extraGift = extra.gift || null;
  }
  if (pledgeRow) {
    // §1.2 F-5 — apply the PAID amount against the pledge balance; a partial
    // payment leaves the pledge open with an honest remaining balance.
    await recalcPledgePayment(pledgeRow.id, req.user.orgId);
  }
  const giftRows  = [fundLines ? (await query("SELECT * FROM gifts WHERE id=?", [giftId]))[0] : written.gift];
  const donorRows = await require("../auth/portfolio").asSeen(req.user, req.user.orgId, await query("SELECT * FROM donors WHERE id = ?", [req.params.id]));   // FIX-232
  calcWealthScore(req.params.id, req.user.orgId).catch(e => console.error("score recalc:", e.message));
  // BUILD-22 — a lapsed donor who just gave auto-moves out of Lapsed to Steward
  // (logged move + timeline entry, editable). No-op unless they were lapsed.
  await autoUnlapseOnGift(req.user.orgId, req.params.id, preGiftStage).catch(e => console.error("[smart-move] unlapse:", e.message));
  // BUILD-13 workflows — a manually-logged gift fires gift_received too (new-
  // donor + major-gift recipes). gift_count===1 after this insert means it was
  // the donor's first gift. Idempotent per giftId; fire-and-forget.
  fireWorkflows(req.user.orgId, "gift_received", {
    dedupKey: `gift:${giftId}`, donorId: req.params.id, giftId, amount: amt,
    isFirstGift: (donorRows[0]?.gift_count || 0) === 1, entityType: "gift", entityId: giftId,
  }).catch(e => console.error("[workflow] gift_received:", e.message));
  const fulfilledPledgeRows = pledgeRow ? await query(
    `SELECT p.*, COALESCE(pp.paid,0) AS paid_amount, GREATEST(p.amount - COALESCE(pp.paid,0), 0) AS balance,
            GREATEST(COALESCE(pp.paid,0) - p.amount, 0) AS surplus
     FROM pledges p
     LEFT JOIN ${require("../../shared/numbers/pledges").PAID_BY_PLEDGE} pp
       ON pp.pledge_id = p.id
     WHERE p.id=?`, [req.user.orgId, pledgeRow.id]) : [];
  // BUILD-72 Part 3 — the response a payment returns says what the payment DID:
  // remaining balance, or the surplus if the donor overpaid.
  const fp = fulfilledPledgeRows[0] || null;
  const fpOut = fp ? (() => {
    const paid = round2(parseFloat(fp.paid_amount) || 0);
    const amount = round2(parseFloat(fp.amount) || 0);
    const surplus = round2(parseFloat(fp.surplus) || 0);
    return { ...fp, paid, balance: round2(parseFloat(fp.balance) || 0), surplus, overpaid: surplus > 0,
             displayStatus: pledgeDisplayStatus(paid, amount, fp.status) };
  })() : null;
  // BUILD-81 — a live gift is a touch: it opens a thread whose next step is
  // "Thank" (+2 days) unless the donor already has one open: recordGift's
  // `thread` above, opened by the gift's journeys handler after the journeys
  // have had their turn (JOBS-1). The gift itself never waits.
  res.status(201).json({ gift: giftRows[0], donor: donorRows[0], pledge: fpOut, ...(extraGift ? { extraGift } : {}) });
})));

const GIFT_CHANGED = "This gift changed while you were editing it. Open it again to see it as it is now.";
app.put("/gifts/:id", requireAuth, wrap(async (req, res) => {
  // GIFTS-3 item 1: the same reader as the gift form's POST (giftShape.js), so
  // the edit takes every field the form does. Absent = keep; null or "" = clear.
  const GS = require("./giftShape");
  const G = await GS.readGiftBody(req.body);
  const { amount, date, type, notes } = G;
  let fund_id = G.fundId;
  const payment_method = G.paymentMethod, thanked = G.thanked === undefined ? null : G.thanked;   // THANKS-1
  const campaign = undefined;   // a campaign is chosen by id; one named in words is resolved (giftShape)
  const existing = await query("SELECT * FROM gifts WHERE id=? AND org_id=?", [req.params.id, req.user.orgId]);
  if (!existing.length) return res.status(404).json({ error: "Gift not found" });
  if (isLoss(existing[0])) return res.status(409).json({ error: "dispute_row", message: noUndo(null) });   // FIX-207
  const editedFrom = await GE.snapshot(req.user.orgId, req.params.id);   // SAFE-2 item 2: what it was, for "Gift edited"
  const cc = await GS.chosenCampaign(query, req.user.orgId, G);
  if (cc.error) return res.status(cc.status).json({ error: cc.error, code: cc.code });
  const campaignId = await KEPT.keptCampaign(query, req.user.orgId, cc.campaignId);   // FIX-170
  // QUICKADD-1's appeal and fundraiser / giving page, editable now as on the form.
  const attrSent = G.appealId !== undefined || G.givingPageId !== undefined || G.peerFundraiserId !== undefined;
  const attr = attrSent ? await require("./giftAttribution").checkAttribution(query, req.user.orgId, G) : null;
  if (attr && attr.error) return res.status(attr.status).json({ error: attr.error });
  // §1 tenant isolation: a foreign fund id must not be pinned onto this gift
  // (it would surface another org's fund name in fund-affinity/reports JOINs).
  fund_id = await KEPT.keptFund(query, req.user.orgId, fund_id);   // FIX-170
  if (!(await orgOwns("fin_funds", fund_id, req.user.orgId))) return res.status(404).json({ error: "Fund not found" });
  const g = existing[0];
  // BUILD-32 — campaign attribution editable. A non-null campaignId is validated
  // org-scoped; passing "" / null explicitly clears attribution. Undefined leaves
  // the existing value untouched. When set, the legacy name column is kept in sync.
  let newCampaignId = g.campaign_id, newCampaign = campaign !== undefined ? campaign : g.campaign;
  if (campaignId !== undefined) {
    if (campaignId) {
      const camp = await query("SELECT id, name, start_date, end_date FROM campaigns WHERE id=? AND org_id=?", [campaignId, req.user.orgId]);
      if (!camp.length) return res.status(404).json({ error: "Campaign not found" });
      // NUMBERS-1 · choosing a campaign for a gift dated outside it is refused
      // with the sentence. A date edit alone keeps the attribution, and the
      // gift then counts toward nothing (campaignMatch.js).
      const refusal = NUM.campaignWindowRefusal(camp[0], (date && normalizeGiftDate(date)) || g.date);
      if (refusal) return res.status(400).json({ error: refusal, code: "campaign_window" });
      newCampaignId = camp[0].id; newCampaign = camp[0].name;
    } else {
      // BUILD-43 (state-diff harness finding): an explicit clear must clear
      // the legacy NAME column too — the read side matches `campaign_id OR
      // campaign=name`, so leaving the synced name behind kept the gift
      // attributed forever and made clearing impossible. A caller that
      // deliberately sends a free-text `campaign` name alongside keeps it.
      newCampaignId = null;
      if (campaign === undefined) newCampaign = null;
    }
  }
  // BUILD-73 Part 2 — THIS is the path the audit was written for: it rounds any
  // gift, including one carrying a stripe_payment_id, so a $33.33 online gift
  // whose campaign was corrected in the UI came back out as $33.
  let newAmt = g.amount;
  if (amount !== undefined) {
    try { newAmt = toDollars(parseMoneyOrThrow(amount, "amount")); }
    catch (e) { return res.status(400).json({ error: e.message, code: e.code }); }
    // INPUT-1: an edit can't turn a gift negative; a refund row keeps its sign.
    if (!g.refund_of) { const neg = require("../money/negativeGift").giftAmountRefusal(newAmt); if (neg) return res.status(400).json(neg); }
    // IMPORT-11: raised far outside the pattern, it asks first; her usual includes this gift as it stood
    if (!g.refund_of && req.body.confirmFarOutside !== true && Number(newAmt) > Number(g.amount)) { const ask = await require("../../shared/numbers/giftOutlier").askFor(query, { orgId: req.user.orgId, donorId: g.donor_id, cents: Math.round(newAmt * 100) }); if (ask) return res.status(409).json(ask); }
  }
  // GIFTS-1: the event is editable; "" or null clears it, undefined keeps it.
  const eventIn = req.body.eventId !== undefined ? req.body.eventId : req.body.event_id;
  let newEventId = g.event_id || null;
  if (eventIn !== undefined) {
    const ev = eventIn ? await EG.eventOf(query, req.user.orgId, eventIn) : null;
    if (eventIn && !ev) return res.status(404).json({ error: "Event not found" });
    newEventId = ev ? ev.id : null;
  }
  const newDate = date ? normalizeGiftDate(date) : g.date;                       // enforce ISO
  if (date && !newDate) return res.status(400).json({ error: "A valid gift date (YYYY-MM-DD) is required, an unparseable date is an error, never today's date." });
  // GIFTS-2: the fund lines. Sent as a list of two or more: replaced, and they
  // must add up to the gift's (new) amount. Sent empty or null: the split is
  // cleared and the gift is on its one fund again. Not sent: kept, and they
  // must still add up, so an amount edit on a split gift carries its lines.
  const partsRead = await GFL.partsOf(query, req.user.orgId, req.params.id);   // FIX-264: held against what they are once it is this save's turn
  const linesIn = req.body.fundLines;
  let linesOut;   // undefined = leave alone, [] = clear, [...] = replace
  if (Array.isArray(linesIn) && linesIn.length) {
    const ck = await GFL.checkLines(query, req.user.orgId, newAmt, linesIn);
    if (ck.notFound) return res.status(404).json({ error: ck.error });
    if (ck.error) return res.status(400).json({ error: ck.error, code: "fund_lines" });
    linesOut = ck.lines || [];
    if (ck.fundId) fund_id = ck.fundId;   // FIX-170: its parts are one fund now
  } else if (linesIn === null || (Array.isArray(linesIn) && !linesIn.length)) {
    linesOut = [];
  } else {
    const held = (await MOVE.linesOf(req.user.orgId, [req.params.id])).get(req.params.id) || [];
    if (held.length === 1) {   // FIX-264: one line alone is no split
      if (fund_id === undefined) fund_id = held[0].fund_id;
      linesOut = [];
    } else if (held.length) {
      // FIX-227: only a CHANGED amount has to come with its parts. Lowered in Stripe's own page, a gift is less than they add up to, and every reader cuts it by them
      const refusal = Math.round(newAmt * 100) === Math.round(g.amount * 100) ? null : MOVE.splitRefusal(Math.round(newAmt * 100), held);
      if (refusal) return res.status(400).json({ error: refusal, code: "fund_lines" });
      if (fund_id !== undefined && fund_id !== g.fund_id) linesOut = [];   // a single fund chosen ends the split
    }
  }
  // BUILD-27 concurrency (concurrency2 "torn write" fix): serialize this gift's
  // edit → donor-recalc → ledger-stamp trio under a per-gift advisory lock, the
  // same primitive the import/webhook-donor dedup paths use. recalcDonorSummary
  // is a read-modify-write (SELECT SUM → UPDATE donors) and the ledger UPDATE is
  // a bare write, so two simultaneous edits to the SAME gift could interleave
  // into gift=900 / donor=900 / ledger=700 (the three writes torn apart). With
  // the lock the last writer wins all three, so donor total AND the ledger stamp
  // always equal the winning gift amount. NB a single user's double-tapped Save
  // is safe without this (both requests carry the same amount → they converge);
  // the torn state needs two DIFFERENT target amounts, i.e. two concurrent
  // editors — a P1 coherence race, not P0 single-user corruption.
  const fundMoved = fund_id !== undefined && (fund_id || null) !== (g.fund_id || null);   // MONEY-5 item 5
  let refused = null, unticked = false;
  // FIX-212: the gift and everything that repeats it are one transaction, so a stop halfway leaves none of it.
  const generalFund = fundMoved && !fund_id ? (await ensureOrgLedger(req.user.orgId, { heal: true })).genFundId : null;
  const rows = await withAdvisoryLock(`gift:${req.params.id}`, () => SIG.together(async () => {
      // FIX-209: a decision in "Rows that may not be gifts" may have taken this gift out, or part of it, since it was read
      const SPLITS = require("../core/splitFunds"), refunds = await SPLITS.refundIds(query, req.user.orgId, [req.params.id]);   // FIX-227: held with it, as a merge holds them
      const held = (await require("./manyGifts").holdWithPeople(query, req.user.orgId, [req.params.id, ...refunds])).gifts.find(x => x.id === req.params.id);
      if (!held) { refused = [404, { error: "Gift not found" }]; return []; }
      g.donor_id = held.donor_id;   // FIX-212: its giver may have been merged since it was read
      const parts = await GFL.partsOf(query, req.user.orgId, req.params.id);
      if (!GFL.stillFits({ fund_id: g.fund_id, parts: partsRead }, { fund_id: held.fund_id, parts }, { fund_id, linesOut })) { refused = [409, { error: "gift_changed", message: GIFT_CHANGED }]; return []; }
      if (Number(held.quid_pro_quo_value || 0) !== Number(g.quid_pro_quo_value || 0)) { refused = [409, { error: "gift_changed", message: GIFT_CHANGED }]; return []; }
      // FIX-212: an import, or another tab, moved its amount or day since: this save would put the old one back unseen. A Save pressed twice says what is there already.
      const now0 = [Math.round(held.amount * 100), String(held.date || "").slice(0, 10)].join(), was0 = [Math.round(g.amount * 100), String(g.date || "").slice(0, 10)].join(), to0 = [Math.round(newAmt * 100), String(newDate || "").slice(0, 10)].join();
      if (now0 !== was0 && now0 !== to0) { refused = [409, { error: "gift_changed", message: GIFT_CHANGED }]; return []; }
      unticked = thanked === false && await require("../core/meetingRecord").isThanked(g.id);   // FIX-285: the form always sends its box
      if (thanked !== undefined && thanked !== null) await require("../../shared/numbers/thanks").moveOldLetter(run, req.user.orgId, req.params.id);   // FIX-156: the form always sends its box, and an edit is not an answer about the letter
      // FIX-212: what she didn't send stays as it stands now, not as it was read: two campaigns merged meanwhile moved this gift
      if (newCampaignId === g.campaign_id && newCampaign === g.campaign) { newCampaignId = held.campaign_id; newCampaign = held.campaign; }
      if (eventIn === undefined) newEventId = held.event_id || null;
      const [now] = await query(
      `UPDATE gifts SET amount=?,date=?,type=?,campaign=?,campaign_id=?,event_id=?,notes=?,fund_id=?,payment_method=?,
              ${require("./giftThankedBox").THANKED_BOX_SET},   -- THANKS-1: the "Thanked" box is the thank-you clock
              scheduled_on=?,   -- TRUTH-6: a date moved after today makes it scheduled; one moved to today or before, a gift
              property_description=?, stock_shares=?, stock_ticker=?,   -- RECEIPTS-1
              appeal_id=?, giving_page_id=?, peer_fundraiser_id=?, anonymous=?   -- GIFTS-3
        WHERE id=? AND org_id=? RETURNING *`,
      [newAmt, newDate, require("../money/giftTypeStored").storedGiftType(type||held.type, payment_method!==undefined?payment_method:held.payment_method), newCampaign, newCampaignId, newEventId,
       notes!==undefined?notes:held.notes, fund_id!==undefined?fund_id:held.fund_id,
       payment_method!==undefined?payment_method:held.payment_method,
       ...require("./giftThankedBox").thankedBoxArgs(thanked, actor(req)),
       require("../../shared/numbers/scheduled").scheduledOn(newDate, orgToday(await orgTz(req.user.orgId))),   // ORG_TZ_SEAM_OK
       ...RP1.propertyValues(RP1.propertyFields(req.body), held),
       G.appealId !== undefined ? attr.appealId : (held.appeal_id || null),
       attrSent && (G.givingPageId !== undefined || G.peerFundraiserId !== undefined) ? attr.givingPageId : (held.giving_page_id || null),
       G.peerFundraiserId !== undefined || G.givingPageId !== undefined ? attr.peerFundraiserId : (held.peer_fundraiser_id || null),
       G.anonymous !== undefined ? G.anonymous : held.anonymous === true,
       req.params.id, req.user.orgId]
    );
    if (now) await GSIG.changed(req.user.orgId, "edited", g, now, actor(req));   // SIGNALS-1: the edit and what it tells, one transaction
    if (now && thanked === true) await GSIG.thanked(req.user.orgId, now.id, actor(req), async () => now);   // FIX-70: its thank-you task and step close with it
    if (now && thanked === false) await GSIG.unthanked(req.user.orgId, now.id, actor(req));
    await require("./giftConfirm").afterAmountEdit({ query, run }, { orgId: req.user.orgId, g, newCents: Math.round(newAmt * 100), answers: GA.answersOf(req.body) });   // HONEST-16
    // BUILD-43: soft credits, the giver's totals and the gift's line in the books follow it (moveGift.js).
    // NUMBERS-2: a fund cleared on the gift moves its ledger stamp to the general fund, where recordGift puts a gift with no
    // fund. MONEY-5 item 5: only a fund she CHANGED moves the stamp. An untouched save of a gift with no fund sends its
    // empty fund back, and that is not a choice of the default fund.
    if (now) await MOVE.carry(req.user.orgId, [{ before: held, after: now, amount: true, date: true, fundId: fundMoved ? fund_id || generalFund : null }]);
    // F-5: an amount edit on a pledge-linked payment changes the pledge's paid
    // total — recompute (may fulfill, may reopen; canceled never resurrected).
    if (linesOut !== undefined) await GFL.writeLines(run, req.user.orgId, req.params.id, linesOut, actor(req));
    // FIX-227: its refunds go where it went, and only when it went somewhere: its fund, or its parts
    if (now && ((fund_id !== undefined && (fund_id || null) !== (held.fund_id || null)) || (linesOut !== undefined && await GFL.partsOf(query, req.user.orgId, req.params.id) !== parts))) await SPLITS.refundsFollow(query, run, req.user.orgId, [req.params.id]);
    if (now && (now.campaign_id !== held.campaign_id || now.campaign !== held.campaign)) await require("../money/campaignByName").refundsWith(run, req.user.orgId, [req.params.id]);   // FIX-124
    await MOVE.pledges(req.user.orgId, [g.pledge_id]);
    // SAFE-2 item 2: a "Gift edited" line naming what moved; a save that moved nothing leaves no audit row.
    await GE.recordEdit(req, editedFrom, await GE.snapshot(req.user.orgId, req.params.id));
    return query("SELECT * FROM gifts WHERE id=?", [req.params.id]);
  }));
  if (refused) return res.status(refused[0]).json(refused[1]);
  // FIX-170: the fund or the campaign it was just put on was merged at that same moment
  const followed = rows[0] && await KEPT.settle(req.user.orgId, req.params.id, [fund_id, rows[0].fund_id, ...(linesOut || []).map(l => l.fundId)], rows[0].campaign_id);
  if (followed) rows[0] = followed;
  // FIX-285: thanked no longer, so it waits again. Once the save is in, never inside it: a meeting's note holds the same step and gift (contactStep.js).
  if (unticked) await require("../shared/outbox").dep("giftWaitsAgain")(req.user.orgId, g.donor_id, g.id, actor(req)).catch(e => console.error("[gift-edit] waits again:", e.message));
  // LEDGER-1 · AN EDIT MOVES EVERY FIGURE. The thank-you waiting on this gift
  // was written about the old amount, fund and date: an unsent, unskipped
  // draft is written again from the gift as it now stands (a sent letter is
  // never touched). Then the one after-change step, as every gift door runs
  // it: this year, the household, the rhythm, groups and the stored Home figures.
  await MOVE.redraft(req.user.orgId, [req.params.id]).catch(e => console.error("[gift-edit] redraft:", e.message));
  await require("../effects/afterChange").afterChange(req.user.orgId, [g.donor_id], { door: "gift_form", recalc: false })
    .catch(e => console.error("[gift-edit] after-change:", e.message));
  // POLISH-9 (W-1107-Finance-04X): the edited screen draws from this answer, never
  // the old number for the second it takes a re-read to land.
  let figures = null;   // never a reason the save itself fails
  try { figures = await require("./routes").donorProfileFigures(req.user.orgId, g.donor_id, orgToday(await orgTz(req.user.orgId))); }   // ORG_TZ_SEAM_OK
  catch (e) { console.error("[gift-edit] figures:", e.message); }
  res.json(figures ? { ...rows[0], figures } : rows[0]);
}));

app.delete("/gifts/:id", requireAuth, wrap(async (req, res) => {
  const existing = await query(`SELECT g.*, ${require("../../shared/numbers/thanks").THANKED("g")} AS thanked FROM gifts g WHERE g.id=? AND g.org_id=?`, [req.params.id, req.user.orgId]);   // FIX-156: a receipt or a tax letter is not a thank-you
  if (!existing.length) return res.status(404).json({ error: "Gift not found" });
  const g = existing[0];
  // SECURE-1: a gift is money. The person who entered it may take it back, and
  // so may an admin; nobody else (the pledge delete below already worked so).
  if (!(await mayEditLogged(req, g))) return res.status(403).json(NOT_YOURS);
  if (isLoss(g)) return res.status(409).json({ error: "dispute_row", message: noUndo(null) });   // FIX-207: only the bank takes it away

  // MONEY-4: a gift with a refund recorded against it stays, with its refund:
  // deleting it would leave the refund's negative row standing alone in every total.
  // FLOWS-14 (W-1115-Finance-07X): …unless she asks for both, "Delete the gift and its refund"
  // (?withRefunds=1): the refunds go in the same transaction as the gift (refundPairs.js).
  const PAIRS = require("./refundPairs");
  const withRefunds = String(req.query.withRefunds || "") === "1";
  const [refunded] = await query("SELECT COUNT(*)::int AS n FROM gifts WHERE org_id=? AND refund_of=?", [req.user.orgId, req.params.id]);
  if (refunded && refunded.n > 0 && !withRefunds) return res.status(409).json({ error: "has_refunds", refunds: refunded.n,
    message: PAIRS.PAIR_WORDS.refused, pairButton: PAIRS.PAIR_WORDS.button });
  let refundsRemoved = 0;

  // A receipt is a legal artifact — a gift with an ACTIVE receipt can't be
  // silently deleted out from under it (was an unhandled FK violation).
  // Void the receipt first (POST /receipts/:id/void), then delete.
  const activeReceipts = await query(
    "SELECT id, receipt_number, sent_at FROM receipts WHERE gift_id=? AND org_id=? AND type='gift' AND voided_at IS NULL",
    [req.params.id, req.user.orgId]
  );
  if (activeReceipts.length) {
    return res.status(409).json({
      error: "receipt_active",
      message: `This gift has an issued tax receipt (#${activeReceipts[0].receipt_number}). Void the receipt first, then delete the gift.`,
      // LAG-1: the profile asks "Void the receipt first?" and, on her yes, voids these and deletes.
      receiptIds: activeReceipts.map(r => r.id), receiptNumber: activeReceipts[0].receipt_number,
      receiptSent: activeReceipts.some(r => !!r.sent_at),   // THANKS-1: the dialog says "sent" only when it was
    });
  }

  // FIX-10 Part C — how many of this gift's own tasks the delete voided, so the
  // timeline note can say it. Declared above the block that assigns it.
  let voidedTaskCount = 0;
  let stoppedJourneys = [];   // FLOWS-11: the journeys this gift started, stopped with it
  const GDU = require("./giftDeleteUndo");   // THANKS-1 item 3: a Recent changes line with Undo, never a timeline note
  let removedLine = null;
  // BUILD-27 concurrency: serialize the whole delete → donor-recalc under the
  // SAME per-gift advisory lock PUT /gifts/:id takes, so a concurrent edit and
  // delete of the SAME gift can't tear the donor total apart from the ledger.
  let gone = false, asks = null;
  const TERM = require("../core/renewalBack"), STARTS = require("../core/giftStarts"), answered = String(req.query.membership || ""), asked = String(req.query.asked || "");   // FIX-272
  await withAdvisoryLock(`gift:${req.params.id}`, async () => {
  await withTransaction(async (client) => {
    const _db = require("../../db"), _fx = require("../effects/writeEffects").onClient(client, _db.queryTx, _db.runTx);
    await TERM.turn(_fx, req.user.orgId, { giftId: req.params.id });
    // FIX-309: the person, then the gift, as a refund does. What goes is the gift as it is now, on the person it is on now (a merge).
    const { gifts: [held] } = await require("./manyGifts").holdWithPeople(_fx.query, req.user.orgId, [req.params.id]);
    // FIX-209: marked Not a gift since it was read, it has its own Undo; a second one here would bring the money back twice
    if (!held) { gone = true; return; }
    Object.assign(g, held, { thanked: await require("../core/thanksOwed").isThanked(_fx.query, req.user.orgId, held.id) });   // FIX-212: whoever has it now is recounted, as is the pledge it pays now
    const snap = await GDU.snapshot(_fx, req.user.orgId, req.params.id);   // THANKS-1: before anything is detached
    // FIX-272: the membership it paid for, as she answered; a question that has come up since she was asked is asked now.
    if ((asks = await TERM.ask(_fx, req.user.orgId, req.params.id, "delete", { answer: answered, asked }))) return;
    const term = answered === "cancel" ? await TERM.settle(_fx, req.user.orgId, req.params.id, actor(req), asked) : { kept: null, words: "" };
    if (snap && term.kept) snap.membership = term.kept;
    // Clear the fulfilled_gift_id FK before the gift row goes (F-5: whether
    // the pledge actually reopens is decided AFTER the delete by
    // recalcPledgePayment — remaining payments may still cover it).
    await runTx(client,
      `UPDATE pledges SET fulfilled_gift_id=NULL, updated_at=NOW()
       WHERE fulfilled_gift_id=? AND org_id=?`,
      [req.params.id, req.user.orgId]);
    // BUILD-33: the gift's own ledger stamp goes with it. "Every gift stamps
    // fin_transactions exactly once" (uq_fin_txns_gift) — zero gifts, zero
    // stamps; leaving the row would inflate Cash on Hand with money from a
    // gift that no longer exists anywhere. Manual/expense rows (gift_id NULL)
    // are untouched.
    await runTx(client, "DELETE FROM fin_transactions WHERE gift_id=? AND org_id=?", [req.params.id, req.user.orgId]);
    // ── FIX-10 Part C · RECORDS STAY CLEAN ──────────────────────────────────
    // A gift's arrival creates tasks ("Thank Ruth, $500 just came in", the
    // stewardship alert). Deleting the gift used to leave them standing,
    // pointing at money that no longer exists anywhere, and a director had no
    // way to tell them from a task she had typed herself. They are VOIDED
    // here: off every list, still a row, with the reason on it.
    //
    // The predicate is source_gift_id, never the donor and never the title.
    // That is what makes "tasks a person wrote by hand are never touched" true
    // by construction rather than by luck: a hand-written task has no
    // source_gift_id, so this UPDATE cannot reach it.
    //
    // Inside the SAME transaction as the gift row's delete: a void that
    // committed without the delete would cancel a thank-you for a gift that
    // still exists.
    // FIX-31, FLOWS-11, MONEY-3: with them go the thank-you step the gift opened, the journeys it started and its
    // drafts. FIX-309: all of it in giftThanks.cancelThanks, which a gift Stripe took back runs too. A task already
    // done stays done.
    const stopped = await require("./giftThanks").cancelThanks(client, { orgId: req.user.orgId, donorId: g.donor_id, giftId: req.params.id, who: actor(req), snap });
    voidedTaskCount = stopped.tasks; stoppedJourneys = stopped.journeys;
    // NUMBERS-10 item 6: a cancelled thank-you says so on the timeline; the Undo takes the line away.
    if (snap) snap.cancelLineIds = await require("./giftThanks").cancelLine(client, { orgId: req.user.orgId, g, who: actor(req), tasks: voidedTaskCount, journeys: stoppedJourneys, openSteps: stopped.openSteps || [] });
    // Voided receipts keep their frozen `snapshot`/`pdf_data` record — just
    // detach the gift reference so the FK doesn't block deletion (same
    // tolerated-dangling pattern as gifts.giving_page_id, except here the FK
    // is real so it must be NULLed, not left dangling).
    // FIX-309: after the thank-you, which reads whether the gift was thanked with its receipt still on it.
    await runTx(client, "UPDATE receipts SET gift_id=NULL WHERE gift_id=? AND org_id=?", [req.params.id, req.user.orgId]);
    if (withRefunds) refundsRemoved = (await PAIRS.removeRefundsOf(PAIRS.onClient(client), req.user.orgId, [req.params.id])).count;
    const guest = await require("../events/registrationEffects").reverseForGift(_fx, req.user.orgId, req.params.id, actor(req));   // UNDO-1 item 5
    await runTx(client, GDU.TIMELINE_SQL, [req.user.orgId, req.params.id]);   // POLISH-13 item 2: its own timeline line goes with it
    await runTx(client, "DELETE FROM gifts WHERE id=? AND org_id=?", [req.params.id, req.user.orgId]);
    await GSIG.changed(req.user.orgId, "deleted", g, null, actor(req), { on: client });   // SIGNALS-1
    const [_dn] = g.donor_id ? await _fx.query("SELECT name FROM donors WHERE id=? AND org_id=?", [g.donor_id, req.user.orgId]) : [];
    removedLine = await GDU.recordDelete(_fx, { orgId: req.user.orgId, g, donorName: _dn && _dn.name, snap, who: actor(req),
      cancelled: [require("./giftThanks").cancelledWords(voidedTaskCount, stoppedJourneys), STARTS.outOfWords(stopped), term.words].filter(Boolean).join(" "), withRefunds: refundsRemoved > 0,
      guestListChanged: Array.isArray(guest) && guest.length > 0 });
    // FLOWS-9: a refund row taken back un-marks its gift when the gift is no longer netted to $0,
    // so the counts (giftCount.js, which read the mark) count it again.
    if (g.refund_of) await runTx(client, require("../../shared/numbers/refunds").REMARK_IN_FULL_SQL, [g.refund_of, req.user.orgId]);
    // Full recalc: old delta left last_gift_date and last_gift_amount stale when deleting the most recent gift. FIX-309: saved
    // with the delete, since nobody would try it again.
    if (g.donor_id) await require("../../shared/numbers/donorTotals").recomputeStoredTotals((s, a) => runTx(client, s, a), req.user.orgId, [g.donor_id]);
  });
  if (gone || asks) return;
  // F-5: this gift may have been paying down a pledge — recompute honestly
  // (reopens only if remaining payments no longer cover the pledge amount).
  if (g.pledge_id) await recalcPledgePayment(g.pledge_id, req.user.orgId);
  }); // end withAdvisoryLock(gift:…) — delete + recalc serialized per gift
  if (gone) return res.status(404).json({ error: "Gift not found" });
  if (asks) return res.status(409).json({ error: "membership_paid", ...asks });
  // LEDGER-1: the one after-change step, as every gift door runs it (the
  // totals were just written above, so recalc is off).
  if (g.donor_id) await require("../effects/afterChange").afterChange(req.user.orgId, [g.donor_id], { door: "gift_form", recalc: false, starts: false })
    .catch(e => console.error("[gift-delete] after-change:", e.message));
  // THANKS-1 item 3 (Jonathan's call): a removed gift is a change to the record, not something
  // that happened with the donor, so nothing goes on the timeline. FIX-10's sentence (which
  // tasks were voided, which journey stopped) is the Recent changes line and the audit row.
  if (req.audit && removedLine) { req.audit.entity("gift", g.id); req.audit.summary(removedLine); }
  res.json({ ok: true, voidedTasks: voidedTaskCount, stoppedJourneys, refundsRemoved, sentence: removedLine,
    ...(refundsRemoved ? { sentence: PAIRS.PAIR_WORDS.done(refundsRemoved) } : {}) });
}));

// ── Pledges ──────────────────────────────────────────────────────────────
// A donor's promise to give $X by a future date — separate from `gifts`
// (money already received) and `planned_gifts` (bequests/trusts, no due
// date). See db.js's pledges comment. The reminder cadence that fires
// against these (processPledgeReminders, below) deliberately mirrors the
// recurring-gift dunning engine's architecture.
app.get("/donors/:id/pledges", requireAuth, wrap(async (req, res) => {
  if (!(await orgOwns("donors", req.params.id, req.user.orgId))) return res.status(404).json({ error: "Donor not found" }); // BUILD-75 B: the parent must be YOURS before children are answered — even an empty list confirms nothing about another tenant
  if (await require("../core/personHas").none("money.pledges", req.user.orgId, req.params.id)) return res.json([]);   // FIX-96: they never made one
  // F-5: every pledge read carries the honest paid/balance figures, derived
  // live from linked payment gifts — never a stored counter.
  // BUILD-72 Part 3 adds the SURPLUS on an overpaid pledge and the DERIVED
  // display status (open / partially_fulfilled / fulfilled), so no surface has
  // to re-derive either and get it subtly different.
  const rows = await query(
    `SELECT p.*, COALESCE(pp.paid,0) AS paid_amount, GREATEST(p.amount - COALESCE(pp.paid,0), 0) AS balance,
            GREATEST(COALESCE(pp.paid,0) - p.amount, 0) AS surplus
     FROM pledges p
     LEFT JOIN ${require("../../shared/numbers/pledges").PAID_BY_PLEDGE} pp ON pp.pledge_id=p.id
     WHERE p.donor_id=? AND p.org_id=? ORDER BY p.due_date ASC`,
    [req.user.orgId, req.params.id, req.user.orgId]
  );
  // FIX-55: a pledge over several years says this year's installments and the
  // open total, so the profile never shows one number without saying which
  // FUNDRAISING-2: "this year" is the fiscal year, to the day Home and
  // Fundraising's Pledges count to (numbers.pledgeSummary).
  const fyBounds = orgTime.orgPeriodBounds(await orgForYears(req.user.orgId), "fiscal_year", 0);   // ORG_TZ_SEAM_OK
  // WALKB-2: the year is said by its own name (shared/fiscalPeriod.js), so "due this year" is never read as the calendar year.
  const yearLabel = (await import("../../shared/fiscalPeriod.js")).fyLabelFromStart(Number(String(fyBounds.start).slice(0, 4)), Number(String(fyBounds.start).slice(5, 7)));
  const inst = rows.length ? await query(
    `SELECT pledge_id, COUNT(*)::int AS n, MIN(LEFT(due_date,4)) AS y0, MAX(LEFT(due_date,4)) AS y1
       FROM pledge_installments WHERE org_id=? AND pledge_id = ANY(?) GROUP BY pledge_id`, [req.user.orgId, rows.map(r => r.id)]) : [];
  const instBy = new Map(inst.map(x => [x.pledge_id, x]));
  // IMPORT-5: each installment with its state, for the open pledge up top
  const instRows = rows.length ? await query(
    `SELECT pledge_id, seq, due_date, amount, paid_gift_id FROM pledge_installments WHERE org_id=? AND pledge_id = ANY(?) ORDER BY pledge_id, seq`,
    [req.user.orgId, rows.map(r => r.id)]) : [];
  // TRUTH-5: each pledge's payments, for its schedule (shared/numbers/pledgeSchedule.js).
  const PS = require("../../shared/numbers/pledgeSchedule");
  const payBy = new Map();
  for (const g of rows.length ? await query(PS.PAYMENTS_SQL(), [req.user.orgId, rows.map(r => r.id)]) : []) (payBy.get(g.pledge_id) || payBy.set(g.pledge_id, []).get(g.pledge_id)).push(g);
  const listBy = new Map();
  for (const i of instRows) (listBy.get(i.pledge_id) || listBy.set(i.pledge_id, []).get(i.pledge_id))
    .push({ seq: i.seq, dueDate: i.due_date ? String(i.due_date).slice(0, 10) : null, amount: round2(parseFloat(i.amount) || 0), paid: !!i.paid_gift_id });
  const pledgeToday = orgToday(await orgTz(req.user.orgId));   // ORG_TZ_SEAM_OK · DEFINE-1: overdue against the org's own day
  const PD = require("./pledgeDelete"), paysBy = await PD.paymentsByPledge(query, req.user.orgId, rows.map(r => r.id));   // NUMBERS-10
  // HONEST-11 item 6: which reminders really went, read from the pledge and the org's switch (server/pledges/reminderWords.js).
  const [remOrg] = await require("../orgs/orgFacts").rows(req.user.orgId, ["orgs"], `SELECT * FROM orgs WHERE id = ?`, [req.user.orgId]);
  const { reminderWords } = require("../pledges/reminderWords"), FR = require("../core/firstReminder");
  const MP = require("../mail/mailPolicy");
  const remMail = MP.orgMailDecision(remOrg, MP.categoryOf("pledge_reminder"), "pledge_reminder");
  res.json(rows.map(r => {
    const paid = round2(parseFloat(r.paid_amount) || 0);
    const amount = round2(parseFloat(r.amount) || 0);
    const surplus = round2(parseFloat(r.surplus) || 0);
    const balance = round2(parseFloat(r.balance) || 0);
    const ix = instBy.get(r.id);
    const years = ix ? Number(ix.y1) - Number(ix.y0) + 1 : 1;
    // LEDGER-1: the one rule (shared/numbers/pledges.js), Fundraising's own.
    const PL = require("../../shared/numbers/pledges");
    const pl = { amount, paid, dueDate: r.due_date ? String(r.due_date).slice(0, 10) : "", installments: listBy.get(r.id) || [] };
    const dueThisYear = r.status !== "open" ? 0 : PL.dueThisFiscalYear(pl, fyBounds, yearLabel).amount;
    const left = PL.installmentsLeft(pl);
    return {
      ...r,
      paid, balance,
      surplus, overpaid: surplus > 0,
      displayStatus: pledgeDisplayStatus(paid, amount, r.status),
      installmentCount: ix ? ix.n : 1, years, dueThisYear, dueYearLabel: yearLabel, unpaidCount: PL.unpaidCount(pl),
      summary: PL.summaryOf(pl),   // PLEDGES-3: the five values every surface says
      installments: left.map(i => ({ ...i, paid: i.left <= 0 })),
      schedule: PS.scheduleOf(pl, payBy.get(r.id) || []),   // TRUTH-5: every installment, each payment on the one it paid
      // DEFINE-1: overdue is the schedule's (an installment past due with something left), never the reminder mark.
      overdueNow: r.status === "open" ? PS.overdueOf(PS.scheduleOf(pl, payBy.get(r.id) || []), pledgeToday) : { overdue: false, since: null, days: 0, left: 0 },
      // the open-pledge figure opens Fundraising's own rows for this person
      openSource: { key: "pledges-open", params: { donor: r.donor_id } },
      deleteRefusal: PD.deleteRefusal(r, paysBy.get(r.id)),   // NUMBERS-10 item 6: said before the confirm, never after it
      reminderWords: reminderWords({ step: r.reminder_step, enabled: remOrg ? remOrg.pledge_reminder_enabled !== false : true, mailOff: remMail.send ? null : remMail.reason,
        failedAt: r.reminder_failed_at, error: r.reminder_error, imported: !!r.import_id, isMatch: !!r.is_match, asleep: !!r.reminders_put_away_at && !r.next_reminder_at,
        ...(FR.waits(r, remOrg || {}, pledgeToday) ? { recorded: FR.recordedOn(r.created_at, remOrg || {}), goes: FR.firstDay(r.created_at, remOrg || {}) } : {}) }),   // FIX-246
    };
  }));
}));

app.post("/donors/:id/pledges", requireAuth, checkWriteAccess, wrap(atTheGate(async (req, res, atGate) => {
  const { amount, dueDate, notes } = req.body;
  const campaignId = await KEPT.keptCampaign(query, req.user.orgId, req.body.campaignId || req.body.campaign_id || null);   // FIX-170
  // BUILD-88b B.2 — THE GUARD READS THE MONEY SEAM, not `Number()`. A pledge
  // typed as "1,000.00" — which is how a person writes a thousand pounds — was
  // refused as "A positive amount is required", because Number("1,000.00") is
  // NaN and the guard ran BEFORE the seam that knows better. Found by this
  // part's own suite on its first run.
  if (amount === undefined || amount === null || String(amount).trim() === "") {
    return res.status(400).json({ error: "A positive amount is required" });
  }
  let typedCents;
  { let probe; try { probe = parseMoneyOrThrow(amount, "amount"); }
    catch (e) { return res.status(400).json({ error: e.message, code: e.code }); }
    if (probe <= 0) return res.status(400).json({ error: "A positive amount is required" });
    typedCents = probe; }
  if (!dueDate) return res.status(400).json({ error: "A due date is required" });

  const donorExists = await query("SELECT id FROM donors WHERE id=? AND org_id=?", [req.params.id, req.user.orgId]);
  if (!donorExists.length) return res.status(404).json({ error: "Donor not found" });

  // BUILD-72 Part 2 — idempotency, same seam as gifts. The client mints a key
  // when the pledge form opens and rotates it only on a successful save, so a
  // double-tapped Save (or a browser retry on hotel wifi in front of a
  // prospect) replays the SAME key and gets the SAME pledge back — 200, not a
  // second row and not an error. The DB unique is the fix; a disabled button is
  // cosmetic and does not survive a flaky connection.
  const idemKey = typeof req.body.idempotencyKey === "string" && req.body.idempotencyKey.trim()
    ? req.body.idempotencyKey.trim().slice(0, 128) : null;
  await atGate.enter(req.user.orgId, typedCents);   // FIX-246: what is asked below and the write are one turn
  { const no = await meetingMoneyRefused(req.user.orgId, req.params.id, idemKey); if (no) return res.status(409).json(no); }   // FIX-242
  // FIX-246: is it already on file, and is that year right? Asked before the campaign is looked up and before anything is written.
  { const ask = await GA.askBeforePledge(query, { orgId: req.user.orgId, donorId: req.params.id, cents: typedCents, due: dueDate, answers: GA.answersOf(req.body), replayKey: idemKey });
    if (ask) return res.status(409).json(ask); }
  await require("../shared/raceHold").at(`pledge-gap:${req.user.orgId}`);

  // Attribution FIX — a pledge attributes at pledge time (capital campaigns
  // are mostly pledges). Org-scoped: a foreign campaign id 404s, no row
  // planted. The campaign's "pledged" figure shows this while open; payments
  // against it inherit the campaign and count toward raised as they arrive.
  if (campaignId) {
    const camp = await query("SELECT id FROM campaigns WHERE id=? AND org_id=?", [campaignId, req.user.orgId]);
    if (!camp.length) return res.status(404).json({ error: "Campaign not found" });
  }

  // BUILD-73 Part 2 — the money seam; was Math.round(Number(amount)) inline in
  // the parameter list, where a bad value became NaN and a cents value became
  // a whole dollar with nothing said about either.
  let pledgeAmt;
  try { pledgeAmt = toDollars(parseMoneyOrThrow(amount, "amount")); }
  catch (e) { return res.status(400).json({ error: e.message, code: e.code }); }

  // SWEEP-4 / FIX-60: the pledge and its installments are written by the one
  // writer (pledgeWrite.js). A schedule that does not sum to the pledge is
  // refused BEFORE the pledge is written. An explicit schedule is honoured; a
  // stated cadence (frequency + count) generates one, the remainder on the
  // first installment so it SUMS to the pledge; neither is one installment of
  // the whole on its due date.
  const id = newId("pl");
  await joinSaved(req, "pledges", id);   // FIX-251
  let wrote;
  try {
    wrote = await PW.writePledge({ id, orgId: req.user.orgId, donorId: req.params.id, typedFor: typedFor(req), amountCents: parseMoneyOrThrow(pledgeAmt, "amount"),
      dueDate, notes: notes || "", campaignId, idempotencyKey: idemKey, createdBy: actor(req).id, createdByName: actor(req).name,
      plan: { schedule: req.body.installments, frequency: req.body.frequency, count: req.body.installmentCount, firstDue: dueDate } },
      { door: "pledge" });
  } catch (e) {
    if (e.code === "schedule_does_not_sum") return res.status(400).json({ error: e.message, code: e.code });
    throw e;
  }
  atGate.leave();   // the pledge is in, so the next door's question finds it
  await followedNow(req, res, wrote);   // FIX-251
  if (wrote.created) await KEPT.rowSettles(req.user.orgId, "pledges", id, campaignId);   // FIX-170
  if (!wrote.created && idemKey) {
    // A replay. Return the ORIGINAL pledge with 200 — never a second row, and
    // never an error the user has to interpret mid-demo.
    const dup = await query("SELECT * FROM pledges WHERE org_id=? AND idempotency_key=?", [req.user.orgId, idemKey]);
    if (dup.length) return res.status(200).json({ ...dup[0], duplicate: true });
  }

  // WIRE-1: the promise is on the person's timeline the day it is made.
  { const who = await staffWho(req);
    await TL.timelineLine({ orgId: req.user.orgId, donorId: req.params.id,
      note: `Pledged ${TL.lineMoney(pledgeAmt)}${dueDate ? `, due ${String(dueDate).slice(0, 10)}` : ""}.`,
      actorId: who.id, actorName: who.name, key: `pledge_created:${id}`, metadata: { via: "pledge", pledge_id: id } }); }

  const rows = await query("SELECT * FROM pledges WHERE id=?", [id]);
  const insts = await query("SELECT id, seq, due_date, amount::float AS amount FROM pledge_installments WHERE pledge_id=? ORDER BY seq", [id]);
  res.status(201).json({ ...rows[0], installments: insts });
})));

// A pledge's schedule, REWRITTEN: a schedule edit and the shell-pledge repair
// in B.2. A new pledge is written with its schedule by pledgeWrite.js (FIX-60);
// both plan through the same planner, so "what a schedule is" is decided
// once. GIFTS-1: an edit keeps the payments already applied. The new plan is
// laid down and every payment on the pledge is applied to it oldest first
// (pledgeWrite.applyPayments, the rule a new pledge's linked payments use), so
// a $300 payment on a $1,200 pledge re-planned as 4 monthly is the first
// installment, paid, whatever the schedule said before.
async function writePledgeInstallments(orgId, pledgeId, opts) {
  const rows = await PW.planInstallments(opts);
  if (!rows.length) return { installments: 0 };
  const { frequency } = opts;
  const pays = await query(
    `SELECT g.id, ROUND(g.amount::numeric * 100)::bigint AS cents, LEFT(g.date::text, 10) AS date FROM gifts g
      WHERE g.org_id=? AND g.pledge_id=? AND ${require("../../shared/numbers/money").MONEY("g")}`, [orgId, pledgeId]);
  const was = new Map((await query("SELECT paid_gift_id, paid_at FROM pledge_installments WHERE org_id=? AND pledge_id=? AND paid_gift_id IS NOT NULL",
    [orgId, pledgeId])).map(r => [r.paid_gift_id, r.paid_at]));
  const laid = pays.length ? PW.applyPayments(rows, pays.map(p => ({ id: p.id, cents: Number(p.cents), date: p.date })))
    : rows.map(r => ({ ...r, paidGiftId: null }));
  await withTransaction(async (client) => {
    await runTx(client, "DELETE FROM pledge_installments WHERE org_id=? AND pledge_id=?", [orgId, pledgeId]);
    for (const r of laid) {
      await runTx(client, 
        `INSERT INTO pledge_installments (id,org_id,pledge_id,seq,due_date,amount,paid_gift_id,paid_at)
         VALUES (?,?,?,?,?,?,?,?)`,
        [newId("pli"), orgId, pledgeId, r.seq, r.dueDate, money.toDollars(r.amountCents), r.paidGiftId || null,
         r.paidGiftId ? (was.get(r.paidGiftId) || new Date().toISOString()) : null]);
    }
    await runTx(client, "UPDATE pledges SET frequency=COALESCE(?,frequency), installment_count=? WHERE id=? AND org_id=?",
      [frequency || null, laid.length, pledgeId, orgId]);
  });
  return { installments: laid.length };
}
// GET /pledges/:id/installments — the schedule, with what has paid each one.
app.get("/pledges/:id/installments", requireAuth, wrap(async (req, res) => {
  const [p] = await query("SELECT id, amount::float AS amount, status, is_shell FROM pledges WHERE id=? AND org_id=?", [req.params.id, req.user.orgId]);
  if (!p) return res.status(404).json({ error: "Pledge not found" });
  const rows = await query(
    `SELECT i.id, i.seq, i.due_date, i.amount::float AS amount, i.paid_gift_id, i.paid_at,
            g.date AS paid_date, g.amount::float AS paid_amount
       FROM pledge_installments i LEFT JOIN gifts g ON g.id = i.paid_gift_id
      WHERE i.pledge_id=? AND i.org_id=? ORDER BY i.seq`, [req.params.id, req.user.orgId]);
  res.json({ pledge: p, installments: rows,
             // A pledge with no schedule is not late — it is unfinished, and it
             // says which part is missing rather than chasing a donor for a
             // number nobody wrote down.
             needsSchedule: rows.length === 0 });
}));

// PUT /pledges/:id/installments — set or regenerate the schedule.
app.put("/pledges/:id/installments", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const [p] = await query("SELECT id, amount FROM pledges WHERE id=? AND org_id=?", [req.params.id, req.user.orgId]);
  if (!p) return res.status(404).json({ error: "Pledge not found" });
  // A schedule EDIT says what the schedule is; the one-installment default is
  // for a pledge being made, not for an edit that said nothing.
  if (!(Array.isArray(req.body.installments) && req.body.installments.length) && !(req.body.frequency && req.body.installmentCount))
    return res.status(400).json({ error: "no_schedule", message: "Give a schedule, or a frequency and a number of installments." });
  // FIX-150: what the pledge was, for its timeline line (pledgeLine.js).
  const PL = require("../core/pledgeLines").pledgeLines(), was = await PL.one(req.user.orgId, req.params.id);
  try {
    // A Save that asks for the schedule as it is (only the note changed) leaves its rows as they are.
    const out = PL.asShown(was, req.body) ? { installments: was.rows.length } : await writePledgeInstallments(req.user.orgId, req.params.id, {
      amountCents: money.toCents(p.amount) ?? 0,
      schedule: req.body.installments, frequency: req.body.frequency,
      count: req.body.installmentCount, firstDue: req.body.firstDue,
    });
    if (!out.installments) return res.status(400).json({ error: "no_schedule", message: "Give a schedule, or a frequency and a number of installments." });
    // A pledge that now has a schedule is no longer a shell.
    await run("UPDATE pledges SET is_shell=false WHERE id=? AND org_id=?", [req.params.id, req.user.orgId]);
  } catch (e) {
    if (e.code === "schedule_does_not_sum") return res.status(400).json({ error: e.code, message: e.message });
    throw e;
  }
  await PL.record({ orgId: req.user.orgId, pledgeId: req.params.id, before: was, actorId: req.user.userId, saveId: req.body.saveId, hand: Array.isArray(req.body.installments) && req.body.installments.length > 0 });
  const rows = await query("SELECT id, seq, due_date, amount::float AS amount, paid_gift_id FROM pledge_installments WHERE pledge_id=? ORDER BY seq", [req.params.id]);
  res.json({ installments: rows });
}));

app.put("/pledges/:id", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const existing = await query("SELECT * FROM pledges WHERE id=? AND org_id=?", [req.params.id, req.user.orgId]);
  if (!existing.length) return res.status(404).json({ error: "Pledge not found" });
  const p = existing[0];
  // FIX-14 Part 2b: whoever recorded the pledge, or an admin.
  if (!(await mayEditLogged(req, p))) return res.status(403).json(NOT_YOURS);
  const { amount, dueDate, notes, status } = req.body;
  // Attribution FIX — set / change / clear (campaignId:"" → NULL), org-scoped.
  const campaignIdRaw = await KEPT.keptCampaign(query, req.user.orgId, req.body.campaignId !== undefined ? req.body.campaignId : req.body.campaign_id);   // FIX-170
  let newCampaignId = p.campaign_id;
  if (campaignIdRaw !== undefined) {
    if (campaignIdRaw) {
      const camp = await query("SELECT id FROM campaigns WHERE id=? AND org_id=?", [campaignIdRaw, req.user.orgId]);
      if (!camp.length) return res.status(404).json({ error: "Campaign not found" });
      newCampaignId = campaignIdRaw;
    } else {
      newCampaignId = null;
    }
  }

  // BUILD-72 Part 3 — the two drift vectors this route used to carry are closed.
  //
  //  (1) Changing `amount` did NOT recompute the status, so raising a fulfilled
  //      $1,000 pledge to $5,000 left it reading "fulfilled" with $3,300
  //      outstanding.
  //  (2) `status` was directly settable, so a pledge with $0 paid could be
  //      stored as 'fulfilled' — an independent flag drifting from the money.
  //
  // Now: `written_off` is the ONLY status a human sets, because it is the only
  // one that is a decision rather than a fact. open/fulfilled are FACTS about
  // the payment total and are always derived by recalcPledgePayment() below.
  const HUMAN_SETTABLE = ["written_off", "open"];   // 'open' = un-write-off
  let newStatus = p.status;
  if (status && HUMAN_SETTABLE.includes(status)) newStatus = status;
  else if (status === "fulfilled") {
    // Refused deliberately: a pledge becomes fulfilled by being PAID. Marking
    // it fulfilled by hand is what let the flag drift from the money.
    return res.status(400).json({
      error: "status_derived",
      message: "A pledge is fulfilled by its payments, not by hand. Record the payment against it, or write it off.",
    });
  }
  const stopping = newStatus !== "open" && p.status === "open";
  // PLEDGES-2 · A WRITE-OFF IS A MONEY ACTION (W-1107-Finance-30X): it went
  // through on one click. It now carries the person's confirm of the amount it
  // writes off; without it nothing changes and the answer is the question.
  if (newStatus === "written_off" && p.status !== "written_off" && req.body.confirmed !== true) {
    const [b] = await query(`SELECT GREATEST(p.amount - ${require("../../shared/numbers/pledges").PAID_OF("p")}, 0)::float AS balance FROM pledges p WHERE p.id=? AND p.org_id=?`,
      [p.id, req.user.orgId]);
    const bal = round2(Number(b && b.balance) || 0);
    return res.status(409).json({ error: "confirm_write_off", code: "confirm_write_off", balance: bal,
      sentence: `Write off ${TL.lineMoney(bal)} still owed on this pledge? It stops the reminders and comes off what is pledged. Undo puts it back.` });
  }

  // BUILD-73 Part 2 — the money seam; was Math.round(Number(amount)).
  let pledgeNewAmt = p.amount;
  if (amount !== undefined) {
    try { pledgeNewAmt = toDollars(parseMoneyOrThrow(amount, "amount")); }
    catch (e) { return res.status(400).json({ error: e.message, code: e.code }); }
  }

  const PL = require("../core/pledgeLines").pledgeLines(), was = await PL.one(req.user.orgId, req.params.id);   // FIX-150
  await SIG.together(async () => { await run(
    `UPDATE pledges SET amount=?, due_date=?, notes=?, status=?, campaign_id=?,
       next_reminder_at = CASE WHEN ? THEN NULL ELSE next_reminder_at END,
       updated_at=NOW()
     WHERE id=? AND org_id=?`,
    [
      pledgeNewAmt,
      dueDate || p.due_date,
      notes !== undefined ? notes : p.notes,
      newStatus,
      newCampaignId,
      stopping,
      req.params.id, req.user.orgId,
    ]
  );
  // SIGNALS-1: a promise whose amount, day or standing moved
  await GSIG.pledgeChanged(req.user.orgId, p, { amount: pledgeNewAmt, due_date: dueDate || p.due_date, status: newStatus }, actor(req)); });
  await KEPT.rowSettles(req.user.orgId, "pledges", req.params.id, newCampaignId);   // FIX-170
  // FIX-14 Part 2b — "Edited by, when", only when something a person typed moved.
  if (!auditTrailMod.sameValue(p.amount, pledgeNewAmt) || !auditTrailMod.sameValue(p.due_date, dueDate || p.due_date)
      || (notes !== undefined && !auditTrailMod.sameValue(p.notes, notes)) || newStatus !== p.status || newCampaignId !== p.campaign_id) {
    await run("UPDATE pledges SET edited_at=NOW(), edited_by=?, edited_by_name=? WHERE id=? AND org_id=?",
      [...(await editStamp(req)), req.params.id, req.user.orgId]);
  }
  // ALWAYS recompute against the payment total — this is what closes drift (1).
  // A changed amount, or a write-off being lifted, re-derives open/fulfilled and
  // the surplus from the gifts actually linked to this pledge.
  const recomputed = await recalcPledgePayment(req.params.id, req.user.orgId);
  await PL.record({ orgId: req.user.orgId, pledgeId: req.params.id, before: was, actorId: req.user.userId, saveId: req.body.saveId });
  // FRESH-5: the one after-change step, as the pledge's create runs it (its scores, its Suggested ask, its stage).
  if (p.donor_id) await require("../effects/afterChange").afterChange(req.user.orgId, [p.donor_id], { door: "pledge", recalc: false }).catch(e => console.error("[pledge-edit] after-change:", e.message));
  const rows = await query("SELECT * FROM pledges WHERE id=?", [req.params.id]);
  res.json({ ...rows[0], ...(recomputed || {}) });
}));

// FIX-14 Part 2b — a pledge with money applied to it is not deleted: the
// payments would point at nothing and the balance would lie. Write it off
// instead. One with no payments is moved to the trash, so Undo can bring it
// back with its instalments, exactly as it was.
app.delete("/pledges/:id", requireAuth, wrap(async (req, res) => {
  const [p] = await query("SELECT * FROM pledges WHERE id=? AND org_id=?", [req.params.id, req.user.orgId]);
  if (!p) return res.status(404).json({ error: "Not found" }); // BUILD-75 B: a foreign/unknown id answers 404, never a false success — one answer everywhere
  if (!(await mayEditLogged(req, p))) return res.status(403).json(NOT_YOURS);
  // NUMBERS-10 item 6: one rule (pledgeDelete.js), the same sentence the list gave the × before the confirm.
  const PD = require("./pledgeDelete");
  const said = PD.deleteRefusal(p, (await PD.paymentsByPledge(query, req.user.orgId, [p.id])).get(p.id));
  if (said) return res.status(409).json({ error: "pledge_has_payments", message: said, sentence: said });
  const undoId = await trashRow("pledges", req.params.id, req);
  if (!undoId) return res.status(404).json({ error: "Not found" });
  // PLEDGES-2: the timeline says one "Pledge deleted" line (its "Pledged" line went with it).
  await require("./pledgePayments").deletedLine({ orgId: req.user.orgId, donorId: p.donor_id, amount: Number(p.amount), pledgeId: p.id, who: await staffWho(req) });
  res.json({ ok: true, deleted: 1, undoId, undoSeconds: UNDO_SECONDS });
}));

// Re-sends the exact already-issued PDF (never regenerates) — used by
// POST /gifts/:id/receipt?resend and POST /donors/:id/receipts (manual
// resend from DonorProfile), so a resend is always byte-identical to what
// was originally issued.
// SEND-GATE-1: a resend is a person's click, the confirm for this one receipt.
async function resendReceiptEmail(receipt, org, donor, by, told = {}) {   // FIX-90 item 2: `told.reason` is why it did not go
  if (require("../receipts/statementOut").isStatement(receipt)) return (await YER.emailOne(org, receipt, by)).ok;   // YEAREND-1
  if (!donor.email) return false;
  const decision = await donorMailDecision("receipt", donor.email, org.id, { donorId: donor.id });
  if (!decision.send) { told.reason = decision.reason; return false; }
  const pdfBuffer = Buffer.from(receipt.pdf_data, "base64");
  const filename = `receipt-${receipt.receipt_number}.pdf`;
  const extra = by ? { _stewardConfirm: await SEND_GATE.recordStaffConfirm({ orgId: org.id, to: donor.email, what: "Receipt", by, about: `receipt:${receipt.id}` }) } : {};
  const sent = await sendReceiptEmail(org, donor, receipt.snapshot, pdfBuffer, filename, extra, told);
  await SEND_GATE.letGo(extra._stewardConfirm);
  if (sent) await run("UPDATE receipts SET sent_to=?, sent_at=NOW() WHERE id=?", [donor.email, receipt.id]);
  return sent;
}

// YEAREND-1: a year-end statement is made in one place, server/receipts/statementIssue.js, and making one never sends it.
const YEI = require("../receipts/statementIssue").make({ query, run, allocateReceiptNumber, resolveOrgBrandTheme, resolvePdfLogo,
  applyReceiptTokens, orgTime, orgToday, orgTz, isDemoOrg: o => TF.isDemoOrg(o) });

// Literal routes declared before /receipts/:id/... siblings (matches the
// existing POST /sequences/process convention) — not currently a real
// collision risk since these have different segment counts, but kept
// consistent with the codebase's own established defensive ordering.
app.get("/receipts/preview", requireAuth, requireAdmin, wrap(async (req, res) => {
  const [org] = await query("SELECT * FROM orgs WHERE id=?", [req.user.orgId]);
  if (!org) return res.status(404).json({ error: "Org not found" });
  // Nothing stored, nothing sent — placeholder text fills in any settings
  // fields not yet configured, so this stays useful as a "here's what's
  // missing" preview even before receipts_enabled can be flipped on.
  // FLOWS-16 item 6 (W-1116-Atlas-16): "Jordan Sample" read like a person who should be in the org; the
  // preview now says plainly that it is addressed to a sample donor.
  const fakeDonor = { name: "Sample Donor (preview)", email: null };
  const fakeGiftDate = orgToday(await orgTz(org.id)); // ORG_TZ_SEAM_OK
  // BUILD-65 Part 2 sweep: the preview also assumed base64 (org.brand_accent /
  // org.logo_data) — a modern org's Settings preview showed Steward-green + no
  // logo. Read the SAME resolver + object-storage logo the issued receipt does.
  const brand = await resolveOrgBrandTheme(org.id).catch(() => null);
  const snapshot = {
    type: "gift",
    orgLegalName: org.legal_name || org.name,
    orgAccent: brand ? brand.band : null,
    orgAccentFg: brand ? brand.bandFg : null,
    orgLogo: await resolvePdfLogo(brand),
    orgEin: (await import("../../shared/placeholderCopy.js")).publicEin(org.ein) || "XX-XXXXXXX",
    orgAddress: org.receipt_address || "123 Main St, Anytown, ST 00000",
    signatureName: org.receipt_signature_name || "",
    signatureTitle: org.receipt_signature_title || "",
    customMessage: applyReceiptTokens(org.receipt_custom_message, org, fakeDonor),
    taxLanguage: org.tax_language || null,
    receiptNumber: `${orgToday(await orgTz(org.id)).slice(0, 4)}-PREVIEW`, // ORG_TZ_SEAM_OK — the preview shows the number an issue would mint
    issueDate: orgTime.formatCivil(orgToday(await orgTz(org.id))),
    donorName: fakeDonor.name,
    donorAddress: "45 Example Avenue\nAnytown, ST 00000",   // RECEIPTS-1: where the donor's own address prints
    giftDate: orgTime.formatCivil(fakeGiftDate),
    amount: 250,
    deductibleAmount: 250,
    paymentMethod: "Credit Card",
    quidProQuoDesc: null,
    quidProQuoValue: null,
  };
  const pdfBuffer = await renderReceiptPdf(snapshot);
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `inline; filename="receipt-preview.pdf"`);
  res.setHeader("Content-Length", pdfBuffer.length);
  res.end(pdfBuffer);
}));

// YEAREND-1: the readiness card, the preview, the run, its review and its sends (server/receipts/statementRuns.js).
const YER = require("../receipts/statementRuns").mount(app, { query, run, requireAuth, requireAdmin, checkWriteAccess, wrap, actor, issuer: YEI,
  donorMailDecision, sendReceiptEmail });
require("../receipts/householdStatement").mountHousehold(app, { ...ctx, issuer: YEI, refusal: YER.refusal, emailOne: YER.emailOne });   // FLOWS-11: one statement for a household
app.get("/receipts/:id/pdf", requireAuth, wrap(async (req, res) => {
  const [receipt] = await query("SELECT id, receipt_number, type, tax_year, pdf_data, snapshot FROM receipts WHERE id=? AND org_id=?", [req.params.id, req.user.orgId]);
  if (!receipt || !receipt.pdf_data) return res.status(404).json({ error: "Receipt not found" });
  const bare = YER.paperBlock(receipt);   // YEAREND-2: a statement made with no real EIN isn't handed out
  if (bare) return res.status(409).json(bare);
  const buf = Buffer.from(receipt.pdf_data, "base64");
  const filename = receipt.type === "year_end" ? `${receipt.tax_year}-giving-statement.pdf` : `receipt-${receipt.receipt_number}.pdf`;
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
  res.setHeader("Content-Length", buf.length);
  res.end(buf);
}));

// Void, never delete — receipts are legal artifacts. Matches the DELETE-
// routes-stay-ungated convention everywhere else in this app; voiding is
// this record type's equivalent removal action, so it's requireAdmin (like
// other irreversible-ish admin actions) rather than checkWriteAccess.
app.post("/receipts/:id/void", requireAuth, requireAdmin, wrap(async (req, res) => {
  const { reason } = req.body;
  const existing = await query("SELECT id FROM receipts WHERE id=? AND org_id=? AND voided_at IS NULL", [req.params.id, req.user.orgId]);
  if (!existing.length) return res.status(404).json({ error: "Active receipt not found" });
  // TRUTH-2: a void always keeps its note (hers, or who voided it and when).
  // The number stays on the voided row; the org's counter only goes up, so it
  // is never issued again.
  const note = String(reason || "").trim().slice(0, 500) || `Voided by ${actor(req).name} on ${orgToday(await orgTz(req.user.orgId))}.`;   // ORG_TZ_SEAM_OK
  await run("UPDATE receipts SET voided_at=NOW(), void_reason=? WHERE id=? AND org_id=?", [note, req.params.id, req.user.orgId]);
  const rows = await query(
    "SELECT id, org_id, donor_id, gift_id, type, tax_year, receipt_number, amount, deductible_amount, sent_to, sent_at, voided_at, void_reason, created_at FROM receipts WHERE id=?",
    [req.params.id]
  );
  res.json(rows[0]);
}));

// Manual per-gift issue/resend — the one-click path for offline gifts
// (which never auto-receipt) and the "Send receipt" button in DonorProfile.
app.post("/gifts/:id/receipt", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const [gift] = await query("SELECT * FROM gifts WHERE id=? AND org_id=?", [req.params.id, orgId]);
  if (!gift) return res.status(404).json({ error: "Gift not found" });
  const [org] = await query("SELECT * FROM orgs WHERE id=?", [orgId]);
  if (!org.receipts_enabled) return res.status(400).json({ error: "Tax receipts are not enabled for this org yet, set it up in Settings first." });
  const [donor] = await query("SELECT * FROM donors WHERE id=? AND org_id=?", [gift.donor_id, orgId]);
  if (!donor) return res.status(404).json({ error: "Donor not found" });
  // FIX-169: before a receipt number is used. Making one without emailing it (send: false) is as before.
  if (donor.deleted_at && !(req.body && req.body.send === false)) return res.status(409).json({ error: "in_trash", message: WNS.notSentSentence("The receipt", { reason: "in_trash" }) });

  const existingRows = await query("SELECT * FROM receipts WHERE gift_id=? AND voided_at IS NULL AND type='gift'", [gift.id]);
  // FEEL-1: a $0 gift has nothing to receipt (the profile no longer offers it either).
  if (!existingRows.length && !(Number(gift.amount) > 0)) return res.status(409).json({ error: "zero_gift",
    message: "This gift is $0, and a tax receipt is for money given. Nothing was made." });
  if (existingRows.length) {
    if (req.query.resend !== undefined) {
      const emailSent = await resendReceiptEmail(existingRows[0], org, donor, actor(req));
      const rows = await query("SELECT * FROM receipts WHERE id=?", [existingRows[0].id]);
      return res.json({ receipt: rows[0], emailSent, resent: true });
    }
    return res.status(409).json({ error: "This gift already has an active receipt.", receipt: existingRows[0] });
  }

  // FLOWS-1: the profile makes the receipt (send:false) and emails it only on its own click (/receipts/:id/email)
  const result = await issueGiftReceipt(gift, org, donor, { send: !(req.body && req.body.send === false), by: actor(req), manual: true });
  // RACE-1: a second click at the same moment gets the answer a later click gets.
  if (result.skipped === "already_issued") return res.status(409).json({ error: "This gift already has an active receipt.", receipt: result.receipt });
  if (result.skipped === "no_property_description") return res.status(409).json({ error: "no_property_description", message: RP1.noDescription(gift) });
  if (result.skipped === "gift_removed") return res.status(404).json({ error: "gift_removed", message: "This gift is no longer on file: it was removed or marked not a gift just now. No receipt was made." });
  if (result.skipped === "gift_changed") return res.status(409).json({ error: "gift_changed", message: "This gift changed just now, so no receipt was made. Look at it again, then send the receipt." });
  if (result.skipped === "undated_gift") return res.status(409).json({ error: "undated_gift",
    message: "This gift has no date, and a tax receipt names the day a gift was given. Set the date on the gift, then send the receipt." });
  if (result.skipped) return res.status(400).json({ error: `Could not issue receipt: ${result.skipped}` });
  res.status(201).json(result.receipt);
}));

// List for DonorProfile's Gifts & Pledges tab — no pdf_data in the list
// response (board_reports pattern), fetched separately via
// GET /receipts/:id/pdf only when actually downloading one.
RCE.register(app, { query, requireAuth, checkWriteAccess, wrap, actor, resendReceiptEmail, emailStatement: YER.emailOne });
require("./giftDeleteUndo").mount(app, { query, requireAuth, checkWriteAccess, wrap, actor, withAdvisoryLock, withTransaction,   // THANKS-1: Undo a removed gift
  queryTx: require("../../db").queryTx, runTx, recalcDonorSummary, recalcPledgePayment });   // FLOWS-1 item 4: "Email it", one click
require("../receipts/reissue").register(app, { query, run, actor, issueGiftReceipt,   // RECEIPTS-1: drift.js's Reissue route calls it
  issuer: YEI, refusal: YER.refusal });
app.get("/donors/:id/receipts", requireAuth, wrap(async (req, res) => {
  if (!(await orgOwns("donors", req.params.id, req.user.orgId))) return res.status(404).json({ error: "Donor not found" }); // BUILD-75 B: the parent must be YOURS before children are answered — even an empty list confirms nothing about another tenant
  const rows = await query(
    `SELECT r.id, r.org_id, r.donor_id, r.gift_id, r.type, r.tax_year, r.receipt_number, r.amount, r.deductible_amount, r.sent_to, r.sent_at, r.voided_at, r.void_reason, r.created_at,
            ${RD.DRIFT_COLUMNS} FROM receipts r ${RD.DRIFT_JOIN("r")} WHERE r.donor_id=? AND r.org_id=? ORDER BY r.created_at DESC`,
    [req.params.id, req.user.orgId]
  );
  res.json(RD.withDrift(rows));   // PLEDGES-3: a receipt whose gift changed says so (server/receipts/drift.js)
}));

app.post("/donors/:id/year-end-statement", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const { year, send, includeHours } = req.body;
  const taxYear = parseInt(year, 10);
  if (!taxYear) return res.status(400).json({ error: "year required" });
  const orgId = req.user.orgId;
  const [org] = await query("SELECT * FROM orgs WHERE id=?", [orgId]);
  const not = await YER.refusal(org);   // YEAREND-1: legal name, EIN and receipt address, or nothing is made
  if (not) return res.status(not.status).json(not.body);
  const [donor] = await query("SELECT id FROM donors WHERE id=? AND org_id=?", [req.params.id, orgId]);
  if (!donor) return res.status(404).json({ error: "Donor not found" });
  const result = await YEI.issuePerson(org, donor.id, taxYear, { by: actor(req), includeHours: includeHours === true });
  if (result.skipped) return res.status(result.skipped === "erased" ? 410 : 400).json({ error: result.sentence, reason: result.skipped, sentence: result.sentence });
  // Emailed only when the click says so, in so many words (`send: true`); it was emailed unless the caller said not to.
  if (send === true) await YER.emailOne(org, result.receipt, actor(req));
  const [receipt] = await query("SELECT * FROM receipts WHERE id=?", [result.receipt.id]);
  res.status(201).json(receipt);
}));

// Per-donor soft-credit breakdown: hard = own gifts, soft = other household
// members' gifts, combined = the household total. Derived, no stored counter.
app.get("/donors/:id/soft-credit", requireAuth, wrap(async (req, res) => {
  const d = [await require("../core/personHas").live(req.user.orgId, req.params.id)].filter(Boolean);
  if (!d.length) return res.status(404).json({ error: "Donor not found" });
  const hardCredit = parseFloat(d[0].total_giving) || 0;
  const householdId = [...(await require("../auth/portfolio").ownHouseholds(req.user, req.user.orgId, [d[0].household_id]))][0] || null;   // FIX-232
  let householdCombined = hardCredit, softCredit = 0;
  if (householdId) {
    const agg = await query(
      "SELECT COALESCE(SUM(total_giving),0) AS combined FROM donors WHERE household_id=? AND org_id=? AND deleted_at IS NULL",
      [householdId, req.user.orgId]);
    householdCombined = parseFloat(agg[0].combined) || 0;
    softCredit = (Math.round(householdCombined * 100) - Math.round(hardCredit * 100)) / 100;
  }
  // REPORTS-4: the household panel's three figures open their members.
  const householdSources = householdId ? {
    hardCredit: { key: "household-giving", params: { household: householdId, only: req.params.id } },
    softCredit: { key: "household-giving", params: { household: householdId, except: req.params.id } },
    householdCombined: { key: "household-giving", params: { household: householdId } },
  } : null;
  // BUILD-98 Part 1 — the soft credits on OTHER people's gifts, which is a
  // different thing from the household view above: a DAF recommender, the
  // spouse on a joint cheque, the board member who asked. Hard stays hard;
  // "with soft credit" is its own figure, beside it and labelled.
  // FIX-7 Part 1 — the PAGE a peer-to-peer soft credit came through, so the
  // record can say "raised $1,900 for Harbor Run" in the one sentence a
  // fundraiser would use. A soft credit is never this person's giving: it
  // does not move their lifetime total, their last gift, their drift, their
  // LYBUNT or their retention, and every one of those reads `gifts` alone.
  const scRows = await require("../core/personHas").read("core.credits", req.user.orgId, req.params.id, () => query(
    `SELECT sc.id, ${require("../../shared/numbers/creditKept").CREDIT_AMOUNT()} AS amount, sc.pct, sc.role, g.id AS gift_id, g.date, g.amount AS gift_amount,
            ${require("../../shared/numbers/giftPerson").PERSON_ID("dg", "dg.id")} AS giver_id, ${require("../../shared/numbers/giftPerson").PERSON_NAME("dg")} AS giver_name, dg.id AS real,
            gp.id AS page_id, gp.title AS page_title
       FROM gift_soft_credits sc
       JOIN gifts g ON g.id = sc.gift_id AND g.org_id = sc.org_id
       JOIN donors dg ON dg.id = g.donor_id AND dg.org_id = g.org_id
       LEFT JOIN giving_pages gp ON gp.id = g.giving_page_id AND gp.org_id = g.org_id
      WHERE sc.org_id=? AND sc.donor_id=? AND ${require("../../shared/numbers/creditKept").CREDIT_CENTS()} > 0 ORDER BY g.date DESC NULLS LAST, g.created_at DESC NULLS LAST, g.id DESC LIMIT 200`, [req.user.orgId, req.params.id]));
  // NUMBERS-2: the totals are added up over EVERY soft credit, not the 200
  // newest the list shows (a busy peer-to-peer fundraiser has more).
  const scAgg = await require("../core/personHas").read("core.credits", req.user.orgId, req.params.id, () => query(
    `SELECT sc.role, gp.id AS page_id, gp.title AS page_title, MAX(g.date) AS newest,
            COALESCE(SUM(${require("../../shared/numbers/creditKept").CREDIT_CENTS()}), 0)::bigint AS cents, COUNT(*)::int AS n
       FROM gift_soft_credits sc
       JOIN gifts g ON g.id = sc.gift_id AND g.org_id = sc.org_id
       JOIN donors dg ON dg.id = g.donor_id AND dg.org_id = g.org_id
       LEFT JOIN giving_pages gp ON gp.id = g.giving_page_id AND gp.org_id = g.org_id
      WHERE sc.org_id=? AND sc.donor_id=? AND ${require("../../shared/numbers/giftCheck").CONFIRMED("g")} AND ${require("../../shared/numbers/creditKept").CREDIT_CENTS()} > 0 GROUP BY sc.role, gp.id, gp.title`, [req.user.orgId, req.params.id]));
  // FIX-51: the census lines read donorCreditTotals, the header's own two
  // figures: their own giving is Lifetime (no credit rows), and soft credit
  // is the one Soft credit figure (others' gifts and their own credit rows).
  const credit = await donorCreditTotals(req.user.orgId, req.params.id);
  const giftSoftCents = credit.softCents;
  // One line per page they raised for, newest gift first, in cents.
  const raisedFor = scAgg.filter(r => r.role === "peer_fundraiser" && r.page_id)
    .sort((a, b) => (String(b.newest) > String(a.newest) ? 1 : -1))
    .map(r => ({ pageId: r.page_id, pageTitle: r.page_title, amountCents: Number(r.cents), giftCount: r.n }));
  const hid = await require("./theirView").hiddenSet(req.user, req.user.orgId, scRows.map(r => r.real));   // FIX-232
  res.json({ donorId: d[0].id, householdId, hardCredit, softCredit, householdCombined, householdSources,
    giftSoftCredit: giftSoftCents / 100,
    ownGiving: credit.hardCents / 100,
    hardPlusGiftSoft: credit.hardPlusSoftCents / 100,
    raisedFor,
    raisedForSentence: "Money other people gave through their fundraiser page, less anything given back. It is recognition, not their own giving, and it changes nothing about their record.",
    giftSoftCredits: scRows.map(r => ({ id: r.id, amount: Number(r.amount), pct: r.pct == null ? null : Number(r.pct), role: r.role,
      ...(hid.has(r.real) ? { giftId: null, date: r.date, giftAmount: null, giverId: null, giverName: null } : { giftId: r.gift_id, date: r.date, giftAmount: Number(r.gift_amount), giverId: r.giver_id, giverName: r.giver_name }),
      pageId: r.page_id || null, pageTitle: r.page_title || null })) });
}));
// ── BUILD-98 Part 1 — a gift's soft credits, tribute and match ─────────────
app.get("/gifts/:id/extras", requireAuth, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const [g] = await query("SELECT id, donor_id, amount, tribute_type, tribute_donor_id, tribute_name, match_employer_id, match_pledge_id FROM gifts WHERE id=? AND org_id=?", [req.params.id, orgId]);
  if (!g) return res.status(404).json({ error: "Gift not found" });
  const [soft, notice, match] = await Promise.all([
    query(`SELECT ${require("../../shared/numbers/giftPerson").PERSON_ID("d")} AS donor_id, sc.id, sc.amount, sc.pct, sc.role, ${require("../../shared/numbers/giftPerson").PERSON_NAME("d")} AS name, d.id AS real FROM gift_soft_credits sc
             JOIN donors d ON d.id = sc.donor_id AND d.org_id = sc.org_id
            WHERE sc.gift_id=? AND sc.org_id=? ORDER BY name`, [g.id, orgId]),
    query("SELECT id, status, notify_name, notify_email, notify_address, body FROM tribute_notices WHERE gift_id=? AND org_id=?", [g.id, orgId]),
    g.match_pledge_id ? query(
      `SELECT p.id, p.amount, p.status, p.due_date, ${require("../../shared/numbers/giftPerson").PERSON_NAME("d")} AS employer_name, COALESCE(pp.paid,0) AS paid
         FROM pledges p JOIN donors d ON d.id = p.donor_id AND d.org_id = p.org_id
         LEFT JOIN ${require("../../shared/numbers/pledges").PAID_BY_PLEDGE} pp ON pp.pledge_id = p.id
        WHERE p.id=? AND p.org_id=?`, [orgId, g.match_pledge_id, orgId]) : [],
  ]);
  const hid = await require("./theirView").hiddenSet(req.user, orgId, [...soft.map(r => r.real), g.tribute_donor_id, g.match_employer_id]);   // FIX-232
  res.json({
    softCredits: soft.filter(r => !hid.has(r.real)).map(r => ({ id: r.id, donorId: r.donor_id, name: r.name, amount: Number(r.amount), pct: r.pct == null ? null : Number(r.pct), role: r.role })),
    tribute: g.tribute_type ? { type: g.tribute_type, donorId: hid.has(g.tribute_donor_id) ? null : g.tribute_donor_id, name: g.tribute_name } : null,
    tributeNotice: notice[0] || null,
    match: match[0] && !hid.has(g.match_employer_id) ? { pledgeId: match[0].id, employerId: g.match_employer_id, employerName: match[0].employer_name,
      expected: Number(match[0].amount), received: Number(match[0].paid), status: match[0].status, dueDate: match[0].due_date } : null,
  });
}));

// Add or change them after the gift exists. Soft credits are REPLACED as a set;
// a tribute is set; a match is added once (a second one is refused by the
// database, not by an if-statement).
app.put("/gifts/:id/extras", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const [g] = await query("SELECT * FROM gifts WHERE id=? AND org_id=?", [req.params.id, orgId]);
  if (!g) return res.status(404).json({ error: "Gift not found" });
  if (isLoss(g)) return res.status(409).json({ error: "dispute_row", message: noUndo(null) });
  const ck = await checkGiftExtras(orgId, g.donor_id, Math.round(Number(g.amount) * 100),
    { softCredits: req.body?.softCredits, tribute: req.body?.tribute, match: req.body?.match });
  if (ck.notFound) return res.status(404).json({ error: "Donor not found" });
  if (ck.errors) return res.status(400).json({ error: ck.errors.join("; ") });
  const extras = { ...ck.extras };
  if (!Array.isArray(req.body?.softCredits)) delete extras.softCredits;   // absent means "leave them"
  // SAFE-2 item 2: `tribute: null` takes the tribute off; nobody to tell drops the unsent notice.
  if (req.body && req.body.tribute === null) delete extras.tribute;
  // FIX-232: a credit or a tribute's person that this account isn't shown is not in what it sends back, so it stays as it was.
  const onIt = await query("SELECT id, donor_id, role FROM gift_soft_credits WHERE gift_id=? AND org_id=?", [g.id, orgId]), credited = onIt.map(r => r.donor_id);
  const hid = await require("./theirView").hiddenSet(req.user, orgId, [...credited, g.tribute_donor_id]);
  if (extras.softCredits) extras.keepCredits = credited.filter(id => hid.has(id));
  // FIX-213: the form shows one credit, so it says which one its own replaces (null: it opened with none). Every other credit stays
  // the row it was, a share still a share; the one she changed keeps its role while it is the same person.
  if (extras.softCredits && req.body.replacesCredit !== undefined) {
    const old = onIt.find(r => r.id === req.body.replacesCredit), now = new Set(extras.softCredits.map(s => s.donorId));
    extras.keepCredits.push(...onIt.filter(r => r !== old && !now.has(r.donor_id)).map(r => r.donor_id));
    if (old) for (const s of extras.softCredits) if (s.donorId === old.donor_id) s.role = old.role;
  }
  if (extras.tribute && !extras.tribute.donorId && hid.has(g.tribute_donor_id) && extras.tribute.name === g.tribute_name) extras.tribute.donorId = g.tribute_donor_id;
  const before = await GE.snapshot(orgId, g.id);
  const result = await writeGiftExtras(orgId, g, extras, { actorId: actor(req).id, actorName: actor(req).name });
  await GE.settleTribute(orgId, g.id, req.body, extras);
  const edit = await GE.recordEdit(req, before, await GE.snapshot(orgId, g.id));
  res.json({ ok: true, ...result, ...(edit.changed ? {} : { unchanged: true }) });
}));

// ── Constituent designations (BUILD-14) ────────────────────────────────────
// First-class, filterable, reportable gift-vehicle / planned-giving flags.
// Filter the donor list via GET /donors?designation=<kind>.
const DESIGNATION_KINDS = {
  estate: "Estate giving",
  planned_confirmed: "Planned gift confirmed",
  planned_prospect: "Planned-giving prospect",
};

app.get("/donors/:id/designations", requireAuth, wrap(async (req, res) => {
  if (!(await require("../core/personHas").live(req.user.orgId, req.params.id))) return res.status(404).json({ error: "Donor not found" });
  const rows = await require("../core/personHas").read("core.designations", req.user.orgId, req.params.id, () => query("SELECT kind, created_at FROM donor_designations WHERE donor_id=? AND org_id=? ORDER BY created_at", [req.params.id, req.user.orgId]));
  res.json(rows.map(r => ({ kind: r.kind, label: DESIGNATION_KINDS[r.kind] || r.kind, created_at: r.created_at })));
}));

app.post("/donors/:id/designations", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const { kind } = req.body;
  if (!DESIGNATION_KINDS[kind]) return res.status(400).json({ error: "Unknown designation. Must be one of: " + Object.keys(DESIGNATION_KINDS).join(", ") });
  if (!(await orgOwns("donors", req.params.id, req.user.orgId))) return res.status(404).json({ error: "Donor not found" });
  await run(
    "INSERT INTO donor_designations (id,org_id,donor_id,kind) VALUES (?,?,?,?) ON CONFLICT (donor_id, kind) DO NOTHING",
    [newId("dsg"), req.user.orgId, req.params.id, kind]);
  res.status(201).json({ ok: true, kind, label: DESIGNATION_KINDS[kind] });
}));

app.delete("/donors/:id/designations/:kind", requireAuth, wrap(async (req, res) => {
  if (!(await orgOwns("donors", req.params.id, req.user.orgId))) return res.status(404).json({ error: "Donor not found" });
  await run("DELETE FROM donor_designations WHERE donor_id=? AND org_id=? AND kind=?", [req.params.id, req.user.orgId, req.params.kind]);
  res.json({ ok: true });
}));

// Per-donor health record for the DonorProfile status chip (Active/Payment
// failed/Recovering/Recovered/Canceled) — null if this donor never had a
// recurring gift that's failed a payment (donors.stripe_subscription_status
// alone can't distinguish "recovering" from "past_due").
app.get("/donors/:id/recurring-subscription", requireAuth, wrap(async (req, res) => {
  if (!(await orgOwns("donors", req.params.id, req.user.orgId))) return res.status(404).json({ error: "Donor not found" }); // BUILD-75 B: the parent must be YOURS before children are answered — even an empty list confirms nothing about another tenant
  const rows = await require("../core/personHas").read("money.plans", req.user.orgId, req.params.id, () => query(
    `SELECT id, stripe_subscription_id, amount, interval, status, failure_count, first_failed_at, last_failed_at, recovered_at, canceled_at
     FROM recurring_subscriptions WHERE donor_id=? AND org_id=? ORDER BY created_at DESC LIMIT 1`,
    [req.params.id, req.user.orgId]
  ));
  const PH = require("./planHistory");   // FIX-87 item 5: what it charged, when the gift was removed since
  if (rows[0]) rows[0].removedLine = PH.removedLine((await PH.removedByPlan(req.user.orgId, [rows[0].id])).get(rows[0].id));
  res.json(rows[0] || null);
}));

app.post("/pledges/process-reminders", requireAuth, requireAdmin, wrap(async (req, res) => {
  const out = await processPledgeReminders({ orgId: req.user.orgId });   // TRUST-1: this org only
  // FIX-45: how many of THIS org's pledges the sweep picked (never another org's ids).
  res.json({ success: true, picked: ((out && out.picked) || []).filter(r => r.orgId === req.user.orgId).length });
}));

// Everyday staff action, matching POST /recurring/:donorId/resend — resends
// the current step's reminder on demand without touching reminder_step/
// next_reminder_at, so a manual nudge never interferes with the automatic
// cadence.
app.post("/pledges/:id/resend", requireAuth, wrap(async (req, res) => {
  const rows = await query(
    `SELECT p.*, d.name AS donor_name, d.email AS donor_email
     FROM pledges p JOIN donors d ON d.id = p.donor_id
     WHERE p.id=? AND p.org_id=? AND p.status='open' AND d.erased_at IS NULL`,
    [req.params.id, req.user.orgId]
  );
  if (!rows.length) return res.status(404).json({ error: "This pledge is not open." });
  const p = rows[0];
  if (!p.donor_email) return res.status(400).json({ error: "This donor has no email on file." });

  const decision = await donorMailDecision("pledge_reminder", p.donor_email, req.user.orgId, { donorId: p.donor_id });
  if (!decision.send) return res.status(400).json({ error: WNS.notSentSentence("The reminder", { reason: decision.reason }), reason: decision.reason });   // FIX-90 item 2: "suppressed (org_emails_disabled)" was a code, about the wrong thing

  const orgRows = await query(
    "SELECT id, name, org_slug, pledge_reminder_subject, pledge_reminder_body FROM orgs WHERE id=?", [req.user.orgId]
  );
  // FIX-15 Part 3: the provider's answer, not an assumed "Sent".
  // SEND-GATE-1: she pressed Send now; that press is the confirm for this one reminder.
  const confirm = await SEND_GATE.recordStaffConfirm({ orgId: req.user.orgId, to: p.donor_email, what: "Pledge reminder", by: actor(req), about: `pledge:${p.id}` });
  const { sent, refused, error: mailErr } = await sendPledgeReminderEmail(orgRows[0], { name: p.donor_name, email: p.donor_email }, p, { _stewardConfirm: confirm }).finally(() => SEND_GATE.letGo(confirm));
  if (!sent) return res.status(502).json({ sent: false, error: WNS.notSentSentence("The reminder", { reason: refused, error: mailErr }) });
  await PW.reminderConfirmed(run, p.id, req.user.orgId);   // FIX-190
  res.json({ sent: true });
}));

// One cheque image, attached to a gift that already exists.
app.post("/gifts/:id/cheque", requireAuth, checkWriteAccess, wrap(async (req, res) => {
  const [g] = await query(`SELECT id, cheque_asset_id FROM gifts WHERE id = ? AND org_id = ?`,
    [req.params.id, req.user.orgId]);
  if (!g) return res.status(404).json({ error: "Not found" });
  const r = await storeChequeImage({ orgId: req.user.orgId, dataUri: req.body && req.body.image });
  if (r.error) return res.status(400).json({ error: "invalid_photo", message: r.error });
  const [now] = await query(`UPDATE gifts SET cheque_asset_id = ? WHERE id = ? AND org_id = ? RETURNING donor_id, cheque_asset_id`, [r.assetId, g.id, req.user.orgId]);
  if (now && !now.cheque_asset_id) {   // FIX-283: a gift of somebody erased keeps no photo
    const REFUSED = require("../erasure/refused");
    await REFUSED.dropFile(req.user.orgId, r.assetId);
    return REFUSED.gone(req, res, req.user.orgId, now.donor_id);
  }
  await recordAssetPointerHistory(req.user.orgId, "gift.cheque", g.id, g.cheque_asset_id || null, r.assetId, req.user);
  res.json({ ok: true, chequeUrl: donorPhotoUrl(req.user.orgId, r.assetId) });
}));

// FIX-1 — what a gift a PERSON recorded sets off after recordGift, for the
// other doors that record one (Agent → confirm). Filled once, here, when the
// functions exist; the gift form above calls them directly.
giftHooks.autoUnlapseOnGift = autoUnlapseOnGift;
}

module.exports = { routers, mount, giftForm };
