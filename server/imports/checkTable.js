// server/onboard/checkTable.js · FIX-65 item 3. AN IMPORT'S CHECK PAGE IS ONE TABLE: YOUR FILE · IN STEWARD · ✓.
//
// Fleet (FIX-61's page): gifts, set-aside rows and refunds were separate lists under two inline totals, and "In Steward"
// opened every gift the import wrote (a gift dated ahead, a deleted person's) while it said only the counted ones. Now each
// row of the table is a set of the file's rows, read once from the ledger the verification sheet reads
// (server/imports/migrations/ledger.js), with what the file says on one side and what Steward holds because of them on the
// other. Each figure is the sum of exactly the rows it opens (source `import-check`), so each column foots to the cent:
//
//   Gifts, with their refunds   every row Steward holds as the file says it; a refund sits with the gift it took back
//   Already in Steward          rows whose gift was here before this import, as that gift stands now
//   one row per named difference (shared/numbers/migrationSheet.js groupOf: a copy, dated ahead, a person deleted since,
//                               a refund with no gift, a row that isn't a gift, changed in Steward since)
//   Not explained               only when the columns don't come to the page's own two totals; never hidden
//
// Promises and soft credits are not money: named under the table (verify.js notMoney), in neither column.
"use strict";
const S = require("../../shared/numbers/migrationSheet");
const { readLedger } = require("./migrations/ledger");
const { runOf } = require("./migrations/model");

const fmt = c => (c < 0 ? "-" : "") + "$" + (Math.abs(c) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const LABEL = { ...S.GROUPS, gifts: "Gifts, with their refunds", already: "Already in Steward before this import" };
const ORDER = ["gifts", "already", ...S.ORDER];

async function loadCheck(query, orgId, importId) {
  const [r] = await query("SELECT * FROM imports WHERE id = ? AND org_id = ?", [importId, orgId]);
  if (!r) return null;
  const run = runOf(r);
  return { run, ledger: await readLedger(query, orgId, [r.id]) };
}

// Each row of the file beside what Steward holds because of it, sorted into the table's rows. Pure.
function cellsOf(L) {
  const out = [];
  for (const r of S.rowsOf(L.ledger, [L.run])) {
    const old = S.oldPart(r, null);
    // A gift that was here before this import is counted on its row here (FIX-61 item 5): as the gift stands now.
    const g = r.gift, here = r.reason === "here" && g && !g.inM;
    const now = here ? (g.live && g.money ? { cents: g.cents } : null) : S.nowPart(r);
    const o = old ? old.cents : 0, w = now ? now.cents : 0;
    if (!old && !now) continue;
    // a gift that was here, and differs now, differs for the reason any gift does (dated ahead, a person deleted, edited)
    const row = o === w ? (here ? "already" : "gifts") : S.groupOf(here ? { ...r, reason: null } : r)[0];
    out.push({ r, row, old: old ? o : null, now: now ? w : null });
  }
  return out;
}

// The table. `money`: the page's own totals (verify.js), so a column that doesn't come to them says so in a row.
function tableOf(L, money = {}) {
  const cells = cellsOf(L), by = new Map();
  for (const c of cells) {
    const t = by.get(c.row) || { key: c.row, label: LABEL[c.row] || LABEL.aside, file: 0, held: 0, fileRows: 0, heldRows: 0, refunds: 0, refundCents: 0 };
    if (c.old != null) { t.file += c.old; t.fileRows++; }
    if (c.now != null) { t.held += c.now; t.heldRows++; }
    if (c.r.kind === "refund") { t.refunds++; t.refundCents += c.old != null ? c.old : c.now || 0; }
    by.set(c.row, t);
  }
  const rows = [...by.values()].sort((a, b) => ORDER.indexOf(a.key) - ORDER.indexOf(b.key)).map(t => ({ ...t, matches: t.file === t.held, sentence: sentenceOf(t) }));
  const file = rows.reduce((n, t) => n + t.file, 0), held = rows.reduce((n, t) => n + t.held, 0);
  const offFile = money.fileCents == null ? 0 : money.fileCents - file, offHeld = money.heldCents == null ? 0 : money.heldCents - held;
  if (offFile || offHeld) rows.push({ key: "unexplained", label: S.GROUPS.unexplained, file: offFile, held: offHeld, fileRows: 0, heldRows: 0, matches: false,
    sentence: "What the page's own totals hold that no row of the file accounts for. Something is off: say so below." });
  const total = { file: file + offFile, held: held + offHeld };
  return { rows, total: { ...total, matches: total.file === total.held, foots: rows.every(t => t.key !== "unexplained") } };
}

const WHY = {
  future: "Gifts dated after today. They are in Steward and count on their dates, not yet.",
  deleted: "Gifts whose person was deleted or erased in Steward after the import.",
  dup: "Rows that repeat another row of the file. Steward holds the gift once.",
  again: "Gifts another of your files brought in first.",
  refund: "Refunds in your file with no gift here for them to take back, so Steward holds nothing for them.",
  notgift: "Rows with an amount that is not a gift received (money paid out, a fee, a ticket), so Steward holds nothing for them.",
  aside: "Rows Steward set aside, each with its reason on the row.",
  changed: "Gifts edited, removed or added in Steward after the import, each as it stands now.",
};
function sentenceOf(t) {
  if (t.key === "gifts") return `Every gift row in your file that Steward holds just as the file says it.${t.refunds ? ` ${t.refunds === 1 ? "Its 1 refund" : `Its ${t.refunds} refunds`}, ${fmt(t.refundCents)}, ${t.refunds === 1 ? "sits" : "sit"} with the gift ${t.refunds === 1 ? "it" : "each"} took back.` : ""}`;
  if (t.key === "already") return "Rows whose gift was in Steward before this import, so it did not add them again: the gift as it stands now.";
  return WHY[t.key] || WHY.aside;
}

// The rows behind one figure: `side` file (the file's rows, as the file says them) or held (Steward's gifts, as they stand).
function rowsBehind(L, row, side) {
  const names = L.ledger.donors, nameOf = id => { const d = id && names.get(id); return d ? (d.erased ? "Anonymous gift" : d.name) : null; };
  return cellsOf(L).filter(c => c.row === row && (side === "file" ? c.old != null : c.now != null)).map(c => {
    const r = c.r, g = r.gift, id = g ? g.donor_id : r.donorId;
    return side === "file"
      ? { id: `file:${r.id}`, type: "row", donor_id: id || null, name: nameOf(id) || r.who || "No name in the file", date: r.date || null, amount: c.old / 100,
          detail: `${r.line ? `Row ${r.line}` : "A row"}${r.kind === "refund" ? ", a refund" : ""}${r.words ? `: ${r.words}` : ""}` }
      : { id: g ? g.id : `held:${r.id}`, type: "gift", donor_id: id || null, name: nameOf(id) || "No name", date: g ? g.day : r.date || null, amount: c.now / 100,
          detail: g && g.cents < 0 ? "A refund, against its gift" : r.reason === "here" ? "In Steward before this import" : "Gift" };
  });
}

// The page's one sentence, from the table: what the rows name is named; only a Not explained row is "not explained".
function moneyFromTable(money, table) {
  const u = table.rows.find(t => t.key === "unexplained"), off = u ? u.file - u.held : 0, f = money.fileCents, h = money.heldCents;
  return { ...money, unexplainedCents: off, explainedCents: f - h - off, foots: !u,
    sentence: f === h ? `Your file: ${fmt(f)} · In Steward: ${fmt(h)} ✓`
      : `Your file: ${fmt(f)} · In Steward: ${fmt(h)}. ${!u ? `The ${fmt(f - h)} between them is the rows named below, to the cent.`
        : `${fmt(Math.abs(off))} of the difference is not explained by any row. Something is off: say so below.`}` };
}

// Figure source `import-check` (registered in server/reports/sourceModules.js).
function sources({ query }) {
  return {
    "import-check": {
      label: "An import's check page", measure: () => "sum",
      params: { import: "id:required", row: "word:required", side: "word:required" },
      sentence: p => (p.side === "file" ? `Every row of your file on the check page's "${LABEL[p.row] || p.row}" line, as the file says it.`
        : `What Steward holds because of the rows on the check page's "${LABEL[p.row] || p.row}" line, as it stands now.`),
      js: async (orgId, p) => {
        const L = await loadCheck(query, orgId, p.import);
        if (!L || p.row === "unexplained") return [];
        return rowsBehind(L, p.row, p.side === "file" ? "file" : "held");
      },
    },
  };
}

module.exports = { moneyFromTable, loadCheck, cellsOf, tableOf, rowsBehind, sources, LABEL };
