// fleet: "'How many tasks are overdue?' answered 108 against the Tasks page's 75, five sightings ... Atlas prints its filter ('not done, due date before December 3, 2026') so the user cannot see the disagreement."
// fixed by: ATLAS-15
// inputs: Atlas prompt: "How many tasks are overdue?" (made-up tasks in the test's own org: hers, a teammate's, a deleted person's, a done one)
//
// Atlas counted tasks with a filter of its own (any owner, deleted people's tasks). Now it reads GET /tasks/counts,
// the Tasks page's own function, and ends with "Same as the Tasks page: N overdue."
"use strict";
const { ok, api, q } = require("../helpers");
const { freshOrg, person, run } = require("./lib/org");
const { askAtlas } = require("./lib/atlas");

const ORG = "org_fleet_w1202a01";
const day = n => { const d = new Date(); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1202-Atlas-01 (test)");
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ('u_w1202a01_mate',$1,'mate@w1202a01.test','x','Tamsin Mate','staff')`, [ORG]);
  const a = await person(tok, "Rosalind Overby"), b = await person(tok, "Gone Petherick");
  for (const [title, due, donorId, assignedTo] of [["Call Rosalind", day(-3), a], ["Write to Rosalind", day(-1), a], ["Tamsin's call", day(-2), a, "u_w1202a01_mate"], ["Call Gone", day(-4), b]])
    await api("POST", "/tasks", tok, { title, due, donorId, type: "call", ...(assignedTo ? { assignedTo } : {}) });
  await api("DELETE", `/donors/${b}`, tok);
  const page = (await api("GET", "/tasks/counts?scope=mine", tok)).body || {};
  const r = await askAtlas(tok, "How many tasks are overdue?");
  const line = ((r.lines || [])[0] || {}).line || "";
  ok(`Atlas says the Tasks page's ${page.overdue} overdue, and names the page`, page.overdue === 2 && /^2 tasks are overdue/.test(line) && /Same as the Tasks page: 2 overdue\./.test(line), { page, line });
});
