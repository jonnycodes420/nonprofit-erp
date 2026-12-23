// fleet: "PLANNED GIFT DELETE THAT DOES NOT DELETE: menu Delete, the toast says Deleted the planned gift, and after a reload it is still listed."
// fixed by: FIX-87
// inputs: a planned bequest on a made-up person, then Delete on its timeline line, then Undo
//
// The screen's own walk is tests/menu-deletes.test.js; this holds the route under it. Red on main: the gift stays.
"use strict";
const { ok, api, q } = require("../helpers");
const { freshOrg, person, run } = require("./lib/org");
const { dayOffset } = require("../clock");
const ORG = "org_fleet_w1223pr6";

run(async () => {
  const tok = await freshOrg(ORG, "Larkhill Planned (fleet test)");
  const P = await person(tok, "Marlow Tetherby");
  await api("POST", `/donors/${P}/planned-gifts`, tok, { type: "bequest", estimated_value: 10000, date_indicated: dayOffset(0) });
  const gifts = async () => ((await api("GET", `/donors/${P}/planned-gifts`, tok)).body || []);
  const n = async () => { const b = await gifts(); return (Array.isArray(b) ? b : b.plannedGifts || b.rows || []).length; };
  const [line] = await q(`SELECT id FROM interactions WHERE org_id=$1 AND donor_id=$2 AND note LIKE 'Planned gift indicated%'`, [ORG, P]);
  ok("the planned gift and its line are there", (await n()) === 1 && !!line);
  const del = await api("DELETE", `/interactions/${line.id}`, tok);
  ok("Delete on the line takes the planned gift", del.status === 200 && (await n()) === 0, { del: del.body, left: await n() });
  const back = await api("POST", `/deleted-records/${del.body && del.body.undoId}/restore`, tok);
  ok("…and Undo brings it back", back.status === 200 && (await n()) === 1, back.body);
});
