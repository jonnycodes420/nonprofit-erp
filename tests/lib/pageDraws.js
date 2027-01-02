// tests/lib/pageDraws.js · is the page drawing, and what it did in the two seconds after Page Down (smoke-walk §scroll).
//
// A red Page Down says two things about the two seconds after the key. WebKit gives a Page Down up for good when the page is shorter
// than the screen for even one frame of its glide (shown in WebKitGTK, 29 Dec), so `shortest` is the page's least height, and
// `shortest` no more than `screen` is a fault of the page that a person meets too. `frames` is how many it drew: next to none means the
// machine never got to draw the scroll. Fundraising went red three times in WebKit at 1440 with neither known, and twice on 31 Dec with
// `frames` 0 both times: nothing was drawn, so nothing could move. So the key waits for a page that draws (`drawing`), for ten seconds
// at most, and then has the same two seconds. Not drawing by then is red, and a wait over 300 ms is printed.
// On 2 Jan Home went red the same way after that wait: it drew, the key was heard, and then not one frame in the two seconds. So
// `moves` gives the key its two seconds of a page that draws: with no frame drawn in the first two, it waits for one (ten seconds at
// most) and then looks for two more. The key is never pressed again, and a page that draws and stays at the top is as red as before.
"use strict";
const drawing = async page => {
  const t0 = performance.now(), late = new Promise(r => setTimeout(r, 10000, false));
  const drew = await Promise.race([page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))).catch(() => false), late]);
  return { drew, ms: Math.round(performance.now() - t0) };
};
const watchKey = () => {
  const w = { frames: 0, gap: 0, shortest: document.documentElement.scrollHeight, at: performance.now() };
  let on = true;
  const see = t => { if (!on) return; w.frames++; w.gap = Math.max(w.gap, t - w.at); w.at = t; w.shortest = Math.min(w.shortest, document.documentElement.scrollHeight); requestAnimationFrame(see); };
  requestAnimationFrame(see);
  window.__keyWatch = () => { on = false; return { frames: w.frames, longestWait: Math.round(Math.max(w.gap, performance.now() - w.at)), shortest: w.shortest, screen: innerHeight }; };
  window.__keyWatch.frames = () => w.frames;
};

// Looks every 50 ms, not once a frame (Playwright's default), which would never look while nothing is drawn.
const moves = async page => {
  const look = () => page.waitForFunction(() => window.scrollY > 0, null, { timeout: 2000, polling: 50 }).then(() => true).catch(() => false);
  if (await look()) return { moved: true };
  if (await page.evaluate(() => window.__keyWatch.frames()) > 0) return { moved: false };
  const late = await drawing(page);
  return { moved: late.drew ? await look() : false, late };
};

module.exports = { drawing, watchKey, moves };
