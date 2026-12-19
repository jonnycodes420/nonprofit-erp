// tests/money1-amounts.test.js · MONEY-1. AN AMOUNT IS READ TO THE CENT, EVERY TIME, FROM ONE READER.
//
// ATLAS-14 found Atlas's reader taking "$6,345.50" as $6,345. Every reader of an
// amount from outside now calls shared/numbers/amount.js. This suite holds each
// one to the same cases, in integer cents:
//   §1 the one reader: every case in the brief, and what it sets aside with a reason
//   §2 every reader that calls it (cells, sentences, the write seam)
//   §3 the European rule: 1.234,56 only when the file's other amounts are European
//   §4 through the server, in this suite's own org: a gift typed with cents; a
//      file with every style imported to the cent, the receipt footing, the
//      surfaces agreeing (assertSurfacesAgree), then Undo; a European file; a
//      file mixing the two, where the stray European amount is set aside
//   §5 the planted defect: the reader with its cents dropped turns §1 red
// The org is this file's own (org_money1); it never names the demo.
"use strict";
const fs = require("fs");
const path = require("path");
const Module = require("module");
const bcrypt = require("bcryptjs");
const { ok, summary, login, api, q, closeDb } = require("./helpers");

const ORG = "org_money1";
const AMOUNT = require("../shared/numbers/amount");
const MONEY = require("../server/money/cents");
const FIELD = require("../sources/field");

// The brief's cases, in cents. Each cell reader reads every one of these the same.
const CASES = [
  ["$6,345.50", 634550], ["6345.5", 634550], ["6,345", 634500], ["(1,200.00)", -120000], ["-$40", -4000],
  ["$0.99", 99], [" 1 200,00 ", 120000], ["USD 75", 7500], ["75.", 7500],
];
// Set aside with a reason, never guessed (no file context says European).
const ASIDE = ["1.234,56", "2000,00", "1.234", "6,345.505", "abc", "1,2,3"];
// A sentence (Atlas, a voice memo, a meeting note, an agent instruction).
const SAID = [
  ["She gave $6,345.50 on Tuesday", 634550], ["a $0.99 test gift", 99], ["$75. from the bake sale", 7500],
  ["USD 75 by wire", 7500], ["6,345 dollars", 634500], ["6345.5 dollars", 634550], ["a $1.5k cheque", 150000],
  ["how much did we raise from $6,345.50 gifts", 634550], ["$2.5 million pledge", 250000000],
];

async function freshOrg() {
  const tables = (await q(`SELECT table_name AS t FROM information_schema.columns WHERE table_schema='public' AND column_name='org_id' AND table_name <> 'orgs'`)).map(r => r.t);
  for (let pass = 0; pass < 5; pass++) {
    for (const t of tables) await q(`DELETE FROM "${t}" WHERE org_id=$1`, [ORG]).catch(() => {});
    if (await q(`DELETE FROM orgs WHERE id=$1`, [ORG]).then(() => true).catch(() => false)) break;
  }
  await q(`INSERT INTO orgs (id,name,org_slug,onboarding_complete,subscription_status,plan,timezone) VALUES ($1,'Money One (test)','money-one-test',1,'active','team','America/New_York')`, [ORG]);
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ('u_money1',$1,'money1@test.local',$2,'Marta Penny','admin')`, [ORG, bcrypt.hashSync("loadtest1234", 4)]);
  return login("money1@test.local");
}

const grid = rows => rows.map(r => r.map(v => String(v)));
async function importFile(tok, name, rows, answers) {
  const body = { fileName: name + ".csv", sheets: [{ name, grid: grid(rows) }], ...(answers ? { answers } : {}) };
  const u = await api("POST", "/sheet-import/understand", tok, body);
  const start = await api("POST", "/sheet-import/commit", tok, { ...body, background: true });
  const importId = start.body && start.body.importId;
  let end = null;
  for (let t = 0; t < 120 && importId && !end; t++) {
    const j = await api("GET", `/sheet-import/jobs/${encodeURIComponent(importId)}`, tok);
    if (j.status === 200 && j.body && j.body.status !== "running" && j.body.status !== "queued") end = j.body; else await new Promise(r => setTimeout(r, 1000));
  }
  return { understand: u, start, importId, end };
}
const OTHER = { id: "" };   // the person typed in on the form (§4), whose gift is not a file's
const giftCents = async () => (await q(`SELECT ROUND(g.amount*100)::bigint AS c FROM gifts g JOIN donors d ON d.id=g.donor_id AND d.org_id=g.org_id
  WHERE g.org_id=$1 AND g.donor_id <> $2 AND d.deleted_at IS NULL ORDER BY 1`, [ORG, OTHER.id])).map(r => Number(r.c));
const same = (a, b) => JSON.stringify([...a].sort((x, y) => x - y)) === JSON.stringify([...b].sort((x, y) => x - y));

(async () => {
  // ── §1 · the one reader ────────────────────────────────────────────────────
  console.log("\n§1 the one reader (shared/numbers/amount.js)");
  for (const [v, c] of CASES) {
    const r = AMOUNT.readAmount(v);
    ok(`reads ${JSON.stringify(v)} as ${c} cents`, r.cents === c && r.reason === null, r);
  }
  for (const v of ASIDE) {
    const r = AMOUNT.readAmount(v);
    ok(`sets ${JSON.stringify(v)} aside with a reason, never a guess`, r.cents === null && typeof r.reason === "string" && r.reason.length > 10, r);
  }
  ok("a blank is a blank, not a refusal and not $0", AMOUNT.readAmount("n/a").blank === true && AMOUNT.readAmount("").cents === null, AMOUNT.readAmount("n/a"));

  // ── §2 · every reader that calls it ────────────────────────────────────────
  console.log("\n§2 every reader reads the same cents");
  const IS = await import("../shared/importShape.js");
  const SC = await import("../shared/sheetCells.js");
  const SP = await import("../shared/sourcePresets.js");
  const AT = await import("../shared/atlas.js");
  const VM = await import("../shared/voiceMemo.js");
  const AG = await import("../shared/agentShape.js");
  const MN = await import("../shared/meetingNote.js");
  const cellReaders = {
    "the import grammar (normalizeMoney)": v => IS.normalizeMoney(v).cents,
    "the write seam (money.toCents)": v => MONEY.toCents(v),
    "the adaptive reader's cell (moneyOf)": v => { const d = SC.moneyOf(v); return d == null ? null : Math.round(d * 100); },
    "a statement cell (sourcePresets.amountCents)": v => SP.amountCents(v),
    "a connection's field (sources/field toCents)": v => FIELD.toCents(v),
  };
  for (const [name, read] of Object.entries(cellReaders)) {
    const wrong = CASES.filter(([v, c]) => read(v) !== c).map(([v, c]) => `${v}→${read(v)} (want ${c})`);
    ok(`${name} reads all ${CASES.length} cases to the cent`, wrong.length === 0, wrong);
    const guessed = ASIDE.filter(v => read(v) != null).map(v => `${v}→${read(v)}`);
    ok(`${name} guesses none of the ${ASIDE.length} it can't read`, guessed.length === 0, guessed);
  }
  const sentenceReaders = {
    "Atlas (amountFromWords)": t => AT.amountFromWords(t),
    "a voice memo (amountCentsIn)": t => VM.amountCentsIn(t),
    "an agent instruction (parseAmountCents)": t => AG.parseAmountCents(t),
  };
  for (const [name, read] of Object.entries(sentenceReaders)) {
    const wrong = SAID.filter(([t, c]) => read(t) !== c).map(([t, c]) => `${t}→${read(t)} (want ${c})`);
    ok(`${name} hears all ${SAID.length} sentences to the cent`, wrong.length === 0, wrong);
  }
  const chips = MN.suggestFromNote("She pledged $6,345.50 to the building fund", { funds: [] }) || [];
  const chipAmounts = JSON.stringify(chips).match(/6345\.5\b|634550/);
  ok("a meeting note's amount keeps its cents (parseAmount, and the note's chip)", MN.parseAmount("6,345.50", "") === 6345.5 && !!chipAmounts, [MN.parseAmount("6,345.50", ""), JSON.stringify(chips).slice(0, 200)]);
  ok("the write seam no longer strips a comma for cents: 6345,50 is refused, not $634,550", MONEY.toCents("6345,50") === null, MONEY.toCents("6345,50"));

  // ── §3 · the European rule ────────────────────────────────────────────────
  console.log("\n§3 1.234,56 only when the file's other amounts are European");
  const euFile = ["1.234,56", "40,00", "2.500,00", "75,5"];
  const usFile = ["$40.00", "1.234,56", "12.50"];
  ok("a file of European amounts is European", IS.inferAmountConvention(euFile).columnConvention === "eu", IS.inferAmountConvention(euFile));
  ok("a file with a point for cents is not", IS.inferAmountConvention(usFile).columnConvention === "us", IS.inferAmountConvention(usFile));
  const euRead = euFile.map(v => IS.normalizeMoney(v, IS.moneyOptsFor(euFile)).cents);
  ok("in a European file, 1.234,56 · 40,00 · 2.500,00 · 75,5 read to the cent", same(euRead, [123456, 4000, 250000, 7550]), euRead);
  const stray = IS.normalizeMoney("1.234,56", IS.moneyOptsFor(usFile));
  ok("in a US file, a stray 1.234,56 is set aside with its reason", stray.value === null && /European/.test(stray.warn || ""), stray);
  const amb = IS.normalizeMoney("6,345", IS.moneyOptsFor(euFile));
  ok("in a European file, 6,345 (dollars, or 6.345?) is set aside, never guessed", amb.value === null && /set aside/.test(amb.warn || ""), amb);
  const ledger = IS.buildGiftItemsFromLedger([{ Name: "A", Amount: "$6,345.50", Date: "2026-03-01" }], { donorName: "Name", amount: "Amount", date: "Date" }, "");
  ok("a workbook's gift sheet keeps the cents (it rounded to $6,346)", ledger.items && ledger.items[0] && ledger.items[0].gift && ledger.items[0].gift.amount === 6345.5, ledger.items && ledger.items[0]);

  // ── §4 · through the server ───────────────────────────────────────────────
  console.log("\n§4 through the server (org_money1)");
  const tok = await freshOrg();
  const p = await api("POST", "/donors", tok, { name: "Wren Halloway", email: "wren.halloway@money1.invalid" });
  const pid = p.body && (p.body.id || (p.body.donor && p.body.donor.id));
  const g = await api("POST", `/donors/${pid}/gifts`, tok, { type: "one-time", amount: "$6,345.50", date: "2026-03-01" });
  const stored = await q(`SELECT amount::text AS a FROM gifts WHERE org_id=$1 AND donor_id=$2`, [ORG, pid]);
  ok("a gift typed \"$6,345.50\" on the form is $6,345.50 (it was refused: \"A positive amount is required\")", (g.status === 200 || g.status === 201) && stored.length === 1 && Number(stored[0].a) === 6345.5, [g.status, g.body, stored]);
  const bad = await api("POST", `/donors/${pid}/gifts`, tok, { type: "one-time", amount: "6345,50", date: "2026-03-02" });
  ok("a gift typed \"6345,50\" is refused with a reason", bad.status === 400 && /amount/i.test(JSON.stringify(bad.body)), [bad.status, bad.body]);
  const pl = await api("POST", `/donors/${pid}/pledges`, tok, { amount: "6345,50", dueDate: "2026-12-31" });
  const plRows = await q(`SELECT amount::text AS a FROM pledges WHERE org_id=$1`, [ORG]);
  ok("a pledge typed \"6345,50\" is refused, never written (it was a $634,550 pledge)", pl.status === 400 && plRows.length === 0, [pl.status, pl.body, plRows]);
  OTHER.id = pid;   // her gift stays; the files below are counted without her

  // Every style, one person each: the cents of each gift are the file's.
  const US = [["Name", "Email", "Amount", "Date"],
    ["Alma Arkwright", "alma@money1.invalid", "$6,345.50", "2026-03-01"],
    ["Bram Bellweather", "bram@money1.invalid", "6345.5", "2026-03-02"],
    ["Cass Coldridge", "cass@money1.invalid", "6,345", "2026-03-03"],
    ["Dell Dunmore", "dell@money1.invalid", "$0.99", "2026-03-04"],
    ["Esme Elderkin", "esme@money1.invalid", "USD 75", "2026-03-05"],
    ["Fenn Foxworthy", "fenn@money1.invalid", "75.", "2026-03-06"]];
  const usWant = [634550, 634550, 634500, 99, 7500, 7500];
  const a = await importFile(tok, "money1-us", US);
  ok("the file of every US style reads without a question", a.understand.status === 200 && a.understand.body && a.understand.body.ready === true,
    [a.understand.status, JSON.stringify(a.understand.body && (a.understand.body.questions || a.understand.body.message)).slice(0, 300)]);
  ok("and imports", a.end && a.end.status !== "failed", JSON.stringify(a.end).slice(0, 300));
  const usGot = await giftCents();
  ok("every gift lands to the cent: $6,345.50 · $6,345.50 · $6,345 · $0.99 · $75 · $75", same(usGot, usWant), usGot);
  const rec = a.end && (a.end.receipt || a.end.result || a.end);
  const recCents = rec && (rec.giftCents != null ? Number(rec.giftCents) : rec.dollars != null ? MONEY.toCents(String(rec.dollars)) : null);
  ok("the receipt foots to the cent ($19,186.99)", recCents === usWant.reduce((s, c) => s + c, 0), JSON.stringify(rec).slice(0, 300));
  let agree = null;
  try { const { assertSurfacesAgree } = require("./lib/surfacesAgree"); await assertSurfacesAgree(ORG, { token: tok, label: "after the money1 import" }); agree = true; }
  catch (e) { agree = String(e && e.message || e).slice(0, 600); }
  ok("every surface agrees with the rows (assertSurfacesAgree)", agree === true, agree);
  const undo = await api("POST", `/imports/${encodeURIComponent(a.importId)}/reverse`, tok);
  let left = -1;
  for (let i = 0; i < 30; i++) {
    left = (await giftCents()).length;
    if (!left) break;
    await new Promise(r => setTimeout(r, 1000));
  }
  ok("Undo takes every gift back out", (undo.status === 200 || undo.status === 202) && left === 0, [undo.status, left]);

  // A European file: comma for cents, dots or spaces for thousands.
  const EU = [["Name", "Email", "Amount", "Date"],
    ["Gale Greythorn", "gale@money1.invalid", "1.234,56", "2026-04-01"],
    ["Hale Hartwick", "hale@money1.invalid", "40,00", "2026-04-02"],
    ["Ivo Inchcombe", "ivo@money1.invalid", " 1 200,00 ", "2026-04-03"],
    ["Juno Jessamy", "juno@money1.invalid", "2.500,00", "2026-04-04"]];
  const before = await giftCents();
  const e = await importFile(tok, "money1-eu", EU);
  const euNew = await giftCents(); for (const c of before) { const k = euNew.indexOf(c); if (k >= 0) euNew.splice(k, 1); }
  ok("a European file lands to the cent: 1.234,56 · 40,00 · 1 200,00 · 2.500,00", e.end && same(euNew, [123456, 4000, 120000, 250000]),
    [e.understand.status, JSON.stringify(e.understand.body && e.understand.body.questions).slice(0, 200), euNew]);
  if (e.importId) await api("POST", `/imports/${encodeURIComponent(e.importId)}/reverse`, tok);

  // A US file with one European amount: asked, and on "a point for cents" the stray one is set aside.
  const MIX = [["Name", "Email", "Amount", "Date"],
    ["Kit Kestrel", "kit@money1.invalid", "$40.00", "2026-05-01"],
    ["Lark Lindqvist", "lark@money1.invalid", "1.234,56", "2026-05-02"],
    ["Moss Merriweather", "moss@money1.invalid", "$12.50", "2026-05-03"]];
  const b4 = await giftCents();
  const m = await importFile(tok, "money1-mixed", MIX, { numberFormat: "us" });
  const mixNew = (await giftCents()).slice(); for (const c of b4) { const k = mixNew.indexOf(c); if (k >= 0) mixNew.splice(k, 1); }
  ok("a US file's stray 1.234,56 is set aside, never guessed: only $40.00 and $12.50 land", m.end && same(mixNew, [4000, 1250]), [JSON.stringify(m.end).slice(0, 300), mixNew]);
  const mrec = m.end && (m.end.receipt || m.end.result || m.end);
  ok("and the receipt says it was set aside", /set aside|not read|1\.234,56/i.test(JSON.stringify(mrec || {})), JSON.stringify(mrec).slice(0, 400));
  if (m.importId) await api("POST", `/imports/${encodeURIComponent(m.importId)}/reverse`, tok);

  // ── §4b · rows stored before MONEY-1: the census finds them, the repair puts the cents back ──
  console.log("\n§4b a gift stored as $6,345 whose note says $6,345.50: the census and the repair");
  const old = await api("POST", `/donors/${pid}/gifts`, tok, { type: "one-time", amount: "6345", date: "2026-02-01", notes: "Cheque for $6,345.50 at the spring dinner" });
  const oldId = old.body && (old.body.gift || old.body).id;
  const { execFileSync } = require("child_process");
  const sh = (file, args = []) => { try { return execFileSync(process.execPath, [path.join(__dirname, "..", "scripts", "ops", file), ...args], { env: process.env, encoding: "utf8" }); } catch (e) { return String(e.stdout || "") + String(e.stderr || e.message); } };
  const census = sh("money1-cents-census-readonly.js");
  ok("the census counts it by org, with no name: org_money1, 1 gift from its note", /org_money1\s+gifts 1 \(receipt 0, note 1, atlas 0/.test(census) && !/Wren|Halloway/.test(census), census.slice(0, 600));
  const dry = sh("money1-cents-repair.js", ["--org=" + ORG]);
  const afterDry = await q(`SELECT amount::text AS a FROM gifts WHERE org_id=$1 AND id=$2`, [ORG, oldId]);
  ok("the repair's dry run lists it ($6,345.00 → $6,345.50) and writes nothing", /\$6,345\.00 → \$6,345\.50/.test(dry) && /Dry run, nothing written/.test(dry) && Number(afterDry[0].a) === 6345, [dry.slice(0, 400), afterDry]);
  const app = sh("money1-cents-repair.js", ["--org=" + ORG, "--apply"]);
  const [gNow] = await q(`SELECT amount::text AS a FROM gifts WHERE org_id=$1 AND id=$2`, [ORG, oldId]);
  const [ftNow] = await q(`SELECT amount::text AS a FROM fin_transactions WHERE org_id=$1 AND gift_id=$2`, [ORG, oldId]);
  const [dNow] = await q(`SELECT total_giving::text AS t FROM donors WHERE org_id=$1 AND id=$2`, [ORG, pid]);
  const [audit] = await q(`SELECT summary FROM fin_audit_log WHERE org_id=$1 AND action='money1 cents repair'`, [ORG]);
  ok("--apply puts the gift, its ledger row and her lifetime total back to the cent, with one audit row",
    Number(gNow.a) === 6345.5 && (!ftNow || Number(ftNow.a) === 6345.5) && Number(dNow.t) === 12691 && !!audit, [app.slice(0, 400), gNow, ftNow, dNow, audit]);
  ok("a second census finds nothing left in this org", !/org_money1/.test(sh("money1-cents-census-readonly.js")), null);

  // ── §6 · FIX-70 item 4: a typed amount is never changed ─────────────────
  // Jarvis, 18 Dec: "abc123" saved $123 and "xyz45" saved $45. Every write that takes an amount refuses one it can't
  // read, with a plain sentence, and writes nothing. tests/lib/money1Boxes.js walks the boxes themselves.
  console.log("\n§6 a typed amount that isn't one saves nothing, at every door (org_money1)");
  const read = (() => { try { return require("../shared/numbers/typedAmount").readTyped; } catch { return () => ({}); } })();
  const TYPED = [["$1,250.00", 125000], ["1250", 125000], [" 40 ", 4000], ["0.99", 99], ["-5", -500], ["12.5", 1250], ["$ 75", 7500]];
  ok("a box reads $1,250.00 · 1250 · 40 · 0.99 · 12.5 as they are", same(TYPED.map(([v]) => read(v).cents), TYPED.map(([, c]) => c)), TYPED.map(([v]) => read(v)));
  const JUNK = ["abc123", "xyz45", "12abc", "5k", "1,2,3", "12.345", "1e5", "$", "--5", "USD 75"];
  ok("and says what is wrong with abc123 · xyz45 · 12abc and their like, never a number", JUNK.every(v => /^Type the amount in numbers/.test(read(v).problem || "") && read(v).cents === undefined), JUNK.map(v => read(v)));
  { // A page of spaces held the reader for 14 seconds (CodeQL js/polynomial-redos): text that long is refused before any pattern runs.
    const t0 = performance.now(), long = ["1" + "\t".repeat(100000) + "x", "5" + " ".repeat(100000) + "USDx"].map(v => [AMOUNT.readAmount(v).cents, !!read(v).problem]);
    ok("100,000 spaces in an amount is refused at once, in a file and in a box", same(long, [[null, true], [null, true]]) && performance.now() - t0 < 1000, { ms: Math.round(performance.now() - t0), long });
  }
  ok("an empty box is blank, not a problem", read("").blank === true && read("  ").blank === true && read(null).blank === true, read(""));

  const lvl = await api("POST", "/membership-levels", tok, { name: "Friend", price: "50", fmv: "", term: "12_months", scope: "individual" });
  const lvlId = lvl.body && lvl.body.id;
  const gp = await api("POST", "/giving-pages", tok, { title: "Roof fund", goalAmount: "5000" });
  const gpId = gp.body && (gp.body.id || (gp.body.page && gp.body.page.id));
  const ev = await api("POST", "/events", tok, { name: "Spring supper", eventType: "dinner", date: "2027-04-10" });
  const evId = ev.body && (ev.body.id || (ev.body.event && ev.body.event.id));
  const keep = await api("POST", `/donors/${pid}/pledges`, tok, { amount: "300", dueDate: "2026-12-31" });
  const keepId = keep.body && (keep.body.id || (keep.body.pledge && keep.body.pledge.id));
  ok("a level, a page, an event and a pledge to try them on", !!(lvlId && gpId && evId && keepId), [lvl.body, gp.body, ev.body, keep.body].map(x => JSON.stringify(x).slice(0, 120)));
  const aGift = (await q(`SELECT id FROM gifts WHERE org_id=$1 AND donor_id=$2 ORDER BY amount DESC LIMIT 1`, [ORG, pid]))[0].id;
  const DOORS = [
    ["a gift", "POST", `/donors/${pid}/gifts`, a => ({ type: "one-time", amount: a, date: "2026-03-04" })],
    ["a gift's edit", "PUT", `/gifts/${aGift}`, a => ({ amount: a })],
    ["a refund", "POST", `/gifts/${aGift}/refund`, a => ({ amount: a, date: "2026-03-05", reason: "test" })],
    ["a pledge", "POST", `/donors/${pid}/pledges`, a => ({ amount: a, dueDate: "2026-12-31" })],
    ["a pledge's edit", "PUT", `/pledges/${keepId}`, a => ({ amount: a, dueDate: "2026-12-31" })],
    ["a pledge's payments", "PUT", `/pledges/${keepId}/installments`, a => ({ installments: [{ dueDate: "2026-12-31", amount: a }] })],
    ["the organization's goal", "POST", "/goals", a => ({ label: "Annual fund", goalAmount: a, goalType: "total_raised", periodStart: "2026-01-01", periodEnd: "2026-12-31" })],
    ["a campaign's goal", "POST", "/fundraising/campaigns", a => ({ name: "Boathouse", goalAmount: a })],
    ["a giving page's goal", "PUT", `/giving-pages/${gpId}`, a => ({ title: "Roof fund", goalAmount: a })],
    ["a membership level", "POST", "/membership-levels", a => ({ name: "Patron", price: a, fmv: "0", term: "12_months", scope: "individual" })],
    ["a level's edit", "PUT", `/membership-levels/${lvlId}`, a => ({ name: "Friend", price: a })],
    ["what a level is worth", "PUT", `/membership-levels/${lvlId}`, a => ({ name: "Friend", fmv: a })],
    ["an event's ticket", "POST", `/events/${evId}/levels`, a => ({ kind: "ticket", name: "Dinner", price: a })],
    ["an event's goal", "PUT", `/events/${evId}`, a => ({ name: "Spring supper", goalAmount: a })],
    ["a grant's ask", "POST", "/grants", a => ({ funder: "Meridian Foundation", amount: a, status: "prospect" })],
    ["an ask", "POST", `/donors/${pid}/opportunities`, a => ({ name: "Ask", targetAmount: a })],
    ["a planned gift", "POST", `/donors/${pid}/planned-gifts`, a => ({ type: "bequest", estimated_value: a })],
    ["a plan's payment", "POST", `/donors/${pid}/offline-plans`, a => ({ amount: a, frequency: "monthly", startDate: "2026-12-01" })],
    ["the major-gift lines", "PUT", "/settings/giving-levels", a => ({ mid: a, major: "2500" })],
    ["the gift check", "PUT", "/settings/gift-check", a => ({ over: a })],
    ["the calls floor", "PUT", "/settings/call-floor", a => ({ amount: a })],
    ["other income", "PATCH", `/orgs/${ORG}`, a => ({ otherIncomeThisYear: a })],
    ["Gave more than (statements)", "POST", "/receipts/year-end-run", a => ({ year: 2026, over: a, dryRun: true })],
  ];
  // Every money column of every table this organization has rows in, added up: what a write would move.
  const COLS = await q(`SELECT c.table_name AS t, c.column_name AS c FROM information_schema.columns c
    JOIN information_schema.columns o ON o.table_name=c.table_name AND o.table_schema=c.table_schema AND o.column_name='org_id'
    JOIN information_schema.tables b ON b.table_name=c.table_name AND b.table_schema=c.table_schema AND b.table_type='BASE TABLE'
    WHERE c.table_schema='public' AND c.data_type IN ('numeric','integer','bigint','double precision') AND c.column_name ~ '(amount|price|fmv|goal|value|target|floor|over|mid|major|cents|revenue|cost)'
      AND c.table_name !~ '(audit|log|jobs|summary|changes|cache)'`);
  const sums = COLS.map(x => `SELECT '${x.t}.${x.c}' AS k, COUNT(*)::int AS n, COALESCE(SUM("${x.c}"),0)::text AS s FROM "${x.t}" WHERE org_id=$1`).join(" UNION ALL ");
  const written = async () => JSON.stringify((await q(`SELECT * FROM (${sums}) x WHERE n>0 ORDER BY k`, [ORG])));   // one statement: a read that fails is an error, never "nothing"
  for (const [what, method, url, body] of DOORS) {
    const before6 = await written(), says = [];
    for (const typed of ["abc123", "xyz45", "12abc"]) says.push(await api(method, url, tok, body(typed)));
    const after6 = await written();
    const said = r => String((r.body && (r.body.sentence || r.body.message || r.body.error)) || "");
    ok(`${what}: abc123, xyz45 and 12abc are each refused in words, and nothing is written`,
      says.every(r => r.status === 400 && /not a real amount/.test(said(r)) && /Nothing was saved/.test(said(r))) && before6 === after6,
      [says.map(r => [r.status, said(r).slice(0, 110)]), before6 === after6 ? "no row moved" : "ROWS MOVED"]);
  }
  const good = await api("POST", "/fundraising/campaigns", tok, { name: "Boathouse", goalAmount: "$1,250.00" });
  const [camp] = await q(`SELECT goal_amount::text AS g FROM campaigns WHERE org_id=$1 AND name='Boathouse'`, [ORG]).catch(() => [null]);
  const goodGoal = await api("POST", "/goals", tok, { label: "Annual fund", goalAmount: "1,250", goalType: "total_raised", periodStart: "2026-01-01", periodEnd: "2026-12-31" });
  const [gl] = await q(`SELECT goal_amount::text AS g FROM fundraising_goals WHERE org_id=$1`, [ORG]);
  ok("real amounts still save as typed: \"$1,250.00\" for a campaign and \"1,250\" for the goal are $1,250 (the goal was $1)",
    good.status < 300 && camp && Number(camp.g) === 1250 && goodGoal.status < 300 && gl && Number(gl.g) === 1250, [good.status, camp, goodGoal.status, gl]);

  const map = await api("POST", "/statement-mappings", tok, { name: "Bank file", mapping: { date: "Posting Date", amount: "Amount", donorName: "Description" } });
  const TA = require("../server/money/typedAmounts"), sent = { mapping: { amount: "Amount" }, installments: [{ amount: "$1,250.00" }], amountCents: "abc" };
  ok("a saved column mapping (amount: \"Amount\") isn't an amount, a nested one is read, and cents sent as letters are refused",
    !/not a real amount/.test(JSON.stringify(map.body)) && JSON.stringify(TA.readAmounts(sent)) === JSON.stringify({ field: "amountCents", value: "abc" }) && sent.installments[0].amount === "1250", [map.status, map.body, sent]);

  await require("./lib/money1Boxes").walk({ org: ORG, email: "money1@test.local", password: "loadtest1234", donorId: pid, written });

  // ── §5 · the planted defect ───────────────────────────────────────────────
  console.log("\n§5 the planted defect: drop the cents in the one reader");
  const numbers = path.join(__dirname, "..", "shared", "numbers"), read1 = f => fs.readFileSync(path.join(numbers, f), "utf8");
  const src = read1("typedAmount.js");   // FIX-70: the digits to cents live here, and amount.js reads through it
  const planted = src.replace(`let c = w * 100 + Number((f + "00").slice(0, 2));`, "let c = w * 100;");
  ok("the plant applies (the line it changes is still the reader's)", planted !== src, null);
  const digits = new Module("planted-digits"), mod = new Module("planted-amount");
  digits._compile(planted, path.join(numbers, "typedAmount.planted.js"));
  mod.require = id => id === "./typedAmount" ? digits.exports : require(id);
  mod._compile(read1("amount.js"), path.join(numbers, "amount.planted.js"));
  const red = CASES.filter(([v, c]) => mod.exports.readAmount(v).cents !== c).map(([v]) => v);
  // Three of the nine carry cents ($6,345.50, 6345.5, $0.99): each of them must go red.
  ok(`with its cents dropped, §1 goes red (${red.length} of ${CASES.length} cases wrong, every one that carries cents)`, same(red.map(v => CASES.findIndex(c => c[0] === v)), [0, 1, 5]), red);
  const redAtlas = mod.exports.amountInText("She gave $6,345.50").cents;
  ok("and Atlas's sentence would read $6,345 again", redAtlas === 634500, redAtlas);
})().catch(e => ok("the suite ran to the end (threw: " + String(e && e.stack || e).slice(0, 400) + ")", false))
  .then(async () => { await closeDb().catch(() => {}); summary(); });
