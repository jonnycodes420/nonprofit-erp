// tests/lib/deadControlWalk.js · GUARD-1 item 1, smoke-walk's last leg. EVERY CONTROL ANSWERS.
//
// On every screen the walk opens (Home, every rail tab, a donor's profile and each of its tabs,
// the public Lost and Found audit, and Home as a staff member without Major Gifts), every enabled
// button, link and menu item is clicked, and a click that changes nothing within two seconds (no
// request, no dialog, no navigation, no change to the page) fails the walk. tests/lib/deadControls.js
// is the pass and says what counts. It runs LAST: its clicks write (a thread planned, a section
// moved), and every other leg reads the demo as it was seeded.
//
// The fleet's cases, run on main's code (GUARD-1's report has each):
//   · Home's "Open the pipeline" for a staff member without Major Gifts: red. The move was refused and
//     landed on Home, where she already was.
//   · The top bar's org pill (shown once a browser has used two orgs): red. A <div> drawn as a button;
//     the pass treats a bordered pill in the top bar as a control.
//   · Lost and Found's "Run the free audit" with no file, and the note dialog's "Attach a file": each
//     opens the system file picker, which this pass counts (a file chooser is a dialog).
//   · "Show one at a time" in the Thread: answered on main (it folds the list back).
// HOW IT GOES RED: plant <button type="button" onClick={() => {}}> in Home's card heads, or put the
// org pill back as a <div>; both fail "every control answers a click · Home".
// It takes about seven minutes on a laptop: each screen clicks at most 40 controls (25 on a profile
// tab, whose header and rail are clicked once for all eight), a control repeated row by row once,
// and five inside any dialog a click opens.
"use strict";

const { deadControls } = require("./deadControls");
const M = require("./donorsMenus");   // FIX-102: the menus above the Donors list

async function everyControlAnswers(browser, { auth, api, password, officer = null, APP, ok, tabs, donorId, profileTabs, only = false }) {   // LANES-1: only = Home and `tabs`, one product's
  profileTabs = profileTabs.filter(t => t !== "related");   // the rail's Household and related is a dialog, reached from its tabs
  if (!officer && api) {   // the seeded staff member, who has no Major Gifts tick
    const off = await api("POST", "/auth/login", null, { email: "officer@harborlight.demo", password });
    officer = off.status === 200 ? off.body : null;
    ok("the walk can sign in as the seeded staff member", !!officer, off.status);
  }
  const t0 = performance.now();
  const global = new Map();
  const pageFor = async (a, { orgsSeen } = {}) => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    await page.addInitScript(([t, u, o, seen]) => {
      localStorage.setItem("npe_token", t); localStorage.setItem("npe_user", u); localStorage.setItem("npe_org", o);
      // A browser that has been signed in to two orgs: the top bar names the org (HARDEN-1), and its pill is a control.
      if (seen) localStorage.setItem("steward_orgs_seen", seen);
    }, [a.token, JSON.stringify(a.user), JSON.stringify(a.org), orgsSeen ? JSON.stringify(orgsSeen) : null]);
    return page;
  };
  const settleOn = page => async () => {
    await page.waitForFunction(() => {
      const m = document.querySelector(".app-content") || document.querySelector("main") || document.body;
      return (m.innerText || "").trim().length > 0 && m.querySelectorAll("*").length > 8;
    }, null, { timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(300);
  };
  const screen = async (page, name, url, prep, seenBy = global, done = new Set()) => {
    const settle = settleOn(page);
    await page.goto(APP + url, { waitUntil: "domcontentloaded", timeout: 45000 }).catch(() => {});
    await settle();
    if (prep) await prep(page);
    const r = await deadControls(page, { what: name, global: seenBy, done, settle, max: url.startsWith("/donors/") ? 25 : 40 });
    ok(`every control answers a click · ${name} (${r.checked} checked)`, r.dead.length === 0, r.dead.slice(0, 6));
    // Not this build's rule, so said, not failed: a destructive control that acted without asking
    // (a tag removed at once) is listed for the brief that owns undo and confirm.
    for (const a of r.acted) console.log(`  NOTE  acted without asking first · ${a}`);
    return r;
  };

  const page = await pageFor(auth, { orgsSeen: [auth.org && auth.org.id, "org_another_seen"] });
  await screen(page, "Home", "/dashboard");
  for (const id of tabs) await screen(page, `tab ${id}`, `/app/${id}`);
  // TRUST-3 item 6: the Donors list's two controls a click can't judge, the search box and the sort menu, each
  // driven the way a person does and checked against what the screen then says. The pass never typed or picked.
  if (!only) await donorsListAnswers(page, { APP, ok });
  if (!only) await require("./donorsFiltersWalk").donorsFiltersAnswer(page, { APP, ok });   // HONEST-9 item 5: Donors' filters
  // The profile's header and rail are the same on every tab: clicked on the first, and each tab's own
  // controls on its own.
  const profileDone = new Set();
  if (donorId) for (const tab of profileTabs) {
    await screen(page, `donor profile · ${tab}`, `/donors/${encodeURIComponent(donorId)}`, async p => {
      if (tab === "activity") return;
      const b = p.locator(`.dp-tabs [data-tab="${tab}"]`).first();
      if (await b.count()) { await b.click().catch(() => {}); await p.waitForTimeout(700); }
    }, global, profileDone);
  }
  await page.close();

  if (only) return void console.log(`  · every-control pass: ${((performance.now() - t0) / 1000).toFixed(0)} s`);
  const pub = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  await screen(pub, "Lost and Found (no file)", "/tools/lost-and-found");
  await pub.close();

  if (officer) {
    const o = await pageFor(officer);
    const r = await screen(o, "Home, as staff without Major Gifts", "/dashboard", null, new Map());   // another person: the top bar is judged again
    void r;
    await o.close();
  }
  // A rail or top-bar control that did nothing on the one screen that showed it never got its
  // second screen: it is dead too.
  const once = [...global].filter(([, v]) => v !== "alive" && v !== "dead").map(([k, v]) => `${v} · ${k.replace(/^\w+\|/, "")}`);
  ok("every control answers a click · the controls shown on one screen only", once.length === 0, once.slice(0, 6));
  console.log(`  · every-control pass: ${((performance.now() - t0) / 1000).toFixed(0)} s`);
}

// The search box empties the filter (the address loses ?q=), and Sort: name lists the names A to Z as shown.
async function donorsListAnswers(page, { APP, ok }) {
  await page.goto(APP + "/donors", { waitUntil: "domcontentloaded", timeout: 45000 }).catch(() => {});
  const box = page.locator(".donors-search").first();
  await box.waitFor({ timeout: 15000 }).catch(() => {});
  if (!(await box.count().catch(() => 0))) { ok("the Donors list's search box is on screen", false); return; }
  await box.click().catch(() => {}); await page.keyboard.type("an", { delay: 40 }); await page.waitForTimeout(900);
  const typed = new URL(page.url()).searchParams.get("q");
  await page.keyboard.press("Backspace"); await page.keyboard.press("Backspace"); await page.waitForTimeout(1200);
  const left = new URL(page.url()).searchParams.get("q");
  ok("emptying the Donors search box clears the search (the address keeps no ?q=)", typed === "an" && !left, { typed, left });
  // Clear inside the open Filters panel: the panel closes with the filters (the pass alone closes the panel first).
  await page.goto(APP + "/donors?q=an", { waitUntil: "domcontentloaded", timeout: 45000 }).catch(() => {});
  const more = page.locator('[data-testid="donors-filters-toggle"]').first();
  await more.waitFor({ timeout: 15000 }).catch(() => {});
  ok("the Donors list has its Filters button", (await more.count().catch(() => 0)) > 0);
  if (await more.count().catch(() => 0)) {
    await M.openMenu(page, "filters", '[data-testid="filters-clear"]').catch(() => {}); await page.waitForTimeout(400);
    const opened = await more.getAttribute("aria-expanded").catch(() => null);
    await page.locator('[data-testid="filters-clear"]').first().click().catch(() => {}); await page.waitForTimeout(900);
    const q = new URL(page.url()).searchParams.get("q");
    const still = await more.getAttribute("aria-expanded").catch(() => null);
    ok("Clear filters clears the search and closes the Filters panel", opened === "true" && still !== "true" && !q, { opened, still, q });
  }
  const sort = (await M.openMenu(page, "options", '[data-testid="dir-sort"]').catch(() => page)).locator('[data-testid="dir-sort"]').first();
  ok("List options holds Sort by", (await sort.count().catch(() => 0)) > 0);
  if (await sort.count().catch(() => 0)) {
    await sort.selectOption("name").catch(() => {});
    await M.closeMenu(page).catch(() => {});
    await page.waitForFunction(() => /[?&]sort=name\b/.test(location.search), null, { timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(1500);
    // each person's link, once, in the order the list draws them (a row links its name twice: the avatar and the name)
    const names = await page.evaluate(() => { const seen = new Set(), out = [];
      for (const a of document.querySelectorAll('.app-content a[href^="/donors/"]')) { const h = a.getAttribute("href"), t = a.innerText.trim(); if (!t || seen.has(h)) continue; seen.add(h); out.push(t); }
      return out; });
    // A to Z as a reader means it (the database's order ignores spaces and punctuation at first): each name is at or
    // after the one above it. Before TRUST-3 the order was by last word ("Fr3 Recheck" above "Thanks Walk" above "Ansel").
    const C = new Intl.Collator("en", { sensitivity: "base", ignorePunctuation: true, numeric: false });
    const outOfOrder = names.map((n, i) => (i && C.compare(names[i - 1], n) > 0 ? `${names[i - 1]} above ${n}` : null)).filter(Boolean);
    ok(`Sort: name lists the names A to Z as they are shown (${names.length} rows)`, names.length > 1 && outOfOrder.length === 0, outOfOrder.slice(0, 4));
  }
}

module.exports = { everyControlAnswers, donorsListAnswers };
