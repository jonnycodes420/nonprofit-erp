// BUILD-62 Part 3 — the RECONCILIATION GUARD.
//
// The instance was a webhook race that dropped a live recurring charge; the
// CLASS is "money can move at Stripe and leave no trace in Steward, and nothing
// notices." This suite pins the guard that closes the class: on demand (and on
// a schedule in prod) it walks every connected account and, both directions,
// reconciles succeeded charges against gift rows — a charge with no gift is an
// ALERT surfaced as a COUNT on /health (UptimeRobot keyword watch), with enough
// detail to act on (charge id, account, amount, age).
//
// Uses its own Stripe mock on :5603 (the run-all STRIPE_API_BASE seam) that
// answers ONLY for this suite's connected account, so other orgs in the scratch
// DB contribute nothing to the counts.

const bcrypt = require("bcryptjs");
const http = require("http");
const { BASE, ok, summary, api, q, closeDb, login, STRIPE_MOCK_PORT } = require("./helpers");
const { testNow, civilDay } = require("./clock");

const ORG = "org_recon", ACCT = "acct_recon_x", SUPER = "recon-super@test.local";

// ── Stripe mock (:5603): parameterizable per scenario ───────────────────────
let mockCharges = [];                 // charges returned for ACCT only
let mockBalance = null, mockPayouts = [];   // FIX-92: what Stripe says is on its way, for ACCT only
let mockCanceledPIs = new Set();      // PIs whose retrieve() reports non-succeeded
function startStripeMock(port = STRIPE_MOCK_PORT) {
  return new Promise(resolve => {
    const srv = http.createServer((req, res) => {
      let b = ""; req.on("data", c => b += c);
      req.on("end", () => {
        res.setHeader("Content-Type", "application/json");
        const acct = req.headers["stripe-account"];
        if (req.method === "GET" && req.url.startsWith("/v1/charges")) {
          // BUILD-63 — simulate a key that can't read a connected account's
          // charges (restricted key / revoked grant): the guard must count this
          // as a blind account, never silently as "clean".
          if (acct === "acct_blind") {
            res.statusCode = 403;
            res.end(JSON.stringify({ error: { message: "no access to acct_blind", type: "invalid_request_error", code: "account_invalid" } }));
            return;
          }
          const one = req.url.match(/^\/v1\/charges\/(ch_[^/?]+)/), hit = one && acct === ACCT && mockCharges.find(c => c.id === one[1]);
          if (one) { if (!hit) { res.statusCode = 404; return res.end(JSON.stringify({ error: { type: "invalid_request_error", message: "No such charge" } })); } return res.end(JSON.stringify(hit)); }
          const data = acct === ACCT ? mockCharges : [];
          res.end(JSON.stringify({ object: "list", data, has_more: false }));
          return;
        }
        if (req.method === "GET" && acct === ACCT && /^\/v1\/balance(\?|$)/.test(req.url)) return res.end(JSON.stringify({ object: "balance", available: [], pending: mockBalance ? [{ amount: mockBalance, currency: "usd" }] : [] }));
        if (req.method === "GET" && acct === ACCT && req.url.startsWith("/v1/payouts")) return res.end(JSON.stringify({ object: "list", data: mockPayouts, has_more: false }));
        const pi = req.url.match(/^\/v1\/payment_intents\/([^/?]+)/);
        if (req.method === "GET" && pi) {
          const status = mockCanceledPIs.has(pi[1]) ? "canceled" : "succeeded";
          res.end(JSON.stringify({ id: pi[1], object: "payment_intent", status }));
          return;
        }
        res.end(JSON.stringify({ ok: true }));
      });
    });
    srv.on("error", () => resolve(null));
    srv.listen(port, () => resolve(srv));
  });
}

const nowSec = () => Math.floor(testNow() / 1000);
const today = () => civilDay();
const runReconcile = token => api("POST", "/admin/reconcile/run", token);
const healthRecon = async () => (await api("GET", "/health")).body.reconciliation;

(async () => {
  const smock = await startStripeMock(STRIPE_MOCK_PORT);

  // ── fixture ───────────────────────────────────────────────────────────────
  for (const t of ["stripe_unrecorded", "fin_transactions", "interactions", "gifts", "donors", "accounts", "fin_funds", "users"]) await q(`DELETE FROM ${t} WHERE org_id=$1`, [ORG]).catch(() => {});
  await q(`DELETE FROM orgs WHERE id=$1`, [ORG]).catch(() => {});
  const hash = bcrypt.hashSync("loadtest1234", 10);
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,stripe_account_id,stripe_connected)
           VALUES ($1,'Reconcile Org','recon',1,'active','growth',$2,true)`, [ORG, ACCT]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role,is_super_admin)
           VALUES ('u_recon',$1,$2,$3,'Recon Super','admin',true)`, [ORG, SUPER, hash]);
  await q(`INSERT INTO donors (id,org_id,name,email,status,stage,total_giving,gift_count)
           VALUES ('d_recon',$1,'Rae Recon','rae@recon.test','mid','steward',0,0)`, [ORG]);

  const token = await login(SUPER);

  // Gate: the guard is a platform op — a normal admin can't run it.
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ('u_recon_admin',$1,'recon-admin@test.local',$2,'Plain Admin','admin')`, [ORG, hash]);
  const adminTok = await login("recon-admin@test.local");
  ok("non-super-admin cannot run the reconciliation guard", (await runReconcile(adminTok)).status === 403);

  // ── Scenario 1 — a succeeded charge with NO gift is an ALERT ───────────────
  mockCharges = [
    { id: "ch_recon_1", status: "succeeded", amount: 1000, amount_refunded: 0, payment_intent: "pi_recon_1", created: nowSec() - 40 * 60 },
  ];
  let r = await runReconcile(token);
  ok("reconcile runs → 200", r.status === 200, r.status);
  ok("Scenario 1: a Stripe charge with no gift is counted as unrecorded",
    r.body.unrecordedCharges === 1 && r.body.orphanGifts === 0, r.body);
  const d1 = (r.body.divergences || []).find(d => d.kind === "charge_without_gift" && d.paymentIntent === "pi_recon_1");
  ok("…divergence carries enough detail to act on (charge id · account · amount · age)",
    !!d1 && d1.chargeId === "ch_recon_1" && d1.account === ACCT && d1.amount === 10 && d1.ageMin >= 39 && d1.ageMin <= 45, d1);
  let h = await healthRecon();
  ok("…and the alert is SURFACED on /health (the UptimeRobot paging signal)",
    h.unrecordedCharges === 1 && h.oldestUnrecordedAgeMin >= 39 && h.checkedAt != null, h);

  // ── Scenario 2 — record the gift → the alert clears ────────────────────────
  await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,stripe_payment_id,notes)
           VALUES ('g_recon_1',$1,'d_recon',10,$2,'pi_recon_1','recovered')`, [ORG, today()]);
  r = await runReconcile(token);
  ok("Scenario 2: once the gift exists, the charge is no longer unrecorded",
    r.body.unrecordedCharges === 0, r.body);
  h = await healthRecon();
  ok("…/health returns to zero", h.unrecordedCharges === 0 && h.oldestUnrecordedAgeMin === null, h);

  // ── Scenario 3 — a FULLY refunded charge with no gift is NOT an alert ───────
  mockCharges = [
    { id: "ch_recon_1", status: "succeeded", amount: 1000, amount_refunded: 0, payment_intent: "pi_recon_1", created: nowSec() - 40 * 60 },
    { id: "ch_recon_2", status: "succeeded", amount: 2000, amount_refunded: 2000, payment_intent: "pi_recon_2", created: nowSec() - 20 * 60 },
    { id: "ch_recon_3", status: "failed", amount: 3000, amount_refunded: 0, payment_intent: "pi_recon_3", created: nowSec() - 10 * 60 },
  ];
  r = await runReconcile(token);
  ok("Scenario 3: a fully-refunded charge and a failed charge are not counted",
    r.body.unrecordedCharges === 0, r.body);

  // ── Scenario 4 — the REVERSE: a gift with no succeeded charge behind it ─────
  await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,stripe_payment_id,notes)
           VALUES ('g_recon_orphan',$1,'d_recon',15,$2,'pi_orphan','phantom')`, [ORG, today()]);
  mockCanceledPIs = new Set(["pi_orphan"]);
  r = await runReconcile(token);
  const d4 = (r.body.divergences || []).find(d => d.kind === "gift_without_charge" && d.paymentIntent === "pi_orphan");
  ok("Scenario 4: a gift whose PI is not a succeeded charge is flagged (reverse direction)",
    r.body.orphanGifts >= 1 && !!d4 && d4.giftId === "g_recon_orphan" && d4.account === ACCT, r.body);

  // ── Scenario 5 — a gift whose PI IS succeeded (just outside the charge
  //     window) is NOT a false orphan ────────────────────────────────────────
  await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,stripe_payment_id,notes)
           VALUES ('g_recon_ok',$1,'d_recon',5,$2,'pi_windowed','older-but-real')`, [ORG, today()]);
  r = await runReconcile(token);
  const falseOrphan = (r.body.divergences || []).find(d => d.paymentIntent === "pi_windowed");
  ok("Scenario 5: a gift whose PI still reports succeeded is NOT a false orphan",
    !falseOrphan, r.body.divergences);

  // ── Scenario 6 — BUILD-63: a fully-refunded charge that STILL has a live gift.
  //     The charge.refunded handler should have reversed it; if a gift remains,
  //     the handler never ran (raced ahead of the gift, or the event isn't
  //     subscribed). A refunded donation sitting as a live gift is divergence. ──
  await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,stripe_payment_id,notes)
           VALUES ('g_recon_refunded',$1,'d_recon',30,$2,'pi_refunded','should-have-been-reversed')`, [ORG, today()]);
  mockCharges = [
    { id: "ch_recon_ref", status: "succeeded", amount: 3000, amount_refunded: 3000, payment_intent: "pi_refunded", created: nowSec() - 15 * 60 },
  ];
  r = await runReconcile(token);
  const d6 = (r.body.divergences || []).find(d => d.kind === "refunded_charge_with_live_gift" && d.paymentIntent === "pi_refunded");
  ok("Scenario 6: a fully-refunded charge whose gift was never reversed is flagged",
    !!d6 && d6.chargeId === "ch_recon_ref" && d6.account === ACCT, r.body.divergences);

  // ── Scenario 7 — BUILD-63: the guard must not report "clean" when it is BLIND.
  //     An account whose charges can't be read (restricted key / revoked grant)
  //     is counted, not silently skipped — a non-zero accountsErrored means an
  //     unrecordedCharges:0 is NOT a clean bill of health. ────────────────────
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,stripe_account_id,stripe_connected)
           VALUES ('org_recon_blind','Blind Org','recon-blind',1,'active','growth','acct_blind',true)`, [])
    .catch(() => {});
  mockCharges = [];
  r = await runReconcile(token);
  ok("Scenario 7: a connected account that can't be read is counted as errored, not clean",
    r.body.accountsErrored >= 1 && r.body.accountsChecked >= 1, { errored: r.body.accountsErrored, checked: r.body.accountsChecked });
  h = await healthRecon();
  ok("…and /health surfaces accountsErrored so a blind guard is visible", h.accountsErrored >= 1, h);
  await q(`DELETE FROM orgs WHERE id='org_recon_blind'`, []).catch(() => {});

  // ── Scenario 8 — FIX-48: a LOST dispute reversed its gift on purpose. Stripe
  //     still lists the charge as succeeded, nothing refunded. That is not a
  //     charge Steward failed to record, and it must not read unclean. ───────
  await q(`DELETE FROM dispute_reversals WHERE org_id=$1`, [ORG]);
  await q(`INSERT INTO dispute_reversals (id,org_id,stripe_payment_id,dispute_id,gift_snapshot) VALUES ('drev_recon',$1,'pi_lost','dp_recon','{}'::jsonb)`, [ORG]);
  mockCharges = [
    { id: "ch_recon_lost", status: "succeeded", amount: 4000, amount_refunded: 0, disputed: true, payment_intent: "pi_lost", created: nowSec() - 30 * 60 },
    { id: "ch_recon_lost2", status: "succeeded", amount: 500, amount_refunded: 0, disputed: true, payment_intent: "pi_open_dispute", created: nowSec() - 30 * 60 },
  ];
  r = await runReconcile(token);
  const lost = (r.body.divergences || []).filter(d => d.kind === "charge_without_gift").map(d => d.paymentIntent);
  ok("Scenario 8: a charge whose gift a lost dispute reversed is accounted for, not unrecorded",
    !lost.includes("pi_lost"), r.body.divergences);
  ok("…while a disputed charge with no gift and no reversal on file still is (the guard can still fail)",
    lost.includes("pi_open_dispute") && r.body.unrecordedCharges === 1, r.body);
  await q(`DELETE FROM dispute_reversals WHERE org_id=$1`, [ORG]);
  mockCharges = [];

  // ── Scenario 9 — HONEST-10 item 1 (fleet: "Stripe gift sync collapsed: Dec 7 29.4% of 2844, Dec 8 0% of 1456 ...
  //     Health: 1 unrecorded charge, age 1750 min"). On staging both charges were the walker's $10 monthly test gifts,
  //     recorded by the webhook and then removed by a person (DELETE /gifts/:id). Stripe still lists the charge, so
  //     every sweep for 72 hours called the removal a missing gift. Red on main: unrecordedCharges 1. ────────────
  await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,stripe_payment_id,notes)
           VALUES ('g_recon_removed',$1,'d_recon',10,$2,'pi_removed','Online payment via Stripe')`, [ORG, today()]);
  mockCharges = [{ id: "ch_recon_removed", status: "succeeded", amount: 1000, amount_refunded: 0, payment_intent: "pi_removed", created: nowSec() - 25 * 60 }];
  const del = await api("DELETE", "/gifts/g_recon_removed", token);
  ok("Scenario 9 setup: the gift is removed through the delete a person uses", del.status === 200, del.status);
  r = await runReconcile(token);
  const rm9 = (r.body.divergences || []).find(d => d.kind === "gift_removed_by_person" && d.paymentIntent === "pi_removed");
  ok("Scenario 9: a charge whose gift a person removed is accounted for, not unrecorded",
    r.body.unrecordedCharges === 0 && r.body.removedByHand === 1 && !!rm9 && rm9.amount === 10, r.body);
  h = await healthRecon();
  ok("…/health counts it apart (removedByHand), and never carries the divergences", h.unrecordedCharges === 0 && h.removedByHand === 1 && !("divergences" in h), h);
  // The Stripe line says one thing: working, with the removal named (statusDips.stripeGuardLine, the stored sentence).
  const SD = require("../server/admin/statusDips");
  const line = SD.stripeGuardLine({ ...h, divergences: r.body.divergences });
  ok("…and the Stripe gift sync line stays working and names the removal, with no 'without a gift' beside it",
    line.state === "up" && /removed by a person/.test(line.detail) && !/without a gift/.test(line.detail), line);
  // Undo puts the gift back: nothing to name.
  const undo = await api("POST", "/gifts/g_recon_removed/restore", token);
  r = await runReconcile(token);
  ok("…after Undo the gift is back and nothing is named", undo.status === 200 && r.body.unrecordedCharges === 0 && r.body.removedByHand === 0, { undo: undo.status, body: r.body });
  // The guard can still fail: the same charge with its gift gone and no removal on file is unrecorded.
  await q(`DELETE FROM write_effects WHERE org_id=$1 AND parent_id='g_recon_removed'`, [ORG]).catch(() => {});
  await q(`DELETE FROM fin_transactions WHERE gift_id='g_recon_removed'`).catch(() => {});
  await q(`DELETE FROM interactions WHERE gift_id='g_recon_removed'`).catch(() => {});
  await q(`DELETE FROM gifts WHERE id='g_recon_removed'`);
  r = await runReconcile(token);
  const line2 = SD.stripeGuardLine({ ...(await healthRecon()), divergences: r.body.divergences });
  ok("…while a charge whose gift vanished with no removal on file is still unrecorded, in one sentence",
    r.body.unrecordedCharges === 1 && line2.state === "degraded" && /^1 charge of \$10\.00 reached Stripe with no gift in Steward/.test(line2.detail) && !/found no charge/.test(line2.detail), line2);
  mockCharges = [];

  // ── Scenario 10 · FIX-75 item 4 (staging /health: guardsOk false, orphanGifts 3, then 8). Each was a Stripe gift
  //     refunded through Steward's own Refund: the card refunded in full at Stripe, and the gift carries its negative
  //     refund row (MONEY-4). The guard counted the original row as a live gift. Red on main: named as refunded_charge_with_live_gift. ────────
  await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,stripe_payment_id,notes)
           VALUES ('g_recon_refd',$1,'d_recon',25,$2,'pi_refd_here','Online payment via Stripe')`, [ORG, today()]);
  await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,refund_of,refund_reason,notes)
           VALUES ('g_recon_refd_r',$1,'d_recon',-25,$2,'g_recon_refd','Refunded in Steward','refund')`, [ORG, today()]);
  mockCharges = [{ id: "ch_recon_refd", status: "succeeded", amount: 2500, amount_refunded: 2500, payment_intent: "pi_refd_here", created: nowSec() - 20 * 60 }];
  r = await runReconcile(token);
  ok("Scenario 10: a refunded charge whose gift its refund row nets to zero is accounted for, not an orphan",
    !(r.body.divergences || []).some(d => d.paymentIntent === "pi_refd_here"), r.body.divergences);
  // The guard can still fail: half refunded in Steward while Stripe refunded all of it leaves $12.50 live.
  await q(`UPDATE gifts SET amount=-12.5 WHERE id='g_recon_refd_r'`);
  r = await runReconcile(token);
  ok("…while a gift its refunds leave money on is still a refunded charge with a live gift",
    (r.body.divergences || []).some(d => d.kind === "refunded_charge_with_live_gift" && d.paymentIntent === "pi_refd_here"), r.body.divergences);
  await q(`DELETE FROM gifts WHERE id IN ('g_recon_refd_r','g_recon_refd')`);
  mockCharges = [];

  // ── Scenario 11 · FIX-86 item 4 (fleet, 23 Dec: one $25 charge was no gift, and only the public status page said so).
  //     Finance shows it to the org whose Stripe account it is on, and to no other; recording goes through the one gift path.
  //     Red on main: the route does not exist. ────────
  const ORG_B = "org_recon_b";
  const wipeB = async () => { for (const t of ["users", "donors"]) await q(`DELETE FROM ${t} WHERE org_id=$1`, [ORG_B]).catch(() => {}); await q(`DELETE FROM orgs WHERE id=$1`, [ORG_B]).catch(() => {}); };
  await wipeB();
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan) VALUES ($1,'Other Org','recon-b',1,'active','growth')`, [ORG_B]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ('u_recon_b',$1,'recon-b@test.local',$2,'B Admin','admin')`, [ORG_B, hash]);
  const tokB = await login("recon-b@test.local");
  // main-fix (24 Dec): the charges are half an hour old, so from midnight to 12:30 AM they are yesterday's: their own day, never the run's.
  const at11 = nowSec() - 30 * 60, day11 = civilDay(at11 * 1000);
  const ch11 = (n, cents, x = {}) => ({ id: `ch_recon_u${n}`, status: "succeeded", amount: cents, amount_refunded: 0, payment_intent: `pi_recon_u${n}`, created: at11, billing_details: {}, metadata: {}, ...x });
  mockCharges = [ch11(1, 2500, { billing_details: { name: "Rae Recon", email: "rae@recon.test" } }), ch11(2, 1700), ch11(3, 4100, { billing_details: { name: "New Giver", email: "new.giver@recon.test" } }),
    ch11(4, 3300, { billing_details: { name: "Rae Recon", email: "rae@recon.test" } })];
  await q(`DELETE FROM stripe_unrecorded WHERE org_id=$1`, [ORG]).catch(() => {});   // the scenarios above left theirs
  await runReconcile(token); await runReconcile(token);
  const list11 = async t => (await api("GET", "/finance/unrecorded-charges", t)).body.charges || [];
  const l11 = await list11(adminTok), byCents = c => l11.find(x => x.cents === c) || {};
  ok("Scenario 11: Finance lists each charge once, with its amount, its day and the person it matches", l11.length === 4 && byCents(2500).donorId === "d_recon" && byCents(2500).date === day11 && !byCents(1700).donorId, l11);
  const act = (c, what, body = {}, t = adminTok) => api("POST", `/finance/unrecorded-charges/${byCents(c).id}/${what}`, t, body);
  const bList = await list11(tokB), bRec = await act(2500, "record", { donorId: "d_recon" }, tokB), bNo = await act(2500, "not-a-gift", {}, tokB);
  ok("Scenario 11: another organization sees none of them, and can neither record nor dismiss one", bList.length === 0 && bRec.status === 404 && bNo.status === 404, [bList.length, bRec.status, bNo.status]);
  const giftsOf = pi => q(`SELECT id, donor_id, amount::float AS amount, date, created_by FROM gifts WHERE org_id=$1 AND stripe_payment_id=$2`, [ORG, pi]);
  const rec = await act(2500, "record"), recAgain = await act(2500, "record"), g11 = await giftsOf("pi_recon_u1");
  ok("Scenario 11: Record it writes one gift through the one gift path: the amount, the day, the person, and who recorded it; a second press writes none",
    rec.status === 201 && recAgain.status === 409 && g11.length === 1 && g11[0].amount === 25 && g11[0].donor_id === "d_recon" && String(g11[0].date).slice(0, 10) === day11 && g11[0].created_by === "u_recon_admin", [rec, recAgain.status, g11]);
  const who = await act(1700, "record");
  ok("Scenario 11: a charge with no payer on it asks who gave it, and writes nothing", who.status === 400 && who.body.error === "pick_person" && (await giftsOf("pi_recon_u2")).length === 0, who.body);
  const no11 = await act(1700, "not-a-gift");
  const added = await act(4100, "record"), p11 = await q(`SELECT created_by FROM donors WHERE org_id=$1 AND LOWER(email)='new.giver@recon.test'`, [ORG]);
  ok("Scenario 11: a payer not on file is added with the gift, by the person who pressed", added.status === 201 && p11.length === 1 && p11[0].created_by === "u_recon_admin", [added, p11]);
  // The same person's same amount typed by hand this week: asked first, and "Same gift" writes no second one.
  await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,notes,created_by,created_by_name) VALUES ('g_recon_typed',$1,'d_recon',33,$2,'typed','u_recon_admin','Plain Admin')`, [ORG, today()]);
  const asks = await act(3300, "record");
  const same = await act(3300, "record", { sameAs: "g_recon_typed" });
  const at33 = await q(`SELECT id, stripe_payment_id FROM gifts WHERE org_id=$1 AND amount=33`, [ORG]);
  ok("Scenario 11: one that looks like a gift typed already asks first, and Same gift puts the payment on it with no second gift",
    asks.status === 409 && asks.body.error === "already_on_file" && asks.body.giftId === "g_recon_typed" && same.status === 200 && at33.length === 1 && at33[0].stripe_payment_id === "pi_recon_u4", [asks.body, same.body, at33]);
  r = await runReconcile(token);
  ok("Scenario 11: every answer clears it, from Finance and from the check, and one said not to be a gift stays answered",
    no11.status === 200 && r.body.unrecordedCharges === 0 && (await list11(adminTok)).length === 0, [no11.body, r.body.unrecordedCharges]);
  ok("Scenario 11: the payer's name and email are not kept once it is answered",
    (await q(`SELECT 1 FROM stripe_unrecorded WHERE org_id=$1 AND status <> 'open' AND (payer_name IS NOT NULL OR payer_email IS NOT NULL)`, [ORG])).length === 0);
  await q(`DELETE FROM stripe_unrecorded WHERE org_id=$1`, [ORG]); await wipeB();
  mockCharges = [];

  // ── Scenario 12 · FIX-92 item 2 (fleet, 26 Dec: the card said "Set up, nothing moving now" with $113.80 on its way and
  //     five payouts; a $25 charge from Dec 20 read 0 on health and 1 in Finance). RED ON MAIN: the card reads only gifts
  //     on file, health has no windowHours or stillOpen, and the charge is on no card. ────────
  const card12 = async () => ((await api("GET", "/connections", adminTok)).body.cards || []).find(c => c.id === "own_stripe") || {};
  const said12 = c => JSON.stringify([c.badge, c.flow, c.shape]), STILL = /nothing moving now|nothing has moved yet/;
  await q(`DELETE FROM fin_transactions WHERE org_id=$1`, [ORG]); await q(`DELETE FROM gifts WHERE org_id=$1`, [ORG]);
  await q(`UPDATE donors SET total_giving=0, gift_count=0, last_gift_amount=0, first_gift_date=NULL, last_gift_date=NULL WHERE org_id=$1`, [ORG]);   // the totals go with the gifts
  await q(`DELETE FROM write_effects WHERE org_id=$1`, [ORG]); await q(`UPDATE orgs SET connections_moved='{own_stripe}' WHERE id=$1`, [ORG]);
  await q(`UPDATE orgs SET stripe_money=NULL WHERE id=$1`, [ORG]).catch(() => {});
  const po = (id, status, daysAgo, amount = 5690) => ({ id, status, amount, arrival_date: Math.floor(Date.parse(civilDay(testNow() - daysAgo * 86400000) + "T00:00:00Z") / 1000) });
  mockPayouts = [po("po_old", "paid", 45)];
  await runReconcile(token);
  let c12 = await card12();
  ok("Scenario 12: nothing on its way and the last payout 45 days ago: the card still says nothing is moving", /nothing moving now/.test(said12(c12)), c12.shape);
  mockBalance = 11380;
  await runReconcile(token); c12 = await card12();
  ok("Scenario 12: money on its way is something moving, on the badge, the line and the shape", c12.shape && c12.shape.label === "Moving" && !STILL.test(said12(c12)) && /^A payout is on its way to your bank\./.test(c12.flow.sentence), [c12.shape, c12.flow]);
  mockBalance = null; mockPayouts = [po("po_new", "paid", 4)];
  await runReconcile(token); c12 = await card12();
  ok("Scenario 12: so is a payout four days ago, named by its day", c12.shape && c12.shape.label === "Moving" && /^A payout reached your bank on /.test(c12.flow.sentence), [c12.shape, c12.flow]);
  await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,stripe_payment_id,created_by,created_by_name) VALUES ('g_recon_gone',$1,'d_recon',20,$2,'pi_recon_gone','system:test','test')`, [ORG, today()]);
  const gone12 = await api("DELETE", "/gifts/g_recon_gone", adminTok); c12 = await card12();
  ok("Scenario 12: when the gifts were removed, the card says so in one sentence", gone12.status === 200 && c12.flow.sentence === "Payouts are still arriving. The gifts they came from have been removed." && !STILL.test(said12(c12)), [gone12.status, c12.flow]);
  const day12 = civilDay(testNow() - 7 * 86400000);
  await q(`INSERT INTO stripe_unrecorded (id,org_id,payment_intent,charge_id,cents,charged_on,created_by,created_by_name) VALUES ('sun_recon_12',$1,'pi_recon_12','ch_recon_12',2500,$2,'system:test','test')`, [ORG, day12]);
  await runReconcile(token); c12 = await card12(); h = await healthRecon();
  ok("Scenario 12: a charge a week old is outside health's window, which it names, and is counted apart", h.unrecordedCharges === 0 && h.windowHours === 72 && h.stillOpen === (await q(`SELECT COUNT(*)::int AS n FROM stripe_unrecorded WHERE status='open'`))[0].n && h.stillOpen >= 1, h);
  ok("Scenario 12: …and is on the Stripe card, as in Finance, with the way there", (await list11(adminTok)).length === 1 && (c12.flow.fixes || []).length === 1 && c12.flow.fixes[0].anchor === "fin-unrecorded" && /^1 charge of \$25\.00, from .+, isn't a gift in Steward yet\.$/.test(c12.flow.fixes[0].words), c12.flow);
  await api("POST", "/finance/unrecorded-charges/sun_recon_12/not-a-gift", adminTok); c12 = await card12();
  ok("Scenario 12: …until somebody answers it", !(c12.flow.fixes || []).length && !/isn't a gift in Steward/.test(c12.flow.sentence), c12.flow);
  await q(`DELETE FROM stripe_unrecorded WHERE org_id=$1`, [ORG]); mockPayouts = [];

  // ── Scenario 13 · FIX-176 item 1. The status page's reasons are worded as it is read (server/admin/statusPublic.js), from a
  //     list of known sentences; the states, counts and percentages are the stored rows' own. RED ON MAIN. ────────
  const SMADE = [];
  const store = async (service, state, detail, daysAgo, n = 1) => {
    const rows = await q(`INSERT INTO status_checks (service, state, detail, checked_at)
      SELECT $1, $2, $3, CASE WHEN $4::int = 0 THEN NOW() + INTERVAL '1 minute' ELSE (DATE_TRUNC('day', NOW() AT TIME ZONE 'America/New_York') - ($4::int * INTERVAL '1 day') + INTERVAL '12 hours') AT TIME ZONE 'America/New_York' END FROM generate_series(1, $5::int) RETURNING id`, [service, state, detail, daysAgo, n]);
    SMADE.push(...rows.map(x => x.id));
  };
  const clearStored = async () => { await q(`DELETE FROM status_checks WHERE id = ANY($1)`, [SMADE.splice(0)]); };
  const page = async service => { const x = await api("GET", "/status/summary"); return { raw: JSON.stringify(x.body), card: x.body.services.find(s => s.key === service) }; };
  const MISSING = "The latest check found a card payment in Stripe that isn't a gift in Steward yet.", MISSING_ALL = `${MISSING} Each organization sees its own in Finance.`;
  const UNREAD = "The check couldn't read every Stripe account, so it can't say every charge has its gift.";
  const LAST = "Last real gift read Dec 22, 2:04 PM ET", MEANING = n => `${LAST}: the newest gift that came in through a real customer's ${n} connection (not a demo or sample data). The check runs every minute; a quiet stretch means nobody gave that way, not that the sync stopped.`;
  const REMOVED = "1 charge's gift was removed by a person in Steward; the money is still in Stripe, so it is named here and not counted as missing.";
  const TELLS = /\$|Last real gift|oldest from|removed by a person|real customer|2:04 PM|charges? of|Quillfeather/;
  const COMING = "Online gifts are coming through.", QUIET13 = "No online gift has come through in the last 14 days. The check ran and found nothing wrong.";
  const CASES = [   // [service, state, what is stored, what anybody reads]
    ["stripe", "degraded", `4 charges of $71.06 reached Stripe with no gift in Steward (the oldest from Dec 20); they are being looked at. ${REMOVED} ${LAST}.`, MISSING_ALL],
    ["stripe", "degraded", "1,204 charges reached Stripe with no gift in Steward; they are being looked at. No real gift has been read yet.", MISSING_ALL],
    ["stripe", "degraded", `A charge reached Stripe without a gift; it is being looked at. ${LAST}.`, MISSING_ALL],
    ["stripe", "degraded", `${UNREAD} ${REMOVED} ${LAST}.`, UNREAD],
    ["stripe", "degraded", `The reconciliation guard is overdue. ${LAST}.`, "The reconciliation guard is overdue."],
    ["stripe", "unknown", `Not checked since the last restart. ${LAST}.`, "Not checked since the last restart."],
    ["stripe", "unknown", "No live Stripe connection to measure yet.", "No live Stripe connection to measure yet."],
    ["stripe", "up", MEANING("Stripe"), COMING],
    ["stripe", "up", `Every charge has its gift. ${REMOVED}`, COMING],
    ["stripe", "quiet", `${MEANING("Stripe")} Nothing real came through in the last 14 days; the sync itself ran and found nothing wrong.`, QUIET13],
    ["stripe", "quiet", "The check ran and found nothing wrong. No live Stripe connection to measure yet.", "The check ran and found nothing wrong. No live Stripe connection to measure yet."],
    ["stripe", "degraded", "Imogen Quillfeather gave $25.00 and it is lost.", "The check found something wrong."],
    ["stripe", "down", "The sync is overdue for Imogen Quillfeather.", "The check found something wrong."],
    ["stripe", "unknown", "Imogen Quillfeather gave $25.00 and it is lost.", "The check could not run."],
    ["app", "up", "Imogen Quillfeather gave $25.00.", null],
    ["connections", "up", MEANING("giving-source"), "Gifts from other tools are coming through."],
    ["connections", "quiet", `${MEANING("giving-source")} Nothing real came through in the last 14 days; the sync itself ran and found nothing wrong.`, "No gift from another tool has come through in the last 14 days. The check ran and found nothing wrong."],
    ["connections", "degraded", `The sync is overdue. ${LAST}.`, "The sync is overdue."],
    ["connections", "degraded", "The sync is overdue. No live giving-source connection to measure yet.", "The sync is overdue. No live giving-source connection to measure yet."],
    ["connections", "degraded", "The check could not read its own gift records.", "The check could not read its own gift records."],
    ["email", "degraded", "12 notifications are waiting to retry.", "12 notifications are waiting to retry."],
    ["jobs", "degraded", "1 job stopped with an error.", "1 job stopped with an error."],
    ["app", "down", "The database did not answer.", "The database did not answer."],
  ];
  const wrong = [];
  try {
    for (const [service, state, detail, want] of CASES) {
      await store(service, state, detail, 0);
      const p = await page(service);
      if (p.card.detail !== want || p.card.state !== state || TELLS.test(p.raw)) wrong.push([service, state, p.card.state, p.card.detail, want, (p.raw.match(TELLS) || [])[0]]);
      await clearStored();
    }
    ok("Scenario 13: every sentence a check has stored is worded for the public, and one nobody knows is never passed through", wrong.length === 0, wrong);

    // The bars and the lines under them, over days that dipped.
    const days13 = [[1, "degraded", CASES[0][2], 3, MISSING], [2, "degraded", CASES[3][2], 2, UNREAD], [3, "degraded", CASES[11][2], 2, "The check found something wrong."]];
    await q(`DELETE FROM status_checks WHERE service = 'stripe'`);   // this scratch database's own checks, so each day below is only these
    await store("stripe", "up", MEANING("Stripe"), 3); const stale = (await page("stripe")).card; await clearStored();
    ok("Scenario 13: with no check for days, the card doesn't say gifts are coming through", stale.state === "silent" && stale.detail === null, stale);
    for (const [ago, state, detail, n] of days13) { await store("stripe", state, detail, ago, n); await store("stripe", "up", MEANING("Stripe"), ago, 1); }
    const p = await page("stripe");
    const rows = await q(`SELECT TO_CHAR(checked_at AT TIME ZONE 'America/New_York', 'YYYY-MM-DD') AS day, COUNT(*)::int AS measured, COUNT(*) FILTER (WHERE state='up')::int AS up FROM status_checks WHERE service='stripe' GROUP BY 1 ORDER BY 1`);
    ok("Scenario 13: the lines under the bars quote the public words, never an amount, a day somebody gave, or what a person removed",
      p.card.dips.length === 3 && days13.every(([, , , n, words], i) => p.card.dips[i].words.endsWith(`${n} said: "${words}"`)) && !TELLS.test(p.raw), [p.card.dips, (p.raw.match(TELLS) || [])[0]]);
    ok("Scenario 13: …and the page looks no better than it is: each day's checks and the percentage are the stored rows' own",
      JSON.stringify(p.card.days.map(d => [d.day, d.measured, d.up])) === JSON.stringify(rows.map(d => [d.day, d.measured, d.up])) && p.card.uptime === 30 && p.card.measuredChecks === 10, [p.card.days, rows, p.card.uptime]);
    ok("Scenario 13: what is stored stays as it was", (await q(`SELECT 1 FROM status_checks WHERE service='stripe' AND detail=$1`, [CASES[0][2]])).length === 3);
  } finally { await clearStored(); }

  // FIX-176 item 3: an account the guard can't read is said. Red on main: "up", under a sentence saying every charge has its gift.
  const now13 = Date.parse("2026-12-28T22:00:00Z"), guard13 = x => SD.stripeGuardLine({ checkedAt: new Date(now13).toISOString(), unrecordedCharges: 0, accountsChecked: 1, divergences: [], ...x }, { now: now13 });
  const blind = guard13({ accountsErrored: 1 }), both = guard13({ accountsErrored: 1, unrecordedCharges: 1, divergences: [{ kind: "charge_without_gift", amount: 10, ageMin: 60 }] });
  ok("Scenario 13: with an account it couldn't read, the Stripe line is affected and says so", blind.state === "degraded" && blind.detail === UNREAD, blind);
  ok("Scenario 13: …a payment known to be missing comes first", both.state === "degraded" && /^1 charge of \$10\.00 reached Stripe with no gift/.test(both.detail), both);
  ok("Scenario 13: …and with every account read it is working", guard13({ accountsErrored: 0 }).state === "up", guard13({ accountsErrored: 0 }));

  // ── Scenario 14 · FIX-176 item 4. Rebuilding staging wipes the walk organization's gifts and keeps its Stripe TEST account,
  //     so its last three days of test charges read as lost gifts. The rebuild says they are not gifts; the seed's lighter
  //     runs don't, since there a missing gift is a real finding. RED ON MAIN. ────────
  const NEEDS = require("../scripts/ops/stagingWalkNeeds");
  const at14 = nowSec() - 60 * 60, ch14 = (n, x = {}) => ({ id: `ch_recon_s${n}`, status: "succeeded", amount: 2500, amount_refunded: 0, payment_intent: `pi_recon_s${n}`, created: at14, billing_details: { name: "Rae Recon", email: "rae@recon.test" }, metadata: {}, ...x });
  mockCharges = [ch14(1), ch14(2), ch14(3), ch14(4, { status: "failed" }), ch14(5, { amount_refunded: 2500 })];
  await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,stripe_payment_id,created_by,created_by_name) VALUES ('g_recon_s2',$1,'d_recon',25,$2,'pi_recon_s2','system:test','test')`, [ORG, today()]);
  r = await runReconcile(token);   // the check got there first: 1 and 3 are open
  const fakeStripe = calls => ({ accounts: { retrieve: async id => ({ id, charges_enabled: true, details_submitted: true }) },
    charges: { list: (p, o) => { calls.push([p, o]); return (async function* () { yield* mockCharges; })(); } } });
  const marks = () => q(`SELECT payment_intent AS pi, status, answered_by, answered_by_name, payer_name, payer_email, charged_on, cents::int AS cents FROM stripe_unrecorded WHERE org_id=$1 ORDER BY 1`, [ORG]);
  const noApi = async () => ({ status: 201, body: {} }), needs14 = x => NEEDS.walkNeeds({ q, api: noApi, token: null, org: ORG, kept: ACCT, key: "sk_test_dummy", ...x });
  const light = []; await needs14({ stripe: fakeStripe(light) });
  ok("Scenario 14: putting back what the walk needs, without a rebuild, leaves a missing gift a finding", r.body.unrecordedCharges === 2 && light.length === 0 && (await marks()).every(m => m.status === "open"), [r.body.unrecordedCharges, light, await marks()]);
  await q(`DELETE FROM stripe_unrecorded WHERE org_id=$1 AND payment_intent='pi_recon_s3'`, [ORG]);   // and one the check hasn't seen
  const full = []; await needs14({ stripe: fakeStripe(full), rebuilt: true });
  const m14 = await marks();
  ok("Scenario 14: a rebuild marks each succeeded test charge with no gift as not a gift, whether or not the check got there first, and no other",
    m14.length === 2 && m14.map(m => m.pi).join() === "pi_recon_s1,pi_recon_s3" && m14.every(m => m.status === "not_a_gift" && m.answered_by === "system:staging-seed" && m.answered_by_name && !m.payer_name && !m.payer_email && m.cents === 2500 && m.charged_on === civilDay(at14 * 1000)), m14);
  ok("Scenario 14: …reading that account only, over the check's own 72 hours", full.length === 1 && full[0][1].stripeAccount === ACCT && Math.abs(full[0][0].created.gte - (nowSec() - 72 * 3600)) < 120, full);
  r = await runReconcile(token);
  ok("Scenario 14: …so the check finds nothing missing", r.body.unrecordedCharges === 0, r.body);
  const live = []; await needs14({ stripe: fakeStripe(live), rebuilt: true, key: "sk_" + "live_dummy" });
  ok("Scenario 14: …and with any key but a test one it reads and marks nothing", live.length === 0, live);
  mockCharges = [];
  await q(`DELETE FROM stripe_unrecorded WHERE org_id=$1`, [ORG]);

  if (smock) smock.close();
  await closeDb();
  summary();
})().catch(e => { console.error(e); process.exit(1); });
