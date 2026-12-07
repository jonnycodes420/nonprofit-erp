// fleet: "Other connection syncs stored none Nov 29 to Dec 6 and is still called silent"
// fixed by: HONEST-9
// inputs: the public line for "Other connection syncs" with its sync run and passing and no real org holding a giving source (staging since Nov 28 16:11 UTC); the same line when the sync never ran; the summary's day counts, silence read and heading over a quiet family; the finance tag "Needs attention, not checked since Dec 4" for a Stripe card
//
// HONEST-9 item 3. Read on staging by SELECT: from Nov 28 16:11 UTC every "connections" check was stored "unknown"
// with "No live giving-source connection to measure yet.", while processGivingSources ran and passed every six hours.
// HONEST-8 had fixed only the 14-day case, and stored it "up". A check that ran and passed with nothing to measure is
// now stored "quiet": /status calls it working with its sentence, SAFE-3's silence read counts it as measured, and the
// heading names it as quiet. Red on main: the line was "unknown" (Silent) and the 14-day line was "up". The finance
// tag carries its next step: "Stripe history hasn't been checked since Dec 4. Check it now".
"use strict";
const path = require("path");
const { ok, api } = require("../helpers");
const { run } = require("./lib/org");
const ROOT = path.join(__dirname, "..", "..");

const days = (from, to) => { const o = []; for (let d = Date.parse(from + "T00:00:00Z"); d <= Date.parse(to + "T00:00:00Z"); d += 864e5) o.push({ day: new Date(d).toISOString().slice(0, 10), measured: 1440, up: 1440, down: 0 }); return o; };
run(async () => {
  const PF = require(path.join(ROOT, "server", "connections", "proof.js"));
  const SH = require(path.join(ROOT, "server", "admin", "statusHeading.js"));
  const CK = require(path.join(ROOT, "server", "connections", "checks.js"));
  const now = Date.parse("2026-12-06T15:00:00Z"), last = "2026-12-06";
  const ran = PF.publicLine({ state: "up", detail: null }, { held: 0, at: null }, { noun: "giving-source", now });
  ok("a sync that ran and passed with no connection held is stored quiet, with its sentence", ran.state === "quiet" && /ran and found nothing wrong/.test(ran.detail), ran);
  const never = PF.publicLine({ state: "unknown", detail: "No sync has run since the last restart." }, { held: 0, at: null }, { noun: "giving-source", now });
  ok("a sync that did not run is still 'unknown' (nothing measured)", never.state === "unknown", never);
  const fourteen = PF.publicLine({ state: "up", detail: null }, { held: 1, at: new Date(now - 20 * 864e5).toISOString() }, { noun: "Stripe", now });
  ok("nothing real in 14 days is quiet too, never 'up'", fourteen.state === "quiet", fourteen);

  // The summary counts a quiet check as measured and as working, so the silence read keeps it alive.
  const svc = { label: "Other connection syncs", state: "quiet", lastMeasuredAt: "2026-12-06T14:59:00Z", firstCheckedAt: "2026-11-11T09:00:00Z",
    days: days("2026-11-11", last) };
  ok("SAFE-3's silence read: a quiet family checked a minute ago is not silent", SH.silentOf(svc, now) === null);
  const appUp = { label: "The app", state: "up", days: svc.days, lastMeasuredAt: svc.lastMeasuredAt, firstCheckedAt: svc.firstCheckedAt };
  const h = SH.statusHeading([appUp, svc], 0, last, { heartbeat: SH.heartbeatOf("2026-12-06T14:59:00Z", now) });
  ok("the heading calls a quiet family working and says it is quiet", h.allClear === true && /Other connection syncs ran and found nothing wrong and nothing real to measure/.test(h.note || ""), h);
  const s = await api("GET", "/status/summary");
  ok("the summary's sentence says a quiet check counts as working", s.status === 200 && /quiet, and counts as working/.test(s.body.sentence || ""), s.body && s.body.sentence);

  const tag = CK.badgeOf({ connected: true, kind: "source", provider: "stripe", label: "Stripe" },
    { checks: [{ at: "2026-12-04T15:00:00Z", ok: true }], now: Date.parse("2026-12-06T16:00:00Z") });
  ok("the 'not checked since' tag carries its next step: check it now",
    tag.state === "attention" && tag.next && tag.next.sentence === "Stripe history hasn't been checked since Dec 4." && tag.next.label === "Check it now", tag);
});
