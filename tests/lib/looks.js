// tests/lib/looks.js · APPEAR-1. WHAT A SCREEN'S COLOURS ARE, READ OFF THE SCREEN.
//
// lookFaults() runs in the page (page.evaluate). It reads every piece of visible text against what is really behind
// it (each see-through ground laid over the one under it) and returns three lists:
//   low    text under WCAG AA: 4.5:1, or 3:1 when it is large (24px, or 18.66px bold)
//   mint   a fill or an edge that is a tint of emerald, or a blue
//   white  in dark, a box that stayed light and is not a donor's own page or email (data-theme="light")
// Text over a picture or a gradient is left to the eye: there is no one colour behind it. So is the TEXT of a control
// that is off; its fill is read through its opacity (FIX-82), so an off button is a neutral, never pale green.
function lookFaults() {
  const parse = c => {
    let m = /^rgba?\(([^)]+)\)/.exec(c);
    if (m) { const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1]; }
    m = /^color\(srgb ([^)]+)\)/.exec(c);
    if (m) { const p = m[1].split(/[ /]+/).filter(Boolean).map(Number); return [p[0] * 255, p[1] * 255, p[2] * 255, p.length > 3 ? p[3] : 1]; }
    return null;
  };
  const over = (a, b) => [0, 1, 2].map(i => a[i] * a[3] + b[i] * (1 - a[3])).concat(1);
  const lin = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  const lum = c => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const hex = c => "#" + c.slice(0, 3).map(v => Math.round(v).toString(16).padStart(2, "0")).join("");
  const tint = c => {
    const [r, g, b] = c.map(v => v / 255), M = Math.max(r, g, b), n = Math.min(r, g, b), d = M - n, l = (M + n) / 2;
    if (!d) return false;
    const h = ((M === r ? ((g - b) / d) % 6 : M === g ? (b - r) / d + 2 : (r - g) / d + 4) * 60 + 360) % 360, s = d / (1 - Math.abs(2 * l - 1));
    return (h >= 80 && h <= 175 && l > 0.72 && s > 0.05) || (h > 175 && h < 330 && s > 0.15 && l > 0.2 && l < 0.98);
  };
  const green = c => {   // FIX-82: an emerald hue, light or not
    const [r, g, b] = c.map(v => v / 255), M = Math.max(r, g, b), n = Math.min(r, g, b), d = M - n;
    if (!d || M !== g) return false;
    const h = ((b - r) / d + 2) * 60, s = d / (1 - Math.abs(M + n - 1));
    return h >= 80 && h <= 175 && s > 0.08;
  };
  const dark = document.documentElement.getAttribute("data-theme") === "dark";
  const seen = new Map();
  const ground = el => {   // what is behind this element's own content, or null over a picture
    if (!el) return [255, 255, 255, 1];
    if (seen.has(el)) return seen.get(el);
    const s = getComputedStyle(el), bg = parse(s.backgroundColor) || [0, 0, 0, 0];
    let out;
    if (s.backgroundImage !== "none") out = null;
    else if (bg[3] === 1) out = bg;
    else { const under = s.position === "fixed" && bg[3] === 0 ? ground(el.parentElement) : ground(el.parentElement); out = under && over(bg, under); }
    seen.set(el, out);
    return out;
  };
  // A picture laid behind the words by position, not by nesting: Home's wallpaper under the greeting.
  const pics = [...document.querySelectorAll("*")].filter(e => /^(IMG|VIDEO|CANVAS)$/.test(e.tagName) || /url\(/.test(getComputedStyle(e).backgroundImage)).map(e => [e, e.getBoundingClientRect()]).filter(x => x[1].width > 40 && x[1].height > 40);
  const onPicture = (el, r) => {
    let solid = el;
    while (solid && !((parse(getComputedStyle(solid).backgroundColor) || [])[3] === 1)) solid = solid.parentElement;
    const x = r.left + Math.min(r.width, 40) / 2, y = r.top + r.height / 2;
    return pics.some(([p, b]) => p !== el && (!solid || solid.contains(p)) && b.left <= x && b.right >= x && b.top <= y && b.bottom >= y);
  };
  const name = el => { const t = el.closest("[data-testid]"); return `${el.tagName.toLowerCase()}${t ? "@" + t.getAttribute("data-testid") : ""}`; };
  const low = new Map(), mint = new Map(), white = new Map();
  const note = (m, key, el) => { if (!m.has(key)) m.set(key, key + " " + name(el) + " “" + (el.innerText || el.value || el.placeholder || "").trim().replace(/\s+/g, " ").slice(0, 40) + "”"); };
  for (const el of document.body.querySelectorAll("*")) {
    if (/^(SCRIPT|STYLE|OPTION|IFRAME|IMG|VIDEO|CANVAS)$/.test(el.tagName)) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    if (el.checkVisibility && !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    const s = getComputedStyle(el), own = parse(s.backgroundColor);
    const lightBox = el.closest('[data-theme="light"],[data-swatch]');
    if (own && own[3] > 0.02 && !lightBox) {
      const g = ground(el);
      // FIX-82 item 2: a fill is judged as it is seen, through its own opacity and its parents'. An off button drawn
      // as emerald at 45% is a pale green on cream, and the fill alone read as emerald (the Ask button, Add note).
      // Faded, it is emerald at part strength at any lightness (#92b6a6 is the Ask button), so any green hue counts.
      let seenAs = g, faded = false;
      { let o = 1; for (let p = el; p; p = p.parentElement) o *= parseFloat(getComputedStyle(p).opacity);
        const under = ground(el.parentElement);
        if (g && o < 0.98 && under) { seenAs = over([g[0], g[1], g[2], o], under); faded = true; } }
      if (seenAs && (tint(seenAs) || (faded && green(seenAs)))) note(mint, "fill " + hex(seenAs), el);
      if (g && dark && own[3] > 0.5 && lum(g) > 0.5 && r.width * r.height > 3000) note(white, hex(g), el);
    }
    // FIX-88: a chart's bar is an SVG shape: its colour is `fill` (or `stroke`), at its own fill-opacity. By year's "so far"
    // bar was emerald at 55%, a pale green nothing here read.
    if (el.ownerSVGElement && /^(rect|path|circle|ellipse|polygon|polyline|line)$/.test(el.tagName) && !lightBox) {
      const under = ground(el.ownerSVGElement);
      for (const k of ["fill", "stroke"]) {
        const c = parse(s[k]); if (!c || !under) continue;
        let o = c[3] * parseFloat(s[k + "Opacity"]); for (let p = el; p; p = p.parentElement) o *= parseFloat(getComputedStyle(p).opacity);
        if (o < 0.02) continue;
        const as = over([c[0], c[1], c[2], o], under);
        if (tint(as) || (o < 0.98 && green(as))) note(mint, `shape ${k} ${hex(as)}`, el);
      }
    }
    if (/^(checkbox|radio|range)$/.test(el.type || "") && s.accentColor === "auto" && s.appearance !== "none" && !el.disabled && !lightBox && !el.closest('[data-testid="editor-canvas"]')) note(mint, "the browser's own blue " + el.type, el);
    const edge = parse(s.borderTopColor);
    if (parseFloat(s.borderTopWidth) > 0 && edge && edge[3] > 0.5 && !lightBox && tint(edge)) note(mint, "edge " + hex(edge), el);
    const typed = /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) && !/^(checkbox|radio|range|color|file|hidden)$/.test(el.type || "");
    const words = typed ? !!(el.value || el.placeholder) : [...el.childNodes].some(n => n.nodeType === 3 && /[\p{L}\p{N}]/u.test(n.data));
    if (!words || el.closest("[disabled],[aria-disabled=true]")) continue;
    if (el.closest("[aria-hidden=true]")) continue;
    let fg = parse(el.namespaceURI.endsWith("svg") ? s.fill : typed && !el.value ? getComputedStyle(el, "::placeholder").color : s.color);
    const g = ground(el);
    if (!fg || !g || onPicture(el, r)) continue;
    let o = 1; for (let p = el; p; p = p.parentElement) o *= parseFloat(getComputedStyle(p).opacity);
    if (o < 0.35) continue;
    fg = over([fg[0], fg[1], fg[2], fg[3] * o], g);
    const px = parseFloat(s.fontSize), big = px >= 24 || (px >= 18.66 && Number(s.fontWeight) >= 700), k = ratio(fg, g);
    if (k + 0.01 < (big ? 3 : 4.5)) note(low, `${k.toFixed(2)}:1 ${hex(fg)} on ${hex(g)}`, el);
  }
  return { theme: dark ? "dark" : "light", low: [...low.values()], mint: [...mint.values()], white: [...white.values()] };
}

// The screen that is open, read in light and then in dark: the theme is a set of values on <html>, so the switch is
// the same one theme/theme.js makes, without a reload. HOW IT GOES RED: a colour typed by hand (white in a dark
// card), a fill used as a text colour, or an emerald tint on any fill.
async function readBothWays(page, ok, what) {
  const read = {};   // no transitions while it reads: a half-faded colour is neither theme
  await page.evaluate(() => { const st = document.createElement("style"); st.id = "__still"; st.textContent = "*,*::before,*::after{transition:none!important}"; document.head.appendChild(st);
    // Nor a panel still fading in (Atlas opens with one): every animation that ends is put at its end. One that never ends throws, and stays.
    for (const x of document.getAnimations()) { try { x.finish(); } catch { /* it repeats for ever */ } } });
  for (const theme of ["light", "dark"]) {
    await page.evaluate(t => { const d = document.documentElement; if (t === "dark") d.setAttribute("data-theme", "dark"); else d.removeAttribute("data-theme"); }, theme);
    await page.waitForTimeout(60);
    read[theme] = await page.evaluate(lookFaults).catch(e => ({ theme: "could not read: " + e.message.slice(0, 80), low: [], mint: [], white: [] }));
  }
  await page.evaluate(() => { document.documentElement.removeAttribute("data-theme"); const st = document.getElementById("__still"); if (st) st.remove(); }).catch(() => {});
  for (const theme of ["light", "dark"]) {
    const r = read[theme];
    ok(`${what} · ${theme}: every word meets AA on what is behind it`, r.theme === theme && r.low.length === 0, r.low.length ? r.low.slice(0, 4) : r.theme);
    ok(`${what} · ${theme}: no mint, no blue${theme === "dark" ? ", no box left white" : ""}`, r.mint.length + r.white.length === 0, [...r.mint, ...r.white].slice(0, 4));
  }
}

// APPEAR-1 F1, F2, F8 · the real setting, on a browser of its own: Dark at once with no reload; on the page before
// first paint after one; Match my computer follows the computer; the officer's choice is the officer's; and what a
// donor opens never changes. It puts both people back on Light.
async function appearanceWalk(browser, { ok, api, APP, auth, officer, donorPage }) {
  const PUT = (t, body) => api("PUT", "/me/appearance", t, body);
  const reset = { theme: "light", textSize: "standard", reduceMotion: false };
  await PUT(auth.token, reset); await PUT(officer.token, reset);
  const open = async (who, scheme = "light") => {
    const c = await browser.newContext({ viewport: { width: 1440, height: 1000 }, colorScheme: scheme, serviceWorkers: "block" });
    const p = await c.newPage();
    await p.addInitScript(([t, u, o]) => {
      if (!localStorage.getItem("npe_token")) { localStorage.setItem("npe_token", t); localStorage.setItem("npe_user", u); localStorage.setItem("npe_org", o); }
      const seen = window.__themes = [];
      new MutationObserver(() => { const v = document.documentElement.getAttribute("data-theme"); if (document.body && seen[seen.length - 1] !== v) seen.push(v); }).observe(document, { childList: true, subtree: true, attributes: true });
    }, [who.token, JSON.stringify(who.user), JSON.stringify(who.org)]);
    return p;
  };
  const ground = p => p.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const DARK = "rgb(14, 11, 9)";
  try {
    const p = await open(auth);
    await p.goto(`${APP}/app/settings?section=appearance`, { waitUntil: "domcontentloaded" });
    await p.locator('[data-testid="theme-dark"]').waitFor({ timeout: 20000 });
    await p.evaluate(() => { window.__sameTab = true; });
    await p.locator('[data-testid="theme-dark"]').click();
    await p.waitForFunction(d => getComputedStyle(document.body).backgroundColor === d, DARK, { timeout: 3000 }).catch(() => {});
    ok("§look Dark turns the app warm black at once, with no reload", (await ground(p)) === DARK && await p.evaluate(() => window.__sameTab === true), await ground(p));
    await p.waitForTimeout(700);
    await p.goto(`${APP}/dashboard`, { waitUntil: "domcontentloaded" }); await p.waitForTimeout(1500);
    const themes = await p.evaluate(() => window.__themes);
    ok("§look after a reload the page is dark from its first paint (no light flash)", themes.length > 0 && themes.every(t => t === "dark"), themes);
    const o = await open(officer);
    await o.goto(`${APP}/dashboard`, { waitUntil: "domcontentloaded" }); await o.waitForTimeout(2000);
    ok("§look the officer still sees Light: the choice is one person's", (await ground(o)) !== DARK, await ground(o));
    // The sidebar's own read, answered from before the click and landing after it: the click must win.
    let held = 0, letGo; const go = new Promise(r => { letGo = r; });
    await o.route(/nav-layout/, async r => { const x = await r.fetch(); held++; await go; await r.fulfill({ response: x }).catch(() => {}); });
    await o.goto(`${APP}/app/settings?section=appearance`, { waitUntil: "domcontentloaded" });
    ok("§look the officer has the Appearance page too", await o.locator('[data-testid="theme-match"]').waitFor({ timeout: 20000 }).then(() => true).catch(() => false));
    await o.locator('[data-testid="theme-match"]').click().catch(() => {});
    await o.waitForTimeout(500);
    letGo(); await o.waitForTimeout(500);
    ok("§look an older answer that lands after the choice doesn't undo it", held > 0 && await o.evaluate(() => JSON.parse(localStorage.getItem("npe_look")).theme === "match"), { held });
    const light = await ground(o); await o.emulateMedia({ colorScheme: "dark" }); await o.waitForTimeout(300);
    ok("§look Match my computer follows the computer into dark", light !== DARK && (await ground(o)) === DARK, [light, await ground(o)]);
    const mine = await api("GET", "/me/nav-layout", auth.token);
    ok("§look the admin's own choice is still Dark on the server", mine.body && mine.body.appearance && mine.body.appearance.theme === "dark", mine.body && mine.body.appearance);
    await p.goto(APP + donorPage, { waitUntil: "domcontentloaded" }); await p.waitForTimeout(1200);
    ok("§look a donor's page opened in the same browser is not dark", await p.evaluate(() => !document.documentElement.hasAttribute("data-theme") && !document.documentElement.hasAttribute("data-text")), p.url());
    await p.context().close(); await o.context().close();
  } finally { await PUT(auth.token, reset); await PUT(officer.token, reset); }
}

module.exports = { lookFaults, readBothWays, appearanceWalk };
