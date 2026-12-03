// fleet: "'What should I do today?' refused as a category (task/action advice), twice."
// fixed by: ATLAS-15
// inputs: Atlas prompt and Home's Ask box chip: "What should I do today?" (made-up people and an overdue task in the test's own org)
//
// Read in code now (server/atlas/todayAsk.js): This week's five, then the Thread's Today, each a name with a reason
// and a step, each opening the person. Nothing is written.
"use strict";
const { ok, api, q } = require("../helpers");
const { freshOrg, person, run } = require("./lib/org");
const { askAtlas } = require("./lib/atlas");

const ORG = "org_fleet_w1203a02";

run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1203-Atlas-02 (test)");
  const id = await person(tok, "Wilhelmina Gaunt");
  const d = new Date(); d.setUTCDate(d.getUTCDate() - 2);
  await api("POST", "/tasks", tok, { title: "Call Wilhelmina about the visit", due: d.toISOString().slice(0, 10), donorId: id, type: "call" });
  const w0 = (await q(`SELECT (SELECT COUNT(*) FROM tasks WHERE org_id=$1)+(SELECT COUNT(*) FROM gifts WHERE org_id=$1) n`, [ORG]))[0].n;
  const r = await askAtlas(tok, "What should I do today?");
  const l = (r.lines || [])[0] || {};
  const ppl = (l.answer && l.answer.people) || [];
  ok("answered, never refused", l.kind === "answer" && !/can't answer|can't read/.test(l.line || "") && ppl.length >= 1, l);
  ok("a name, a reason and a step, opening the person", ppl.some(p => p.donorId === id && /\. .+\./.test(p.reason || "")), ppl);
  const home = (await api("POST", "/ask", tok, { text: "What should I do today?" })).body || {};
  ok("Home's Ask box answers it too (it said \"Steward can't answer \\\"should\\\" yet\")", home.answered === true && !home.refused && (home.who || []).some(w => w.donorId === id), home);
  ok("nothing written", (await q(`SELECT (SELECT COUNT(*) FROM tasks WHERE org_id=$1)+(SELECT COUNT(*) FROM gifts WHERE org_id=$1) n`, [ORG]))[0].n === w0, null);
});
