// fleet: "W13 Dec3 Test Schedule has no delete control anywhere ... after a schedule was added and removed ... the label still reads '· weekly' after full reloads."
// fixed by: SAFE-5
// inputs: a saved report saved with the Monday email ticked, a schedule added then removed, then Delete and Undo
//
// The label read saved_reports.schedule (the old Monday-email flag), not report_schedules; DELETE erased the row with
// no trash. Now the label is the live schedule, the last schedule off stops the Monday email, and Delete goes through
// the trash with Undo (kind saved_report). Red on main: the label still reads weekly; Delete has no undo.
"use strict";
const { api, ok } = require("../helpers");
const { freshOrg, run } = require("./lib/org");

const ORG = "org_fleet_w1206r2";
run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1206-Reports-02 (test)");
  const made = await api("POST", "/saved-reports", tok, { name: "W13 Dec3 Test Schedule", schedule: "weekly", definition: { entity: "gifts", columns: ["donor", "amount"] } });
  const id = made.body && made.body.id;
  const label = async () => ((((await api("GET", "/saved-reports", tok)).body || {}).saved || []).find(x => x.id === id) || {}).schedule;
  const sc = await api("POST", "/report-schedules", tok, { target: `report:${id}`, frequency: "weekly", day: 1, hour: 8, recipients: "board@fleet.invalid" });
  await api("DELETE", `/report-schedules/${sc.body && sc.body.id}`, tok);
  ok("after a schedule was added and removed, the label no longer reads weekly", (await label()) == null, await label());
  const del = await api("DELETE", `/saved-reports/${id}`, tok);
  const gone = (await label()) === undefined;
  const un = await api("POST", "/removals/undo", tok, { undoIds: del.body && del.body.undoIds });
  ok("Delete removes it with Undo, and Undo brings it back", del.status === 200 && gone && un.status === 200 && (await label()) !== undefined, { del: del.status, un: un.status });
});
