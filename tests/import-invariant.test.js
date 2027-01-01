// tests/import-invariant.test.js · TYPES-1 item 5. EVERY IMPORT BALANCES, CHECKED BY THE MACHINE.
// guards: INV-5 (docs/INVARIANTS.md)
//
// Guards money and donor data. A property test over generated files
// (tests/fixtures/import/types1/gen.cjs, seeded so a failure names its seed and
// comes back exactly): gifts with ISO, US, European and Excel-serial dates and
// blank ones, exact copies, refunds, soft credits spelled five ways, pledges and
// payments, total lines, garbage, blank lines, semicolons with comma decimals,
// and UTF-16. Each file's key is what the generator wrote, never the reader.
//
//   §A  1,000 files through the one reader (shared/sheetRead.js) and the one
//       receipt (shared/importReceipt.js): rows in the file = the key's rows (the
//       header is not a row) and every row typed exactly once; the money the plan
//       writes (gifts + payments − refunds) = the key's to the cent; soft credits
//       and pledges counted as themselves; set-aside rows = the key's.
//   §B  a seeded sample of those files (T1_DB_N, 30 by default; T1_DB_N=1000 runs
//       them all) and the four named fleet cases, each into a fresh org: the
//       stored receipt balances (rows and dollars); the database holds the key's
//       money to the cent in its gifts and in Lifetime, and the receipt and its
//       PDF say the same dollars; no gift row is a soft credit or a pledge;
//       Undo returns the org to empty.
//   §C  the schema refuses what the reader must never write (server/db/ddl/types1.js).
//
// The four fleet files of 28 to 29 Nov were not on the build Mac: the named cases
// are rebuilt from the brief's words (docs/history/TYPES-1.md).
//
// HOW IT GOES RED ON MAIN: §A's soft-credit and money checks fail on every seed with
// a "soft_credit" Type (a received gift), the rows check fails where a soft credit or
// a total line was left out of the count, and §B's "Fleet 1" lands Ben's soft credit
// as a $300 gift in Lifetime. Planted for TYPES-1: dropping trg_gift_types turns §C
// red; counting the header in typedRows turns §A's rows red.
//
// Standard scratch stack (tests/README.md). Sends nothing. Reads no clock.
"use strict";
const path = require("path");
const bcrypt = require("bcryptjs");
const { ok, summary, login, api, q, closeDb } = require("./helpers");
const G = require("./fixtures/import/types1/gen.cjs");

const TODAY = "2026-11-04";
const DB_N = Number(process.env.T1_DB_N || 30);
const PURE_N = Number(process.env.T1_PURE_N || 1000);
const ANSWERS = { pledgeDue: "none", emailOnly: "aside", emailGifts: "aside" };
const cents = v => Math.round(Number(v || 0) * 100);

// The four named fleet cases (29 Nov), rebuilt from the brief's words. Each key is counted by hand.
const FLEET = [
  { name: "Fleet 1: the typed CSV's soft_credit row", text: "Name,Email,Amount,Date,Type\nAva Rook,ava.rook@example.test,300,2026-03-01,gift\nBen Ostler,ben.ostler@example.test,300,2026-03-01,soft_credit\n",
    key: { rows: 2, moneyCents: 30000, softRows: 1, pledgeRows: 0, asideRows: 0 } },
  { name: "Fleet 2: ISO dates beside one 'next Friday'", text: "Name,Email,Amount,When\nCora Lindqvist,cora@example.test,120,2026-02-14\nCora Lindqvist,cora@example.test,80,2026-05-30\nDev Amundsen,dev@example.test,45,\nElla Brightwater,ella@example.test,60,next Friday\n",
    key: { rows: 4, moneyCents: 24500, softRows: 0, pledgeRows: 0, asideRows: 1 } },
  { name: "Fleet 3: eight gifts, a pledge, a total line and a shifted email-only row", text: [
      "Name,Email,Amount,Date,Type",
      "Finn Calloway,finn@example.test,100,2026-01-15,gift", "Gail Pemberton,gail@example.test,250,2026-01-20,gift", "Hugo Marchetti,hugo@example.test,75,2026-02-02,gift",
      "Iris Thornbury,iris@example.test,500,2026-02-18,gift", "Jude Okonkwo,jude@example.test,40,2026-03-03,gift", "Kara Vasquez,kara@example.test,60,2026-03-21,gift",
      "Liam Fairweather,liam@example.test,200,2026-04-14,gift", "Mona Hargreave,mona@example.test,35,2026-04-29,gift",
      "Gail Pemberton,gail@example.test,1000,2026-05-01,pledge",
      ",nell@example.test,25,2026-05-05,gift,extra",
      "TOTAL,,2285,,",
    ].join("\n") + "\n",
    key: { rows: 11, moneyCents: 126000, softRows: 0, pledgeRows: 1, asideRows: 2 } },
  { name: "Fleet 4: a European file, semicolons and comma decimals, in UTF-16", utf16: true,
    text: "Name;Email;Amount;Date;Type\nOda Lindgren;oda@example.test;1.234,56;15.03.2026;gift\nPer Nyström;per@example.test;50,00;02.04.2026;Soft Credit\nOda Lindgren;oda@example.test;-1.234,56;20.03.2026;refund\nQuin Arkwright;quin@example.test;80,25;11.05.2026;\n",
    key: { rows: 4, moneyCents: 8025, softRows: 0, pledgeRows: 0, asideRows: 1 } },
];
// Per's soft credit names no gift of the same day and amount, so it is set aside, never money (asideRows 1).

async function textOf(f) {
  const L = await import("../shared/localeCells.js");
  if (f.bytes) return f.utf16 ? L.decodeUtf16(f.bytes).text : f.bytes.toString("utf8");
  return f.text;
}

async function pure() {
  console.log(`\n§A ${PURE_N} generated files through the one reader and the one receipt`);
  const R = await import("../shared/sheetRead.js");
  const { receiptOf } = await import("../shared/importReceipt.js");
  const bad = {};
  const fail = (k, seed) => (bad[k] = bad[k] || []).push(seed);
  for (let seed = 1; seed <= PURE_N; seed++) {
    const f = G.genFile(seed);
    const u = R.understand({ fileName: f.name, sheets: [{ name: "Sheet1", grid: R.gridFromText(await textOf(f)) }], answers: ANSWERS }, { today: TODAY });
    const rc = receiptOf(u);
    if (!u.ready) fail("a question left open", seed);
    if (rc.file !== f.key.rows) fail("rows in the file", seed);
    if (!rc.balanced) fail("every row typed once", seed);
    if (rc.cents.gift + rc.cents.pledge_payment + rc.cents.refund !== f.key.moneyCents) fail("money to the cent", seed);
    if (rc.parts.soft_credit !== f.key.softRows) fail("soft credits", seed);
    if (rc.parts.pledge !== f.key.pledgeRows) fail("pledges", seed);
    if (rc.parts.aside !== f.key.asideRows) fail("set aside", seed);
    if ((u.gifts || []).some(g => /soft/i.test(String(g.type || "")))) fail("a soft credit read as a gift", seed);
  }
  for (const k of ["a question left open", "rows in the file", "every row typed once", "money to the cent", "soft credits", "pledges", "set aside", "a soft credit read as a gift"]) {
    ok(`§A ${k}: every one of ${PURE_N} files agrees with its key`, !bad[k], bad[k] && `seeds ${bad[k].slice(0, 12).join(", ")}${bad[k].length > 12 ? ` (+${bad[k].length - 12})` : ""}`);
  }
}

async function freshOrg(id) {
  const all = (await q(`SELECT table_name AS t FROM information_schema.columns WHERE table_schema='public' AND column_name='org_id' AND table_name <> 'orgs'`)).map(r => r.t);
  for (let pass = 0; pass < 4; pass++) {
    for (const t of all) await q(`DELETE FROM "${t}" WHERE org_id=$1`, [id]).catch(() => {});
    if (await q(`DELETE FROM orgs WHERE id=$1`, [id]).then(() => true).catch(() => false)) break;
  }
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan) VALUES ($1,$2,$3,1,'active','team')`, [id, `TYPES-1 ${id} (test)`, id.replace(/_/g, "-")]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Allie Test','admin')`, ["u_" + id, id, `${id}@test.local`, bcrypt.hashSync("loadtest1234", 4)]);
  return login(`${id}@test.local`, "loadtest1234");
}

async function oneImport(label, f, orgId) {
  const R = await import("../shared/sheetRead.js");
  const RP = require("../server/imports/receiptPdf");
  const tok = await freshOrg(orgId);
  const body = { fileName: f.name || "fleet.csv", sheets: [{ name: "Sheet1", grid: R.gridFromText(await textOf(f)) }], answers: ANSWERS };
  const c = await api("POST", "/sheet-import/commit", tok, body);
  if (c.status !== 201) { ok(`§B ${label}: imports`, false, c.body); return; }
  const id = c.body.importId;
  const [imp] = await q(`SELECT rows_in, summary_json FROM imports WHERE id=$1`, [id]);
  const s = typeof imp.summary_json === "string" ? JSON.parse(imp.summary_json) : imp.summary_json;
  const [db] = await q(`SELECT COALESCE(SUM(amount),0)::numeric AS money, COUNT(*) FILTER (WHERE LOWER(type) ~ 'soft|pledge$')::int AS typed_wrong FROM gifts WHERE org_id=$1`, [orgId]);
  const [life] = await q(`SELECT COALESCE(SUM(total_giving),0)::numeric AS t FROM donors WHERE org_id=$1 AND deleted_at IS NULL`, [orgId]);
  const [pl] = await q(`SELECT COUNT(*)::int AS n FROM pledges WHERE org_id=$1`, [orgId]);
  const d = (await api("GET", `/imports/${id}`, tok)).body.import || {};
  const facts = RP.receiptFacts(d, null, "America/New_York");
  const pdfGiven = (facts.lines || []).find(x => x.key === "given");
  const pdf = await fetch(`${process.env.BASE || "http://localhost:5601"}/imports/${id}/receipt/pdf`, { headers: { Authorization: "Bearer " + tok } });
  const k = f.key;
  ok(`§B ${label}: rows in the file = ${k.rows}, every row typed once, and the receipt balances in rows and dollars`,
    imp.rows_in === k.rows && s.receipt && s.receipt.balanced && d.footing && d.footing.balanced, { rows_in: imp.rows_in, receipt: s.receipt && s.receipt.sentence, footing: d.footing && [d.footing.rowsSentence, d.footing.dollarsSentence] });
  ok(`§B ${label}: the database holds the key's money to the cent, in gifts and in Lifetime; soft credits and pledges are not money`,
    cents(db.money) === k.moneyCents && cents(life.t) === k.moneyCents && db.typed_wrong === 0 && pl.n === k.pledgeRows, { db: cents(db.money), lifetime: cents(life.t), key: k.moneyCents, typedWrong: db.typed_wrong, pledges: pl.n });
  ok(`§B ${label}: the receipt and its PDF say the database's dollars`,
    cents(d.dollarsGiven != null ? d.dollarsGiven : d.dollarsCreated) === cents(db.money) && pdf.status === 200 && /pdf/.test(pdf.headers.get("content-type") || "")
      && !!pdfGiven && pdfGiven.value === "$" + (cents(db.money) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
      && String(facts.footing[0] || "").startsWith(String(s.receipt && s.receipt.sentence || "-").replace(/ [✓✗]$/, "")),
    { given: d.dollarsGiven, pdf: pdf.status, fact: pdfGiven && pdfGiven.value, pdfRows: facts.footing[0], receipt: s.receipt && s.receipt.sentence });
  const u = await api("POST", `/imports/${id}/reverse`, tok, {});
  const [after] = await q(`SELECT (SELECT COUNT(*) FROM gifts WHERE org_id=$1)::int AS gifts, (SELECT COUNT(*) FROM pledges WHERE org_id=$1)::int AS pledges,
                                  (SELECT COUNT(*) FROM gift_soft_credits WHERE org_id=$1)::int AS soft, (SELECT COUNT(*) FROM donors WHERE org_id=$1 AND deleted_at IS NULL)::int AS people`, [orgId]);
  ok(`§B ${label}: Undo returns the org to where it started (no gifts, pledges, soft credits or people)`,
    u.status < 300 && after.gifts === 0 && after.pledges === 0 && after.soft === 0 && after.people === 0, { status: u.status, after });
}

async function database() {
  console.log(`\n§B the named fleet cases and ${DB_N} generated files, each into a fresh org`);
  for (let i = 0; i < FLEET.length; i++) {
    const f = FLEET[i];
    const withBytes = f.utf16 ? { ...f, bytes: Buffer.concat([Buffer.from([0xFF, 0xFE]), Buffer.from(f.text, "utf16le")]) } : f;
    await oneImport(f.name, withBytes, `org_t1fleet${i + 1}`);
  }
  // spread over the thousand, so a sample of 30 still meets every shape
  const step = Math.max(1, Math.floor(PURE_N / Math.max(1, DB_N)));
  for (let k = 0, seed = 7; k < DB_N; k++, seed += step) await oneImport(`seed ${seed}`, G.genFile(seed), `org_t1inv${k % 4}`);
}

async function schema() {
  console.log("\n§C the schema refuses a state that can't be true");
  const org = "org_t1schema";
  await freshOrg(org);
  await q(`INSERT INTO donors (id,org_id,name) VALUES ('t1d_a',$1,'Rory Testwell')`, [org]);
  await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type) VALUES ('t1g_a',$1,'t1d_a',100,'2026-03-01','cash')`, [org]);
  const refused = async (sql, args) => q(sql, args).then(() => false, e => /TYPES-1/.test(e.message));
  // the credit and link rules hold inside the typed door's transaction (routes/sheetImport.js sets steward.typed_import)
  const refusedTyped = async (sql, args) => {
    const { Client } = require("pg");
    const c = new Client({ connectionString: process.env.DATABASE_URL || "postgresql://steward@localhost:5544/steward_loadtest" });
    await c.connect();
    try { await c.query("BEGIN"); await c.query("SELECT set_config('steward.typed_import', 'on', true)"); await c.query(sql.replace(/\$1/g, `'${org}'`)); await c.query("COMMIT"); return false; }
    catch (e) { await c.query("ROLLBACK").catch(() => {}); return /TYPES-1/.test(e.message); }
    finally { await c.end(); }
  };
  ok("§C in the typed door, a date that is text is refused", await refusedTyped(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type) VALUES ('t1g_b',$1,'t1d_a',100,'next Friday','cash')`, [org]));
  ok("§C in the typed door, a date that is no calendar day is refused", await refusedTyped(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type) VALUES ('t1g_c',$1,'t1d_a',100,'2026-02-30','cash')`, [org]));
  ok("§C in the typed door, a soft credit as a gifts row is refused", await refusedTyped(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,import_id) VALUES ('t1g_d',$1,'t1d_a',300,'2026-03-01','soft_credit','imp_t1')`, [org]));
  ok("§C a pledge as a gifts row is refused", await refused(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type) VALUES ('t1g_e',$1,'t1d_a',500,'2026-03-01','pledge')`, [org]));
  ok("§C in the typed door, a refund that points at no gift is refused", await refusedTyped(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,import_id) VALUES ('t1g_f',$1,'t1d_a',-50,'2026-03-01','refund','imp_t1')`, [org]));
  ok("§C in the typed door, a pledge payment that points at no pledge is refused", await refusedTyped(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,import_id) VALUES ('t1g_g',$1,'t1d_a',50,'2026-03-01','pledge payment','imp_t1')`, [org]));
  ok("§C in the typed door, a soft credit on no gift received is refused", await refusedTyped(`INSERT INTO gift_soft_credits (id,org_id,gift_id,donor_id,amount) VALUES ('t1s_a',$1,'no_such_gift','t1d_a',10)`, [org]));
  ok("§C a refund that points at its gift, and an undated gift, are accepted",
    await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,refund_of) VALUES ('t1g_h',$1,'t1d_a',-100,'2026-03-02','refund','t1g_a'), ('t1g_i',$1,'t1d_a',5,NULL,'cash')`, [org]).then(() => true, e => e.message));
  await require("./lib/fix89Checks").dates({ ok });   // FIX-89 item 4
  await require("./lib/fix91Checks").pledgeDates({ ok, api, q, freshOrg });   // FIX-91 item 2
}

(async () => {
  await pure();
  await schema();
  if (DB_N >= 0) await database();
  await closeDb();
  summary();
})().catch(async e => { console.error(e); await closeDb().catch(() => {}); process.exit(1); });
