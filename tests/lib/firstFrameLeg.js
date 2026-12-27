// tests/lib/firstFrameLeg.js · FIX-74 item 1, run by tests/smoke-walk.test.js (SMOKE_LEG=firstFrame).
//
// A TAB OPENS ON THE TAB ASKED FOR, FROM ITS FIRST FRAME. Jonathan, 20 Dec: clicking Sending in
// Communications drew Campaign emails first, then jumped down when Drafts to review arrived above it;
// Jarvis (HUB-1-F3): /app/communications?view=templates and ?view=brand opened on Everything you've made.
// The same shape lived in Fundraising (?fr=majorgifts drew Overview and rewrote the address before
// Major gifts) and Reports (opened on Giving summary, then jumped to Your dashboard).
//
// Every animation frame from the first paint is recorded (an init script), and a screen fails when any
// frame's selected tab is not the one the address or the click names, when the address passes through
// another tab's address on the way, or when Sending draws its campaign emails before Drafts to review.
// Back and Forward move between tabs. Red on main 52fc2fc: the five addresses above.
"use strict";

// Runs in the page: one line per change of what is on screen.
const RECORDER = `(() => { window.__ff = []; let last = "";
  const id = b => b ? (b.dataset.commsTab || b.dataset.frSection || b.dataset.tab || b.dataset.section || (b.textContent || "").replace(/[0-9,()]/g, "").trim()) : "";
  const tick = () => {
    const lists = [...document.querySelectorAll('[role=tablist]')].filter(t => t.offsetParent);
    const sel = lists.map(t => id(t.querySelector('[role=tab][aria-selected=true]'))).filter(Boolean);
    const st = document.querySelector('[data-settings-id][aria-current]'); if (st && !sel.length) sel.push(st.dataset.settingsId);   // SETTINGS-1: a setting with no tabs is named by the rail
    const dr = document.querySelector('[data-testid=sending-drafts]'), camp = [...document.querySelectorAll('h2,h3')].some(h => /^Campaign emails/.test(h.textContent.trim()));
    const order = camp ? (dr && dr.offsetParent ? "drafts-first" : "campaigns-alone") : "";
    const rep = document.querySelector('[data-report-active]');   // REPORTS-7: the open report (the rail is gone)
    const s = JSON.stringify({ at: location.pathname + location.search, sel, order, report: rep ? rep.dataset.reportActive : "" });
    if (s !== last) { window.__ff.push(JSON.parse(s)); last = s; }
    requestAnimationFrame(tick); };
  requestAnimationFrame(tick); })();`;

const settle = page => page.waitForTimeout(2500);
// FIX-90 (from CI): a page still loading has drawn no tab to judge. On a runner busy with an import, 2.5 s was not always
// enough and the leg read no frame at all. It waits for the first tab to be drawn; the recorder has every frame from then
// on, so what is asked of them is the same. No tab in 20 s still fails (nothing seen).
const drawn = page => page.waitForFunction(() => window.__ff && window.__ff.some(f => f.sel.length), null, { timeout: 20000 }).catch(() => {});
const frames = page => page.evaluate(() => window.__ff.splice(0));
const firstOf = fr => fr.map(f => String(f.sel[0] || "").toLowerCase()).filter(Boolean);

// FIX-92 item 6 (fleet, 26 Dec): the landing page and About opened on a dark, empty first frame. Read as the browser gets
// them, with no script run: the headline is on the page, solid, in a color that isn't the ground behind it. RED ON MAIN:
// the page's own stylesheet comes with the script, so without it the headline is unstyled ink on an ink ground.
async function frontDoor(browser, { APP, ok }) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: "block" });
  try {
    const p = await ctx.newPage();
    await p.route(/\.js(\?|$)/, r => r.abort());
    for (const [at, first] of [["/", null], ["/about", "One who looks after"]]) {   // About opens on the word and its meaning; its h1 is further down
      await p.goto(APP + at, { waitUntil: "load", timeout: 45000 }).catch(() => {});
      const s = await p.evaluate(want => { const h = want ? [...document.querySelectorAll("main *")].filter(e => e.textContent.trim().startsWith(want)).pop() : document.querySelector("h1"); if (!h) return null; let o = 1; for (let e = h; e; e = e.parentElement) o *= Number(getComputedStyle(e).opacity);
        const r = h.getBoundingClientRect(), own = [...document.styleSheets].some(x => { try { return !x.disabled && [...x.cssRules].some(c => /\.fd-root/.test(c.cssText)); } catch { return false; } });
        return { said: h.textContent.trim().slice(0, 60), opacity: o, color: getComputedStyle(h).color, inView: r.top < 900 && r.bottom > 0 && r.width > 100, own }; }, first);
      ok(`§first-frame ${at} has its headline and its own styles before any script runs`, !!s && !!s.said && s.opacity > 0.9 && s.inView && s.own, s);
    }
  } finally { await ctx.close(); }
}

async function firstFrame(page, { APP, ok, donorId }) {
  // 1 · An address names a tab: every frame drawn shows that tab, and the address never passes through another.
  const ADDR = [
    ["/app/communications?subtab=sending", "sending", /subtab=sending/],
    ["/app/communications?view=templates", "templates", /subtab=templates|view=templates/],
    ["/app/communications?view=brand", "brand", /subtab=brand|view=brand/],
    // FIX-79: Major gifts is one page. Off the rail Fundraising's Major gifts tab is it; on the rail the address opens it
    // on its first tab (Top 100, or Pipeline with the Top 100 off). Either way, never Overview first.
    ["/app/fundraising?fr=majorgifts", /^(majorgifts|top100|pipeline)$/, /fr=(majorgifts|top100|pipeline)$|^\/app\/majorgifts\?subtab=(top100|pipeline)$/],
    ["/app/fundraising?fr=campaigns", "campaigns", /fr=campaigns/],
    ["/app/settings?section=team", "team", /section=team/],
    ...(donorId ? [[`/donors/${donorId}#gifts`, "giving", /^\/donors\//]] : []),
  ];
  for (const [addr, want, addrRe] of ADDR) {
    await page.goto(APP + addr, { waitUntil: "domcontentloaded", timeout: 45000 }).catch(() => {});
    await drawn(page);
    await settle(page);
    const fr = await frames(page);
    const seen = firstOf(fr);
    const wrong = seen.filter(x => (want instanceof RegExp ? !want.test(x) : x !== want.toLowerCase()));
    const passedThrough = fr.map(f => f.at).filter(a => !addrRe.test(a) && !/^\/login/.test(a) && a !== addr.split("#")[0]);
    ok(`§first-frame ${addr} opens on ${want} from its first frame`, seen.length > 0 && !wrong.length && !passedThrough.length, { seen, passedThrough });
    if (want === "sending") ok(`§first-frame ${addr} draws Drafts to review before the campaign emails, never after`, !fr.some(f => f.order === "campaigns-alone") || !(await page.locator('[data-testid=sending-drafts]').count()), fr.map(f => f.order));
  }

  // 2 · Reports with nothing asked for opens on its own page (REPORTS-7), and never names one report and then another on the way.
  await page.goto(APP + "/app/reports", { waitUntil: "domcontentloaded", timeout: 45000 }).catch(() => {});
  await settle(page);
  const rf = await frames(page);
  const reportsAt = [...new Set(rf.map(f => (f.at.match(/report=([^&]+)/) || [])[1]).filter(Boolean))];
  ok("§first-frame /app/reports names one report on its way in, never one and then another", reportsAt.length <= 1, reportsAt);

  // 3 · A click on each tab: every frame after it is that tab, and Back and Forward move between tabs.
  for (const [addr, key] of [["/app/communications", "comms-tab"], ["/app/fundraising", "fr-section"], ["/app/settings", null]]) {
    await page.goto(APP + addr, { waitUntil: "domcontentloaded", timeout: 45000 }).catch(() => {});
    await settle(page); await frames(page);
    const ids = await page.evaluate(k => { const tl = [...document.querySelectorAll('[role=tablist]')].filter(t => t.offsetParent)[0];
      return tl ? [...tl.querySelectorAll('[role=tab]')].slice(0, 6).map(b => (k ? b.dataset[k.replace(/-([a-z])/g, (m, c) => c.toUpperCase())] : null) || b.dataset.section || b.textContent.replace(/[0-9,()]/g, "").trim()) : []; }, key);
    const bad = [];
    for (let i = 0; i < ids.length; i++) {
      await page.evaluate(i => { const tl = [...document.querySelectorAll('[role=tablist]')].filter(t => t.offsetParent)[0]; tl.querySelectorAll('[role=tab]')[i].click(); }, i);
      await page.waitForTimeout(1500);
      const fr = await frames(page);
      const wrong = firstOf(fr).filter(x => x !== String(ids[i]).toLowerCase());
      if (wrong.length || fr.some(f => f.order === "campaigns-alone")) bad.push({ clicked: ids[i], frames: fr.map(f => `${f.sel[0]}${f.order ? " " + f.order : ""}`) });
    }
    ok(`§first-frame ${addr}: each tab clicked draws that tab from its first frame`, ids.length > 1 && !bad.length, bad.length ? bad : ids);
    if (ids.length > 2) {
      await page.goBack(); await page.waitForTimeout(1500);
      const back = firstOf(await frames(page));
      await page.goForward(); await page.waitForTimeout(1500);
      const fwd = firstOf(await frames(page));
      ok(`§first-frame ${addr}: Back opens the tab before, Forward the tab after`, back.length && back.every(x => x === String(ids[ids.length - 2]).toLowerCase()) && fwd.length && fwd.every(x => x === String(ids[ids.length - 1]).toLowerCase()), { back, fwd, ids });
    }
  }
}

// The leg as smoke-walk's LEGS take it: its own browser context, signed in as the demo.
function legs({ api, ok, APP, DEMO }) {
  return { firstFrame: async browser => {
    await frontDoor(browser, { APP, ok });
    const auth = (await api("POST", "/auth/login", null, DEMO)).body;
    const d = await api("GET", "/donors?limit=1", auth.token);
    const donorId = ((Array.isArray(d.body) ? d.body : (d.body && (d.body.donors || d.body.rows)) || [])[0] || {}).id || null;
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: "block" });
    await ctx.addInitScript(([t, u, o]) => { localStorage.setItem("npe_token", t); localStorage.setItem("npe_user", u); localStorage.setItem("npe_org", o); },
      [auth.token, JSON.stringify(auth.user), JSON.stringify(auth.org)]);
    await ctx.addInitScript(RECORDER);
    try { await firstFrame(await ctx.newPage(), { APP, ok, donorId }); } finally { await ctx.close(); }
  } };
}

module.exports = { firstFrame, legs };
