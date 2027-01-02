// BUILD-58 Part 3 — dispute / chargeback handling, driven by the REAL Stripe
// dispute payload recorded by scripts/ops/build58-stripe-drill.js §C
// (tests/fixtures/external/stripe-charge.dispute.created.json). The whole
// point of the fixture-provenance property: this suite runs the deterministic
// created → (won | lost) lifecycle against the recorded shape, so the
// behavior stays pinned without a live Stripe on every CI run.
//
// Contract (the boundary drill found NONE of this existed before):
//   • charge.dispute.created — the gift is FLAGGED (disputed_at, dispute_status)
//     and a LOUD high-priority staff task is created. NOT reversed (the money
//     is only held; the org may win). Idempotent.
//   • charge.dispute.closed / won — flag → won, gift kept, funds reinstated note.
//   • charge.dispute.closed / lost — FIX-207: the gift stays, and what the bank took is a
//     row under it (receipt voided, the books and the donor total down by it).
//   • Steward asks Stripe what each dispute is now, so a stand-in answers (lib/disputeStand.js).

const { ok, summary, q, closeDb, BASE, api, login } = require("./helpers");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { testNow, civilDay } = require("./clock");

const WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET || "whsec_localtest";
const uniq = () => Math.random().toString(36).slice(2, 8);
const settle = (ms = 500) => new Promise(r => setTimeout(r, ms));

let stripe;   // the stand-in: it says of a dispute what the last message about it said
function signAndSend(type, object, account) {
  stripe.put(object);
  const payload = JSON.stringify({ id: "evt_" + uniq(), type, account, data: { object } });
  const t = Math.floor(testNow() / 1000);
  const sig = crypto.createHmac("sha256", WEBHOOK_SECRET).update(`${t}.${payload}`).digest("hex");
  return fetch(BASE + "/stripe/webhook", {
    method: "POST",
    headers: { "Content-Type": "application/json", "stripe-signature": `t=${t},v1=${sig}` },
    body: payload,
  }).then(r => r.json().catch(() => ({})));
}

async function seedGift(orgId, donorId, piId, amount) {
  const giftId = "g_" + uniq();
  await q(`INSERT INTO gifts (id, org_id, donor_id, amount, date, type, stripe_payment_id) VALUES ($1,$2,$3,$4,$5,'cash',$6)`,
    [giftId, orgId, donorId, amount, civilDay(), piId]);
  // one ledger stamp + one active receipt, the shape a real online gift leaves
  const [acct] = await q(`SELECT id FROM accounts WHERE org_id=$1 AND code='4010' LIMIT 1`, [orgId]);
  const [fund] = await q(`SELECT id FROM fin_funds WHERE org_id=$1 AND restricted=false LIMIT 1`, [orgId]);
  await q(`INSERT INTO fin_transactions (id,org_id,date,description,vendor_donor,amount,type,account_id,fund_id,donor_id,source,gift_id) VALUES ($1,$2,$3,'Online gift','D',$4,'income',$5,$6,$7,'online',$8)`,
    ["ft_" + uniq(), orgId, civilDay(), amount, acct.id, fund.id, donorId, giftId]);
  await q(`INSERT INTO receipts (id,org_id,donor_id,gift_id,type,receipt_number,amount,deductible_amount,snapshot,pdf_data) VALUES ($1,$2,$3,$4,'gift',$5,$6,$6,'{}','')`,
    ["rcpt_" + uniq(), orgId, donorId, giftId, "2026-" + uniq(), amount]);
  await q(`UPDATE donors SET total_giving=total_giving+$1, gift_count=gift_count+1 WHERE id=$2`, [amount, donorId]);
  return giftId;
}

(async () => {
  console.log("stripe-disputes (BUILD-58 Part 3)");
  stripe = await require("./lib/disputeStand").start();

  // ── the recorded real dispute payload is the fixture ─────────────────────
  const fixPath = path.join(__dirname, "fixtures", "external", "stripe-charge.dispute.created.json");
  ok("recorded real dispute fixture exists", fs.existsSync(fixPath), fixPath);
  const fixture = JSON.parse(fs.readFileSync(fixPath, "utf8"));
  ok("fixture carries provenance (real Stripe, test mode)", fixture._provenance?.service === "stripe" && fixture._provenance?.mode === "test", fixture._provenance);
  const disputeShape = fixture.event.data.object;
  ok("fixture is a charge.dispute.created payload", fixture.event.type === "charge.dispute.created" && disputeShape.object === "dispute", fixture.event.type);

  // ── fixture org (chart of accounts provisioned by ensureOrgLedger) ───────
  const acctId = "acct_disp_" + uniq();
  const orgId = "org_disp_" + uniq();
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,plan,subscription_status,stripe_account_id) VALUES ($1,'Dispute Org',$2,1,'trial','trialing',$3)`,
    [orgId, "disp-" + uniq(), acctId]);
  // provision the ledger the way a real org gets it (register calls ensureOrgLedger)
  const [a] = await q(`SELECT id FROM accounts WHERE org_id=$1 AND code='4010'`, [orgId]);
  if (!a) {
    await q(`INSERT INTO accounts (id,org_id,code,name,type,subtype) VALUES ($1,$2,'4010','Individual Contributions','revenue','contributions')`, ["acc_" + uniq(), orgId]);
    await q(`INSERT INTO fin_funds (id,org_id,name,restricted) VALUES ($1,$2,'General Operating',false)`, ["ff_" + uniq(), orgId]);
  }
  const donorId = "d_disp_" + uniq();
  await q(`INSERT INTO donors (id,org_id,name,email,total_giving,gift_count) VALUES ($1,$2,'Dispute Donor','dd@x.org',0,0)`, [donorId, orgId]);

  // The dispute as Stripe has it: one for each payment, for `dollars`, and the money back in hand when it is won after a loss.
  const useShape = (piId, dollars, over = {}) => ({ ...disputeShape, id: "dp_" + piId, payment_intent: piId, charge: "ch_" + piId, amount: dollars * 100,
    balance_transactions: [{ ...disputeShape.balance_transactions[0], amount: -dollars * 100 }], ...over });

  // ── §1 created → flag + LOUD task, no reversal ───────────────────────────
  console.log("\n§1 dispute.created flags loudly, reverses nothing");
  const pi1 = "pi_disp_" + uniq();
  const gift1 = await seedGift(orgId, donorId, pi1, 95);
  await signAndSend("charge.dispute.created", useShape(pi1, 95, { status: "needs_response", reason: "fraudulent" }), acctId);
  await settle();
  {
    const [g] = await q(`SELECT disputed_at, dispute_status FROM gifts WHERE id=$1`, [gift1]);
    ok("gift flagged disputed_at + status=needs_response", g?.disputed_at != null && g.dispute_status === "needs_response", g);
    const stamps = await q(`SELECT id FROM fin_transactions WHERE gift_id=$1`, [gift1]);
    ok("ledger stamp NOT removed (money only held)", stamps.length === 1, stamps.length);
    const tasks = await q(`SELECT title, priority, due FROM tasks WHERE org_id=$1 AND title ILIKE '%disput%'`, [orgId]);
    ok("a high-priority staff task was created with a respond-by deadline", tasks.length === 1 && tasks[0].priority === "high" && !!tasks[0].due, tasks);
    const notes = await q(`SELECT id FROM interactions WHERE donor_id=$1 AND note ILIKE '%dispute opened%'`, [donorId]);
    ok("a donor timeline note records the dispute", notes.length === 1, notes.length);
  }

  // ── §2 created is idempotent (redelivery / update) ───────────────────────
  console.log("\n§2 idempotent under redelivery");
  await signAndSend("charge.dispute.created", useShape(pi1, 95, { status: "needs_response" }), acctId);
  await signAndSend("charge.dispute.updated", useShape(pi1, 95, { status: "under_review" }), acctId);
  await settle();
  {
    const tasks = await q(`SELECT id FROM tasks WHERE org_id=$1 AND title ILIKE '%disput%'`, [orgId]);
    ok("redelivery did NOT create a second task", tasks.length === 1, tasks.length);
    const [g] = await q(`SELECT id FROM gifts WHERE id=$1`, [gift1]);
    ok("gift still present (update didn't reverse it)", !!g, null);
  }

  // ── §3 closed / won → flag cleared to won, gift kept ─────────────────────
  console.log("\n§3 dispute won keeps the gift");
  await signAndSend("charge.dispute.closed", useShape(pi1, 95, { status: "won" }), acctId);
  await settle();
  {
    const [g] = await q(`SELECT dispute_status FROM gifts WHERE id=$1`, [gift1]);
    ok("won: gift kept, dispute_status=won", g?.dispute_status === "won", g);
    const notes = await q(`SELECT id FROM interactions WHERE donor_id=$1 AND note ILIKE '%dispute won%'`, [donorId]);
    ok("a funds-reinstated note recorded", notes.length === 1, notes.length);
  }

  // ── §4 closed / lost → reversed like a full refund ───────────────────────
  console.log("\n§4 dispute lost reverses the gift");
  const pi2 = "pi_disp_" + uniq();
  const gift2 = await seedGift(orgId, donorId, pi2, 120);
  const [{ total_giving: beforeTotal }] = await q(`SELECT total_giving FROM donors WHERE id=$1`, [donorId]);
  await signAndSend("charge.dispute.created", useShape(pi2, 120, { status: "needs_response" }), acctId);
  await settle();
  await signAndSend("charge.dispute.closed", useShape(pi2, 120, { status: "lost" }), acctId);
  await settle();
  {
    const g = await q(`SELECT id, amount::float AS amount, refund_of, dispute_status, external_id, created_by FROM gifts WHERE id=$1 OR refund_of=$1 ORDER BY amount DESC`, [gift2]);
    ok("lost: the gift stays, and what the bank took is a row under it, named after the dispute", g.length === 2 && g[0].id === gift2 && g[0].amount === 120 && g[0].dispute_status === "lost"
      && g[1].amount === -120 && g[1].external_id === `dispute:dp_${pi2}` && g[1].created_by === "system:stripe-webhook", g);
    const [stamps] = await q(`SELECT COUNT(*)::int AS n, SUM(amount)::float AS left FROM fin_transactions WHERE gift_id = ANY($1::text[])`, [g.map(x => x.id)]);
    ok("lost: the books have both, and they come to $0", stamps.n === 2 && stamps.left === 0, stamps);
    const rcpt = await q(`SELECT voided_at, void_reason FROM receipts WHERE org_id=$1 AND void_reason ILIKE '%dispute%'`, [orgId]);
    ok("lost: the receipt was voided (chargeback reason)", rcpt.length === 1 && rcpt[0].voided_at != null, rcpt);
    const [{ total_giving: afterTotal }] = await q(`SELECT total_giving FROM donors WHERE id=$1`, [donorId]);
    ok("lost: donor total recalced down by the lost gift", Number(afterTotal) === Number(beforeTotal) - 120, { beforeTotal, afterTotal });
    const notes = await q(`SELECT id FROM interactions WHERE donor_id=$1 AND note ILIKE '%dispute lost%'`, [donorId]);
    ok("a reversal note recorded", notes.length === 1, notes.length);
  }

  // ── §5 BUILD-65 Part 7 — withdrawn-then-reinstated: a LOST dispute later
  // won on appeal (funds_reinstated) must RESTORE the reversed gift ─────────
  console.log("\n§5 dispute reinstated (won on appeal) restores the reversed gift");
  const pi3 = "pi_disp_" + uniq();
  const gift3 = await seedGift(orgId, donorId, pi3, 300);
  const [rcpt3] = await q(`SELECT id, receipt_number, amount FROM receipts WHERE gift_id=$1 AND type='gift'`, [gift3]);
  const [{ total_giving: base3 }] = await q(`SELECT total_giving FROM donors WHERE id=$1`, [donorId]);
  await signAndSend("charge.dispute.created", useShape(pi3, 300, { status: "needs_response" }), acctId);
  await settle();
  await signAndSend("charge.dispute.closed", useShape(pi3, 300, { status: "lost" }), acctId);
  await settle();
  {
    const [g] = await q(`SELECT refunded_in_full FROM gifts WHERE id=$1`, [gift3]);
    ok("reinstate-setup: nothing of the gift is left after the loss", g && g.refunded_in_full === true, g);
  }
  // Now the org appeals and wins — Stripe returns the money.
  await signAndSend("charge.dispute.funds_reinstated", useShape(pi3, 300, { status: "won" }), acctId);
  await settle();
  {
    const [g] = await q(`SELECT id, amount, dispute_status FROM gifts WHERE org_id=$1 AND stripe_payment_id=$2`, [orgId, pi3]);
    ok("reinstated: the gift counts in full, with no row under it", !!g && !(await q("SELECT 1 FROM gifts WHERE refund_of=$1", [g.id])).length, g);
    ok("reinstated: dispute_status=won", g?.dispute_status === "won", g?.dispute_status);
    const stamps = await q(`SELECT id FROM fin_transactions WHERE org_id=$1 AND gift_id=$2`, [orgId, g?.id]);
    ok("reinstated: the ledger stamp is back (one)", stamps.length === 1, stamps.length);
    const [rc] = await q(`SELECT voided_at, gift_id, receipt_number FROM receipts WHERE id=$1`, [rcpt3.id]);
    ok("reinstated: the receipt is un-voided and re-linked", rc && rc.voided_at == null && rc.gift_id === g?.id, rc);
    // The SAME receipt row is un-voided (not a new one), so the donor's original
    // number stands — their filed paperwork stays valid, no re-numbering. (The
    // void itself sends no donor notice, so there's nothing to contradict.)
    ok("reinstated: the receipt keeps its ORIGINAL number", rc && rc.receipt_number === rcpt3.receipt_number, { was: rcpt3.receipt_number, now: rc?.receipt_number });
    const [{ total_giving: after3 }] = await q(`SELECT total_giving FROM donors WHERE id=$1`, [donorId]);
    ok("reinstated: donor total is whole again", Number(after3) === Number(base3), { base3, after3 });
    const notes = await q(`SELECT id FROM interactions WHERE donor_id=$1 AND note ILIKE 'Dispute won: the bank returned $300%'`, [donorId]);
    ok("reinstated: a restoration note recorded", notes.length >= 1, notes.length);
  }
  // idempotent: a redelivered funds_reinstated makes no second gift/stamp
  await signAndSend("charge.dispute.funds_reinstated", useShape(pi3, 300, { status: "won" }), acctId);
  await settle();
  {
    const g = await q(`SELECT id FROM gifts WHERE org_id=$1 AND stripe_payment_id=$2`, [orgId, pi3]);
    ok("reinstated: redelivery makes no duplicate gift", g.length === 1, g.length);
  }

  // ── §6 MONEY-5 item 1: the Stripe card's "N gifts, $X in the last 30 days" opens on its rows ──
  // Fleet (11 Dec): Settings → Connections → Stripe → Manage → the $260 button opened on "Internal server
  // error". The panel read a column that does not exist (g.fee_amount). Red on main: a 500. Now the panel
  // foots to the card, gift for gift and cent for cent (a refund row and a deleted gift on neither), and
  // each row and the gift itself carry the Stripe payment id.
  console.log("\n§6 MONEY-5: the Stripe card's gifts open on their rows");
  {
    const email = `${orgId}@test.local`;
    await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Ida Varga','admin')`,
      ["u_" + orgId, orgId, email, require("bcryptjs").hashSync("loadtest1234", 4)]);
    const tok = await login(email, "loadtest1234");
    const goneDonor = "d_disp_" + uniq();   // a deleted person's gift is on neither (FIX-52)
    await q(`INSERT INTO donors (id,org_id,name,email,total_giving,gift_count) VALUES ($1,$2,'Gone Donor','gone@x.org',0,0)`, [goneDonor, orgId]);
    const goneId = await seedGift(orgId, goneDonor, "pi_gone_" + uniq(), 40);
    await q(`UPDATE donors SET deleted_at=NOW() WHERE id=$1`, [goneDonor]);
    const cs = (await api("GET", "/connections", tok)).body;
    const card = (Array.isArray(cs) ? cs : (cs.cards || cs.connections || [])).find(c => c.id === "own_stripe");
    const panel = await api("GET", "/connections/own_stripe/gifts", tok);
    ok("§6 the panel opens (no 500)", panel.status === 200, { status: panel.status, body: panel.body });
    const rows = (panel.body && panel.body.rows) || [];
    ok("§6 the panel foots to the card: same count, same cents", card && card.gifts30 > 0 && rows.length === card.gifts30
      && rows.reduce((t, r) => t + r.amountCents, 0) === card.dollars30Cents && panel.body.totalCents === card.dollars30Cents,
      { card: card && { n: card.gifts30, c: card.dollars30Cents }, rows: rows.length, cents: panel.body && panel.body.totalCents });
    ok("§6 every row carries its Stripe payment id, and the deleted person's gift is on no row",
      rows.length > 0 && rows.every(r => /^pi_/.test(r.stripePaymentId || "")) && !rows.some(r => r.id === goneId), rows.map(r => r.stripePaymentId));
    const dg = (await api("GET", `/donors/${donorId}`, tok)).body;   // the profile's gift read (useProfilePipeline loadGiftsFull)
    const list = (dg && dg.gifts) || [];
    ok("§6 the gift's own record carries the payment id the profile shows", list.some(g => g.id === rows[0].id && g.stripe_payment_id === rows[0].stripePaymentId),
      list.slice(0, 3).map(g => ({ id: g.id, pi: g.stripe_payment_id })));
    const gt = fs.readFileSync(path.join(__dirname, "..", "client", "src", "components", "profile", "GivingTab.jsx"), "utf8");
    ok("§6 the profile's gift row draws the payment id", gt.includes('data-testid="dp-gift-stripe-payment"'), "GivingTab.jsx");
    await q(`DELETE FROM user_sessions WHERE user_id=$1`, ["u_" + orgId]).catch(() => {});
    await q(`DELETE FROM users WHERE id=$1`, ["u_" + orgId]).catch(() => {});
  }

  // ── §7 FIX-309: a gift Stripe took back asks for no thank-you (tests/lib/fix309Checks.js) ──
  console.log("\n§7 FIX-309: a gift given back in Stripe, or lost to a dispute, takes its thank-you with it");
  await require("./lib/fix309Checks").fix309({ ok, q, api, login, base: BASE, secret: WEBHOOK_SECRET, stripe });

  // ── §8 FIX-207: exactly what the bank took comes off, once, and comes back if it gives it back (tests/lib/fix207Checks.js) ──
  console.log("\n§8 FIX-207: what the bank took");
  await require("./lib/fix207Checks").fix207({ ok, q, api, login, base: BASE, secret: WEBHOOK_SECRET, stripe });
  await stripe.stop();

  // cleanup
  for (const t of ["dispute_reversals", "fin_transactions", "receipts", "tasks", "interactions", "gifts", "budgets", "accounts", "fin_funds", "donors"])
    await q(`DELETE FROM ${t} WHERE org_id=$1`, [orgId]).catch(() => {});
  await q(`DELETE FROM orgs WHERE id=$1`, [orgId]);

  await closeDb();
  summary();
})().catch(e => { console.error(e); process.exit(1); });
