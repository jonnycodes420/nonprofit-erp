// fleet: "The orphaned mailing draft ... has no delete path."
// fixed by: HONEST-10
// inputs: a staff (officer) user who starts a mailing draft from a report (POST /report-people/mailing, LYBUNT), lets its Undo pass, then deletes the draft from Email (DELETE /campaigns/:id) and takes the delete back (POST /deleted-records/:id/restore); a campaign past draft stays admin-only
//
// HONEST-10 item 6. Anyone who can write can start a mailing draft from a report, but only an admin could delete a
// campaign, so once the toast's Undo was gone a staff member's own draft had no way out of Email. A draft is now deleted
// by anyone who can write, into the trash with Undo; a campaign past its draft stays an admin's. Red on main: the staff
// member's DELETE answered 403.
"use strict";
const bcrypt = require("bcryptjs");
const { ok, api, q, BASE } = require("../helpers");
const orgTime = require("../../shared/numbers/orgTime");
const { run, freshOrg, person, PASSWORD } = require("./lib/org");

const ORG = "org_fleet_w1208em";
run(async () => {
  const admin = await freshOrg(ORG, "Fleet Mailing Draft Org");
  const email = `staff-${ORG}@fleet.test`;
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Olu Officer','staff')`, ["u_staff_" + ORG, ORG, email, bcrypt.hashSync(PASSWORD, 4)]);
  const login = await (await fetch(BASE + "/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password: PASSWORD }) })).json();
  const staff = login.token;
  // last fiscal year (it starts in July when an org never says), whatever today is
  const lastFy = orgTime.addDays(orgTime.orgFiscalYearStart({ timezone: "America/New_York" }), -90);
  const d = await person(admin, "Lena Lastyear");
  await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,created_by,created_by_name) VALUES ('g_w1208em',$1,$2,50,$3,'cash','system:test:fleet','Fleet test')`, [ORG, d, lastFy]);

  const made = await api("POST", "/report-people/mailing", staff, { spec: { kind: "tab", key: "lybunt", label: "LYBUNT" } });
  ok("setup: the staff member starts a mailing draft from LYBUNT", made.status === 201 && !!made.body.campaignId, made.body);
  const id = made.body.campaignId;

  const del = await api("DELETE", `/campaigns/${id}`, staff);
  ok("the staff member can delete their own mailing draft from Email", del.status === 200 && !!del.body.undoId, { status: del.status, body: del.body });
  const [gone] = await q(`SELECT id FROM campaigns WHERE id=$1 AND org_id=$2`, [id, ORG]);
  ok("the draft is gone from Email", !gone);
  const back = del.body.undoId ? await api("POST", `/deleted-records/${del.body.undoId}/restore`, staff) : { status: 0 };
  const [again] = await q(`SELECT status FROM campaigns WHERE id=$1 AND org_id=$2`, [id, ORG]);
  ok("Undo brings it back, still a draft", back.status < 300 && again && again.status === "draft", { status: back.status, again });

  await q(`UPDATE campaigns SET status='sent', sent_at=NOW() WHERE id=$1 AND org_id=$2`, [id, ORG]);
  const sentDel = await api("DELETE", `/campaigns/${id}`, staff);
  ok("a campaign past its draft stays an admin's to delete", sentDel.status === 403 && sentDel.body.error === "admin_only", { status: sentDel.status, body: sentDel.body });
  const adminDel = await api("DELETE", `/campaigns/${id}`, admin);
  ok("and the admin still can", adminDel.status === 200, adminDel.status);
});
