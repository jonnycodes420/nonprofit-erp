// tests/lib/import14/funds.js · IMPORT-14 item 6. A FILE NEVER INVENTS FUNDS,
// AND A KNOWN SYSTEM'S FUND COLUMNS MAP THEMSELVES.
//
// Round 2 (27 Nov): "Fran's $300 to 'Fund That Does Not Exist 2099' landed, and
// the fund was silently created as a real fund", and Bloomerang's "Transaction
// Fund" and "Transaction Campaign" were kept as custom fields.
//
//   fundChecksPure({ ok, XLSX })  the reader alone: every system in shared/exportShapes.js
//     places its fund and campaign columns (by its own headers and the
//     "Transaction …" form), and each fake export in tests/fixtures/import/systems/
//     lands every fund-ish column on Fund or Campaign; Buidling → Building.
//   fundChecks({ ok, api, q, freshOrg, importJob, surfaces })  the server: the
//     preview lists the 2 funds and writes nothing; Import waits (409) and makes
//     no fund; answered, it makes the one she said to create and puts Buidling's
//     gift in Building Fund; Undo takes the fund it made and leaves hers.
//
// HOW IT GOES RED ON MAIN (planted, IMPORT-14 report): the commit's old
// fundIdFor made both funds unasked (no question, 3 funds after the import);
// without the shape's "transaction fund" the Bloomerang column is "keep".
// Run alone: node tests/lib/import14/funds.js (the pure half).
"use strict";
const fs = require("fs");
const path = require("path");

const SYS = path.join(__dirname, "..", "..", "fixtures", "import", "systems");
const FUNDISH = /\b(fund|campaign|designation|gl code|accounting unit)\b/i;
const NOT_FUNDISH = /\b(giving fund|fund code\b.*\bnot\b)/i;   // PayPal Giving Fund is a system's name, not a column of where money went
const PLACED = new Set(["fund", "campaign", "giftNote"]);

function csvRows(text) {
  const out = []; let row = [], cell = "", qd = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (qd) { if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') qd = false; else cell += ch; continue; }
    if (ch === '"') qd = true; else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n") { row.push(cell.replace(/\r$/, "")); out.push(row); row = []; cell = ""; } else cell += ch;
  }
  if (cell || row.length) { row.push(cell); out.push(row); }
  return out.filter(r => r.some(c => c !== ""));
}

async function fundChecksPure({ ok }) {
  console.log("\n§I14.6 a known system's fund and campaign columns place themselves (pure)");
  const ES = await import("../../../shared/exportShapes.js");
  const R = await import("../../../shared/sheetRead.js");
  const { closestFund } = require("../../../server/imports/fundsAsked");
  // every system's own fund / campaign headers, and the "Transaction …" form of each
  const misses = [];
  for (const sh of ES.EXPORT_SHAPES) {
    for (const h of new Set([...Object.keys(sh.columns), ...sh.signals])) {
      if (!FUNDISH.test(h) || NOT_FUNDISH.test(h)) continue;
      const spec = ES.shapeColumn(sh, h);
      if (!spec || !(PLACED.has(spec.role) || (spec.role === "ignore" && spec.reason))) misses.push(`${sh.key}: "${h}" → ${spec ? spec.role : "nothing"}`);
      if (spec && (spec.role === "fund" || spec.role === "campaign")) {
        const pre = ES.shapeColumn(sh, `Transaction ${h}`);
        if (!pre || pre.role !== spec.role) misses.push(`${sh.key}: "Transaction ${h}" → ${pre ? pre.role : "nothing"}`);
      }
    }
  }
  ok("§I14.6a every system in exportShapes.js places its fund and campaign headers, and their \"Transaction …\" form", misses.length === 0, JSON.stringify(misses));
  // the fake exports, through the whole reader: no fund-ish column is kept as a custom field
  const today = "2026-11-04";
  const kept = [];
  for (const f of fs.readdirSync(SYS).filter(x => x.endsWith(".csv"))) {
    const grid = csvRows(fs.readFileSync(path.join(SYS, f), "utf8"));
    const u = R.understand({ sheets: [{ name: "Sheet1", grid }], fileName: f, today });
    for (const t of u.tables || []) for (const c of t.columns || [])
      if (FUNDISH.test(c.header) && !NOT_FUNDISH.test(c.header) && !PLACED.has(c.role) && c.role !== "ignore") kept.push(`${f}: "${c.header}" → ${c.role || "unplaced"}`);
  }
  ok("§I14.6b each system's fake export lands every fund and campaign column on Fund, Campaign or the gift's note", kept.length === 0, JSON.stringify(kept));
  // Bloomerang's transaction report, headed the way round 2's file was
  const bl = csvRows(fs.readFileSync(path.join(SYS, "bloomerang-transactions.csv"), "utf8"));
  bl[0] = bl[0].map(h => (h === "Fund" ? "Transaction Fund" : h === "Campaign" ? "Transaction Campaign" : h));
  const ub = R.understand({ sheets: [{ name: "Sheet1", grid: bl }], fileName: "bloomerang-transactions.csv", today });
  const cols = (ub.tables || []).flatMap(t => t.columns || []);
  const roleOf = h => (cols.find(c => c.header === h) || {}).role;
  ok("§I14.6c Bloomerang's Transaction Fund and Transaction Campaign map to Fund and Campaign on their own (round 2, File 1)",
    roleOf("Transaction Fund") === "fund" && roleOf("Transaction Campaign") === "campaign" && (ub.gifts || []).some(g => g.fund === "General Fund"),
    JSON.stringify(cols.filter(c => /transaction/i.test(c.header)).map(c => [c.header, c.role, c.by])));
  const funds = [{ id: "f1", name: "Building Fund" }, { id: "f2", name: "General" }];
  ok("§I14.6d a close existing name is suggested (Buidling → Building), a far one is not",
    (closestFund("Buidling Fund", funds) || {}).id === "f1" && closestFund("Fund That Does Not Exist 2099", funds) === null && closestFund("Gala", funds) === null,
    JSON.stringify([closestFund("Buidling Fund", funds), closestFund("Fund That Does Not Exist 2099", funds)]));
}

async function fundChecks({ ok, api, q, freshOrg, importJob, surfaces }) {
  console.log("\n§I14.6 a file never invents funds (server)");
  const ORG = "org_i14funds";
  const tok = await freshOrg(ORG, "Import funds (test)");
  const one = async (sql, args) => (await q(sql, args))[0];
  await q(`INSERT INTO fin_funds (id, org_id, name, restricted) VALUES ('fund_i14bld', $1, 'Building Fund', false), ('fund_i14gen', $1, 'General', false)`, [ORG]);
  const funds = async () => (await q(`SELECT name FROM fin_funds WHERE org_id=$1 ORDER BY name`, [ORG])).map(r => r.name);
  const grid = [["First Name", "Last Name", "Email", "Date", "Amount", "Fund"],
    ["Fran", "Okafor", "fran.okafor@example.test", "2026-03-02", "$300.00", "Fund That Does Not Exist 2099"],
    ["Bea", "Lindqvist", "bea.lindqvist@example.test", "2026-03-03", "$50.00", "Buidling Fund"],
    ["Cal", "Mbeki", "cal.mbeki@example.test", "2026-03-04", "$75.00", "general"]];
  const body = answers => ({ fileName: "funds-round2.csv", sheets: [{ name: "Sheet1", grid }], answers });
  const u = (await api("POST", "/sheet-import/understand", tok, body({ newFunds: {} }))).body || {};   // newFunds named: tests/helpers.js answers nothing for us
  const fq = (u.questions || []).find(x => x.kind === "newFunds") || {};
  const bea = (fq.funds || []).find(f => f.key === "buidling fund") || {};
  ok("§I14.6e the preview lists the funds Steward doesn't have, and suggests Building for Buidling (round 2 T3 #11)",
    fq.text === "2 funds aren't in Steward yet: Fund That Does Not Exist 2099, Buidling Fund." && (bea.suggest || {}).id === "fund_i14bld"
      && !(fq.funds || []).some(f => f.key === "general") && u.ready === false && fq.optional === false,
    JSON.stringify([fq.text, bea.suggest, u.ready]));
  ok("§I14.6f the preview creates nothing", JSON.stringify(await funds()) === JSON.stringify(["Building Fund", "General"]), JSON.stringify(await funds()));
  const early = await api("POST", "/sheet-import/commit", tok, body({ newFunds: {} }));
  ok("§I14.6g Import waits until each new fund is answered, and makes none", early.status === 409 && JSON.stringify(await funds()) === JSON.stringify(["Building Fund", "General"]),
    JSON.stringify([early.status, await funds()]));
  const answers = { newFunds: { "fund that does not exist 2099": "create", "buidling fund": "fund_i14bld" } };
  const u2 = (await api("POST", "/sheet-import/understand", tok, body(answers))).body || {};
  ok("§I14.6h answered, the question stands answered and Import is open", u2.ready === true && ((u2.questions || []).find(x => x.kind === "newFunds") || {}).open === 0, JSON.stringify([u2.ready, u2.button]));
  const run = await importJob(tok, body(answers));
  const fundOf = async last => (await one(`SELECT f.name FROM gifts g JOIN donors d ON d.id=g.donor_id LEFT JOIN fin_funds f ON f.id=g.fund_id WHERE g.org_id=$1 AND d.name LIKE $2`, [ORG, `% ${last}`]) || {}).name;
  ok("§I14.6i she created one fund and put Buidling's gift in Building Fund; nothing else was made",
    (run.end || {}).status === "done" && JSON.stringify(await funds()) === JSON.stringify(["Building Fund", "Fund That Does Not Exist 2099", "General"])
      && await fundOf("Okafor") === "Fund That Does Not Exist 2099" && await fundOf("Lindqvist") === "Building Fund" && await fundOf("Mbeki") === "General",
    JSON.stringify([(run.end || {}).status, (run.end || {}).error, await funds(), await fundOf("Okafor"), await fundOf("Lindqvist"), await fundOf("Mbeki")]));
  if (surfaces) await surfaces(ORG, "§I14.6 after the funds import");
  const undo = await api("POST", `/imports/${encodeURIComponent(run.importId)}/reverse`, tok, {});
  ok("§I14.6j Undo takes the fund the import made and leaves hers", undo.status === 200 && JSON.stringify(await funds()) === JSON.stringify(["Building Fund", "General"]),
    JSON.stringify([undo.status, undo.body && undo.body.error, await funds()]));
}

module.exports = { fundChecksPure, fundChecks };

if (require.main === module) {
  let pass = 0, fail = 0;
  const ok = (name, cond, info) => { if (cond) { pass++; console.log("  ✓ " + name); } else { fail++; console.log("  ✗ " + name + (info ? "\n      " + info : "")); } };
  fundChecksPure({ ok }).then(() => { console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0); }).catch(e => { console.error(e); process.exit(1); });
}
