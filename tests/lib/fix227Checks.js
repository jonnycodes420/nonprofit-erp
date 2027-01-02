// tests/lib/fix227Checks.js · FIX-227. A REFUND COMES OFF THE FUNDS OF THE GIFT IT REFUNDS, IN THE GIFT'S SHARES.
//
// Run by gifts2-split-goal (§8), over the server. Every case has funds of its own in one organization. What each fund should
// hold is worked out HERE, from the amounts typed in (cut() below), and never read from Steward. After each step every place that says
// a fund's money is asked and held to it: the two fund reports and the rows they open, the annual report, the profile, the bookkeeper's
// file, Top donors, Finance's cards, windows, transactions, summary, Restricted and Unrestricted, and the fund's budget.
//   HOW IT GOES RED ON MAIN: a refund sits on the gift's largest fund only, so a, b, c, d, f, g, h, i, m and n are wrong; a split gift
//   lowered in Stripe's own page keeps its old parts and can't be edited (k); a budget counts a split gift on one fund (0).
//   PLANTED, each red by itself: the refund's own fund in GIFT_FUND_ROWS (gift reports), in AMOUNT_OF (Gifts by fund), in LEDGER_FUND_ROWS
//   (the books), linesFor in the bookkeeper's file, no refundsFollow in the edit, the budget on fin_transactions, the edit check put back.
// Made-up people. Sends nothing.
"use strict";
const { dayOffset } = require("../clock");

const C = v => Math.round(Number(v || 0) * 100);
// `total` cents shared as the lines were, largest first, the last line taking what is left.
function cut(total, lines) {
  const order = Object.entries(lines).sort(([a, x], [b, y]) => y - x || (a < b ? -1 : 1)), all = order.reduce((n, [, c]) => n + c, 0), out = {};
  let left = total;
  order.forEach(([f, c], i) => { out[f] = i === order.length - 1 ? left : Math.round((total * c) / all); left -= out[f]; });
  return out;
}
const WHOLE = { Meals: 5000, Music: 5100 };
const less = (a, b) => Object.fromEntries(Object.keys(a).map(k => [k, a[k] - (b[k] || 0)]));

async function fix227Checks({ ok, api, q, freshOrg, TODAY }) {
  const ORG = "org_gifts2refund", YEAR = Number(TODAY.slice(0, 4)), FROM = `${YEAR - 2}-01-01`, W = `from=${FROM}&to=${TODAY}`;
  const tok = await freshOrg(ORG, "Split Refund Test Collective");
  await q("UPDATE orgs SET stripe_account_id=$2 WHERE id=$1", [ORG, "acct_" + ORG]);
  const get = async p => { const r = await api("GET", p, tok); if (r.status !== 200) throw new Error(`${p} answered ${r.status}: ${JSON.stringify(r.body).slice(0, 200)}`); return r.body; };
  const rnd = () => Math.random().toString(16).slice(2, 10);
  const person = async name => { const id = "d_f227_" + rnd(); await q(`INSERT INTO donors (id,org_id,name,kind,person_types,created_by,created_by_name) VALUES ($1,$2,$3,'individual','["donor"]','system:test','Test')`, [id, ORG, name]); return id; };

  // The default fund, and every fund's money as it should be over the whole organization.
  const seed = await api("POST", `/donors/${await person("Seed Person")}/gifts`, tok, { amount: 1, date: TODAY, payment_method: "check" });
  const general = (await get("/finance/funds")).find(f => f.isOrgDefault).id, ids = { General: general }, limited = new Set(), want = { [general]: 100 };
  const account = (await q("SELECT account_id FROM fin_transactions WHERE gift_id=$1", [seed.body.gift.id]))[0].account_id;

  // One person, a split gift, and a whole gift on each of Meals ($50) and Music ($51). Ids sort as the names do, so equal parts have one order.
  let n = 0;
  async function world(lines, { split = true } = {}) {
    const w = { k: String(++n).padStart(2, "0"), f: {} };
    for (const name of new Set(["Garden", "Meals", "Music", ...Object.keys(lines)])) {
      const id = `f227_${w.k}_${name}`; w.f[name] = id; ids[`${w.k} ${name}`] = id; want[id] = 0;
      if (name === "Music") limited.add(id);
      await q("INSERT INTO fin_funds (id,org_id,name,restricted) VALUES ($1,$2,$3,$4)", [id, ORG, `${name} ${w.k}`, name === "Music"]);
      if (name !== "Garden") await q("INSERT INTO budgets (id,org_id,account_id,fund_id,year,amount,basis) VALUES ($1,$2,$3,$4,$5,1000,'calendar')", ["b" + id, ORG, account, id, YEAR]);
    }
    w.d = await person(`Juno Calloway ${w.k}`);
    w.lines = lines; w.total = Object.values(lines).reduce((a, b) => a + b, 0);
    const r = await api("POST", `/donors/${w.d}/gifts`, tok, { amount: w.total / 100, date: TODAY, payment_method: "check", ...(split ? { fundLines: parts(w, lines) } : { fund_id: w.f[Object.keys(lines)[0]] }) });
    if (r.status !== 201) throw new Error("gift: " + JSON.stringify(r.body).slice(0, 300));
    w.g = r.body.gift.id;
    for (const [name, c] of Object.entries(WHOLE)) { const x = await api("POST", `/donors/${w.d}/gifts`, tok, { amount: c / 100, date: TODAY, payment_method: "check", fund_id: w.f[name] }); if (x.status !== 201) throw new Error("whole gift: " + JSON.stringify(x.body)); }
    holds(w, lines);
    return w;
  }
  const parts = (w, lines) => Object.entries(lines).map(([name, c]) => ({ fundId: w.f[name], amount: c / 100 }));
  // What is left of the split gift on each fund of this case; the two whole gifts are added here.
  function holds(w, kept) { for (const name of Object.keys(w.f)) want[w.f[name]] = (kept[name] || 0) + (WHOLE[name] || 0); }
  const refund = (w, cents, more = {}) => api("POST", `/gifts/${w.g}/refund`, tok, { amount: cents / 100, reason: "Charged twice", ...more });
  const edit = async (w, body) => { const [g] = await q("SELECT amount FROM gifts WHERE id=$1", [w.g]); return api("PUT", `/gifts/${w.g}`, tok, { amount: Number(g.amount), ...body }); };
  const undo = async w => { const [r] = await q("SELECT id FROM gifts WHERE refund_of=$1 ORDER BY created_at DESC LIMIT 1", [w.g]); return api("POST", `/refunds/${r.id}/undo`, tok, { reason: "Pressed by mistake" }); };

  // The Giving summary may be read a moment old (storedServe.js); an ask of its own is worked out now.
  // EVERYWHERE: each fund of this case, in every place, against `want`; and the places that add funds up, against all of it.
  async function agrees(w, label, { skip = [] } = {}) {
    const off = [], is = (where, got, should) => { if (got !== should && !skip.some(s => where.includes(s))) off.push(`${where}: ${got} not ${should}`); };
    const [by, cards, sum, own, file, annual, ov, budgets, lines] = await Promise.all([get(`/reports/by-group?groupBy=funds&${W}`), get("/finance/funds-detail?basis=calendar"), get("/finance/summary"), get(`/donors/${w.d}/fund-affinity`),
      get(`/reports/bookkeeper?${W}`), get(`/reports/annual?yearMode=calendar&year=${YEAR}&asked=now`), get("/finance/overview"), get(`/finance/budgets?basis=calendar&year=${YEAR}`), get("/finance/transactions?year=all")]);
    if (file.exportRefused || (file.refusals || []).length) off.push("the bookkeeper's file refuses: " + JSON.stringify(file.refusals || file.exportRefused).slice(0, 160));
    for (const [name, id] of Object.entries(w.f)) {
      const c = want[id], nm = `${name} ${w.k}`, row = (list, by2) => (list || []).find(r => r[by2] === nm) || {};
      const [dlg, win, one, top, gs, tx] = await Promise.all([get(`/figures/gifts/rows?${W}&fund=${id}&pageSize=100`), get(`/finance/funds-detail/rows?fund=${id}`), get(`/reports/bookkeeper?${W}&fundId=${id}`), get(`/reports/top-donors?${W}&fundId=${id}&limit=50`),
        get(`/reports/giving-summary?${W}&fundId=${id}&asked=${rnd()}`), get(`/finance/transactions?year=all&fund=${id}`)]);
      const card = (cards.funds || []).find(f => f.id === id) || {}, net = list => list.reduce((t, x) => t + (x.type === "expense" ? -1 : 1) * C(x.amount), 0);
      is(`${name}: Gifts by fund`, C(row(by.rows, "name").total), c);
      is(`${name}: its rows opened`, C(dlg.value), c);
      is(`${name}: those rows added up`, (dlg.rows || []).flatMap(x => [x, ...(x.refunds || [])]).reduce((t, x) => t + C(x.amount), 0), c);
      is(`${name}: Giving summary`, C(gs.total), c);
      is(`${name}: Top donors`, (top.rows || []).reduce((t, x) => t + C(x.total), 0), c);
      is(`${name}: annual report`, C(row(annual.byFund, "name").total), c);
      is(`${name}: the profile, by fund`, C(row(own.affinity, "fundName").total ?? row(own.affinity, "name").total), c);
      is(`${name}: the bookkeeper's file, by fund`, row(file.byFund, "name").cents || 0, c);
      is(`${name}: the bookkeeper's file, its rows`, file.rows.filter(x => x.fundId === id || x.fund === nm).reduce((t, x) => t + x.cents, 0), c);
      is(`${name}: the bookkeeper's file for one fund`, one.rows.reduce((t, x) => t + x.cents, 0), c);
      is(`${name}: fund card, received`, card.received ? card.received.cents : 0, c);
      is(`${name}: fund card, balance`, card.balanceCents || 0, c);
      is(`${name}: fund window, gifts`, win.giftCents, c);
      is(`${name}: fund window, balance`, win.balanceCents, c);
      is(`${name}: fund window, its rows`, net(win.rows), c);
      is(`${name}: fund window, why the two differ`, (win.gapLines || []).length, 0);
      is(`${name}: Finance's summary`, ((sum.fundBalances || []).find(f => f.id === id) || {}).balanceCents, c);
      is(`${name}: Transactions for the fund`, net(tx), c);
      is(`${name}: Transactions, of every fund`, net(lines.filter(x => x.fund_id === id)), c);
      const b = budgets.find(x => x.fundId === id); if (b) is(`${name}: its budget, actual`, C(b.actual), c);
    }
    const all = Object.values(want).reduce((a, b) => a + b, 0), held = [...limited].reduce((t, id) => t + want[id], 0), fig = key => ((ov.figures || []).find(f => f.key === key) || {}).cents;
    is("Restricted balance", fig("restricted"), held); is("Unrestricted balance", fig("unrestricted"), all - held);
    is("every fund's balance, added up", (cards.funds || []).reduce((t, f) => t + (f.balanceCents || 0), 0), all);
    is("Gifts by fund, added up", (by.rows || []).reduce((t, x) => t + C(x.total), 0), all);
    is("the annual report's funds, added up", (annual.byFund || []).reduce((t, x) => t + C(x.total), 0), all);
    is("the account's whole budget line", budgets.filter(x => x.accountId === account && !x.fundId).reduce((t, x) => t + C(x.actual), 0) || all, all);
    ok(`§8 ${label}: every fund, in every place, to the cent`, off.length === 0, off.length > 9 ? [...off.slice(0, 9), `and ${off.length - 9} more`] : off);
  }
  const shown = async (w, id) => ((await get(`/donors/${w.d}`)).gifts || []).find(g => g.id === id) || {};
  const refundIds = async w => (await q("SELECT id FROM gifts WHERE refund_of=$1 ORDER BY created_at, id", [w.g])).map(r => r.id);
  const FC = await import("../../client/src/lib/fundChoice.js"), GF = await import("../../client/src/lib/giftForm.js");
  const formBody = g => GF.giftBody(GF.formFromGift(g), { editing: true });

  const SIX4 = { Meals: 6000, Music: 4000 };
  // ── 0, a, e: a part refunded, and taken back ──
  {
    const w = await world(SIX4);
    await agrees(w, "a gift split $60 and $40, nothing refunded");
    const r = await refund(w, 4000);
    holds(w, { Meals: 3600, Music: 2400 });
    await agrees(w, "$40 refunded: $24 off Meals, $16 off Music");
    ok("§8 what she reads after recording it says what each fund lost", r.status === 201 && r.body.sentence.includes(`It takes $24 off Meals ${w.k} and $16 off Music ${w.k}.`), r.body);
    const row = await shown(w, (await refundIds(w))[0]), gift = await shown(w, w.g);
    ok("§8 the refund's row carries its own parts, largest first, and the gift's row its own", JSON.stringify((row.fund_lines || []).map(l => [l.fundName, C(l.amount)])) === JSON.stringify([[`Meals ${w.k}`, -2400], [`Music ${w.k}`, -1600]])
      && JSON.stringify((gift.fund_lines || []).map(l => C(l.amount))) === "[6000,4000]", { row: row.fund_lines, gift: gift.fund_lines });
    const tx = (await get(`/finance/transactions?year=all&donor=${w.d}`)).filter(t => t.gift_id === row.id);
    ok("§8 Transactions lists the refund once for each fund it came off", tx.length === 2 && tx.every(t => Number(t.split_lines) === 2) && tx.reduce((t, x) => t + C(x.amount), 0) === -4000, tx.map(t => [t.fund_name, t.amount, t.split_lines]));
    const u = await undo(w);
    holds(w, SIX4);
    await agrees(w, "$40 refunded, then undone");
    ok("§8 (the Undo answered)", u.status === 200, u.body);
  }
  // ── b, c, d: all of it, more than the largest fund had, and in odd pieces ──
  { const w = await world(SIX4); await refund(w, 10000); holds(w, {}); await agrees(w, "all $100 refunded: nothing of it is left on either fund"); }
  { const w = await world(SIX4); await refund(w, 8000); holds(w, { Meals: 1200, Music: 800 }); await agrees(w, "$80 refunded, more than the largest fund had"); }
  {
    const w = await world(SIX4);
    for (const [c, back] of [[3333, 3333], [3333, 6666], [3334, 10000]]) { await refund(w, c); holds(w, less(SIX4, cut(back, SIX4))); await agrees(w, `$33.33, $33.33 and $33.34 refunded, ${back / 100} of it so far`, { skip: back === 10000 ? [] : ["Top donors", "Giving summary"] }); }
  }
  // ── f, g, i: the split is changed, ended, or made, after the refund ──
  {
    const w = await world(SIX4); await refund(w, 4000);
    const e = await edit(w, { fundLines: parts(w, { Meals: 2000, Music: 8000 }) });
    holds(w, { Meals: 1200, Music: 4800 }); await agrees(w, "$40 refunded, then the split changed to $20 and $80");
    const end = await edit(w, { fund_id: w.f.Garden, fundLines: null });
    holds(w, { Garden: 6000 }); await agrees(w, "…then the split ended, all of it to Garden");
    ok("§8 (both edits answered)", e.status === 200 && end.status === 200, [e.body, end.body]);
  }
  {
    const w = await world({ Meals: 10000 }, { split: false });
    const r = await refund(w, 4000);
    holds(w, { Meals: 6000 }); await agrees(w, "a gift on one fund, $40 refunded, as it always was");
    ok("§8 a gift on one fund says nothing about funds", r.status === 201 && !/ off /.test(r.body.sentence) && !(await shown(w, (await refundIds(w))[0])).fund_lines, r.body.sentence);
    await edit(w, { fund_id: w.f.Garden });
    holds(w, { Garden: 6000 }); await agrees(w, "…then moved to Garden: its refund goes with it");
    await edit(w, { fundLines: parts(w, SIX4) });
    holds(w, { Meals: 3600, Music: 2400 }); await agrees(w, "…then split $60 and $40");
    const was = await q("SELECT id, fund_id FROM gifts WHERE refund_of=$1", [w.g]);
    const same = await api("PUT", `/gifts/${w.g}`, tok, { ...formBody(await shown(w, w.g)), notes: "Called to say thanks" });
    ok("§8 an ordinary save of it moves nothing", same.status === 200 && JSON.stringify(was) === JSON.stringify(await q("SELECT id, fund_id FROM gifts WHERE refund_of=$1", [w.g])), same.body);
    await agrees(w, "…and after an ordinary save");
  }
  // ── a gift that names no fund, refunded, then put on one ──
  {
    const w = await world({ Meals: 10000 }, { split: false });
    await q("UPDATE gifts SET fund_id = NULL WHERE id=$1", [w.g]); await q("UPDATE fin_transactions SET fund_id=$2 WHERE gift_id=$1", [w.g, general]);
    await refund(w, 2500);
    const books = await q("SELECT t.fund_id FROM fin_transactions t JOIN gifts g ON g.id = t.gift_id WHERE g.id=$1 OR g.refund_of=$1", [w.g]);
    await edit(w, { fund_id: w.f.Garden });
    holds(w, { Garden: 7500 }); await agrees(w, "a gift with no fund, $25 refunded, then put on Garden");
    const gone = await edit(w, { fund_id: "", fundLines: null });
    const after = await q("SELECT g.fund_id AS gift, t.fund_id AS books FROM fin_transactions t JOIN gifts g ON g.id = t.gift_id WHERE g.id=$1 OR g.refund_of=$1", [w.g]);
    ok("§8 …and taken off it again: neither names a fund, and both are booked to the default one", gone.status === 200 && after.length === 2 && after.every(x => !x.gift && x.books === general) && books.every(b => b.fund_id === books[0].fund_id), { after, books });
    await edit(w, { fund_id: w.f.Garden });
  }
  // ── m and twelve lines: cents that don't divide ──
  {
    const L = { Art: 3333, Books: 3333, Choir: 3334 }, w = await world(L);
    await refund(w, 1000); await refund(w, 1);
    holds(w, less(L, cut(1001, L))); await agrees(w, "three funds, $33.34, $33.33 and $33.33; $10 refunded, then one cent");
  }
  {
    const L = Object.fromEntries([1001, 713, 499, 333, 287, 199, 151, 97, 53, 29, 11, 7].map((c, i) => ["F" + String.fromCharCode(97 + i), c])), w = await world(L);
    await refund(w, 1113); await refund(w, 777);
    holds(w, less(L, cut(1890, L))); await agrees(w, "twelve funds with odd cents, refunded twice");
    await refund(w, w.total - 1890); holds(w, {}); await agrees(w, "twelve funds, the rest refunded: every one at exactly nothing");
  }
  // ── k: lowered in Stripe's own page ──
  {
    const stripe = require("stripe")("sk_test_dummy"), w = await world(SIX4), pi = "pi_" + w.g;
    await q("UPDATE gifts SET stripe_payment_id=$2 WHERE id=$1", [w.g, pi]);
    const payload = JSON.stringify({ id: "evt_" + w.g, object: "event", type: "charge.refunded", account: "acct_" + ORG, data: { object: { id: "ch_" + w.g, object: "charge", payment_intent: pi, amount: 10000, amount_refunded: 4000 } } });
    const sent = await fetch(`${process.env.BASE || "http://localhost:5601"}/stripe/webhook`, { method: "POST", body: payload, headers: { "Content-Type": "application/json",
      "stripe-signature": stripe.webhooks.generateTestHeaderString({ payload, secret: process.env.STRIPE_WEBHOOK_SECRET || "whsec_localtest" }) } });
    await require("./drainQueue").drainQueue(q, { orgId: ORG });
    holds(w, { Meals: 3600, Music: 2400 }); await agrees(w, "$40 refunded in Stripe's own page");
    const g = await shown(w, w.g);
    ok("§8 …and its parts, in the history and in the edit form, add up to what the gift says now", sent.status === 200 && C(g.amount) === 6000 && JSON.stringify((g.fund_lines || []).map(l => C(l.amount))) === "[3600,2400]", [sent.status, g.amount, g.fund_lines]);
    const note = await edit(w, { notes: "Spoke on the phone" });
    ok("§8 …its note can be changed", note.status === 200, note.body);
    const no = await api("PUT", `/gifts/${w.g}`, tok, { amount: 70 });
    ok("§8 …a changed amount still has to come with its parts", no.status === 400 && no.body.code === "fund_lines", no.body);
    const bad = await edit(w, { fundLines: parts(w, { Meals: 3600, Music: 2500 }) });
    ok("§8 …and parts that don't add up are still refused", bad.status === 400 && bad.body.code === "fund_lines", bad.body);
    const form = await api("PUT", `/gifts/${w.g}`, tok, formBody(g));
    ok("§8 …and the edit form, saved as it opened, saves", form.status === 200, form.body);
    await agrees(w, "…and after those saves");
  }
  // ── n: a fund merged away, and brought back ──
  {
    const w = await world(SIX4); await refund(w, 4000);
    const m = await api("POST", "/finance/funds/merge", tok, { keeperId: w.f.Garden, mergeIds: [w.f.Meals] });
    holds(w, { Garden: 3600, Music: 2400 }); want[w.f.Garden] += 5000; want[w.f.Meals] -= 5000;
    await agrees(w, "$40 refunded, then Meals merged into Garden", { skip: ["Meals:"] });
    const u = await api("POST", m.body.undo, tok, {});
    holds(w, { Meals: 3600, Music: 2400 }); await agrees(w, "…and the merge undone");
    ok("§8 (the merge and its Undo answered, and every row went back)", m.status === 200 && u.status === 200 && /with every row that moved\.$/.test(u.body.sentence), [m.body.sentence, u.body.sentence]);
  }
  {
    // Both of its funds become one, it is moved, and the merge is undone: the gift stays where she put it, and its refund with it.
    const w = await world({ Meals: 6000, Garden: 4000 }); await refund(w, 4000);
    const m = await api("POST", "/finance/funds/merge", tok, { keeperId: w.f.Garden, mergeIds: [w.f.Meals] });
    holds(w, { Garden: 6000 }); want[w.f.Garden] += 5000; want[w.f.Meals] = 0;
    await agrees(w, "both of its funds merged into one", { skip: ["Meals:"] });
    await edit(w, { amount: 110, fund_id: w.f.Garden, fundLines: null });
    const u = await api("POST", m.body.undo, tok, {});
    holds(w, { Garden: 7000 }); await agrees(w, "…its amount changed and the merge undone: the gift stays, and its refund with it");
    ok("§8 (it answered)", u.status === 200, u.body);
  }
  {
    // Three parts, and the merge makes another one the largest: the gift's own row moves, and its refund's row with it, there and back.
    const w = await world({ Music: 4000, Garden: 3000, Meals: 3000 }); await refund(w, 5000);
    const at = async () => (await q("SELECT g.fund_id AS gift, r.fund_id AS refund, t.fund_id AS books FROM gifts g JOIN gifts r ON r.refund_of = g.id JOIN fin_transactions t ON t.gift_id = r.id WHERE g.id=$1", [w.g])).map(x => [x.gift, x.refund, x.books].map(f => f.slice(8)).join());
    const m = await api("POST", "/finance/funds/merge", tok, { keeperId: w.f.Garden, mergeIds: [w.f.Meals] }), merged = await at();
    holds(w, { Garden: 3000, Music: 2000 }); want[w.f.Garden] += 5000; want[w.f.Meals] = 0;
    await agrees(w, "three parts, two of them merged", { skip: ["Meals:"] });
    await api("POST", m.body.undo, tok, {});
    holds(w, { Music: 2000, Garden: 1500, Meals: 1500 }); await agrees(w, "…and that merge undone");
    ok("§8 …the refund's own row sat where the gift's did, both times", merged.join("|") === "Garden,Garden,Garden" && (await at()).join("|") === "Music,Music,Music", [merged, await at()]);
  }
  // ── a file's refund, or a connected company's: its own row names another fund ──
  {
    const w = await world(SIX4);
    await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,fund_id,refund_of,refund_reason,external_id,created_by,created_by_name) VALUES ($1,$2,$3,-40,$4,'refund',$5,$6,'In the imported file',$1,'system:test','Test')`, ["g_f227_" + rnd(), ORG, w.d, TODAY, w.f.Garden, w.g]);
    await q(`INSERT INTO fin_transactions (id,org_id,date,type,description,vendor_donor,account_id,fund_id,amount,gift_id,donor_id,source,created_by,created_by_name) SELECT 'ft_'||g.id, g.org_id, g.date, 'income', 'Refund', 'Juno', $2, g.fund_id, g.amount, g.id, g.donor_id, 'import', 'system:test', 'Test' FROM gifts g WHERE g.refund_of=$1`, [w.g, account]);
    holds(w, { Meals: 3600, Music: 2400 }); await agrees(w, "a refund whose own row names another fund", { skip: [] });
  }
  // ── a covered card fee, and a person in the Trash ──
  {
    const w = await world({ Meals: 6180, Music: 4120 });
    await q("UPDATE gifts SET cover_fee_amount = 3 WHERE id=$1", [w.g]);
    await refund(w, 5150); holds(w, { Meals: 3090, Music: 2060 }); await agrees(w, "a gift whose giver covered the card fee, half refunded");
    const del = await api("DELETE", `/donors/${w.d}`, tok), kept = { ...want };
    for (const f of Object.values(w.f)) want[f] = 0;
    const cards = (await get("/finance/funds-detail?basis=calendar")).funds.filter(f => Object.values(w.f).includes(f.id));
    ok("§8 in the Trash, nothing of theirs is on any fund", del.status === 200 && cards.every(f => !f.balanceCents && !(f.received && f.received.cents)), [del.body, cards.map(f => f.balanceCents)]);
    const back = await api("POST", "/trash/people/restore", tok, { ids: [w.d] });
    Object.assign(want, kept); await agrees(w, "…and brought back");
    ok("§8 (the Restore answered)", back.status === 200, back.body);
  }
  // ── Steward moves it, and takes it back ──
  {
    const w = await world({ Meals: 10000 }, { split: false }); await refund(w, 4000);
    for (const [label, before, kept] of [["a gift with a refund", { fund_id: w.f.Meals, fundLines: null }, { Meals: 6000 }], ["a split gift with a refund", { fundLines: parts(w, SIX4) }, { Meals: 3600, Music: 2400 }]]) {
      await edit(w, before); holds(w, kept);
      const r = await api("POST", "/atlas", tok, { text: `Move Juno's $100 gift to the Garden ${w.k} fund`, screen: { page: "profile", donorId: w.d } });
      const f = ((r.body.request || {}).fixes || [])[0] || (r.body.request || {}).fix || {};
      const yes = await api("POST", `/atlas/fixes/${f.id}/approve`, tok, {});
      holds(w, { Garden: 6000 }); await agrees(w, `Steward moves ${label} to Garden`);
      const tot = ((f.card || {}).totals || []).find(t => t.label.startsWith(`Garden ${w.k}`));
      ok("§8 …and the card said what Garden would hold: the gift less its refund", yes.status === 201 && !!tot && /\$60(\.00)?$/.test(tot.after), [yes.status, tot, r.status, JSON.stringify(r.body).slice(0, 300)]);
      const no = await api("POST", `/atlas/fixes/${f.id}/undo`, tok, {});
      holds(w, kept); await agrees(w, "…and its Undo puts both back");
      ok("§8 (the Undo answered)", no.status === 200, no.body);
    }
  }
  // ── a connected company's gift waiting for a fund ──
  {
    const w = await world({ Meals: 10000 }, { split: false }), src = "gs_f227_" + rnd();
    await q("INSERT INTO giving_sources (id,org_id,provider,display_name,status,created_by,created_by_name) VALUES ($1,$2,'donorbox','Box','active','system:test','Test')", [src, ORG]);
    await q("UPDATE gifts SET fund_id=NULL, giving_source_id=$2 WHERE id=$1", [w.g, src]); await q("UPDATE fin_transactions SET fund_id=$2 WHERE gift_id=$1", [w.g, general]);
    await refund(w, 4000);
    const r = await api("POST", `/giving-sources/${src}/fund`, tok, { giftId: w.g, fundId: w.f.Garden });
    holds(w, { Garden: 6000 }); await agrees(w, "a connected company's gift, refunded, then given its fund");
    ok("§8 (the answer was taken)", r.status === 200, r.body);
  }
  // ── an imported gift that isn't on the books yet, its refund already there ──
  for (const [label, body, kept, last] of [["another fund", w => ({ fund_id: w.f.Garden, fundLines: null }), { Garden: 6000 }], ["two funds", w => ({ fundLines: parts(w, SIX4) }), { Meals: 3600, Music: 2400 }], ["no fund", () => ({ fund_id: null, fundLines: null }), {}, true]]) {
    const w = await world({ Meals: 10000 }, { split: false });
    await q("DELETE FROM fin_transactions WHERE gift_id=$1", [w.g]);
    await refund(w, 4000); const e = await edit(w, body(w));
    const p = (await get("/finance/ledger-post")).groups || [], post = await api("POST", "/finance/ledger-post", tok, { groups: p.map(x => ({ key: x.key, rows: x.rows, cents: x.cents })) });
    const at = await q("SELECT t.fund_id, t.amount FROM fin_transactions t JOIN gifts g ON g.id=t.gift_id WHERE g.id=$1 OR g.refund_of=$1 ORDER BY t.amount", [w.g]);
    ok(`§8 a waiting gift, refunded, moved to ${label}, then posted: both are on the books, on one fund`, e.status === 200 && post.status < 300 && at.length === 2 && at[0].fund_id === at[1].fund_id, [e.status, post.status, post.body, at]);
    holds(w, kept); if (last) { ok("§8 …the organization's default fund", at[0] && at[0].fund_id === general, at); await q("DELETE FROM gifts WHERE refund_of=$1", [w.g]); await q("DELETE FROM fin_transactions WHERE gift_id NOT IN (SELECT id FROM gifts) AND org_id=$1", [ORG]); await api("DELETE", `/gifts/${w.g}`, tok); }
    else await agrees(w, `a waiting gift, refunded, moved to ${label}, then posted`);
  }
  // ── last year's gift, refunded this year ──
  {
    const w = await world(SIX4), last = `${YEAR - 1}-12-20`;
    await q("UPDATE gifts SET date=$2 WHERE id=$1", [w.g, last]); await q("UPDATE fin_transactions SET date=$2 WHERE gift_id=$1", [w.g, last]);
    await refund(w, 4000);
    const of = async (from, to) => { const r = await get(`/reports/by-group?groupBy=funds&from=${from}&to=${to}`); return ["Meals", "Music"].map(x => C((r.rows.find(y => y.name === `${x} ${w.k}`) || {}).total)); };
    const a = await of(`${YEAR - 1}-12-20`, `${YEAR - 1}-12-20`), b = await of(`${YEAR}-01-01`, TODAY);
    ok("§8 a refund in the next year comes off both funds in the year it was made", JSON.stringify(a) === "[6000,4000]" && JSON.stringify(b) === "[2600,3500]", { a, b });
    holds(w, { Meals: 3600, Music: 2400 });
    // FIX-243's rule: an answer kept by the build before is never read. That build's key had no version in it.
    const path = `/reports/by-group?groupBy=funds`;
    await q("DELETE FROM org_summary WHERE org_key=$1", [ORG]);
    await get(path);
    const [kept] = await q("SELECT key, body, path FROM org_summary WHERE org_key=$1 AND key LIKE 'report|%' AND path=$2", [ORG, path]);
    ok("§8 a fund report kept by the build before this one is never read: its key has a version", !!kept && !kept.key.startsWith("report|*|"), kept && kept.key);
  }
  // ── the sentence in the window, and the two words on the row ──
  const fs = require("fs"), path = require("path"), src = f => fs.readFileSync(path.join(__dirname, "..", "..", f), "utf8");
  ok("§8 the refund window and the refund's row read those parts", /The refund comes off each of them in the same shares\./.test(src("client/src/components/gifts/RefundDialog.jsx")) && /Comes off/.test(src("client/src/components/profile/GivingTab.jsx")) && !!FC.fundFromGift);
}

module.exports = { fix227Checks };
