// loopStalls.js · SPEED-7 item 1. WHEN THE WHOLE SERVER STOPS, AND WHAT WAS RUNNING.
//
// The web is one thread. Work that holds it (a whole-org count in JavaScript, a big copy) stops every request beside it,
// so a fast route goes over its budget in the moment another one blocks. SPEED-6 saw Gifts by fund's p95 come from such
// moments and couldn't name them. This keeps, in every process:
//   - the event-loop delay since boot (perf_hooks monitorEventLoopDelay, 20 ms resolution): p50, p95, p99 and the most;
//   - each stall of STALL_MS (100) or more: when it ended, how long, and the routes in flight (their path with every id
//     taken out), the last KEEP of them.
// /health carries it as `loop`; the nightly load run (scripts/load/ten-orgs.js) reports the stalls inside its own window.
//   - how long this process has worked and how long it has been up (FIX-303), so the nightly can say how busy the worker was.
// Timing and route shapes only: no org, no person, no query.
"use strict";
const { monitorEventLoopDelay } = require("perf_hooks");

const STALL_MS = 100, TICK_MS = 20, KEEP = 100;
const state = { hist: null, timer: null, last: 0, stalls: [], live: new Map(), seq: 0 };
// A path as a route shape: an id-like segment (an org's, a person's, a uuid, a number) is ":id".
const shapeOf = (url) => String(url || "").split("?")[0]
  .split("/").map(s => (/^(org_|d_|g_|u_|t_|i_)|[0-9]{3,}|^[0-9a-f-]{16,}$/i.test(s) ? ":id" : s)).join("/");

function start() {
  if (state.timer) return false;
  state.hist = monitorEventLoopDelay({ resolution: TICK_MS });
  state.hist.enable();
  state.last = performance.now();
  state.timer = setInterval(() => {
    const now = performance.now(), late = now - state.last - TICK_MS;
    state.last = now;
    if (late >= STALL_MS) {
      const inflight = [...state.live.values()].map(r => r.route);
      state.stalls.push({ at: new Date().toISOString(), ms: Math.round(late), inflight: [...new Set(inflight)].slice(0, 8) });
      if (state.stalls.length > KEEP) state.stalls.shift();
    }
  }, TICK_MS);
  state.timer.unref();
  return true;
}

function middleware(req, res, next) {
  const id = ++state.seq;
  state.live.set(id, { route: `${req.method} ${shapeOf(req.originalUrl || req.url)}` });
  // "close" only: it follows "finish" on every response, and a route that already has ten "finish" listeners would warn.
  res.on("close", () => state.live.delete(id));
  next();
}

// The histogram counts its own 20 ms timer in every value; what is said is the delay beyond it.
const ms = (ns) => Math.max(0, Math.round((ns / 1e6 - TICK_MS) * 10) / 10);
function read() {
  const h = state.hist, u = performance.eventLoopUtilization();
  return {
    busyMs: Math.round(u.active), upMs: Math.round(u.active + u.idle),
    delayMs: h ? { p50: ms(h.percentile(50)), p95: ms(h.percentile(95)), p99: ms(h.percentile(99)), max: ms(h.max) } : null,
    stallMs: STALL_MS, stalls: state.stalls.slice(),
  };
}

module.exports = { start, middleware, read, shapeOf, STALL_MS };
