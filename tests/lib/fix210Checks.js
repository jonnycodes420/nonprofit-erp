// tests/lib/fix210Checks.js · FIX-210. A GIFT FROM A FILE THAT GIVES ITS TIMES IN UTC IS DATED THE DAY IT WAS PAID.
//
// Run from tests/lib/fix112Checks.js (§F112 of tests/real-shaped.test.js; REAL_SHAPED_ONLY=F112 runs it alone).
// First the reader by itself (no database), then whole imports for a New York organization with an evening gift on the last
// December 31. `asBefore` puts Ann's gift back on the day the file wrote, which is how every import before this build saved it.
// HOW IT GOES RED: on main the evening gift is January 1. With only the dates changed, and not what a file is held against
// (knownGifts.js, sameGiftFile.js, sameEmail.js, softCreditsHeld.js), the next file doubles the Donorbox gift, holds the
// Stripe gift and its refund back as "changed", and asks an answered question again.
"use strict";
const { civilYear } = require("../clock");
const Y = civilYear() - 1, N = Y + 1;   // the last December 31, and the January 1 after it
const EVE = `${N}-01-01 00:30`, D31 = `${Y}-12-31`, J1 = `${N}-01-01`;   // 7:30 PM on December 31 in New York

const STRIPE = "id,Seller Message,Created (UTC),Amount,Amount Refunded,Currency,Fee,Status,Customer Email,Card Name,PaymentIntent ID,Refunded date (UTC)";
const charge = (id, at, amt, who, back = 0, on = "") => `${id},ok,${at},${amt},${back},usd,2,${back ? "Partially Refunded" : "Paid"},${who.toLowerCase()}@example.test,${who} Larkspur,pi_${id},${on}`;
const BOX = "Name,Donor First Name,Donor Last Name,Donor Email,Make Donation Anonymous,Campaign,Amount,Converted Amount,Processing Fee,Platform Fee,Total Fee,Net Amount,Fee Covered,Currency,Donation Date,Donation Type,Recurring Donation,Designation,Comment,Receipt Id";
const box = (at, amt, who, r) => `${who} Larkspur,${who},Larkspur,${who.toLowerCase()}@example.test,no,Wells,${amt},${amt},2,1,3,${amt - 3},false,USD,${at} UTC,stripe,false,Wells,,${r}`;
const PP = "Date,Time,TimeZone,Name,Type,Status,Currency,Gross,Fee,Net,From Email Address,To Email Address,Transaction ID";
const pp = (d, t, z) => `${d},${t},${z},Ann Larkspur,Donation Payment,Completed,USD,25,-1,24,ann@example.test,give@example.test,8XY1`;
const csv = (...l) => l.join("\n") + "\n";

async function reader(ok, R) {
  const n = (s, ...a) => ok(`§F112 FIX-210 reader: ${s}`, ...a);
  const read = (text, timezone = "America/New_York", answers = {}) => R.understand({ sheets: [{ name: "S", grid: R.gridFromText(text) }], fileName: "f.csv", today: `${N}-01-05`, timezone, answers });
  const says = u => (u.dateGuesses || []).map(g => g.sentence).filter(Boolean).join(" ");
  const days = u => u.gifts.map(g => g.date).join() + (u.aside.length ? ` aside: ${u.aside.map(a => a.reason)}` : "");
  const list = (at, tz, head = "Date") => read(csv(`Name,Email,${head},Amount`, `Ann Larkspur,ann@example.test,${at},25`), tz);
  const one = (at, tz, head) => days(list(at, tz, head));
  const stripe = (at, tz) => read(csv(STRIPE, charge("ch_1", at, 25, "Ann")), tz);

  n("a Stripe evening is the day before the UTC day, in New York and Los Angeles", days(stripe(EVE)) === D31 && days(stripe(`${N}-01-01 07:30`, "America/Los_Angeles")) === D31, [days(stripe(EVE)), days(stripe(`${N}-01-01 07:30`, "America/Los_Angeles"))]);
  n("in Tokyo it is the day after", days(stripe(`${D31} 16:00`, "Asia/Tokyo")) === J1, days(stripe(`${D31} 16:00`, "Asia/Tokyo")));
  const g = stripe(EVE).gifts[0];
  n("the row keeps the day as written beside it, and a row that didn't move has no second day", g.fileDay === J1 && !("fileDay" in stripe(`${D31} 17:00`).gifts[0]), g);
  for (const at of [`${N}-01-01T00:30:12Z`, `${N}-01-01 00:30:12 UTC`, `${N}-01-01 00:30 GMT`, `${N}-01-01T00:30:12+00:00`, `${N}-01-01 00:30:12.123+00`, `1/1/${N} 12:30 AM UTC`, `${D31}T19:30:12-05:00`, `${D31}T21:30:00-0300`])
    n(`"${at}" is December 31`, one(at) === D31, one(at));
  n("a header that says UTC speaks for its times", one(EVE, undefined, "Gift Date (UTC)") === D31 && one(EVE, undefined, "created_utc") === D31, [one(EVE, undefined, "Gift Date (UTC)"), one(EVE, undefined, "created_utc")]);
  n("only a day keeps that day, whatever the header says", one(J1) === J1 && one(J1, undefined, "Gift Date (UTC)") === J1, one(J1));
  n("a time with no zone keeps its day", one(EVE) === J1, one(EVE));
  n("exactly midnight is a day somebody typed", one(`${J1}T00:00:00Z`) === J1 && one(`${J1} 00:00:00 UTC`) === J1, one(`${J1}T00:00:00Z`));
  n("but in Stripe's file, midnight is a payment's time", days(stripe(`${J1} 00:00`)) === D31, days(stripe(`${J1} 00:00`)));
  n("Givebutter writes UTC whether its header says so or not", days(read(csv("Transaction ID,Campaign Title,Campaign Code,First Name,Last Name,Email,Amount,Fee Covered,Method,Status,Transaction Date,Fund Code", `gb_1,Fall,F1,Ann,Larkspur,ann@example.test,250.00,0,card,succeeded,${EVE}:10,GENERAL`))) === D31);
  n("PayPal: 9:30 PM Pacific on December 31 is January 1 in New York, and Eastern is the same day", days(read(csv(PP, pp(`12/31/${Y}`, "21:30:00", "PST")))) === J1 && days(read(csv(PP, pp(`12/31/${Y}`, "21:30:00", "EST")))) === D31, days(read(csv(PP, pp(`12/31/${Y}`, "21:30:00", "PST")))));
  n("Square: a zone in words", days(read(csv("Date,Time,Time Zone,Name,Email,Amount", `12/31/${Y},22:30:00,Pacific Time (US & Canada),Ann Larkspur,ann@example.test,25`))) === J1);
  n("exactly midnight in three columns is a day too", days(read(csv("Date,Time,Time Zone,Name,Email,Amount", `1/1/${N},00:00:00,UTC,Ann Larkspur,ann@example.test,25`))) === J1);
  for (const h of ["Date (UTC-5)", "Date (UTC\u22125)", "Date (GMT\u20135)"]) n(`"${h}" is not UTC`, one(EVE, undefined, h) === J1, one(EVE, undefined, h));
  n('"+0000 UTC" is the moment it names', one(`${N}-01-01T00:30:00 +0000 UTC`) === D31, one(`${N}-01-01T00:30:00 +0000 UTC`));
  n("a zone Steward doesn't know keeps the day written", days(read(csv(PP, pp(`12/31/${Y}`, "21:30:00", "XQT")))) === D31);
  n("no time zone handed over changes nothing", days(R.understand({ sheets: [{ name: "S", grid: R.gridFromText(csv(STRIPE, charge("ch_1", EVE, 25, "Ann"))) }], fileName: "f.csv", today: `${N}-01-05` })) === J1);

  // a pledge's due date never moves
  const pl = read(csv("Name,Email,Date (UTC),Amount,Paid", `Ann Larkspur,ann@example.test,${EVE},25,no`, `Bo Larkspur,bo@example.test,${EVE},40,yes`));
  n("a pledge keeps its due date, beside a gift that takes the organization's day", pl.pledges.map(p => `${p.dueDate} ${p.installments.map(i => i.dueDate)}`).join() === `${J1} ${J1}` && days(pl) === D31, [pl.pledges.map(p => p.dueDate), days(pl)]);
  n("...and only the gift is counted as moved", /1 row falls on a different day from the one written: row 3,/.test(says(pl)), says(pl));
  const due = read(csv("Name,Email,Due Date (UTC),Amount,Paid", `Ann Larkspur,ann@example.test,${EVE},25,no`));
  n("a due column of its own stays as written, and nothing is said of it", (due.pledges[0] || {}).dueDate === J1 && !/time zone/.test(says(due)), [due.pledges, says(due)]);

  // money given back, and a row that credits somebody
  const back = read(csv(STRIPE, charge("ch_1", `${Y}-12-20 17:00`, 80, "Cy", 20, `${N}-01-01 01:10`)));
  n("money given back has the organization's day, and keeps the one written", back.refunds.length === 1 && back.refunds[0].date === D31 && back.refunds[0].fileDay === J1, back.refunds);
  const soft = read(csv("Name,Email,Date,Amount,Type", `Ann Larkspur,ann@example.test,${EVE}:12 UTC,25,Gift`, `Bo Larkspur,bo@example.test,${EVE}:12 UTC,25,Soft Credit`));
  n("a soft credit still finds its gift by its day", (soft.softCredits || []).length === 1 && days(soft) === D31, [soft.softCredits, soft.aside]);
  const dayBack = read(csv("Name,Email,Date,Amount,Type", `Ann Larkspur,ann@example.test,${D31}T16:00:00Z,25,Gift`, `Ann Larkspur,ann@example.test,${D31},-25,Refund`), "Asia/Tokyo");
  n("a refund with only a day finds a gift whose own day moved past it", dayBack.refunds.length === 1 && dayBack.aside.length === 0, [dayBack.refunds, dayBack.aside]);

  // a grant typed under another spelling of its sponsor, saved on the day an older file wrote
  const { otherSponsor } = require("../../server/core/grantsHeld");
  const grant = { fileGiftId: "77", externalId: "grant:the lark fund:77", who: "The Lark Fund", cents: 2500, date: D31, fileDay: J1 }, here = async () => [{ id: "g1", donor_id: "d1", external_id: "grant:lark fund:77", amount: "25.00", date: J1, sponsor: "Lark Fund" }];
  n("a grant saved on the written day is found under its sponsor's other name", (await otherSponsor(here, "o", [grant])).size === 1 && (await otherSponsor(here, "o", [{ ...grant, fileDay: undefined }])).size === 0);

  // what the import page says
  const lead = "The times in Created (UTC) are in UTC, so each new gift is dated by your organization's own time zone, Eastern Time.";
  n("it says a day changed, with the row", says(stripe(EVE)) === `${lead} 1 row falls on a different day from the one written: row 2, "${EVE}", which is December 31, ${Y}.`, says(stripe(EVE)));
  const two = says(read(csv(STRIPE, charge("ch_1", EVE, 25, "Ann"), charge("ch_2", EVE, 30, "Bo"))));
  n("more than one", two === `${lead} 2 rows fall on a different day from the one written, such as row 2, "${EVE}", which is December 31, ${Y}.`, two);
  n("no day changed: the first sentence alone", says(stripe(`${D31} 17:00`)) === lead, says(stripe(`${D31} 17:00`)));
  n("a zone named in the cells", says(read(csv(BOX, box(`${EVE}:12`, 25, "Ann", "R1")))).startsWith("The times in Donation Date name a time zone, so each new gift is dated by your organization's own time zone, Eastern Time. 1 row falls"), says(read(csv(BOX, box(`${EVE}:12`, 25, "Ann", "R1")))));
  n("PayPal's three columns are shown together", says(read(csv(PP, pp(`12/31/${Y}`, "21:30:00", "PST")))).includes(`"12/31/${Y} 21:30:00 PST", which is January 1, ${N}.`), says(read(csv(PP, pp(`12/31/${Y}`, "21:30:00", "PST")))));
  n("a UTC header over plain days says the times are gone", says(stripe(J1)) === "Created (UTC) is in UTC, and this file has only days, with no times. A gift given in the evening may be dated the next day. The file as you downloaded it has the times.", says(stripe(J1)));
  n("nothing is said for plain days, or for times with no zone", !/time zone|UTC/.test(says(list(J1)) + says(list(EVE))), [says(list(J1)), says(list(EVE))]);

  // the same moments through the live connections' rule (sources/field.js) and through a file
  const { toCivilDate } = require("../../sources/field");
  const at = [`${N}-01-01T00:30:12Z`, `${N}-01-01 00:30:12 UTC`, `${D31}T19:30:12-05:00`, `${N}-01-01T05:00:00+00:00`, `${N}-07-01T03:59:00Z`, `${N}-07-01T04:01:00Z`, J1, `${N}-11-01T05:30:00Z`, `${N}-03-08T04:30:00.123Z`, `${D31}T23:59:59Z`];
  const off = ["America/New_York", "America/Los_Angeles", "Pacific/Auckland"].flatMap(z => at.map(m => [z, m, toCivilDate(m, z), list(m, z).gifts.map(x => x.date).join()])).filter(x => x[2] !== x[3]);
  n("a file and a live connection give one payment one day", off.length === 0, off);
}

async function fix210({ ok, api, q, freshOrg, importJob, surfaces, R }) {
  await reader(ok, R);
  const n = (s, ...a) => ok(`§F112 FIX-210: ${s}`, ...a);
  let k = 0;
  const org = async tag => {
    const id = `org_f210_${tag}`, tok = await freshOrg(id, `File days ${tag} (test)`);
    await q("UPDATE orgs SET timezone='America/New_York' WHERE id=$1", [id]);
    let last = null;
    // the days a person's record keeps go with the gifts moved by hand (scripts/ci/after-battery-numbers.js reads them)
    const stored = () => q("UPDATE donors d SET first_gift_date=g.a, last_gift_date=g.b FROM (SELECT donor_id, MIN(LEFT(date::text,10)) a, MAX(LEFT(date::text,10)) b FROM gifts WHERE org_id=$1 AND refund_of IS NULL GROUP BY 1) g WHERE d.org_id=$1 AND d.id=g.donor_id", [id]);
    const body = (text, answers) => ({ fileName: `d${++k}.csv`, sheets: [{ name: "Sheet1", grid: R.gridFromText(text) }], answers: { ...(last ? { importAgain: last } : {}), ...answers } });
    return { id, tok,
      see: async (text, answers = {}) => (await api("POST", "/sheet-import/understand", tok, body(text, answers))).body || {},
      put: async (text, answers = {}) => { const j = await importJob(tok, body(text, answers)); last = j.importId || last; await surfaces(id, { step: `FIX-210 ${tag}` });
        const [r] = await q("SELECT summary_json AS s FROM imports WHERE id=$1", [j.importId]); return { id: j.importId, done: !!j.end && j.end.status === "done", aside: ((r || {}).s || {}).aside || [] }; },
      gifts: async () => (await q(`SELECT d.name, ROUND(g.amount*100)::int AS cents, LEFT(g.date::text,10) AS date FROM gifts g JOIN donors d ON d.id=g.donor_id WHERE g.org_id=$1 ORDER BY g.date, g.amount DESC, d.name`, [id]))
        .map(g => `${g.name.split(" ")[0]} ${g.cents / 100} ${g.date}`).join(" | "),
      asBefore: async () => { await q("UPDATE imports SET summary_json = summary_json - 'giftDays' WHERE org_id=$1", [id]); await q("UPDATE gifts SET date=$2 WHERE org_id=$1 AND LEFT(date::text,10)=$3 AND donor_id IN (SELECT id FROM donors WHERE org_id=$1 AND name='Ann Larkspur')", [id, J1, D31]); await stored(); },
      // every gift here on the day its file wrote, from an import that says nothing about days
      old: async () => { await q("UPDATE imports SET summary_json = summary_json - 'giftDays' WHERE org_id=$1", [id]); await q("UPDATE gifts SET date=TO_CHAR(LEFT(date::text,10)::date + 1, 'YYYY-MM-DD') WHERE org_id=$1", [id]); await stored(); },
      typed: (gid, who, amt, date) => q(`WITH p AS (INSERT INTO donors (id,org_id,name,email,status,stage,created_by,created_by_name) VALUES ('d_'||$2,$1,$3||' Larkspur',LOWER($3)||'@example.test','active','steward','system:test','test') RETURNING id)
        INSERT INTO gifts (id,org_id,donor_id,amount,date,type,created_by,created_by_name) SELECT $2,$1,id,$4,$5,'cash','system:test','test' FROM p`, [id, gid, who, amt, date]) };
  };
  const ready = async (o, year) => ((await api("GET", `/receipts/year-end/ready?year=${year}`, o.tok)).body || {}).sentence || "";

  // ── Stripe: the gift, the refund, both years' statements, and the next file
  const s = await org("stripe"), first = [charge("ch_e1", EVE, 250, "Ann"), charge("ch_e2", `${D31} 17:00`, 100, "Bo"), charge("ch_e3", `${Y}-12-20 17:00`, 80, "Cy", 20, `${N}-01-01 01:10`)];
  await s.put(csv(STRIPE, ...first));
  n("Stripe: the evening gift and the evening refund are December 31's", (await s.gifts()) === `Cy 80 ${Y}-12-20 | Ann 250 ${D31} | Bo 100 ${D31} | Cy -20 ${D31}`, await s.gifts());
  n("...so three people have a statement for that year and nobody for the next", /^3 statements for/.test(await ready(s, Y)) && /^Nobody has a gift/.test(await ready(s, N)), [await ready(s, Y), await ready(s, N)]);
  const wide = (extra, ...rows) => csv(STRIPE + ",Card Brand", ...rows.map(r => r + "," + extra));
  const had = await s.gifts();
  await s.put(wide("Visa", ...first));
  n("the next file with one more column adds nothing", (await s.gifts()) === had, await s.gifts());
  await s.asBefore();
  const before = await s.gifts();
  await s.put(wide("Amex", ...first));
  n("...nor when the gifts here still have the day an older import gave them, and their days stay", (await s.gifts()) === before && before.includes(`Ann 250 ${J1}`), await s.gifts());
  const more = [charge("ch_e1", EVE, 250, "Ann", 50, `${N}-01-02 01:10`), ...first.slice(1)], r = await s.put(csv(STRIPE, ...more));
  n("a new refund on a gift an older import dated is recorded, once, and the gift isn't held back as changed", (await s.gifts()).includes(`Ann -50 ${J1}`) && !r.aside.some(a => /changed since/.test(a.reason)), [await s.gifts(), r.aside]);
  await s.put(wide("Visa", ...more));
  n("...and again adds nothing", (await s.gifts()).split(" | ").length === 5, await s.gifts());

  // ── Donorbox: no gift ID, so the person, amount and day are all there is
  const d = await org("box"), one = box(`${EVE}:12`, 250, "Ann", "EXP-1"), phone = (...rows) => csv(BOX + ",Phone", ...rows.map(x => x + ","));
  await d.put(csv(BOX, one));
  n("Donorbox: the evening gift is December 31's", (await d.gifts()) === `Ann 250 ${D31}`, await d.gifts());
  await d.put(phone(one));
  n("the next file with one more column adds nothing", (await d.gifts()) === `Ann 250 ${D31}`, await d.gifts());
  await d.asBefore();
  await d.put(csv(BOX + ",Language", one + ","));
  n("...nor beside the same gift from an older import", (await d.gifts()) === `Ann 250 ${J1}`, await d.gifts());
  const t = await org("twins"), noon = box(`${N}-01-01 17:00:00`, 250, "Ann", "EXP-2");
  await t.put(csv(BOX, noon)); await t.put(phone(one, noon));
  n("two real gifts a day apart stay two, each on its own day", (await t.gifts()) === `Ann 250 ${D31} | Ann 250 ${J1}`, await t.gifts());
  await t.put(csv(BOX + ",Language", noon + ",", one + ","));
  n("...in either order, and again adds nothing", (await t.gifts()) === `Ann 250 ${D31} | Ann 250 ${J1}`, await t.gifts());

  // ── the same amount two evenings in a row: a saved gift is on the day its own import saved, never on either
  const eve30 = box(`${D31} 00:30:12`, 250, "Ann", "EXP-3"), D30 = `${Y}-12-30`;
  const c = await org("chain");
  await c.put(csv(BOX, eve30, one)); await c.old();
  await c.put(phone(eve30, one));
  n("two evenings in a row from an older import stay two", (await c.gifts()) === `Ann 250 ${D31} | Ann 250 ${J1}`, await c.gifts());
  const c2 = await org("chainnew");
  await c2.put(csv(BOX, eve30, one)); await c2.put(phone(one, eve30));
  n("...and from this build's import, in either order", (await c2.gifts()) === `Ann 250 ${D30} | Ann 250 ${D31}`, await c2.gifts());
  const l = await org("lostnext");
  await l.put(csv(BOX, eve30)); await l.old();
  await l.put(csv(BOX, one));
  n("the next evening's gift comes in beside one an older import dated that day", (await l.gifts()).split(" | ").length === 2, await l.gifts());
  const L2 = "Gift ID,Name,Email,Amount,Date,Type", x = await org("softwrong");
  await x.put(csv(L2, `G-10001,Ann Larkspur,ann@example.test,100,${D31} 00:30 UTC,Gift`, `G-10002,Cy Larkspur,cy@example.test,100,${EVE} UTC,Gift`)); await x.old();
  await x.put(csv("Name,Email,Amount,Date,Type", `Bo Larkspur,bo@example.test,100,${EVE} UTC,Soft Credit`));
  const on = await q("SELECT d.name FROM gift_soft_credits s JOIN gifts g ON g.id=s.gift_id JOIN donors d ON d.id=g.donor_id WHERE s.org_id=$1", [x.id]);
  n("a soft credit goes on the gift of its own evening, not the evening before's", on.every(y => y.name === "Cy Larkspur"), on);

  // ── a refund on a row of its own, and a soft credit, on a gift an older import dated a day late
  const L = "Gift ID,Name,Email,Amount,Date,Type";
  const o = await org("older");
  await o.put(csv(L, `G-1,Ann Larkspur,ann@example.test,100,${EVE} UTC,Gift`)); await o.asBefore();
  const lone = await o.put(csv(L, `G-2,Ann Larkspur,ann@example.test,-40,${N}-01-01 01:10 UTC,Refund`, `G-3,Ann Larkspur,ann@example.test,5,${Y}-11-02,Gift`));
  n("a refund the same evening finds that gift", (await o.gifts()) === `Ann 5 ${Y}-11-02 | Ann -40 ${D31} | Ann 100 ${J1}`, [await o.gifts(), lone.aside]);
  await o.put(csv("Name,Email,Amount,Date,Type", `Bo Larkspur,bo@example.test,100,${EVE} UTC,Soft Credit`));
  const sc = await q("SELECT d.name FROM gift_soft_credits c JOIN donors d ON d.id=c.donor_id WHERE c.org_id=$1", [o.id]);
  n("a soft credit finds it too", sc.map(x => x.name).join() === "Bo Larkspur", sc);

  // ── the gift stands on somebody else's record at the same email (FIX-152)
  const w = await org("whose");
  await w.put(csv(L, `G-9,Ann Larkspur,home@example.test,100,${EVE} UTC,Gift`)); await w.asBefore();
  const other = await w.put(csv(L, `G-9,Bartholomew Quillfeather,home@example.test,100,${EVE} UTC,Gift`, `G-3,Di Larkspur,di@example.test,5,${Y}-11-02,Gift`));
  n("a gift an older import put on somebody else at the email stays theirs, and is said the same way", (await w.gifts()) === `Di 5 ${Y}-11-02 | Ann 100 ${J1}` && other.aside.length === 1 && /already in Steward from an earlier import, on Ann Larkspur's record/.test(other.aside[0].reason), [await w.gifts(), other.aside]);

  // ── "Same gift?": counted from the right day, and never asked twice
  const a = await org("ask"); await a.typed("g_f210_ask", "Ann", 250, `${Y}-12-29`);
  await a.put(csv(BOX, one));
  const asked = async () => (await q("SELECT id, status, external_key AS k, LEFT(occurred_at::text,10) AS on_day FROM gift_duplicate_questions WHERE org_id=$1 ORDER BY created_at", [a.id]));
  const [q1] = await asked();
  n("a gift typed two days before is asked about, on the day it was paid", (await a.gifts()) === `Ann 250 ${Y}-12-29` && !!q1 && q1.on_day === D31 && q1.k.includes(`|${J1}|`), [await a.gifts(), await asked()]);
  await a.put(phone(one));
  n("the next file asks nothing new", (await asked()).length === 1, await asked());
  const both = await api("POST", `/giving-sources/duplicates/${q1 && q1.id}/keep-both`, a.tok, {});
  n("Two gifts writes it on the day it was paid", (await a.gifts()) === `Ann 250 ${Y}-12-29 | Ann 250 ${D31}`, [both.status, both.body, await a.gifts()]);

  // ── Undo
  const z = await org("undo"), im = await z.put(csv(STRIPE, charge("ch_u1", EVE, 250, "Ann", 50, `${N}-01-01 01:10`)));
  await api("POST", `/imports/${im.id}/reverse`, z.tok, {});
  n("Undo takes back exactly what came in", (await z.gifts()) === "", await z.gifts());
  await surfaces(z.id, { step: "FIX-210 undone" });
}
module.exports = { fix210 };
