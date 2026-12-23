// tests/fix83-bridges.test.js · FIX-83 item 1. The build's one new suite. It guards money: when two totals on Finance
// differ, the line between them says why, and the rows it opens add up to the difference to the cent.
//
// One org with a gift, a gift whose ledger row names a fund it doesn't, a gift posted to a restricted fund, a gift
// waiting to post, other income, money out and a part refund. For every line:
//   · its difference is the two figures as the screen shows them, subtracted;
//   · its reasons add up to that, and nothing is left unexplained;
//   · the rows it opens add up to it.
//
// PROVEN ABLE TO FAIL: §2 runs the same reads in a server module with FIX83_PLANT=other_income, which drops the
// other-income rows. The line then misses its gap by exactly $40.00 and says so. If §2 stops going red, §1 is blind.
"use strict";
const { ok, summary, api, q, closeDb, civilToday } = require("./helpers");
const addDays = require("../shared/numbers/orgTime").addDays;
const BASE = process.env.BASE || "http://localhost:5601";
const cents = v => Math.round(Number(v || 0) * 100);

(async () => {
  console.log("fix83-bridges (FIX-83)");
  const run = require("crypto").randomBytes(4).toString("hex");
  const reg = await fetch(BASE + "/auth/register-org", { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ orgName: `Bridge Tarrow Fund ${run}`, userName: "Odile Penhurst", email: `owner-${run}@fix83.local`, password: "loadtest1234", provisioned: true, demoData: false }) });
  const rb = await reg.json();
  if (reg.status !== 201 || !rb.token) throw new Error(`register-org: ${reg.status} ${JSON.stringify(rb).slice(0, 200)}`);
  const tok = rb.token, ORG = rb.org.id, today = civilToday();
  await q(`UPDATE orgs SET onboarding_complete=1, onboarded_at=NOW() WHERE id=$1`, [ORG]);
  const must = (r, what) => { if (r.status >= 300) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.body).slice(0, 200)}`); return r.body; };
  const ida = must(await api("POST", "/donors", tok, { name: "Ida Quillmere", email: `ida-${run}@fix83.invalid` }), "person").id;
  const give = async body => { const b = must(await api("POST", `/donors/${ida}/gifts`, tok, { type: "cash", paymentMethod: "Check", date: today, ...body }), "gift"); return b.gift ? b.gift.id : b.id; };

  const first = await give({ amount: 400 });                                            // makes and lands on the default fund
  const [{ default_fund_id: gen }] = await q(`SELECT default_fund_id FROM orgs WHERE id=$1`, [ORG]);
  const boat = must(await api("POST", "/finance/funds", tok, { name: "Kestrel Boat Fund", restricted: true }), "fund").id;
  const held = await give({ amount: 1000.1, fundId: boat });
  must(await api("POST", `/gifts/${held}/refund`, tok, { amount: 125.55, reason: "Part refund (test)", date: today }), "refund");
  const loose = await give({ amount: 301 });
  await q(`UPDATE gifts SET fund_id=NULL WHERE id=$1`, [loose]);                        // its ledger row still names the default
  await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,payment_method,fund_id,created_by,created_by_name)
           VALUES ($1,$2,$3,75.25,$4,'cash','Check',$5,'system:fix83-test','FIX-83 fixture')`, ["g_f83_" + run, ORG, ida, addDays(today, 0), gen]);   // no ledger row: waiting
  await require("../shared/numbers/donorTotals").recomputeOrgStoredTotals(require("../db").query, ORG);
  must(await api("POST", "/finance/transactions", tok, { date: today, description: "Bake sale cash", amount: 40, type: "income", fundId: gen }), "other income");
  must(await api("POST", "/finance/transactions", tok, { date: today, description: "Table hire", amount: 12.5, type: "expense", fundId: gen }), "money out");
  ok("fixture: a default fund and a first gift on it", !!gen && !!first);

  // The rows a line opens, every page, to the cent.
  const opened = async src => {
    let sum = 0, n = 0;
    for (let page = 1; page < 20; page++) {
      const b = must(await api("GET", `/figures/${src.key}/rows?${new URLSearchParams({ ...src.params, page, pageSize: 100 })}`, tok), "rows");
      for (const r of b.rows || []) { sum += cents(r.amount); n++; }
      if (!(b.rows || []).length || n >= Number(b.total || b.count || 0)) break;
    }
    return { sum, n };
  };
  const foots = async (name, b, gap) => {
    ok(`${name}: the line's difference is the two figures subtracted`, gap === 0 ? !b : !!b && b.cents === gap, { gap, bridge: b });
    if (!b) return;
    ok(`${name}: its reasons add up to it, nothing unexplained`, b.unexplainedCents === 0 && b.parts.reduce((a, p) => a + p.cents, 0) === gap, b.parts);
    const o = await opened(b.source);
    ok(`${name}: the ${o.n} rows it opens add up to it`, o.n > 0 && o.sum === gap, { gap, ...o });
  };

  console.log("\n§1 every line equals its gap");
  const fd = must(await api("GET", "/finance/funds-detail", tok), "funds"), sum = must(await api("GET", "/finance/summary", tok), "summary"), ov = must(await api("GET", "/finance/overview", tok), "overview");
  const seen = [];
  for (const f of fd.funds) { await foots(`${f.name}, Posted in and Received`, f.bridge, f.inPeriodCents - f.received.cents); if (f.bridge) seen.push(f.bridge); }
  const genCard = fd.funds.find(f => f.id === gen), un = ov.figures.find(f => f.key === "unrestricted"), posted = sum.ledgerStatus.posted;
  await foots("Unrestricted and Posted", un.bridge, un.cents - posted.cents);
  await foots("Posted and the default fund's Received", posted.bridge, posted.cents - genCard.received.cents);
  ok("all three kinds of line were drawn (never vacuous)", seen.length >= 1 && !!un.bridge && !!posted.bridge, { funds: seen.length, un: un.bridge, posted: posted.bridge });
  ok("the default fund's line names its reasons in plain words", /^Includes \$40\.00 of other income and \$301\.00 of gifts that name no fund, less \$75\.25 waiting to post\.$/.test(genCard.bridge.sentence), genCard.bridge.sentence);
  ok("the Unrestricted line names the money out", /\$12\.50 paid out/.test(un.bridge.sentence) && /\$40\.00 of other income/.test(un.bridge.sentence), un.bridge.sentence);
  ok("a volunteer coordinator's door stays shut: the rows need a sign-in", (await api("GET", `/figures/fund-bridge/rows?kind=unrestricted`, null)).status === 401);

  // FIX-88 item 4: a month's income in the Monthly Breakdown and in Overview's Money in, by month. This month holds other
  // income, a gift waiting to post and a refund; a gift is then given last month and posted this month.
  const back = addDays(today.slice(0, 8) + "01", -1), moved = await give({ amount: 88.4, date: back });
  await q(`UPDATE fin_transactions SET date=$1 WHERE gift_id=$2`, [today, moved]);
  const sum2 = must(await api("GET", "/finance/summary?yearMode=calendar", tok), "summary"), ov2 = must(await api("GET", "/finance/overview", tok), "overview");
  const chart = new Map((ov2.moneyInByMonth || ov2.byMonth).map(m => [m.month, m.cents])), months = sum2.monthly.filter(m => chart.has(m.key));
  for (const m of months.filter(x => x.bridge || cents(x.income) !== chart.get(x.key))) await foots(`${m.key}, Monthly Breakdown and Money in, by month`, m.bridge, cents(m.income) - chart.get(m.key));
  const nowM = months.find(m => m.key === today.slice(0, 7)), sameYear = back.slice(0, 4) === today.slice(0, 4);
  ok("this month's line names other income and the gift posted here for another month", nowM && nowM.bridge && nowM.bridge.cents === 4000 + 8840 && /^Includes \$40\.00 of other income and \$88\.40 of gifts dated or posted outside this period\.$/.test(nowM.bridge.sentence), nowM);
  ok("last month's line is the same gift the other way round", !sameYear || months.find(m => m.key === back.slice(0, 7)).bridge.cents === -8840, months);
  ok("a month that agrees has no line", months.filter(m => ![today.slice(0, 7), back.slice(0, 7)].includes(m.key)).every(m => !m.bridge), months);

  console.log("\n§2 a missing row turns it red");
  const mod = require.resolve("../shared/numbers/fundBridge"), was = [process.env.FIX83_PLANT, process.env.TEST_MODE];
  process.env.FIX83_PLANT = "other_income"; process.env.TEST_MODE = "1"; delete require.cache[mod];
  const bad = require(mod), query = require("../db").query, quiet = console.error; console.error = () => {};
  const books = new Map([[gen, { inPeriodCents: genCard.inPeriodCents, receivedCents: genCard.received.cents }]]);
  const r2 = (await bad.receivedBridges(query, ORG, { books, from: genCard.bridge.source.params.from, to: genCard.bridge.source.params.to })).get(gen);
  const u2 = await bad.unrestrictedBridge(query, ORG, { unrestrictedCents: un.cents, postedCents: posted.cents });
  const m2 = (await bad.monthlyBridges(query, ORG, [{ month: nowM.key, from: nowM.bridge.source.params.from, to: nowM.bridge.source.params.to, incomeCents: cents(nowM.income), moneyInCents: chart.get(nowM.key) }])).get(nowM.key);
  console.error = quiet;
  for (const [k, v] of [["FIX83_PLANT", was[0]], ["TEST_MODE", was[1]]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  delete require.cache[mod];
  ok("the fund's line misses its gap by the $40.00 dropped, and says so", r2.unexplainedCents === 4000 && /\$40\.00 of the difference has no row behind it/.test(r2.sentence), r2);
  ok("so does the Unrestricted line", u2.unexplainedCents === 4000 && /\$40\.00 of the difference has no row behind it/.test(u2.sentence), u2);

  ok("so does the month's line", m2.unexplainedCents === 4000 && /\$40\.00 of the difference has no row behind it/.test(m2.sentence), m2);

  await closeDb();
  summary("fix83-bridges");
})().catch(async e => { console.error(e); await closeDb().catch(() => {}); process.exit(1); });
