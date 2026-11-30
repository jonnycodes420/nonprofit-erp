// fleet: "The event showed 'First-time givers 1' for a person whose first gift earlier the same day was not at that event."
// fixed by: NUMBERS-10
// inputs: an event's First-time givers figure, with one person's first gift earlier that day not at the event (made-up data in the test's own org)
//
// On the event's day: one person's first gift ever that morning was not the event's, then she gave at the event; one
// person's first gift ever was the event's; one gave two event gifts on her first day; one gave last year and then at
// the event. First-time givers is 2 (the new giver and the two-gift giver, once), its figure opens exactly those two,
// and the event's own list says the same. Before NUMBERS-10 the same-day earlier giver was counted (3).
"use strict";
const { ok, api, q } = require("../helpers");
const { freshOrg, person, give, run } = require("./lib/org");

const ORG = "org_fleet_w1127v01";
const DAY = "2026-10-17";

run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1127-Volunteers-01 (test)");
  const ev = await api("POST", "/events", tok, { name: "Lantern Walk", date: DAY, eventType: "community", description: "A walk." });
  const EVENT = ev.body && (ev.body.id || (ev.body.event && ev.body.event.id));
  ok("the event is made", !!EVENT, ev.body);
  if (!EVENT) return;
  const atEvent = async (id, amount) => { const g = await give(tok, id, { amount, date: DAY }); await q(`UPDATE gifts SET event_id = $1 WHERE id = $2 AND org_id = $3`, [EVENT, g, ORG]); };
  const early = await person(tok, "Wilhelmina Fairweather");
  await give(tok, early, { amount: 40, date: DAY });
  await atEvent(early, 150);
  const fresh = await person(tok, "Cosmo Brightwater");
  await atEvent(fresh, 200);
  const twice = await person(tok, "Philippa Ashgrove");
  await atEvent(twice, 60); await atEvent(twice, 25);
  const before = await person(tok, "Delphine Marchwood");
  await give(tok, before, { amount: 30, date: "2025-11-01" });
  await atEvent(before, 75);

  const rep = (await api("GET", `/events/${EVENT}/report`, tok)).body || {};
  const tile = (rep.figures || []).find(f => f.key === "firstTime") || {};
  ok("First-time givers is 2, never the person whose first gift that morning was not the event's", tile.value === 2, tile.value);
  ok("its sentence says the first gift ever was for this event", /first gift ever/.test(tile.sentence || ""), tile.sentence);
  const rows = (await api("GET", `/figures/event-first-time/rows?event=${EVENT}`, tok)).body || {};
  const want = [fresh, twice].sort().join(",");
  ok("the figure opens exactly those two people", (rows.rows || []).map(r => r.donor_id || r.id).sort().join(",") === want && Number(rows.value) === 2, rows.rows);
  const list = (await api("GET", `/events/${EVENT}/rows?rows=firstTime`, tok)).body || {};
  ok("the event's own list says the same two", (list.donors || []).map(d => d.donor_id).sort().join(",") === want, list.donors);
});
