// tests/money4.test.js: MONEY-4. GRANTS, REFUNDS, OFFLINE RECURRING, EIN AND IMPORT FOOTING.
// guards: INV-22 (docs/INVARIANTS.md)
// Guards money, donor data and what a donor sees. One fresh org (made-up names), then:
//   §1 W-1107-Finance-31 / W-1109-Finance-33: Wexford (awarded $120,000, no award
//      row) says "Awarded $120,000 · $0 received of $120,000", never "No payments
//      set up"; NEA (awarded, no amount, $35,000 typed Received) records its
//      award from the ask and the $35,000 becomes its first payment (GIFTS-1's
//      path). An awarded grant's application deadlines disappear from the
//      Deadlines list, the Calendar and Home's count; its report deadline stays.
//      scripts/ops/money4-grant-awards.js lists what it would record.
//   §2 W-1109-Finance-27: Record a refund. A partial refund nets the total and
//      keeps the count; the receipt is voided and reissued for the net. A full
//      refund drops the count and voids the receipt. A Stripe gift asks first,
//      naming the amount, then refunds in Stripe (mocked) once; Stripe's echo
//      changes nothing.
//   §2b MONEY-2 item 7: a refund that went back through Stripe never offers Undo ("Refunded through Stripe on <date>",
//      and record a new gift to correct it); a cash refund keeps its Undo; the route refuses in the same words.
//   §2c FIX-205: a refund is written down once, however often it is pressed and whoever hears of it first.
//   §3 W-1107-Finance-24: Recurring giving lists offline plans with a Source,
//      and MRR includes them ($250 monthly + $60 weekly = $510, by hand).
//   §4 W-1109-Fundraising-35X: the footer's EIN is orgs.ein; the editor's copy
//      is not read and can no longer be saved. scripts/ops/money4-ein-copies.js lists the org.
//   §5 W-1109-Finance-15 / W-1109-Atlas-13X: an import foots in rows AND dollars
//      ("File $13,650 = imported $3,675 + set aside $9,975 (future-dated
//      $3,375; matches deleted people $6,600) ✓"), and the list's flag is the
//      receipt's footing: a row whose columns disagree reads ✗ in both, even
//      with a stored "reconciled" in its summary.
//   §6 (browser, production build) the same screens, by clicks. NUMBERS-11 items 5 and 6: an empty
//      required field (refund Reason, Undo refund's Why, a grant's Funder) says so beside it and takes the
//      cursor; the grant form shows no number it will not save; a half-filled New Event asks before Back,
//      a rail link and closing the tab (red on main: no message by the field, focus on the button, a bare
//      50000 placeholder, Back and links silent).
//   §6a HONEST-6 item 6: a write nobody pressed for never clears a half-typed form (red on main: any write cleared it).
// HOW IT GOES RED ON MAIN: "payments not set up" / "No payments set up", no
// first payment, closed deadlines listed and counted (§1); no refund route (§2);
// offline plans missing and MRR $0 (§3); footer 84-2917365 (§4); no footing (§5).
// PLANTED: GET /imports's flag reads summary.reconciled instead of the footing → §5 red.
// Tests set their own clock (tests/clock.js). Sends nothing; Stripe is a local mock.
"use strict";
const fs = require("fs");
const path = require("path");
const http = require("http");
const bcrypt = require("bcryptjs");
const crypto = require("crypto");
const { ok, summary, login, api, q, closeDb, browserLegOrSkip, STRIPE_MOCK_PORT } = require("./helpers");
const { civilDay, dayOffset } = require("./clock");
const { DIST } = require("./lib/dist");

const ORG = "org_money4";
const SLUG = "money4-larkspur";
const PASSWORD = "loadtest1234";
const EMAIL = `${ORG}@test.local`;
const TODAY = civilDay(undefined, "America/New_York");
const APP = process.env.APP_URL || "http://localhost:4173";
const PW = path.join(process.env.PLAYWRIGHT_DIR || (process.env.HOME + "/steward-qa"), "node_modules", "playwright");
const optional = f => { try { return require(f); } catch { return null; } };
const ACT = ["system:test/money4", "MONEY-4 test"];

async function freshOrg() {
  const all = (await q(`SELECT table_name AS t FROM information_schema.columns WHERE table_schema='public' AND column_name='org_id' AND table_name <> 'orgs'`)).map(r => r.t);
  for (let pass = 0; pass < 5; pass++) {
    for (const t of all) await q(`DELETE FROM "${t}" WHERE org_id=$1`, [ORG]).catch(() => {});
    if (await q(`DELETE FROM orgs WHERE id=$1`, [ORG]).then(() => true).catch(() => false)) break;
  }
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone,legal_name,ein,receipt_address,receipts_enabled,stripe_account_id,stripe_connected)
           VALUES ($1,'Larkspur Money Four Trust',$2,1,'active','team','America/New_York','Larkspur Money Four Trust Inc','82-4331907','9 Fixture Lane',true,'acct_money4',true)`, [ORG, SLUG]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Ottoline Brack','admin')`, ["u_" + ORG, ORG, EMAIL, bcrypt.hashSync(PASSWORD, 4)]);
  return login(EMAIL, PASSWORD);
}
async function person(id, name, kind = "individual", deleted = false) {
  await q(`INSERT INTO donors (id,org_id,name,email,kind,person_types,created_by,created_by_name,deleted_at) VALUES ($1,$2,$3,$4,$5,'["donor"]'::jsonb,$6,$7,${deleted ? "NOW()" : "NULL"})`,
    [id, ORG, name, `${id}@money4.example.org`, kind, ...ACT]);
  return id;
}
const gift = async (tok, donor, body) => { const r = await api("POST", `/donors/${donor}/gifts`, tok, { idempotencyKey: crypto.randomUUID(), ...body }); return { ...r, id: r.body && (r.body.gift ? r.body.gift.id : r.body.id) }; };
const one = async (sql, a) => (await q(sql, a))[0] || {};
// NUMBERS-11 item 5: after a submit, is the cursor in this field, and is its own message beside it (aria-describedby)?
const requiredShown = (page, testid) => page.waitForTimeout(400).then(() => page.evaluate(t => {
  const el = document.querySelector(`[data-testid="${t}"]`);
  const a = document.activeElement;
  const ids = ((el && el.getAttribute("aria-describedby")) || "").split(/\s+/).filter(Boolean);
  const m = ids.map(i => document.getElementById(i)).find(Boolean);
  const r = m && m.getBoundingClientRect();
  return { focused: !!el && a === el, focusedOn: a && (a.getAttribute("data-testid") || a.tagName), msg: m ? m.textContent : "", visible: !!r && r.height > 0, invalid: el && el.getAttribute("aria-invalid") };
}, testid));

// The Stripe mock: every request recorded, a refund answered as made.
const stripeCalls = [];
let st205 = null;   // FIX-205's own stand-in, while §2c runs
function stripeMock() {
  return new Promise(res => {
    const srv = http.createServer((req, r) => { let b = ""; req.on("data", d => b += d); req.on("end", () => {
      if (st205) return st205.answer(req, r, b);
      stripeCalls.push({ url: req.url, body: b, account: req.headers["stripe-account"] || "" });
      r.setHeader("content-type", "application/json");
      r.end(JSON.stringify(req.url.startsWith("/v1/refunds") ? { id: "re_money4", object: "refund", status: "succeeded" } : { ok: true }));
    }); });
    srv.on("error", () => res(null));
    srv.listen(STRIPE_MOCK_PORT, () => res(srv));
  });
}
const stripeLib = require("stripe");
async function fire(evt) {
  const payload = JSON.stringify(evt);
  const header = stripeLib.webhooks.generateTestHeaderString({ payload, secret: process.env.STRIPE_WEBHOOK_SECRET || "whsec_localtest" });
  return (await fetch((process.env.BASE || "http://localhost:5601") + "/stripe/webhook", { method: "POST", headers: { "Content-Type": "application/json", "stripe-signature": header }, body: payload })).status;
}

(async () => {
  const tok = await freshOrg();
  const mock = await stripeMock();
  const GA = await import("../shared/grantAwardLine.js");
  const { deadlineWord } = await import("../shared/grantDeadline.js");

  // ── §1 · GRANTS: ONE STATE MACHINE ─────────────────────────────────────
  console.log("\n— §1 · Wexford and NEA —");
  await person("d_m4t_wexford", "Wexford Foundation", "organization");
  await person("d_m4t_nea", "Northbay Endowment for the Arts", "organization");
  await q(`INSERT INTO grants (id,org_id,funder,funder_donor_id,program,status,amount,amount_requested,amount_awarded,deadline,created_by,created_by_name)
           VALUES ('gr_m4t_wexford',$1,'Wexford Foundation','d_m4t_wexford','Harbour literacy','awarded',120000,120000,120000,$2,$3,$4)`, [ORG, dayOffset(37), ...ACT]);
  await q(`INSERT INTO grants (id,org_id,funder,funder_donor_id,program,status,amount,amount_requested,amount_awarded,received,deadline,created_by,created_by_name)
           VALUES ('gr_m4t_nea',$1,'Northbay Endowment for the Arts','d_m4t_nea','Summer arts','awarded',50000,50000,NULL,35000,$2,$3,$4)`, [ORG, dayOffset(20), ...ACT]);
  for (const [id, kind, d] of [["gm_m4t_loi", "loi_due", 5], ["gm_m4t_dec", "decision", 9], ["gm_m4t_rep", "report_due", 6]])
    await q(`INSERT INTO grant_milestones (id,org_id,grant_id,kind,due_date,state,created_by,created_by_name) VALUES ($1,$2,'gr_m4t_wexford',$3,$4,'pending',$5,$6)`, [id, ORG, kind, dayOffset(d), ...ACT]);
  const grantG = async id => { const g = (await api("GET", `/grants/${id}`, tok)).body || {};
    return { amount: Number(g.amount), amountAwarded: Number(g.amount_awarded) || 0, received: Number(g.received) || 0, status: g.status, deadline: String(g.deadline || "").slice(0, 10), awardPledgeId: g.award_pledge_id || null }; };
  const W = await grantG("gr_m4t_wexford");
  const wl = GA.grantAwardLine(W) || {};
  ok("§1 Wexford says Awarded $120,000 · $0 received of $120,000, never 'payments not set up'", wl.text === "Awarded $120,000 · $0 received of $120,000" && !/not set up/.test(wl.text), wl);
  const wt = GA.grantMoneyTiles(W, (d, o) => deadlineWord(d, TODAY, o), { pursuing: false });
  const tv = k => (wt.find(x => x.key === k) || {}).value;
  ok("§1 Wexford's tiles: Awarded $120,000, Received $0, Remaining $120,000, no 'No payments set up'",
    tv("awarded") === "$120,000" && tv("received") === "$0" && tv("remaining") === "$120,000" && !wt.some(x => /No payments/.test(String(x.value))), wt);
  const wp = (await api("GET", "/grants/gr_m4t_wexford/award-plan", tok)).body || {};
  ok("§1 Wexford's award panel reads from payments: $0 received of $120,000 awarded", wp.sentence === "$0.00 received of $120,000.00 awarded, $120,000.00 still to come." && wp.awardedCents === 12000000, wp);
  const N = await grantG("gr_m4t_nea");
  const nl = GA.grantAwardLine(N) || {};
  const nt = GA.grantMoneyTiles(N, (d, o) => deadlineWord(d, TODAY, o), { pursuing: false });
  ok("§1 NEA says one story: Awarded · $35,000 received · award amount not recorded · Record the award",
    nl.text === "Awarded · $35,000 received · award amount not recorded ·" && nl.action === "Record the award"
    && (nt.find(x => x.key === "received") || {}).value === "$35,000" && (nt.find(x => x.key === "awarded") || {}).value === "Not recorded", { nl, nt });
  const npPlan = (await api("GET", "/grants/gr_m4t_nea/award-plan", tok)).body || {};
  ok("§1 NEA's Record the award is prefilled from the ask ($50,000)", npPlan.askCents === 5000000, npPlan);
  // the script, before anything is recorded
  const { Pool } = require("pg");
  const pool = new Pool({ connectionString: process.env.DATABASE_URL || "postgresql://steward@localhost:5544/steward_loadtest" });
  const cl = await pool.connect();
  const lines = [];
  const dry = await require("../scripts/ops/money4-grant-awards.js").run({ client: cl, orgId: ORG, log: l => lines.push(l) });
  ok("§1 the grant script (dry run) would record both awards, NEA from its ask with its $35,000 as the first payment",
    dry.recorded === 2 && dry.rows.find(r => r.grantId === "gr_m4t_nea").amountCents === 5000000 && /\$35,000\.00 typed Received becomes its first payment/.test(lines.join("\n"))
    && (await one(`SELECT COUNT(*)::int AS n FROM pledges WHERE org_id=$1`, [ORG])).n === 0, lines);
  // moving to Awarded asks for the award (the stage machine)
  await q(`INSERT INTO grants (id,org_id,funder,funder_donor_id,program,status,amount,amount_requested,created_by,created_by_name) VALUES ('gr_m4t_sub',$1,'Wexford Foundation','d_m4t_wexford','Next year','submitted',8000,8000,$2,$3)`, [ORG, ...ACT]);
  const mv = await api("PATCH", "/grants/gr_m4t_sub/stage", tok, { status: "awarded" });
  ok("§1 moving to Awarded without an award asks for it (award_required)", mv.status === 409 && mv.body.code === "award_required", mv.body);
  // NEA's award, recorded the way the button records it
  const aw = await api("PUT", "/grants/gr_m4t_nea/award", tok, { amountAwarded: 50000, installmentCount: 1 });
  const first = await q(`SELECT amount::float AS a, external_id FROM gifts WHERE org_id=$1 AND donor_id='d_m4t_nea'`, [ORG]);
  ok("§1 recording NEA's award turns its $35,000 into the first payment (GIFTS-1's path, once)",
    aw.status === 200 && first.length === 1 && first[0].a === 35000 && first[0].external_id === "gifts1-received:gr_m4t_nea" && aw.body.firstPayment && aw.body.firstPayment.cents === 3500000, { aw: aw.body, first });
  const np = (await api("GET", "/grants/gr_m4t_nea/award-plan", tok)).body || {};
  const N2 = await grantG("gr_m4t_nea");
  ok("§1 NEA then reads $35,000 received of $50,000, Remaining $15,000", np.receivedCents === 3500000 && np.outstandingCents === 1500000 && N2.received === 35000 && N2.amountAwarded === 50000, { np, N2 });
  const aw2 = await api("PUT", "/grants/gr_m4t_nea/award", tok, { amountAwarded: 50000 });
  ok("§1 a second press writes no second payment", aw2.status === 200 && (await one(`SELECT COUNT(*)::int AS n FROM gifts WHERE org_id=$1 AND donor_id='d_m4t_nea'`, [ORG])).n === 1);
  // deadlines
  const dl = ((await api("GET", "/grants/deadlines", tok)).body || {}).milestones || [];
  const wex = dl.filter(m => m.grantId === "gr_m4t_wexford");
  ok("§1 Wexford's application deadlines (LOI, decision, its own date) disappear from Deadlines; its report stays",
    wex.length === 1 && wex[0].kind === "report_due", wex.map(m => [m.kind, m.id, m.band]));
  const cal = ((await api("GET", `/calendar/items?from=${TODAY}&to=${dayOffset(40)}&types=deadline`, tok)).body || {}).items || [];
  ok("§1 the Calendar draws only Wexford's report deadline", cal.filter(i => i.ref && i.ref.grantId === "gr_m4t_wexford").map(i => i.ref.milestoneId).join() === "gm_m4t_rep", cal.map(i => i.title));
  const home = (await api("GET", "/dashboard/home", tok)).body || {};
  ok("§1 Home counts one grant deadline soon (the report), not three", home.grantDeadlinesSoon === 1, home.grantDeadlinesSoon);

  // ── §2 · RECORD A REFUND ───────────────────────────────────────────────
  console.log("\n— §2 · refunds —");
  const JUNO = await person("d_m4t_juno", "Juno Calloway");
  const g500 = await gift(tok, JUNO, { amount: 500, date: dayOffset(-10) });
  const g120 = await gift(tok, JUNO, { amount: 120, date: dayOffset(-30) });
  const rc = await api("POST", `/gifts/${g500.id}/receipt`, tok, { send: false });
  const sumOf = async () => one(`SELECT total_giving::float AS t, gift_count AS n FROM donors WHERE id=$1`, [JUNO]);
  ok("fixture: $620 in two gifts, the $500 receipted", (await sumOf()).t === 620 && (await sumOf()).n === 2 && rc.status === 201, await sumOf());
  const noWhy = await api("POST", `/gifts/${g500.id}/refund`, tok, { amount: 200, date: TODAY });
  ok("§2 a refund needs a reason", noWhy.status === 400 && noWhy.body.error === "reason_required", noWhy.body);
  const p1 = await api("POST", `/gifts/${g500.id}/refund`, tok, { amount: 200, date: TODAY, reason: "Charged twice for the gala table" });
  const s1 = await sumOf();
  const orig = await one(`SELECT amount::float AS a, refunded_in_full FROM gifts WHERE id=$1`, [g500.id]);
  const neg = await q(`SELECT amount::float AS a, refund_of, refund_reason, created_by FROM gifts WHERE org_id=$1 AND refund_of=$2`, [ORG, g500.id]);
  ok("§2 a partial refund writes a linked negative row and keeps the gift as it was",
    p1.status === 201 && orig.a === 500 && !orig.refunded_in_full && neg.length === 1 && neg[0].a === -200 && neg[0].refund_reason === "Charged twice for the gala table" && neg[0].created_by === "u_" + ORG, { p1: p1.body, orig, neg });
  ok("§2 the total nets it out ($420) and the count stays 2", s1.t === 420 && s1.n === 2, s1);
  const rcs = await q(`SELECT receipt_number, amount::float AS a, voided_at IS NOT NULL AS v, void_reason FROM receipts WHERE org_id=$1 AND gift_id=$2 ORDER BY created_at`, [ORG, g500.id]);
  ok("§2 the receipt is voided and reissued for the net $300", rcs.length === 2 && rcs[0].v && /Refunded \$200/.test(rcs[0].void_reason) && !rcs[1].v && rcs[1].a === 300
    && p1.body.sentence === `Recorded a $200 refund of the $500 gift; $300 remains. Receipt #${rcs[0].receipt_number} is void, and #${rcs[1].receipt_number} for $300 is ready. Its unsent thank-you now thanks for the amount after the refund.`, { rcs, s: p1.body.sentence });   // MONEY-2 item 3: the draft changed, and the answer says so
  const lst = ((await api("GET", `/donors/${JUNO}/receipts`, tok)).body || []).find(r => !r.voided_at && r.gift_id === g500.id) || {};
  ok("§2 the reissued receipt carries no 'gift changed' flag (the gift's net is $300)", lst.id && !lst.drift, lst);
  const over = await api("POST", `/gifts/${g500.id}/refund`, tok, { amount: 400, date: TODAY, reason: "x" });
  ok("§2 more than what is left is refused, saying what is left", over.status === 409 && over.body.sentence === "Only $300 of this $500 gift is left to refund.", over.body);
  const p2 = await api("POST", `/gifts/${g500.id}/refund`, tok, { amount: 300, date: TODAY, reason: "Donor asked for the rest back" });
  const s2 = await sumOf();
  const last = await one(`SELECT last_gift_amount::float AS a FROM donors WHERE id=$1`, [JUNO]);
  ok("§2 a full refund drops the count to 1 and the total to $120; the last gift is no longer the refunded one",
    p2.status === 201 && p2.body.full === true && s2.t === 120 && s2.n === 1 && last.a === 120, { s2, last, b: p2.body });
  ok("§2 and voids the receipt with nothing reissued", (await one(`SELECT COUNT(*)::int AS n FROM receipts WHERE gift_id=$1 AND voided_at IS NULL`, [g500.id])).n === 0);
  const del = await api("DELETE", `/gifts/${g500.id}`, tok);
  ok("§2 a refunded gift stays with its refund (no delete leaving the negative row alone)", del.status === 409 && del.body.error === "has_refunds", del.body);
  // Stripe
  await q(`UPDATE gifts SET stripe_payment_id='pi_money4_120', payment_method='Card' WHERE id=$1`, [g120.id]);
  stripeCalls.length = 0;
  const ask = await api("POST", `/gifts/${g120.id}/refund`, tok, { amount: 50, date: TODAY, reason: "Event cancelled" });
  ok("§2 a Stripe gift asks first, naming the amount, and nothing moves", ask.status === 409 && ask.body.error === "stripe_confirm"
    && ask.body.sentence === "This gift was paid by card through Stripe. Refunding it sends $50 back to Juno Calloway's card. Refund $50?"
    && stripeCalls.length === 0 && (await one(`SELECT COUNT(*)::int AS n FROM gifts WHERE refund_of=$1`, [g120.id])).n === 0, ask.body);
  const wrongAmt = await api("POST", `/gifts/${g120.id}/refund`, tok, { amount: 50, date: TODAY, reason: "Event cancelled", confirmStripe: true, confirmAmount: 60 });
  ok("§2 a confirm that names another amount moves nothing", wrongAmt.status === 409 && stripeCalls.length === 0, wrongAmt.body);
  const yes = await api("POST", `/gifts/${g120.id}/refund`, tok, { amount: 50, date: TODAY, reason: "Event cancelled", confirmStripe: true, confirmAmount: 50 });
  const rf = stripeCalls.filter(c => c.url.startsWith("/v1/refunds"));
  ok("§2 on the confirm, one Stripe refund for 5000 cents on the org's account, then the row", !mock ? true
    : yes.status === 201 && rf.length === 1 && /payment_intent=pi_money4_120/.test(rf[0].body) && /amount=5000\b/.test(rf[0].body) && rf[0].account === "acct_money4", { yes: yes.body, rf });
  const echo = await fire({ id: "evt_money4_echo", type: "charge.refunded", account: "acct_money4", data: { object: { id: "ch_money4", payment_intent: "pi_money4_120", amount: 12000, amount_refunded: 5000 } } });
  const g120now = await one(`SELECT amount::float AS a FROM gifts WHERE id=$1`, [g120.id]);
  ok("§2 Stripe's charge.refunded echo changes nothing (the gift stays $120, its refund $50)", echo === 200 && g120now.a === 120
    && (await one(`SELECT -SUM(amount)::float AS r FROM gifts WHERE refund_of=$1`, [g120.id])).r === 50, { echo, g120now });
  // §2b MONEY-2 item 7. Fleet (7 to 8 Dec): "Undo refund never submits for card refunds (Waves 26, 33, 42, 101; four
  // confirmations, two donors). W17 $10 refund and W93 $4 refund: dialog stays open; the W93 attempt added 'That refund
  // went back to the card through Stripe, and Steward can't take it back from here.' Manual cash refunds undo at once."
  // The button read the gift's stripe_payment_id, which the profile's reader never carried. Each refund row now says
  // its own state (GET /donors/:id undo_refund), the route's own rule (shared/numbers/refundUndoState.js).
  // PLANTED (watched red while written): GivingTab's old guess, fed the rows the profile has, offers Undo on the card refund.
  if (mock) {
    const rowsNow = ((await api("GET", `/donors/${JUNO}`, tok)).body || {}).gifts || [];
    const cardRf = rowsNow.find(r => r.refund_of === g120.id), cashRf = rowsNow.find(r => r.refund_of === g500.id);
    ok("§2b a refund that went back through Stripe offers no Undo, and says so with how to correct it",
      !!cardRf && cardRf.undo_refund && cardRf.undo_refund.open === false && cardRf.undo_refund.reason === "stripe_refund"
      && /^Refunded through Stripe on [A-Z][a-z]{2} \d{1,2}, \d{4}\. The money went back to the card, so it can't be undone here\. To correct it, record a new gift\.$/.test(cardRf.undo_refund.words), cardRf && cardRf.undo_refund);
    ok("§2b a cash refund keeps its Undo", !!cashRf && cashRf.undo_refund && cashRf.undo_refund.open === true, cashRf && cashRf.undo_refund);
    const tried = await api("POST", `/refunds/${cardRf.id}/undo`, tok, { reason: "trying anyway" });
    ok("§2b the server refuses the card refund's undo in the same words", tried.status === 409 && tried.body.error === "stripe_refund" && tried.body.sentence === (cardRf.undo_refund || {}).words, tried.body);
    const oldGuess = (r, all) => { const o = (all || []).find(x => x.id === r.refund_of); return !(o && o.stripe_payment_id); };
    const profileRows = rowsNow.map(({ stripe_payment_id, ...rest }) => rest);   // what main's reader kept
    ok("§2b proven able to fail: main's guess, on the rows its reader kept, offers Undo on the card refund", oldGuess(cardRf, profileRows) === true);
  }

  // ── §2c · FIX-205: A REFUND IS WRITTEN DOWN ONCE (tests/lib/fix205RefundChecks.js beside; the drops are in fix197-dropped-connection) ──
  if (mock) {
    console.log("\n— §2c · a refund is written down once —");
    const RC = require("./lib/fix205RefundChecks"); st205 = RC.card();
    await RC.beside({ ok, q, st: st205, base: () => process.env.BASE || "http://localhost:5601", secret: process.env.STRIPE_WEBHOOK_SECRET || "whsec_localtest" });
    st205 = null;
  }

  // ── §2d · FIX-324: A NOTE NAMES EVERY REFUND ON A THANK-YOU FOR TWO GIFTS ──
  {
    const PIP = await person("d_m4t_pip", "Pip Marlowe");
    const a = await gift(tok, PIP, { amount: 20, date: TODAY }), b = await gift(tok, PIP, { amount: 30, date: TODAY });
    const draft = async () => (await q(`SELECT id, gift_id, also_gift_ids, amount_note, amount_note_kind FROM thank_you_drafts WHERE org_id=$1 AND donor_id=$2 AND sent_at IS NULL AND skipped_at IS NULL`, [ORG, PIP]));
    let rows = [];
    for (let i = 0; i < 40 && !(rows.length === 1 && (rows[0].also_gift_ids || []).length); i++) { rows = await draft(); await new Promise(r => setTimeout(r, 250)); }
    ok("§2d two gifts of one day share one thank-you", rows.length === 1 && (rows[0].also_gift_ids || []).length === 1, rows);
    const back = (id, amount) => api("POST", `/gifts/${id}/refund`, tok, { amount, date: TODAY, reason: "Part was a mistake" });
    await back(a.id, 4);
    const one4 = (await draft())[0].amount_note || "";
    ok("§2d one refund: the note reads as before", /^Changed after a refund: \$4 of the \$20 gift was refunded on .+, so this now thanks for \$16\.$/.test(one4), one4);
    await back(b.id, 5);
    const both = (await draft())[0].amount_note || "";
    ok("§2d a refund of the second gift leaves the first named: one sentence each", /\$4 of the \$20 gift/.test(both) && /\$5 of the \$30 gift/.test(both), both);
    const third = await back(a.id, 1);
    const summed = (await draft())[0].amount_note || "";
    ok("§2d two refunds of one gift are one sentence, summed", /\$5 of the \$20 gift/.test(summed) && !/\$1 of/.test(summed) && !/\$4 of/.test(summed) && /\$5 of the \$30 gift/.test(summed), summed);
    const saved = (await draft())[0];
    await q(`UPDATE thank_you_drafts SET amount_note=NULL, amount_note_kind=NULL WHERE id=$1`, [saved.id]);
    const read = await api("GET", "/thank-yous", tok);
    const line = JSON.stringify(read.body);
    ok("§2d with no stored note, the list works out the same two sentences", /\$5 of the \$20 gift/.test(line) && /\$5 of the \$30 gift/.test(line), line.slice(0, 600));
    await q(`UPDATE thank_you_drafts SET amount_note=$2, amount_note_kind=$3 WHERE id=$1`, [saved.id, saved.amount_note, saved.amount_note_kind]);
    const undo = await api("POST", `/refunds/${third.body.refundId}/undo`, tok, { reason: "Typed twice" });
    ok("§2d Undo puts the earlier note back", undo.status === 200 && (await draft())[0].amount_note === both, [undo.status, undo.body, (await draft())[0].amount_note]);
  }

  {
    const TRI = await person("d_m4t_tri", "Tri Alcott"), ids = [];
    for (let i = 0; i < 3; i++) ids.push((await gift(tok, TRI, { amount: 20, date: TODAY, secondGift: true })).id);
    const draft = async () => (await q(`SELECT also_gift_ids, amount_note FROM thank_you_drafts WHERE org_id=$1 AND donor_id=$2 AND sent_at IS NULL AND skipped_at IS NULL`, [ORG, TRI]));
    for (let i = 0; i < 40 && ((await draft())[0]?.also_gift_ids || []).length < 2; i++) await new Promise(r => setTimeout(r, 250));
    for (const id of ids) await api("POST", `/gifts/${id}/refund`, tok, { amount: 5, date: TODAY, reason: "Part was a mistake" });
    const note = (await draft())[0]?.amount_note || "";
    ok("§2d three equal gifts, equal refunds: the note says all three", /\$5 of each of the three \$20 gifts was refunded on .+, so this now thanks for \$15 for each\./.test(note), note);
  }

  // ── §2e · FIX-324 item 6: EVERY RUNNING GIFT ON A SCHEDULE, AND WHAT CAME THROUGH EACH ──
  {
    const DEE = await person("d_m4t_dee", "Dee Harrow");
    await q(`INSERT INTO giving_sources (id,org_id,provider,display_name,status,created_by) VALUES ($1,$2,'paypal','PayPal','active',$3)`, ["src_m4", ORG, "u_" + ORG]);
    const plan = async (id, amount, status) => q(`INSERT INTO recurring_subscriptions (id,org_id,donor_id,stripe_subscription_id,amount,interval,status) VALUES ($1,$2,$3,$4,$5,'month',$6)`, [id, ORG, DEE, "sub_" + id, amount, status]);
    await plan("rs_m4_small", 25, "past_due");
    await plan("rs_m4_big", 50, "active");
    // A gift Steward only saw as a pattern: the source names no schedule. One older $20 and one $35 are not part of it.
    const fromSource = (id, amount, days) => q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,giving_source_id,external_id,created_by,created_by_name) VALUES ($1,$2,$3,$4,$5,'online','src_m4',$1,$6,$7)`,
      ["g_m4_" + id, ORG, DEE, amount, dayOffset(-days), ...ACT]);
    for (const [id, amt, days] of [["old", 20, 200], ["a", 20, 90], ["b", 20, 60], ["c", 20, 30], ["odd", 35, 45]]) await fromSource(id, amt, days);
    await q(`INSERT INTO giving_recurring (id,org_id,donor_id,source_id,provider,amount_cents,interval,confidence,recurring_ref,gift_count,first_gift_on,last_gift_on,expected_next,status)
             VALUES ('gr_m4',$1,$2,'src_m4','paypal',2000,'month','inferred',NULL,3,$3,$4,$5,'active')`, [ORG, DEE, dayOffset(-90), dayOffset(-30), dayOffset(1)]);
    const rail = (await api("GET", `/donors/${DEE}/rail`, tok)).body || {};
    const all = rail.recurringAll || [];
    ok("§2e every running gift is there, the failing one first, then the largest", all.map(r => `${r.amount}${r.failed ? "!" : ""}`).join() === "25!,50,20" && rail.recurring && rail.recurring.amount === 25, all.map(r => [r.amount, r.failed, r.sentence]));
    ok("§2e with more than one, the failing one says which by its amount", /\$25 monthly gift is failing/.test((all[0] || {}).sentence || ""), all[0] && all[0].sentence);
    const third = all[2] || {};
    ok("§2e a gift known only by its pattern says what came through it, not $0", third.given && third.given.value === 60 && third.given.count === 3, third.given);
    // Taken away again, so the counts of §3 and §6 are of their own fixtures.
    for (const t of ["giving_recurring", "gifts", "recurring_subscriptions"]) await q(`DELETE FROM ${t} WHERE org_id=$1 AND donor_id=$2`, [ORG, DEE]);
    await q(`DELETE FROM giving_sources WHERE org_id=$1 AND id='src_m4'`, [ORG]);
  }

  // ── §3 · RECURRING GIVING ──────────────────────────────────────────────
  console.log("\n— §3 · offline plans on Recurring giving —");
  const ROW = await person("d_m4t_rowan", "Rowan Fairweather");
  const WEN = await person("d_m4t_wendell", "Wendell Ashgrove");
  const pl1 = await api("POST", `/donors/${ROW}/offline-plans`, tok, { amount: 250, frequency: "monthly", startDate: dayOffset(-15), method: "Check" });
  const pl2 = await api("POST", `/donors/${WEN}/offline-plans`, tok, { amount: 60, frequency: "weekly", startDate: dayOffset(-3), method: "Cash" });
  const roster = ((await api("GET", "/recurring/roster", tok)).body || {}).subs || [];
  const offl = roster.filter(s => s.source === "offline");
  ok("§3 both offline plans are listed, each with its Source", pl1.status === 201 && pl2.status === 201 && offl.length === 2 && offl.every(s => s.sourceLabel === "Recorded by staff · offline"), roster);
  const movement = (await api("GET", "/recurring/movement", tok)).body || {};
  ok("§3 MRR includes them: $250 + $60 × 52 / 12 = $510, labeled", movement.mrr === 510 && movement.mrrOffline === 510 && movement.mrrCard === 0
    && movement.mrrWords === "2 plans running, $510 a month, all from 2 offline plans recorded by staff.", movement);

  // ── §4 · ONE EIN ───────────────────────────────────────────────────────
  console.log("\n— §4 · the EIN —");
  await q(`INSERT INTO portal_settings (org_id, enabled, ein_line) VALUES ($1, true, 'Tax ID (EIN): 84-2917365') ON CONFLICT (org_id) DO UPDATE SET enabled=true, ein_line=EXCLUDED.ein_line`, [ORG]);
  const cfg = (await api("GET", `/portal/${SLUG}/config`, null)).body || {};
  ok("§4 the public footer reads the Tax Receipts EIN (82-4331907), never the editor's copy", cfg.theme && cfg.theme.einLine === "Tax ID (EIN): 82-4331907", cfg.theme && cfg.theme.einLine);
  await api("PUT", "/portal-settings", tok, { einLine: "Tax ID (EIN): 11-2223334" });
  ok("§4 the editor can no longer save an EIN of its own", (await one(`SELECT ein_line FROM portal_settings WHERE org_id=$1`, [ORG])).ein_line === "Tax ID (EIN): 84-2917365"
    && ((await api("GET", "/portal-settings", tok)).body || {}).ein_line === "Tax ID (EIN): 82-4331907");
  const einLines = [];
  const ein = await require("../scripts/ops/money4-ein-copies.js").run({ client: cl, log: l => einLines.push(l) });
  ok("§4 the EIN script lists this org's differing copy", ein.some(r => r.orgId === ORG && r.kind === "differs"), einLines);
  cl.release(); await pool.end();

  // ── §5 · IMPORT FOOTING ────────────────────────────────────────────────
  console.log("\n— §5 · an import foots in rows and dollars —");
  for (const i of [1, 2, 3]) await person(`d_m4t_gone${i}`, ["", "Perpetua Gone", "Bartholomew Gone", "Isadora Gone"][i], "individual", true);
  const grid = [["Date", "Donor", "Email", "Amount"]];
  for (let i = 0; i < 14; i++) grid.push([dayOffset(-40 + i), `Reader ${String.fromCharCode(65 + i)} Thornwood`, `reader${i}@money4.example.org`, String(100 + i * 25)]);
  for (let i = 0; i < 3; i++) grid.push([dayOffset(30 + i), `Future ${String.fromCharCode(65 + i)} Ashby`, `future${i}@money4.example.org`, String(1000 + i * 125)]);
  for (const i of [1, 2, 3]) grid.push([dayOffset(-20), ["", "Perpetua Gone", "Bartholomew Gone", "Isadora Gone"][i], `d_m4t_gone${i}@money4.example.org`, String(2000 + i * 100)]);
  // By hand: 14 gifts $100..$425 = $3,675; future-dated $1,000+$1,125+$1,250 = $3,375; deleted $2,100+$2,200+$2,300 = $6,600; file $13,650.
  const body = { fileName: "test-donors.csv", sheets: [{ name: "Sheet1", grid }] };
  await api("POST", "/sheet-import/understand", tok, body);
  const c = await api("POST", "/sheet-import/commit", tok, { ...body, background: true });
  for (let i = 0; i < 400 && c.status === 202; i++) { const j = await api("GET", `/sheet-import/jobs/${encodeURIComponent(c.body.importId)}`, tok); if (j.body.status !== "running") break; await new Promise(r => setTimeout(r, 150)); }
  const IMP = c.body.importId;
  const rec = ((await api("GET", `/imports/${IMP}`, tok)).body || {}).import || {};
  // TRUTH-6: the future-dated rows come in as scheduled, never set aside.
  const FOOT = "File $13,650 = imported $3,675 + scheduled $3,375 + set aside $6,600 (matches deleted people $6,600) ✓";
  ok("§5 the receipt foots in dollars, the set-aside named by reason", rec.footing && rec.footing.dollarsSentence === FOOT, rec.footing);
  ok("§5 and in rows", rec.footing && rec.footing.rowsSentence === "20 rows in the file = 17 gifts + 3 set aside ✓", rec.footing && rec.footing.rowsSentence);
  const listRow = async () => ((await api("GET", "/imports", tok)).body.imports || []).find(x => x.id === IMP) || {};
  const lr = await listRow();
  ok("§5 the list's flag is the receipt's footing (both reconciled)", lr.reconciled === true && rec.reconciled === true && !!rec.footing && rec.footing.balanced === true, lr);
  // An existing row whose columns disagree with its ledger, with a stored "reconciled" in its summary.
  await q(`UPDATE imports SET rows_set_aside = rows_set_aside + 1, summary_json = (summary_json::jsonb || '{"reconciled": true}'::jsonb)::text WHERE id=$1`, [IMP])
    .catch(() => q(`UPDATE imports SET rows_set_aside = rows_set_aside + 1, summary_json = summary_json || '{"reconciled": true}'::jsonb WHERE id=$1`, [IMP]));
  const lr2 = await listRow();
  const rec2 = ((await api("GET", `/imports/${IMP}`, tok)).body || {}).import || {};
  ok("§5 a row that does not foot reads ✗ on the list AND on its receipt, never one of each", lr2.reconciled === false && rec2.reconciled === false && !!rec2.footing && rec2.footing.balanced === false
    && /✗$/.test(rec2.footing.rowsSentence) && lr2.footing && lr2.footing.balanced === false, { lr2: [lr2.reconciled, lr2.findings], rec2: [rec2.reconciled, rec2.footing && rec2.footing.rowsSentence] });
  await q(`UPDATE imports SET rows_set_aside = rows_set_aside - 1 WHERE id=$1`, [IMP]);

  // ── §6a · HONEST-6 item 6: a write clears only the typing of the form whose press sent it ──
  // fleet: "Browser Back on a gift form FAIL: the half filled form is discarded silently with no warning". NUMBERS-11's
  // known edge: any write that landed cleared every form's typing, a background one included. The guard module runs here
  // over a stand-in document (no browser): red on main, where formSaved() after a write nobody pressed for clears it.
  {
    const listeners = {};
    const mkBox = () => ({ isConnected: true });
    const el = (box, extra = {}) => ({ type: "text", closest: sel => (/modal-sheet-inner|data-form-guard/.test(sel) ? box : null), ...extra });
    global.document = { addEventListener: (k, fn) => { (listeners[k] = listeners[k] || []).push(fn); } };
    global.window = { addEventListener() {}, removeEventListener() {} };
    const fire = (k, e) => (listeners[k] || []).forEach(fn => fn({ type: k, ...e }));
    const DG = await import(require("url").pathToFileURL(path.join(__dirname, "..", "client", "src", "lib", "dirtyGuard.js")).href);
    const gift = mkBox(), other = mkBox();
    fire("input", { target: el(gift) });
    ok("§6a typing an amount into Record a gift marks it unsaved", DG.isDirty() === true);
    const bg = DG.writeStarted ? DG.writeStarted() : null;   // a write nobody pressed for (the bell, a page beacon, another panel)
    DG.formSaved(bg);
    ok("§6a a write nobody pressed for leaves the half-typed gift unsaved, so Back still asks", DG.isDirty() === true);
    fire("click", { target: el(other) });
    DG.formSaved(DG.writeStarted ? DG.writeStarted() : null);
    ok("§6a another form's save leaves the gift's typing as it was", DG.isDirty() === true);
    fire("click", { target: el(gift) });
    DG.formSaved(DG.writeStarted ? DG.writeStarted() : null);
    ok("§6a the gift's own Save clears it", DG.isDirty() === false);
    // CI smoke-walk (Dec 3): a file set or dropped into the import dialog makes no click there, so its read must still
    // count as that dialog's save, or the next page's beforeunload stops the navigation (net::ERR_ABORTED).
    const imp = mkBox(), file = el(imp, { type: "file" });
    fire("input", { target: file }); fire("change", { target: file });
    DG.formSaved(DG.writeStarted());
    ok("§6a a file chosen with no click: its read is the import dialog's save, so leaving asks nothing", DG.isDirty() === false);
    const drop = mkBox();
    fire("input", { target: el(drop, { type: "file" }) }); fire("drop", { target: el(drop) });
    DG.formSaved(DG.writeStarted());
    ok("§6a a file dropped on the dialog: the same", DG.isDirty() === false);
    fire("input", { target: el(gift) }); fire("change", { target: el(gift, { type: "select-one" }) });
    DG.formSaved(DG.writeStarted());
    ok("§6a a select changed in a form is not a press: a write nobody pressed for still leaves it unsaved", DG.isDirty() === true);
    delete global.document; delete global.window;
  }

  // ── §6 · THE BROWSER (production build) ────────────────────────────────
  const why = (() => {
    if (!optional(PW)) return "(playwright is not installed at " + PW + ")";
    if (!fs.existsSync(path.join(DIST, "index.html")) && !fs.existsSync(path.join(DIST, "app.html"))) return "(no client dist at " + DIST + ")";
    return null;
  })();
  if (browserLegOrSkip(why, "(browser leg)")) { if (mock) mock.close(); await closeDb(); summary(); return; }
  console.log("\n— §6 · the browser —");
  const lg = await api("POST", "/auth/login", null, { email: EMAIL, password: PASSWORD });
  const { chromium } = require(PW);
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  await page.addInitScript(([tk, u, o]) => { localStorage.setItem("npe_token", tk); localStorage.setItem("npe_user", u); localStorage.setItem("npe_org", o); },
    [lg.body.token, JSON.stringify(lg.body.user), JSON.stringify(lg.body.org)]);
  const txt = async sel => ((await page.locator(sel).first().innerText({ timeout: 10000 }).catch(() => "")) || "").replace(/\s+/g, " ").trim();
  try {
    await page.goto(`${APP}/app/grants?grant=gr_m4t_wexford`, { waitUntil: "networkidle", timeout: 60000 });
    const gp = await txt('[data-testid="grant-profile"]');
    ok("§6 Wexford's page: $0 received of $120,000, no 'No payments set up', no Application Deadline date",
      gp.includes("Awarded $120,000 · $0 received of $120,000") && !/No payments set up|not set up/.test(gp) && !/Application Deadline/.test(gp), gp.slice(0, 500));
    const RUBY = await person("d_m4t_ruby", "Ruby Halloran");
    await gift(tok, RUBY, { amount: 80, date: dayOffset(-4) });
    await page.goto(`${APP}/donors/${RUBY}`, { waitUntil: "networkidle" });
    await page.locator("button,[role=tab]", { hasText: /^Giving/ }).first().click();
    await page.locator('[data-testid="dp-gift-refund"]').first().click({ timeout: 15000 });
    await page.locator('[data-testid="refund-amount"]').fill("30");
    // NUMBERS-11 item 5 (W-1128-Finance-03): Record with an empty Reason says so beside the field and puts the cursor there.
    await page.locator('[data-testid="refund-save"]').click();
    const rq1 = await requiredShown(page, "refund-reason");
    ok("§6 N11 Record a refund with no Reason: the message beside Reason, and the cursor in it", rq1.focused && /why it is being refunded/.test(rq1.msg) && rq1.visible, rq1);
    await page.locator('[data-testid="refund-reason"]').fill("Wrong amount keyed");
    await page.locator('[data-testid="refund-save"]').click();
    const done = await txt('[data-testid="refund-done"]');
    ok("§6 Record a refund by clicks says what it did", done === "Recorded a $30 refund of the $80 gift; $50 remains. Its unsent thank-you now thanks for the amount after the refund.", done);
    await page.getByRole("button", { name: "Done", exact: true }).click();
    await page.locator('[data-testid="dp-gift-refunded"]').first().waitFor({ timeout: 10000 }).catch(() => {});
    const lbl = await txt('[data-testid="dp-gift-refunded"]');
    ok("§6 the gift says it was refunded, beside its amount", lbl === "Refunded $30, net $50", lbl);
    // NUMBERS-11 item 5: Undo refund's Why, the same.
    await page.locator('[data-testid="dp-gift-undo-refund"]').first().click({ timeout: 10000 });
    await page.locator('[data-testid="undo-refund-reason"]').waitFor({ timeout: 10000 });
    await page.locator('[data-testid="undo-refund-save"]').click();
    const rq2 = await requiredShown(page, "undo-refund-reason");
    ok("§6 N11 Undo refund with no Why: the message beside Why, and the cursor in it", rq2.focused && /why the refund is being undone/.test(rq2.msg) && rq2.visible, rq2);
    await page.keyboard.press("Escape");
    // NUMBERS-11 item 5: a new grant's Ask. What the field shows is what is saved: a bare number in an
    // empty field read as a default of 50,000 and saved $0 (staging, 28 Nov). And Save with no Funder says so.
    await page.goto(`${APP}/app/grants`, { waitUntil: "networkidle" });
    await page.locator('[data-testid="grant-add"]').click({ timeout: 15000 });
    const holders = await page.locator('[data-testid="grant-new-form"] input').evaluateAll(els => els.map(e => ({ v: e.value, ph: e.placeholder }))).catch(() => []);
    ok("§6 N11 the new grant form shows no number it will not save (an empty field's hint reads as a hint)",
      holders.length >= 3 && holders.every(h => h.v !== "" || !/^[\d$,.\s]+$/.test(h.ph)), holders);
    await page.locator('[data-testid="grant-new-save"]').click({ timeout: 5000 }).catch(() => {});
    const rq3 = await requiredShown(page, "grant-new-funder");
    ok("§6 N11 Save grant with no Funder: the message beside Funder, and the cursor in it", rq3.focused && /funder/i.test(rq3.msg) && rq3.visible, rq3);
    await page.locator('[data-testid="grant-new-funder"],input[placeholder="e.g. Meridian Foundation"]').first().fill("Halyard Fixture Fund");
    await page.locator('[data-testid="grant-new-amount"],input[placeholder="50000"]').first().fill("10000");
    await page.locator('[data-testid="grant-new-save"],button:has-text("Save grant")').first().click();
    await page.waitForTimeout(1500);
    const gNew = await one(`SELECT amount AS a FROM grants WHERE org_id=$1 AND funder='Halyard Fixture Fund'`, [ORG]);
    ok("§6 N11 a typed Ask of 10,000 is saved as 10,000", Number(gNew.a) === 10000, gNew);
    await page.goto(`${APP}/app/fundraising`, { waitUntil: "networkidle" });
    await page.getByText("Money in", { exact: true }).first().click();
    await page.getByText("Recurring giving", { exact: true }).first().click();
    await page.locator('[data-testid="rec-source"]').first().waitFor({ timeout: 12000 }).catch(() => {});
    const mw = await txt('[data-testid="rec-mrr-words"]');
    const src = await page.locator('[data-testid="rec-source"]').allInnerTexts().catch(() => []);
    ok("§6 Recurring giving lists the offline plans with their Source, and MRR says so", src.filter(s => s.includes("Offline")).length === 2 && mw === "2 plans running, $510 a month, all from 2 offline plans recorded by staff.", { src, mw });
    await page.goto(`${APP}/portal/${SLUG}`, { waitUntil: "networkidle" });
    const body6 = (await page.locator("body").innerText()).replace(/\s+/g, " ");
    ok("§6 the portal footer shows the one EIN", body6.includes("Tax ID (EIN): 82-4331907") && !body6.includes("84-2917365"), body6.slice(-300));
    await page.goto(`${APP}/app/settings?section=imports`, { waitUntil: "networkidle" });
    await page.locator('[data-testid="imports-open"]', { hasText: "test-donors.csv" }).first().click({ timeout: 15000 });
    const foot = await txt('[data-testid="import-receipt-footing-dollars"]');
    ok("§6 the import receipt foots in dollars", foot === FOOT, foot);
    // NUMBERS-11 item 6 (W-1128-Volunteers-02): a half-filled New Event asks before Back, a rail link or closing the tab.
    await page.goto(`${APP}/dashboard`, { waitUntil: "networkidle" });
    await page.locator('[data-nav-id="events"]').first().click();
    await page.getByRole("button", { name: "New event", exact: true }).click({ timeout: 15000 });
    await page.locator('input[placeholder="e.g. Spring Gala 2026"]').fill("Half-typed harvest supper");
    await page.goBack();
    const askedBack = await page.getByText("Leave without saving?", { exact: true }).first().waitFor({ timeout: 4000 }).then(() => true, () => false);
    ok("§6 N11 Back from a half-filled New Event asks 'Leave without saving?'", askedBack, page.url());
    if (askedBack) await page.getByRole("button", { name: "Keep editing", exact: true }).click();
    await page.waitForTimeout(500);
    const kept = await page.locator('input[placeholder="e.g. Spring Gala 2026"]').inputValue({ timeout: 3000 }).catch(() => null);
    ok("§6 N11 Keep editing keeps what was typed, on the Events address", kept === "Half-typed harvest supper" && /\/app\/events/.test(page.url()), { kept, url: page.url() });
    await page.locator('[data-nav-id="grants"]').first().click().catch(() => {});
    const askedLink = await page.getByText("Leave without saving?", { exact: true }).first().waitFor({ timeout: 4000 }).then(() => true, () => false);
    ok("§6 N11 a rail link from a half-filled New Event asks too", askedLink);
    // FIX-66 item 5: leaving the page keeps the typing as a draft, and the question says so ("Leave", not "Leave without saving").
    const keptWords = askedLink && await page.getByText("Your changes will be kept as a draft", { exact: false }).first().waitFor({ timeout: 3000 }).then(() => true, () => false);
    ok("§6 FIX-66 a rail link from a half-filled form says the changes will be kept as a draft", keptWords);
    if (askedLink) await page.getByRole("button", { name: "Leave", exact: true }).click();
    await page.waitForTimeout(800);
    ok("§6 N11 Leave goes where the link said", /\/app\/grants/.test(page.url()), page.url());
    await page.goto(`${APP}/app/events`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "New event", exact: true }).click({ timeout: 15000 });
    await page.locator('input[placeholder="e.g. Spring Gala 2026"]').fill("Closing the tab");
    let unloadAsked = false;
    page.on("dialog", d => { if (d.type() === "beforeunload") unloadAsked = true; d.dismiss().catch(() => {}); });
    // Leaving the page for another address (a typed URL, a reload, closing the tab) runs the same beforeunload
    // handler; headless Chromium shows its dialog on a navigation, not on page.close.
    await page.goto(`${APP}/dashboard`).catch(() => {});
    await new Promise(r => setTimeout(r, 800));
    ok("§6 N11 leaving the page (closing the tab, a typed address) with a half-filled New Event asks first (beforeunload)", unloadAsked && /\/app\/events/.test(page.url()), page.url());
    // FORMS-1 item 1 (fleet passes 66, 108, 146d): the profile's Record a gift lost a typed amount on a refresh. Its
    // guard took the first 400 ms after opening as "what it opened with" (lib/formDirty.js), so an amount typed at
    // once was never a change. The form is now a guarded box (lib/formLeave.js): any keystroke in it counts.
    // Planted defect: "refresh with a typed amount leaves without asking".
    // Leave the half-filled New Event behind (accept its question), then the gift form's refresh is dismissed again.
    let acceptUnload = true;
    page.removeAllListeners("dialog");
    page.on("dialog", d => { if (d.type() === "beforeunload") unloadAsked = true; (acceptUnload ? d.accept() : d.dismiss()).catch(() => {}); });
    await page.goto(`${APP}/dashboard`, { waitUntil: "networkidle" }).catch(() => {});
    acceptUnload = false; unloadAsked = false;
    const IVY = await person("d_m4t_forms1", "Ivy Formsby");
    await page.goto(`${APP}/donors/${IVY}`, { waitUntil: "networkidle" });
    await page.locator("button,[role=tab]", { hasText: /^Giving/ }).first().click();
    await page.locator("button", { hasText: "+ Add Gift" }).first().click({ timeout: 15000 });
    const amt = page.locator('[data-testid="dp-gift-amount"]').first();
    await amt.fill("250", { timeout: 5000 });   // at once, as the fleet types
    await Promise.race([page.reload().catch(() => {}), page.waitForEvent("dialog", { timeout: 30000 }).catch(() => {})]);   // asked and refused, a reload never ends
    await new Promise(r => setTimeout(r, 800));
    ok("§6 FORMS-1 refresh with a typed amount in Record a gift asks first (beforeunload)", unloadAsked, page.url());
    const still = await amt.inputValue({ timeout: 3000 }).catch(() => null);
    await page.locator("button", { hasText: /^Cancel$/ }).first().click().catch(() => {});
    const askedCancel = await page.getByText("Leave without saving?", { exact: true }).first().waitFor({ timeout: 4000 }).then(() => true, () => false);
    ok("§6 FORMS-1 Cancel on Record a gift with a typed amount asks 'Leave without saving?'", still === "250" && askedCancel, { still, askedCancel });
    if (askedCancel) await page.getByRole("button", { name: "Keep editing", exact: true }).click();
    // FIX-66 item 5 (F7, Jarvis 17 to 18 Dec): a reload she lets through lost the half-filled gift. Now the form keeps
    // a local draft (lib/formDraft.js, in the shared wrappers): the profile opens its gift form again with the amount
    // back, says so, and the draft is per person. Cancel → Leave without saving lets it go. Planted defect: watchForm
    // returning at once (no draft) → "the reload brings $17.17 back" red; red on main (no draft, no form open).
    await amt.fill("17.17");
    await page.waitForTimeout(600);
    acceptUnload = true;
    await page.reload({ waitUntil: "networkidle" }).catch(() => {});
    await page.locator("button,[role=tab]", { hasText: /^Giving/ }).first().click().catch(() => {});
    await page.waitForTimeout(1500);
    const back = await page.locator('[data-testid="dp-add-gift-form"] [data-testid="dp-gift-amount"]').first().inputValue({ timeout: 4000 }).catch(() => null);
    ok("§6 FIX-66 F7 the reload brings $17.17 back: Record a gift opens again with the draft", back === "17.17", back);
    ok("§6 FIX-66 F7 ...and says the unsaved changes are back", await page.locator('[data-testid="draft-restored"]').isVisible().catch(() => false));
    const drafts = () => page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith("steward:draft:")));
    const mine = await drafts();
    ok("§6 FIX-66 F7 the draft is this org's, this form's and this person's, and holds no other field", mine.length === 1 && mine[0].includes(`:dp-add-gift-form:${IVY}:`)
      && Object.keys(JSON.parse(await page.evaluate(k => localStorage.getItem(k), mine[0])).values).length === 1, mine);
    await page.locator('[data-testid="dp-add-gift-form"]').locator("button", { hasText: /^Cancel$/ }).first().click().catch(() => {});
    await page.getByRole("button", { name: "Leave without saving", exact: true }).click({ timeout: 4000 }).catch(() => {});
    await page.waitForTimeout(500);
    ok("§6 FIX-66 F7 Cancel → Leave without saving lets the draft go", (await drafts()).length === 0, await drafts());
  } finally { await browser.close(); }
  if (mock) mock.close();
  await closeDb();
  summary();
})().catch(async e => { console.error(e); try { await closeDb(); } catch {} process.exit(1); });
