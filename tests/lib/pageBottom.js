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
module.exports = async function pageBottom(page) {
  let last;
  for (let i = 0; i < 20; i++) {
    const { height, from, jumped } = await page.evaluate(() => {
      const h = document.documentElement.scrollHeight, at = Math.round(scrollY);
      window.scrollTo(0, h);
      return { height: h, from: at, jumped: Math.round(scrollY) };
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
      return { ...low, vh: innerHeight, docH: document.documentElement.scrollHeight, y: { look: Math.round(scrollY), end: document.documentElement.scrollHeight - innerHeight } };
    });
    last.y = { from, jumped, ...last.y };
    if (last.docH === height) break;
  }
  return last;
};
