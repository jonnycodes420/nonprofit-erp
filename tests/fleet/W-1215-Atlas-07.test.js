// fleet: "How many events do we have?" said 13 while the Events page lists 12 (an archived event counted)
// fixed by: ATLAS-25
// inputs: an upcoming, a past, a cancelled and an archived event (made-up data)
//
// server/atlas/eventsCount.js, by the tab rule the page reads (shared/eventStatus.js eventTab).
"use strict";
const { ok, api, q } = require("../helpers");
const { dayOffset } = require("../clock");
const { askAtlas } = require("./lib/atlas");
const { freshOrg, person, give, run } = require("./lib/org");
const said = r => (r.lines || []).map(l => String(l.line || "")).join(" ");

run(async () => {
  const tok = await freshOrg("org_fleet_w1215a07", "Fleet W-1215-Atlas-07 (test)");
  const make = async (name, n) => (await api("POST", "/events", tok, { name, eventType: "gala", date: dayOffset(n) })).body.id;
  await make("Lantern Supper", 12); await make("Harvest Walk", -40);
  await q(`UPDATE events SET status = 'cancelled' WHERE id = $1`, [await make("Cancelled Concert", 25)]);
  await q(`UPDATE events SET archived_at = NOW() WHERE id = $1`, [await make("Put Away Picnic", 8)]);
  const l = said(await askAtlas(tok, "How many events do we have?")), up = said(await askAtlas(tok, "What events are coming up?"));
  ok("three events, one upcoming and two past; the archived one said apart", /^You have 3 events: 1 upcoming and 2 past\..*1 archived event/.test(l), l);
  ok("coming up is the Upcoming tab: never the cancelled or the archived one", /^1 event is coming up: Lantern Supper/.test(up) && !/Concert|Picnic/.test(up), up);
});
