// tests/fix11-deposits.test.js — FIX-11 Part 3. THE ONE GUARD THIS BUILD EARNED.
//
//     THE DEPOSITS FILE FOR A MONTH FOOTS TO THE CENT AGAINST GROSS MINUS
//     FEES, AND NO NON-CASH GIFT APPEARS IN IT.
//
// Both halves are the same promise about one number. A deposits file is a
// claim about a bank statement: these lines, added up, are what reached the
// account. If the fees are missing the claim is wrong by the fees; if a stock
// gift is inside a deposit the claim is wrong by the stock, and a bookkeeper
// who imports it has booked money the bank never saw. Either way the error is
// invisible, because the file still looks like a file.
//
// Jonathan's August export had no fee column at all — twenty-six card gifts,
// $11,478 — so its total could never have equalled the bank. It also carried
// stock and in-kind gifts in the same list as cash, and six TOTALS rows inside
// the CSV body, which a QuickBooks import reads as six transactions.
//
// WHAT IS ASSERTED:
//   §1  the file's own Amount column, added up, equals gross minus fees — read
//       out of the bytes that were written, not from the payload that made
//       them, because the bytes are what a bookkeeper imports
//   §2  every fee is a NEGATIVE NUMBER in the file, not a quoted string. The
//       CSV writer's formula guard prefixes a leading "-" in a TEXT cell with
//       an apostrophe, so `'-3.68` went out and QuickBooks reads it as text.
//       This is the assertion that caught it.
//   §3  no non-cash gift is in the deposits file, and all of them are in the
//       non-cash file, with their value
//   §4  no TOTALS row anywhere in either CSV body
//   §5  a cheque's number is stored and exported
//   §6  the three formats are the same money in different columns, and a
//       format Steward does not know is refused BY NAME
//   §7  the refusal fires: a month that does not foot writes no file
//   §8  org A's file holds nothing of org B's
//   §11 the deposits file goes by the day the bank shows, and the non-cash
//       file says what was given (FIX-314)
//
// HOW IT WOULD GO RED: drop the fee from the group (§1); emit amounts as
// strings (§2); stop filtering non-cash out of the grouping (§3); put the
// totals back in the CSV (§4); read the cheque number from notes again (§5);
// fall back to the Steward columns for an unknown format (§6); remove the
// assertion (§7). Each was planted and watched.
//
// Standard scratch stack (tests/README.md).

const bcrypt = require("bcryptjs");
const { BASE, ok, summary, login, api, q, closeDb } = require("./helpers");
const DEP = require("../server/finance/depositsFile");

const A = "org_f11bkA", B = "org_f11bkB";
const PW = bcrypt.hashSync("loadtest1234", 10);
const MONTH = { from: "2026-08-01", to: "2026-08-31" };

async function wipe(orgId) {
  const tables = await q(
    `SELECT table_name FROM information_schema.columns
      WHERE table_schema='public' AND column_name='org_id' ORDER BY table_name`);
  for (const r of tables) await q(`DELETE FROM ${r.table_name} WHERE org_id=$1`, [orgId]).catch(() => {});
  await q(`DELETE FROM orgs WHERE id=$1`, [orgId]).catch(() => {});
}

// A month with every shape in it: card money in two payouts with fees, a
// cheque-and-cash deposit sheet, a cheque with a number and one without, a
// stock gift and an in-kind gift, and two funds.
async function seedOrg(orgId, tag, scale = 1) {
  await wipe(orgId);
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan)
           VALUES ($1,$2,$3,1,'active','team')`, [orgId, "Books " + tag, "books-" + tag]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role)
           VALUES ($1,$2,$3,$4,'Dana Reyes','admin')`, [`u_${orgId}`, orgId, `admin-${tag}@f11bk.local`, PW]);
  await q(`INSERT INTO fin_funds (id,org_id,name,restricted) VALUES ($1,$2,'General Operating',false)`, [`ffg_${orgId}`, orgId]);
  await q(`INSERT INTO fin_funds (id,org_id,name,restricted) VALUES ($1,$2,'Scholarship',true)`, [`ffs_${orgId}`, orgId]);
  await q(`INSERT INTO donors (id,org_id,name,email) VALUES ($1,$2,'Ada Petrossian','ada@f11bk.local')`, [`d_${orgId}`, orgId]);

  const g = async (id, amount, date, type, method, fundId, fee, cheque, depOn, depRef) =>
    q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,payment_method,fund_id,
                          processor_fee_amount,check_number,deposited_on,deposit_ref,notes,
                          created_by,created_by_name)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'u_test','Dana Reyes')`,
      [id, orgId, `d_${orgId}`, amount, date, type, method, fundId, fee, cheque, depOn, depRef,
       type === "stock" ? "40 shares of ACME" : type === "in kind" ? "A donated minibus" : null]);

  const S = scale;
  // payout one: two gifts, two funds, fees
  await g(`g_${orgId}_1`, 100 * S, "2026-08-03", "cash", "Card", `ffg_${orgId}`, 2.50, null, "2026-08-05", `po_${orgId}_1`);
  await g(`g_${orgId}_2`, 250 * S, "2026-08-04", "cash", "Card", `ffs_${orgId}`, 5.80, null, "2026-08-05", `po_${orgId}_1`);
  // payout two: one gift, a fee
  await g(`g_${orgId}_3`, 40 * S, "2026-08-10", "cash", "Card", `ffg_${orgId}`, 1.18, null, "2026-08-12", `po_${orgId}_2`);
  // a deposit sheet: two cheques (one numbered, one not) and cash, no fees
  await g(`g_${orgId}_4`, 500 * S, "2026-08-15", "check", "Check", `ffg_${orgId}`, 0, "1041", "2026-08-15", `sheet:2026-08-15`);
  await g(`g_${orgId}_5`, 75 * S, "2026-08-15", "check", "Check", `ffs_${orgId}`, 0, null, "2026-08-15", `sheet:2026-08-15`);
  await g(`g_${orgId}_6`, 20 * S, "2026-08-15", "cash", "Cash", `ffg_${orgId}`, 0, null, "2026-08-15", `sheet:2026-08-15`);
  // NON-CASH: revenue that never reached a bank, so NO deposit at all
  await g(`g_${orgId}_7`, 800 * S, "2026-08-18", "stock", "Stock", `ffs_${orgId}`, 0, null, null, null);
  await g(`g_${orgId}_8`, 300 * S, "2026-08-20", "in kind", "In kind", `ffg_${orgId}`, 0, null, null, null);
}

const CASH_GROSS = 100 + 250 + 40 + 500 + 75 + 20;       // 985.00
const FEES = 2.50 + 5.80 + 1.18;                          // 9.48
const NET = CASH_GROSS - FEES;                            // 975.52
const NON_CASH = 800 + 300;                               // 1100.00

const csv = async (path, token) => {
  const r = await fetch(BASE + path, { headers: { Authorization: "Bearer " + token } });
  return { status: r.status, text: await r.text(), cd: r.headers.get("content-disposition") };
};
const parse = text => text.trim().split(/\r?\n/).map(l => {
  // enough CSV for a file this suite wrote: quoted cells with escaped quotes
  const out = []; let cur = "", inQ = false;
  for (let i = 0; i < l.length; i++) {
    const c = l[i];
    if (inQ) { if (c === '"' && l[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') inQ = false; else cur += c; }
    else if (c === '"') inQ = true;
    else if (c === ",") { out.push(cur); cur = ""; }
    else cur += c;
  }
  out.push(cur); return out;
});

(async () => {
  console.log("fix11-deposits (FIX-11 Part 3)");
  await seedOrg(A, "a");
  await seedOrg(B, "b", 7);           // org B's numbers are deliberately different
  const tokA = await login("admin-a@f11bk.local");
  const tokB = await login("admin-b@f11bk.local");
  ok("fixture logins minted", !!tokA && !!tokB);
  if (!tokA) return summary();

  // ── §1 · THE FILE'S OWN COLUMN FOOTS TO GROSS MINUS FEES ────────────────
  const dep = await csv(`/reports/deposits?from=${MONTH.from}&to=${MONTH.to}&format=csv`, tokA);
  ok("§1 the deposits file was written", dep.status === 200 && /attachment/.test(dep.cd || ""), { status: dep.status });
  const depRows = parse(dep.text);
  const head = depRows[0];
  const amountCol = head.findIndex(h => /^Amount$/i.test(h));
  ok("§1 …with an Amount column", amountCol >= 0, { head });
  // Steward's own flavour writes a per-deposit total line as well as the
  // lines, so the footing is checked on the vendor file, which is one row per
  // line and nothing else — the shape a bookkeeper actually imports.
  const qb = await csv(`/reports/deposits?from=${MONTH.from}&to=${MONTH.to}&format=csv&flavour=quickbooks`, tokA);
  const qbRows = parse(qb.text);
  const qbAmt = qbRows[0].findIndex(h => /^Amount$/i.test(h));
  const sumCents = qbRows.slice(1).reduce((s, r) => s + Math.round(parseFloat(r[qbAmt]) * 100), 0);
  ok("§1 every line in the QuickBooks deposits file, added up, IS the net that reached the bank",
    sumCents === Math.round(NET * 100), { sumCents, expected: Math.round(NET * 100), rows: qbRows.length - 1 });

  // ── §2 · A FEE IS A NEGATIVE NUMBER, NOT A QUOTED STRING ────────────────
  const feeLines = qbRows.slice(1).filter(r => /Processing fees/i.test(r.join(" ")));
  ok("§2 the file carries a fee line per payout", feeLines.length === 2, { feeLines: feeLines.length });
  ok("§2 …each one negative", feeLines.every(r => parseFloat(r[qbAmt]) < 0),
    { amounts: feeLines.map(r => r[qbAmt]) });
  ok("§2 …and a NUMBER, not a string the formula guard quoted",
    feeLines.every(r => /^-\d+\.\d\d$/.test(r[qbAmt])) && !/'-/.test(qb.text),
    { amounts: feeLines.map(r => r[qbAmt]), hasApostrophe: /'-/.test(qb.text) });
  const feeTotal = feeLines.reduce((s, r) => s + Math.round(parseFloat(r[qbAmt]) * 100), 0);
  ok("§2 …adding up to exactly the fees that were charged", feeTotal === -Math.round(FEES * 100),
    { feeTotal, expected: -Math.round(FEES * 100) });

  // ── §3 · NO NON-CASH GIFT IS IN A DEPOSIT ───────────────────────────────
  ok("§3 the deposits file mentions no stock and no in-kind gift",
    !/stock/i.test(qb.text) && !/in kind/i.test(qb.text) && !/minibus/i.test(qb.text) && !/ACME/i.test(qb.text),
    { stock: /stock/i.test(qb.text), inKind: /in kind/i.test(qb.text) });
  const nc = await csv(`/reports/non-cash?from=${MONTH.from}&to=${MONTH.to}&format=csv`, tokA);
  const ncRows = parse(nc.text);
  ok("§3 …and BOTH of them are in the non-cash file", ncRows.length === 3, { rows: ncRows.length - 1 });
  const ncValue = ncRows[0].findIndex(h => /^Value$/i.test(h));
  const ncSum = ncRows.slice(1).reduce((s, r) => s + Math.round(parseFloat(r[ncValue]) * 100), 0);
  ok("§3 …at their full value, and that value is NOT in the deposits file",
    ncSum === Math.round(NON_CASH * 100) && sumCents !== Math.round((NET + NON_CASH) * 100),
    { ncSum, expected: Math.round(NON_CASH * 100) });
  ok("§3 …with a description of what was given",
    /ACME/.test(nc.text) && /minibus/i.test(nc.text), { sample: nc.text.slice(0, 200) });

  // ── §4 · NO TOTALS ROWS IN EITHER CSV BODY ──────────────────────────────
  const detail = await csv(`/reports/bookkeeper?from=${MONTH.from}&to=${MONTH.to}&format=csv`, tokA);
  const detailRows = parse(detail.text);
  // EIGHT gifts: six cash and both non-cash ones. The gift-detail file is the
  // full record of what was received, which is why it keeps the non-cash gifts
  // and marks them; it is the DEPOSITS file they must stay out of.
  ok("§4 the gift-detail CSV has one header row and then only gifts",
    detailRows.length === 9 && !detailRows.some(r => /^TOTAL/i.test(r[0] || "")),
    { rows: detailRows.length - 1, firstCells: detailRows.map(r => r[0]).slice(0, 10) });
  const cashCol = detailRows[0].findIndex(h => /Cash or non-cash/i.test(h));
  ok("§4 …and it marks which of them are non-cash",
    detailRows.slice(1).filter(r => r[cashCol] === "Non-cash").length === 2,
    { marks: detailRows.slice(1).map(r => r[cashCol]) });
  ok("§4 …and no TOTALS BY FUND section inside it",
    !/TOTALS BY FUND/i.test(detail.text));
  ok("§4 the deposits CSV has none either",
    !qbRows.some(r => /^TOTAL/i.test(r[0] || "")) && !/TOTALS BY FUND/i.test(qb.text));
  // The totals are not lost: they are on the payload the screen shows.
  const payload = await api("GET", `/reports/bookkeeper?from=${MONTH.from}&to=${MONTH.to}`, tokA);
  ok("§4 …because the totals are on the payload instead",
    payload.body.total === CASH_GROSS.toFixed(2) + ""
      || Math.round(payload.body.totalCents) === Math.round((CASH_GROSS + NON_CASH) * 100),
    { total: payload.body.total, totalCents: payload.body.totalCents });

  // ── §5 · THE CHEQUE NUMBER IS A FIELD ───────────────────────────────────
  const chkCol = detailRows[0].findIndex(h => /^Check number$/i.test(h));
  ok("§5 the gift-detail file has a Check number column", chkCol >= 0, { head: detailRows[0] });
  const numbered = detailRows.slice(1).filter(r => String(r[chkCol] || "").trim());
  ok("§5 …carrying the number that was recorded", numbered.length === 1 && numbered[0][chkCol] === "1041",
    { numbered: numbered.map(r => r[chkCol]) });
  ok("§5 …and the screen flags the cheque that has none",
    (payload.body.issues || []).some(i => i.key === "no_check_number" && i.count === 1),
    { issues: (payload.body.issues || []).map(i => i.key + ":" + i.count) });

  // ── §6 · ONE SET OF MONEY, THREE COLUMN SETS ────────────────────────────
  const xero = await csv(`/reports/deposits?from=${MONTH.from}&to=${MONTH.to}&format=csv&flavour=xero`, tokA);
  const xRows = parse(xero.text);
  const xAmt = xRows[0].findIndex(h => /Amount/i.test(h));
  const xSum = xRows.slice(1).reduce((s, r) => s + Math.round(parseFloat(r[xAmt]) * 100), 0);
  ok("§6 the Xero file is the same money in different columns", xSum === sumCents,
    { xSum, qbSum: sumCents, xeroHead: xRows[0] });
  ok("§6 …and the two files have different headings", xRows[0].join(",") !== qbRows[0].join(","));
  const bad = await csv(`/reports/deposits?from=${MONTH.from}&to=${MONTH.to}&format=csv&flavour=sage`, tokA);
  ok("§6 a format Steward does not know is refused by name, not silently swapped",
    bad.status === 400 && /sage/i.test(bad.text), { status: bad.status, body: bad.text.slice(0, 160) });

  // ── §7 · THE REFUSAL FIRES ──────────────────────────────────────────────
  // Proven on the pure layer, because the live schema cannot produce the
  // defect: NUMERIC(12,2) makes the row sum and the database sum agree by
  // construction, so a guard driven only through the app could never be shown
  // to work. Same reasoning as bookkeeper.js.
  const built = DEP.depositGroups([
    { cents: 10000, feeCents: 300, type: "cash", fund: "General", depositedOn: "2026-08-05", depositRef: "po_1" },
  ]);
  ok("§7 a correct month refuses nothing", DEP.depositsRefusals(built, 10000, 0).length === 0);
  ok("§7 a gross that disagrees is refused", DEP.depositsRefusals(built, 10001, 0).length === 1,
    { refusals: DEP.depositsRefusals(built, 10001, 0) });
  const torn = { ...built, groups: built.groups.map(g => ({ ...g, netCents: g.netCents + 1 })) };
  ok("§7 a net that is not gross minus fees is refused",
    DEP.depositsRefusals(torn, 10000, 0).some(r => /net/i.test(r)), { refusals: DEP.depositsRefusals(torn, 10000, 0) });
  const lost = { ...built, groups: built.groups.map(g => ({ ...g, lines: [{ fund: "General", cents: 9900 }] })) };
  ok("§7 a fund line that lost a gift is refused",
    DEP.depositsRefusals(lost, 10000, 0).some(r => /fund lines/i.test(r)), { refusals: DEP.depositsRefusals(lost, 10000, 0) });
  ok("§7 …and the refusal says nothing is wrong with the gifts",
    /nothing is wrong with your gifts/i.test(String(DEP.depositsRefusalMessage(DEP.depositsRefusals(torn, 10000, 0)))));

  // ── §9 · A DAY OF UNMATCHED GIFTS IS NOT A DEPOSIT (FIX-60) ─────────────
  // Month close read "4 deposits, $26,777.61 gross" when nothing had been
  // deposited: the gifts no payout or sheet holds are grouped by the day they
  // were recorded, and the sentence called each day a deposit.
  // HOW IT GOES RED: on main (2b4951a) both halves say "deposits".
  const days = DEP.depositGroups([
    { cents: 10000, type: "cash", fund: "General", date: "2026-08-03" },
    { cents: 2500, type: "cash", fund: "General", date: "2026-08-04" },
    { cents: 4000, feeCents: 120, type: "cash", fund: "General", depositedOn: "2026-08-06", depositRef: "po_9" },
  ]);
  const said = DEP.depositsSentence(days);
  ok("§9 unmatched day-groups are days of gifts not yet on a deposit, and only matched groups are deposits",
    /^One deposit, \$40\.00 gross less \$1\.20 in fees, \$38\.80 to the bank\./.test(said)
    && /Two days of gifts not yet on a deposit, \$125\.00\./.test(said) && !/\bdeposits\b/.test(said), said);
  const onlyDays = DEP.depositsSentence(DEP.depositGroups([{ cents: 100, type: "cash", fund: "G", date: "2026-08-03" }]));
  ok("§9 …and a month with nothing deposited never says deposit as a count", !/\b(?:\d+|one|two|three) deposits?\b/i.test(onlyDays), onlyDays);
  const live = await api("GET", `/reports/deposits?from=${MONTH.from}&to=${MONTH.to}`, tokA);
  const lg = (live.body && live.body.groups) || [];
  ok("§9 …and the payload counts deposits and undeposited days apart",
    live.body && live.body.depositCount === lg.filter(g => g.matched).length && live.body.undepositedDays === lg.filter(g => !g.matched).length,
    live.body && { depositCount: live.body.depositCount, undepositedDays: live.body.undepositedDays, groups: lg.length });

  // ── §10 · THE DEPOSIT SHEET CATCHES A GIFT ALREADY ON FILE (SAFE-4 item 4) ──
  // The two fleet shapes. Wave 21: a line matching a posted gift exactly (donor, amount, date) parsed as a
  // brand-new gift. Wave 22: the name typed without the record's "The" / ", Inc." was offered as a new person.
  // Planted defect: today's silent second gift (no knownAs/onFile in planDeposit) turns every assertion red.
  {
    const ON = "2026-11-25";
    await q(`INSERT INTO donors (id,org_id,name) VALUES ($1,$2,'Wrenfield Boatworks'), ($3,$2,'The Harlow Family Foundation, Inc.')`, [`dw_${A}`, A, `dh_${A}`]);
    await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,payment_method,fund_id,created_by,created_by_name)
             VALUES ($1,$2,$3,1000,$4,'cash','Check',$5,'u_test','Dana Reyes'), ($6,$2,$7,500,$4,'cash','Check',$5,'u_test','Dana Reyes')`,
      [`gw_${A}`, A, `dw_${A}`, ON, `ffg_${A}`, `gh_${A}`, `dh_${A}`]);
    const paste = "Wrenfield Boatworks\t1000\tGeneral Operating\nHarlow Family Foundation\t500\tGeneral Operating\nHarlow Family Foundation\t500\tGeneral Operating\nWrenfield Boatworks LLC\t250\tGeneral Operating";
    const plan = (await api("POST", "/deposits/plan", tokA, { paste, depositDate: ON, slipTotal: "2250" })).body || {};
    const L = n => (plan.lines || []).find(l => l.line === n) || {};
    ok("§10 a line matching a gift on file exactly is on file, in the fleet's words",
      L(1).state === "on_file" && L(1).needs === "Already on file: $1,000 from Wrenfield Boatworks, Nov 25", L(1));
    ok("§10 …the name without the record's 'The' and ', Inc.' is that person, never a new one",
      (plan.lines || []).every(l => l.state !== "placed_new_donor") && L(2).donorId === `dh_${A}` && L(4).donorId === `dw_${A}`, plan.lines);
    ok("§10 …twins are counted: one gift on file answers for one of the two $500 lines",
      L(2).state === "on_file" && L(3).state === "placed" && L(3).donorId === `dh_${A}`, [L(2), L(3)]);
    ok("§10 …on-file lines count toward the slip, so it foots and can be recorded",
      plan.totals && plan.totals.onFileCents === 150000 && plan.totals.giftCents === 75000 && plan.canCommit === true, plan.totals);
    const gw = async () => (await q(`SELECT COUNT(*)::int AS n FROM gifts WHERE org_id=$1 AND donor_id=$2 AND date=$3`, [A, `dw_${A}`, ON]))[0].n;
    const gh = async () => (await q(`SELECT COUNT(*)::int AS n FROM gifts WHERE org_id=$1 AND donor_id=$2 AND date=$3`, [A, `dh_${A}`, ON]))[0].n;
    const nd = async () => (await q(`SELECT COUNT(*)::int AS n FROM donors WHERE org_id=$1 AND (name ILIKE '%wrenfield%' OR name ILIKE '%harlow%')`, [A]))[0].n;
    const c1 = await api("POST", "/deposits/commit", tokA, { paste, depositDate: ON, slipTotal: "2250" });
    ok("§10 the commit leaves the on-file lines out and writes the rest, with no new person",
      c1.status === 201 && c1.body.gifts === 2 && c1.body.onFile === 2 && (await gw()) === 2 && (await gh()) === 2 && (await nd()) === 2, { c1: c1.body, gw: await gw(), gh: await gh() });
    const again = (await api("POST", "/deposits/plan", tokA, { paste: "Wrenfield Boatworks\t1000\tGeneral Operating", depositDate: ON, slipTotal: "1000",
      resolutions: { 1: { recordAnyway: true } } })).body || {};
    ok("§10 'Record it anyway' places the line again", again.lines && again.lines[0].state === "placed" && again.lines[0].recordAnyway === true, again.lines);
  }

  // ── §11 · THE FILE GOES BY THE DAY THE BANK SHOWS (FIX-314 items 1 and 2) ──
  // On main 3d707bf4 one $1,000.00 deposit is $200.00 in October's file and $800.00 in November's, a slip's gifts are two
  // deposits by their own days, and the non-cash file prints "came by Tuesday" for a boat. Plant the gift's own date back in
  // (reportGiftWhere ignoring p.bankDays) and every line here but the controls goes red.
  {
    const is = (name, got, want) => ok(name, JSON.stringify(got) === JSON.stringify(want), { got, want });
    const gift = (id, amount, date, x = {}) => { const row = { id: `g_${A}_${id}`, org_id: A, donor_id: `d_${A}`, amount, date, type: "cash", payment_method: "Check", fund_id: `ffg_${A}`, created_by: "u_test", ...x }, k = Object.keys(row);
      return q(`INSERT INTO gifts (${k.join(",")}) VALUES (${k.map((_, i) => "$" + (i + 1)).join(",")})`, Object.values(row)); };
    const file = async (from, to) => (await api("GET", `/reports/deposits?from=${from}&to=${to}`, tokA)).body, lines = f => f.groups.map(x => [x.depositedOn, x.matched, x.grossCents, x.giftCount]);
    const cross = f => (f.crossing || []).map(c => [c.cents, c.text, c.gifts.map(x => x.giftId.replace(`g_${A}_`, ""))]);
    const big = { deposited_on: "2025-11-03", deposit_ref: "Deposit of $1,000.00 on Nov 3, 2025" };
    await gift("o1", 200, "2025-10-30", big); await gift("o2", 800, "2025-11-01", big);
    await gift("o3", 75, "2025-11-29", { deposited_on: "2025-12-02" });
    await gift("o4", 60, "2025-11-28");                                                            // on no deposit: its own day
    await gift("o5", 40, "2026-02-10", { deposited_on: "2026-02-11" });                             // a month nothing crosses
    // Two slips: one whose day a person typed, and one from before Steward kept it, which has the day it was saved (New York's).
    await q(`INSERT INTO imports (id,org_id,name,shape,started_at,committed_at,summary_json) VALUES ($1,$3,'Nov 20 slip','deposit','2025-11-25T15:00:00Z','2025-11-25T15:00:00Z','{"depositDate":"2025-11-20"}'), ($2,$3,'Old slip','deposit','2025-12-01T03:00:00Z','2025-12-01T03:00:00Z','{}')`, [`imp_${A}_1`, `imp_${A}_2`, A]);
    await gift("s1", 100, "2025-11-18", { import_id: `imp_${A}_1` }); await gift("s2", 50, "2025-11-19", { import_id: `imp_${A}_1` });
    await gift("s3", 30, "2025-11-21", { import_id: `imp_${A}_2` });
    const thing = (id, amount, x) => gift(id, amount, "2025-11-05", { payment_method: "In kind", type: "in kind", ...x });
    await thing("n1", 3000, { property_description: "A 2014 pontoon boat", notes: "came by Tuesday" });
    await thing("n2", 120, { property_description: "Six folding tables" }); await thing("n3", 15, { notes: "A box of oranges" });
    await thing("n4", 5000, { type: "stock", stock_shares: 40, stock_ticker: "ACME", deposited_on: "2025-12-09" });
    const zone = (await q("SELECT COALESCE(timezone,'America/New_York') AS z FROM orgs WHERE id=$1", [A]))[0].z;
    const oct = await file("2025-10-01", "2025-10-31"), nov = await file("2025-11-01", "2025-11-30"), dec = await file("2025-12-01", "2025-12-31"), feb = await file("2026-02-01", "2026-02-28");
    is("§11 a $1,000.00 deposit is one line in November, and no part of it is in October", [lines(oct), lines(nov)[0]], [[], ["2025-11-03", true, 100000, 2]]);
    ok("§11 …and October says what it means", oct.sentence === "Nothing reached the bank in this month." && oct.balanced === true, oct.sentence);
    is("§11 a slip is one deposit, on the day it says it was deposited, or the day it was saved where it doesn't say", lines(nov).slice(1), [["2025-11-20", true, 15000, 2], ["2025-11-28", false, 6000, 1], ["2025-11-30", true, 3000, 1]]);
    is("§11 why it isn't the gift file's total is said in dollars, and each amount has its gifts", [cross(oct), cross(nov), cross(dec)],
      [[[20000, "given in October reached the bank later", ["o1"]]],
        [[20000, "of these gifts is dated before November", ["o1"]], [7500, "given in November reached the bank later", ["o3"]]],
        [[7500, "of these gifts is dated before December", ["o3"]]]]);
    is("§11 control: a month nothing crosses has its one deposit and no such sentence", [lines(feb), cross(feb)], [[["2026-02-11", true, 4000, 1]], []]);
    // The two files of every month differ by exactly what the sentence says.
    const off = [], held = {};
    for (let m = 0; m < 14; m++) {
      const [y, mo] = [2025 + Math.floor((8 + m) / 12), (8 + m) % 12 + 1], from = `${y}-${String(mo).padStart(2, "0")}-01`, to = `${from.slice(0, 8)}${new Date(Date.UTC(y, mo, 0)).getUTCDate()}`;
      const f = await file(from, to), books = (await api("GET", `/reports/bookkeeper?from=${from}&to=${to}`, tokA)).body, by = k => ((f.crossing || []).find(c => c.key === k) || { cents: 0 }).cents;
      if (!f.balanced || f.grossCents + f.nonCashCents !== books.totalCents + by("dated_before") + by("dated_after") - by("banked_later") - by("banked_earlier")) off.push([from, f.grossCents + f.nonCashCents, books.totalCents, cross(f)]);
      for (const g of f.groups) { held.cents = (held.cents || 0) + g.grossCents; held.gifts = (held.gifts || 0) + g.giftCount; }
    }
    const [truth] = await q(`SELECT SUM(ROUND(amount*100))::int AS cents, COUNT(*)::int AS gifts FROM gifts WHERE org_id=$1 AND LOWER(type) NOT IN ('stock','in kind') AND date >= '2025-09-01' AND date < '2026-11-01'`, [A]);
    is("§11 each month's two files differ by exactly the amounts in the sentence", off, []);
    is("§11 fourteen months of files hold every cash gift once: none left out, none twice", held, { cents: truth.cents, gifts: truth.gifts });
    const books = await csv(`/reports/bookkeeper?from=2025-10-01&to=2025-10-31&format=csv`, tokA);
    ok("§11 control: the gift file goes by the gift's own date, so October's still has the $200.00", parse(books.text).length === 2 && /2025-10-30/.test(books.text) && /200\.00/.test(books.text), books.text);
    const words = parse((await csv(`/reports/non-cash?from=2025-11-01&to=2025-11-30&format=csv`, tokA)).text), at = words[0].indexOf("Description");
    is("§11 the non-cash file says what was given: the words on the receipt, else the notes, else the shares", words.slice(1).map(r => r[at]).sort(), ["40 shares of ACME", "A 2014 pontoon boat", "A box of oranges", "Six folding tables"]);
    ok("§11 (the slip with no day of its own was saved Nov 30, 10 PM in New York)", zone === "America/New_York", zone);
  }

  // ── §8 · ONE ORG'S BOOKS ────────────────────────────────────────────────
  const bDep = await csv(`/reports/deposits?from=${MONTH.from}&to=${MONTH.to}&format=csv&flavour=quickbooks`, tokB);
  const bSum = parse(bDep.text).slice(1).reduce((s, r) => s + Math.round(parseFloat(r[qbAmt]) * 100), 0);
  ok("§8 org B's file is org B's money", bSum === Math.round((CASH_GROSS * 7 - FEES) * 100),
    { bSum, expected: Math.round((CASH_GROSS * 7 - FEES) * 100) });
  ok("§8 …and org A's file contains none of org B's references",
    !qb.text.includes(`po_${B}_1`) && !qb.text.includes(`sheet:2026-08-15,${B}`),
    { leak: qb.text.includes(`po_${B}_1`) });
  ok("§8 …and nothing of org B's is in org A's gift detail",
    !detail.text.includes(`g_${B}_1`), { leak: detail.text.includes(`g_${B}_1`) });

  await wipe(A); await wipe(B);
  await closeDb();
  summary();
})().catch(async e => {
  console.error(e);
  try { await closeDb(); } catch { /* already closed */ }
  process.exit(1);
});
