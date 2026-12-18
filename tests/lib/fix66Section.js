// tests/lib/fix66Section.js · FIX-66 items 1 and 2, §F66 of tests/real-shaped.test.js. A GIFT COUNTS IN A TOTAL ONLY
// WHEN IT IS CONFIRMED, RECEIVED AND NOT UNDONE.
//
// One made-up org, Jarvis's three shapes from the night of 17 to 18 Dec built through the real routes, then the truth
// check (tests/lib/fix66Checks.js and the finance checks) and the figures one by one:
//   · an unconfirmed gift inside Unrestricted: an admin's Record a gift › More › "Mark as unconfirmed", $5,000,000;
//     a staff member's same press is refused;
//   · an undone posting kept by one surface: a $10 imported gift posted to the books, then its posting undone;
//   · a future-dated gift counted today: one typed for the month's last day, and one a door wrote with no
//     scheduled day (the shape a bulk writer leaves), both inside this month.
// Then F4: the $10 gift deleted, and every surface drops by exactly $10.
// HOW IT GOES RED ON MAIN: Finance's Unrestricted, Cash on hand and money in carry the $5,000,000; the Monthly
// Breakdown is $10 under Overview after the undone posting; the gift with no scheduled day counts today; and the
// mark is not a route (the gift saves as a confirmed one).
"use strict";
const bcrypt = require("bcryptjs");

async function fix66Money({ ok, api, q, freshOrg, surfaces, login }) {
  console.log("\n§F66 a gift counts only when confirmed, received and not undone");
  const ORG = "org_rs_fix66";
  const tok = await freshOrg(ORG, "Larkspur Reading Fund (test)");
  const one = async (sql, a) => (await q(sql, a))[0] || {};
  const stamp = Math.random().toString(36).slice(2, 10);
  const ov0 = (await api("GET", "/finance/overview", tok)).body || {};
  const today = String(ov0.today || "").slice(0, 10), month = today.slice(0, 7), last = ov0.month && ov0.month.to;
  ok("§F66 fixture: the org's today and month", /^\d{4}-\d{2}-\d{2}$/.test(today) && !!last, { today, last });
  const mk = async name => (await api("POST", "/donors", tok, { name, email: `f66.${name.split(" ")[0].toLowerCase()}.${stamp}@fix66.invalid` })).body;
  const ada = await mk("Ada Pemberton"), rex = await mk("Rex Calloway");
  ok("§F66 fixture: two people", !!(ada && ada.id && rex && rex.id), [ada, rex]);
  const gift = (who, body) => api("POST", `/donors/${who}/gifts`, tok, { payment_method: "Check", type: "cash", date: today, ...body });

  // 1. A counted gift, and the $5,000,000 an admin marks unconfirmed.
  const base = await gift(ada.id, { amount: "250.00" });
  const big = await gift(rex.id, { amount: "5000000.00", markUnconfirmed: true, confirmFarOutside: true });
  ok("§F66 the counted $250 gift saves", base.status === 200 || base.status === 201, base.status);
  ok("§F66 an admin's Mark as unconfirmed saves the $5,000,000 gift not confirmed", (big.status === 200 || big.status === 201) && big.body && big.body.gift
    && !!(await one("SELECT amount_asked_at FROM gifts WHERE id = $1 AND org_id = $2 AND amount_confirmed_at IS NULL", [big.body.gift.id, ORG])).amount_asked_at, { status: big.status, body: big.body && big.body.error });
  // A staff member's press is refused by the server, whatever the browser sends.
  const staffEmail = `${ORG}.staff@test.local`;
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Stella Staff','staff') ON CONFLICT DO NOTHING`, ["u_" + ORG + "_staff", ORG, staffEmail, bcrypt.hashSync("loadtest1234", 4)]);
  const staffTok = await login(staffEmail, "loadtest1234");
  const refused = await api("POST", `/donors/${ada.id}/gifts`, staffTok, { amount: "40.00", date: today, type: "cash", payment_method: "Check", markUnconfirmed: true });
  ok("§F66 a staff member's Mark as unconfirmed is refused (403) and writes nothing", refused.status === 403
    && Number((await one("SELECT COUNT(*)::int AS n FROM gifts WHERE org_id = $1 AND amount = 40", [ORG])).n) === 0, refused.status);
  const marked = big.body && big.body.gift ? await api("POST", `/gifts/${big.body.gift.id}/mark-unconfirmed`, staffTok, {}) : { status: 0 };
  ok("§F66 a staff member cannot mark a gift on file either (403)", marked.status === 403, marked.status);

  // 2. An undone posting: a $10 imported gift posted, then its posting undone. The ledger drops it; the gift stays.
  const runId = `imp_f66_${stamp}`;
  await api("POST", "/donors/import-combined", tok, { donors: [{ name: "Tilda Marchbank", email: `f66.tilda.${stamp}@fix66.invalid` }],
    gifts: [{ donorIndex: 0, amount: 10, date: today, type: "cash", paymentMethod: "check", externalId: runId + "a" }], importId: runId });
  const wait = (await api("GET", "/finance/ledger-post", tok)).body || {};
  const post = await api("POST", "/finance/ledger-post", tok, { all: { rows: wait.waiting && wait.waiting.n, cents: wait.waiting && wait.waiting.cents } });
  const undo = post.body && post.body.batchId ? await api("POST", `/finance/ledger-post/${post.body.batchId}/undo`, tok, {}) : { status: 0 };
  ok("§F66 fixture: the $10 gift posted, then its posting undone", post.status === 201 && undo.status === 200, [post.status, undo.status, post.body && post.body.error]);

  // 3. Future-dated inside this month: typed (scheduled_on stamped), and one written with no scheduled day.
  const later = last > today ? last : null;
  if (later) {
    const typed = await gift(ada.id, { amount: "11.00", date: later });
    ok("§F66 a gift typed for the month's last day saves", typed.status === 200 || typed.status === 201, typed.status);
    const tilda = await one("SELECT id FROM donors WHERE org_id = $1 AND name = 'Tilda Marchbank'", [ORG]);
    await q(`INSERT INTO gifts (id, org_id, donor_id, amount, date, type, created_by, created_by_name) VALUES ($1, $2, $3, 13, $4, 'cash', 'system:test', 'Test')`,
      [`g_f66_nosched_${stamp}`, ORG, tilda.id, later]);
  } else console.log("        (today is the month's last day: the future-dated leg has no later day this month)");

  await surfaces(ORG, { token: tok, step: "§F66 the three shapes", only: ["fix66", "finance"] });
  const sum = (await api("GET", "/finance/summary?yearMode=calendar", tok)).body || {};
  const ov = (await api("GET", "/finance/overview", tok)).body || {};
  const fig = k => Number(((ov.figures || []).find(f => f.key === k) || {}).cents);
  const bar = (ov.byMonth || []).find(m => m.month === month) || {}, mb = (sum.monthly || []).find(m => m.key === month) || {};
  ok("§F66 F1 a \"Waiting to confirm · not counted\" line shows $5,000,000", !!sum.waitingToConfirm && sum.waitingToConfirm.cents === 500000000
    && sum.waitingToConfirm.label === "Waiting to confirm · not counted", sum.waitingToConfirm);
  ok("§F66 F1 Unrestricted, Cash on hand and money in this month carry none of it", fig("unrestricted") < 500000000 && Number(sum.cashOnHand) < 5000000 && fig("moneyInThisMonth") < 500000000,
    { unrestricted: fig("unrestricted"), cash: sum.cashOnHand, moneyIn: fig("moneyInThisMonth") });
  ok("§F66 F2 the month counts no gift dated after today: money in this month is $250 + $10", fig("moneyInThisMonth") === 26000, fig("moneyInThisMonth"));
  ok("§F66 F3 Overview's month = the Monthly Breakdown's month, to the cent ($260)", Number(bar.cents) === 26000 && Math.round(Number(mb.income) * 100) === 26000, { bar: bar.cents, mb: mb.income });

  // 4. F4: the $10 gift deleted; every surface drops by exactly $10.
  const ten = await one("SELECT g.id FROM gifts g JOIN donors d ON d.id = g.donor_id WHERE g.org_id = $1 AND d.name = 'Tilda Marchbank' AND g.amount = 10", [ORG]);
  const del = ten.id ? await api("DELETE", `/gifts/${ten.id}`, tok) : { status: 0 };
  const sum2 = (await api("GET", "/finance/summary?yearMode=calendar", tok)).body || {};
  const ov2 = (await api("GET", "/finance/overview", tok)).body || {};
  const fig2 = k => Number(((ov2.figures || []).find(f => f.key === k) || {}).cents);
  const bar2 = (ov2.byMonth || []).find(m => m.month === month) || {}, mb2 = (sum2.monthly || []).find(m => m.key === month) || {};
  ok("§F66 F4 the $10 gift's delete drops money in, the month's bar, the Breakdown and FY revenue by exactly $10", (del.status === 200 || del.status === 204)
    && fig("moneyInThisMonth") - fig2("moneyInThisMonth") === 1000 && Number(bar.cents) - Number(bar2.cents) === 1000
    && Math.round((Number(mb.income) - Number(mb2.income)) * 100) === 1000 && Math.round((Number(sum.ytdRevenue) - Number(sum2.ytdRevenue)) * 100) === 1000,
    { del: del.status, moneyIn: [fig("moneyInThisMonth"), fig2("moneyInThisMonth")], bar: [bar.cents, bar2.cents], mb: [mb.income, mb2.income], rev: [sum.ytdRevenue, sum2.ytdRevenue] });
  await surfaces(ORG, { token: tok, step: "§F66 after the $10 gift's delete", only: ["fix66", "finance"] });

  // 5. "The amount is right": the $5,000,000 counts from then, and the line empties.
  if (big.body && big.body.gift) {
    await api("POST", `/gifts/${big.body.gift.id}/confirm-amount`, tok, {});
    const sum3 = (await api("GET", "/finance/summary?yearMode=calendar", tok)).body || {};
    ok("§F66 once confirmed, the $5,000,000 counts and the Waiting to confirm line is gone", !sum3.waitingToConfirm && Number(sum3.ytdRevenue) - Number(sum2.ytdRevenue) === 5000000,
      { line: sum3.waitingToConfirm, rev: [sum2.ytdRevenue, sum3.ytdRevenue] });
    await surfaces(ORG, { token: tok, step: "§F66 after the confirm", only: ["fix66", "finance"] });
  }
}

module.exports = { fix66Money };
