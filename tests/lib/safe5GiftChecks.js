// tests/lib/safe5GiftChecks.js · SAFE-5 items 1 and 2, run by tests/real-shaped.test.js (§S5).
// A GIFT IS CHECKED BEFORE IT'S WRITTEN ON EVERY ENTRY PATH.
//
// An org with a pattern: twelve made-up people, gifts from $40 to its largest, $24,000. Then the fleet's
// $750,000 (31 times $24,000) on each path a person writes a gift by:
//   · Record a gift's + New person (POST /gifts/new-person, also quick add): asks; nobody and nothing is added;
//     "Save anyway" adds both.
//   · the gift form on someone on file whose usual gift is $10,000 (75 times: under the person rule): asks.
//   · the deposit sheet (POST /deposits/commit): asks, naming the line; "Save anyway" records the slip.
//   · an Atlas suggestion (POST /atlas, then Confirm): asks; "Save anyway" records it.
// An org with three gifts has no pattern yet: a new person's first large gift asks nothing (IMPORT-11's rule).
// Item 2: the identical $25 three times on the gift form: the second asks "Already on file: $25 from Wren
// Dupliss, <date>. Record it anyway?" and writes nothing; "Record it anyway" writes it; a replay of the same press
// (its idempotency key) returns the first gift, never a question.
//
// RED ON MAIN (the planted defect is today's behaviour): the new person's $750,000, the deposit line and the
// Atlas gift are written at once; the $25 lands three times.
"use strict";
const { civilDay } = require("../clock");

async function safe5Gifts({ ok, api, q, freshOrg, surfaces }) {
  console.log("\n§S5 a gift is checked before it's written on every entry path");
  // Each path gets its own org with the same pattern, so one path's "Save anyway" never moves another's largest gift.
  const amounts = [40, 55, 75, 100, 120, 250, 300, 500, 800, 1200, 10000, 24000];
  const names = ["Ansel Brightwater", "Bryony Cask", "Corwin Dellamy", "Della Fenwright", "Emrys Galloway", "Fenna Hartwell",
    "Garrick Ilsley", "Hollis Juniper", "Ida Kestrel", "Jory Lantham", "Keturah Marlow", "Lisle Northcott"];
  let ORG, tok, ids;
  const withPattern = async (org) => {
    ORG = org; tok = await freshOrg(org, `SAFE-5 ${org} (test)`); ids = [];
    for (let i = 0; i < amounts.length; i++) { const id = await person(names[i]); ids.push(id); await gift(id, amounts[i], `2026-0${1 + (i % 9)}-1${i % 9}`); }
  };
  const today = civilDay();
  const idOf = r => r && r.body && (r.body.id || (r.body.donor && r.body.donor.id));
  const person = async name => idOf(await api("POST", "/donors", tok, { name }));
  const gift = (id, amount, date, extra = {}) => api("POST", `/donors/${id}/gifts`, tok, { amount, date, type: "cash", ...extra });
  const count = async (sql, args = [ORG]) => Number((await q(sql, args))[0].n);
  const gifts = () => count(`SELECT COUNT(*)::int n FROM gifts WHERE org_id=$1`);
  const people = () => count(`SELECT COUNT(*)::int n FROM donors WHERE org_id=$1 AND deleted_at IS NULL`);

  await withPattern("org_s5gifts");
  ok("§S5 the org has its pattern: twelve gifts, the largest $24,000", (await gifts()) === 12, await gifts());
  let before = { g: await gifts(), p: await people() };

  // 1a. Record a gift's + New person (quick add's door).
  const np = { person: { firstName: "Pellam", lastName: "Newgrave" }, amount: "750000", date: today, type: "cash", payment_method: "Check" };
  const a1 = await api("POST", "/gifts/new-person", tok, np);
  ok("§S5.1 a new person's $750,000 asks: \"This is far larger than this organization's usual large gift ($10,000). Save anyway?\", and adds nobody and nothing",
    a1.status === 409 && a1.body.code === "far_outside" && /^This is far larger than this organization's usual large gift \(\$10,000\)\. Save anyway\?$/.test(a1.body.sentence || "")
    && (await gifts()) === before.g && (await people()) === before.p, { status: a1.status, body: a1.body, g: await gifts(), p: await people() });
  const y1 = await api("POST", "/gifts/new-person", tok, { ...np, confirmFarOutside: true });
  ok("§S5.1 …\"Save anyway\" adds the person and the gift", y1.status === 201 && (await gifts()) === before.g + 1 && (await people()) === before.p + 1, y1.body);

  await withPattern("org_s5giftform"); before = { g: await gifts(), p: await people() };
  // 1b. The gift form, someone on file whose usual gift is $10,000 (75 times: under the person rule alone).
  const a2 = await gift(ids[10], 750000, today);
  ok("§S5.1 the gift form on someone whose usual gift is $10,000 asks too", a2.status === 409 && a2.body.code === "far_outside", a2.body);

  await withPattern("org_s5deposit"); before = { g: await gifts(), p: await people() };
  // 1c. The deposit sheet.
  const slip = { paste: "Quenby Faraday\t750000", depositDate: today, slipTotal: "750000" };
  const fundId = (((await q(`SELECT id FROM fin_funds WHERE org_id=$1 ORDER BY created_at LIMIT 1`, [ORG]))[0]) || {}).id;
  const res = fundId ? { 1: { fundId } } : {};
  const c1 = await api("POST", "/deposits/commit", tok, { ...slip, resolutions: res });
  ok("§S5.1 the deposit sheet asks before it records a $750,000 line, naming the line, and writes nothing",
    c1.status === 409 && c1.body.code === "far_outside" && JSON.stringify(c1.body.lines) === "[1]" && /Quenby Faraday: This is far larger than this organization's usual large gift \(\$10,000\)\. Save anyway\?$/.test(c1.body.sentence || "")
    && (await gifts()) === before.g, { status: c1.status, body: c1.body });
  const c2 = await api("POST", "/deposits/commit", tok, { ...slip, resolutions: res, confirmFarOutsideLines: [1] });
  ok("§S5.1 …\"Save anyway\" records the slip", c2.status === 201 && c2.body.gifts === 1 && (await gifts()) === before.g + 1, { status: c2.status, body: c2.body });

  await withPattern("org_s5atlas");
  // 1d. An Atlas suggestion, confirmed.
  const atlasP = await person("Rosalind Atterbury");
  const r = await fetch(require("../helpers").BASE + "/atlas", { method: "POST", headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" },
    body: JSON.stringify({ text: "Rosalind Atterbury gave $750,000 today" }) }).then(x => x.json()).catch(() => ({}));
  const line = (((r && r.request) || {}).lines || []).find(l => l.kind === "gift");
  const bare = line ? await api("POST", `/atlas/actions/${line.id}/yes`, tok, {}) : { body: {} };
  const sheet = bare.body && bare.body.sheet;
  const yA = line && sheet ? await api("POST", `/atlas/actions/${line.id}/yes`, tok, { cardToken: line.token, confirm: { amount: sheet.amount, date: sheet.date } }) : { status: 0, body: {} };
  const atlasGifts = () => count(`SELECT COUNT(*)::int n FROM gifts WHERE org_id=$1 AND donor_id=$2`, [ORG, atlasP]);
  ok("§S5.1 Atlas's suggested $750,000, confirmed, asks and writes nothing", !!line && yA.status === 409 && yA.body.code === "far_outside" && (await atlasGifts()) === 0,
    { line: !!line, status: yA.status, body: yA.body });
  const yB = line && sheet ? await api("POST", `/atlas/actions/${line.id}/yes`, tok, { cardToken: line.token, confirm: { amount: sheet.amount, date: sheet.date }, confirmFarOutside: true }) : { status: 0 };
  ok("§S5.1 …\"Save anyway\" records it", yB.status === 200 && (await atlasGifts()) === 1, { status: yB.status, body: yB.body });

  // 1e. An org with no pattern yet asks nothing of a new person's first large gift.
  const ORG2 = "org_s5young";
  const tok2 = await freshOrg(ORG2, "SAFE-5 young org (test)");
  for (const [n, a] of [["Sorrel Ashdown", 50], ["Tamsin Bellweather", 60], ["Ulric Coldbrook", 70]]) {
    const id = idOf(await api("POST", "/donors", tok2, { name: n })); await api("POST", `/donors/${id}/gifts`, tok2, { amount: a, date: "2026-03-03", type: "cash" });
  }
  const y2 = await api("POST", "/gifts/new-person", tok2, { person: { firstName: "Verity", lastName: "Dunmore" }, amount: "10500", date: today, type: "cash" });
  ok("§S5.1 an org with three gifts has no pattern yet: a new person's $10,500 asks nothing", y2.status === 201, y2.body);

  await withPattern("org_s5dup");
  // 2. The identical $25 three times on the gift form.
  const dup = await person("Wren Dupliss");
  const form = (key, extra = {}) => gift(dup, "25", today, { askIfOnFile: true, idempotencyKey: key, ...extra });
  const d1 = await form("s5-dup-1");
  const d1again = await form("s5-dup-1");
  const d2 = await form("s5-dup-2");
  const mine = () => count(`SELECT COUNT(*)::int n FROM gifts WHERE org_id=$1 AND donor_id=$2`, [ORG, dup]);
  const mon = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(today.slice(5, 7)) - 1];
  // FIX-75 item 2: the exact copy (same amount and day) is asked in the brief's words (FIX-81).
  const words = `This looks like a gift you already have: $25 on ${mon} ${Number(today.slice(8, 10))}. Is this a second one?`;
  ok("§S5.2 the first $25 is recorded; a replay of the same press returns it and asks nothing", d1.status === 201 && d1again.status === 200 && d1again.body.duplicate === true, [d1.status, d1again.status]);
  ok(`§S5.2 the second identical $25 asks "${words}" and writes nothing`, d2.status === 409 && d2.body.code === "already_on_file" && d2.body.same === "exact" && d2.body.sentence === words && (await mine()) === 1, { status: d2.status, body: d2.body, n: await mine() });
  const d3 = await form("s5-dup-2", { confirmOnFile: true });
  ok("§S5.2 …\"Record it anyway\" records it", d3.status === 201 && (await mine()) === 2, { status: d3.status, n: await mine() });
  // FIX-73 item 4 (fleet W68, W198): a hand-typed copy within 7 days asks whatever the source, and names it. Red on main:
  // a $20 typed five days after the same $20 from a file or by hand was written without a question.
  const near = await person("Tamsin Nearby"), five = require("../clock").dayOffset(-5), nine = require("../clock").dayOffset(-9);
  await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,stripe_payment_id) VALUES ('g_f73_s',$1,$2,20,$3,'online','pi_f73_s')`, [ORG, near, five]);
  // a day in another year is said with its year, as it is on January 1 to 5
  const said = d => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: d.slice(0, 4) === today.slice(0, 4) ? undefined : "numeric", timeZone: "UTC" });
  const ask = (amount, date, key, extra = {}) => gift(near, amount, date, { askIfOnFile: true, idempotencyKey: key, ...extra });
  const s1 = await ask("20", today, "f73-1"), s2 = await ask("20", today, "f73-2", { confirmOnFile: true });
  ok("§FIX-73 a $20 typed five days after the same $20 from Stripe asks and names Stripe", s1.status === 409 && (s1.body.sentence || "") === `A $20 gift from Stripe on ${said(five)} already exists. Same gift?` && s2.status === 201, [s1.status, s1.body, s2.status]);
  await gift(near, "35", five, { payment_method: "Check" }); await gift(near, "45", nine, { payment_method: "Check" });
  const h1 = await ask("35", today, "f73-3"), far = await ask("45", today, "f73-4");
  ok("§FIX-73 … so does one entered by hand five days before; nine days before does not", h1.status === 409 && /entered by hand, dated /.test(h1.body.sentence || "") && far.status === 201, [h1.status, h1.body, far.status, far.body]);
  // FIX-75 item 2: the server refuses a silent second copy from any caller; "It's a second gift" (secondGift) writes it.
  const d4 = await gift(dup, "25", today, { idempotencyKey: "s5-dup-api" });
  const d5 = await gift(dup, "25", today, { idempotencyKey: "s5-dup-api", secondGift: true });
  ok("§S5.2 an API caller that does not ask is asked about an exact copy too, and writes it with secondGift", d4.status === 409 && d4.body.same === "exact" && d5.status === 201 && (await mine()) === 3, [d4.status, d5.status]);

  await surfaces(ORG, { step: "§S5 after every gift path", token: tok });
}

module.exports = { safe5Gifts };
