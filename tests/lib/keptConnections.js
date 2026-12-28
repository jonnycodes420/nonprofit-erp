// tests/lib/keptConnections.js · FIX-157. A preload for a server under test. It counts the database connections one piece of
// work keeps (a lock, a transaction) when it asks for another, and prints a line when that is more than the places it took in
// server/shared/places.js: enough of those at once stop the line for good.
//   [kept] 2 of 1 in onlineGifts: <where>
"use strict";
const { AsyncLocalStorage } = require("async_hooks");
const path = require("path"), S = path.join(__dirname, "../../server/shared");
if (/server\.js$/.test(process.argv[1] || "")) {
  const kept = new AsyncLocalStorage(), place = new AsyncLocalStorage(), said = new Set();
  const LIM = require(S + "/requestLimits"), P = require(S + "/places"), { holding, checkout, release } = LIM;
  // A connection given back is not kept, though work set going under it still carries its context.
  LIM.release = (c, ...a) => { if (c) c.__kept = (c.__kept || 0) + 1; return release(c, ...a); };
  LIM.holding = (fn, c) => holding(() => (c ? kept.run([...(kept.getStore() || []), { c, at: c.__kept || 0 }], fn) : fn()), c);
  LIM.checkout = (...a) => {
    const line = place.getStore(), n = new Set((kept.getStore() || []).filter(k => (k.c.__kept || 0) === k.at).map(k => k.c)).size;
    if (line && n > line.takes) {
      const at = new Error().stack.split("\n").filter(l => /server\/|routes\//.test(l) && !/shared\/|db\//.test(l)).slice(0, 3).map(l => l.trim().replace(/^at |\(?\/\S*?(?=server\/|routes\/)|\)$/g, "")).join(" < ");
      const what = `[kept] ${n} of ${line.takes} in ${line.name}: ${at}`;
      if (!said.has(what)) { said.add(what); console.log(what); }
    }
    return checkout(...a);
  };
  for (const name of ["onlineGifts", "afterGifts"]) {
    const line = P[name];
    P[name] = (fn, takes = 1) => line(() => place.run({ name, takes }, () => kept.run([], fn)), takes);
  }
}
