// server/receipts/receiptDraw.js · RECEIPTS-1. THE PARTS OF THE RECEIPT PDF THAT NAME THE DONOR
// AND THE GIFT, drawn for renderReceiptPdf (server/boot/helpers-3.js).
//
//   orgLine()     the header band's last line: EIN and the org's address. The org's legal name,
//                 address and EIN live in the header (and the footer's tax line), nowhere else.
//   donorBlock()  the donor's name and, under it, the donor's own mailing address from the
//                 snapshot. Blank when there is none: never the org's address.
//   giftBox()     a gift of money: GIFT DATE · AMOUNT · PAYMENT METHOD, then the goods-or-services
//                 sentence. A gift of property (in-kind, stock): DESCRIPTION OF PROPERTY and
//                 DATE RECEIVED, the goods-or-services sentence, and the line that Steward states
//                 no value. No AMOUNT box (IRS Pub 1771: the donor determines the value).
"use strict";

const { canPrint } = require("../shared/pdfDoc");
const GOODS = "goods or services";   // what a paper says when nobody wrote what was given in return

// FIX-312: a receipt is always made, because the donor needs it for tax. A name whose letters the PDF can't print yet
// (Arabic, Hebrew, Thai, Hindi) gives way to the email address on file, and with none to a line that says where the name
// is: never question marks, never other letters. The snapshot keeps the real name; `printAs` holds the addresses, frozen
// when the paper is made. An address that can't be printed is left off, as a blank one is.
function printAs(people) {
  const by = {};
  for (const p of people) if (p && p.name && !canPrint(p.name) && String(p.email || "").trim() && canPrint(p.email)) by[p.name] = String(p.email).trim();
  return Object.keys(by).length ? { printAs: by } : {};
}
function asPrinted(snapshot) {
  const name = n => (canPrint(n) ? n : (snapshot.printAs || {})[n] || `Name on file with ${snapshot.orgLegalName}`);
  const donor = snapshot.donorName, out = { ...snapshot, donorName: donor && name(donor) };
  // The organization's own message can greet them: their whole name first, then a part of it standing alone.
  const parts = canPrint(donor) ? [] : [donor, ...String(donor).split(/\s+/)].filter(p => p && !canPrint(p));
  if (snapshot.customMessage) out.customMessage = parts.reduce((s, p) => s.split(p).join(name(donor)), snapshot.customMessage);
  // What the organization typed and the paper can't print is left off, never drawn with a gap in it. Settings says so
  // (server/shared/orgPapers.js). Without tax words of its own, the footer has Steward's.
  for (const k of ["donorAddress", "customMessage", "signatureName", "signatureTitle", "taxLanguage"]) if (!canPrint(out[k])) out[k] = "";
  const got = snapshot.quidProQuoDesc;
  if (!canPrint(got)) { out.quidProQuoDesc = GOODS; if (out.goodsServicesSentence) out.goodsServicesSentence = out.goodsServicesSentence.split(got).join(GOODS); }
  if (snapshot.members) out.members = snapshot.members.map(m => ({ ...m, name: name(m.name) }));
  if (snapshot.lineItems) out.lineItems = snapshot.lineItems.map(l => ({ ...l, ...(l.giver ? { giver: name(l.giver) } : {}), ...(canPrint(l.goods) ? {} : { goods: GOODS }) }));
  return out;
}

const oneLine = s => String(s || "").split(/\n+/).map(x => x.trim()).filter(Boolean).join(", ");

function orgLine(snapshot) {
  const ein = `EIN: ${snapshot.orgEin || "Not set"}`;
  const addr = oneLine(snapshot.orgAddress);
  return addr ? `${ein} · ${addr}` : ein;
}

function donorBlock(doc, snapshot, y, C) {
  const { PW, INK, INK3 } = C;
  doc.font("Helvetica-Bold").fontSize(13).fillColor(INK).text(snapshot.donorName || "Valued Donor", 50, y); y = doc.y + 2;
  const addr = String(snapshot.donorAddress || "").trim();
  if (addr) {
    doc.font("Helvetica").fontSize(9).fillColor(INK3).text(addr, 50, y, { width: PW - 100, lineGap: 1 }); y = doc.y;
  }
  return y + 14;
}

function goodsServices(doc, snapshot, y, C, fmtD) {
  const { PW, INK } = C;
  if (snapshot.elsewhereSentence) {
    // FIX-180: an IRA's, a fund's or a workplace program's gift: what was received, if anything, and why none of it is claimed.
    const got = snapshot.paidInAll != null && snapshot.goodsServicesSentence ? snapshot.goodsServicesSentence
      : snapshot.quidProQuoValue > 0 || snapshot.quidProQuoDesc ? `In exchange for this contribution, ${snapshot.orgLegalName} provided: ${snapshot.quidProQuoDesc || "goods or services"} (estimated fair market value ${fmtD(snapshot.quidProQuoValue)}).`
      : "No goods or services were provided in exchange for this contribution.";
    doc.font("Helvetica").fontSize(9).fillColor(INK).text(`${got} ${snapshot.elsewhereSentence}`, 50, y, { width: PW - 100, lineGap: 2 });
  } else if (snapshot.paidInAll != null && snapshot.goodsServicesSentence) {
    // HOME-3: Partly a gift. AMOUNT above is the gift part; this says what was paid in all.
    doc.font("Helvetica").fontSize(9).fillColor(INK).text(snapshot.goodsServicesSentence, 50, y, { width: PW - 100, lineGap: 2 });
  } else if (snapshot.quidProQuoDesc) {
    doc.font("Helvetica").fontSize(9).fillColor(INK).text(
      `In exchange for this contribution, ${snapshot.orgLegalName} provided: ${snapshot.quidProQuoDesc} (estimated fair market value ${fmtD(snapshot.quidProQuoValue)}). Only the amount of your contribution in excess of that value, ${fmtD(snapshot.deductibleAmount)}, is tax-deductible.`,
      50, y, { width: PW - 100, lineGap: 2 });
  } else {
    doc.font("Helvetica").fontSize(9).fillColor(INK).text("No goods or services were provided in exchange for this contribution.", 50, y, { width: PW - 100 });
  }
  return doc.y;
}

function giftBox(doc, snapshot, y, C, fmtD) {
  const { PW, INK, INK3, BG, GREEN } = C;
  const nc = snapshot.nonCash;
  if (nc) {
    const descW = PW - 100 - 24 - 150;
    doc.font("Helvetica-Bold").fontSize(11);
    const descH = Math.max(14, doc.heightOfString(nc.description || "", { width: descW }));
    const stockH = nc.stock && nc.stock !== nc.description ? 14 : 0;
    const boxH = 34 + descH + stockH;
    doc.rect(50, y, PW - 100, boxH).fill(BG);
    doc.font("Helvetica").fontSize(7).fillColor(INK3).text("DESCRIPTION OF PROPERTY", 62, y + 10);
    doc.font("Helvetica-Bold").fontSize(11).fillColor(INK).text(nc.description || "", 62, y + 22, { width: descW });
    if (stockH) doc.font("Helvetica").fontSize(9).fillColor(INK3).text(nc.stock, 62, y + 22 + descH + 2, { width: descW });
    doc.font("Helvetica").fontSize(7).fillColor(INK3).text("DATE RECEIVED", PW - 50 - 150, y + 10);
    doc.font("Helvetica-Bold").fontSize(11).fillColor(INK).text(snapshot.giftDate, PW - 50 - 150, y + 22, { width: 138 });
    y += boxH + 18;
    y = goodsServices(doc, snapshot, y, C, fmtD) + 8;
    doc.font("Helvetica").fontSize(9).fillColor(INK).text(nc.noValueSentence, 50, y, { width: PW - 100, lineGap: 2 });
    return doc.y + 16;
  }
  doc.rect(50, y, PW - 100, 66).fill(BG);
  doc.font("Helvetica").fontSize(7).fillColor(INK3).text("GIFT DATE", 62, y + 10);
  doc.font("Helvetica-Bold").fontSize(11).fillColor(INK).text(snapshot.giftDate, 62, y + 22);
  doc.font("Helvetica").fontSize(7).fillColor(INK3).text("AMOUNT", 230, y + 10);
  doc.font("Helvetica-Bold").fontSize(11).fillColor(GREEN).text(fmtD(snapshot.amount), 230, y + 22);
  doc.font("Helvetica").fontSize(7).fillColor(INK3).text("PAYMENT METHOD", 390, y + 10);
  doc.font("Helvetica-Bold").fontSize(11).fillColor(INK).text(snapshot.paymentMethod || "Not set", 390, y + 22);
  y += 84;
  return goodsServices(doc, snapshot, y, C, fmtD) + 16;
}

module.exports = { printAs, asPrinted, orgLine, donorBlock, giftBox };
