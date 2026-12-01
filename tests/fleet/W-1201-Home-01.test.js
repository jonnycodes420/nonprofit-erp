// fleet: "Home Today rail says 'Nothing due today' in both orgs while Tasks shows Today 6 and Overdue 67 (walk) and Today 3 and Overdue 29 (Harborlight)."
// fleet: "Thread 'See all 21' expands the right rail instead of the Thread list and omits the Thread's first item (Ondine)"
// fleet: "Thread section headers count visible items not totals (Overdue shows 12, true 14)."
// fixed by: NUMBERS-13 item 3
// inputs: tasks due today and late, and a person whose row leads with a step ahead but carries one late (made-up people)
//
// Home's Today card read calendar meetings only; it now reads GET /tasks/counts?scope=mine, the request Tasks and the
// sidebar's badge make. "See all" opens the Thread's own full list in place. A person carrying a late step sits in
// Overdue (shared/threadRank.js bandFor), so the header is the Thread's overdue total. smoke-walk homeTodayThreadAndUndo
// reads the screen; this file holds the numbers the screen is given.
"use strict";
const { ok, api } = require("../helpers");
const { freshOrg, person, run } = require("./lib/org");
const { dayOffset } = require("../clock");

run(async () => {
  const tok = await freshOrg("org_fleet_w1201home", "Fleet Home Walk");
  const ondine = await person(tok, "Ondine Larkspur");
  const others = [];
  for (const n of ["Piers Wetherall", "Talia Brookmere", "Esme Hartwell"]) others.push(await person(tok, n));
  await api("POST", "/tasks", tok, { title: "Call Ondine", donorId: ondine, due: dayOffset(-4) });
  await api("POST", "/tasks", tok, { title: "Thank Piers", donorId: others[0], due: dayOffset(0) });
  await api("POST", "/tasks", tok, { title: "Visit Talia", donorId: others[1], due: dayOffset(0) });
  await api("POST", "/tasks", tok, { title: "Esme's photos", donorId: others[2], due: dayOffset(-2) });
  await api("POST", "/tasks", tok, { title: "Esme's spring visit", donorId: others[2], due: dayOffset(3) });
  const counts = (await api("GET", "/tasks/counts?scope=mine", tok)).body;
  ok("Tasks: Today 2, Overdue 2 (the numbers Home's Today card now shows)", counts.today === 2 && counts.overdue === 2, counts);
  const t = (await api("GET", "/threads?scope=mine&cap=200", tok)).body;
  const over = ((t.bands || []).find(b => b.key === "overdue") || { count: 0 }).count;
  ok("the Thread's Overdue header is its overdue total (Esme carries a late step behind one ahead)", over === t.stat.overdue && over === 2, { bands: t.bands, stat: t.stat });
  ok("the full list starts with its first person, Ondine, the oldest late step", (t.list || [])[0] && t.list[0].donorId === ondine, (t.list || []).map(x => x.donorName));
});
