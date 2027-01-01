// tests/lib/slowedNetwork.js · WHEN THE BROWSER'S OWN SLOWED NETWORK STANDS STILL, THE VISIT IS MEASURED AGAIN.
//
// "page.goto: Timeout 60000ms exceeded", every script still open, the servers answering in 4 ms: perf-app went red on it
// five times from 28 to 30 Dec. The cause is Chromium's, not Steward's. With DevTools' slow network on, now and then it
// holds every answer it has already been given and lets none through. In CI's Chromium (149), this build and
// nothing else: 42 of 4,980 visits; with the slowing off, 0 of 990; in Chromium 159, 2 of 1,800. Sending the same
// conditions again freed none of 15; taking the slowing off freed 16 of 16, each page loaded within a second.
//
// So that is the proof asked for here. Nothing at all arrives for STILL_MS while something is open: the
// slowing comes off. If most of what was open then lands within FREED_MS, the browser was holding it, and that visit
// measured the browser: it is thrown away and made again, with every limit where it was. If it does not land, the page or
// a server really hangs: nothing is blamed on the browser, and the caller's own limit turns it red as before.
"use strict";
const STILL_MS = 8000, FREED_MS = 1000, TRIES = 3;
const OFF = { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 };
const sleep = ms => new Promise(r => setTimeout(r, ms));

// slow(cdp, net) → stop(). Slows the page as `net` says (Network.enable first). await stop(), before the page closes: null, or what stood still.
async function slow(cdp, net) {
  const open = new Set();
  let last = performance.now(), stood = null, over = false;
  const moved = () => { last = performance.now(); };
  const gone = e => { open.delete(e.requestId); moved(); };
  cdp.on("Network.requestWillBeSent", e => { if (!open.size) moved(); open.add(e.requestId); });
  cdp.on("Network.responseReceived", moved);
  cdp.on("Network.dataReceived", moved);
  cdp.on("Network.loadingFinished", gone);
  cdp.on("Network.loadingFailed", gone);
  await cdp.send("Network.emulateNetworkConditions", net);
  const watching = (async () => {
    while (!over) {
      await sleep(250);
      if (over || !open.size || performance.now() - last < STILL_MS) continue;
      const held = [...open];
      await cdp.send("Network.emulateNetworkConditions", OFF);
      const freedNow = () => held.filter(id => !open.has(id)).length;
      for (const t0 = performance.now(); freedNow() < held.length && performance.now() - t0 < FREED_MS;) await sleep(50);
      const freed = freedNow();
      if (freed > held.length / 2) stood = { held: held.length, freed };
      else await cdp.send("Network.emulateNetworkConditions", net);
      return;
    }
  })().catch(() => {});   // the page closed under it
  return async () => { over = true; await watching; return stood; };   // waits for a judgement under way
}

// again(visit) → the first visit the browser did not stand still in. `visit` answers { …, stood }. The third is kept as it is.
async function again(visit, what = "") {
  for (let i = 1; ; i++) {
    const r = await visit();
    if (!r.stood || i === TRIES) return r;
    console.log(`  ${what}: the browser's slowed network stood still (${r.stood.held} requests open, ${r.stood.freed} landed the moment the slowing came off). Not a measurement of Steward; visiting again`);
  }
}
module.exports = { slow, again };
