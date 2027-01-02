// tests/lib/pageWorkChild.js · FIX-304: loaded into a server of fix304Page.js's own (node -r), which asks it by message.
//   start / stop   count what a page costs: layers tried, stored Insights parsed, files looked up. Counts, not times.
//   walk           for every GET route, the layers that match its address in the short list and in the whole one.
//   part           one page part, asked through the inside door (server/shared/inProcess.js) with these headers.
"use strict";
const Module = require("module"), path = require("path");
const ROOT = path.join(__dirname, "../..");
const at = p => require(path.join(ROOT, p));
let on = false, n = null;
const load = Module._load, parse = JSON.parse;
Module._load = function () { if (on) n.requires++; return load.apply(this, arguments); };
JSON.parse = function (s) { if (on && typeof s === "string" && s.startsWith('{"asOf"') && s.includes('"people":')) n.parsed += s.length; return parse.apply(this, arguments); };
const Layer = require(path.join(ROOT, "node_modules/router/lib/layer.js")), match = Layer.prototype.match;
Layer.prototype.match = function (p) { if (on) n.layers++; return match.call(this, p); };

// Every layer that would be run or tried for `address`, in order, with a router used for every address opened up.
const leaves = (list, address) => list.stack.flatMap(l => (!l.match(address) ? [] : !l.route && l.slash && l.handle && l.handle.stack ? leaves(l.handle, address) : [l]));
const same = (a, b) => a.length === b.length && a.every((l, i) => l === b[i]);
const size = list => list.stack.reduce((k, l) => k + (!l.route && l.slash && l.handle && l.handle.stack ? size(l.handle) : 1), 0);

function walk() {
  const app = at("server.js"), short = at("server/shared/shortWalk.js").shortWalk(app), whole = app.router;
  const out = { routes: 0, short: 0, wrong: [], whole: size(whole), donors: size(short("/donors/x1").router) };
  const addresses = [...new Set(at("scripts/lib/routeInventory.js").walkRouter(app).filter(r => r.method === "GET" && typeof r.path === "string")
    .map(r => r.path.replace(/[{}]/g, "").replace(/[:*][A-Za-z_]\w*/g, "x1")))];
  for (const a of addresses) {
    out.routes++;
    const s = short(a);
    if (!s) continue;   // the whole list is taken
    out.short++;
    if (!same(leaves(s.router, a), leaves(whole, a))) out.wrong.push(a);
  }
  // Added after the lists were made: routes under another spelling that match a donor's address too, a check for every
  // address, and a route inside one of the routers. Each has to be met in the short list, in its place.
  const A = "/donors/x1/zz-planted", before = leaves(short(A).router, A).length;
  const planted = (_req, _res, next) => next();
  app.get(["/zz-other/:id", "/donors/:id/zz-planted"], planted);
  app.get("/:any/:id/zz-planted", planted);
  app.get(/^\/donors\/[^/]+\/zz-planted$/, planted);
  app.use(planted);
  const r = whole.stack.find(l => !l.route && l.slash && l.handle && l.handle.stack);
  r.handle.get("/donors/:id/zz-planted", planted);
  const now = leaves(short(A).router, A);
  out.planted = now.length - before;
  out.plantedSame = same(now, leaves(whole, A));
  // And the comparison sees a list that lost one.
  const less = { stack: short(A).router.stack.slice(1) };
  out.sees = !same(leaves(less, A), leaves(whole, A));
  out.fallsBack = [short("/%64onors/x1"), short("/no-such-word"), short("/")].every(x => x === null);
  out.oddShape = at("server/shared/shortWalk.js").shortWalk({ router: { stack: [{ handle() {}, regexp: /x/ }], handle() {} } })("/donors/x1") === null;
  return out;
}

process.on("message", async m => {
  let answer = null;
  try {
    if (m.ask === "start") { n = { layers: 0, parsed: 0, requires: 0 }; on = true; }
    else if (m.ask === "stop") { on = false; answer = n; }
    else if (m.ask === "walk") answer = walk();
    else if (m.ask === "part") answer = await at("server/shared/inProcess.js").get(m.path, { headers: m.headers });
  } catch (e) { answer = { error: String(e && e.stack) }; }
  process.send({ id: m.id, answer });
});
