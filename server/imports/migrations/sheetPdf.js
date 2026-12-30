// server/imports/migrations/sheetPdf.js · MIGRATE-1. THE SIGNED SHEET AS A PDF, DRAWN FROM WHAT WAS SIGNED.
//
// Every figure is the stored sheet's own; nothing is added up here. Uncompressed on purpose (as order.js's PDF is): a
// check, or a person with a text editor, can read every line straight out of the file.
"use strict";
const W = require("./words");

function render({ sheet, sig, tz }) {
  const PDFDocument = require("../../shared/pdfDoc");
  const doc = new PDFDocument({ margin: 48, size: "LETTER", compress: false, info: { Title: `Verification sheet, ${sheet.orgName}`, Author: "Steward", CreationDate: new Date(sig.signed_at) } });
  return new Promise((resolve, reject) => {
    const chunks = []; doc.on("data", c => chunks.push(c)); doc.on("end", () => resolve(Buffer.concat(chunks))); doc.on("error", reject);
    const INK = "#0F1A12", EM = "#0D5C3A", GREY = "#5a554f", X = 48, WIDE = doc.page.width - 96, C = [X, X + WIDE - 300, X + WIDE - 200, X + WIDE - 100];
    const room = h => { if (doc.y + h > doc.page.height - 56) doc.addPage(); };
    const label = t => { room(40); doc.moveDown(0.9).font("Helvetica-Bold").fontSize(11).fillColor(INK).text(t, X, doc.y, { width: WIDE }).moveDown(0.3); };
    const small = t => { room(24); doc.font("Helvetica").fontSize(9).fillColor(GREY).text(t, X, doc.y, { width: WIDE }).moveDown(0.15); };
    const row = (cells, { bold, grey, size = 9.5 } = {}) => {
      doc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(size);
      const h = Math.max(doc.currentLineHeight(), doc.heightOfString(cells[0] || " ", { width: C[1] - C[0] - 8 })); room(h + 4);
      const y = doc.y; doc.fillColor(grey ? GREY : INK);
      cells.forEach((t, i) => t && doc.text(t, C[i], y, i ? { width: 100, align: "right" } : { width: C[1] - C[0] - 8 }));
      doc.x = X; doc.y = y + h + 3;
    };
    require("../../shared/stewardLogo").pdfLogo(doc, { x: X, y: 40 });
    doc.font("Helvetica-Bold").fontSize(19).fillColor(INK).text("Verification sheet", X, doc.y);
    doc.font("Helvetica-Bold").fontSize(12).text(sheet.orgName);
    doc.font("Helvetica").fontSize(10).fillColor(GREY).text(`${sheet.name}.`).moveDown(0.4);
    doc.font("Helvetica-Bold").fontSize(11).fillColor(EM).text(sheet.headline, { width: WIDE });
    for (const s of sheet.sections) {
      if (!s.lines.length) continue;
      label(s.title); small(`${s.from}${s.span ? `, ${s.span}` : ""}`);
      if (s.key === "totals") small(W.DIFF_SENTENCE);   // FIX-65: the sign, defined once
      row(["", "Your old system", "Steward", "Difference"], { grey: true, size: 8.5 });
      for (const l of s.lines) {
        row([l.label, W.amount(l.old, l.kind), W.amount(l.steward, l.kind), W.signed(l.diff, l.kind)], { bold: s.key === "totals" });
        for (const r of l.reasons) row([`     ${r.label}`, "", "", W.signed(r.value, l.kind)], { grey: true, size: 8.5 });
        if (l.unexplained) row(["     Not explained", "", "", W.signed(l.unexplained, l.kind)], { bold: true, size: 8.5 });
        if (l.wrong) small(`     ${l.wrong}`);
        if (l.note) small(`     ${l.note}`);
      }
      if (s.key === "donors") small("This copy names no one: each donor is their number in your old system. Their names are on the sheet in Steward.");
    }
    if (sheet.cantSee.length) { label("What this sheet can't see"); sheet.cantSee.forEach(small); }
    label("The files");
    for (const r of sheet.runs) {
      if (!r.files.length) small(`${r.fileName}, imported ${W.dayYear(r.on, tz)}. Its SHA-256 was not kept.`);
      for (const f of r.files) small(`${f.name}, imported ${W.dayYear(r.on, tz)}. SHA-256 ${f.sha256}`);
    }
    label("Your old system's reports");
    if (!sheet.reports.length) small("None. The old numbers are the export file's own totals.");
    for (const r of sheet.reports) small(`${r.title} (${r.fileName})${r.span ? `, for ${r.span}` : ""}, added ${W.dayYear(r.savedOn, tz)}. Taken to count: ${Object.entries(sheet.countLabels).map(([k, l]) => `${l}: ${r.counts[k] ? "yes" : "no"}`).join("; ")}.`);
    // FIX-77: Sign off covers every line but these, and the copy says so with what would fix each
    if ((sheet.notSigned || []).length) { label("Lines not signed"); small("These lines can't be signed yet, so this sign-off does not cover them."); for (const l of sheet.notSigned) small(`${l.label}: ${l.why} To fix: ${l.fix}`); }
    room(90); label("Signed off");
    doc.font("Helvetica-Bold").fontSize(12).fillColor(INK).text(`${W.signerPlain(sig)}`, X, doc.y, { width: WIDE });
    doc.font("Helvetica").fontSize(10).text(`For ${sheet.orgName}, on ${W.stamp(sig.signed_at, tz)}.`, { width: WIDE });
    doc.moveDown(0.3).fontSize(8.5).fillColor(GREY).text(`Steward build ${sig.build_sha}. State ${sig.state_key}.`, { width: WIDE });
    doc.end();
  });
}

module.exports = { render };
