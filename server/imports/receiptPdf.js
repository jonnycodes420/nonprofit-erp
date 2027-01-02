// server/imports/receiptPdf.js · DATA-1 item 3. THE IMPORT RECEIPT IS SOMETHING TO FORWARD.
//
// One page: the file's name, the date, who imported it, the rows in, the people
// created and matched, the gifts and dollars created, the rows set aside with
// each reason, and the check page's answer ("agree", or each difference).
//
// No figure is worked out here. `detail` is GET /imports/:id's own answer (the
// receipt on screen, routes.js importDetail) and `verify` is GET /imports/:id/verify's
// (the check page, verifyRoutes.js verifyDetail); receiptFacts only picks the
// same fields the screen shows, and formats them the screen's way. So the page
// foots to the same numbers as the screen, and tests/real-shaped.test.js reads
// the PDF's text back against both answers.
"use strict";

const money = d => "$" + Number(d || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const moneyCents = c => { const n = Math.trunc(Number(c) || 0); return (n < 0 ? "-$" : "$") + (Math.abs(n) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); };
const count = n => Number(n || 0).toLocaleString("en-US");
const dayIn = (at, tz) => { try { return new Date(at).toLocaleDateString("en-US", { timeZone: tz || "America/New_York", month: "short", day: "numeric", year: "numeric" }); } catch { return String(at || "").slice(0, 10); } };

// The figures, each with the sentence that defines it, as the receipt screen reads them
// (client/src/components/settings/ImportsHistory.jsx).
function receiptFacts(imp, verify, tz) {
  const people = !!imp.peopleSentence;
  const gifts = imp.giftLine ? imp.giftLine.rows : imp.giftsCreated;
  const given = imp.dollarsGiven != null ? imp.dollarsGiven : imp.dollarsCreated;
  const lines = [
    { key: "rowsIn", label: people && imp.shape !== "history" ? "Rows of people in the file" : "Rows in the file", value: count(people ? (imp.peopleRowsIn != null ? imp.peopleRowsIn : imp.donorsCreated + (imp.peopleMatched || 0)) : imp.rowsIn),
      sentence: "Every row the file held, counted once when it was read." },
    { key: "peopleAdded", label: "People added", value: count(imp.donorsCreated), sentence: "New records this file made." },
    { key: "peopleMatched", label: "People already here", value: count(imp.peopleHere != null ? imp.peopleHere : imp.peopleMatched != null ? imp.peopleMatched : imp.donorsMerged),
      sentence: "Rows matched to someone already on file; their gifts went on that record." },
    // SAFE-2 item 6: people this file brought back from the trash, on their own line (Undo sends them back)
    ...(Number(imp.peopleFromTrash) > 0 ? [{ key: "peopleFromTrash", label: "People brought back from the trash", value: count(imp.peopleFromTrash),
      sentence: "People this file matched in the trash and restored; their gifts went on those records, and Undo puts them back in the trash." }] : []),
    { key: "gifts", label: "Gifts", value: count(gifts), sentence: "Gift rows this file wrote." },
    { key: "given", label: "Given", value: money(given), sentence: imp.dollarsInWords && /refund/.test(imp.dollarsInWords) ? `The dollars of those gifts, ${imp.dollarsInWords}.` : "The dollars of those gifts." },
  ];
  if (Number(imp.dollarsPledged) > 0) lines.push({ key: "pledged", label: "Pledged", value: money(imp.dollarsPledged), sentence: "Still to come on the pledges this file made." });
  lines.push({ key: "setAside", label: "Set aside", value: count(imp.rowsSetAside), sentence: "Rows not written as gifts, each with its reason below." });

  // each reason, the check page's own sentence for it (verify.money.gaps), else the receipt's footing
  const gaps = verify && verify.money && Array.isArray(verify.money.gaps) ? [...verify.money.gaps, ...(verify.money.notMoney || [])] : [];
  const reasons = gaps.map(g => g.sentence).filter(Boolean);
  // the PDF's font has no ✓ or ✗: the words say it instead
  const plain = t => String(t || "").replace(/\s*✓\s*$/, " (balances)").replace(/\s*✗\s*$/, " (does not balance)").replace(/[✓✗]/g, "").trim();
  const footing = (imp.footing ? [imp.footing.rowsSentence, imp.footing.dollarsSentence].filter(Boolean)
    : imp.sheetRows && imp.sheetRows.sheets ? imp.sheetRows.sheets.map(x => String(x.sentence || "").replace(/ [✓✗]$/, "")).filter(Boolean)
    : imp.peopleSentence ? [imp.peopleSentence] : []).map(plain);
  if (imp.spousesSentence) footing.push(imp.spousesSentence);   // FIX-316

  // FIX-260: what waits for an answer; FIX-269: what its gifts paid
  if (imp.waiting) footing.push(`${count(imp.waiting.count)} ${imp.waiting.count === 1 ? "gift" : "gifts"} (${moneyCents(imp.waiting.cents)}) of this file ${imp.waiting.count === 1 ? "waits" : "wait"} for an answer under Settings, Connections, Statement imports, and ${imp.waiting.count === 1 ? "isn't" : "aren't"} in Steward yet.`);
  if (imp.pledgesPaidSentence) footing.push(imp.pledgesPaidSentence);

  // the check page's answer: agree, or each line that differs
  let check = null;
  if (verify) {
    const all = [...(verify.lines || []), ...(verify.byYear || [])];
    const differ = all.filter(l => !l.matches).map(l => `${l.label}: your file ${l.money ? moneyCents(l.file) : count(l.file)}, Steward ${l.money ? moneyCents(l.held) : count(l.held)}.`);
    // the page's money sentence points at its own list "below"; here that list is above, under Set aside
    const moneyWords = verify.money && verify.money.sentence ? `Money: ${String(verify.money.sentence).replace(/the rows (listed|named) below/, "the rows set aside above")}` : null;
    check = { agree: differ.length === 0, sentence: moneyWords,
      words: differ.length === 0 ? "The check page agrees: every line of the file matches what Steward holds." : `The check page finds ${differ.length === 1 ? "1 difference" : `${differ.length} differences`}:`,
      differences: differ };
  }
  return {
    title: imp.name || imp.sourceFilename || "Import", file: imp.sourceFilename || imp.name || "",
    date: imp.committedAt ? dayIn(imp.committedAt, tz) : "", by: imp.by || "", lines, reasons, footing, check,
    undone: imp.reversedAt ? `Undone ${dayIn(imp.reversedAt, tz)}.` : null,
  };
}

async function renderReceiptPdf(f, org) {
  const PDFDocument = require("../shared/pdfDoc");
  const doc = new PDFDocument({ margin: 50, size: "LETTER" });
  return new Promise((resolve, reject) => {
    const chunks = [];
    doc.on("data", c => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    const INK = "#0f1a12", GREY = "#5a554f", BRASS = "#c9a84c", CREAM = "#f0ede6";
    const PW = doc.page.width, L = 50, R = PW - 50;
    doc.rect(0, 0, PW, 78).fill(INK);
    doc.font("Helvetica").fontSize(9).fillColor(BRASS).text(String((org && org.name) || ""), L, 22);
    doc.font("Helvetica-Bold").fontSize(18).fillColor(CREAM).text("Import receipt", L, 38, { width: R - L });
    doc.y = 98;
    doc.font("Helvetica-Bold").fontSize(13).fillColor(INK).text(f.title, L, doc.y, { width: R - L });
    doc.font("Helvetica").fontSize(9.5).fillColor(GREY)
      .text([f.file && f.file !== f.title ? `File: ${f.file}` : null, f.date ? `Imported ${f.date}` : null, f.by ? `by ${f.by}` : null].filter(Boolean).join(" · "), L, doc.y + 2, { width: R - L });
    if (f.undone) doc.font("Helvetica-Bold").fontSize(9.5).fillColor(INK).text(f.undone, L, doc.y + 2);
    doc.moveDown(0.8);
    for (const l of f.lines) {
      const y = doc.y;
      doc.font("Helvetica").fontSize(10.5).fillColor(INK).text(l.label, L, y, { width: 200 });
      doc.font("Helvetica-Bold").fontSize(10.5).fillColor(INK).text(l.value, L + 200, y, { width: 110, align: "right" });
      doc.font("Helvetica").fontSize(8).fillColor(GREY).text(l.sentence, L + 325, y + 1, { width: R - L - 325 });
      doc.y = Math.max(doc.y, y + 15) + 3;
    }
    const section = t => { doc.moveDown(0.7); doc.font("Helvetica-Bold").fontSize(8.5).fillColor(GREY).text(t.toUpperCase(), L, doc.y); doc.moveTo(L, doc.y + 2).lineTo(R, doc.y + 2).strokeColor("#d4cfc6").lineWidth(0.6).stroke(); doc.y += 6; };
    const para = (t, o = {}) => { doc.font(o.bold ? "Helvetica-Bold" : "Helvetica").fontSize(9).fillColor(INK).text(t, L, doc.y, { width: R - L }); doc.y += 2; };
    if (f.footing.length) { section("How the rows add up"); for (const t of f.footing) para(t); }
    section("Set aside, with each reason");
    if (f.reasons.length) for (const t of f.reasons) para(t);
    else para(f.lines.find(l => l.key === "setAside").value === "0" ? "Nothing was set aside." : "This import ran before Steward kept a reason for each row set aside.");
    section("The check page");
    if (!f.check) para("This import has no check page.");
    else {
      para(f.check.words, { bold: true });
      for (const d of f.check.differences.slice(0, 14)) para(d);
      if (f.check.differences.length > 14) para(`And ${f.check.differences.length - 14} more on the check page.`);
      if (f.check.sentence) para(f.check.sentence);
    }
    doc.moveDown(0.8);
    doc.font("Helvetica-Oblique").fontSize(7.5).fillColor(GREY).text("Printed from the receipt Steward stored when the import committed, and the check page as it reads now. Nothing here was typed by hand.", L, doc.y, { width: R - L });
    doc.end();
  });
}

module.exports = { receiptFacts, renderReceiptPdf };
