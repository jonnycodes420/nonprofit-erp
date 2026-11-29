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

async function everyControlAnswers(browser, { auth, api, password, officer = null, APP, ok, tabs, donorId, profileTabs }) {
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

module.exports = { everyControlAnswers };
