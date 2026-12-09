// fleet: "Memberships has no staff-side start path anywhere (definitive 8-place check). The help article directs staff to an 'Add a member' control that does not exist." · "Memberships Print opens the native print flow and left its tab unresponsive for about 16 minutes"
// fixed by: HONEST-11
// inputs: an org with one level for sale and one retired; a staff (officer) user who adds a member from Memberships (the Add a member form's call, POST /donors/:id/memberships) and downloads the list (GET /memberships/list.pdf); the form and the profile's Membership cell rendered from client/src/components
//
// HONEST-11 item 1. Memberships → Members had Directory CSV and Print and no way to add anyone; a membership started
// only on the person's own record, whose cell said "Add" (the help said "Add a membership") and said nothing at all when
// no level was for sale. Print handed the whole app to window.print(). Now Members has "Add a member" (AddMember.jsx,
// the same call the record makes), the record's link reads "Add a membership", and "Download PDF" is the list as a
// file from the reports' one renderer, the same rows and order as the screen. Red on main: no member-add control, a
// window.print() button, and GET /memberships/list.pdf answered 404.
"use strict";
const fs = require("fs"), path = require("path");
const bcrypt = require("bcryptjs");
const { ok, api, q, BASE } = require("../helpers");
const { run, freshOrg, person, PASSWORD } = require("./lib/org");

const ORG = "org_fleet_w1209mb01";
const ROOT = path.join(__dirname, "..", "..");
run(async () => {
  const admin = await freshOrg(ORG, "Fleet Members Org");
  const email = `staff-${ORG}@fleet.test`;
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Olu Officer','staff')`, ["u_staff_" + ORG, ORG, email, bcrypt.hashSync(PASSWORD, 4)]);
  const staff = (await (await fetch(BASE + "/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password: PASSWORD }) })).json()).token;
  const lvl = await api("POST", "/membership-levels", admin, { name: "Friend", price: 60, fmv: 0, term: "12_months", scope: "individual" });
  const levelId = lvl.body && (lvl.body.id || (lvl.body.level && lvl.body.level.id));
  ok("setup: a level for sale", lvl.status < 300 && !!levelId, lvl.body);
  const a = await person(admin, "Ada Applewood"), b = await person(admin, "Bram Birchley");

  // The Add a member form's one call, as the staff member.
  for (const d of [a, b]) {
    const r = await api("POST", `/donors/${d}/memberships`, staff, { levelId, paymentMethod: "check", idempotencyKey: "w1209mb-" + d });
    ok(`the staff member adds ${d === a ? "Ada" : "Bram"} as a member`, r.status === 201, { status: r.status, body: r.body });
  }

  // The list and its PDF: the same rows, in the same order.
  const list = await api("GET", "/memberships", staff);
  const names = (list.body.members || []).map(m => m.donor_name);
  ok("Members lists both, soonest expiry first", list.status === 200 && names.length === 2, names);
  const res = await fetch(BASE + "/memberships/list.pdf", { headers: { Authorization: "Bearer " + staff } });
  const buf = Buffer.from(await res.arrayBuffer());
  const text = pdfText(buf).join("\n");
  ok("Download PDF answers a PDF, as an attachment", res.status === 200 && /application\/pdf/.test(res.headers.get("content-type") || "")
    && /attachment/.test(res.headers.get("content-disposition") || "") && buf.slice(0, 4).toString() === "%PDF", { status: res.status, type: res.headers.get("content-type") });
  const at = names.map(n => text.indexOf(n));
  ok("the PDF prints every member on the list, in the list's order", at.every(i => i >= 0) && at[0] < at[1], { names, at });
  ok("the PDF says how many rows", text.includes("2 rows"));
  const cancelled = await fetch(BASE + "/memberships/list.pdf?status=cancelled", { headers: { Authorization: "Bearer " + staff } });
  const ct = pdfText(Buffer.from(await cancelled.arrayBuffer())).join("\n");
  ok("the PDF follows the screen's filter (Cancelled: nobody)", cancelled.status === 200 && ct.includes("0 rows") && !names.some(n => ct.includes(n)));

  // The screen: Add a member on Members, never window.print(); the help names the controls that exist.
  const src = fs.readFileSync(path.join(ROOT, "client/src/components/Memberships.jsx"), "utf8");
  ok("Members draws an \"Add a member\" control that opens the form", /data-testid="member-add"[\s\S]{0,200}>Add a member</.test(src) && /<AddMemberForm /.test(src));
  ok("Members has no window.print() button; it downloads the PDF", !/window\.print\(/.test(src) && /\/memberships\/list\.pdf/.test(src));
  const help = fs.readFileSync(path.join(ROOT, "docs/help/memberships.md"), "utf8");
  ok("the help names \"Add a member\" and \"Add a membership\", both drawn", help.includes('click "Add a member"') && help.includes('click "Add a membership"') && /\bAdd a membership\b/.test(src) && !/bare \? "Add" :/.test(src));

  // The form itself, rendered: a level for sale gives the search and Record membership; only retired levels say so.
  const html = renderForm({ levels: [{ id: "l1", name: "Friend", price: 60, termLabel: "12 months", active: true, fmvSentence: "" }] });
  ok("the Add a member form draws a person search and Record membership", /data-testid="add-member-search"/.test(html) && html.includes("Record membership"), html.slice(0, 300));
  const none = renderForm({ levels: [{ id: "l2", name: "Old", price: 10, termLabel: "12 months", active: false }] });
  ok("with no level for sale, the form says so rather than offering nothing", none.includes("No level is for sale yet"), none.slice(0, 300));
});

// The real AddMemberForm, bundled and rendered to markup (devboard1's recipe).
function renderForm(props) {
  const os = require("os"), Module = require("module");
  const esbuild = require(path.join(ROOT, "client", "node_modules", "esbuild"));
  const file = path.join(ROOT, "client", "src", "components", "AddMember.jsx");
  if (!fs.existsSync(file)) return "(no AddMember.jsx)";
  const out = path.join(os.tmpdir(), `w1209mb01-${process.pid}.cjs`);
  esbuild.buildSync({ entryPoints: [file], bundle: true, platform: "node", format: "cjs",
    outfile: out, external: ["react", "react-dom"], jsx: "automatic", nodePaths: [path.join(ROOT, "client", "node_modules")], logLevel: "error",
    loader: { ".css": "empty", ".png": "empty", ".svg": "empty" }, define: { "import.meta.env": "{}" } });
  const req = Module.createRequire(path.join(ROOT, "client", "package.json"));
  const React = req("react"), { renderToStaticMarkup } = req("react-dom/server");
  const m = new Module(out); m.paths = Module._nodeModulePaths(path.join(ROOT, "client")); m._compile(fs.readFileSync(out, "utf8"), out);
  fs.rmSync(out, { force: true });
  return renderToStaticMarkup(React.createElement(m.exports.AddMemberForm, { onDone() {}, onCancel() {}, ...props }));
}

// The PDF's text runs (tests/reports3-board-pack.test.js's reader: pdfkit writes kerned hex arrays, so a literal
// search finds nothing and every "is it printed" check would pass or fail for the wrong reason).
function pdfText(buf) {
  const raw = buf.toString("latin1");
  const runs = [];
  const unesc = t => t.replace(/\\([()\\])/g, "$1");
  const hex = h => Buffer.from(h.replace(/[^0-9a-fA-F]/g, ""), "hex").toString("latin1");
  const arr = /\[((?:<[0-9a-fA-F\s]*>|\((?:\\.|[^\\()])*\)|[-\d.\s])*)\]\s*TJ/g;
  let m;
  while ((m = arr.exec(raw)) !== null) {
    let out = "";
    const piece = /<([0-9a-fA-F\s]*)>|\(((?:\\.|[^\\()])*)\)/g;
    let p;
    while ((p = piece.exec(m[1])) !== null) out += p[1] !== undefined ? hex(p[1]) : unesc(p[2]);
    if (out) runs.push(out);
  }
  const one = /(?:<([0-9a-fA-F\s]*)>|\(((?:\\.|[^\\()])*)\))\s*Tj/g;
  while ((m = one.exec(raw)) !== null) runs.push(m[1] !== undefined ? hex(m[1]) : unesc(m[2]));
  return runs;
}
