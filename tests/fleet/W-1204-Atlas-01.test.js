// fleet: "Overdue tasks: Atlas 109 against the Dashboard's 75 in the walk org ... and 43 against 35 in Harborlight ... including when asked as the officer, whose own count is 5."
// fixed by: ATLAS-16
// inputs: four overdue tasks (two the admin's, one nobody's, one the officer's) and one on a deleted person; "How many tasks are overdue?", "How many tasks are overdue for me?", "how many of my tasks are overdue", "Overdue tasks?" as the admin and as the officer (made-up data in the test's own org)
//
// Wordings past screenCount's first shapes went on to POST /ask, whose plan counted tasks its own way (a deleted
// person's task, nobody's task for a staff member). Every wording is now the Tasks page's own count, as the asker.
"use strict";
const bcrypt = require("bcryptjs");
const { ok, api, q, login, BASE } = require("../helpers");
const { dayOffset, civilDay } = require("../clock");
const { askAtlas } = require("./lib/atlas");
const { freshOrg, person, give, run, PASSWORD } = require("./lib/org");
const FY7 = `UPDATE orgs SET vocabulary_json = '{"fiscal_year_start_month":7}', created_at = NOW() - INTERVAL '3 years' WHERE id = $1`;
const said = r => (r.lines || []).map(l => String(l.line || ""));
const nIn = (s, re) => { const m = re.exec(String(s || "")); return m ? Number(m[1].replace(/,/g, "")) : null; };

run(async () => {
  const ORG = "org_fleet_w1204a01";
  const tok = await freshOrg(ORG, "Fleet W-1204-Atlas-01 (test)", { sql: FY7 });
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ('u_fl1204a01_off',$1,'fl1204a01-officer@fleet.test',$2,'Odile Fleetmoor','staff')`, [ORG, bcrypt.hashSync(PASSWORD, 4)]);
  const off = await login("fl1204a01-officer@fleet.test", PASSWORD);
  const gone = await person(tok, "Gideon Vanishwell");
  const task = async (title, d, extra = {}) => { const r = await api("POST", "/tasks", tok, { title, due: dayOffset(d), type: "call", ...extra }); return r.body.id || (r.body.task || {}).id; };
  await task("Call one", -5); await task("Call two", -3);
  const nobody = await task("Board note", -2); await q(`UPDATE tasks SET assigned_to=NULL, assigned_to_name=NULL WHERE id=$1 AND org_id=$2`, [nobody, ORG]);
  await task("Visit", -4, { assignedTo: "u_fl1204a01_off" });
  await task("Call Gideon", -6, { donorId: gone });
  await api("DELETE", `/donors/${gone}`, tok);
  for (const [who, t] of [["the admin", tok], ["the officer", off]]) {
    const want = (await api("GET", "/tasks/counts?scope=mine", t)).body.overdue;
    const bad = [];
    for (const w of ["How many tasks are overdue?", "How many tasks are overdue for me?", "how many of my tasks are overdue", "Overdue tasks?"]) {
      const l = said(await askAtlas(t, w))[0] || "";
      if (nIn(l, /^([\d,]+) tasks? (?:is|are) overdue/) !== want) bad.push(`${w}: ${l}`);
      if (t === off && !/your own, the Mine count on the Tasks page/.test(l)) bad.push(`${w}: not said as hers: ${l}`);
    }
    ok(`as ${who}, every wording is the Tasks page's Mine count (${want})`, bad.length === 0 && want === (t === off ? 1 : 3), bad);
  }
});
