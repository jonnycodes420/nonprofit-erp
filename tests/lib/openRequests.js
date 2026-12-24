// tests/lib/openRequests.js · CI-SPEED-2 item 5. WHAT IS THE SERVER DOING RIGHT NOW?
//
// tests/shard.sh preloads this into the test server (`node -r`), never into the app: production has
// no such file. It keeps the requests that have not been answered yet, and on SIGUSR2 writes them to
// STALL_WATCH_FILE, for the report a stalled suite leaves (tests/lib/stallReport.js). A request is named by
// the route it matched (`/donors/:id/gifts`), never by its address; one no route has taken yet is its first word.
// A server too busy to answer the signal writes nothing, and the report says that instead.
"use strict";
const fs = require("fs");
const http = require("http");

function routeOf(req) {
  const route = req.route && typeof req.route.path === "string" ? req.route.path : null;
  if (route) return route;
  const [, first = "", more] = String(req.url || "/").split("?")[0].split("/");
  return "/" + (/^[a-z][a-z-]{0,23}$/.test(first) ? first : ":x") + (more === undefined ? "" : "/…");
}

function watch(file, { now = () => performance.now() } = {}) {
  const open = new Map();
  let n = 0;
  const emit = http.Server.prototype.emit;
  http.Server.prototype.emit = function (event, req, res) {
    if (event === "request" && req && res) {
      const id = ++n;
      open.set(id, { req, since: now() });
      res.once("close", () => open.delete(id));
    }
    return emit.apply(this, arguments);
  };
  const write = () => {
    const rows = [...open.values()].map(r => ({ method: r.req.method, path: routeOf(r.req), openMs: Math.round(now() - r.since) })).sort((a, b) => b.openMs - a.openMs);
    const tmp = `${file}.tmp`;
    try { fs.writeFileSync(tmp, JSON.stringify({ served: n, open: rows, rssMb: Math.round(process.memoryUsage().rss / 1048576) })); fs.renameSync(tmp, file); } catch { /* the report says it had no answer */ }
  };
  process.on("SIGUSR2", write);
  return { open, write };
}

if (process.env.STALL_WATCH_FILE && !require.main?.filename?.endsWith("openRequests.js")) {
  const file = process.env.STALL_WATCH_FILE;
  delete process.env.STALL_WATCH_FILE;   // a server this one starts is not the shard's
  watch(file);
}
module.exports = { routeOf, watch };
