// server/receipts/receiptPdf.js · YEAREND-1 (moved out of server/boot/helpers-3.js). THE RECEIPT AND STATEMENT PDF.
//
// renderReceiptPdf(snapshot) draws one frozen snapshot: a gift receipt, or a year-end statement. renderBatch(snapshots)
// draws many, each starting on its own page, in one file for the printer, from the same snapshots, so a printed page is
// the page that was made. Nothing here reads the database.
//
// The footer text MUST pass an explicit `height` option — text drawn at y = page.height - N without one
// sits below pdfkit's default maxY and silently triggers an extra page
// break per footer .text() call (bit the Impact Summary and Board Report
// PDFs both, independently, before this).
//
// YEAREND-1: the band grows with the legal name and the address (a two-line name printed over the EIN, and a long address
// was cut with "…", so the paper did not show them as entered); a statement's table breaks between rows, with its
// headings again on the next page (its last rows used to print past the foot of page one); and "No goods or services"
// is said only of the gifts it is true of.
"use strict";
const RD1 = require("./receiptDraw");
const ELSEWHERE = require("../../shared/numbers/deductibleElsewhere");   // FIX-180: whose tax receipt it is, in words

const GREEN = "#1a6b4a", INK = "#1a1a1a", INK3 = "#6b7280", BG = "#f5f5f0";
const FOOT = 56;   // kept clear at the bottom of every page for the tax line
const fmtD = n => { const v = parseFloat(n) || 0; return (v < 0 ? "-$" : "$") + Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); };
const spaced = s => s.split("").join(" ");

function logoOf(doc, snapshot, cache) {
  const src = snapshot.orgLogo;
  if (!src || !/^data:image\/(png|jpe?g);base64,/.test(src)) return null;
  if (cache && cache.has(src)) return cache.get(src);
  let img = null;
  try { img = doc.openImage(Buffer.from(src.split(",")[1], "base64")); } catch { img = null; }
  if (cache) cache.set(src, img);
  return img;
}

// Draws one snapshot from the top of the page `doc` is on, adding pages as it needs, then foots every page it drew.
function draw(doc, made, { logos = null } = {}) {
  const snapshot = RD1.asPrinted(made);   // FIX-312: a name this paper can't spell gives way to the email on file
  const HEADER = snapshot.orgAccent || GREEN;
  const HEADER_FG = snapshot.orgAccentFg || "#ffffff";
  // The band's small words, a little quieter than the name. (They were "#ffffffcc", which pdfkit reads as cyan.)
  const sub = () => (HEADER_FG === "#ffffff" ? doc.fillColor("#ffffff", 0.82) : doc.fillColor("#0f1a12", 0.7));
  const PW = doc.page.width, PH = doc.page.height;
  const isYearEnd = snapshot.type === "year_end";
  const first = pageIndex(doc);

  // The band: the kind of paper, the legal name, then the EIN and address. As tall as its words need.
  const logo = logoOf(doc, snapshot, logos);
  const nameW = logo ? PW - 180 : PW - 100;
  const org = RD1.orgLine(snapshot);
  doc.font("Helvetica-Bold").fontSize(19);
  const oneLine = doc.heightOfString("X", { width: nameW });
  let nameSize = 19, nameH = doc.heightOfString(snapshot.orgLegalName || "", { width: nameW });
  if (nameH > oneLine * 1.5) { nameSize = 14; doc.fontSize(nameSize); nameH = doc.heightOfString(snapshot.orgLegalName || "", { width: nameW }); }
  doc.font("Helvetica").fontSize(9);
  const orgH = doc.heightOfString(org, { width: PW - 170 });
  const orgY = Math.max(68, 40 + nameH + 4);
  const BAND = Math.max(90, orgY + orgH + 11 + (snapshot.demo ? 12 : 0));
  doc.rect(0, 0, PW, BAND).fill(HEADER);
  {
    // the widest line of words on the left: the name as it wraps, or the EIN and address under it
    doc.font("Helvetica-Bold").fontSize(nameSize); const nw = Math.min(nameW, doc.widthOfString(snapshot.orgLegalName || ""));
    doc.font("Helvetica").fontSize(9); const ow = Math.min(PW - 170, Math.max(...String(org).split("\n").map(l => doc.widthOfString(l))));
    require("../shared/pdfLogo").drawLogoRight(doc, logo, { right: PW - 50, y: 18, nameRight: 50 + Math.max(nw, ow), maxH: 54, least: 54 });
  }
  doc.font("Helvetica").fontSize(9); sub().text(spaced(isYearEnd ? "YEAR-END" : "DONATION") + "   " + (isYearEnd ? spaced("GIVING") + "   " + spaced("STATEMENT") : spaced("RECEIPT")), 50, 24);
  doc.font("Helvetica-Bold").fontSize(nameSize).fillColor(HEADER_FG, 1).text(snapshot.orgLegalName, 50, 40, { width: nameW });
  // RECEIPTS-1: the org's EIN and address live in the band (and the footer), never in the donor block.
  doc.font("Helvetica").fontSize(9); sub().text(org, 50, orgY, { width: PW - 170 });
  doc.fillColor(HEADER_FG, 1);
  if (snapshot.demo) doc.font("Helvetica-Bold").fontSize(8.5).fillColor(HEADER_FG).text("DEMONSTRATION ONLY. NOT A TAX RECEIPT.", 50, BAND - 13, { width: PW - 100, height: 11, lineBreak: false });

  let y = BAND + 22;
  doc.font("Helvetica").fontSize(9).fillColor(INK3).text(`${isYearEnd ? "Statement" : "Receipt"} #${snapshot.receiptNumber}`, 50, y);
  doc.text(`Issued ${snapshot.issueDate}`, PW - 220, y, { width: 170, align: "right" });
  y += 22;

  // RECEIPTS-1: the donor's name and the donor's own address (blank when none). The template
  // used to print snapshot.orgAddress here, so every receipt read as if the donor lived at the org.
  const C = { PW, INK, INK3, BG, GREEN };
  y = RD1.donorBlock(doc, snapshot, y, C);

  // Room for `h` more points, or a new page. Returns where to draw.
  const room = (at, h, onNew) => {
    if (at + h <= PH - FOOT) return at;
    doc.addPage();
    return onNew ? onNew(50) : 50;
  };
  const para = (text, at, { size = 9, color = INK, font = "Helvetica", after = 10, lineGap = 2 } = {}) => {
    doc.font(font).fontSize(size);
    at = room(at, doc.heightOfString(text, { width: PW - 100, lineGap }));
    doc.font(font).fontSize(size).fillColor(color).text(text, 50, at, { width: PW - 100, lineGap });
    return doc.y + after;
  };

  if (!isYearEnd) y = RD1.giftBox(doc, snapshot, y, C, fmtD);   // RECEIPTS-1: property is described, never valued
  else y = statementBody(doc, snapshot, y, { PW, room, para });

  if (snapshot.customMessage) y = para(snapshot.customMessage, y, { font: "Helvetica-Oblique", after: 18 });

  if (snapshot.signatureName) {
    y = room(y + 14, 30);
    doc.font("Helvetica-Bold").fontSize(10).fillColor(INK).text(snapshot.signatureName, 50, y); y = doc.y + 2;
    if (snapshot.signatureTitle) doc.font("Helvetica").fontSize(9).fillColor(INK3).text(snapshot.signatureTitle, 50, y);
  }

  const last = pageIndex(doc);
  for (let i = first; i <= last; i++) {
    doc.switchToPage(i);
    // BUILD-65 Part 5: the receipt/statement footer is the legal tax line
    // ONLY. The "see all your giving" account CTA was removed from the PDF —
    // a document handed to an accountant should not carry a marketing link
    // (the CTA lives in the cover EMAIL instead).
    doc.font("Helvetica").fontSize(7).fillColor("#9ca3af").text(
      // COMMS-2 — the org's own tax language from its brand kit, when it wrote
      // one; the EIN always follows it.
      snapshot.taxLanguage
        ? `${snapshot.taxLanguage} EIN: ${snapshot.orgEin || "Not set"}.`
        : `${snapshot.orgLegalName} is a tax-exempt organization. EIN: ${snapshot.orgEin || "Not set"}. This ${isYearEnd ? "statement" : "receipt"} is provided for your tax records. Please retain it. No portion of this document constitutes tax advice.`,
      50, PH - 40, { width: PW - 100, height: 30, align: "left" });
    if (last > first) doc.font("Helvetica").fontSize(7).fillColor("#9ca3af").text(`${snapshot.donorName || ""} · #${snapshot.receiptNumber} · page ${i - first + 1} of ${last - first + 1}`, 50, PH - 50, { width: PW - 100, height: 9, align: "right", lineBreak: false });
    // WHY-1 Part 8 — A DEMO RECEIPT CAN NEVER PASS AS A REAL ONE. Every page of
    // a receipt or statement from a demonstration organisation carries a large
    // "DEMO" across it and a line in its header band saying it is not a tax receipt.
    if (snapshot.demo) {
      doc.save();
      doc.rotate(-30, { origin: [PW / 2, PH / 2] });
      doc.font("Helvetica-Bold").fontSize(120).fillColor("#C9A84C").fillOpacity(0.22)
        .text("DEMO", 0, PH / 2 - 70, { width: PW, align: "center", lineBreak: false });
      doc.restore();
      doc.fillOpacity(1);
      if (i > first) doc.font("Helvetica-Bold").fontSize(8.5).fillColor(INK).text("DEMONSTRATION ONLY. NOT A TAX RECEIPT.", 50, 28, { width: PW - 100, height: 11, lineBreak: false });
    }
  }
}

// What a line says about itself, under its date: what came back for it, or which gift was refunded.
function lineNote(item) {
  const bits = [];
  if (item.kind === "refund") bits.push(item.ofDate ? `Refund of the gift of ${item.ofDate}` : "Refund");
  if (item.partReturned) bits.push("Part of it was returned");
  if (item.kind === "property" && item.goodsValue > 0) bits.push(`You received ${item.goods} worth ${fmtD(item.goodsValue)} for it`);
  else if (item.goodsValue > 0) bits.push(item.goodsTakenOff
    ? `You received ${item.goods} worth ${fmtD(item.goodsValue)}, which is not deductible`
    : `The gift part of a payment; you also received ${item.goods} worth ${fmtD(item.goodsValue)}, which is not in this amount`);
  if (item.elsewhere) bits.push(ELSEWHERE.NOTE[item.elsewhere]);
  return bits.join(". ");
}

function statementBody(doc, snapshot, y, { PW, room, para }) {
  const items = snapshot.lineItems || [];
  // YEAREND-1b: property is described and has no figure, as on its receipt; the totals are the gifts of money.
  const property = items.some(i => i.kind === "property"), money = items.some(i => i.kind !== "property");
  const split = items.some(i => Math.round((i.amount || 0) * 100) !== Math.round((i.deductibleAmount || 0) * 100));
  const X = { method: 160, amount: split ? PW - 250 : PW - 150, ded: PW - 150 };
  const methodW = X.amount - X.method - 8;
  const heads = at => {
    doc.font("Helvetica").fontSize(7).fillColor(INK3).text("DATE", 58, at);
    doc.text("PAYMENT METHOD", X.method, at);
    doc.text("AMOUNT", X.amount, at, { width: 92, align: "right" });
    if (split) doc.text("DEDUCTIBLE", X.ded, at, { width: 92, align: "right" });
    return at + 12;
  };
  const carried = at => {
    doc.font("Helvetica-Bold").fontSize(9).fillColor(INK).text(`Tax Year ${snapshot.taxYear} Giving Summary, continued`, 50, at);
    return heads(at + 18);
  };
  if (snapshot.replaces && snapshot.replacesSent !== false) y = para(snapshot.replaces, y, { after: 12 });
  doc.font("Helvetica-Bold").fontSize(11).fillColor(INK).text(`Tax Year ${snapshot.taxYear} Giving Summary`, 50, y); y += 18;
  y = heads(y);
  items.forEach((item, i) => {
    const given = item.kind === "property";
    const method = given ? `Property: ${item.description}${item.stock ? ` (${item.stock})` : ""}` : item.kind === "refund" ? "Refund" : (item.paymentMethod || "Not set");
    const what = item.giver ? `${item.giver} · ${method}` : method;   // FLOWS-11: a household's statement names each giver
    const note = lineNote(item);
    doc.font("Helvetica").fontSize(8);
    const whatH = doc.heightOfString(what, { width: methodW });
    const noteH = note ? doc.fontSize(7).heightOfString(note, { width: methodW }) + 1 : 0;
    const h = Math.max(18, whatH + noteH + 9);
    y = room(y, h, carried);
    doc.rect(50, y, PW - 100, h).fill(i % 2 === 0 ? "#ffffff" : BG);
    doc.font("Helvetica").fontSize(8).fillColor(INK).text(item.date, 58, y + 5, { width: X.method - 62 });
    doc.fillColor(INK3).text(what, X.method, y + 5, { width: methodW });
    if (note) doc.fontSize(7).text(note, X.method, y + 5 + whatH + 1, { width: methodW });
    if (given) doc.fontSize(7).text("No value stated", X.amount, y + 5, { width: 92, align: "right" });
    else doc.font("Helvetica-Bold").fontSize(8).fillColor(item.amount < 0 ? INK : GREEN).text(fmtD(item.amount), X.amount, y + 5, { width: 92, align: "right" });
    if (split && !given) doc.font("Helvetica").fillColor(INK).text(fmtD(item.deductibleAmount), X.ded, y + 5, { width: 92, align: "right" });
    y += h;
  });
  y = room(y + 10, 60);
  doc.moveTo(50, y).lineTo(PW - 50, y).strokeColor("#e5e7eb").lineWidth(0.5).stroke(); y += 12;
  // FLOWS-11: a household's statement says what each member gave, and the total is theirs combined.
  if (Array.isArray(snapshot.members) && snapshot.members.length) {
    y = para(snapshot.members.map(m => (m.property && !m.totalAmount ? `${m.name} gave property` : `${m.name} gave ${fmtD(m.totalAmount)}${m.property ? " and property" : ""}`)).join("; ") + (money ? `. Together, ${fmtD(snapshot.totalAmount)}${property ? " in gifts of money" : ""}.` : "."), y);
  }
  const total = (words, n, size) => {
    doc.font("Helvetica-Bold").fontSize(11).fillColor(INK).text(words, 50, y);
    doc.font("Helvetica-Bold").fontSize(size).fillColor(GREEN).text(fmtD(n), PW - 200, y - (size > 11 ? 2 : 0), { width: 142, align: "right" });
    y += 20;
  };
  y = room(y, 44);
  // COMMS-2 — when some of what was given bought something (a ticket's
  // fair market value), the statement says both numbers.
  const differ = snapshot.totalAmount != null && Math.round(snapshot.totalAmount * 100) !== Math.round(snapshot.totalDeductible * 100);
  if (money && differ) total(`Total given in ${snapshot.taxYear}`, snapshot.totalAmount, 11);
  if (money) total("Total tax-deductible contributions", snapshot.totalDeductible, 13);
  y += 2;
  const other = ELSEWHERE.onPaper(snapshot);
  if (other) { const words = [other.why, other.goodsPaper].filter(Boolean).join(" "); if (words) y = para(words, y, { color: INK3, after: 8 }); }
  else if (differ) y = para("The difference is the value of goods or services you received, shown beside each gift.", y, { color: INK3, after: 8 });
  if (property) y = para(`${money ? "The totals are your gifts of money. " : ""}${snapshot.noValueSentence}`, y, { after: 8 });
  y = para(goodsSentence(items), y, { after: 16 });
  // COMMS-2 §3 — YOUR YEAR WITH US. Not money, and never part of a total:
  // the hours they gave and the events they came to. The org can turn it off.
  if (snapshot.yourYear) {
    const yy = snapshot.yourYear, bits = [];
    if (yy.volunteerHours > 0) bits.push(`You gave ${yy.volunteerHours % 1 ? yy.volunteerHours.toFixed(2) : yy.volunteerHours} hours as a volunteer, over ${yy.shifts} ${yy.shifts === 1 ? "shift" : "shifts"}.`);
    if (yy.events && yy.events.length) bits.push(`You came to ${yy.events.length === 1 ? "one of our events" : yy.events.length + " of our events"}: ${yy.events.join(", ")}.`);
    y = para(`Your ${snapshot.taxYear} with us`, room(y, 34), { font: "Helvetica-Bold", size: 11, after: 4 });
    y = para(bits.join(" ") + " Thank you for all of it.", y, { after: 16 });
  }
  // JOURNEYS-5 — "Include volunteer hours", ticked when it was made: one sentence, never money.
  if (snapshot.hoursGiven && snapshot.hoursGiven.sentence) y = para(snapshot.hoursGiven.sentence, y, { size: 10, after: 16 });
  return y;
}

// IRS Pub 1771's line, said only where it is true. A snapshot from before YEAREND-1 (its lines carry no `kind`) never
// recorded what was received, so it keeps the words it was issued with.
function goodsSentence(items) {
  if (items.length && items.every(i => i.kind === undefined)) return "No goods or services were provided in exchange for these contributions, unless otherwise noted on the individual gift receipt for a specific contribution.";
  const n = items.filter(i => i.goodsValue > 0).length, gifts = items.filter(i => i.kind === "gift" || i.kind === "property").length;
  if (!n) return "No goods or services were provided in exchange for these contributions.";
  if (n === gifts) return `Goods or services were provided in exchange for ${n === 1 ? "this contribution, with its value" : "these contributions, with their value"} shown beside ${n === 1 ? "it" : "each"}.`;
  return `Goods or services were provided in exchange for ${n === 1 ? "one" : n} of these contributions, with ${n === 1 ? "its" : "their"} value shown beside ${n === 1 ? "it" : "each"}. No goods or services were provided in exchange for the others.`;
}

const pageIndex = doc => { const r = doc.bufferedPageRange(); return r.start + r.count - 1; };

function renderReceiptPdf(snapshot) {
  const PDFDocument = require("../shared/pdfDoc");
  const doc = new PDFDocument({ margin: 50, size: "LETTER", bufferPages: true });
  return new Promise((resolve, reject) => {
    const chunks = [];
    doc.on("data", c => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    draw(doc, snapshot);
    doc.end();
  });
}

// Many snapshots, one file. `next()` gives the next list of snapshots, or an empty one at the end, so a run of thousands
// is never in memory at once; the pages go out to `out` as they are drawn, and the event loop gets a turn between papers.
async function renderBatch(next, out) {
  const PDFDocument = require("../shared/pdfDoc");
  const doc = new PDFDocument({ margin: 50, size: "LETTER", bufferPages: true, autoFirstPage: false });
  const ended = new Promise((resolve, reject) => { out.on("finish", resolve); out.on("close", resolve); out.on("error", reject); doc.on("error", reject); });
  doc.pipe(out);
  const logos = new Map();
  let n = 0;
  for (let list = await next(); list.length && !out.destroyed; list = await next()) {
    for (const s of list) {
      doc.addPage();
      draw(doc, s, { logos });
      doc.flushPages();
      n++;
      await new Promise(r => setImmediate(r));
    }
  }
  if (!n) { doc.addPage(); doc.font("Helvetica").fontSize(12).text("There is nothing to print in this run."); }
  doc.end();
  await ended;
  return n;
}

module.exports = { renderReceiptPdf, renderBatch, goodsSentence };
