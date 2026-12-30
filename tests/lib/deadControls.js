// tests/lib/deadControls.js · GUARD-1 item 1. EVERY CONTROL DOES SOMETHING WHEN CLICKED.
//
// The fleet kept finding controls that did nothing: "Show one at a time" in the Thread, Lost and
// Found's "Run the free audit" with no file, Home's "Open the pipeline", the org pill, the note
// dialog's "Attach a file". Each was fixed alone, and the next one shipped. This pass removes the
// class: on a screen, it clicks every enabled, visible button, link and menu item, and a click
// FAILS when nothing happens within two seconds:
//
//   a request   anything the page fetched or posted (not a script, style, font or image, and
//               not a poll the screen was already making before the click);
//   a dialog    window.alert/confirm/prompt, a file chooser, a download or a new tab;
//   navigation  the address changed;
//   the DOM     an element, attribute or word on the page changed (a MutationObserver).
//
// A link with a real href is navigation by construction, and is counted without a click (clicking
// it leaves the screen); a link with no href, or "#", is clicked like a button. A control in a
// dialog the pass itself opened is clicked too, one level deep (that is where "Attach a file"
// lives). A destructive control (Delete, Remove, Archive, …) is clicked and must ASK first: its
// native confirm is dismissed, an in-page dialog is cancelled; one that acts without asking is a
// finding of its own. A control that would send, publish or charge is never clicked (nothing
// sends), nor is Sign out.
//
// deadControls(page, { what, scope, skip, global }) → { checked, dead: [label], acted: [label], skipped }
//   scope   a selector the controls are looked for under (default: the whole page);
//   global  a Set shared across screens: a control outside .app-content (the rail, the top bar,
//           the org pill) is clicked on the first screen that shows it, not on every one.
"use strict";

const WAIT_MS = 2000;
const DESTRUCTIVE = /\b(delete|remove|discard|erase|deactivate|revoke|disconnect|archive|trash|unlink|reset|cancel (the )?(plan|subscription|gift|recurring))\b/i;
const OUTWARD = /^(send\b|send |publish|go live|charge|pay |refund|launch|sign out|log ?out|switch to |start (the )?(trial|subscription)|buy\b|upgrade\b)/i;
// FRESH-4's change marks are polled on their own: a click is not answered by one.
const POLL = /\/changes\/marks(\?|$)|\/perf\/page-ready/;   // and the page-ready beacon
const ASSET = /\.(js|mjs|css|png|jpe?g|gif|svg|webp|ico|woff2?|ttf|map)(\?|$)|\/_vercel\/|fonts\.(googleapis|gstatic)|\/favicon/;

// Installed in the page: a mutation counter and the control finder. A control's key is its
// region, its tag and its label, with an index among controls that share them.
const PROBE = () => {
  if (window.__dc) return;
  const dc = window.__dc = { muts: 0, prints: 0 };
  // A print opens the browser's print dialog, which headless Chromium never draws: counted as the click's answer, as
  // the other native dialogs are (TRUST-3: "Print the brief" was judged once the cap stopped counting Show N controls).
  window.print = () => { dc.prints++; };
  new MutationObserver(list => { for (const m of list) if (!(m.type === "attributes" && m.attributeName === "data-dc-key")) dc.muts++; })
    .observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });   // <head> takes style tags on its own
  const shown = el => {
    if (!el.isConnected || el.closest("[aria-hidden=true],[inert]")) return false;
    const r = el.getBoundingClientRect(); const st = getComputedStyle(el);
    return r.width > 1 && r.height > 1 && st.visibility !== "hidden" && st.display !== "none" && Number(st.opacity) > 0.05 && st.pointerEvents !== "none";
  };
  const label = el => (el.getAttribute("aria-label") || el.innerText || el.title || el.getAttribute("data-testid") || el.value || "")
    .replace(/\s+/g, " ").trim().slice(0, 70);
  const SEL = 'button, a, [role=button], [role=menuitem], [role=menuitemradio], [role=menuitemcheckbox], [role=tab], [role=link], [role=option], summary';
  // Something drawn as a button in the top bar is one to a person: a bordered, rounded box of a few
  // words with no control in it or around it (the org pill was a <div> drawn so, and did nothing).
  const looksLikeAButton = el => {
    if (el.closest(SEL) || el.querySelector(SEL) || !el.closest(".app-topbar")) return false;
    const st = getComputedStyle(el), words = (el.innerText || "").trim();
    return parseFloat(st.borderTopWidth) > 0 && parseFloat(st.borderTopLeftRadius) >= 6 && words.length > 0 && words.length <= 40 && !el.querySelector("div");
  };
  // Each control once, in page order, with its key: its region, its tag and its label, and an index
  // among the controls that share them.
  const controls = host => {
    const seen = new Map(), out = [];
    const all = [...host.querySelectorAll(SEL)];
    for (const el of host.querySelectorAll(".app-topbar div, .app-topbar span")) if (looksLikeAButton(el)) all.push(el);
    all.sort((a, b) => a === b ? 0 : (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) ? -1 : 1);   // in page order
    for (const el of all) {
      if (el.matches("button, a") && el.parentElement && el.parentElement.closest(SEL) && !el.parentElement.closest(SEL).matches("a[href], summary")) continue;
      if (el.disabled || el.getAttribute("aria-disabled") === "true" || !shown(el)) continue;
      // A choice already made (the open tab, the pressed toggle) rightly does nothing again.
      if (["aria-selected", "aria-pressed", "aria-checked"].some(a => el.getAttribute(a) === "true") || el.getAttribute("aria-current")) continue;
      const lab = label(el);
      if (!lab) continue;
      const region = el.closest('[role=dialog],[aria-modal=true],.modal,[data-modal]') ? "dialog" : el.closest(".app-content") ? "page" : "chrome";
      const base = `${region}|${el.tagName.toLowerCase()}|${lab}`;
      const n = seen.get(base) || 0; seen.set(base, n + 1);
      out.push({ el, key: `${base}|${n}`, region, lab });
    }
    return out;
  };
  dc.list = scope => {
    const host = scope ? document.querySelector(scope) : document.body;
    if (!host) return [];
    return controls(host).map(({ el, key, region, lab }) => {
      const href = el.tagName === "A" ? (el.getAttribute("href") || "") : "";
      return { key, region, label: lab, tag: el.tagName.toLowerCase(), href,
        realHref: !!href && href !== "#" && !/^javascript:/i.test(href), destructive: el.hasAttribute("data-destructive") };
    });
  };
  dc.find = (scope, key) => {
    const host = (scope && document.querySelector(scope)) || document.body;
    const hit = controls(host).find(c => c.key === key);
    return hit ? hit.el : null;
  };
  dc.dialogs = () => [...document.querySelectorAll('[role=dialog],[aria-modal=true],[role=alertdialog]')].filter(shown).length;
  // TRUST-3 item 6: what the four looser rules missed. Rows on screen (a "Show N" must reveal them), menus with
  // nothing to choose, and panels a Clear left open.
  // the rows on screen by their words: a "Show N" must bring N rows whose words were not on screen before
  // the people on screen (their profile links): a list of people that names N must show N people it did not show before
  // whether the list a control belongs to lists people: the nearest card, section or panel around it links a profile
  // a link to a row of the page it is on (SIGNALS-1: a timeline line opening its gift) is not a person it lists
  const PROFILE = () => `a[href^="/donors/"]:not([href^="${location.pathname}#"])`;
  dc.listsPeople = el => { const box = el && el.closest('section, [role=tabpanel], [role=dialog], .home-card, article, [data-testid]:not(button):not(a)');
    return !!(box && box !== document.body && box.querySelector(PROFILE())); };
  const hostOf = sc => (sc && document.querySelector(sc)) || document.querySelector(".app-content") || document.body;   // a dialog's own controls count in the dialog
  dc.people = sc => [...new Set([...hostOf(sc).querySelectorAll(PROFILE())].filter(shown).map(el => el.getAttribute("href").split(/[?#]/)[0]))];
  // and when the list isn't people, the page's lines of text (a deposit or a timeline entry is often a plain div)
  dc.rowTexts = sc => { const m = hostOf(sc);
    return [...new Set((m.innerText || "").split("\n").map(t => t.replace(/\s+/g, " ").trim()).filter(Boolean))]; };
  dc.oneChoice = () => [...document.querySelectorAll(".app-content select")].filter(el => shown(el) && !el.disabled && el.options.length <= 1)
    .map(el => (el.getAttribute("aria-label") || el.getAttribute("data-testid") || (el.options[0] && el.options[0].text) || "a menu").slice(0, 60));
  dc.noRecord = () => [...document.querySelectorAll("a[href]")].filter(el => shown(el) && /\/(undefined|null|NaN)(?=[/?#]|$)/.test(el.getAttribute("href") || ""))
    .map(el => `${label(el) || "a link"} (links to ${(el.getAttribute("href") || "").slice(0, 60)}: no record)`);
  dc.expanded = () => [...document.querySelectorAll('.app-content [aria-expanded="true"]')].filter(shown).map(el => label(el));
};
// TRUST-3 item 6 · the rules the fleet's six got past, each with its case:
//   · "12 are coming up · Show them" re-rendered the same capped list: any change to the page counted. A control that
//     names a number and says Show them, Show all or Show N more must put at least half that many (at most 10) people
//     (or, for a list that isn't people, lines) on screen that were not there before (or navigate, or open a dialog). Main's Show them redrew the same people in another layout.
//   · Recent gifts' links were real links (counted without a click) to /donors/undefined. A real link that names no
//     record (…/undefined, …/null) is dead.
//   · "Tag: any" was a <select>, never in the list of controls. A menu on screen with one choice or none is dead.
//   · "Clear filters" changed the page (the chips went), with More filters still open (one Filters panel since FIX-102). A Clear that leaves a panel
//     open (aria-expanded="true") is dead.
const SHOW_N = { test: l => /\bshow (them|all|[\d,]+ more)\b/i.test(l) && !/^see\b/i.test(String(l).trim()) };   // "See all 39 · Show all 39 people" opens a list elsewhere   // "12 are coming up · Show them", "Show 7 more": rows on this screen (See all opens elsewhere)
const NUMBER_OF = label => { const m = /(\d[\d,]*)/.exec(label); return m ? Number(m[1].replace(/,/g, "")) : 0; };
const CLEAR = /^clear( all)?( the)? filters?$/i;
const NO_RECORD = /\/(undefined|null|NaN)(?=[/?#]|$)/;

async function clickAndWatch(page, scope, key, { onDialogBox, want = 0 } = {}) {
  const ctx = page.context();
  const events = [];
  const onReq = r => { if (!ASSET.test(r.url()) && !POLL.test(r.url())) events.push("request " + r.method() + " " + r.url().replace(/^https?:\/\/[^/]+/, "").slice(0, 80)); };
  const onDlg = d => { events.push("dialog " + d.type()); (onDialogBox || (x => x.dismiss()))(d).catch(() => {}); };
  const onChooser = () => events.push("file chooser");
  const onDownload = d => { events.push("download"); d.cancel().catch(() => {}); };
  const onPopup = p => { events.push("new tab"); p.close().catch(() => {}); };
  page.on("request", onReq); page.on("dialog", onDlg); page.on("filechooser", onChooser); page.on("download", onDownload); ctx.on("page", onPopup);
  const before = await page.evaluate(([sc, k]) => ({ url: location.href, muts: window.__dc.muts, prints: window.__dc.prints, dialogs: window.__dc.dialogs(), rows: window.__dc.rowTexts(sc), people: window.__dc.people(sc),
    listsPeople: window.__dc.listsPeople(window.__dc.find(sc, k)) }), [scope || null, key]);
  // People when the control's own list links people (a row redrawn in another layout is not a new row: main's Show
  // them redrew the same people), else the rows' words (deposits, a timeline, a portal's people).
  const byPeople = before.listsPeople && before.people.length > 0, had = new Set(byPeople ? before.people : before.rows);
  // Some of the N may already be on screen elsewhere (Home's five, First thing), so it asks for most of them: at least
  // half. The fleet's Show them brought none.
  const need = Math.max(1, Math.min(10, Math.ceil(want / 2)));   // and at most 10: a long list may draw a page at a time
  const handle = await page.evaluateHandle(([s, k]) => window.__dc.find(s, k), [scope || null, key]);
  const el = handle.asElement();
  let clicked = false;
  if (el) {
    await el.scrollIntoViewIfNeeded({ timeout: 1500 }).catch(() => {});
    // the scroll itself is not the control's doing
    const base = await page.evaluate(() => window.__dc.muts).catch(() => before.muts);
    before.muts = base;
    clicked = await el.click({ timeout: 2500 }).then(() => true).catch(() => false);
  }
  let after = before;
  const t0 = performance.now();
  while (clicked && performance.now() - t0 < WAIT_MS) {
    await page.waitForTimeout(100);
    after = await page.evaluate(() => ({ url: location.href, muts: window.__dc ? window.__dc.muts : 0, prints: window.__dc ? window.__dc.prints : 0, dialogs: window.__dc ? window.__dc.dialogs() : 0 })).catch(() => ({ url: "(navigated)", muts: 0, prints: 0, dialogs: 0 }));
    if (events.length || after.url !== before.url || after.muts !== before.muts || after.prints !== before.prints) break;
  }
  // A control that names N and says Show: wait for its rows (a read may bring them), up to the same two seconds.
  let rowsAfter = null;
  if (clicked && want && after.url === before.url && !(after.dialogs > before.dialogs)) {
    const t1 = performance.now();
    do { const now = await page.evaluate(([p, sc]) => window.__dc ? (p ? window.__dc.people(sc) : window.__dc.rowTexts(sc)) : [], [byPeople, scope || null]).catch(() => []); rowsAfter = now.filter(t => !had.has(t)).length; if (rowsAfter >= need) break; await page.waitForTimeout(150); }
    while (performance.now() - t1 < WAIT_MS);
  }
  page.off("request", onReq); page.off("dialog", onDlg); page.off("filechooser", onChooser); page.off("download", onDownload); ctx.off("page", onPopup);
  if (rowsAfter != null && rowsAfter < need) return { clicked, found: !!el, how: [], short: `named ${want} but showed ${rowsAfter} new`, navigated: false, url: before.url, openedDialog: false, requests: [] };
  const how = [];
  if (after.url !== before.url) how.push("navigated");
  if (after.dialogs > before.dialogs) how.push("opened a dialog");
  if (after.muts !== before.muts) how.push("changed the page");
  if (after.prints > before.prints) how.push("opened the print dialog");
  how.push(...events);
  return { clicked, found: !!el, how, navigated: after.url !== before.url, url: before.url, openedDialog: after.dialogs > before.dialogs, requests: events.filter(e => e.startsWith("request")) };
}

// Put the screen back: leave a dialog the click opened, return to the address it left. When
// something still covers the screen (a panel that is not a dialog), open the screen afresh.
const openDialogs = page => page.evaluate(() => window.__dc ? window.__dc.dialogs() : 0).catch(() => 0);
async function reopen(page, home, settle) {
  await page.goto(home, { waitUntil: "domcontentloaded", timeout: 30000 }).catch(() => {});
  if (settle) await settle();
  await page.evaluate(PROBE).catch(() => {});
}
async function restore(page, r, { settle, base, home }) {
  for (let i = 0; i < 3 && (await openDialogs(page)) > base; i++) {
    await page.keyboard.press("Escape").catch(() => {});
    await page.waitForTimeout(200);
    if ((await openDialogs(page)) <= base) break;
    const closer = page.locator('[role=dialog] button, [aria-modal=true] button').filter({ hasText: /^(cancel|close|not now|keep|no|×|✕|done)$/i }).last();
    if (await closer.count()) await closer.click({ timeout: 1500 }).catch(() => {});
    else { const x = page.locator('[role=dialog] [aria-label*="close" i], [aria-modal=true] [aria-label*="close" i]').last(); if (await x.count()) await x.click({ timeout: 1500 }).catch(() => {}); }
    await page.waitForTimeout(200);
  }
  if (!base && (r.navigated || (await openDialogs(page)) > 0)) return reopen(page, home, settle);
  await page.evaluate(PROBE).catch(() => {});
}

// global: a Map shared by every screen of a walk. A rail or top-bar control is judged on the first
// screen that shows it; one that does nothing there may only lead to where it already is (the
// wordmark on Home), so it gets one more screen and is dead only when it does nothing on both.
async function deadControls(page, { what = "", scope = null, skip = null, global = new Map(), settle = null, max = 90, depth = 1, home = null, done = new Set() } = {}) {
  await page.evaluate(PROBE);
  home = home || page.url();
  const res = { checked: 0, dead: [], acted: [], skipped: [], hrefs: 0 };
  if (depth > 0) for (const m of await page.evaluate(() => window.__dc.oneChoice()).catch(() => [])) res.dead.push(`${what ? what + " · " : ""}${m} (a menu with nothing to choose)`);
  // Every link on screen that names no record, swept after each click too (a tab reveals them; a person's name already
  // judged elsewhere on the screen would hide them from the click-by-label pass).
  const noRecordSeen = new Set();
  const sweepLinks = async () => { for (const m of await page.evaluate(() => window.__dc ? window.__dc.noRecord() : []).catch(() => [])) if (!noRecordSeen.has(m)) { noRecordSeen.add(m); res.dead.push(`${what ? what + " · " : ""}${m}`); } };
  await sweepLinks();
  const skipRe = skip ? new RegExp(skip, "i") : null;
  let n = 0, first = null;
  // The list is read again after every click, so a control a click reveals ("Show one at a time"
  // appears once "Show them" is pressed) is clicked too.
  for (;;) {
    const list = await page.evaluate(s => window.__dc.list(s), scope).catch(() => []);
    // A control whose words were already clicked here is not new (a count that changed, a second
    // "Open" re-keyed): only what a click revealed is.
    // TRUST-3: a control that names a count ("11 are coming up · Show them") is judged first and never cut by the cap:
    // Home has more controls than the cap, and the fleet's Show them sat past it, unclicked.
    const fresh = x => !done.has(x.key) && !done.has("label:" + x.region + "|" + x.label);
    const c = list.find(x => fresh(x) && SHOW_N.test(x.label) && NUMBER_OF(x.label) > 0) || list.find(fresh);
    if (!c) break;
    if (!first) first = new Set(list.map(x => x.key));
    done.add(c.key); done.add("label:" + c.region + "|" + c.label);
    const g = c.region === "chrome" ? `${c.tag}|${c.label}` : null;
    if (g && global.has(g) && (global.get(g) === "alive" || global.get(g) === what || global.get(g) === "dead")) continue;
    if (skipRe && skipRe.test(c.label)) { res.skipped.push(c.label); continue; }
    if (OUTWARD.test(c.label)) { res.skipped.push(c.label + " (sends, charges or signs out: never clicked)"); continue; }
    if (c.realHref && NO_RECORD.test(c.href)) { res.checked++; res.dead.push(`${what ? what + " · " : ""}${c.label} (links to ${c.href.slice(0, 60)}: no record)`); continue; }
    if (c.realHref) { res.hrefs++; res.checked++; if (g) global.set(g, "alive"); continue; }
    if (!(SHOW_N.test(c.label) && NUMBER_OF(c.label) > 0) && ++n > max) { res.skipped.push(`past the cap of ${max} on this screen`); break; }
    const destructive = c.destructive || DESTRUCTIVE.test(c.label);
    // A destructive control an earlier click revealed ("Remove it" under "Remove this journey?") is
    // that click's confirm: the earlier click was answered, and this one is never pressed.
    if (destructive && !first.has(c.key)) { res.skipped.push(c.label + " (a confirm's second step: never pressed)"); continue; }
    const t0 = performance.now();
    const want = SHOW_N.test(c.label) ? NUMBER_OF(c.label) : 0;
    let r = await clickAndWatch(page, scope, c.key, { want });
    if (r.found && !r.clicked && depth > 0) {   // something covered it: open the screen afresh, once
      await reopen(page, home, settle);
      r = await clickAndWatch(page, scope, c.key, { want });
    }
    if (r.found && r.clicked && r.how.length && CLEAR.test(c.label)) {
      const open = await page.evaluate(() => window.__dc ? window.__dc.expanded() : []).catch(() => []);
      if (open.length) r = { ...r, how: [], short: `left ${open.slice(0, 2).join(", ")} open` };
    }
    // Nothing: open the screen afresh and press it once more. A control left in an odd state by an
    // earlier click (a card already open) answers now; a dead one is dead twice.
    if (r.found && r.clicked && !r.how.length && !r.short && depth > 0) {
      await reopen(page, home, settle);
      // A card that is still reading draws its controls late on a slow machine: judged once it is there, not before.
      await page.waitForFunction(([sc, k]) => window.__dc && window.__dc.find(sc, k), [scope || null, c.key], { timeout: 10000 }).catch(() => {});
      const again = await clickAndWatch(page, scope, c.key, { want });
      if (again.found && again.clicked) r = again;
    }
    await sweepLinks();
    if (process.env.DC_DEBUG) console.log(`    dc ${String(Math.round(performance.now() - t0)).padStart(5)}ms ${c.key} → ${r.found ? (r.clicked ? r.how.join(", ") || "NOTHING" : "not clickable") : "gone"}`);
    if (!r.found || !r.clicked) continue;   // it went away with an earlier click (a menu closed)
    res.checked++;
    const name = `${what ? what + " · " : ""}${c.label}${r.short ? ` (${r.short})` : ""}`;
    if (!r.how.length) {
      if (g && !global.has(g)) global.set(g, what);   // first screen: one more chance elsewhere
      else { if (g) global.set(g, "dead"); res.dead.push(name); }
    } else if (g) global.set(g, "alive");
    if (r.how.length && destructive && !r.how.some(h => /dialog/.test(h)) && r.requests.some(q => !/^request GET/.test(q))) res.acted.push(`${name} (${r.requests.find(q => !/^request GET/.test(q))})`);
    // One level into a dialog this click opened: its own controls owe an answer too.
    if (depth > 0 && r.openedDialog && !destructive) {
      const inner = await deadControls(page, { what: name, scope: '[role=dialog], [aria-modal=true]', skip: String.raw`^(cancel|close|close help|×|✕|not now)$` + (skip ? "|" + skip : ""), global, settle, max: 5, depth: 0, home });
      res.checked += inner.checked; res.dead.push(...inner.dead); res.acted.push(...inner.acted); res.skipped.push(...inner.skipped);
    }
    if (depth > 0) await restore(page, r, { settle, base: 0, home });
    else if (!(await openDialogs(page))) break;          // the click closed the dialog: its pass is over
    else await restore(page, r, { settle, base: 1, home });
  }
  return res;
}

module.exports = { deadControls, PROBE, DESTRUCTIVE, OUTWARD, WAIT_MS };
