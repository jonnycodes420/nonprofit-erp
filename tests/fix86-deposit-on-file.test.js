// tests/fix86-deposit-on-file.test.js · FIX-86 item 5. A GIFT ALREADY ON FILE GOES ON A DEPOSIT.
//
// The one new test, and what it protects is money. A deposit made from gifts on file equals their total to the cent, each gift is on one deposit only, and
// Undo puts every one back. The fleet (23 Dec): a $150 check sat under "Not yet on a deposit", the deposit window had no
// way to choose it, the slip reader recognised it, wrote 0 gifts and recorded a $0.00 deposit with the check still off it.
//
// Every total is added up from the gift rows here, never read from the route that wrote it.
// FIX-270 adds what a deposit's gifts start, pay and renew (lib/fix270Checks.js).
// FIX-255 adds the slip saved whole or not at all, and pressed again (lib/fix255Checks.js, which says how it was seen red).
// Red on main: there is no list to tick, the slip leaves the check off its deposit, and a $0.00 deposit is recorded.
"use strict";
const { api, q, ok } = require("./helpers");
const { freshOrg, person, give, run, cents } = require("./fleet/lib/org");
const { dayOffset } = require("./clock");

const ORG = "org_fleet_fix86dep", OTHER = "org_fleet_fix86oth";
run(async () => {
  const tok = await freshOrg(ORG, "FIX-86 deposits (test)"), tok2 = await freshOrg(OTHER, "FIX-86 other (test)");
  const today = dayOffset(0), given = dayOffset(-6);
  await q(`INSERT INTO fin_funds (id,org_id,name,restricted) VALUES ('ff_fix86',$1,'General Operating',false) ON CONFLICT DO NOTHING`, [ORG]).catch(() => {});
  const who = {}, ids = {};
  for (const [k, name, amount, method] of [["a", "Odalys Fenwick", 150.25, "Check"], ["b", "Tobias Renn", 40.1, "Cash"], ["c", "Marisol Quade", 99.99, "Check"], ["card", "Ingram Voss", 75, "Credit card"]]) {
    who[k] = await person(tok, name);
    ids[k] = await give(tok, who[k], { amount, date: given, paymentMethod: method });
  }
  const gift = async id => (await q(`SELECT id, amount, deposited_on, deposit_ref, import_id FROM gifts WHERE id=$1`, [id]))[0];
  const sum = async list => (await q(`SELECT COALESCE(SUM(ROUND(amount*100)),0)::int AS c FROM gifts WHERE id = ANY($1)`, [list]))[0].c;
  const count = async () => (await q(`SELECT COUNT(*)::int AS n FROM gifts WHERE org_id=$1`, [ORG]))[0].n;
  const open = async t => ((await api("GET", "/finance/deposits/open", t || tok)).body || {}).gifts || [];
  const list = async () => ((await api("GET", "/finance/deposits", tok)).body || {}).deposits || [];
  const same = (x, y) => JSON.stringify([...x].sort()) === JSON.stringify([...y].sort());
  const before = JSON.stringify(await Promise.all(["a", "b", "c", "card"].map(k => gift(ids[k]))));

  // 1 · the gifts to tick
  const first = await open();
  ok("the window lists the check, the cash and the check not yet on a deposit, and not the card gift", same(first.map(g => g.id), [ids.a, ids.b, ids.c]), first);
  ok("another organization sees none of them", (await open(tok2)).length === 0);

  // 2 · the deposit is their total, to the cent
  const two = [ids.a, ids.b], dep = await api("POST", "/finance/deposits/record", tok, { giftIds: two, cents: 19035, depositedOn: today });
  const row = (await list()).find(d => dep.body && d.id === dep.body.batchId) || {};
  ok("a deposit of the two ticked gifts is their total to the cent, in the answer and on the list", dep.status === 201 && dep.body.cents === await sum(two) && row.cents === await sum(two) && row.gifts === 2, { dep: dep.body, row });
  ok("a total that isn't theirs is refused, and nothing is recorded", (await api("POST", "/finance/deposits/record", tok, { giftIds: [ids.c], cents: 10000, depositedOn: today })).status === 400 && !(await gift(ids.c)).deposited_on);
  ok("a $0.00 deposit is refused", (await api("POST", "/finance/deposits/record", tok, { giftIds: [], cents: 0, depositedOn: today })).status === 400);

  // 3 · one deposit only
  const again = await api("POST", "/finance/deposits/record", tok, { giftIds: [ids.a, ids.c], cents: 25024, depositedOn: today });
  ok("a gift on one deposit can't go on a second, and the other gift isn't half-moved", again.status === 409 && !(await gift(ids.c)).deposited_on, again.body);
  const race = await Promise.all([1, 2, 3].map(() => api("POST", "/finance/deposits/record", tok, { giftIds: [ids.c], cents: 9999, depositedOn: today })));
  ok("three presses at once make one deposit", race.filter(r => r.status === 201).length === 1
    && (await q(`SELECT COUNT(*)::int AS n FROM deposit_marks WHERE org_id=$1 AND gift_id=$2 AND undone_at IS NULL`, [ORG, ids.c]))[0].n === 1, race.map(r => r.status));
  ok("another organization can't undo it", (await api("POST", (row.undo && row.undo.path) || "/finance/imported-deposited/undo", tok2, (row.undo && row.undo.body) || { batchId: dep.body.batchId })).status === 404);

  // 4 · Undo, from the deposit itself
  const told = [];
  for (const d of await list()) if (d.undo) {
    const r = await fetch((process.env.BASE || "http://localhost:5601") + d.undo.path, { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + tok }, body: JSON.stringify(d.undo.body || {}) });
    told.push(String(r.headers.get("x-steward-changed") || "").split(","));
  }
  ok("each Undo tells the screens a gift changed, so no count waits for a reload", told.length > 0 && told.every(t => t.includes("gift")), told);
  ok("Undo on each deposit puts every gift back exactly as it was", JSON.stringify(await Promise.all(["a", "b", "c", "card"].map(k => gift(ids[k])))) === before && (await open()).length === 3 && first.length === 3, await open());

  // 5 · a slip that matches a gift on file puts that gift on the deposit, though the check was typed days before
  const n0 = await count(), slip = { paste: "Odalys Fenwick\t150.25", depositDate: today, slipTotal: "150.25" };
  const plan = (await api("POST", "/deposits/plan", tok, slip)).body || {}, l = (plan.lines || [])[0] || {};
  ok("the slip finds the check on file", l.state === "on_file" && l.onFileGiftId === ids.a && plan.canCommit === true, l);
  const c = await api("POST", "/deposits/commit", tok, slip), cid = (c.body || {}).id, r5 = (await list()).find(d => d.id === cid) || {};
  ok("recording it writes no second gift and puts that check on the deposit, for its full amount", c.status === 201 && await count() === n0 && (await gift(ids.a)).deposited_on === today
    && c.body.depositCents === 15025 && r5.cents === 15025 && r5.gifts === 1 && !(await open()).some(g => g.id === ids.a), { c: c.body, r5 });
  const twice = await api("POST", "/deposits/commit", tok, slip);
  ok("the same slip again is refused: its check is on a deposit already, so this one would be $0.00", twice.status === 409 && (await list()).length === (r5.id ? 1 : 0) && await count() === n0, twice.body);
  const u5 = r5.undo ? await api("POST", r5.undo.path, tok, r5.undo.body || {}) : {};
  ok("Undo of the slip takes the check off the deposit and keeps the gift", u5.status === 200 && JSON.stringify(await Promise.all(["a", "b", "c", "card"].map(k => gift(ids[k])))) === before, u5.body);

  // 6 · a slip of both: a gift on file and a new one
  const mix = { paste: "Marisol Quade\t99.99\tGeneral Operating\nTobias Renn\t60.01\tGeneral Operating", depositDate: today, slipTotal: "160.00" };
  const m = await api("POST", "/deposits/commit", tok, mix), r6 = (await list()).find(d => d.id === (m.body || {}).id) || {};
  const held = (await q(`SELECT id FROM gifts WHERE org_id=$1 AND (import_id=$2 OR deposit_ref=$3)`, [ORG, (m.body || {}).id, `deposit run ${(m.body || {}).id}`])).map(x => x.id);
  ok("one deposit holds the check on file and the new gift, and its total is theirs to the cent", m.status === 201 && m.body.gifts === 1 && held.length === 2 && await sum(held) === 16000 && r6.cents === 16000 && r6.gifts === 2, { m: m.body, r6 });
  const names = await q(`SELECT DISTINCT ${require("../shared/numbers/deposited").DEPOSIT_NAME("g")} AS name, ${require("../shared/numbers/deposited").DEPOSIT_LABEL("g")} AS label FROM gifts g WHERE g.id = ANY($1)`, [held]);
  ok("the files and QuickBooks read both as the same one deposit, by its own name", names.length === 1 && /^Deposit run: /.test(names[0].label), names);
  const u6 = r6.undo ? await api("POST", r6.undo.path, tok, r6.undo.body || {}) : {};
  ok("Undo removes the gift the slip wrote and puts the one on file back", u6.status === 200 && await count() === n0 && JSON.stringify(await Promise.all(["a", "b", "c", "card"].map(k => gift(ids[k])))) === before, u6.body);

  // 7 · FIX-255: a deposit is saved whole or not at all, and pressing Record again never saves it twice
  await require("./lib/fix255Checks").fix255Checks();

  // 8 · FIX-270: Undo takes what its gifts started with it, and a pledge or a membership goes back
  await require("./lib/fix270Checks").fix270Checks();
});
