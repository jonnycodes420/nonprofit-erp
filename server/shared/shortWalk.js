// server/shared/shortWalk.js · FIX-304. A PAGE'S OWN PARTS DON'T TRY EVERY ROUTE.
//
// A donor's page is one request made of eighteen parts, and each part runs its own route inside this process
// (inProcess.js). The app holds its routes one after another, over two thousand of them, and a part tried each in turn until it
// came to its own. Here each first word of an address ("donors", "insights") gets a shorter copy of the list: the SAME layers,
// in the same order, without the routes whose own first word is written out and is a different one. Nothing else is left out:
// every check that runs for all routes (sign-in, organization, rights, the audit trail, limits), every router's own checks,
// and every route whose address starts with a parameter, a pattern or a list. So a part meets what it met before.
//
// ONLY inProcess.js USES IT. A request from a browser, a donor, Stripe or a connected company takes the whole list, so a
// mistake here can't open or close a door to the outside.
//
// It reads the router's `stack`, which Express doesn't promise to keep. So a list that isn't the shape expected (a new Express)
// answers null, and the part takes the whole list, as it does for a word no route has and for one written with a %.
// tests/profile-speed1.test.js §4 holds the shape and, for every route, that the two lists match the same layers.
"use strict";
const Router = require("router");

const firstWord = p => { const m = /^\/([A-Za-z0-9._~-]+)(?=\/|$)/.exec(String(p).split("?")[0]); return m ? m[1].toLowerCase() : null; };
// A route's own first word, or null when it isn't plainly written: such a route is in every list.
const wordOf = l => (l.route && typeof l.route.path === "string" ? firstWord(l.route.path) : null);
// A router used for every address (app.use(router)): its own list is shortened too. One mounted at an address stays whole.
const nested = l => !l.route && l.slash === true && typeof l.handle === "function" && Array.isArray(l.handle.stack);
const isLayer = l => !!l && typeof l.handle === "function" && typeof l.match === "function" && typeof l.slash === "boolean" && Array.isArray(l.matchers)
  && (!l.route || (Array.isArray(l.route.stack) && l.route.path !== undefined));
const isList = r => !!r && Array.isArray(r.stack) && typeof r.handle === "function" && r.stack.every(l => isLayer(l) && (!nested(l) || isList(l.handle)));

function shorten(list, word) {
  const out = Router({ caseSensitive: list.caseSensitive, mergeParams: list.mergeParams, strict: list.strict });
  out.params = list.params;
  for (const l of list.stack) {
    if (nested(l)) {
      const inner = shorten(l.handle, word);
      if (inner.stack.length) out.stack.push(Object.assign(Object.create(Object.getPrototypeOf(l)), l, { handle: inner }));
      continue;
    }
    const own = wordOf(l);
    if (own === null || own === word) out.stack.push(l);
  }
  return out;
}

// One app's short lists, each made the first time its word is asked for.
function shortWalk(app) {
  let words = null, lists = new Map(), inner = [], size = -1;
  const sizeNow = () => inner.reduce((n, r) => n + r.stack.length, app.router.stack.length);
  const read = () => {
    words = new Set(); lists = new Map(); inner = [];
    const into = r => { for (const l of r.stack) if (nested(l)) { inner.push(l.handle); into(l.handle); } else { const w = wordOf(l); if (w) words.add(w); } };
    if (isList(app.router)) into(app.router);
    else console.error("[short walk] the app's list of routes isn't the shape expected, so a page's parts take the whole list");
    size = sizeNow();
  };
  // The app with the short list for `path`, or null: take the whole one.
  return path => {
    if (words === null || sizeNow() !== size) read();   // a route added since, in any of the lists
    const word = firstWord(path);
    if (!word || !words.has(word)) return null;
    let a = lists.get(word);
    if (!a) lists.set(word, a = Object.create(app, { router: { value: shorten(app.router, word) } }));
    return a;
  };
}

module.exports = { shortWalk };
