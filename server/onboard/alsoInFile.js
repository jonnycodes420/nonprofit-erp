// server/onboard/alsoInFile.js · FIX-92 item 6. THE CHECK PAGE NAMES EVERY ROW THAT IS NOT A GIFT.
//
// The receipt named the file's total row and its email-only row (HONOR-1, server/imports/fileTotal.js); the check page a
// customer signs off on did not, so a file whose Amount column adds up to $250 read "Your file: $125" with no reason.
// Three kinds, each a sentence with its row: a total row, a row set aside with no money on it (an email alone), and a
// soft credit. None of them is money, so none is in either column of the table.
"use strict";
const { fmt } = require("./verify");
const GP = require("../../shared/numbers/giftPerson");
const at = (sheet, line) => `${sheet && sheet !== "Sheet1" ? `${sheet}, r` : "R"}ow ${line}`;

// summary: the import's stored summary. credits: [{ credited, giver, cents, line }], as Steward holds them now.
function alsoInFile(summary, credits = []) {
  const s = summary || {}, out = [];
  for (const r of (s.fileTotal && s.fileTotal.totalRows) || []) {
    out.push({ kind: "total", sentence: `${at(r.sheet, r.line)} is the file's ${r.label}, ${fmt(r.cents)}. It adds up the gifts above it, so it isn't counted as one.` });
  }
  for (const g of (s.verifyFile && s.verifyFile.gaps) || []) {
    if (g.bucket !== "set aside" || g.cents || g.notMoney || !(g.lines || []).length) continue;
    const one = g.lines.length === 1 && g.rows === 1;
    out.push({ kind: "aside", sentence: `${one ? "Row" : "Rows"} ${g.lines.slice(0, 12).join(", ")}${g.rows > Math.min(12, g.lines.length) ? ", …" : ""}: ${g.words || g.reason}. Set aside.` });
  }
  for (const c of credits.slice(0, 50)) {
    out.push({ kind: "soft_credit", sentence: `${c.line ? `Row ${c.line}: a` : "A"} soft credit to ${c.credited}, for the ${fmt(c.cents)} gift from ${c.giver}. A soft credit is recognition, not money.` });
  }
  if (credits.length > 50) out.push({ kind: "soft_credit", sentence: `And ${(credits.length - 50).toLocaleString("en-US")} more soft credits.` });
  return out;
}

// The soft credits this import made: on its own gifts, and on gifts already in Steward (giftExtras.heldSoftCreditIds).
async function softCreditsOf(query, orgId, importId, summary) {
  const held = (summary && summary.giftExtras && summary.giftExtras.heldSoftCreditIds) || [];
  return query(`SELECT ${GP.PERSON_NAME("sd")} AS credited, ${GP.PERSON_NAME("d")} AS giver, ROUND(g.amount * 100)::bigint::float8 AS cents
      FROM gift_soft_credits sc
      JOIN gifts g ON g.id = sc.gift_id AND g.org_id = sc.org_id
      JOIN donors sd ON sd.id = sc.donor_id AND sd.org_id = sc.org_id AND sd.deleted_at IS NULL
      JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id AND d.deleted_at IS NULL
     WHERE sc.org_id = ? AND (g.import_id = ? OR sc.id = ANY(?::text[]))
     ORDER BY g.date, sd.name, sc.id`, [orgId, importId, held]);
}

module.exports = { alsoInFile, softCreditsOf };
