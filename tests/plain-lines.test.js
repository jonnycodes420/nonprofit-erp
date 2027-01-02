// tests/plain-lines.test.js · FIX-287, FIX-324, FIX-320. SCREENS SAY WHAT IS SO.
//
// One guard for a batch of small untrue or unhelpful lines on email, donor data and public pages. No server: it reads the
// shared rules and the few source lines that decide what a person is told. The limit wording is atlas-agent-ground §10 and
// the live giving page's word is giveedit1-pages. Red on main: every check.
"use strict";
const fs = require("fs");
const path = require("path");
const ROOT = path.join(__dirname, "..");
const read = f => fs.readFileSync(path.join(ROOT, f), "utf8");
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log("  ok  " + m); } else { fail++; console.log("FAIL  " + m); } };

(async () => {
  const P = await import("../shared/planShape.js"), A = await import("../shared/agentShape.js");
  for (const f of ["client/src/components/Communications.jsx", "client/src/components/communications/whoGetsIt.js", "client/src/components/communications/SendingPanel.jsx", "client/src/components/communications/useApprove.js"])
    ok(!/\b(?:window\.)?alert\(/.test(read(f)), `FIX-287: ${path.basename(f)} never uses the browser's own box`);
  ok(/finished, its 1 step\./.test(P.planSentence({ total: 1, done: 1, skipped: 0 }, "A plan")), "FIX-324: one step is said as one step");
  ok(/of 1 step$/.test(A.runProgress([]).word), "FIX-324: a one-step run says step");
  ok(!/total - live\.length/.test(read("server/insights/weekFive.js")), "FIX-324: Home counts people with a next move, not moves");
  ok(/blankWords/.test(read("server/figures/engine.js")) && /blankWords \|\| "None yet"/.test(read("client/src/components/Figure.jsx")), "FIX-324: a rate with too few people says what is counted, not None yet");
  ok(/Not two years to compare yet/.test(read("client/src/components/Reports.jsx")), "FIX-324: retention with one year says so");
  ok(/forQ === /.test(read("client/src/components/settings/TrashList.jsx")), "FIX-324: the Trash says it is searching before it says nobody");
  ok(/notActiveSentence/.test(read("server/outreach/journeys.js")), "FIX-324: a journey that is off says so before offering to add people");
  ok(/NOT \(kind='answer' AND state='done' AND undoable IS NOT TRUE\)/.test(read("routes/atlas.js")), "FIX-324: answers don't fill the recent activity list");
  const look = read("client/src/pages/looks/VolunteerLook.jsx");
  ok(/askedAnswers/.test(look) && /volunteer-look-availability/.test(look), "FIX-320: every volunteer look asks the organization's own questions");
  ok(!/goalbar", heading: "Members today", target: 100/.test(read("server/memberships/membershipPage.js")), "FIX-320: a membership page has no goal nobody typed");
  ok(/LiberationSans-Regular\.ttf/.test(read("client/src/pages/LostAndFound.jsx")) && fs.existsSync(path.join(ROOT, "client/public/fonts/LiberationSans-Regular.ttf")), "FIX-320: the Lost and Found PDF can draw a name like Łukasz");
  console.log(`\nplain-lines: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
