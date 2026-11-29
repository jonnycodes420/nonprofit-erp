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
  const dc = window.__dc = { muts: 0 };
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
};

async function clickAndWatch(page, scope, key, { onDialogBox } = {}) {
  const ctx = page.context();
  const events = [];
  const onReq = r => { if (!ASSET.test(r.url()) && !POLL.test(r.url())) events.push("request " + r.method() + " " + r.url().replace(/^https?:\/\/[^/]+/, "").slice(0, 80)); };
  const onDlg = d => { events.push("dialog " + d.type()); (onDialogBox || (x => x.dismiss()))(d).catch(() => {}); };
  const onChooser = () => events.push("file chooser");
  const onDownload = d => { events.push("download"); d.cancel().catch(() => {}); };
  const onPopup = p => { events.push("new tab"); p.close().catch(() => {}); };
  page.on("request", onReq); page.on("dialog", onDlg); page.on("filechooser", onChooser); page.on("download", onDownload); ctx.on("page", onPopup);
  const before = await page.evaluate(() => ({ url: location.href, muts: window.__dc.muts, dialogs: window.__dc.dialogs() }));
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
    after = await page.evaluate(() => ({ url: location.href, muts: window.__dc ? window.__dc.muts : 0, dialogs: window.__dc ? window.__dc.dialogs() : 0 })).catch(() => ({ url: "(navigated)", muts: 0, dialogs: 0 }));
    if (events.length || after.url !== before.url || after.muts !== before.muts) break;
  }
  page.off("request", onReq); page.off("dialog", onDlg); page.off("filechooser", onChooser); page.off("download", onDownload); ctx.off("page", onPopup);
  const how = [];
  if (after.url !== before.url) how.push("navigated");
  if (after.dialogs > before.dialogs) how.push("opened a dialog");
  if (after.muts !== before.muts) how.push("changed the page");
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
  const skipRe = skip ? new RegExp(skip, "i") : null;
  let n = 0, first = null;
  // The list is read again after every click, so a control a click reveals ("Show one at a time"
  // appears once "Show them" is pressed) is clicked too.
  for (;;) {
    const list = await page.evaluate(s => window.__dc.list(s), scope).catch(() => []);
    // A control whose words were already clicked here is not new (a count that changed, a second
    // "Open" re-keyed): only what a click revealed is.
    const c = list.find(x => !done.has(x.key) && !done.has("label:" + x.region + "|" + x.label));
    if (!c) break;
    if (!first) first = new Set(list.map(x => x.key));
    done.add(c.key); done.add("label:" + c.region + "|" + c.label);
    const g = c.region === "chrome" ? `${c.tag}|${c.label}` : null;
    if (g && global.has(g) && (global.get(g) === "alive" || global.get(g) === what || global.get(g) === "dead")) continue;
    if (skipRe && skipRe.test(c.label)) { res.skipped.push(c.label); continue; }
    if (OUTWARD.test(c.label)) { res.skipped.push(c.label + " (sends, charges or signs out: never clicked)"); continue; }
    if (c.realHref) { res.hrefs++; res.checked++; if (g) global.set(g, "alive"); continue; }
    if (++n > max) { res.skipped.push(`past the cap of ${max} on this screen`); break; }
    const destructive = c.destructive || DESTRUCTIVE.test(c.label);
    // A destructive control an earlier click revealed ("Remove it" under "Remove this journey?") is
    // that click's confirm: the earlier click was answered, and this one is never pressed.
    if (destructive && !first.has(c.key)) { res.skipped.push(c.label + " (a confirm's second step: never pressed)"); continue; }
    const t0 = performance.now();
    let r = await clickAndWatch(page, scope, c.key);
    if (r.found && !r.clicked && depth > 0) {   // something covered it: open the screen afresh, once
      await reopen(page, home, settle);
      r = await clickAndWatch(page, scope, c.key);
    }
    // Nothing: open the screen afresh and press it once more. A control left in an odd state by an
    // earlier click (a card already open) answers now; a dead one is dead twice.
    if (r.found && r.clicked && !r.how.length && depth > 0) {
      await reopen(page, home, settle);
      const again = await clickAndWatch(page, scope, c.key);
      if (again.found && again.clicked) r = again;
    }
    if (process.env.DC_DEBUG) console.log(`    dc ${String(Math.round(performance.now() - t0)).padStart(5)}ms ${c.key} → ${r.found ? (r.clicked ? r.how.join(", ") || "NOTHING" : "not clickable") : "gone"}`);
    if (!r.found || !r.clicked) continue;   // it went away with an earlier click (a menu closed)
    res.checked++;
    const name = `${what ? what + " · " : ""}${c.label}`;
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
