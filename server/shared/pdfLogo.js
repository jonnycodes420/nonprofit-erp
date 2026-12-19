// server/shared/pdfLogo.js · FIX-68 item 8. A LOGO ON PAPER AT A SIZE SOMEBODY CAN READ.
//
// Every PDF fitted the logo in a box as wide as it is tall, so a logo with words in it (four times as wide as tall)
// printed as a sliver 14 points high. It gets the room the name beside it leaves, up to 130 points.
"use strict";
const WIDEST = 130;

// Draws `logo` against the right edge. `nameRight` is where the words on its left end. A logo that will not draw costs
// the logo, never the page.
function drawLogoRight(doc, logo, { right, y, nameRight, maxH, least = 60 }) {
  if (!logo) return;
  const w = Math.max(least, Math.min(WIDEST, right - nameRight - 14));
  try { doc.image(logo, right - w, y, { fit: [w, maxH], align: "right" }); } catch { /* the page stands without it */ }
}

module.exports = { drawLogoRight, WIDEST };
