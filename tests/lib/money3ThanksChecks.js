// tests/lib/money3ThanksChecks.js · MONEY-3 item 2, §8 of tests/thanks1-receipt-vs-thanks.test.js.
//
// Fleet (9 Dec): "The explanation line exists ONLY for manual refunds (W122: 'Changed after a refund: $12 of the $30
// gift was refunded on Dec 9, 2026, so this now thanks for $18.'). Card-refund drafts (W76, W93, W17) net silently."
// The card drafts on staging carry no stored note (their refunds came before MONEY-2 reached staging), and a draft
// written after its gift was refunded never had one. The queue restates both to the net amount; now both say why, in
// the same words a manual refund's draft does (server/donors/refundDraft.js linesFor).
// PLANTED (proven able to fail): drop the linesFor call in server/outreach/thanks.js and both checks read null.
"use strict";
const crypto = require("crypto");

async function money3Thanks({ ok, api, q, ORG, tok, TODAY }) {
  const one = async (sql, a) => (await q(sql, a))[0] || {};
  const person = async name => {
    const r = await api("POST", "/donors", tok, { name, email: `${name.toLowerCase().replace(/[^a-z]+/g, ".")}@money3.invalid` });
    return r.body && (r.body.id || (r.body.donor && r.body.donor.id));
  };
  const gift = async (donor, body) => {
    const r = await api("POST", `/donors/${donor}/gifts`, tok, { idempotencyKey: crypto.randomUUID(), date: TODAY, type: "cash", payment_method: "cash", ...body });
    return r.body && (r.body.gift ? r.body.gift.id : r.body.id);
  };
  const queue = async () => ((await api("GET", "/thank-yous", tok)).body || {}).drafts || [];
  const LINE = (r, g, n) => new RegExp(`^Changed after a refund: \\$${r} of the \\$${g} gift was refunded on [A-Z][a-z]{2} \\d{1,2}, \\d{4}, so this now thanks for \\$${n}\\.$`);

  // W76's shape: a $25 card gift, $5 refunded, the draft's stored note missing (written before the fix reached it).
  const W76 = await person("Wilhelmina Tarrant");
  const g25 = await gift(W76, { amount: 25 });
  const rf = await api("POST", `/gifts/${g25}/refund`, tok, { amount: 5, date: TODAY, reason: "Charged twice" });
  await q(`UPDATE gifts SET payment_method='Card', stripe_payment_id=$3 WHERE org_id=$1 AND id=$2`, [ORG, g25, "pi_money3_w76"]);
  await q(`UPDATE thank_you_drafts SET amount_note=NULL, amount_note_kind=NULL WHERE org_id=$1 AND gift_id=$2`, [ORG, g25]);
  const d76 = await one(`SELECT id FROM thank_you_drafts WHERE org_id=$1 AND gift_id=$2`, [ORG, g25]);
  const q76 = (await queue()).find(x => x.id === d76.id) || {};
  ok("§8 a card refund's draft says why, in the manual refund's words: $5 of the $25 gift, now $20",
    rf.status === 201 && q76.amount === 20 && LINE(5, 25, 20).test(q76.amountNote || "") && q76.amountNoteKind === "restated", { status: rf.status, amount: q76.amount, note: q76.amountNote });

  // A draft written after its gift was already refunded (Stripe's refund came first): the same line.
  const W93 = await person("Barnaby Quillfeather");
  const g10 = await gift(W93, { amount: 10 });
  await api("POST", `/gifts/${g10}/refund`, tok, { amount: 4, date: TODAY, reason: "Wrong amount typed at the table" });
  const d93 = await one(`SELECT id FROM thank_you_drafts WHERE org_id=$1 AND gift_id=$2`, [ORG, g10]);
  await q(`UPDATE thank_you_drafts SET amount_note=NULL, amount_note_kind=NULL, body=$3 WHERE id=$2 AND org_id=$1`,
    [ORG, d93.id, "Dear Barnaby,\n\nThank you for your gift of $10. It means a great deal to us."]);
  const q93 = (await queue()).find(x => x.id === d93.id) || {};
  ok("§8 a draft written after its gift was refunded nets and says why: $4 of the $10 gift, now $6",
    q93.amount === 6 && /\$6\b/.test(q93.body || "") && LINE(4, 10, 6).test(q93.amountNote || ""), { amount: q93.amount, note: q93.amountNote });

  // A gift never refunded carries no line.
  const W17 = await person("Cordelia Fairweather");
  const g40 = await gift(W17, { amount: 40 });
  const d17 = await one(`SELECT id FROM thank_you_drafts WHERE org_id=$1 AND gift_id=$2`, [ORG, g40]);
  const q17 = (await queue()).find(x => x.id === d17.id) || {};
  ok("§8 a gift with no refund carries no refund line", !!q17.id && !q17.amountNote, q17.amountNote);
}

module.exports = { money3Thanks };
