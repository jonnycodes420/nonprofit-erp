// fleet: "a shift Remove has no confirmation and no Undo."
// fixed by: SAFE-4
// inputs: one made-up volunteer with a 3-hour entry; the Remove plan, the remove, Undo; and the two screens' Remove buttons
//
// SAFE-4 item 6. The server already removed hours through the trash (routes/volunteer.js, kind volunteer_hours), but
// the two screens with a Remove on an hours row (VolunteersHub, VolunteerPanel) called DELETE /volunteer-shifts/:id
// themselves, with no confirm and no toast. Now both go through removeOne (RemoveMenu.jsx): the plan's question,
// then the remove, then Undo. Red on main: both screens still call the bare DELETE, and the client's volunteer kinds
// lack "volunteer_hours" (so removeOne would ask /removals, not /volunteer-hub/removals).
"use strict";
const fs = require("fs");
const path = require("path");
const { api, q, ok } = require("../helpers");
const { freshOrg, person, run } = require("./lib/org");

const ORG = "org_fleet_w1205vh";
const SRC = f => fs.readFileSync(path.join(__dirname, "../../client/src/components", f), "utf8");
run(async () => {
  for (const f of ["VolunteersHub.jsx", "VolunteerPanel.jsx"]) {
    const s = SRC(f);
    ok(`${f}: Remove on an hours row goes through removeOne, never a bare DELETE`,
      !/volunteer-shifts\/\$\{[^}]*\}`\s*,\s*\{\s*method:\s*"DELETE"/.test(s) && /removeOne\(\{\s*kind:\s*"volunteer_hours"/.test(s));
  }
  ok("the client's volunteer kinds include volunteer_hours", /VOLUNTEER_KINDS = new Set\(\[[^\]]*"volunteer_hours"/.test(SRC("RemoveMenu.jsx")));

  const tok = await freshOrg(ORG, "Fleet W-1205-Volunteers-01 (test)");
  const d = await person(tok, "Tamsin Holloway");
  await api("POST", `/donors/${d}/volunteer-hours`, tok, { date: "2026-11-14", hours: "3", minutes: "0" });
  const [s] = await q(`SELECT id FROM volunteer_shifts WHERE org_id=$1 AND person_id=$2`, [ORG, d]);
  ok("an hours entry", !!s);
  const plan = await api("GET", `/volunteer-hub/removals/volunteer_hours/${s.id}`, tok);
  ok("the confirm asks in words", plan.status === 200 && /Delete 3 hours on Nov 14, 2026 for Tamsin Holloway\?/.test(plan.body.title || ""), plan.body);
  const rm = await api("POST", `/volunteer-hub/removals/volunteer_hours/${s.id}`, tok);
  const gone = (await q(`SELECT COUNT(*)::int AS n FROM volunteer_shifts WHERE id=$1`, [s.id]))[0].n === 0;
  ok("the remove takes it off, says so plainly, with an Undo", rm.status === 200 && gone && Array.isArray(rm.body.undoIds)
    && rm.body.sentence === "Deleted 3 hours on Nov 14, 2026 for Tamsin Holloway.", rm.body);
  const un = await api("POST", "/volunteer-hub/removals/undo", tok, { undoIds: rm.body.undoIds });
  ok("Undo brings it back", un.status === 200 && (await q(`SELECT COUNT(*)::int AS n FROM volunteer_shifts WHERE id=$1`, [s.id]))[0].n === 1, un.body);
});
