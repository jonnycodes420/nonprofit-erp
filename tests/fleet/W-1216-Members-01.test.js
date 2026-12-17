// fleet: "Memberships headline and dialogs read Active 2 / Canceled 8 while the list and levels read Active 4 / Canceled 9" and "Hadley Undo-Walk is missing from the Active dialog"
// fixed by: HONEST-16
// inputs: three active members and two canceled; one of each deleted from Donors; then Memberships, its dialogs, its levels, the by-level report, search
//
// Four readers had four rules for a member whose person is in the Trash: the headline and dialogs left them out, the
// list and the levels counted them.
// Red on main: the list and the levels say 3 active beside a headline of 2, and nothing says why.
"use strict";
const { api, q, ok } = require("../helpers");
const { freshOrg, person, run } = require("./lib/org");
const { assertSurfacesAgree } = require("../lib/surfacesAgree");
const { civilDay } = require("../clock");

const ORG = "org_fleet_w1216m1";
run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1216-Members-01 (test)");
  const today = civilDay(), next = `${Number(today.slice(0, 4)) + 1}${today.slice(4)}`;
  const level = (await api("POST", "/membership-levels", tok, { name: "Friend", price: "50", fmv: "0", term: "12_months", scope: "individual", benefits: [] })).body.id;
  const ids = {};
  for (const [k, name, status] of [["a", "Hadley Undershaw", "active"], ["b", "Quilla Penhallow", "active"], ["c", "Bram Oakhollow", "active"], ["d", "Tova Larkmoor", "cancelled"], ["e", "Hadley Thirlby", "cancelled"]]) {
    ids[k] = await person(tok, name);
    await q(`INSERT INTO memberships (id,org_id,donor_id,level_id,joined_on,starts_on,expires_on,status,created_by,created_by_name) VALUES ($1,$2,$3,$4,$5,$5,$6,$7,'system:fleet','Fleet test')`, [`mb_w1216_${k}`, ORG, ids[k], level, today, next, status]);
  }
  for (const k of ["a", "e"]) { const r = await api("DELETE", `/donors/${ids[k]}`, tok); if (r.status >= 300) throw new Error("not deleted: " + JSON.stringify(r.body)); }
  const all = (await api("GET", "/memberships", tok)).body, lv = (await api("GET", "/membership-levels", tok)).body.levels[0];
  const n = (rows, s) => rows.filter(m => m.status === s).length;
  ok("the headline says 2 active and 1 canceled", all.byStatus.active === 2 && all.byStatus.cancelled === 1, all.byStatus);
  ok("so does the list", n(all.members, "active") === 2 && n(all.members, "cancelled") === 1, all.members.map(m => [m.name || m.donor_name, m.status]));
  ok("so do the levels", lv.counts.active === 2 && lv.counts.cancelled === 1, lv.counts);
  ok("the two in the Trash are named", /^2 memberships belong to people in the Trash \(1 active\), so they aren't counted or listed until the person is restored\./.test((all.leftOut || {}).sentence || ""), all.leftOut);
  await assertSurfacesAgree(ORG, { token: tok, only: ["memberships"], label: "Memberships" });
  ok("the truth check agrees on every screen", true);

  // Item 6: someone in the Trash is not listed, and the search says they are there; a member on file is found by either name.
  const trash = (await api("GET", "/search?q=Undershaw", tok)).body, live = (await api("GET", "/search?q=penhallow", tok)).body;
  ok("search says one person in the Trash matches", !trash.results.some(r => r.kind === "person") && trash.inTrash === 1, trash);
  ok("search finds a member by their last name", live.results.some(r => r.kind === "person" && r.id === ids.b) && live.inTrash === 0, live);

  await api("POST", "/trash/people/restore", tok, { ids: [ids.a] });
  const back = (await api("GET", "/memberships", tok)).body;
  ok("restored, they count and are listed again", back.byStatus.active === 3 && n(back.members, "active") === 3 && back.members.some(m => m.donorId === ids.a || m.donor_id === ids.a), back.byStatus);
});
