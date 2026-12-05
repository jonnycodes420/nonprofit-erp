// fleet: "/status headlines 'Everything is working'" while gift sync has measured nothing.
// fixed by: SAFE-3
// inputs: the public /status heading given a service checked and working every day, and one ("Stripe gift sync") whose last measured check was 3 days ago, plus the live /status/summary answer
//
// SAFE-3 item 1. A check family with nothing measured in over 24 hours is "Silent for N days" and is never called
// working; the heading says so. Red on main: no silent state (the heading read "Everything is working").
"use strict";
const path = require("path");
const { ok, api } = require("../helpers");
const { run } = require("./lib/org");

const days = (from, to) => { const o = []; for (let d = Date.parse(from + "T00:00:00Z"); d <= Date.parse(to + "T00:00:00Z"); d += 864e5) o.push({ day: new Date(d).toISOString().slice(0, 10), measured: 1440, up: 1440, down: 0 }); return o; };
run(async () => {
  const SH = require(path.join(__dirname, "..", "..", "server", "admin", "statusHeading.js"));
  ok("a silent state exists", typeof SH.markSilent === "function");
  if (typeof SH.markSilent !== "function") return;
  const now = Date.parse("2026-12-04T12:00:00Z"), last = "2026-12-04";
  const svc = [
    { label: "The app", state: "up", days: days("2026-09-06", last), lastMeasuredAt: "2026-12-04T11:59:00Z", firstCheckedAt: "2026-09-06T00:00:00Z" },
    { label: "Stripe gift sync", state: "up", days: days("2026-09-06", last), lastMeasuredAt: "2026-12-01T12:00:00Z", firstCheckedAt: "2026-09-06T00:00:00Z" },
  ];
  SH.markSilent(svc, now);
  ok("the gift sync is 'Silent for 3 days', the app is not", svc[1].state === "silent" && svc[1].silent.words === "Silent for 3 days" && svc[0].state === "up", svc.map(s => [s.state, s.silent]));
  const h = SH.statusHeading(svc, 0, last);
  ok("the heading is never 'Everything is working' over a silent service, and names it", !h.allClear && !/Everything is/.test(h.h) && /Stripe gift sync has been silent for 3 days/.test(h.note || ""), h);
  const s = await api("GET", "/status/summary");
  ok("the live summary answers, each service with its last measured check", s.status === 200 && (s.body.services || []).every(x => "lastMeasuredAt" in x), (s.body.services || []).slice(0, 2));
});
