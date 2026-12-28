// fleet: "The 'No email' filter is really the do-not-email flag (0 matches) while 15 donors have no email address": rename it and add the real one. ·
//        "Pinned tab labels frozen at pin time ('All82' while Donors is 83) with no rename or refresh control": live counts.
// fixed by: HONEST-11
// inputs: three people (an address, no address, an address marked do-not-email); GET /donors/list-setup's fields; GET /donors with where={no_email_address yes} and {do_not_email yes}, admin and staff
//
// HONEST-11 item 5. The Donors list's Communication filter named "No email" was the do_not_email flag, so asking who
// has no address read 0. The flag is now "Do not email", and "No email address" is its own filter. Red on main: the
// label was "No email" and no_email_address was refused.
// Item 6: with "Show households together" on, the pinned tabs counted giving units (82) beside the Donors tab's people
// (83), and read their counts only after a save in this browser. The tabs now show the people count list-pins serves
// (the Donors tab's own) and read it again when the page comes back into view. Red on main: the tab drew unit counts.
"use strict";
const bcrypt = require("bcryptjs");
const { ok, api, q, BASE } = require("../helpers");
const { run, freshOrg, person, PASSWORD } = require("./lib/org");

const ORG = "org_fleet_w1209do";
run(async () => {
  const admin = await freshOrg(ORG, "Fleet No Email Org");
  const email = `staff-${ORG}@fleet.test`;
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Sol Staffer','staff')`, ["u_staff_" + ORG, ORG, email, bcrypt.hashSync(PASSWORD, 4)]);
  const staff = (await (await fetch(BASE + "/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password: PASSWORD }) })).json()).token;
  const has = await person(admin, "Hal Hasaddress");
  const none = await person(admin, "Noa Noaddress", { email: "" });
  await q(`UPDATE donors SET email = NULL WHERE id = $1 AND org_id = $2`, [none, ORG]);
  const flagged = await person(admin, "Dov Donotemail");
  await q(`UPDATE donors SET do_not_email = true WHERE id = $1 AND org_id = $2`, [flagged, ORG]);

  const setup = await api("GET", "/donors/list-setup", admin);
  const fields = (setup.body && setup.body.fields) || [];
  const f = k => fields.find(x => x.key === k);
  ok("the flag's filter says what it is: Do not email", f("do_not_email") && f("do_not_email").label === "Do not email", f("do_not_email"));
  ok("no filter is labelled 'No email' any more", !fields.some(x => x.label === "No email"));
  ok("No email address is a filter of its own", f("no_email_address") && f("no_email_address").label === "No email address", f("no_email_address"));

  const ids = async (tok, field) => {
    const where = JSON.stringify({ join: "and", conditions: [{ field, op: "yes" }] });
    const r = await api("GET", "/donors?limit=50&where=" + encodeURIComponent(where), tok);
    return { status: r.status, ids: ((r.body && (r.body.donors || r.body.rows)) || []).map(x => x.id) };
  };
  // Item 6: two of them share a household, so units (2) and people (3) differ.
  const hh = await api("POST", "/households", admin, { name: "The Has-Noa Household", memberIds: [has, none] });
  if (hh.status >= 300) await q(`INSERT INTO households (id, org_id, name, created_by, created_by_name) VALUES ('hh_w1209do', $1, 'The Has-Noa Household', 'system:test:fleet', 'Fleet test')`, [ORG])
    .then(() => q(`UPDATE donors SET household_id = 'hh_w1209do' WHERE id = ANY($1) AND org_id = $2`, [[has, none], ORG]));
  for (const [who, tok] of [["the admin", admin], ["a staff member", staff]]) {
    const pins = await api("GET", "/donors/list-pins", tok);
    const all = await api("GET", "/donors?limit=1&roleCounts=1", tok);
    ok(`${who}: the All tab's count is the people the list holds`, pins.status === 200 && Number(pins.body.counts.all) === Number(all.body.total), { pins: pins.body.counts, total: all.body.total });
  }
  const tabsSrc = require("fs").readFileSync(require("path").join(__dirname, "..", "..", "client/src/components/donors/listTabs.js"), "utf8");
  ok("the pinned tabs draw the served people count, never a units count of their own", !/unitCounts/.test(tabsSrc) && /count: served\[t\.key\] == null \? null : Number\(served\[t\.key\]\)/.test(tabsSrc));
  ok("the pinned tabs read their counts again when the page comes back into view", /visibilitychange/.test(tabsSrc) && /\[liveRev, reloadKey, seen, on\]/.test(tabsSrc));
  for (const [who, tok] of [["the admin", admin], ["a staff member", staff]]) {
    const n = await ids(tok, "no_email_address");
    ok(`${who}: No email address lists exactly the person with no address`, n.status === 200 && n.ids.length === 1 && n.ids[0] === none, n);
    const dne = await ids(tok, "do_not_email");
    ok(`${who}: Do not email lists exactly the flagged person`, dne.status === 200 && dne.ids.length === 1 && dne.ids[0] === flagged, dne);
  }
});
