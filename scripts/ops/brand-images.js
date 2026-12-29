// scripts/ops/brand-images.js · LOGO-1. The link-preview image and the LinkedIn cover, drawn from the logo file.
// Writes client/public/og-image.{svg,png} and linkedin-cover.{svg,png}. Run it after changing the words here:
//   node scripts/ops/brand-images.js      (needs playwright, like the browser legs)
"use strict";
const fs = require("fs"), path = require("path");
const PUB = path.join(__dirname, "..", "..", "client", "public");
const logo = fs.readFileSync(path.join(PUB, "brand", "steward-logo-on-dark.svg"), "utf8").match(/<path[^>]*\/>/)[0];
const mark = (x, y, w) => `<svg x="${x}" y="${y}" width="${w}" height="${(w * 256 / 1018.3).toFixed(1)}" viewBox="-8 -8 1018.3 256">${logo}</svg>`;
const text = (x, y, size, family, fill, words, anchor = "start") => `<text x="${x}" y="${y}" font-family="${family}" font-size="${size}" fill="${fill}" text-anchor="${anchor}">${words}</text>`;
const SERIF = "Besley, Georgia, 'Times New Roman', serif", SANS = "Jost, Helvetica, Arial, sans-serif";
const CREAM = "#f0ede6", SOFT = "#c9beac";
const svg = (w, h, inner) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">\n  <rect width="${w}" height="${h}" fill="#0f1a12"/>\n  ${inner.join("\n  ")}\n</svg>\n`;
const OUT = {
  "og-image": [1200, 630, [mark(74, 84, 560),
    text(82, 372, 50, SERIF, CREAM, "Steward tells you who to call"), text(82, 436, 50, SERIF, CREAM, "today, and what to say."),
    text(82, 548, 27, SANS, SOFT, "The fundraising OS for nonprofits. stewardapp.dev")]],
  "linkedin-cover": [1128, 191, [mark(46, 48, 378), text(1080, 92, 24, SANS, CREAM, "The fundraising OS for nonprofits.", "end"), text(1080, 126, 19, SANS, SOFT, "stewardapp.dev", "end")]],
};

(async () => {
  const { chromium } = require("playwright");
  const b = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
  const font = f => fs.readFileSync(path.join(PUB, "fonts", f)).toString("base64");
  const faces = `@font-face{font-family:Besley;src:url(data:font/woff2;base64,${font(process.env.BESLEY || "besley-app-latin.woff2")})}@font-face{font-family:Jost;src:url(data:font/woff2;base64,${font(process.env.JOST || "jost-app-latin.woff2")})}`;
  for (const [name, [w, h, inner]] of Object.entries(OUT)) {
    const s = svg(w, h, inner);
    fs.writeFileSync(path.join(PUB, name + ".svg"), s);
    const p = await b.newPage({ viewport: { width: w, height: h } });
    await p.setContent(`<style>${faces}body{margin:0}svg{display:block}</style>${s}`);
    await p.evaluate(() => Promise.all([...document.fonts].map(f => f.load())));
    await p.screenshot({ path: path.join(PUB, name + ".png") });
  }
  await b.close();
})();
