// fleet: "An event with end before start (created, displayed 'Dec 6, 2026 to Dec 1, 2026'); a task due Jan 1, 1900 (counted overdue); a grant with a negative ask ('$-10,000 requested across 1 open grant'); a volunteer with an invalid email."
// fixed by: SAFE-5
// inputs: POST /events (Dec 6 to Dec 1), POST /tasks (due 1900-01-01), POST /grants (amount -10000), POST /volunteer-hub/people (email not-an-email)
//
// The server took all four (201). Each now answers 400 with one plain sentence from shared/formChecks.js, the same
// sentence the form shows at Save. Red on main: four 201s.
"use strict";
const { api, ok } = require("../helpers");
const { freshOrg, run } = require("./lib/org");

const ORG = "org_fleet_w1206f1";
run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1206-Forms-01 (test)");
  const ev = await api("POST", "/events", tok, { name: "Backwards Night", eventType: "gala", date: "2026-12-06", endDate: "2026-12-01" });
  const tk = await api("POST", "/tasks", tok, { title: "Ancient errand", due: "1900-01-01" });
  const gr = await api("POST", "/grants", tok, { funder: "Minus Foundation", amount: -10000, status: "drafting" });
  const vo = await api("POST", "/volunteer-hub/people", tok, { firstName: "Bad", lastName: "Address", email: "not-an-email" });
  const said = r => r.status === 400 && /^[A-Z"].*\.$/.test(r.body.error || "") && r.body.code === "impossible_input";
  ok("an event ending before it starts is refused in one sentence", said(ev), ev.body);
  ok("a task due Jan 1, 1900 is refused in one sentence", said(tk), tk.body);
  ok("a grant with a negative ask is refused in one sentence", said(gr), gr.body);
  ok("a volunteer with an invalid email is refused in one sentence", said(vo), vo.body);
});
