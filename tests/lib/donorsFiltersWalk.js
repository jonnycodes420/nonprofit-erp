// tests/lib/donorsFiltersWalk.js · HONEST-9 item 5, in smoke-walk's dead-control pass (deadControlWalk.js).
// EVERY CONTROL ON DONORS EITHER WORKS OR SAYS WHY IT CAN'T.
//
// The fleet (staging, Dec 6):
//   · "The 'Last gift' filter opens with all 5 options disabled and no explanation." It waited for /donors/list-pins,
//     which also counts every tab; on a big org it opened disabled.
//   · "No meeting in 90 days" and "Warm but not asked this year" opened a panel whose count read "…people" and
//     never resolved, while the list behind stayed unfiltered.
//   · "Import & tools" did not close on Esc, and its backdrop covered its own toggle.
//   · Search put unrelated households above an exact name match ("Show households together" ranked by giving).
// HOW IT GOES RED (each run on main's code): Last gift disabled at open with no title; the quick filter leaves the
// directory drawn under its panel; Esc leaves the menu open; the point under the toggle is the backdrop.
"use strict";

async function donorsFiltersAnswer(page, { APP, ok }) {
  await page.goto(APP + "/donors", { waitUntil: "domcontentloaded", timeout: 45000 }).catch(() => {});
  const lg = page.locator('[data-testid="chip-last-gift"]').first();
  await lg.waitFor({ timeout: 15000 }).catch(() => {});
  const at = await lg.evaluate(el => ({ disabled: el.disabled, title: el.title || "", off: [...el.options].filter(o => o.value && o.disabled).length })).catch(() => null);
  ok("Donors · Last gift opens usable, or says why it can't", !!at && (!at.disabled || at.title.length > 0) && at.off === 0, at);

  for (const [tid, panel] of [["filter-no-meeting", "no-recent-meeting"], ["filter-warm-not-asked", "warm-not-asked"]]) {
    await page.goto(APP + "/donors", { waitUntil: "domcontentloaded", timeout: 45000 }).catch(() => {});
    const b = page.locator(`[data-testid="${tid}"]`).first();
    await b.waitFor({ timeout: 15000 }).catch(() => {});
    await b.click().catch(() => {});
    // the count resolves (a number, or the sentence saying it could not), never "…" for good
    await page.waitForFunction(p => { const el = document.querySelector(`[data-testid="${p}"]`); return !!el && !/…\s*people/.test(el.innerText); }, panel, { timeout: 25000 }).catch(() => {});
    const r = await page.evaluate(p => { const el = document.querySelector(`[data-testid="${p}"]`);
      return { shown: !!el, text: el ? el.innerText.replace(/\s+/g, " ").slice(0, 160) : "", note: !!document.querySelector('[data-testid="quick-filter-list-note"]') }; }, panel);
    ok(`Donors · ${tid}: the count resolves and the list behind is the panel's`, r.shown && !/…\s*people/.test(r.text) && r.note, r);
  }

  await page.goto(APP + "/donors", { waitUntil: "domcontentloaded", timeout: 45000 }).catch(() => {});
  const tools = page.locator('[data-testid="donors-tools-toggle"]').first();
  await tools.waitFor({ timeout: 15000 }).catch(() => {});
  await tools.click().catch(() => {}); await page.waitForTimeout(400);
  const opened = await tools.getAttribute("aria-expanded").catch(() => null);
  const box = await tools.boundingBox().catch(() => null);
  const onTop = box ? await page.evaluate(([x, y]) => { const e = document.elementFromPoint(x, y); return !!e && !!e.closest('[data-testid="donors-tools-toggle"]'); }, [box.x + box.width / 2, box.y + box.height / 2]) : false;
  await page.keyboard.press("Escape"); await page.waitForTimeout(400);
  const after = await tools.getAttribute("aria-expanded").catch(() => null);
  ok("Donors · Import & tools: its toggle stays on top while open, and Esc closes it", opened === "true" && onTop && after === "false", { opened, onTop, after });

  // An exact name comes first: the list's own first name, searched for in full, is the first row.
  await page.goto(APP + "/donors", { waitUntil: "domcontentloaded", timeout: 45000 }).catch(() => {});
  await page.waitForTimeout(2500);
  const names = await page.evaluate(() => { const seen = new Set(), out = [];
    for (const a of document.querySelectorAll('.app-content a[href^="/donors/d_"]')) { const t = a.innerText.trim(); if (t && !seen.has(t)) { seen.add(t); out.push(t); } }
    return out; });
  const want = names.find(n => n.split(/\s+/).length >= 2) || names[0];
  if (want) {
    const sb = page.locator(".donors-search").first();
    await sb.fill(want).catch(() => {});
    await page.waitForFunction(w => new URL(location.href).searchParams.get("q") === w, want, { timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(2500);
    const first = await page.evaluate(() => { for (const a of document.querySelectorAll('.app-content a[href^="/donors/d_"]')) { const t = a.innerText.trim(); if (t) return t; } return null; });
    ok("Donors · search: the exact name is the first row", first === want, { want, first });
  } else ok("Donors · search: the list has a name to search for", false);
}

module.exports = { donorsFiltersAnswer };
