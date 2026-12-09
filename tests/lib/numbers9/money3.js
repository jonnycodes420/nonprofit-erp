// tests/lib/numbers9/money3.js · MONEY-3 item 3. EVERY NETTED FIGURE IS THE SAME FIGURE.
//
// Fleet (8 to 9 Dec), verbatim:
//   "Acknowledgments header total is gross ($27,105.70) while every draft row nets."
//   "Reports Ask lifetime $180,890.70 vs every screen and the main Atlas thread at $180,841.70."
//   "Profile 'Gifts through Stripe' figure gross ($25) beside the same profile's net header."
//   "Type 'Cash' but Method 'Card'" (W76).
// Fixture (all made up): Ottoline Marchbank gives $30 by check, $12 refunded (the W122 shape), and waits to be
// thanked; Peregrine Ashby gives $25 through Stripe (a card gift, its row as the webhook writes it) and a $5 card refund
// is written as Stripe's refund is (its own row: no Stripe payment id, no giving page); Lettice Gorringe gives $100 that
// is refunded in full.
//   M1 Acknowledgments' backlog, the thank-you card's backlog and Home's figure read Ottoline's gift at $18, as her
//      draft does; the backlog's dollars are the sum of its rows.
//   M2 Ask's total of gifts (askQuery, the Reports Ask box) is the org's net, the same as Fundraising's money total.
//   M3 the profile rail's "Gifts through Stripe" is $20, the same as the profile's Lifetime, and says 1 gift.
//   M4 a gift paid by card with the default type is stored "card"; a check stays "check", cash paid in cash stays "cash".
// RED ON MAIN (run against origin/main 34a6d949): M1 the backlog reads $30 beside the draft's $18; M2 Ask's total
// leaves the $12 and $5 partial refunds in; M3 Stripe reads $25 beside Lifetime $20; M4 the card gift is "cash".
"use strict";
const cents = v => Math.round(Number(v || 0) * 100);

async function check({ tok, ORG, run, today, api, q, ok, person, give }) {
  console.log("\nM MONEY-3 item 3: one net figure on every surface, and a card gift typed card");

  // ── M1 the thank-you backlog nets, like its draft ──
  const otto = await person("Ottoline Marchbank");
  const g30 = await give(otto, { amount: 30, date: today });
  const rf = await api("POST", `/gifts/${g30}/refund`, tok, { amount: 12, date: today, reason: "Gave too much" });
  ok("M1 fixture: the $12 refund on the $30 gift is recorded", rf.status === 200 || rf.status === 201, { status: rf.status, body: rf.body });
  const ty = (await api("GET", "/thank-yous", tok)).body || {};
  const draft = (ty.drafts || []).find(d => d.donorId === otto);
  const dash = (await api("GET", "/dashboards/people", tok)).body || {};
  const m = (dash.metrics || []).find(x => x.key === "giftsNotYetThanked") || {};
  const since = m.source && m.source.params && m.source.params.since;
  const home = since ? (await api("GET", `/figures/unthanked/rows?since=${since}&pageSize=500`, tok)).body || {} : {};
  const homeRow = (home.rows || []).find(r => r.id === g30) || {};
  const ack = (await api("GET", "/acknowledgments/backlog", tok)).body || {};
  const ackRow = (ack.gifts || []).find(g => g.id === g30) || {};
  ok("M1 Ottoline's draft thanks for $18 (MONEY-2's net)", draft && cents(draft.amount) === 1800, draft && draft.amount);
  ok("M1 Home's waiting-to-be-thanked row for her gift reads $18, the draft's figure", cents(homeRow.amount) === 1800, homeRow);
  ok("M1 Acknowledgments' backlog row reads $18 too", cents(ackRow.amount) === 1800, ackRow);
  const bl = ty.backlog || {};
  const rowsCents = (home.rows || []).reduce((s, r) => s + cents(r.amount), 0);
  ok("M1 the backlog's dollars (the header sentence's figure) are the sum of its net rows", bl.cents === rowsCents && rowsCents > 0, { header: bl.cents, rows: rowsCents });
  const usd = c => "$" + (c / 100).toLocaleString("en-US", { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 });
  ok("M1 the header sentence says that net figure", String(bl.sentence || "").includes(`(${usd(rowsCents)})`), { sentence: bl.sentence, net: usd(rowsCents) });

  // ── M3 fixture: a Stripe gift and its card refund, as the webhook writes them ──
  const pere = await person("Peregrine Ashby");
  const gS = `g_m3s_${run}`;
  await q(`INSERT INTO gifts (id, org_id, donor_id, amount, date, type, payment_method, stripe_payment_id, created_by, created_by_name)
           VALUES ($1,$2,$3,25,$4,'card','Card',$5,'system:test','money3 fixture')`, [gS, ORG, pere, today, `pi_m3_${run}`]);
  await q(`INSERT INTO gifts (id, org_id, donor_id, amount, date, type, payment_method, refund_of, refund_reason, created_by, created_by_name)
           VALUES ($1,$2,$3,-5,$4,'refund','Card',$5,'requested_by_customer','system:test','money3 fixture')`, [`g_m3r_${run}`, ORG, pere, today, gS]);
  const lett = await person("Lettice Gorringe");
  const g100 = await give(lett, { amount: 100, date: today });
  const rf2 = await api("POST", `/gifts/${g100}/refund`, tok, { amount: 100, date: today, reason: "Not ours" });
  ok("M fixture: Lettice's $100 is refunded in full", rf2.status === 200 || rf2.status === 201, { status: rf2.status, body: rf2.body });
  await q(require("../../../server/donors/donorSummary").DONOR_SUMMARY_UPDATE(""), [ORG]);   // every stored total moves with the rows written straight to the table here and in §6

  // ── M2 Ask's total of gifts is the org's net ──
  const AQ = require("../../../server/ai/askQuery");
  const v = AQ.validateQuery({ entity: "gifts", measure: { fn: "sum", field: "amount" } });
  const ask = v.ok ? await AQ.runQuery(ORG, v.plan, today) : { value: null };
  const [{ c: net }] = await q(`SELECT COALESCE(SUM(ROUND(g.amount * 100)) FILTER (WHERE ${require("../../../shared/numbers/money").MONEY("g")}), 0)::bigint AS c
                                  FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id WHERE g.org_id = $1 AND d.deleted_at IS NULL`, [ORG]);
  const [{ c: stored }] = await q(`SELECT COALESCE(SUM(ROUND(total_giving * 100)), 0)::bigint AS c FROM donors WHERE org_id = $1 AND deleted_at IS NULL`, [ORG]);
  ok("M2 Ask's total of every gift is the net every screen shows (the partial refunds come off; a gift refunded in full adds nothing)",
    cents(ask.value) === Number(net) && Number(net) === Number(stored), { ask: ask.value, net: Number(net), storedLifetimes: Number(stored) });
  const opened = v.ok ? await AQ.figureRows(ORG, v.plan, null).catch(e => ({ error: e.message })) : null;
  const askRows = Array.isArray(opened) ? opened : (opened && opened.rows) || [];
  ok("M2 Ask's rows for that total foot to it", askRows.length > 0 && askRows.reduce((s, r) => s + cents(r.amount), 0) === cents(ask.value),
    { rows: askRows.length, error: opened && opened.error });

  // ── M3 the rail's Gifts through Stripe = the profile's Lifetime ──
  const rail = (await api("GET", `/donors/${pere}/rail`, tok)).body || {};
  const stripe = (rail.connected || []).find(c => c.provider === "stripe") || {};
  const prof = (await api("GET", `/donors/${pere}`, tok)).body || {};
  const life = cents(((prof.figures || {}).lifetime || {}).value);
  ok("M3 Gifts through Stripe is $20, the $25 card gift less its $5 card refund", cents(stripe.total) === 2000, stripe);
  ok("M3 ... the same as the profile's Lifetime beside it", life === 2000 && cents(stripe.total) === life, { stripe: stripe.total, lifetime: life });
  ok("M3 ... and it says 1 gift (a refund row is not a gift)", stripe.count === 1, stripe.count);
  const open = stripe.source ? (await api("GET", `/figures/${stripe.source.key}/rows?${new URLSearchParams(stripe.source.params)}`, tok)).body || {} : {};
  ok("M3 the figure opens the gift and its refund, footing to $20", (open.rows || []).length === 2 && (open.rows || []).reduce((s, r) => s + cents(r.amount), 0) === 2000,
    (open.rows || []).map(r => r.amount));

  // ── M4 a card gift is typed card ──
  const tib = await person("Tiberius Wrenfield");
  const card = await api("POST", `/donors/${tib}/gifts`, tok, { amount: 40, date: today, type: "cash", paymentMethod: "Card" });
  const chq = await api("POST", `/donors/${tib}/gifts`, tok, { amount: 41, date: today, type: "check", paymentMethod: "Check" });
  const csh = await api("POST", `/donors/${tib}/gifts`, tok, { amount: 42, date: today, type: "cash", paymentMethod: "Cash" });
  const id = r => r.body && (r.body.gift ? r.body.gift.id : r.body.id);
  const types = Object.fromEntries((await q(`SELECT id, type FROM gifts WHERE org_id = $1 AND id = ANY($2::text[])`, [ORG, [id(card), id(chq), id(csh)]])).map(r => [r.id, r.type]));
  ok("M4 a gift paid by card, sent with the default type, is stored \"card\" (never Type Cash beside Method Card)", types[id(card)] === "card", types);
  ok("M4 a check stays \"check\" and cash paid in cash stays \"cash\"", types[id(chq)] === "check" && types[id(csh)] === "cash", types);
}

module.exports = { check };
