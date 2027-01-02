// server/imports/lostLines.js · SAFE-3 item 2. A ROW THE PARSER SWALLOWED IS ASKED ABOUT, NEVER LOST.
//
// The browser counts a CSV's physical lines before it is parsed (shared/csvLineCheck.js) and sends,
// with the sheet, the lines that ran into another row's quoted cell. Here that becomes:
//   · u.lostLines: the preview's sentence naming the lines (and the file's lines against the rows read);
//   · a question that holds the commit (not optional, no default) until she chooses "Import without
//     them" — or closes the preview, fixes the quote and chooses the file again;
//   · on the receipt (routes/sheetImport.js commit): imports.rows_errored and summary.lostLines, so the
//     receipt never says "0 errored" over a row it didn't read.
"use strict";

const MAX = 200;
// The sheets' line checks as a request may carry them: numbers and short text only.
function cleanCheck(c) {
  if (!c || typeof c !== "object" || !Array.isArray(c.lost) || !c.lost.length) return null;
  const n = v => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Math.floor(Number(v)) : 0);
  return { lost: c.lost.slice(0, MAX).map(x => ({ line: n(x && x.line), text: String((x && x.text) || "").slice(0, 160) })).filter(x => x.line > 0),
    into: n(c.into) || null, unclosed: c.unclosed === true, lines: n(c.lines), rows: n(c.rows) };
}

async function askLostLines(u, sheets, answers = {}, fileName = "") {
  const L = await import("../../shared/csvLineCheck.js");
  const per = (sheets || []).map(sh => ({ sheet: sh.name, check: sh.lineCheck })).filter(x => x.check && x.check.lost && x.check.lost.length);
  if (!per.length) { u.lostLines = null; return u; }
  const label = sh => (per.length === 1 ? (fileName || "this file") : `${fileName || "the file"} · ${sh}`);
  const sentences = per.map(x => L.lostLinesSentence(x.check, label(x.sheet)));
  const count = per.reduce((n, x) => n + x.check.lost.length, 0);
  const rows = per.flatMap(x => x.check.lost.map(l => ({ sheet: x.sheet, line: l.line, text: l.text })));
  u.lostLines = { count, rows, sentence: sentences.join(" ") };
  const chosen = answers.lostLines === "without";
  u.questions.push({ id: "lostLines", kind: "lostLines", optional: chosen, answer: chosen ? "without" : null, chosen, count, rows: rows.slice(0, 50),
    text: `${u.lostLines.sentence} Import without ${count === 1 ? "that line" : `those ${count} lines`}?`,
    hint: "Nothing is written until you choose. To bring them in, close this, close the quote mark in the file (or remove it), and choose the file again. Imported without them, they are counted on the receipt as not imported.",
    options: [{ key: "without", label: `Import without ${count === 1 ? "it" : "them"}` }] });
  return u;
}

// SAFE-3 item 2: a file with no Amount column reads as a list of people, and the preview says why.
const NO_AMOUNT = "No amount column, so this reads as a list of people, not gifts.";
const noAmountLine = u => (u && u.fileKind === "people" && !u.monthlyGivers && !u.event && !(u.tables || []).some(t => t.kind === "gifts" || t.kind === "summary") ? NO_AMOUNT : null);

module.exports = { askLostLines, cleanCheck, noAmountLine, NO_AMOUNT };
