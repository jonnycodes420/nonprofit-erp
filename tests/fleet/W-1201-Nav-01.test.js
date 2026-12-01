// fleet: "Direct /app/connections renders a blank main area for the director (twice), and /app/data-health and /app/datahealth render blank for the walker (twice each). The same content works through Settings and the Donors toolbar."
// fixed by: NUMBERS-13 item 6
// inputs: the three addresses typed in the address bar, and a word that names no screen
//
// Any /app/<word> parsed to a tab named <word>, and App renders only the ids in tabRegistry, so a word that is not a
// tab drew the rail and nothing else. The words people type for a place that is not a tab are listed once
// (tabRegistry ADDRESS_ALIASES) and open that place; a word that names nothing lands on Home. smoke-walk loads every
// /app/* address (APP_ADDRESSES) directly, so a blank address fails CI from now on.
"use strict";
const { ok } = require("../helpers");
const { run } = require("./lib/org");

run(async () => {
  const U = await import("../../client/src/lib/appUrls.js");
  const R = await import("../../client/src/lib/tabRegistry.js");
  const cases = [
    ["/app/connections", "settings", o => o.section === "connections"],
    ["/app/data-health", "donors", o => o.view === "health"],
    ["/app/datahealth", "donors", o => o.view === "health"],
    ["/app/billing", "settings", o => o.section === "billing"],
  ];
  for (const [p, tab, opt] of cases) {
    const r = U.parseAppUrl(p, "", "");
    ok(`${p} opens ${tab}, the screen it names`, r && r.tab === tab && opt(r.opts || {}) && r.legacy === true, r);
    ok(`${p} is in the addresses smoke-walk loads directly`, R.APP_ADDRESSES.includes(p));
  }
  const none = U.parseAppUrl("/app/no-such-place", "", "");
  ok("a word that names no screen lands on Home, never a blank page", none && none.tab === "dashboard" && none.legacy === true, none);
  const fin = U.parseAppUrl("/app/finance", "?subtab=transactions", "");
  ok("a real tab is unchanged, with its query", fin && fin.tab === "finance" && fin.opts.subtab === "transactions" && !fin.legacy, fin);
  for (const p of R.APP_ADDRESSES) {
    const r = U.parseAppUrl(p, "", "");
    ok(`${p} parses to a screen App renders`, r && R.knownTabId(r.tab), r);
  }
});
