// JOBS-1 · gift.recorded → THE THANK-YOU DRAFT (BUILD-88b B.3, moved here
// from recordGift). Drafted, never sent: every gift through the one gift path
// earns a draft in her queue. The exclusions are the ones that would make a
// thank-you wrong rather than merely unnecessary.
//
// The small-pledge-payment exclusion asks whether the gift paid an instalment,
// which recordGift states in the event. An event that never got that far asks
// the pledge's own schedule, never the gift's type: a check or a card paying an
// instalment keeps its own type (FIX-130).
//
// Idempotent: one draft per gift (queueThankYouDraft's conflict key), so a
// retry or a second run drafts nothing new. A gift removed before this ran
// (an undo) gets no draft.
"use strict";
const OUTBOX = require("../../shared/outbox");
const { PAID_AN_INSTALLMENT } = require("../../core/incomeKinds");

OUTBOX.on("gift.recorded", "thankYouDraft", async (p, deps) => {
  if (await require("../giftDay").held(p, deps, "thankYouDraft")) return;   // INPUT-1: a future gift is thanked on its day
  const [g] = await deps.query(`SELECT ${PAID_AN_INSTALLMENT("g")} AS installment FROM gifts g WHERE g.id = ? AND g.org_id = ?`, [p.giftId, p.orgId]);
  if (!g) return;
  // FIX-269: an imported gift that finished a pledge is thanked for finishing it, in one letter
  if (p.finishesPledge) { const s = await deps.onPledgeSettled(p.orgId, p.finishesPledge); if (s && s.thankYou) return; }
  const installment = p.ready ? p.appliedInstallment : g.installment;
  await deps.queueThankYouDraft(p.orgId, { giftId: p.giftId, donorId: p.donorId, cents: p.cents, fundId: p.fundId,
    type: installment ? "pledge payment" : (p.type || "cash"), tribute: p.tribute || null });
}, { applies: (p) => p.thankYou && !p.oldHistory && !p.thankedElsewhere });
