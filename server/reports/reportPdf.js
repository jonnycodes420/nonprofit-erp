// server/reports/reportPdf.js · REPORTS-6 item 1. A REPORT AS A FILE THAT NEEDS NOBODY TO LOG IN.
//
// One renderer for a saved or standard report: the Download PDF button
// (/saved-reports/:id/pdf), the schedule's preview and the scheduled email's
// attachment all call it with the same run, so the file a board member opens
// is the file the director previewed. Under the org's name and logo: the
// report, the day it was produced, every row the report found, its totals,
// and a last section saying what each column means. No link in it opens
// anything: the PDF is the report.
//
// `compress: false`, as the board pack: the text stays literal in the file,
// so a test reads the numbers back out of it rather than trusting the code
// that wrote them.
"use strict";

const INK = "#0f1a12", GREY = "#5a554f", RULE = "#e8e4db";
const TYPE_WORDS = {
  money: "Dollars and cents, from the gifts on file. A refund comes off the gift it refunds.",
  date: "A day, in your organization's time.",
  number: "A count.",
  count: "A count.",
  pct: "A percentage.",
  bool: "Yes or no.",
};

function logoBuffer(logo) {
  if (!logo || !/^data:image\/(png|jpe?g);base64,/.test(logo)) return null;
  try { return Buffer.from(logo.split(",")[1], "base64"); } catch { return null; }
}

// `report`: { title, question, orgName, logo, producedOnLabel, periodWords?, columns, rows, totals, capped, definitions?,
//            answer?, next?, chart?, totalRow? }   (REPORTS-8: the open report's answer, chart, next step and total row)
// `formatCell(v, type, row)` is the app's rbFormatCell, so a cell reads as it does on screen.
//
// REPORTS-8: Steward's own type (Besley for the title and the answer, Jost for the rest; the app's files,
// as static cuts in server/assets/fonts: the server's deploy has no client/, and a PDF cannot carry the
// app's variable woff2, so Besley 400 and Jost 400 and 500 were cut from them), always on white.
const FONT_DIR = require("path").join(__dirname, "..", "assets", "fonts");
function useStewardType(doc) {
  try {
    doc.registerFont("Serif", require("path").join(FONT_DIR, "besley-400.ttf"));
    doc.registerFont("Sans", require("path").join(FONT_DIR, "jost-400.ttf"));
    doc.registerFont("Sans500", require("path").join(FONT_DIR, "jost-500.ttf"));
    return { serif: "Serif", sans: "Sans", bold: "Sans500" };
  } catch { return { serif: "Helvetica-Bold", sans: "Helvetica", bold: "Helvetica-Bold" }; }
}
const EMERALD = "#0d5c3a", BRASS = "#c9a84c";

async function renderReportPdf(report, formatCell) {
  const PDFDocument = require("../shared/pdfDoc");
  const doc = new PDFDocument({ size: "LETTER", layout: "landscape", margin: 36, bufferPages: true, compress: false });
  const chunks = []; doc.on("data", c => chunks.push(c));
  const done = new Promise(r => doc.on("end", r));
  const F = useStewardType(doc);
  const PW = doc.page.width, L = 36, W = PW - 72;
  const cols = report.columns || [];
  // Columns take the room their words need, never less than an even share's half: nothing cut off.
  const want = cols.map(c => Math.max(String(c.label || "").length, ...(report.rows || []).slice(0, 300).map(r => String(formatCell(r[c.key], c.type, r) || "").length), 4));
  const sumW = want.reduce((a, b) => a + b, 0) || 1;
  const cw = cols.map((c, i) => W * want[i] / sumW);
  const xs = cw.map((_, i) => L + cw.slice(0, i).reduce((a, b) => a + b, 0));
  const right = c => ["money", "count", "number", "mixed"].includes(c.type);
  const logo = logoBuffer(report.logo);
  if (logo) { try { doc.image(logo, PW - L - 60, 30, { fit: [60, 40] }); } catch { /* a logo that will not draw costs the logo */ } }
  doc.font(F.bold).fontSize(9.5).fillColor(GREY).text(String(report.orgName || "").toUpperCase(), L, 36, { width: W - 80, characterSpacing: 0.6 });
  doc.font(F.serif).fontSize(20).fillColor(INK).text(report.title, L, doc.y + 4, { width: W - 80 });
  if (report.question) doc.font(F.sans).fontSize(9.5).fillColor(GREY).text(report.question, L, doc.y + 2, { width: W - 80 });
  doc.font(F.sans).fontSize(9).fillColor(GREY)
    .text(`${report.periodWords ? `${report.periodWords} · ` : ""}Produced ${report.producedOnLabel}`, L, doc.y + 2, { width: W - 80 });
  doc.moveDown(0.6);
  if (report.answer) { doc.font(F.serif).fontSize(13).fillColor(INK).text(report.answer, L, doc.y, { width: W * 0.8, lineGap: 2 }); doc.moveDown(0.6); }

  // ── THE CHART: two bars a month, this year emerald, last year brass ──
  if (report.chart && (report.chart.points || []).length) {
    const pts = report.chart.points, H = 120, top = doc.y + 14;
    const max = Math.max(1, ...pts.flatMap(p => [p.thisYear ? p.thisYear.value : 0, p.lastYear ? p.lastYear.value : 0]));
    doc.font(F.bold).fontSize(9).fillColor(INK).text(report.chart.label || "", L, doc.y, { width: W / 2 });
    const legend = (report.chart.series || []).map((s, i) => [s, i === 0 ? EMERALD : BRASS]);
    let lx = L + W - 170;
    for (const [s, col] of legend) { doc.rect(lx, top - 12, 8, 8).fill(col); doc.font(F.sans).fontSize(8).fillColor(GREY).text(s, lx + 11, top - 13, { lineBreak: false }); lx += 80; }
    const slot = W / pts.length, bw = Math.min(18, slot / 3);
    pts.forEach((p, i) => {
      const x = L + i * slot + slot / 2;
      const bar = (v, col, dx) => { const h = Math.max(0.5, H * (v || 0) / max); doc.rect(x + dx, top + H - h, bw, h).fill(col); };
      bar(p.thisYear ? p.thisYear.value : 0, EMERALD, p.lastYear ? -bw - 1 : -bw / 2);
      if (p.lastYear) bar(p.lastYear.value, BRASS, 1);
      doc.font(F.sans).fontSize(8).fillColor(GREY).text(p.label, x - slot / 2, top + H + 4, { width: slot, align: "center", lineBreak: false });
    });
    doc.moveTo(L, top + H).lineTo(L + W, top + H).strokeColor(RULE).stroke();
    doc.y = top + H + 22;
  }

  const header = () => {
    const y = doc.y;
    cols.forEach((c, i) => doc.font(F.bold).fontSize(8.5).fillColor(INK).text(c.label || "", xs[i], y, { width: cw[i] - 6, lineBreak: false, ellipsis: true, align: right(c) ? "right" : "left" }));
    doc.moveTo(L, y + 13).lineTo(L + W, y + 13).strokeColor(RULE).stroke(); doc.y = y + 17;
  };
  const line = (r, font) => {
    if (doc.y > doc.page.height - 60) { doc.addPage(); header(); }
    const y = doc.y;
    cols.forEach((c, i) => doc.font(font).fontSize(8.5).fillColor(INK)
      .text(formatCell(r[c.key], c.type, r), xs[i], y, { width: cw[i] - 6, lineBreak: false, ellipsis: true, align: right(c) ? "right" : "left" }));
    doc.y = y + 13;
  };
  header();
  for (const r of report.rows || []) line(r, F.sans);
  if (report.totalRow) {
    doc.moveTo(L, doc.y).lineTo(L + W, doc.y).strokeColor(INK).stroke(); doc.y += 3;
    line(report.totalRow, F.bold);
  }
  // FIX-211: the lines that close a list to its period's total: words up to the amount's column, wrapped, never cut.
  const closing = report.closing || [];
  closing.forEach((l, i) => {
    const w = xs[l.at] - L - 12, font = l.strong || i === 0 ? F.bold : F.sans;
    const tall = doc.font(font).fontSize(8.5).heightOfString(l.label, { width: w }) + (l.note ? 11 : 0);
    if (doc.y + tall > doc.page.height - 48) { doc.addPage(); header(); }
    if (i === 0 || l.strong) { doc.moveTo(L, doc.y).lineTo(L + W, doc.y).lineWidth(l.strong ? 1.2 : 0.6).strokeColor(INK).stroke().lineWidth(1); doc.y += 4; }
    const y = doc.y;
    doc.font(font).fontSize(8.5).fillColor(INK).text(l.label, L, y, { width: w });
    if (l.note) doc.font(F.sans).fontSize(8).fillColor(GREY).text(l.note, L, doc.y + 1, { width: w });
    const end = doc.y;
    doc.font(font).fontSize(8.5).fillColor(INK).text(formatCell(l.value, "money", {}), xs[l.at], y, { width: cw[l.at] - 6, lineBreak: false, align: "right" });
    doc.y = end + 5;
  });
  const t = closing.length ? { count: null, sums: [] } : report.totals || { count: (report.rows || []).length, sums: [] };
  if (t.count !== null) {
    const totalLine = `${Number(t.count || 0).toLocaleString("en-US")} ${t.count === 1 ? "row" : "rows"}`
      + (t.sums && t.sums.length ? " · " + t.sums.map(s => `${s.label} ${formatCell(s.cents / 100, "money")}`).join(" · ") : "")
      + (report.capped ? ` · the first ${(report.rows || []).length.toLocaleString("en-US")} are printed` : "");
    doc.moveDown(0.5).font(F.bold).fontSize(9).fillColor(INK).text(totalLine, L, doc.y, { width: W });
  }
  if (report.next) { doc.moveDown(0.8).font(F.sans).fontSize(10).fillColor(INK).text(report.next, L, doc.y, { width: W * 0.8 }); }

  // ── WHAT EACH COLUMN MEANS ──
  doc.addPage();
  doc.font(F.serif).fontSize(14).fillColor(INK).text("What this report means", L, 40, { width: W });
  let y = doc.y + 8;
  const defs = [
    ...(report.definitions || []),
    ...cols.filter(c => c.label).map(c => ({ label: c.label, definition: c.definition || TYPE_WORDS[c.display || c.type] || "As it reads on the report in Steward." })),
    ...(t.sums && t.sums.length ? [{ label: "Totals", definition: "Every row the report found, added up to the cent in the database, not only the rows printed." }] : []),
  ].filter((d, i, all) => all.findIndex(x => x.label === d.label) === i);
  for (const d of defs) {
    if (y > doc.page.height - 70) { doc.addPage(); y = 40; }
    doc.font(F.bold).fontSize(9.5).fillColor(INK).text(d.label, L, y, { width: W });
    doc.font(F.sans).fontSize(8.5).fillColor(GREY).text(d.definition, L, doc.y + 1, { width: W });
    y = doc.y + 8;
  }

  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i++) {
    doc.switchToPage(range.start + i);
    const bottom = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    doc.font(F.sans).fontSize(7.5).fillColor(GREY)
      .text(`${report.orgName || ""} · ${report.title} · produced ${report.producedOnLabel} · page ${i + 1} of ${range.count}`,
        L, doc.page.height - 26, { width: W, align: "center", lineBreak: false });
    doc.page.margins.bottom = bottom;
  }
  doc.end(); await done;
  return Buffer.concat(chunks);
}

const pdfFilename = (title, day) => `${(String(title).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "report")}-${day}.pdf`;

module.exports = { renderReportPdf, pdfFilename, logoBuffer };
