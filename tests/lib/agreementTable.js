// tests/lib/agreementTable.js · AGREE-1 item 2. THE AGREEMENT'S PRICE TABLE, READ BACK.
//
// The Customer Agreement (legal/customer-agreement.md) is the one surface that writes its prices
// down by hand: it is a contract, so its words are fixed per version and can't read
// shared/pricing.js at runtime. This reads its §2 table and its record rule back out of the text and
// says, row by row, where they differ from shared/pricing.js (the prices) and
// shared/numbers/records.js (the record window). An empty list is agreement.
//
// The fleet, night of 2 to 3 Dec 2026: the Agreement still said $299 for up to 2,500 records while
// Billing, reading pricing.js, said $399. tests/agree1-contract.test.js holds it; assertSurfacesAgree's
// "agreement" check (tests/lib/agree1Checks.js) uses the same reader against Billing and /ops.
"use strict";

const NUMBER_WORDS = { 1: "one", 2: "two", 3: "three", 6: "six", 10: "ten", 11: "eleven", 12: "twelve", 24: "twenty-four" };
const dollars = s => {
  const m = /^\$([\d,]+)$/.exec(String(s || "").trim());
  return m ? Number(m[1].replace(/,/g, "")) : null;
};
const count = s => {
  const m = /([\d,]+)/.exec(String(s || ""));
  return m ? Number(m[1].replace(/,/g, "")) : null;
};

// The §2 table, as rows: { label, upTo | over, monthly, yearly, setup } (dollars, or the words).
function readTable(markdown) {
  const lines = String(markdown || "").split("\n");
  const head = lines.findIndex(l => /^\|\s*Records\s*\|\s*Monthly\s*\|\s*Yearly\s*\|\s*One-time setup\s*\|/.test(l));
  if (head < 0) return null;
  const rows = [];
  for (let i = head + 2; i < lines.length && /^\|/.test(lines[i]); i++) {
    const [label, monthly, yearly, setup] = lines[i].split("|").slice(1, -1).map(c => c.trim());
    rows.push({ label, upTo: /^Up to /.test(label) ? count(label) : null, over: /^Over /.test(label) ? count(label) : null,
      monthly: dollars(monthly) ?? monthly, yearly: dollars(yearly) ?? yearly, setup: dollars(setup) ?? setup });
  }
  return rows;
}

// Every place the Agreement's §2 and the code disagree, as sentences. `P` is shared/pricing.js (ESM,
// loaded by the caller), `R` is shared/numbers/records.js.
function differences(markdown, P, R) {
  const out = [];
  const rows = readTable(markdown);
  if (!rows) return ["the Agreement has no Records | Monthly | Yearly | One-time setup table"];
  if (rows.length !== P.BANDS.length + 1) out.push(`the Agreement's table has ${rows.length} rows; pricing.js has ${P.BANDS.length} bands and the quote row`);
  P.BANDS.forEach((b, i) => {
    const r = rows[i];
    if (!r) return;
    const want = { upTo: b.maxRecords, monthly: b.monthlyUsd, yearly: P.annualUsd(b.monthlyUsd), setup: b.setupUsd };
    for (const k of Object.keys(want)) {
      if (r[k] !== want[k]) out.push(`the Agreement's "${r.label}" row says ${k} ${JSON.stringify(r[k])}; pricing.js (${b.id}) says ${want[k]}`);
    }
  });
  const last = rows[P.BANDS.length];
  if (last) {
    const top = P.BANDS[P.BANDS.length - 1].maxRecords;
    if (last.over !== top || last.monthly !== "Talk to us" || last.yearly !== "Talk to us" || last.setup !== "Quoted")
      out.push(`the Agreement's last row is "${[last.label, last.monthly, last.yearly, last.setup].join(" | ")}"; pricing.js quotes over ${top.toLocaleString("en-US")} records (Talk to us, Quoted)`);
  }
  const flat = String(markdown).replace(/\s+/g, " ");
  const word = NUMBER_WORDS[P.ANNUAL_MONTHS];
  if (!flat.includes(`Paying yearly is ${word} times the monthly price`))
    out.push(`the Agreement doesn't say "Paying yearly is ${word} times the monthly price" (pricing.js ANNUAL_MONTHS = ${P.ANNUAL_MONTHS})`);
  const rule = /A record is a person or organization with at least one gift in Steward in the last (\d+) months\./.exec(flat);
  if (!rule) out.push("the Agreement's record rule names no window (\"…at least one gift in Steward in the last N months.\")");
  else if (Number(rule[1]) !== R.MONTHS) out.push(`the Agreement's record rule says the last ${rule[1]} months; records.js counts the last ${R.MONTHS}`);
  return out;
}

// The row a band is on, by its record ceiling.
const rowFor = (markdown, maxRecords) => (readTable(markdown) || []).find(r => r.upTo === maxRecords) || null;

module.exports = { readTable, differences, rowFor };
