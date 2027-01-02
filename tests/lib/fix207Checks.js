// tests/lib/fix207Checks.js · FIX-207, run by tests/stripe-disputes.test.js §8. WHAT THE BANK TOOK COMES OFF ONCE, AND COMES BACK.
//
// Each case is a made-up person with one $120 card gift, Stripe's own signed messages, and a stand-in for Stripe that says what
// the dispute is now (disputeStand.js). After each step every place that says the amount is read: the gift and its rows, the
// person's total, the books, the live receipt, what has gone back in all. FIX207=a,b runs some of them.
// RED ON MAIN (862690e1): every case but j and n. What turns red when a part is taken out: docs/history/FIX-207.md.
"use strict";
const crypto = require("crypto");
const { dayOffset, testNow } = require("../clock");

async function fix207({ ok, q, api, login, base, secret, stripe }) {
  const tag = crypto.randomBytes(3).toString("hex"), ORG = `org_fix207_${tag}`, ACCT = `acct_${ORG}`, one = async (s, p) => (await q(s, p))[0] || null;
  let n = 0;
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,timezone_confirmed_at,stripe_account_id,stripe_connected,emails_enabled,receipts_enabled,receipt_address,legal_name,ein,onboarded_at,created_at)
           VALUES ($1,'Dispute Fixture',$2,1,'active','team','America/New_York',NOW(),$3,true,true,true,'12 Quay Street, Saltmarsh, ME 04101','Dispute Fixture Inc','12-3456781',NOW()-INTERVAL '90 days',NOW()-INTERVAL '90 days')`, [ORG, ORG.replace(/_/g, "-"), ACCT]);
  await q("INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Rae Dunn','admin')", [`u_${ORG}`, ORG, `${ORG}@staff.test`, require("bcryptjs").hashSync("loadtest1234", 4)]);
  const tok = await login(`${ORG}@staff.test`, "loadtest1234");
  const post = (type, obj) => {
    const payload = JSON.stringify({ id: `evt_${tag}_${++n}`, object: "event", type, account: ACCT, data: { object: obj } }), t = Math.floor(testNow() / 1000);
    return fetch(`${base}/stripe/webhook`, { method: "POST", body: payload, headers: { "Content-Type": "application/json", "stripe-signature": `t=${t},v1=${crypto.createHmac("sha256", secret).update(`${t}.${payload}`).digest("hex")}` } }).then(r => r.status);
  };
  const person = async name => (await api("POST", "/donors", tok, { name, email: `${name.toLowerCase().replace(/\W+/g, ".")}.${++n}@giver.test` })).body.id;
  // A $120 gift with a receipt; `refunded` of it given back in Steward, which Stripe knows too.
  const gift = async (name, { refunded = 0, more = {} } = {}) => {
    const d = await person(name), r = await api("POST", `/donors/${d}/gifts`, tok, { amount: 120, date: dayOffset(0), paymentMethod: "Card", idempotencyKey: `${tag}${++n}`, ...more }), id = (r.body.gift || r.body).id, pi = `pi_${id}`;
    if (!id) throw new Error(`no gift: ${JSON.stringify(r)}`);
    await api("POST", `/gifts/${id}/receipt`, tok, { send: false });
    if (refunded) { const x = await api("POST", `/gifts/${id}/refund`, tok, { amount: refunded, reason: "Asked for it" }); if (x.status > 299) throw new Error(x.text); }
    await q("UPDATE gifts SET stripe_payment_id=$2 WHERE id=$1", [id, pi]); stripe.charge(pi, 12000, refunded * 100);
    return { id, d, pi };
  };
  // A dispute of `took` dollars as Stripe has it, and then as it becomes. `gave`: what the bank returned.
  const dispute = (g, took, status = "needs_response") => stripe.put({ id: `dp_${tag}_${++n}`, payment_intent: g.pi, charge: `ch_${g.pi}`, status, reason: "fraudulent", amount: took * 100, balance_transactions: [{ amount: -took * 100, currency: "usd" }] });
  const now = (x, status, gave = 0) => stripe.put({ ...x, status, balance_transactions: [...x.balance_transactions, ...(gave ? [{ amount: gave * 100, currency: "usd" }] : [])] });
  const lose = async (g, took, gave = 0) => { const x = dispute(g, took); await post("charge.dispute.created", x); const y = now(x, "lost", gave); return { x: y, s: await post("charge.dispute.closed", y) }; };
  const win = async (x, gave) => { const y = now(x, "won", gave); await post("charge.dispute.funds_reinstated", y); return y; };
  const inStripe = (g, all) => { stripe.charge(g.pi, 12000, all * 100); return post("charge.refunded", { id: `ch_${g.pi}`, object: "charge", payment_intent: g.pi, amount: 12000, amount_refunded: all * 100, currency: "usd" }); };

  const see = async g => {
    const r = await one(`SELECT (SELECT COUNT(*)::int FROM gifts WHERE id=$1) AS on_file, (SELECT dispute_status FROM gifts WHERE id=$1) AS status, (SELECT COALESCE(SUM(amount),0)::float FROM gifts WHERE id=$1 OR refund_of=$1) AS "left",
        (SELECT total_giving::float FROM donors WHERE id=$2) AS total, (SELECT gift_count::int FROM donors WHERE id=$2) AS count,
        (SELECT COALESCE(SUM(t.amount),0)::float FROM fin_transactions t WHERE t.org_id=$3 AND (t.gift_id=$1 OR t.gift_id IN (SELECT id FROM gifts WHERE refund_of=$1))) AS books,
        (SELECT COALESCE(json_agg(amount::float), '[]') FROM receipts WHERE org_id=$3 AND donor_id=$2 AND type='gift' AND voided_at IS NULL) AS receipts`, [g.id, g.d, ORG]);
    const RF = require("../../shared/numbers/refundFacts"), b = await q(`SELECT COALESCE(SUM(cents),0)::int AS c FROM (${RF.REFUNDS_SQL.replace(/\?/g, (() => { let i = 0; return () => `$${++i}`; })())}) z WHERE z.gift_id='${g.id}'`, [ORG, ORG]);
    return { ...r, back: b[0].c / 100 };
  };
  // `left` of the $120 counts, everywhere.
  const all = async (what, g, left, status) => {
    const r = await see(g);
    ok(`${what}: $${left} of the $120 counts, in every place`, r.on_file === 1 && r.left === left && r.total === left && r.count === (left > 0 ? 1 : 0) && r.books === left && r.receipts.join() === (left > 0 ? String(left) : "") && r.back === 120 - left && r.status === status, r);
  };
  const lines = async g => (await q("SELECT note, created_by FROM interactions WHERE org_id=$1 AND donor_id=$2 AND note LIKE 'Dispute%' ORDER BY created_at", [ORG, g.d])).map(r => r.note);

  const cases = {
    async a() {
      const g = await gift("Ada Birch", { refunded: 30 }), { x } = await lose(g, 90);
      await all("a $30 refunded, then the other $90 lost", g, 0, "lost");
      await post("charge.dispute.closed", x); await Promise.all([post("charge.dispute.closed", x), post("charge.dispute.updated", x)]); await all("a told three more times, two at once", g, 0, "lost");
      const w = await win(x, 90); await all("a won back", g, 90, "won");
      await post("charge.dispute.closed", { ...x }); await post("charge.dispute.created", { ...x, status: "needs_response" }); await all("a and then the old messages again, late", g, 90, "won");
      await post("charge.dispute.funds_reinstated", w); const said = await lines(g);
      ok("a the timeline says each thing once", said.join("|") === "Dispute opened: $90 online gift was disputed via the donor's bank (fraudulent): respond in Stripe|Dispute lost: the bank took back $90 of the $120 gift. None of it is left.|Dispute won: the bank returned $90. $90 of this gift counts again.", said);
      ok("a …and staff had one task", (await q("SELECT 1 FROM tasks WHERE org_id=$1 AND donor_id=$2 AND title LIKE 'Payment disputed%'", [ORG, g.d])).length === 1);
    },
    async b() {
      const g = await gift("Bea Alder", { refunded: 30 }); await lose(g, 120, 30);
      await all("b $30 refunded, all $120 disputed and only the $30 returned, which Stripe calls lost", g, 0, "lost");
    },
    async c() {
      const g = await gift("Cy Rowan"), { x } = await lose(g, 50); await all("c the bank takes $50", g, 70, "part_lost");
      await inStripe(g, 20); await all("c and then $20 is refunded in Stripe's own page", g, 50, "part_lost");
      const r = await api("GET", `/donors/${g.d}`, tok), row = (r.body.gifts || []).find(y => y.dispute_loss);
      ok("c the row under the gift says the bank took it, and offers no Undo", !!row && Number(row.amount) === -50 && row.undo_refund.open === false && /^The donor's bank took this back on .+ If the bank returns it, Steward puts it back\.$/.test(row.undo_refund.words) && (r.body.gifts || []).filter(y => y.dispute_loss).length === 1, row);
      const no = [(await api("POST", `/refunds/${row.id}/undo`, tok, { reason: "mistake" })).status, (await api("DELETE", `/gifts/${row.id}`, tok)).status, (await api("PUT", `/gifts/${row.id}`, tok, { amount: -10 })).status, (await api("PUT", `/gifts/${row.id}/extras`, tok, { softCredits: [] })).status];
      ok("c nor can it be undone, deleted or changed by hand", no.join() === "409,409,409,409", no); await all("c still", g, 50, "part_lost");
      await win(x, 50); await all("c the $50 returned", g, 100, "won");
    },
    async d() {
      const g = await gift("Dot Hazel"); stripe.charge(g.pi, 12000, 3000);   // refunded in Stripe's page, and its message is late
      const { x } = await lose(g, 90); await inStripe(g, 30); await all("d a refund's message that comes after the loss", g, 0, "lost"); await win(x, 90); await all("d won back", g, 90, "won");
    },
    async e() {
      const g = await gift("Eli Pine"), x = dispute(g, 120, "lost"); await post("charge.dispute.created", x); await all("e a dispute that opens already lost", g, 0, "lost");
      ok("e nobody is asked to answer it", !(await q("SELECT 1 FROM tasks WHERE org_id=$1 AND donor_id=$2 AND title LIKE 'Payment disputed%'", [ORG, g.d])).length);
    },
    async f() {
      const g = await gift("Fay Cedar"), a = await lose(g, 50), b = await lose(g, 70); await all("f two disputes on one payment, both lost", g, 0, "lost");
      await win(b.x, 70); await all("f the second won back", g, 70, "part_lost"); await win(a.x, 50); await all("f and the first", g, 120, "won");
    },
    async g() {
      const g = await gift("Gil Maple"), x = dispute(g, 120, "lost"); stripe.down = true; const s = await post("charge.dispute.closed", x); stripe.down = false;
      ok("g Stripe can't be asked: it is told to send the message again", s === 500, s); await all("g …and nothing is taken off on the message's word", g, 120, null);
      await post("charge.dispute.closed", x); await all("g told again", g, 0, "lost");
      const asked = stripe.asked, other = await post("charge.dispute.closed", { ...x, id: "dp_other", payment_intent: "pi_not_here" }), h = await gift("Gia Maple"), nope = await post("charge.dispute.closed", { ...x, id: "dp_gone", payment_intent: h.pi });
      ok("g a payment that isn't here is not asked about, and a dispute Stripe doesn't know changes nothing", other === 200 && nope === 200 && stripe.asked === asked + 1, [other, nope, stripe.asked - asked]); await all("g", h, 120, null);
    },
    async h() {   // a gift an older build deleted, its $30 refund left standing, the person merged into another since
      const g = await gift("Hal Elm", { refunded: 30 }), x = stripe.put({ ...dispute(g, 90, "lost") }), snap = await one("SELECT * FROM gifts WHERE id=$1", [g.id]), rc = await one("SELECT id FROM receipts WHERE gift_id=$1 AND voided_at IS NULL", [g.id]);
      await q("INSERT INTO dispute_reversals (id,org_id,stripe_payment_id,dispute_id,gift_snapshot,receipt_id) VALUES ($1,$2,$3,$4,$5,$6)", [`drv_${g.id}`, ORG, g.pi, x.id, JSON.stringify(snap), rc.id]);
      await q("INSERT INTO gift_refund_facts (id,org_id,gift_id,stripe_payment_id,cents,refunded_on,source,created_by,created_by_name) VALUES ($1,$2,$3,$4,9000,$5,'stripe_dispute','system:stripe-webhook','Stripe (online)')", [`grf_${g.id}`, ORG, g.id, g.pi, dayOffset(0)]);
      await q("UPDATE receipts SET voided_at=NOW(), void_reason='Dispute lost', gift_id=NULL WHERE id=$1", [rc.id]); await q("UPDATE receipts SET gift_id=NULL WHERE gift_id=$1", [g.id]);
      await q("DELETE FROM fin_transactions WHERE gift_id=$1", [g.id]); await q("DELETE FROM gifts WHERE id=$1", [g.id]);
      const keep = await person("Hal Elm Kept"), m = await api("POST", "/donors/merge", tok, { primaryId: keep, secondaryId: g.d }); g.d = keep;
      await post("charge.dispute.closed", x); ok("h (the person was merged)", m.status === 200, m.body); await all("h a gift an older build deleted for a loss, told again: back on file with what was taken", g, 0, "lost");
      await win(x, 90); await all("h won back, on the person they are now", g, 90, "won"); ok("h the old copy is used up", !(await one("SELECT 1 FROM dispute_reversals WHERE org_id=$1", [ORG])));
    },
    async i() {
      const other = await person("Ivy Friend"), g = await gift("Ivy Ash", { more: { softCredits: [{ donorId: other, amount: 120 }], tribute: { type: "honor", name: "Nana Ash", notify: { name: "The Ash family", email: "ash@family.test" } } } });
      const keeps = async () => one("SELECT (SELECT COUNT(*)::int FROM gift_soft_credits WHERE gift_id=$1) AS credits, (SELECT COUNT(*)::int FROM tribute_notices WHERE gift_id=$1) AS letters", [g.id]), was = await keeps();
      const { x } = await lose(g, 120), at = await keeps(); await win(x, 120); const end = await keeps();
      ok("i the gift's soft credit and its letter to a family are there all the way", was.credits === 1 && [at, end].every(y => JSON.stringify(y) === JSON.stringify(was)), [was, at, end]); await all("i", g, 120, "won");
    },
    async j() {   // it pays a pledge
      const d = await person("Jo Beech"), p = (await api("POST", `/donors/${d}/pledges`, tok, { amount: 120, pledgedDate: dayOffset(-3), dueDate: dayOffset(20) })).body, P = (p.pledge || p).id;
      const r = await api("POST", `/donors/${d}/gifts`, tok, { amount: 120, date: dayOffset(0), paymentMethod: "Card", pledgeId: P }), g = { id: (r.body.gift || r.body).id, d }; g.pi = `pi_${g.id}`;
      await api("POST", `/gifts/${g.id}/receipt`, tok, { send: false }); await q("UPDATE gifts SET stripe_payment_id=$2 WHERE id=$1", [g.id, g.pi]); stripe.charge(g.pi, 12000);
      const st = async () => (await one("SELECT status FROM pledges WHERE id=$1", [P]) || {}).status, was = await st(), { x } = await lose(g, 120), lost = await st(); await win(x, 120); const end = await st();
      ok("j a pledge it paid is owed again when it is lost, and paid when it is won back", was === "fulfilled" && lost !== "fulfilled" && end === "fulfilled", [was, lost, end]); await all("j", g, 120, "won");
    },
    async k() {   // the person is in the Trash when it is lost
      const g = await gift("Kit Larch"), { x } = (await api("DELETE", `/donors/${g.d}`, tok), await lose(g, 50)); await q("UPDATE donors SET deleted_at=NULL WHERE id=$1", [g.d]);
      await require("../../shared/numbers/donorTotals").recomputeStoredTotals((s, p) => q(s.replace(/\?/g, (() => { let i = 0; return () => `$${++i}`; })()), p), ORG, [g.d]).catch(() => {});
      await all("k lost while the person is in the Trash, and they come back", g, 70, "part_lost"); await win(x, 50); await all("k won", g, 120, "won");
    },
    async l() {   // what the words say
      const g = await gift("Lou Aspen"); await lose(g, 50); const bell = ((await api("GET", "/atlas/activity", tok)).body.items || []).filter(i => /^bell:/.test(String(i.id)) && /Lou Aspen/.test(i.line)).map(i => i.line);
      ok("l the bell says the bank took it, never that it was refunded", bell.some(s => /^The bank took back \$50 from Lou Aspen.s gift/.test(s)) && !bell.some(s => /refunded/.test(s)), bell);
      const m = JSON.stringify((await api("GET", `/finance/overview/month?month=${dayOffset(0).slice(0, 7)}`, tok)).body); ok("l so does Finance's month", m.includes("Taken back by the bank, not counted"), m.slice(0, 400));
    },
    async m() {   // a gift corrected to less than was refunded, so less than nothing of it is left
      const g = await gift("Mo Sorrel", { refunded: 30 }), e = await api("PUT", `/gifts/${g.id}`, tok, { amount: 20 }), x = dispute(g, 90), was = (await see(g)).left;
      const s = [await post("charge.dispute.created", x), await post("charge.dispute.closed", now(x, "lost"))], at = await see(g); s.push(await post("charge.dispute.funds_reinstated", now(x, "won", 90))); const end = await see(g);
      ok("m nothing is left for the bank to take: every message is answered, staff are asked once, and no amount moves", e.status < 300 && was === -10 && s.join() === "200,200,200" && at.left === -10 && end.left === -10
        && (await q("SELECT 1 FROM tasks WHERE org_id=$1 AND donor_id=$2 AND title LIKE 'Payment disputed%'", [ORG, g.d])).length === 1, [e.status, was, s, at, end]);
    },
    async o() {   // the receipt for what was left had gone to the donor
      const g = await gift("Oda Linden"), { x } = await lose(g, 50); await q("UPDATE receipts SET sent_at=NOW() + INTERVAL '1 second' WHERE gift_id=$1 AND voided_at IS NULL", [g.id]);
      await win(x, 50); const r = await see(g), last = (await lines(g)).pop();
      ok("o won back after the smaller receipt was sent: it stays, and the timeline says to send a corrected one", r.left === 120 && r.receipts.join() === "70" && /^Dispute won: the bank returned \$50\. \$120 of this gift counts again\. Receipt #\S+ already went to Oda Linden, so the receipts stay as they are: issue a corrected one from the gift\.$/.test(last), [r, last]);
    },
    async q() {   // the same, and only part of it is returned: a receipt is made for what is left now, so there is nothing for her to do
      const g = await gift("Quin Moss"), { x } = await lose(g, 90); await q("UPDATE receipts SET sent_at=NOW() + INTERVAL '1 second' WHERE gift_id=$1 AND voided_at IS NULL", [g.id]);
      await post("charge.dispute.updated", now(x, "lost", 50)); const r = await see(g), last = (await lines(g)).pop();
      ok("q part returned after the smaller receipt was sent: one receipt for $80, and the timeline asks nothing of her", r.left === 80 && r.receipts.join() === "80" && last.startsWith("Dispute lost: the bank kept $40 of the $120 gift and returned $50. $80 still counts.") && !/[Rr]eceipt/.test(last), [r, last]);
    },
    async p() {   // the new receipt is refused when the money is back
      const g = await gift("Pia Rowe"), { x } = await lose(g, 50); await q("UPDATE gifts SET stripe_payment_id=NULL WHERE id=$1", [g.id]);
      const back = await api("POST", `/gifts/${g.id}/refund`, tok, { amount: 20, reason: "Asked for it" }); if (back.status > 299) throw new Error(back.text); await q("UPDATE gifts SET stripe_payment_id=$2 WHERE id=$1", [g.id, g.pi]); stripe.charge(g.pi, 12000, 2000);
      await q(`CREATE OR REPLACE FUNCTION f207_no() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.org_id='${ORG}' AND NEW.amount=100 THEN RAISE EXCEPTION 'f207 refused'; END IF; RETURN NEW; END $$`);
      await q("CREATE TRIGGER f207_no BEFORE INSERT ON receipts FOR EACH ROW EXECUTE FUNCTION f207_no()");
      try { await win(x, 50); } finally { await q("DROP TRIGGER f207_no ON receipts"); await q("DROP FUNCTION f207_no()"); }
      const r = await see(g), last = (await lines(g)).pop();
      ok("p won back while the new receipt can't be saved: $100 counts, and the timeline says the receipt still says $50", r.left === 100 && r.receipts.join() === "50" && /could not be updated just now, so it still says \$50\./.test(last), [r, last]);
    },
    async n() {
      const g = await gift("Nan Yew"), x = dispute(g, 120); await post("charge.dispute.created", x); await all("n while the bank decides, nothing comes off", g, 120, "needs_response");
      await post("charge.dispute.closed", now(x, "won", 120)); await all("n won", g, 120, "won");
    },
  };
  const only = process.env.FIX207;
  for (const [k, run] of Object.entries(cases)) if (!only || only.split(",").includes(k)) await run().catch(e => ok(`${k}: ran to the end`, false, String(e.stack).split("\n").slice(0, 4)));
  await q("UPDATE orgs SET archived_at=NOW() WHERE id=$1", [ORG]).catch(() => {});
}
module.exports = { fix207 };
