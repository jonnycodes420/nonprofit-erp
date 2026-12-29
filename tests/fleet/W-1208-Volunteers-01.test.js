// fleet: "'Erased person' still appears in the volunteer ask list and the Hours report (3 hours)."
// fixed by: HONEST-10
// inputs: two volunteers with shifts and no gifts, one then erased through POST /donors/:id/erase; "Which volunteers should we ask to give?" (POST /why/ask key volunteers) and the Hours report (GET /volunteer-hub/report, its rows and its funder export)
//
// HONEST-10 item 4. Read on staging by SELECT: the walk org's two erased volunteers are erased (erased_at) and not
// deleted (deleted_at is empty), and the ask list and the Hours report left out only deleted people. An erased person
// now leaves every list; the hours they gave stay in the total, as one line "From people since erased" with no name,
// no email and no record to open. Red on main: the ask list named the erased record, and By person listed it.
"use strict";
const { ok, api, q, civilPlusDays } = require("../helpers");
const { run, freshOrg, person } = require("./lib/org");

const ORG = "org_fleet_w1208vol";
run(async () => {
  const tok = await freshOrg(ORG, "Fleet Erased Volunteer Org");
  const kept = await person(tok, "Vera Volunteer");
  const gone = await person(tok, "Ezra Erased");
  for (const d of [kept, gone]) await q(`UPDATE donors SET person_types = '["volunteer"]'::jsonb WHERE id = $1 AND org_id = $2`, [d, ORG]);
  await q(`INSERT INTO volunteer_shifts (id,org_id,person_id,date,hours,role,created_by,created_by_name) VALUES
           ('vs_w1208_k',$1,$2,$4,2,'usher','system:test:fleet','Fleet test'), ('vs_w1208_g',$1,$3,$4,3,'usher','system:test:fleet','Fleet test')`,
    [ORG, kept, gone, civilPlusDays(-3)]);
  const er = await api("POST", `/donors/${gone}/erase`, tok, { confirm: "ERASE" });
  ok("setup: the second volunteer is erased", er.status === 200, er.body);

  const ask = await api("POST", "/why/ask", tok, { key: "volunteers" });
  const said = JSON.stringify(ask.body || {});
  ok("the ask list names the volunteer on file", said.includes(kept), (ask.body || {}).sentence);
  ok("the ask list leaves the erased record out", !said.includes(gone) && !/Erased person|Former donor \(erased\)/.test(said), (ask.body || {}).sentence);

  const yr = civilPlusDays(-3).slice(0, 4);   // the shifts' own year, so January 1 to 3 has them too
  const rep = await api("GET", `/volunteer-hub/report?from=${yr}-01-01&to=${civilPlusDays(0)}`, tok);
  const r = rep.body || {};
  const names = (r.byPerson || []).map(p => p.name);
  ok("By person lists the volunteer on file and one line for the erased hours, never the erased record",
    JSON.stringify(names) === JSON.stringify(["From people since erased", "Vera Volunteer"]) && !(r.byPerson || []).some(p => p.personId === gone), r.byPerson);
  ok("the erased hours stay in the total: 5 hours, and the sentence says where 3 came from",
    r.totalHours === 5 && r.people === 1 && /^5 hours between \d{4}-01-01 and [\d-]+: 2 from 1 person and 3 from people since erased\.$/.test(r.sentence || ""), { total: r.totalHours, people: r.people, sentence: r.sentence });
  const line = (r.byPerson || []).find(p => p.erased);
  const rows = line ? await api("GET", `/volunteer-hub/report/rows?rows=${encodeURIComponent(line.rows)}&from=${yr}-01-01&to=${civilPlusDays(0)}`, tok) : { body: {} };
  ok("its rows open with no person to link to", (rows.body.rows || []).length === 1 && rows.body.rows[0].person_id === "erased" && rows.body.totalHours === 3, rows.body);
});
