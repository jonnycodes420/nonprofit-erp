// tests/lib/migrateFiles.js · MIGRATE-1. ONE OLD SYSTEM'S EXPORT AND ITS OWN SUMMARY REPORTS, MADE UP.
//
// The export is the first people and gifts of the full-size made-up export (fixtures/import/systems-full, IMPORT-12),
// with four differences planted: a gift entered twice, a refund, a gift dated ahead, and $12.34 the report has and no
// row does. The reports are added up here from the rows as written, the way that system prints them: gross of refunds,
// soft credits and pledges left out. Nothing here asks Steward what it read.
"use strict";
const fs = require("fs");
const path = require("path");
const DIR = path.join(__dirname, "..", "fixtures", "import", "systems-full");

function parse(text) {
  const out = []; let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += c; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true; else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n") { row.push(cell); out.push(row); row = []; cell = ""; } else if (c !== "\r") cell += c;
  }
  if (cell || row.length) { row.push(cell); out.push(row); }
  return out;
}
const csv = rows => rows.map(r => r.map(c => (/[",\n]/.test(String(c)) ? `"${String(c).replace(/"/g, '""')}"` : c)).join(",")).join("\n") + "\n";
const centsOf = s => Math.round(Number(String(s).replace(/[$,]/g, "")) * 100);
const money = c => (c / 100).toFixed(2);
const read = f => parse(fs.readFileSync(path.join(DIR, f), "utf8"));

const UNEXPLAINED = 1234, FUTURE = 75000, TWICE = 32500, REFUND = 18000;

// → { system, sheets: [{ name, grid }], files: [{ name, text }], reports: { summary, byFund, top }, expect }
function donorPerfect({ people = 120 } = {}) {
  const [dh, ...dr] = read("donorperfect-donors.csv"), [gh, ...gr] = read("donorperfect-gifts.csv"), at = h => gh.indexOf(h);
  const donors = dr.slice(0, people), ids = new Set(donors.map(r => r[0])), gifts = gr.filter(r => ids.has(r[at("DONOR_ID")]));
  const one = donors.find(r => r[1]), g = (id, date, amount, type, note) => { const r = gh.map(() => ""); Object.assign(r, { [at("GIFT_ID")]: id, [at("DONOR_ID")]: one[0], [at("FIRST_NAME")]: one[1], [at("LAST_NAME")]: one[2],
    [at("RECORD_TYPE")]: type, [at("GIFT_DATE")]: date, [at("AMOUNT")]: amount, [at("GL_CODE")]: "GEN", [at("GIFT_TYPE")]: "CK", [at("SPLIT_GIFT")]: "N", [at("PLEDGE_PAYMENT")]: "N", [at("GIFT_NARRATIVE")]: note || "" }); return r; };
  const twice = g("390001", "03/14/2025", money(TWICE), "G");
  gifts.push(twice, twice.slice(), g("390003", "04/02/2025", money(REFUND), "G"), g("390004", "04/20/2025", money(-REFUND), "G", "Refund of gift 390003"), g("390005", "12/15/2031", money(FUTURE), "G"));
  const rows = gifts.filter(r => r[at("RECORD_TYPE")] === "G").map(r => ({ donor: r[at("DONOR_ID")], name: `${r[at("FIRST_NAME")]} ${r[at("LAST_NAME")]}`.trim(), year: Number(r[at("GIFT_DATE")].slice(-4)), cents: centsOf(r[at("AMOUNT")]), fund: r[at("GL_CODE")] }));
  return pack("DonorPerfect", [{ name: "donorperfect-donors", rows: [dh, ...donors] }, { name: "donorperfect-gifts", rows: [gh, ...gifts] }], rows, "Donor ID");
}
function bloomerang({ people = 120 } = {}) {
  const [dh, ...dr] = read("bloomerang-constituents.csv"), [gh, ...gr] = read("bloomerang-transactions.csv"), at = h => gh.indexOf(h), idc = dh.indexOf("Account Number");
  const donors = dr.slice(0, people), ids = new Set(donors.map(r => r[idc])), gifts = gr.filter(r => ids.has(r[at("Account Number")]));
  const one = gifts.find(r => r[at("Type")] === "Donation"), g = (id, date, cents, x = {}) => { const r = gh.map(() => ""); Object.assign(r, { [at("Transaction Number")]: id, [at("Account Number")]: one[at("Account Number")], [at("Name")]: one[at("Name")],
    [at("Date")]: date, [at("Amount")]: `$${money(cents)}`, [at("Type")]: "Donation", [at("Method")]: "Check", [at("Fund")]: "General Operating", [at("Has Tribute")]: "False", [at("Is Refunded")]: "False" });
    for (const [k, v] of Object.entries(x)) r[at(k)] = v; return r; };
  const twice = g("590001", "3/14/2025", TWICE);
  gifts.push(twice, twice.slice(), g("590003", "4/2/2025", REFUND, { "Is Refunded": "True", "Refund Date": "4/20/2025" }), g("590005", "12/15/2031", FUTURE));
  const rows = gifts.filter(r => r[at("Type")] !== "Pledge").map(r => ({ donor: r[at("Account Number")], name: r[at("Name")], year: Number(r[at("Date")].slice(-4)), cents: centsOf(r[at("Amount")]), fund: r[at("Fund")] }));
  return pack("Bloomerang", [{ name: "bloomerang-constituents", rows: [dh, ...donors] }, { name: "bloomerang-transactions", rows: [gh, ...gifts] }], rows, "Account Number");
}

// What that system's own reports print: every gift entered, nothing taken off for a refund, and $12.34 more than the rows.
function pack(system, files, rows, idHead) {
  const gifts = rows.filter(r => r.cents > 0), by = k => { const m = new Map(); for (const g of gifts) { const x = m.get(g[k]) || { cents: 0, n: 0, people: new Set(), name: g.name }; x.cents += g.cents; x.n++; x.people.add(g.donor); m.set(g[k], x); } return m; };
  const years = [...by("year")].sort((a, b) => a[0] - b[0]), funds = [...by("fund")].sort(), top = [...by("donor")].sort((a, b) => b[1].cents - a[1].cents || (a[0] < b[0] ? -1 : 1)).slice(0, 25);
  const last = years.find(([y]) => y === 2025); last[1].cents += UNEXPLAINED;
  const total = gifts.reduce((n, g) => n + g.cents, 0) + UNEXPLAINED, people = new Set(gifts.map(g => g.donor)).size;
  return {
    system, files: files.map(f => ({ name: `${f.name}.csv`, text: csv(f.rows) })), total, gifts: gifts.length, people,
    reports: {
      summary: { fileName: `${system} Giving Summary.csv`, text: csv([["Year", "Number of Gifts", "Number of Donors", "Total Amount"], ...years.map(([y, x]) => [y, x.n, x.people.size, money(x.cents)]), ["Grand Total", gifts.length, people, money(total)]]) },
      byFund: { fileName: `${system} Giving by Fund.csv`, text: csv([["Fund", "Total Amount"], ...funds.map(([f, x]) => [f, money(x.cents)])]) },
      top: { fileName: `${system} Top Donors.csv`, text: csv([["Rank", idHead, "Donor Name", "Total Amount"], ...top.map(([id, x], i) => [i + 1, id, x.name, money(x.cents)])]) },
    },
  };
}

module.exports = { donorPerfect, bloomerang, parse, csv, UNEXPLAINED, FUTURE, TWICE, REFUND };
