// tests/lib/fix314Checks.js · FIX-314 item 3. CARD PAYOUTS, WITH NO QUICKBOOKS. Run by tests/qbo2-every-kind.test.js §5,
// beside its pretend Stripe: `stripeSays(account, { payouts, parts })` sets what it answers, `asked()` what it was asked.
//
// What would make it fail: a card gift left "not matched to a deposit" after its payout came (main, for everyone without
// QuickBooks deposits); a day or a deposit name a person set, or an imported gift, changed; Stripe asked when nobody waits;
// one payout Stripe won't answer about, or hasn't finished listing, costing any gift its match.
"use strict";
const bcrypt = require("bcryptjs");
const Stripe = require("stripe");
const { ok, login, api, q, STRIPE_MOCK_PORT } = require("../helpers");
const SP = require("../../server/connections/stripePayouts");
const { tick } = require("../../server/jobs/jobTick");

const ORG = "org_f314", ACCT = "acct_f314";
const is = (name, got, want) => ok(name, JSON.stringify(got) === JSON.stringify(want), { got, want });
const bt = (id, type, amount, fee, pi) => ({ id, object: "balance_transaction", type, amount, fee, net: amount - fee, source: pi ? { id: "src_" + id, payment_intent: pi } : null });
const payout = (id, amount, day) => ({ id, object: "payout", amount, automatic: true, status: "paid", arrival_date: Date.parse(day + "T00:00:00Z") / 1000 });

async function wipe() {
  for (const t of ["processor_payouts", "fin_audit_log", "fin_transactions", "receipts", "interactions", "tasks", "threads", "gifts", "imports", "donors", "fin_funds", "user_sessions", "users"]) await q(`DELETE FROM ${t} WHERE org_id=$1`, [ORG]).catch(() => {});
  await q("DELETE FROM orgs WHERE id=$1", [ORG]).catch(() => {});
}

async function run({ stripeSays, asked }) {
  await wipe();
  SP.useStripe(new Stripe("sk_test_dummy", { host: "localhost", port: STRIPE_MOCK_PORT, protocol: "http", maxNetworkRetries: 0 }));
  const noon = d => new Date(d + "T17:00:00Z");
  const hour = async d => { const n = asked().length, r = await tick("readStripePayouts", () => SP.readWaiting({ now: noon(d), onlyOrgId: ORG })); return { asked: asked().length - n, orgs: r.orgs }; };
  const marks = async () => Object.fromEntries((await q("SELECT id, COALESCE(deposit_ref,'') AS ref, COALESCE(deposited_on,'') AS on_day FROM gifts WHERE org_id=$1 ORDER BY id", [ORG])).map(r => [r.id.replace("g_f314_", ""), [r.ref, r.on_day]]));
  try {
    await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,stripe_account_id,timezone,vocabulary_json)
             VALUES ($1,'Saltmarsh Sailing','saltmarsh-sailing',1,'active','team',$2,'America/New_York','{"fiscal_year_start_month":7}')`, [ORG, ACCT]);
    await q("INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ('u_f314',$1,'admin@f314-fixture.org',$2,'Card Payouts','admin')", [ORG, bcrypt.hashSync("loadtest1234", 4)]);
    await q("INSERT INTO donors (id,org_id,name) VALUES ('d_f314',$1,'Wren Marsh')", [ORG]);
    await q("INSERT INTO imports (id,org_id,name) VALUES ('imp_f314',$1,'An old file')", [ORG]);
    const gift = (id, amount, date, x = {}) => { const row = { id: "g_f314_" + id, org_id: ORG, donor_id: "d_f314", amount, date, type: "online", payment_method: "card", stripe_payment_id: "pi_f314_" + id, created_by: "system:test", ...x }, k = Object.keys(row);
      return q(`INSERT INTO gifts (${k.join(",")}) VALUES (${k.map((_, i) => "$" + (i + 1)).join(",")})`, Object.values(row)); };

    stripeSays(ACCT, { payouts: [], parts: {} });
    await gift("check", 75, "2026-12-02", { payment_method: "Check", stripe_payment_id: null });
    is("§5 no card gift waits: Stripe isn't asked at all", await hour("2026-12-10"), { asked: 0, orgs: [] });

    await gift("a", 50, "2026-12-01", { processor_fee_amount: 1.5 }); await gift("b", 100, "2026-12-02", { processor_fee_amount: 3 });
    await gift("late", 25, "2026-12-09", { processor_fee_amount: 1.03 });
    await gift("day", 30, "2026-12-01", { deposited_on: "2026-12-03" });                  // a person said which day
    await gift("named", 31, "2026-12-01", { deposit_ref: "The gala envelope" });          // a person named its deposit
    await gift("file", 32, "2026-12-01", { import_id: "imp_f314" });                      // from a file
    await gift("back", 20, "2026-12-01", { processor_fee_amount: 0.88 });
    await gift("back_row", -20, "2026-12-02", { refund_of: "g_f314_back", type: "refund", stripe_payment_id: null });
    const before = await marks();
    stripeSays(ACCT, { down: true });
    is("§5 Stripe doesn't answer: nothing changes, and it isn't marked as asked", [(await hour("2026-12-10")).orgs, await marks(), (await q("SELECT stripe_money->>'payoutsAskedOn' AS d FROM orgs WHERE id=$1", [ORG]))[0].d], [[], before, null]);

    const one = [payout("po_f314_1", 15000 + 9300 + 2000 - 450 - 88 - 2000, "2026-12-04")];
    stripeSays(ACCT, { payouts: one, parts: { po_f314_1: [bt("x1", "charge", 5000, 150, "pi_f314_a"), bt("x2", "charge", 10000, 300, "pi_f314_b"), bt("x3", "charge", 3000, 0, "pi_f314_day"), bt("x4", "charge", 3100, 0, "pi_f314_named"),
      bt("x5", "charge", 3200, 0, "pi_f314_file"), bt("x6", "charge", 2000, 88, "pi_f314_back"), bt("x7", "refund", -2000, 0, "pi_f314_back")] } });
    is("§5 the first hour asks two questions: the payouts, and what the new one was made of", await hour("2026-12-10"), { asked: 2, orgs: [ORG] });
    const at = ["po_f314_1", "2026-12-04"];
    is("§5 the card gifts are on their payout, the refunded one too. A person's day, a person's deposit name and a gift from a file are as they were", await marks(), { ...before, a: at, b: at, back: at });
    is("§5 a gift still waiting costs one question an hour", await hour("2026-12-10"), { asked: 1, orgs: [] });
    const audit = await q("SELECT user_name, summary FROM fin_audit_log WHERE org_id=$1 AND request_path='job:readStripePayouts'", [ORG]);
    is("§5 the history says what the job did, once", audit.map(r => [/background job/.test(r.user_name), r.summary]), [[true, "Matched 3 card gifts to the Stripe payouts they reached the bank in."]]);

    const tok = await login("admin@f314-fixture.org");
    const file = (await api("GET", "/reports/deposits?from=2026-12-01&to=2026-12-31", tok)).body, g = (file.groups || []).find(x => x.ref === "po_f314_1") || {};
    is("§5 the deposits file names the payout, whole, on the bank's day, with Stripe's fees", [g.matched, g.depositedOn, g.giftCount, g.grossCents, g.feeCents], [true, "2026-12-04", 3, 17000, 538]);
    is("§5 a check waits for its own deposit: a payout is none of its business", (await marks()).check, ["", ""]);

    // Waited over 14 days: once a day, and the younger ones still every hour.
    is("§5 a gift that has waited over 14 days is asked about once a day", [(await hour("2026-12-28")).asked, (await hour("2026-12-28")).asked, (await hour("2026-12-29")).asked], [1, 0, 1]);

    // A fiscal year that has just ended: its last gift is paid out in the new one.
    await gift("june", 40, "2026-06-29", { created_at: "2026-06-29T15:00:00Z" });
    stripeSays(ACCT, { payouts: [payout("po_f314_2", 3850, "2026-07-02")], parts: { po_f314_2: [bt("y1", "charge", 4000, 150, "pi_f314_june")] } });
    await q("DELETE FROM gifts WHERE id='g_f314_late'");
    await hour("2026-07-03");
    is("§5 a gift given two days before the fiscal year ended still finds its payout", (await marks()).june, ["po_f314_2", "2026-07-02"]);

    // One payout Stripe never answers about, and one it hasn't finished listing, hold up nobody else (the money review's two).
    const looked = async () => (await q("SELECT stripe_money->>'payoutsAskedOn' AS d FROM orgs WHERE id=$1", [ORG]))[0].d;
    for (const id of ["p", "r", "s1", "s2", "s3", "s4"]) await gift(id, 10, "2026-10-01", { created_at: "2026-10-01T15:00:00Z" });
    const of = (n, ...ids) => ids.map(x => bt("z" + n + x, "charge", 1000, 0, "pi_f314_" + x));
    const trio = [payout("po_f314_bad", 1000, "2026-10-03"), payout("po_f314_r", 1000, "2026-10-04")], had = await looked();
    const lists = { po_f314_bad: of(1, "p"), po_f314_r: of(2, "r") };
    stripeSays(ACCT, { payouts: trio, parts: lists, silent: ["po_f314_bad"] });
    const first = await hour("2026-10-20");
    is("§5 a payout Stripe doesn't answer about is passed over: the next one's gift is matched, and today's look isn't done", [first.orgs, (await marks()).r, (await marks()).p, await looked()], [[ORG], ["po_f314_r", "2026-10-04"], ["", ""], had]);
    await q("UPDATE gifts SET deposit_ref=NULL, deposited_on=NULL WHERE id='g_f314_r'");
    stripeSays(ACCT, { down: true });
    await hour("2026-10-20");
    is("§5 Stripe doesn't answer at all: a gift in a payout already kept is still matched", (await marks()).r, ["po_f314_r", "2026-10-04"]);

    const half = { ...payout("po_f314_half", 2000, "2026-10-05"), reconciliation_status: "in_progress" };
    stripeSays(ACCT, { payouts: [half], parts: { po_f314_half: of(3, "s1") } });
    await hour("2026-10-20");
    is("§5 a payout Stripe is still listing is left for later, and today's look isn't done", [(await marks()).s1, await looked()], [["", ""], had]);
    stripeSays(ACCT, { payouts: [{ ...half, reconciliation_status: "completed" }], parts: { po_f314_half: of(3, "s1", "s2") } });
    await hour("2026-10-20");
    is("§5 once it is listed, every gift in it is matched, and today's look is done", [(await marks()).s1, (await marks()).s2, await looked()], [["po_f314_half", "2026-10-05"], ["po_f314_half", "2026-10-05"], "2026-10-20"]);

    // Three in a row without an answer: it stops there, and the next hour starts with the ones it hasn't tried.
    const bad = ["b1", "b2", "b3"].map((x, i) => payout("po_f314_" + x, 1000, "2026-10-0" + (6 + i)));
    stripeSays(ACCT, { payouts: [...bad, payout("po_f314_s3", 1000, "2026-10-09")], parts: { po_f314_s3: of(4, "s3") }, silent: bad.map(x => x.id) });
    is("§5 three payouts in a row without an answer: the rest wait an hour, not for ever", [(await hour("2026-10-21")).asked, (await marks()).s3, (await hour("2026-10-21")).orgs, (await marks()).s3], [4, ["", ""], [ORG], ["po_f314_s3", "2026-10-09"]]);

    await gift("gone", 10, "2026-12-09"); await q("UPDATE orgs SET archived_at=NOW() WHERE id=$1", [ORG]);
    is("§5 an archived organization is left alone", await hour("2026-12-10"), { asked: 0, orgs: [] });
  } finally { await wipe(); SP.useStripe(null); }
}
module.exports = { run };
