// tests/lib/yearend2Org.js · YEAREND-2. The year a director's statements didn't foot, in a fleet file's own org.
//
// Staging's shape on Dec 16: someone erased who gave $96, someone erased and in Trash who gave $60, someone deceased who
// gave $40, $20 refunded this year of an older gift, and $11 dated later this year. Two people on file give $50 and $30.
// Books: $50 + $30 + $96 + $40 - $20 = $196; FIX-66 counts $100 of it (no erased person's $96). Statements: $50 + $30 + $11 = $91.
// Difference $9, in three lines (deceased +$40, nothing left -$20, later this year -$11).
"use strict";
const fs = require("fs"), path = require("path");
const { api, q, waitFor, browserLegOrSkip } = require("../helpers");
const { person, give } = require("../fleet/lib/org");
const { civilDay } = require("../clock");
const { DIST } = require("./dist");

const EIN = "00-4821935", LEGAL = "Fleet Harbor Trust, Incorporated", ADDR = "18 Ferry Landing, Rockport, MA 01966";
const setOrg = (org, f) => q(`UPDATE orgs SET receipts_enabled=true, legal_name=$2, ein=$3, receipt_address=$4 WHERE id=$1`, [org, f.legal ?? LEGAL, f.ein === undefined ? EIN : f.ein, f.addr ?? ADDR]);

async function yearend2Org(ORG, tok) {
  const today = civilDay(), Y = Number(today.slice(0, 4)), later = today < `${Y}-12-31`;   // on Dec 31 nothing is later this year
  await setOrg(ORG, {});
  const ids = {};
  for (const [k, name, amount] of [["fern", "Fern Calloway", 50], ["jory", "Jory Blackwood", 30], ["gone", "Ansel Quickthorn", 96], ["binned", "Delphine Marsh", 60], ["late", "Corwin Ashdown", 40]]) {
    ids[k] = await person(tok, name); await give(tok, ids[k], { amount, date: today });
  }
  ids.back = await person(tok, "Tamsin Rook");
  const old = await give(tok, ids.back, { amount: 200, date: `${Y - 1}-06-01` });
  const rf = await api("POST", `/gifts/${old}/refund`, tok, { amount: 20, date: today, reason: "Asked for part of it back" });
  if (rf.status >= 300) throw new Error("not refunded: " + JSON.stringify(rf.body));
  if (later) await give(tok, ids.jory, { amount: 11, date: `${Y}-12-31` });
  await q(`UPDATE donors SET deceased=true WHERE id=$1`, [ids.late]);
  for (const k of ["gone", "binned"]) { const r = await api("POST", `/donors/${ids[k]}/erase`, tok, { confirm: "ERASE" }); if (r.status !== 200) throw new Error("not erased: " + JSON.stringify(r.body)); }
  await q(`UPDATE donors SET deleted_at=NOW() WHERE id=$1`, [ids.binned]);
  // FIX-66: the erased person's $96 is in no total, so it is neither in the books' giving nor a line between them.
  return { Y, ids, later, difference: 4000 - 2000 - (later ? 1100 : 0) };
}

// Make the statements and wait for them. { start, id, view }
async function makeRun(tok, year, extra = {}) {
  const start = await api("POST", "/receipts/year-end-run", tok, { year, ...extra });
  if (start.status !== 202) return { start };
  let view = null;
  await waitFor(async () => { view = (await api("GET", `/receipts/year-end/runs/${start.body.runId}`, tok)).body; return view && view.run && !["waiting", "running"].includes(view.run.status); }, { timeout: 60000 });
  return { start, id: start.body.runId, view };
}

// Tax Receipts in a browser, signed in as `email`, on `year` when given: the page opens on last year early in
// the new one, and these gifts are this year's. Returns false when there is no browser to use (and says so).
async function onTaxReceipts(email, password, fn, year = null) {
  const PW = path.join(process.env.PLAYWRIGHT_DIR || path.join(process.env.HOME || "", "steward-qa"), "node_modules", "playwright");
  const why = !fs.existsSync(path.join(DIST, "index.html")) ? "(no client dist)" : !fs.existsSync(PW) ? "(playwright is not installed)" : null;
  if (browserLegOrSkip(why, "(browser leg)")) return false;
  const lg = await api("POST", "/auth/login", null, { email, password });
  const browser = await require(PW).chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    await page.addInitScript(([t, u, o]) => { localStorage.setItem("npe_token", t); localStorage.setItem("npe_user", u); localStorage.setItem("npe_org", o); }, [lg.body.token, JSON.stringify(lg.body.user), JSON.stringify(lg.body.org)]);
    await page.goto(`${process.env.APP_URL || "http://localhost:4173"}/app/settings?section=receipts`, { waitUntil: "domcontentloaded", timeout: 60000 });
    await page.locator('[data-testid="year-end-ready"]').waitFor({ timeout: 30000 });
    const pick = page.locator('[data-testid="year-end-year"]');
    if (year && (await pick.inputValue()) !== String(year)) await pick.selectOption(String(year));
    await fn(page);
  } finally { await browser.close(); }
  return true;
}
// The first amount a line shows, in cents, with its sign: what a person adds up.
const firstAmount = t => { const m = /(-?)\$([\d,]+\.\d\d)/.exec(t || ""); return m ? (m[1] ? -1 : 1) * Math.round(Number(m[2].replace(/,/g, "")) * 100) : null; };

module.exports = { yearend2Org, setOrg, makeRun, onTaxReceipts, firstAmount, EIN, LEGAL, ADDR };
