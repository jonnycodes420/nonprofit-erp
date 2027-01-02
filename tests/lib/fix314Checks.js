// tests/lib/fix314Checks.js · FIX-314 item 3. CARD PAYOUTS, WITH NO QUICKBOOKS. Run by tests/qbo2-every-kind.test.js §5,
// beside its pretend Stripe: `stripeSays(account, { payouts, parts })` sets what it answers, `asked()` what it was asked.
//
// What would make it fail: a card gift left "not matched to a deposit" after its payout came (main, for everyone without
// QuickBooks deposits); a day or a deposit name a person set, or an imported gift, changed; Stripe asked when nobody waits;
// one payout Stripe won't answer about, or hasn't finished listing, costing any gift its match; a payout's line in the
// deposits file not adding up to what Stripe paid out (items 1 and 4); a gift left on a payout the bank sent back.
"use strict";
const bcrypt = require("bcryptjs");
const Stripe = require("stripe");
const { ok, login, api, q, BASE, STRIPE_MOCK_PORT } = require("../helpers");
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
    is("§5 a gift still waiting costs one question an hour, and once a day one more: did the bank send a payout back?", [await hour("2026-12-10"), await hour("2026-12-10")], [{ asked: 2, orgs: [] }, { asked: 1, orgs: [] }]);
    const audit = await q("SELECT user_name, summary FROM fin_audit_log WHERE org_id=$1 AND request_path='job:readStripePayouts'", [ORG]);
    is("§5 the history says what the job did, once", audit.map(r => [/background job/.test(r.user_name), r.summary]), [[true, "Matched 3 card gifts to the Stripe payouts they reached the bank in."]]);

    const tok = await login("admin@f314-fixture.org");
    const file = (await api("GET", "/reports/deposits?from=2026-12-01&to=2026-12-31", tok)).body, g = (file.groups || []).find(x => x.ref === "po_f314_1") || {};
    // FIX-314 items 1 and 4: every gift Stripe lists in the payout, whatever day or name a person gave it, and the refund that came out of it.
    is("§5 the deposits file holds the payout whole, on the bank's day, and its net is what Stripe paid out", [g.matched, g.depositedOn, g.giftCount, g.grossCents, g.feeCents, g.otherCents, g.netCents], [true, "2026-12-04", 7, 24300, 538, 0, one[0].amount]);
    is("§5 …once: nothing else in the file holds those gifts", [file.groups.filter(x => x.ref === "The gala envelope" || x.depositedOn === "2026-12-03").length, file.balanced, file.crossing], [0, true, []]);
    is("§5 …and what a person set is still on the gifts", [(await marks()).day, (await marks()).named], [["", "2026-12-03"], ["The gala envelope", ""]]);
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
    // Five questions: that day's one about payouts sent back, the list, and the three.
    is("§5 three payouts in a row without an answer: the rest wait an hour, not for ever", [(await hour("2026-10-21")).asked, (await marks()).s3, (await hour("2026-10-21")).orgs, (await marks()).s3], [5, ["", ""], [ORG], ["po_f314_s3", "2026-10-09"]]);

    // ── ITEM 4 · A REFUND STEWARD HAS NO ROW FOR, AND A PAYOUT OF NOTHING BUT REFUNDS ──
    const deposits = async (from, to, x = "") => (await api("GET", `/reports/deposits?from=${from}&to=${to}${x}`, tok)).body;
    const csv = async (from, to, flavour) => (await fetch(`${BASE}/reports/deposits?from=${from}&to=${to}&format=csv&flavour=${flavour}`, { headers: { Authorization: "Bearer " + tok } })).text();
    await gift("v1", 50, "2026-08-30", { processor_fee_amount: 1.5, created_at: "2026-08-30T15:00:00Z" }); await gift("v2", 20, "2026-09-01", { created_at: "2026-09-01T15:00:00Z" });
    stripeSays(ACCT, { payouts: [payout("po_f314_v", 5000 - 150 + 2000 - 88 - 1000 - 35, "2026-09-02"), payout("po_f314_w", -700, "2026-09-10"), payout("po_f314_x", 900, "2026-09-11")], parts: {
      po_f314_v: [bt("v1", "charge", 5000, 150, "pi_f314_v1"), bt("v2", "charge", 2000, 88, "pi_f314_v2"), bt("v3", "refund", -1000, 0, "pi_f314_v1"), bt("v4", "stripe_fee", -35, 0)],
      po_f314_w: [bt("w1", "refund", -700, 0, "pi_f314_v2")], po_f314_x: [bt("x1", "charge", 900, 0, "pi_of_a_shop")] } });
    await hour("2026-09-12");
    const sept = await deposits("2026-09-01", "2026-09-30"), line = x => [x.ref, x.depositedOn, x.grossCents, x.feeCents, x.otherCents, x.netCents];
    is("§5 a payout that took out a refund and a charge Steward has no row for: they are its own line, and the net is the bank's. One of nothing but a refund is there. One of none of our gifts isn't",
      sept.groups.filter(x => x.matched).map(line), [["po_f314_v", "2026-09-02", 7000, 238, -1035, 5727], ["po_f314_w", "2026-09-10", 0, 0, -700, -700]]);
    for (const [flavour, col] of [["steward", 5], ["quickbooks", 5], ["xero", 1]]) {
      const rows = (await csv("2026-09-01", "2026-09-30", flavour)).split(/\r?\n/).filter(r => /Refunds and other changes/.test(r)).map(r => r.match(/(?:"[^"]*"|[^,]*)(?:,|$)/g).map(c => c.replace(/,$/, "").replace(/^"|"$/g, ""))[col]);
      is(`§5 …in the ${flavour} file as "Refunds and other changes, from Stripe"`, rows, ["-10.35", "-7.00"]);
    }
    ok("§5 …and the sentence says so", /less \$17\.35 in refunds and other changes from Stripe, \$50\.27 to the bank/.test(sept.sentence), sept.sentence);
    is("§5 …which gift is dated before the month is said, and opens", (sept.crossing || []).map(c => [c.key, c.cents, c.gifts.map(x => x.giftId)]), [["dated_before", 5000, ["g_f314_v1"]]]);
    const [fund] = await q("INSERT INTO fin_funds (id,org_id,name) VALUES ('ff_f314',$1,'Boats') RETURNING id", [ORG]);
    await q("UPDATE gifts SET fund_id=$1 WHERE id='g_f314_v2'", [fund.id]);
    const onlyBoats = await deposits("2026-09-01", "2026-09-30", `&fundId=${fund.id}`);
    is("§5 one fund's file is that fund's gifts alone: no refund of somebody else's, no comparing", [onlyBoats.groups.map(line), onlyBoats.crossing, onlyBoats.balanced], [[["po_f314_v", "2026-09-02", 2000, 0, 0, 2000]], [], true]);

    // ── A PAYOUT THE BANK SENT BACK ────────────────────────────────────────
    // Stripe said paid, then failed; the money went out again with another gift's. What would make it fail: main, where the gift
    // stays on a deposit the bank never got and the later payout doesn't add up.
    for (const named of [true, false]) {
      const n = named ? "n" : "u", m = named ? "2026-04" : "2026-03", first = payout(`po_f314_${n}1`, 4850, `${m}-04`), born = { created_at: `${m}-01T15:00:00Z` }, says = `a payout the bank sent back${named ? "" : " (Stripe not naming the entry)"}`;
      await gift(n + "1", 50, `${m}-01`, { ...born, processor_fee_amount: 1.5 }); await gift(n + "2", 20, `${m}-07`, { ...born, created_at: `${m}-07T15:00:00Z`, processor_fee_amount: 0.88 });
      const lists2 = { [first.id]: [bt(n + "a", "charge", 5000, 150, `pi_f314_${n}1`)], [`po_f314_${n}2`]: [{ ...bt(n + "b", "payout_failure", 4850, 0), source: null }, bt(n + "c", "charge", 2000, 88, `pi_f314_${n}2`)] };
      stripeSays(ACCT, { payouts: [first], parts: lists2 });
      await hour(`${m}-05`);
      is(`§5 ${says}: first it is an ordinary deposit`, (await marks())[n + "1"], [first.id, `${m}-04`]);
      const failed = { ...first, status: "failed", failure_balance_transaction: named ? n + "b" : null };
      stripeSays(ACCT, { payouts: [failed], parts: lists2 });
      await hour(`${m}-08`);
      const between = await deposits(`${m}-01`, `${m}-28`);
      is(`§5 ${says}: once Stripe says so, its gift is on no deposit, and the file has no line for it`, [(await marks())[n + "1"], between.groups.some(x => x.matched), between.balanced], [["", ""], false, true]);
      stripeSays(ACCT, { payouts: [failed, payout(`po_f314_${n}2`, 4850 + 1912, `${m}-10`)], parts: lists2 });
      await hour(`${m}-11`); await hour(`${m}-12`);
      is(`§5 ${says}: both gifts are on the payout that did bring the money, which adds up`, [(await marks())[n + "1"], (await marks())[n + "2"], (await deposits(`${m}-01`, `${m}-28`)).groups.map(line)],
        [[`po_f314_${n}2`, `${m}-10`], [`po_f314_${n}2`, `${m}-10`], [[`po_f314_${n}2`, `${m}-10`, 7000, 238, 0, 6762]]]);
    }
    // Sent back and paid again on a day already checked: the payout that brings the money says so itself.
    {
      const born = { created_at: "2026-02-01T15:00:00Z" }, one2 = payout("po_f314_h1", 4850, "2026-02-04"), lists3 = { po_f314_h1: [bt("ha", "charge", 5000, 150, "pi_f314_h1")], po_f314_h2: [{ ...bt("hb", "payout_failure", 4850, 0), source: null }, bt("hc", "charge", 2000, 88, "pi_f314_h2")] };
      await gift("h1", 50, "2026-02-01", born); await gift("h2", 20, "2026-02-03", { created_at: "2026-02-03T15:00:00Z" });
      stripeSays(ACCT, { payouts: [one2], parts: lists3 });
      await hour("2026-02-10"); await hour("2026-02-10");
      stripeSays(ACCT, { payouts: [{ ...one2, status: "failed", failure_balance_transaction: "hb" }, payout("po_f314_h2", 4850 + 1912, "2026-02-10")], parts: lists3 });
      await hour("2026-02-10");
      is("§5 …the same on a day already checked", [(await marks()).h1, (await marks()).h2, (await deposits("2026-02-01", "2026-02-28")).groups.map(line)], [["po_f314_h2", "2026-02-10"], ["po_f314_h2", "2026-02-10"], [["po_f314_h2", "2026-02-10", 7000, 238, 0, 6762]]]);
    }
    const said = await q("SELECT summary FROM fin_audit_log WHERE org_id=$1 AND request_path='job:readStripePayouts' AND summary LIKE 'Took%'", [ORG]);
    is("§5 the history says a gift came off", said.map(r => r.summary), Array(2).fill("Took 1 card gift off a Stripe payout the bank sent back. It goes on the payout that brings the money."));

    // ── A PAYOUT BETWEEN TWO GIFTS (the second money review) ───────────────
    // It holds only a refund, or only a gift a person put on a day, so no gift waited for it. On b76fc6de it was never read, and the
    // file said "$72.47 to the bank" when the bank got $52.47.
    for (const t of ["gift_refund_facts", "gifts", "processor_payouts"]) await q(`DELETE FROM ${t} WHERE org_id=$1`, [ORG]);
    await q("UPDATE orgs SET stripe_money=NULL WHERE id=$1", [ORG]);
    const at3 = (date, x = {}) => ({ created_at: `${date}T15:00:00Z`, ...x }), sofar = [], parts3 = {}, nets = async () => { const f = await deposits("2026-10-01", "2026-10-31"); return [f.groups.map(x => [x.depositedOn, x.netCents]), f.balanced]; };
    const paidOut = (id, day, ...lines) => { sofar.unshift(payout(id, lines.reduce((n, l) => n + l.net, 0), day)); parts3[id] = lines; stripeSays(ACCT, { payouts: sofar, parts: parts3 }); };
    await gift("c1", 50, "2026-10-01", at3("2026-10-01")); paidOut("po_f314_c1", "2026-10-03", bt("c1", "charge", 5000, 150, "pi_f314_c1")); await hour("2026-10-04");
    await q("UPDATE gifts SET amount=30 WHERE id='g_f314_c1'");
    await q("INSERT INTO gift_refund_facts (id,org_id,gift_id,stripe_payment_id,cents,refunded_on,source,created_by) VALUES ('rf_f314',$1,'g_f314_c1','pi_f314_c1',2000,'2026-10-06','stripe_refund','system:test')", [ORG]);
    paidOut("po_f314_c2", "2026-10-08", bt("c2", "refund", -2000, 0, "pi_f314_c1")); await hour("2026-10-08");
    is("§5 a payout of nothing but a refund, with no gift waiting: it is read, and the file matches the bank", await nets(), [[["2026-10-03", 4850], ["2026-10-08", -2000]], true]);
    await gift("c3", 50, "2026-10-09", at3("2026-10-09", { deposited_on: "2026-10-10" })); paidOut("po_f314_c3", "2026-10-12", bt("c3", "charge", 5000, 150, "pi_f314_c3")); await hour("2026-10-12");
    is("§5 …so is one holding only a gift a person put on a day, and their day stays on the gift", [await nets(), (await marks()).c3], [[[["2026-10-03", 4850], ["2026-10-08", -2000], ["2026-10-12", 4850]], true], ["", "2026-10-10"]]);
    await hour("2026-10-13");
    is("§5 …and once they are read, nothing waits and Stripe isn't asked again that day", await hour("2026-10-13"), { asked: 0, orgs: [] });
    paidOut("po_f314_c4", "2026-10-15", bt("c4", "refund", -300, 0, "pi_f314_c3"));   // a refund Steward was never told of
    await gift("c5", 25, "2026-10-25", at3("2026-10-25")); paidOut("po_f314_c5", "2026-10-27", bt("c5", "charge", 2500, 103, "pi_f314_c5")); await hour("2026-10-27");
    is("§5 …and one Steward couldn't know to wait for is read with the next gift's", await nets(), [[["2026-10-03", 4850], ["2026-10-08", -2000], ["2026-10-12", 4850], ["2026-10-15", -300], ["2026-10-27", 2397]], true]);

    await gift("gone", 10, "2026-12-09"); await q("UPDATE orgs SET archived_at=NOW() WHERE id=$1", [ORG]);
    is("§5 an archived organization is left alone", await hour("2026-12-10"), { asked: 0, orgs: [] });
  } finally { await wipe(); SP.useStripe(null); }
}
module.exports = { run };
