// fleet: "'How much did Atkinson give?' silently merges two different Atkinson givers into $54,807 with no disambiguation."
// fixed by: ATLAS-12
// inputs: Atlas prompt "How much did Atkinsby give?" with two people of that surname on file, $150 and $100 (made-up data in the test's own org)
//
// GATE-1 backfill. Atlas asks which one before it answers ("Two people match: … Which one?"), offers each with their
// own lifetime and a Both choice, and adds nothing together until Both is chosen. Before ATLAS-12 it summed them.
"use strict";
const { ok } = require("../helpers");
const { dayOffset } = require("../clock");
const { askAtlas } = require("./lib/atlas");
const { freshOrg, person, give, run } = require("./lib/org");

run(async () => {
  const tok = await freshOrg("org_fleet_w1126a01", "Fleet W-1126-Atlas-01 (test)");
  const a = await person(tok, "Corwin Atkinsby"), b = await person(tok, "Delphine Atkinsby");
  await give(tok, a, { amount: 150, date: dayOffset(-40), paymentMethod: "check" });
  await give(tok, b, { amount: 100, date: dayOffset(-50), paymentMethod: "check" });
  const r = await askAtlas(tok, "How much did Atkinsby give?");
  const qn = (r.questions || [])[0] || {};
  ok("Atlas asks first, and answers nothing yet", r.status === "needs_answers" && !(r.lines || []).length, { status: r.status, lines: r.lines });
  ok("it names both people with their own giving: \"Two people match: … ($150) and … ($100). Which one?\"",
    /^Two people match: Corwin Atkinsby \(\$150\) and Delphine Atkinsby \(\$100\)\. Which one\?$/.test(qn.sentence || ""), qn.sentence);
  const ids = (qn.options || []).map(o => o.id);
  ok("the choices are each of them, and Both", ids.includes(a) && ids.includes(b) && ids.includes("__all"), ids);
  ok("no $250 sum is said anywhere before Both", !/\$250\b/.test(JSON.stringify(r)), r.spoke);
});
