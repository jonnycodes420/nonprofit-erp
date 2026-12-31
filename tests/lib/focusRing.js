// tests/lib/focusRing.js · part of tests/smoke-walk.test.js.
// THE FOCUS RING CAN ALWAYS BE SEEN, AND ONLY COMES FROM THE KEYBOARD (client/src/lib/focusRing.js, FIX-298). It is two lines,
// brass and ink. Whatever a control sits on, one of the lines it draws is at least 3 to 1 against it, in light, in dark, on the
// rail and on a white card in the rail; and so is the edge of every text box and list. Opened with a mouse, the Settings menu
// showed Safari's blue ring on "All settings"; WebKit is Safari's engine, and the only one here that shows the mouse half.
const BRASS = "rgb(201, 168, 76)", INK = "rgb(15, 26, 18)";

// Runs in the page. Focuses every control inside `root` and measures what is drawn round it.
const measure = root => {
  const cv = document.createElement("canvas"); cv.width = cv.height = 1;
  const g = cv.getContext("2d", { willReadFrequently: true });
  const rgba = c => { g.clearRect(0, 0, 1, 1); g.fillStyle = "#000"; g.fillStyle = c; g.fillRect(0, 0, 1, 1); const d = g.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
  const over = (a, b) => [0, 1, 2].map(i => a[i] * a[3] + b[i] * (1 - a[3])).concat(1);
  const lum = c => { const [r, v, b] = c.map(x => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * v + 0.0722 * b; };
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  // Every color something drawn at `e` may sit on: the first solid ground at or above it, or each stop of a gradient.
  const grounds = e => {
    const veil = [];
    const under = c => veil.reduceRight((b, v) => over(v, b), c);
    for (; e; e = e.parentElement) {
      const s = getComputedStyle(e), stops = s.backgroundImage.includes("gradient(") ? s.backgroundImage.match(/(?:rgba?|color|oklab)\([^()]*\)/g) || [] : [];
      if (stops.length) return stops.map(x => under(over(rgba(x), [255, 255, 255, 1])));
      const c = rgba(s.backgroundColor); if (c[3] === 1) return [under(c)]; if (c[3] > 0) veil.push(c);
    }
    return [under([255, 255, 255, 1])];
  };
  const seen = (c, on) => Math.min(...on.map(b => ratio(over(rgba(c), b), b)));
  const lines = e => {
    const s = getComputedStyle(e), out = [];
    if (s.outlineStyle !== "none" && parseFloat(s.outlineWidth) >= 1.5) out.push([s.outlineColor, parseFloat(s.outlineOffset) < 0]);
    for (const m of s.boxShadow.matchAll(/((?:rgba?|color|oklab)\([^()]*\)) 0px 0px 0px (\d+(?:\.\d+)?)px( inset)?/g)) if (+m[2] >= 1.5) out.push([m[1], !!m[3]]);
    return { style: s.outlineStyle, out };
  };
  const name = e => (e.getAttribute("data-testid") || e.getAttribute("aria-label") || e.textContent || e.tagName).trim().slice(0, 40);
  const bad = [], edges = []; let n = 0, boxes = 0;
  for (const e of (root ? document.querySelectorAll(root) : [document.body])) for (const c of e.querySelectorAll("a[href],button,input,select,textarea,summary,[tabindex]")) {
    if (!c.getClientRects().length || c.disabled) continue;
    if (c.matches("select,textarea,input:not([type=checkbox],[type=radio],[type=range],[type=color],[type=file])")) {
      let b = c; while (b && b !== e && !(parseFloat(getComputedStyle(b).borderBottomWidth) > 0 && getComputedStyle(b).borderBottomStyle !== "none")) b = b.parentElement;
      if (b) { boxes++; const on = grounds(b.parentElement), r = Math.max(seen(getComputedStyle(b).borderBottomColor, on), seen(getComputedStyle(c).backgroundColor, grounds(c.parentElement))); if (r < 3) edges.push(name(c) + " " + r.toFixed(2)); }
    }
    if (c.tabIndex < 0) continue;
    c.focus({ preventScroll: true });
    if (document.activeElement !== c || !c.matches(":focus-visible")) continue;
    n++;
    // The ring is its own, or that of the frame it sits in, or, for a box out of sight, its label's.
    let w = c, l = lines(c);
    for (let p = c.parentElement, i = 0; !l.out.length && l.style !== "auto" && p && i < 3; p = p.parentElement, i++) if (p.matches("[data-ring=frame],label")) { w = p; l = lines(p); }
    const best = Math.max(0, ...l.out.map(([col, inside]) => seen(col, grounds(inside ? w : w.parentElement))));
    if (l.style === "auto" || best < 3) bad.push(name(c) + " " + (l.style === "auto" ? "the browser's own" : best.toFixed(2)));
  }
  return { n, bad: bad.length, first: bad.slice(0, 12), boxes, faint: edges.length, faintFirst: edges.slice(0, 12) };
};

async function brassFocusRing(pw, auth, { ok, APP, api }) {
  for (const engine of ["chromium", "webkit"]) {
    if (!pw[engine]) { ok(`§focus ${engine} is installed`, false, "no " + engine + " in Playwright"); continue; }
    const br = await pw[engine].launch();
    const ctx = await br.newContext({ viewport: { width: 1440, height: 900 } });
    await ctx.addInitScript(([t, u, o]) => { localStorage.setItem("npe_token", t); localStorage.setItem("npe_user", u); localStorage.setItem("npe_org", o); },
      [auth.token, JSON.stringify(auth.user), JSON.stringify(auth.org)]);
    const page = await ctx.newPage();
    const ring = () => page.evaluate(() => { const c = getComputedStyle(document.activeElement); return { on: document.activeElement.getAttribute("data-testid"), style: c.outlineStyle, color: c.outlineColor, shadow: c.boxShadow }; });
    const drawn = r => r.style === "solid" && [r.color, (r.shadow.match(/rgb\([^)]*\)/) || [""])[0]].sort().join() === [BRASS, INK].sort().join();
    const look = async (where, root, least = 1, boxes = 0) => {
      for (const theme of ["light", "dark"]) {
        await page.evaluate(t => (t === "dark" ? document.documentElement.setAttribute("data-theme", "dark") : document.documentElement.removeAttribute("data-theme")), theme);
        const r = await page.evaluate(measure, root);
        ok(`§focus ${engine} ${where}, ${theme}: every control's ring can be seen, and none is the browser's own`, r.n >= least && r.bad === 0, r);
        ok(`§focus ${engine} ${where}, ${theme}: every text box and list has an edge that can be seen, or is a solid fill itself`, r.boxes >= boxes && r.faint === 0, { boxes: r.boxes, faint: r.faint, first: r.faintFirst });
      }
      await page.evaluate(() => document.documentElement.removeAttribute("data-theme"));
    };
    for (const where of ["/dashboard", "/app/finance", "/app/donors"]) {
      await page.goto(APP + where, { waitUntil: "networkidle", timeout: 45000 }).catch(() => {});
      await page.addStyleTag({ content: "*{transition:none!important}" });
      if (where === "/dashboard") {
        const menu = page.locator('[data-testid="settings-menu-all"]');
        await page.locator(".side-nav-btn").filter({ hasText: /^\s*Settings/ }).first().click(); await menu.waitFor({ timeout: 10000 }); await page.waitForTimeout(200);
        const mouse = await ring();
        ok(`§focus ${engine}: opened with the mouse, "All settings" has focus and no ring`, mouse.on === "settings-menu-all" && mouse.style === "none" && !/ 0px 0px 0px 2px/.test(mouse.shadow.replace(/rgba\(0, 0, 0, 0\) 0px 0px 0px 2px/, "")), mouse);
        await page.keyboard.press("ArrowDown"); const arrow = await ring();
        ok(`§focus ${engine}: an arrow key shows the ring, brass and ink`, arrow.on === "settings-menu-profile" && drawn(arrow), arrow);
        await page.keyboard.press("Escape"); await page.keyboard.press("Enter"); await menu.waitFor({ timeout: 10000 }); await page.waitForTimeout(200);
        const key = await ring();
        ok(`§focus ${engine}: opened with the keyboard, "All settings" has the ring`, key.on === "settings-menu-all" && drawn(key), key);
      }
      await page.keyboard.press("Shift");
      await look(where, null, 20);
    }
    // A profile's dark rail and the white cards in it, then a window full of boxes.
    const list = (await api("GET", "/donors", auth.token)).body, who = (Array.isArray(list) ? list : (list && list.donors) || [])[0];
    await page.goto(`${APP}/donors/${who && who.id}`, { waitUntil: "networkidle", timeout: 45000 }).catch(() => {});
    await page.addStyleTag({ content: "*{transition:none!important}" }); await page.keyboard.press("Shift");
    await look("a profile's rail", ".dp3-rail", 3);
    await look("a white card in the rail", ".dp3-rail-card", 1);
    await br.close();
  }
}
module.exports = { brassFocusRing, measure };
