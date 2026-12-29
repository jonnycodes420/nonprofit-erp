// Scrolls to the bottom and answers with the lowest thing a person can see there: visible, sized, and not inside a closed
// fold or a box that scrolls on its own (the allowed ones).
//
// Home's year-end statements card (December and January) loads only when somebody scrolls near it, so the page grows by about
// 140 px on arriving at the bottom, and a look taken in that moment read where the bottom used to be ("bottom 987, vh 844":
// smoke-walk@layout, PR 1051). When the page's height changed between the scroll and the look, it scrolls and looks again, as
// a person would. A page that held still is judged on the first look, so something that can't be reached is still found.
//
// The answer also says where the page stood: y.from before the jump, y.jumped right after it, y.look at the look, and y.end,
// as far as it can scroll. Twice (PRs 1048 and 1087) Communications was judged 144 and 285 px short of its bottom with a
// height that never changed, and nothing said whether the jump fell short or something moved the page afterwards. These say it.
//
// PR 1099 said it: the jump arrived (2166) and the page stood at 2017 at the look. The walk presses Page Down just before, and
// the jump landed inside that key's glide (from 205). So the glide is let finish first, as a hand would, and y.moves says every
// place the page went after the jump, with its height then and the code that asked, if any did ("" is the browser itself).
// The cause is not proven. With the glide over, a red with nothing asked and the same height means part of the page
// went away for less than a frame and came back, which a person sees too.
async function glideOver(page) {
  let was = -1, still = 0;
  for (let i = 0; i < 60 && still < 3; i++) {
    const y = await page.evaluate(() => new Promise(done => requestAnimationFrame(() => done(scrollY))));
    still = y === was ? still + 1 : 0; was = y;
    await page.waitForTimeout(50);
  }
}
module.exports = async function pageBottom(page) {
  let last;
  await glideOver(page);
  for (let i = 0; i < 20; i++) {
    const { height, from, jumped } = await page.evaluate(() => {
      const h = document.documentElement.scrollHeight, at = Math.round(scrollY);
      window.scrollTo(0, h);
      const jumped = Math.round(scrollY), t0 = performance.now(), moves = [], undo = [];
      let asked = "", y = jumped;
      for (const [on, names] of [[window, ["scrollTo", "scrollBy", "scroll"]], [Element.prototype, ["scrollIntoView", "scrollTo", "scrollBy"]], [HTMLElement.prototype, ["focus"]]]) for (const n of names) {
        const real = on[n];
        on[n] = function (...a) { asked = n + " " + String(new Error().stack).split("\n").slice(2, 4).join(" ").replace(/\s+/g, " ").slice(0, 160); return real.apply(this, a); };
        undo.push(() => { on[n] = real; });
      }
      const see = () => { const now = Math.round(scrollY); if (now === y) return; y = now;
        if (moves.length < 12) moves.push({ ms: Math.round(performance.now() - t0), y: now, height: document.documentElement.scrollHeight, asked }); };
      addEventListener("scroll", see);
      window.__bottomSeen = () => { see(); removeEventListener("scroll", see); undo.forEach(f => f()); delete window.__bottomSeen; return moves; };
      return { height: h, from: at, jumped };
    });
    await page.waitForTimeout(300);
    last = await page.evaluate(() => {
      const root = document.querySelector(".app-content") || document.body;
      let low = { bottom: 0, what: "" };
      for (const el of root.querySelectorAll("*")) {
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height) continue;
        if (el.checkVisibility && !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
        if (el.closest("details:not([open]) > :not(summary)")) continue;
        let p = el.parentElement, boxed = false;
        while (p && p !== root) { const s = getComputedStyle(p); if (/(auto|scroll|hidden|clip)/.test(s.overflowY) && p.scrollHeight > p.clientHeight + 2) { boxed = true; break; } p = p.parentElement; }
        if (boxed) continue;
        if (r.bottom > low.bottom) low = { bottom: Math.round(r.bottom), what: (el.innerText || el.tagName).slice(0, 40) };
      }
      const moves = window.__bottomSeen ? window.__bottomSeen() : [];
      return { ...low, vh: innerHeight, docH: document.documentElement.scrollHeight, y: { look: Math.round(scrollY), end: document.documentElement.scrollHeight - innerHeight, ...(moves.length ? { moves } : {}) } };
    });
    last.y = { from, jumped, ...last.y };
    if (last.docH === height) break;
  }
  return last;
};
