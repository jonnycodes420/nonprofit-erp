// fleet: "APOSTROPHE NAMES CANNOT BE SEARCHED: O'Brien returns no matches in global search and Trash search, while OBrien and O Brien find the person."
// fixed by: FIX-87
// inputs: made-up people whose names carry an apostrophe, a hyphen, a period and an accent, each typed with and without it, in global search, Donors, the pickers and Trash
//
// Red on main: "O'Bryce" and "O’Bryce" miss a name on file as "OBryce", and "OFenn" misses "O'Fenn".
"use strict";
const { ok, api } = require("../helpers");
const { freshOrg, person, run } = require("./lib/org");

run(async () => {
  const tok = await freshOrg("org_fleet_w1223se14", "Larkhill Names (fleet test)");
  const NAMES = [["Marlow O'Fenn", ["O'Fenn", "O\u2019Fenn", "OFenn", "O Fenn", "ofenn"]], ["Isolde Ash-Down", ["Ash-Down", "Ash Down", "AshDown"]],
    ["Wren OBryce", ["O'Bryce", "O\u2019Bryce", "OBryce"]], ["J.R. Holloway", ["J.R. Holloway", "JR Holloway"]], ["Th\u00e9a Larkspur", ["Th\u00e9a", "Thea"]]];
  const ids = {};
  for (const [n] of NAMES) ids[n] = await person(tok, n, { email: `${NAMES.findIndex(x => x[0] === n)}@fleet.invalid` });
  const DOORS = { "global search": t => `/search?q=${t}`, Donors: t => `/donors?q=${t}&search=${t}`, "the person pickers": t => `/donors/pick?match=person&q=${t}` };
  const missing = async (doors) => {
    const bad = [];
    for (const [door, url] of Object.entries(doors)) for (const [n, forms] of NAMES) for (const f of forms) {
      const r = await api("GET", url(encodeURIComponent(f)), tok);
      if (r.status !== 200 || !JSON.stringify(r.body).includes(ids[n])) bad.push([door, f, r.status]);
    }
    return bad;
  };
  const live = await missing(DOORS);
  ok("every way of typing the name finds them in global search, Donors and the pickers", !live.length, live);
  for (const id of Object.values(ids)) await api("DELETE", `/donors/${id}`, tok);
  const gone = await missing({ Trash: t => `/trash/people?q=${t}&search=${t}` });
  ok("…and in Trash", !gone.length, gone);
  const none = await api("GET", `/trash/people?q=Zebulon&search=Zebulon`, tok);
  ok("a name nobody has finds nobody", !Object.values(ids).some(i => JSON.stringify(none.body).includes(i)));
});
