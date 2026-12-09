// tests/lib/money2ThanksChecks.js · MONEY-2 items 3 and 8, §6 and §7 of tests/thanks1-receipt-vs-thanks.test.js.
//
// §6 item 3, fleet (6 to 7 Dec): "After a $20 partial refund of a $50 gift, the draft still thanks for $50." And (7 to
//    8 Dec): "W93 $10 gift, $4 refund, net $6 in profile and Finance, draft still says first gift of $10, panels and
//    queue stay gross." After a partial refund the unsent draft thanks for $30, says why it changed, and every
//    thank-you surface (the queue, the profile's thank step) reads $30; Undo refund puts the words back. A draft in
//    words Steward did not write is not rewritten: it is marked "Amount changed since you wrote this".
// §7 item 8, fleet (7 to 8 Dec): "Dec 31 gift due Dec 10; Jan 15 2027 due Dec 10 (36 days early) ... Due date is
//    today plus 2 days regardless of gift date. Next step also labels Cash gifts as Stripe." A gift dated ahead is
//    thanked two days after its date; an older gift two days from today; the step names the gift's own source.
// PLANTED (proven able to fail): the due date main counted (today + 2) for a gift dated 38 days ahead; the draft
//    as main left it (gross).
"use strict";
const crypto = require("crypto");

async function money2Thanks({ ok, api, q, ORG, tok, TODAY, dayOffset }) {
  const one = async (sql, a) => (await q(sql, a))[0] || {};
  // A person as the Add person form makes one (kind 'person', so a gift opens its thank-you step).
  const person = async (_id, name) => {
    const r = await api("POST", "/donors", tok, { name, email: `${name.toLowerCase().replace(/[^a-z]+/g, ".")}@money2.invalid` });
    return r.body && (r.body.id || (r.body.donor && r.body.donor.id));
  };
  const gift = async (donor, body) => {
    const r = await api("POST", `/donors/${donor}/gifts`, tok, { idempotencyKey: crypto.randomUUID(), date: TODAY, type: "cash", payment_method: "cash", ...body });
    return r.body && (r.body.gift ? r.body.gift.id : r.body.id);
  };
  const queue = async () => ((await api("GET", "/thank-yous", tok)).body || {}).drafts || [];
  const step = async donor => (((await api("GET", `/threads?donorId=${donor}&scope=all`, tok)).body || {}).list || [])
    .find(it => it.kind === "thread" && it.lastTouch && it.lastTouch.kind === "gift");

  // ── §6 a partial refund changes the draft ──────────────────────────────────
  const PIA = await person("d_thanks1_pia", "Pia Wolstenholme");
  const g50 = await gift(PIA, { amount: 50 });
  const d0 = await one(`SELECT id, body FROM thank_you_drafts WHERE org_id=$1 AND gift_id=$2`, [ORG, g50]);
  ok("§6 fixture: the $50 gift's draft thanks for $50", /\$50\b/.test(d0.body || ""), d0.body);
  const rf = await api("POST", `/gifts/${g50}/refund`, tok, { amount: 20, date: TODAY, reason: "Paid twice for the raffle" });
  const d1 = await one(`SELECT * FROM thank_you_drafts WHERE id=$1`, [d0.id]);
  ok("§6 after a $20 refund the unsent draft thanks for $30, never $50", rf.status === 201 && /\$30\b/.test(d1.body || "") && !/\$50\b/.test(d1.body || ""), { status: rf.status, body: d1.body });
  ok("§6 …and says it changed and why", d1.amount_note_kind === "restated" && /^Changed after a refund: \$20 of the \$50 gift was refunded on [A-Z][a-z]{2} \d{1,2}, \d{4}, so this now thanks for \$30\.$/.test(d1.amount_note || ""), d1.amount_note);
  const qd = (await queue()).find(x => x.id === d0.id) || {};
  ok("§6 the queue shows $30 and the note", qd.amount === 30 && /\$30\b/.test(qd.body || "") && !/\$50\b/.test(qd.body || "") && qd.amountNote === d1.amount_note, { amount: qd.amount, note: qd.amountNote });
  const st = await step(PIA);
  ok("§6 the profile's thank step reads $30 received", !!st && st.lastTouch.amount === 30, st && st.lastTouch);
  ok("§6 the refund's answer says the thank-you changed", /thanks for the amount after the refund/.test((rf.body && rf.body.sentence) || ""), rf.body && rf.body.sentence);
  // Undo refund puts the words back (the draft is unsent).
  const undo = await api("POST", `/refunds/${rf.body.refundId}/undo`, tok, { reason: "Entered on the wrong gift" });
  const d2 = await one(`SELECT * FROM thank_you_drafts WHERE id=$1`, [d0.id]);
  ok("§6 Undo refund puts the draft back: $50, no note", undo.status === 200 && d2.body === d0.body && d2.amount_note === null, { status: undo.status, body: d2.body, note: d2.amount_note });
  // Words she wrote herself stay hers, and are marked.
  const MO = await person("d_thanks1_mo", "Mordecai Ashbury");
  const g80 = await gift(MO, { amount: 80 });
  const own = "Mordecai, what a joy to see you at the harvest supper. Thank you for standing with us this year.";
  await q(`UPDATE thank_you_drafts SET body=$3 WHERE org_id=$1 AND gift_id=$2`, [ORG, g80, own]);
  const rf2 = await api("POST", `/gifts/${g80}/refund`, tok, { amount: 30, date: TODAY, reason: "Half was for a ticket" });
  const d3 = await one(`SELECT * FROM thank_you_drafts WHERE org_id=$1 AND gift_id=$2`, [ORG, g80]);
  ok("§6 a draft in her own words is not rewritten: it is marked 'Amount changed since you wrote this'", rf2.status === 201 && d3.body === own && d3.amount_note_kind === "changed"
    && /^Amount changed since you wrote this: \$30 of the \$80 gift was refunded on .+\. The gift is now \$50\.$/.test(d3.amount_note || ""), d3);
  // PLANTED: the draft as main left it reads gross, and the check above would see $50.
  ok("§6 proven able to fail: the draft as main left it still names $50", /\$50\b/.test(d0.body || "") && !/\$30\b/.test(d0.body || ""));

  // ── §7 a thank-you is never due before its gift ───────────────────────────
  const thankFrom = (() => { try { return require("../../shared/numbers/thankDue").thankFrom; } catch (_) { return () => null; } })();   // missing on main
  const plus2 = d => { const t = new Date(d + "T12:00:00Z"); t.setUTCDate(t.getUTCDate() + 2); return t.toISOString().slice(0, 10); };
  const ahead = dayOffset(38), older = dayOffset(-30);
  const JAN = await person("d_thanks1_jan", "Januarius Pellow");
  await gift(JAN, { amount: 120, date: ahead });
  const tA = await one(`SELECT due_date::text AS due FROM threads WHERE org_id=$1 AND donor_id=$2 ORDER BY opened_on DESC LIMIT 1`, [ORG, JAN]);
  ok("§7 a gift dated 38 days ahead is thanked two days after its date, never before it", !tA.due || tA.due === plus2(ahead), { ahead, due: tA.due });
  ok("§7 …the rule says so: the later of the gift's day and today, plus two", thankFrom(ahead, TODAY) === ahead && thankFrom(older, TODAY) === TODAY && thankFrom(null, TODAY) === TODAY);
  const OLD = await person("d_thanks1_old", "Ottilie Gravenor");
  await gift(OLD, { amount: 45, date: older });
  // "Today" is the org's own day, the one the thread was opened on (the suite's clock is New York's; near midnight they differ).
  const tO = await one(`SELECT due_date::text AS due, LEFT(opened_on::text, 10) AS opened FROM threads WHERE org_id=$1 AND donor_id=$2 ORDER BY opened_on DESC LIMIT 1`, [ORG, OLD]);
  ok("§7 a gift dated a month back is thanked two days from today", !!tO.opened && tO.opened > older && tO.due === plus2(tO.opened), { older, opened: tO.opened, due: tO.due });
  // The source: a step a Stripe gift opened, then a Cash gift is the one waiting.
  await q(`UPDATE threads SET created_by='system:stripe-webhook', created_by_name='Stripe (online)' WHERE org_id=$1 AND donor_id=$2`, [ORG, OLD]);
  await gift(OLD, { amount: 15, payment_method: "cash" });
  const sO = await step(OLD);
  ok("§7 the Next step names the gift's own source: Cash, never Stripe", !!sO && sO.lastTouch.source === "Cash" && !sO.lastTouch.actor, sO && sO.lastTouch);
  // PLANTED: main's due date (today + 2) for the gift dated ahead.
  ok("§7 proven able to fail: main's today-plus-two puts the gift dated ahead's thank-you before the gift", plus2(TODAY) < ahead);
}

module.exports = { money2Thanks };
