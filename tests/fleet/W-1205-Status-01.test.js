// fleet: "Headline 'Working now' sits over Stripe gift sync and Other syncs both 'Silent for 6 days'." "Nothing on the page says when it was last checked."
// fixed by: HONEST-7
// inputs: the public /status heading given the app checked and working, and two families ("Stripe gift sync", "Other syncs") whose last measured check was six days ago; the live /status/summary answer
//
// HONEST-7 item 5. The heading reads the worst family: silent families are named in the heading, never under "Working
// now". The silent count is worked out from the stored checks at every read (statusHeading.markSilent), and the
// summary carries the newest check's time for the page's "Last checked" line. Red on main: the heading read
// "Working now" and the summary had no lastCheckedAt.
"use strict";
const path = require("path");
const { ok, api } = require("../helpers");
const { run } = require("./lib/org");

const days = (from, to) => { const o = []; for (let d = Date.parse(from + "T00:00:00Z"); d <= Date.parse(to + "T00:00:00Z"); d += 864e5) o.push({ day: new Date(d).toISOString().slice(0, 10), measured: 1440, up: 1440, down: 0 }); return o; };
run(async () => {
  const SH = require(path.join(__dirname, "..", "..", "server", "admin", "statusHeading.js"));
  const now = Date.parse("2026-12-05T12:00:00Z"), last = "2026-12-05";
  const svc = [
    { label: "The app", state: "up", days: days("2026-09-07", last), lastMeasuredAt: "2026-12-05T11:59:00Z", firstCheckedAt: "2026-09-07T00:00:00Z" },
    { label: "Stripe gift sync", state: "up", days: days("2026-09-07", last), lastMeasuredAt: "2026-11-29T12:00:00Z", firstCheckedAt: "2026-09-07T00:00:00Z" },
    { label: "Other syncs", state: "up", days: days("2026-09-07", last), lastMeasuredAt: "2026-11-29T12:00:00Z", firstCheckedAt: "2026-09-07T00:00:00Z" },
  ];
  SH.markSilent(svc, now);
  ok("both syncs are 'Silent for 6 days', since Nov 29", svc[1].silent && svc[1].silent.words === "Silent for 6 days" && svc[1].silent.since === "Nov 29" && svc[2].state === "silent", svc.map(s => [s.state, s.silent]));
  const h = SH.statusHeading(svc, 0, last);
  ok("the heading names the silent families, never 'Working now'", h.h === "Stripe gift sync and Other syncs are <b>silent.</b>" && !/Working/.test(h.h) && !h.allClear, h);
  const later = [...svc.map(s => ({ ...s, state: "up", silent: undefined }))];
  SH.markSilent(later, now + 12 * 3600e3);
  ok("twelve hours on, the count is worked out again from the stored checks: still 6 days", later[1].silent && later[1].silent.days === 6, later[1].silent);
  const s = await api("GET", "/status/summary");
  ok("the live summary carries the newest check's time for 'Last checked'", s.status === 200 && "lastCheckedAt" in (s.body || {}), Object.keys(s.body || {}));
});
