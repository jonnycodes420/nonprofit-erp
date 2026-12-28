// server/connections/sourceAsksAgain.js · FIX-139. A GIVING SOURCE ASKS AGAIN JUST BEFORE IT WRITES.
//
// A page of payments is planned in one go (server/boot/helpers-2.js planSourceRows) and written row by row after that, so by
// the last row the answer is seconds old. A donation, another source or somebody typing can have brought the gift in since.
//
//   inTurn       one row. A new gift takes its turn (a file import first, then the gate: giftGate.js), is asked about once
//                more, and is written before anybody else can ask. If it is here by now it becomes what the plan would have
//                made it. A turn that never comes throws: the row goes on the waiting list (waiting.js) and is looked for again.
//   alreadyHere  what a plan does with a gift that looks like this payment: `rides`, or a question. The plan and the second
//                asking both use it.
//   fromItsFile  the same payment, brought in from the provider's own file under its bare id.
//
// It asks findSameGifts, never planSourceRows: the run's memo already holds this payment's id, and would answer "already here".
"use strict";
const { findSameGifts, sourcesRideTogether, enteredByHand, sameGiftSentence } = require("./sameGift");
const { gate, fileTurn, SOURCE_WAIT_MS } = require("./giftGate");

function alreadyHere(plan, other, { source, day }) {
  plan.gift = other;
  if (other.src_id && sourcesRideTogether(source, { id: other.src_id, sits_on_top_of: other.src_sits_on_top_of })) { plan.action = "rides"; return; }
  plan.action = "ask";
  plan.byHand = enteredByHand(other);
  plan.sentence = sameGiftSentence(plan.row.amountCents, other, day);
}

async function fromItsFile(query, orgId, rows) {
  const files = await query("SELECT id, external_id, ROUND(amount * 100)::bigint AS cents FROM gifts WHERE org_id=? AND external_id = ANY(?::text[]) AND giving_source_id IS NULL",
    [orgId, rows.map(r => String(r.externalId))]);
  return { of: row => files.find(f => f.external_id === String(row.externalId) && String(f.cents) === String(row.amountCents)) };
}

async function inTurn({ query, orgId, source, plan, memo, day, settled }, write) {
  if (plan.action !== "fresh") return write();
  const { row } = plan;
  return fileTurn(orgId, () => gate(orgId, row.amountCents, async leave => {
    // `answered`: she has said this payment is a second gift.
    const [others, files] = await Promise.all([
      plan.answered ? new Map() : findSameGifts(query, orgId, [row], { source, keyPrefix: `${source.provider}:`, memo }),
      fromItsFile(query, orgId, [row]),
    ]);
    const file = files.of(row);
    if (file) Object.assign(plan, { action: "file_match", gift: file });
    else if (others.has(0)) alreadyHere(plan, others.get(0), { source, day });
    if (plan.action !== "fresh") settled(plan);
    else await require("../shared/raceHold").at(`gift-gap:source:${source.id}`);
    return write(leave);
  }, { must: true, waitMs: SOURCE_WAIT_MS }), { must: true });
}

module.exports = { inTurn, alreadyHere, fromItsFile };
