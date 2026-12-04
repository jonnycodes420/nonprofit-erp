// fleet: "/status heading 'Everything is working' over bars that are mostly 'No checks stored'."
// fixed by: HONEST-6
// inputs: the public /status page as it opens, with stored checks only from Nov 11 to Dec 1 (made-up check rows given to the page's own heading function), and the live /status/summary answer
//
// HONEST-6 item 1. The heading was worked out in the browser from each service's latest check, and a service with nothing to
// measure counted as working. The server words it now from the same stored checks the bars draw: "Everything is working"
// only when every service was checked and found working on every day of the 90, else "Working now · no checks were stored
// Sep 3 to Nov 10", and nothing called working when nothing was checked. Red on main: there was no heading to read.
"use strict";
const path = require("path");
const { ok, api } = require("../helpers");
const { run } = require("./lib/org");

const days = (from, to) => { const o = []; for (let d = Date.parse(from + "T00:00:00Z"); d <= Date.parse(to + "T00:00:00Z"); d += 864e5) o.push({ day: new Date(d).toISOString().slice(0, 10), measured: 1440, up: 1440, down: 0 }); return o; };

run(async () => {
  let SH = null;
  try { SH = require(path.join(__dirname, "..", "..", "server", "admin", "statusHeading.js")); } catch { /* not on main */ }
  ok("the status heading is worked out on the server, from the stored checks", !!(SH && SH.statusHeading));
  if (SH) {
    const last = "2026-12-01";
    const fleet = SH.statusHeading([{ label: "The app", state: "up", days: days("2026-11-11", last) }, { label: "Sign-in", state: "up", days: days("2026-11-11", last) }], 0, last);
    ok("the fleet's page: 'Working now · no checks were stored Sep 3 to Nov 10', never 'Everything is working'",
      fleet.h === "<b>Working now</b> · no checks were stored Sep 3 to Nov 10" && !fleet.allClear && /No service had a check stored Sep 3 to Nov 10/.test(fleet.note || ""), fleet);
    const full = SH.statusHeading([{ label: "The app", state: "up", days: days("2026-09-03", last) }], 0, last);
    ok("every day checked and working: 'Everything is working'", full.allClear === true && /Everything is/.test(full.h), full);
    const none = SH.statusHeading([{ label: "The app", state: "unknown", days: [] }], 0, last);
    ok("nothing checked at all: not called working", !/Working|working\./.test(none.h) && /Not <b>checked yet/.test(none.h), none);
    const unknown = SH.statusHeading([{ label: "The app", state: "up", days: days("2026-09-03", last) }, { label: "Stripe gift sync", state: "unknown", days: days("2026-09-03", last) }], 0, last);
    ok("a service with nothing to measure is said, and the page is not an all-clear", !unknown.allClear && /Stripe gift sync has nothing real to measure yet/.test(unknown.note || ""), unknown);
  }
  const s = await api("GET", "/status/summary");
  ok("the public summary carries the heading and each service's unchecked days", s.status === 200 && s.body && s.body.heading && typeof s.body.heading.h === "string" && s.body.services.every(x => "gap" in x), s.body && s.body.heading);
});
