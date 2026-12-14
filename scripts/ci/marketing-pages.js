#!/usr/bin/env node
// scripts/ci/marketing-pages.js · FASTLANE-1. THE MARKETING SITE OPENS IN A BROWSER.
//
// The marketing lane's last check (ci.yml, job `marketing`). Loads the front door's
// pages from the built client in Chromium and fails on any of:
//   · a blank page (less than 80 characters of text in <body> once it settles);
//   · an error boundary ("Something went wrong", main.jsx's boundary);
//   · an uncaught exception, or a console error (the same ignore list smoke-walk uses).
// Pages: / · /about (Who we are) · /how-we-help · /steward-way · /book.
//
// usage: APP_URL=http://localhost:4173 node scripts/ci/marketing-pages.js [--path /x ...]
// env:   PLAYWRIGHT_DIR (where `playwright` is installed; default ~/steward-qa)
// Reads only the local preview. No database, no secret, writes nothing.
"use strict";
const path = require("path");

const APP = (process.env.APP_URL || "http://localhost:4173").replace(/\/+$/, "");
const argv = process.argv.slice(2);
const PATHS = argv.includes("--path") ? argv.filter((a, i) => argv[i - 1] === "--path")
  : ["/", "/about", "/how-we-help", "/steward-way", "/book"];
// smoke-walk.test.js's list: Vercel's own scripts, web fonts and the favicon are not ours.
const IGNORABLE_URL = /\/_vercel\/|fonts\.googleapis|fonts\.gstatic|\/favicon/;
const IGNORABLE_TEXT = /Download the React DevTools/;
const BOUNDARY = /Something went wrong|An error occurred in this part/i;

(async () => {
  if (!/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(APP)) { console.error(`marketing-pages: APP_URL must be loopback (got ${APP})`); process.exit(2); }
  let chromium;
  try { ({ chromium } = require(path.join(process.env.PLAYWRIGHT_DIR || path.join(process.env.HOME || "", "steward-qa"), "node_modules", "playwright"))); }
  catch { console.error("marketing-pages: Playwright not found (set PLAYWRIGHT_DIR)"); process.exit(1); }
  const browser = await chromium.launch();
  let bad = 0;
  try {
    for (const p of PATHS) {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      const trouble = [];
      page.on("pageerror", e => trouble.push("threw: " + String(e.message).slice(0, 160)));
      page.on("console", m => {
        if (m.type() !== "error") return;
        if (IGNORABLE_URL.test((m.location() || {}).url || "") || IGNORABLE_TEXT.test(m.text())) return;
        trouble.push("console: " + m.text().slice(0, 160));
      });
      let status = null;
      try {
        const r = await page.goto(APP + p, { waitUntil: "load", timeout: 30000 });
        status = r ? r.status() : null;
        await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});
        await page.waitForTimeout(500);
      } catch (e) { trouble.push("did not load: " + String(e.message).split("\n")[0].slice(0, 160)); }
      const text = await page.evaluate(() => (document.body && document.body.innerText || "").trim()).catch(() => "");
      if (status && status >= 400) trouble.push(`HTTP ${status}`);
      if (text.length < 80) trouble.push(`blank: ${text.length} characters of text`);
      if (BOUNDARY.test(text)) trouble.push("an error boundary is showing");
      if (trouble.length) { bad++; console.log(`  FAIL  ${p} — ${trouble.slice(0, 4).join(" · ")}`); }
      else console.log(`  PASS  ${p} opens (${text.length} characters, no console error)`);
      await page.close();
    }
  } finally { await browser.close(); }
  console.log(`\n${PATHS.length - bad} passed, ${bad} failed`);
  process.exit(bad ? 1 : 0);
})().catch(e => { console.error(`marketing-pages: ${e.message}`); process.exit(1); });
