// fleet: "Profile file names are plain text, not clickable, Delete is the only control."
// fixed by: HONEST-11 item 4
// inputs: a made-up person with a small PDF uploaded by a staff member on the Files tab (POST /donors/:id/materials), the tab's list (GET /donors/:id/materials), the file itself (GET /materials/:id/file) as staff, as the admin and as another org's admin, and a row that kept only a name
//
// The list leaves the bytes out, and the screen's View opened only bytes it had been handed, so an upload drew a name,
// a date and Delete. The name now opens the file from GET /materials/:id/file (fetched with the session), the list
// says which rows hold a copy (has_file), and a row with only a name says so. Red on main: no has_file, and the file
// route answers 404.
"use strict";
const bcrypt = require("bcryptjs");
const { ok, api, q, login, BASE } = require("../helpers");
const { run, freshOrg, person, PASSWORD } = require("./lib/org");

const ORG = "org_fleet_w1209pf01", OTHER = "org_fleet_w1209pf02";
const PDF = Buffer.from("%PDF-1.4\n% made-up file for the fleet\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n");
const raw = async (path, tok) => { const r = await fetch(BASE + path, { headers: { Authorization: "Bearer " + tok } }); return { status: r.status, type: r.headers.get("content-type"), disp: r.headers.get("content-disposition"), bytes: Buffer.from(await r.arrayBuffer()) }; };

run(async () => {
  const admin = await freshOrg(ORG, "Fleet Files Org");
  const other = await freshOrg(OTHER, "Fleet Other Files Org");
  const email = `staff-${ORG}@fleet.test`;
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Olu Officer','staff')`, ["u_staff_" + ORG, ORG, email, bcrypt.hashSync(PASSWORD, 4)]);
  const staff = await login(email, PASSWORD);
  const d = await person(admin, "Petra Papers");
  const up = await api("POST", `/donors/${d}/materials`, staff, { file_name: "Lantern proposal.pdf", file_type: "application/pdf", file_data: PDF.toString("base64"), notes: "" });
  ok("setup: the staff member uploads a PDF to the person's Files", up.status === 201 && !!up.body.id, up.body);
  await q(`INSERT INTO donor_materials (id,org_id,donor_id,file_name,file_type,notes,uploaded_by) VALUES ('mat_w1209pf_name',$1,$2,'Too big scan.pdf','application/pdf','','Fleet test')`, [ORG, d]);

  const list = (await api("GET", `/donors/${d}/materials`, staff)).body || [];
  const row = list.find(m => m.id === up.body.id) || {};
  const nameOnly = list.find(m => m.id === "mat_w1209pf_name") || {};
  ok("the list says the upload holds a copy to open", row.has_file === true, row);
  ok("and says the name-only row holds none", nameOnly.has_file === false, nameOnly);
  ok("the list still carries no bytes", list.every(m => m.file_data === undefined), list.map(m => Object.keys(m)));

  for (const [who, tok] of [["the staff member", staff], ["the admin", admin]]) {
    const f = await raw(`/materials/${up.body.id}/file`, tok);
    ok(`${who} opens the file: the same bytes, as a PDF attachment`, f.status === 200 && f.bytes.equals(PDF) && /application\/pdf/.test(f.type || "") && /attachment; filename="Lantern proposal.pdf"/.test(f.disp || ""), { status: f.status, type: f.type, disp: f.disp, len: f.bytes.length });
  }
  const theirs = await raw(`/materials/${up.body.id}/file`, other);
  ok("another org's admin cannot open it", theirs.status === 404, theirs.status);
  const none = await api("GET", `/materials/mat_w1209pf_name/file`, staff);
  ok("a name-only row says there is nothing to open", none.status === 404 && none.body.error === "no_copy" && /only this file's name/.test(none.body.sentence || ""), none.body);
});
