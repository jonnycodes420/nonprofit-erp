// fleet: "VOLUNTEER SHIFTS ACCEPT EXACT DUPLICATES: two identical shifts saved with no warning; hours doubled to 4."
// fixed by: FIX-87
// inputs: one made-up volunteer, 2 hours on one day, sent twice
//
// Red on main: the second saves and the hours read 4.
"use strict";
const { ok, api, q } = require("../helpers");
const { freshOrg, person, run } = require("./lib/org");
const { dayOffset } = require("../clock");
const ORG = "org_fleet_w1223vo16";

run(async () => {
  const tok = await freshOrg(ORG, "Larkhill Shifts (fleet test)");
  const P = await person(tok, "Marlow Tetherby", { person_types: ["volunteer"] });
  const log = b => api("POST", `/donors/${P}/volunteer-hours`, tok, { date: dayOffset(-1), hours: 2, role: "Shelving", ...b });
  const hours = async () => Number((await q(`SELECT COALESCE(SUM(hours),0) h FROM volunteer_shifts WHERE org_id=$1 AND person_id=$2`, [ORG, P]))[0].h);
  const one = await log({}), two = await log({});
  ok("the same shift again is asked about, and nothing is added", one.status < 300 && two.status === 409 && two.body.code === "same_shift" && /Is this another shift\?$/.test(two.body.sentence) && (await hours()) === 2, { one: one.status, two, hours: await hours() });
  ok("\"Yes, another shift\" adds it", (await log({ confirmSame: true })).status < 300 && (await hours()) === 4, await hours());
  ok("another day, or other hours, isn't asked about", (await log({ date: dayOffset(-2) })).status < 300 && (await log({ hours: 3 })).status < 300);

  // FIX-89 (CI, 24 Dec: flows4 hung behind the question): a double click sends one entry twice. The first is saved right
  // after the second's first read, the moment that used to ask her about the entry she was logging.
  const DB = require("../../server/db/query"), real = DB.query, entryKey = "dbl-w1223-0001", day = dayOffset(-5);
  let landed = null;
  DB.query = async (sql, params = []) => {
    let n = 0; const rows = await q(sql.replace(/\?/g, () => "$" + ++n), params);
    if (!landed) landed = await log({ date: day, entryKey });
    return rows;
  };
  const file = require.resolve("../../server/volunteers/sameShift"); delete require.cache[file];
  const ask = await require(file).shiftQuestion(ORG, { id: P, name: "Marlow Tetherby" }, { date: day, hundredths: 200, opportunityId: null }, "entry:" + entryKey, {}).finally(() => { DB.query = real; delete require.cache[file]; });
  const again = await log({ date: day, entryKey });
  ok("a double click is never asked whether its own entry is another shift, and saves it once", landed && landed.status === 201 && ask === null && again.status === 200 && again.body.already === true
    && (await q(`SELECT 1 FROM volunteer_shifts WHERE org_id=$1 AND person_id=$2 AND LEFT(date::text,10)=$3`, [ORG, P, day])).length === 1, { landed: landed && landed.status, ask, again: again.status });
});
