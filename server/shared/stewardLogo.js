// server/shared/stewardLogo.js · LOGO-1. STEWARD'S LOGO IN EMAIL, ON A SERVER-DRAWN PAGE AND ON PAPER.
//
// For Steward's own mail and papers only (an org's donors see the org's logo, never this one). Many inboxes
// don't show SVGs, so an email points at a PNG the website serves; with pictures off, the alt text still says
// "Steward". The files are the designer's, only made smaller: never redrawn, recolored or typed in a font.
"use strict";
const path = require("path");
const { publicAppUrl } = require("./publicUrl");

const RATIO = 600 / 158;
const PNG = path.join(__dirname, "brand", "steward-logo.png");

// An <img> for an email or a server-drawn page. onDark: cream, for an ink ground.
function logoImg({ width = 152, onDark = false, style = "" } = {}) {
  const h = Math.round(width / RATIO), color = onDark ? "#f0ede6" : "#0f1a12";
  return `<img src="${publicAppUrl()}/brand/steward-logo-email${onDark ? "-on-dark" : ""}.png" width="${width}" height="${h}" alt="Steward" `
    + `style="display:inline-block;border:0;width:${width}px;height:${h}px;color:${color};font-size:20px;${style}">`;
}

// On a PDF, at the left margin; the text that follows starts below it.
function drawLogo(doc, { width = 118, gap = 18 } = {}) {
  const x = doc.page.margins.left, y = doc.y;
  try { doc.image(PNG, x, y, { width }); doc.x = x; doc.y = y + width / RATIO + gap; } catch { /* the paper stands without it */ }
}

module.exports = { logoImg, drawLogo };
