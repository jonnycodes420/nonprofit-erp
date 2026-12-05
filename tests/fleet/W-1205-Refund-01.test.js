// fleet: "Refunding a gift does not cancel its automatic thank-you task; deleting the gift does."
// fixed by: SAFE-4
// inputs: two made-up donors with a $100 gift each, each gift's automatic thank-you; one refunded in full (then Undo refund), one refunded $40
//
// SAFE-4 item 5. A full refund cancels the gift's waiting thank-you (task voided, step dismissed); Undo refund puts it
// back; a partial refund leaves it and says so on the task. Red on main: the thank-you stays open after a full refund.
"use strict";
const { api, q, ok } = require("../helpers");
const { freshOrg, person, give, wait, run } = require("./lib/org");

const ORG = "org_fleet_w1205rf";
// The gift's open thank-you: tasks it made, and the step it opened.
const openThanks = async giftId => (await q(
  `SELECT (SELECT COUNT(*)::int FROM tasks WHERE org_id=$1 AND voided_at IS NULL AND COALESCE(done,0)=0
             AND (source_gift_id=$2 OR thanks_gift_id=$2 OR thread_id IN (SELECT id FROM threads WHERE org_id=$1 AND opening_gift_id=$2))) AS tasks,
          (SELECT COUNT(*)::int FROM threads WHERE org_id=$1 AND opening_gift_id=$2 AND closed_at IS NULL) AS steps`, [ORG, giftId]))[0];
run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1205-Refund-01 (test)");
  const { civilDay } = require("../clock");
  const today = civilDay(undefined, "America/New_York");
  const a = await person(tok, "Linnea Saltash"), b = await person(tok, "Perrin Ockley");
  const ga = await give(tok, a, { amount: 100, date: today }), gb = await give(tok, b, { amount: 100, date: today });
  let before = { tasks: 0, steps: 0 };
  for (let i = 0; i < 30 && !(before.tasks || before.steps); i++) { before = await openThanks(ga); if (!(before.tasks || before.steps)) await wait(150); }
  ok("each gift has its automatic thank-you waiting", (before.tasks + before.steps) > 0 && ((await openThanks(gb)).tasks + (await openThanks(gb)).steps) > 0, before);

  const full = await api("POST", `/gifts/${ga}/refund`, tok, { amount: 100, date: today, reason: "Charged twice" });
  const afterFull = await openThanks(ga);
  ok("a full refund cancels it, and says so", full.status === 201 && afterFull.tasks === 0 && afterFull.steps === 0 && /thank-you task/.test(full.body.sentence || ""), { full: full.body, afterFull });
  const voided = await q(`SELECT COUNT(*)::int AS n FROM tasks WHERE org_id=$1 AND voided_reason='gift_refunded'`, [ORG]);
  ok("the task is voided with the reason, not deleted", voided[0].n >= (before.tasks ? 1 : 0), voided);
  const un = await api("POST", `/refunds/${full.body.refundId}/undo`, tok, { reason: "Wrong gift" });
  const back = await openThanks(ga);
  ok("Undo refund puts the thank-you back as it was", un.status === 200 && back.tasks === before.tasks && back.steps === before.steps, { un: un.body, back, before });

  const part = await api("POST", `/gifts/${gb}/refund`, tok, { amount: 40, date: today, reason: "Ticket portion" });
  const afterPart = await openThanks(gb);
  const notes = await q(`SELECT notes FROM tasks WHERE org_id=$1 AND (source_gift_id=$2 OR thanks_gift_id=$2 OR thread_id IN (SELECT id FROM threads WHERE org_id=$1 AND opening_gift_id=$2)) AND voided_at IS NULL`, [ORG, gb]);
  ok("a partial refund leaves the thank-you waiting", part.status === 201 && (afterPart.tasks + afterPart.steps) > 0, { part: part.body, afterPart });
  ok("and its task says the gift was partly refunded", notes.length > 0 && notes.some(n => /Partly refunded: \$40 of the \$100 gift/.test(n.notes || "")), notes);
  const un2 = await api("POST", `/refunds/${part.body.refundId}/undo`, tok, { reason: "Mistake" });
  const notes2 = await q(`SELECT notes FROM tasks WHERE org_id=$1 AND (source_gift_id=$2 OR thanks_gift_id=$2 OR thread_id IN (SELECT id FROM threads WHERE org_id=$1 AND opening_gift_id=$2))`, [ORG, gb]);
  ok("Undo refund takes the note away", un2.status === 200 && !notes2.some(n => /Partly refunded/.test(n.notes || "")), notes2);
});
