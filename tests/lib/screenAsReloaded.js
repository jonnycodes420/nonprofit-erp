// tests/lib/screenAsReloaded.js · FIX-90 item 1. THE SCREEN AFTER A CHANGE IS THE SCREEN A RELOAD SHOWS.
//
// FIX-87's census asked whether each removing ROUTE names a table some screen hears. Every one the fleet still found stale
// (24 Dec) named one: the screen did not listen, or read again before the server had finished. So this asks the screen.
// Each step opens a page, makes one change through the page's own api.js (window.__stewardFetch: the real header, the
// announcement, the follow of the worker), waits, reads what the page says, reloads it, and reads it again. The two must
// match, line for line. `hidden` runs the page as a window behind another one (visibilityState "hidden").
"use strict";

// The page's words, a line each: what changes by itself (a toast, a clock) is not a figure.
const READ = sel => {
  const root = document.querySelector(sel || "main") || document.body;
  const skip = new Set([...root.querySelectorAll('[role="status"],[data-testid="undo-toast"],[data-testid="dh-checked"]')]);
  const out = [];
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) {
    const p = n.parentElement;
    if (!p || p.closest("style,script") || [...skip].some(s => s.contains(p)) || !p.getClientRects().length) continue;
    const t = n.textContent.replace(/\s+/g, " ").trim();
    if (t) out.push(t);
  }
  // A spinner has no words, so it is read as the line "…" (shared.jsx's Spin, and any other turning on the same keyframes): waited
  // for like the rest, and a mismatch if it never stops. CI, 28 Dec: the Giving tab was read while "What they support" still spun.
  for (const el of root.querySelectorAll('[style*="animation"]')) if (el.style.animationName === "sp" && el.getClientRects().length) out.push("…");
  return out;
};
const QUIET = /^(just now|\d+ (second|minute)s? ago|Saved\.?)$/i;
const diff = (live, fresh) => {
  const count = a => a.reduce((m, x) => m.set(x, (m.get(x) || 0) + 1), new Map());
  const l = count(live), f = count(fresh), out = [];
  for (const [t, n] of l) if (!QUIET.test(t) && n > (f.get(t) || 0)) out.push("- " + t);
  for (const [t, n] of f) if (!QUIET.test(t) && n > (l.get(t) || 0)) out.push("+ " + t);
  return out;
};

// A page still drawing says so with one of these, a line of its own. It is waited for, never excused.
const DRAWING = lines => lines.some(t => t === "Updating…" || t === "…" || /^Loading\b.*…$/.test(t));

// A signed-in window, in front or behind another one.
async function open(browser, session, hidden) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: "block" });
  await ctx.addInitScript(([tk, u, o, hid]) => {
    localStorage.setItem("npe_token", tk); localStorage.setItem("npe_user", u); localStorage.setItem("npe_org", o);
    localStorage.setItem("steward_test_hooks", "1");
    if (hid) { Object.defineProperty(document, "visibilityState", { get: () => "hidden" }); Object.defineProperty(document, "hidden", { get: () => true }); }
  }, [session.token, JSON.stringify(session.user), JSON.stringify(session.org), hidden]);
  const page = await ctx.newPage();
  return { ctx, page };
}

// One step: { what, url, shows (there before the change), ready (there before and after), before (clicks after open, run again after the reload), change (page) => status, sel, settle }
async function step(browser, app, session, s, { hidden = false, settle = 4000, drain = async () => {} } = {}) {
  const { ctx, page } = await open(browser, session, hidden);
  const send = (m, p, b) => page.evaluate(([m, p, b]) => window.__stewardFetch(p, { method: m, ...(b ? { body: JSON.stringify(b) } : {}) }).then(r => ({ ok: true, r }), e => ({ ok: false, e: String(e.message) })), [m, p, b || null]);
  const show = async () => { if (s.ready) await page.locator(s.ready).first().waitFor({ timeout: 20000 }); if (s.before) await s.before(page); await page.waitForLoadState("networkidle").catch(() => {}); await page.waitForTimeout(500); };
  try {
    await drain();   // what the fixtures queued is done before the page is read
    await page.goto(app + s.url, { waitUntil: "networkidle", timeout: 60000 });
    if (s.shows) await page.locator(s.shows).first().waitFor({ state: "attached", timeout: 20000 });   // there before the change; it may be gone after
    await show();
    let was = await page.evaluate(READ, s.sel);
    for (let i = 0; i < 30 && DRAWING(was); i++) { await page.waitForTimeout(500); was = await page.evaluate(READ, s.sel); }
    const wrote = await s.change({ page, send });
    if (wrote && wrote.ok === false) return { what: s.what, hidden, ok: false, why: "the change failed: " + wrote.e };
    // FIX-89 (CI, 24 Dec): on a busy machine a person's scores landed between the two reads, so each was right for its own
    // moment and they differed. The server finishes first (`drain`); then the page has `settle` to be right, as before.
    await drain();
    await page.waitForTimeout(settle);
    // "Updating…" is Steward saying the server is still working. It is waited for, never excused: still there after 15 s, it
    // is a line the reload doesn't have.
    let live = await page.evaluate(READ, s.sel);
    for (let i = 0; i < 30 && DRAWING(live); i++) { await page.waitForTimeout(500); live = await page.evaluate(READ, s.sel); }
    await page.reload({ waitUntil: "networkidle", timeout: 60000 });
    await show();
    // the reload has settled when it says the same thing twice (a rail line can land late) and nothing on it is still "Updating…"
    let fresh = await page.evaluate(READ, s.sel);
    for (let i = 0; i < 40; i++) { await page.waitForTimeout(500); const again = await page.evaluate(READ, s.sel); const same = !diff(fresh, again).length; fresh = again; if (same && i && !DRAWING(again)) break; }
    // "The same twice" can be twice without a rail that lands late (FIX-89): while the two differ, the reload gets up to 20 s more to finish.
    // It never goes back to an old figure, so a page that is stale differs to the end and fails; `live` is not read again.
    for (let i = 0; i < 40 && diff(live, fresh).length; i++) { await page.waitForTimeout(500); fresh = await page.evaluate(READ, s.sel); }
    const stale = diff(live, fresh);
    // a step whose reload shows nothing new proves nothing: it says so rather than pass
    const moved = diff(was, fresh).length > 0;
    return { what: s.what, hidden, ok: moved && !stale.length, moved, stale: stale.slice(0, 14), why: !moved ? "the change moved nothing on this page, reload or not" : "" };
  } catch (e) { return { what: s.what, hidden, ok: false, why: String(e.message).split("\n")[0].slice(0, 200) }; }
  finally { await ctx.close(); }
}

// Steps side by side (`width` at a time); a step never shares a record with another.
async function walk(browser, app, session, steps, opts = {}) {
  const out = new Array(steps.length); let next = 0;
  await Promise.all(Array.from({ length: opts.width || 4 }, async () => { for (let i; (i = next++) < steps.length;) out[i] = await step(browser, app, session, steps[i], { ...opts, hidden: steps[i].hidden ?? opts.hidden }); }));
  return out;
}
module.exports = { walk, step, open, diff };
