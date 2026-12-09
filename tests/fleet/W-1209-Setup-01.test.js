// fleet: "QuickBooks setup step 7 is still marked done while no connection exists and its page offers Connect QuickBooks."
// fixed by: HONEST-11 item 3
// inputs: an org with a Xero link and no QuickBooks link (made-up), Setup's steps (GET /onboarding/guided) and the QuickBooks step's page (GET /onboarding/setup/connections), then a QuickBooks link added
//
// Read on staging: the walk org holds a Xero link and no QuickBooks link. The step's done read "any books link is
// active", the step's page read "a QuickBooks link is active", so step 7 was done above a page offering Connect
// QuickBooks. Both now read one rule (server/onboard/booksLink.js). Red on main: step 7 done with only Xero.
"use strict";
const bcrypt = require("bcryptjs");
const { ok, api, q, login } = require("../helpers");
const { run, freshOrg, PASSWORD } = require("./lib/org");

const ORG = "org_fleet_w1209su01";
run(async () => {
  const tok = await freshOrg(ORG, "Fleet Books Setup Org");
  const email = `staff-${ORG}@fleet.test`;
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Olu Officer','staff')`, ["u_staff_" + ORG, ORG, email, bcrypt.hashSync(PASSWORD, 4)]);
  const staff = await login(email, PASSWORD);
  await q(`INSERT INTO bookkeeping_connections (id,org_id,vendor,status,mapping,created_by,created_by_name)
           VALUES ('bk_w1209su_xero',$1,'xero','active','{}'::jsonb,'system:test:fleet','Fleet test')`, [ORG]);

  for (const [who, t] of [["the admin", tok], ["a staff member", staff]]) {
    const g = await api("GET", "/onboarding/guided?page=1", t);
    const step = (g.body.steps || []).find(s => s.id === "quickbooks") || {};
    const page = await api("GET", "/onboarding/setup/connections", t);
    ok(`${who}: with only a Xero link, the QuickBooks step is not done`, g.status === 200 && step.n === 7 && step.done === false, { status: g.status, step });
    ok(`${who}: and its page has no QuickBooks link either (it offers Connect)`, page.status === 200 && !page.body.quickbooks.connected, page.body);
  }
  await q(`INSERT INTO bookkeeping_connections (id,org_id,vendor,status,realm_id,mapping,created_by,created_by_name)
           VALUES ('bk_w1209su_qbo',$1,'quickbooks','active','realm_w1209','{}'::jsonb,'system:test:fleet','Fleet test')`, [ORG]);
  const g2 = await api("GET", "/onboarding/guided?page=1", tok);
  const page2 = await api("GET", "/onboarding/setup/connections", tok);
  ok("with a QuickBooks link, the step is done and its page says connected: the same rule", ((g2.body.steps || []).find(s => s.id === "quickbooks") || {}).done === true && !!page2.body.quickbooks.connected, { steps: g2.body.steps, page: page2.body });
  await q(`UPDATE bookkeeping_connections SET status='disconnected' WHERE id='bk_w1209su_qbo'`);
  const g3 = await api("GET", "/onboarding/guided?page=1", tok);
  ok("a disconnected QuickBooks link leaves the step not done", ((g3.body.steps || []).find(s => s.id === "quickbooks") || {}).done === false, g3.body.steps);
});
