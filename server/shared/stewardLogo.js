// server/shared/stewardLogo.js · LOGO-1. STEWARD'S LOGO IN WHAT THE SERVER MAKES: Steward's own emails, pages and PDFs.
// Never on what an organization sends its donors: that carries the organization's own logo.
//
// Email gets a PNG, because many mail apps show no SVG, on a filled ground, because a mail app in dark mode recolors the
// page and not the picture and ink on nothing would vanish. The files are Jonathan's own at 600 pixels wide
// (client/public/brand/ for email, assets/brand/ for paper); never redraw, stretch or recolor one. Every one is 600 by 160,
// as the logo before it was (LOGO-2): an email already in an inbox asks for the same address at that shape.
"use strict";
const path = require("path");
const { publicAppUrl } = require("./publicUrl");

const PAPER = path.join(__dirname, "..", "..", "assets", "brand", "steward-logo-on-white.png");

// `ground` is what it sits on: "cream", "white" or "ink".
function mailLogo(ground = "cream", width = 150) {
  const height = Math.round(width * 160 / 600), words = ground === "ink" ? "#f0ede6" : "#0f1a12";
  return `<img src="${publicAppUrl()}/brand/steward-logo-on-${ground}.png" width="${width}" height="${height}" alt="Steward" style="display:inline-block;border:0;width:${width}px;height:${height}px;font-family:Georgia,'Times New Roman',serif;font-size:24px;color:${words};">`;
}
// The first line of an email with no page of its own around it.
const mailLogoLine = () => `<p style="margin:0 0 20px">${mailLogo("white")}</p>`;

// At the left margin of a PDF page. The words after it start under it. A logo that will not draw costs the logo, never the page.
function pdfLogo(doc, { x, y, width = 118 }) {
  try { doc.image(PAPER, x, y, { width }); } catch { return; }
  doc.x = x; doc.y = y + Math.round(width * 160 / 600) + 14;
}

module.exports = { mailLogo, mailLogoLine, pdfLogo };
