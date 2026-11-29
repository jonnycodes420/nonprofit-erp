// tests/fixtures/import/gauntlet/round2/make.cjs · IMPORT-14. ROUND 2 OF THE IMPORT STRESS TEST.
//
// Jarvis's round 2 (27 Nov) found the machinery around an import failing where a
// migration depends on it. His files were not on this Mac, so this writes files
// of the same shapes from the brief's description (made-up names; the brief's
// test names Scale2000 Donor, Renée Lacroix, Pete, Sam, Sue, Fran), and computes
// each key from the rows it writes, never from the reader.
//
// Batch A (committed, small):
//   a1-european-utf16.csv   UTF-16LE with a BOM, semicolons, 1.234,56 amounts, 15.03.2026 dates, a currency column
//   a2-plain-pledges.csv    a plain file: Type says Pledge / Payment; a Soft Credit column naming Sue, who is on no row
//   a3-funds.csv            two funds the org doesn't have (one a misspelling of an existing one)
//   a4-bloomerang.csv       Bloomerang's transactions, with Transaction Fund and Transaction Campaign
//   a5-utf8-bom.csv         UTF-8 with a BOM, commas, accented names
//   a6-windows1252.csv      Windows-1252 bytes (é is 0xE9), commas
//   a7-tabs.tsv             tab-delimited
//   a8-unreadable.csv       bytes that are no text encoding: refused in one sentence
// The scale files (written on demand into .generated/round2/, never committed):
//   s25k.csv   1,000 people "Scale1000 Donor NNNN", 25 gifts each (25,000 rows)
//   s100k.csv  2,000 people "Scale2000 Donor NNNN", 50 gifts each (100,000 rows), different names and emails
//
// node tests/fixtures/import/gauntlet/round2/make.cjs [--scale]   writes Batch A and expected.json (and the scale files)
"use strict";
const fs = require("fs");
const path = require("path");

const DIR = __dirname;
const GEN = path.join(__dirname, "..", "..", "..", "..", "..", ".generated", "round2");
const csvLine = cells => cells.map(c => { const s = String(c ?? ""); return /[",\n;\t]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join(",");
const cents = d => Math.round(Number(d) * 100);

// ── Batch A ─────────────────────────────────────────────────────────────────
const A1 = [
  ["Nom", "Email", "Date", "Montant", "Devise"],
  ["Renée Lacroix", "renee.lacroix@exemple.test", "15.03.2026", "1.234,56", "EUR"],
  ["Émile Garnier", "emile.garnier@exemple.test", "02.04.2026", "250,00", "EUR"],
  ["Zoé Marchand", "zoe.marchand@exemple.test", "28.02.2026", "12.500,00", "EUR"],
  ["Loïc Bernard", "loic.bernard@exemple.test", "31.01.2026", "75,50", "EUR"],
];
function a1Bytes() {
  const text = A1.map(r => r.join(";")).join("\r\n") + "\r\n";
  return Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, "utf16le")]);
}
const A2 = [
  ["Name", "Email", "Date", "Amount", "Type", "Soft Credit"],
  ["Pete Hollander", "pete.hollander@round2.test", "2026-02-01", "600.00", "Pledge", ""],
  ["Pete Hollander", "pete.hollander@round2.test", "2026-03-01", "200.00", "Payment", ""],
  ["Sam Okafor", "sam.okafor@round2.test", "2026-03-10", "150.00", "Gift", "Sue Okafor"],
  ["Tara Wells", "tara.wells@round2.test", "2026-03-12", "80.00", "Gift", ""],
];
const A3 = [
  ["Name", "Email", "Date", "Amount", "Fund"],
  ["Fran Delacroix", "fran.d@round2.test", "2026-04-02", "300.00", "Fund That Does Not Exist 2099"],
  ["Gus Templeton", "gus.t@round2.test", "2026-04-03", "125.00", "Buidling Fund"],
  ["Hal Pruitt", "hal.p@round2.test", "2026-04-04", "60.00", "Building Fund"],
];
const A4 = [
  ["Account Number", "First Name", "Last Name", "Email Address", "Transaction Number", "Date", "Amount", "Method", "Transaction Fund", "Transaction Campaign", "Appeal", "Type"],
  ["B-1001", "Iris", "Calloway", "iris.c@round2.test", "T-5001", "2026-05-01", "500.00", "Check", "Building Fund", "Spring Drive 2026", "Spring Letter", "Donation"],
  ["B-1002", "Jonah", "Peretz", "jonah.p@round2.test", "T-5002", "2026-05-02", "45.00", "Credit Card", "General Fund", "Spring Drive 2026", "Spring Email", "Donation"],
  ["B-1003", "Kira", "Lindqvist", "kira.l@round2.test", "T-5003", "2026-05-03", "1000.00", "Check", "Building Fund", "Capital Campaign", "Board Ask", "Donation"],
];
const A5 = [
  ["Name", "Email", "Date", "Amount"],
  ["José Núñez", "jose.nunez@round2.test", "2026-06-01", "40.00"],
  ["Søren Åberg", "soren.aberg@round2.test", "2026-06-02", "65.00"],
];
const A6 = [
  ["Name", "Email", "Date", "Amount"],
  ["Hélène Côté", "helene.cote@round2.test", "2026-06-10", "90.00"],
  ["François Lefèvre", "francois.lefevre@round2.test", "2026-06-11", "110.00"],
];
// Windows-1252 for the letters these names use (Latin-1 agrees on them)
const cp1252 = text => Buffer.from([...text].map(ch => { const c = ch.charCodeAt(0); if (c > 255) throw new Error("not in cp1252: " + ch); return c; }));
const A7 = [
  ["Name", "Email", "Date", "Amount"],
  ["Uma Fairbanks", "uma.f@round2.test", "2026-07-01", "35.00"],
  ["Vic Ostrowski", "vic.o@round2.test", "2026-07-02", "1,250.00"],
];
function a8Bytes() {
  // no BOM, not UTF-8, not text: a zip-like run of control bytes with a few letters
  const b = Buffer.alloc(600);
  for (let i = 0; i < b.length; i++) b[i] = (i * 73 + 11) % 256 < 32 ? (i * 7) % 32 : (i * 151 + 3) % 256;
  b[0] = 0x00; b[1] = 0x81; b[2] = 0x8d; b[3] = 0x00;
  return b;
}

function batchA() {
  return {
    "a1-european-utf16.csv": a1Bytes(),
    "a2-plain-pledges.csv": Buffer.from(A2.map(csvLine).join("\n") + "\n", "utf8"),
    "a3-funds.csv": Buffer.from(A3.map(csvLine).join("\n") + "\n", "utf8"),
    "a4-bloomerang.csv": Buffer.from(A4.map(csvLine).join("\n") + "\n", "utf8"),
    "a5-utf8-bom.csv": Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(A5.map(csvLine).join("\r\n") + "\r\n", "utf8")]),
    "a6-windows1252.csv": cp1252(A6.map(csvLine).join("\r\n") + "\r\n"),
    "a7-tabs.tsv": Buffer.from(A7.map(r => r.join("\t")).join("\n") + "\n", "utf8"),
    "a8-unreadable.csv": a8Bytes(),
  };
}

// ── the scale files ─────────────────────────────────────────────────────────
const pad = (k, w = 4) => String(k).padStart(w, "0");
// a day from 2024-01-01 to 2026-10-31, the same for the same (person, gift)
const DAY0 = Date.UTC(2024, 0, 1), DAYS = Math.round((Date.UTC(2026, 9, 31) - DAY0) / 864e5);
const dayOf = (i, k, per) => new Date(DAY0 + Math.floor(((k + 0.5) / per) * DAYS + (i % 7)) * 864e5).toISOString().slice(0, 10);
const giftCents = (i, k) => 500 + ((i * 37 + k * 11) % 50) * 100;   // $5 .. $54
function scaleRows(tag, people, per) {
  const rows = [["Name", "Email", "Date", "Amount", "Fund"]];
  let total = 0;
  for (let i = 1; i <= people; i++) {
    const name = `${tag} Donor ${pad(i)}`, email = `${tag.toLowerCase()}-${pad(i)}@scale.round2.test`;
    for (let k = 0; k < per; k++) { const c = giftCents(i, k); total += c; rows.push([name, email, dayOf(i, k, per), (c / 100).toFixed(2), "General Fund"]); }
  }
  return { rows, key: { people, gifts: people * per, cents: total, perPerson: per } };
}
const S25 = () => scaleRows("Scale1000", 1000, 25);
const S100 = () => scaleRows("Scale2000", 2000, 50);
// one person's share of the 25K file (Donor 0003, the restore check)
function personKey(tag, i, per) { let c = 0; for (let k = 0; k < per; k++) c += giftCents(i, k); return { name: `${tag} Donor ${pad(i)}`, email: `${tag.toLowerCase()}-${pad(i)}@scale.round2.test`, gifts: per, cents: c }; }

function key() {
  const sum = (rows, col) => rows.slice(1).reduce((a, r) => a + cents(r[col]), 0);
  return {
    a1: { rows: 4, gifts: 4, renee: { name: "Renée Lacroix", cents: 123456, date: "2026-03-15", currency: "EUR" }, cents: 123456 + 25000 + 1250000 + 7550 },
    a2: { pledges: 1, pete: { pledgeCents: 60000, paymentCents: 20000, openCents: 40000 }, gifts: 3, giftCents: 20000 + 15000 + 8000,
          softCredit: { from: "Sam Okafor", to: "Sue Okafor", cents: 15000 } },
    a3: { gifts: 3, cents: sum(A3, 3), newFunds: ["Fund That Does Not Exist 2099", "Buidling Fund"], closeTo: { "Buidling Fund": "Building Fund" }, existing: ["Building Fund"] },
    a4: { gifts: 3, cents: sum(A4, 6), funds: { "T-5001": "Building Fund", "T-5002": "General Fund", "T-5003": "Building Fund" },
          campaigns: { "T-5001": "Spring Drive 2026", "T-5002": "Spring Drive 2026", "T-5003": "Capital Campaign" } },
    a5: { gifts: 2, cents: 10500, names: ["José Núñez", "Søren Åberg"] },
    a6: { gifts: 2, cents: 20000, names: ["Hélène Côté", "François Lefèvre"] },
    a7: { gifts: 2, cents: 3500 + 125000, names: ["Uma Fairbanks", "Vic Ostrowski"] },
    a8: { refused: true },
    s25k: { ...S25().key, donor0003: personKey("Scale1000", 3, 25) },
    s100k: { ...S100().key },
  };
}

function writeAll({ scale = false } = {}) {
  for (const [f, b] of Object.entries(batchA())) fs.writeFileSync(path.join(DIR, f), b);
  fs.writeFileSync(path.join(DIR, "expected.json"), JSON.stringify(key(), null, 2) + "\n");
  if (scale) writeScale();
}
// The scale files, written once per checkout (git-ignored). Returns their paths.
function writeScale() {
  fs.mkdirSync(GEN, { recursive: true });
  const out = {};
  for (const [f, mk] of [["s25k.csv", S25], ["s100k.csv", S100]]) {
    const p = path.join(GEN, f);
    if (!fs.existsSync(p)) fs.writeFileSync(p, mk().rows.map(csvLine).join("\n") + "\n");
    out[f] = p;
  }
  return out;
}

module.exports = { batchA, key, writeAll, writeScale, scaleRows, S25, S100, A1, A2, A3, A4 };
if (require.main === module) { writeAll({ scale: process.argv.includes("--scale") }); console.log("round 2 written", Object.keys(batchA()).length, "files"); }
