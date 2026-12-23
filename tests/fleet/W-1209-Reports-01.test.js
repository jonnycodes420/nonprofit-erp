// fleet: "The saved-report PDF button does nothing visible."
// fixed by: HONEST-11 item 4
// inputs: a made-up org with one gift; a saved report made by the admin; its PDF and CSV fetched with the session as
// the admin and as a staff member; the saved report's screen (ReportBuilder.jsx) read as source
//
// The server makes the file; the screen fetched it quietly and clicked a detached link, so nothing on the page
// changed while the PDF was made or after it came (and a browser that drops a detached click showed nothing at all).
// The buttons now go through the one download (lib/downloadFile.js) in reports/ReportFiles.jsx, which says
// "Making the PDF…" and then names the file with an Open link, or says why it was not made. Red on main: the screen
// still has its own silent download() and no ReportFiles. REPORTS-8 moved the buttons into ReportHead (ReportAnswer.jsx).
"use strict";
const fs = require("fs");
const path = require("path");
const bcrypt = require("bcryptjs");
const { ok, api, q, login, BASE } = require("../helpers");
const { run, freshOrg, person, give, PASSWORD } = require("./lib/org");

const ORG = "org_fleet_w1209rp01";
const ROOT = path.join(__dirname, "..", "..");
const raw = async (p, tok) => { const r = await fetch(BASE + p, { headers: { Authorization: "Bearer " + tok } }); return { status: r.status, type: r.headers.get("content-type") || "", bytes: Buffer.from(await r.arrayBuffer()) }; };

run(async () => {
  const admin = await freshOrg(ORG, "Fleet Reports Org");
  const email = `staff-${ORG}@fleet.test`;
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Sol Staff','staff')`, ["u_staff_" + ORG, ORG, email, bcrypt.hashSync(PASSWORD, 4)]);
  const staff = await login(email, PASSWORD);
  const d = await person(admin, "Greta Givewell");
  await give(admin, d, { amount: 40, date: "2026-11-02" });
  const made = await api("POST", "/saved-reports", admin, { name: "Fleet gifts", definition: { entity: "gifts", columns: ["donor", "amount", "date"] } });
  ok("setup: a saved report is made", made.status < 300 && !!made.body.id, made.body);

  const mine = await api("POST", "/saved-reports", staff, { name: "Fleet gifts, mine", definition: { entity: "gifts", columns: ["donor", "amount", "date"] } });
  ok("setup: the staff member saves one of her own", mine.status < 300 && !!mine.body.id, mine.body);
  for (const [who, tok, id] of [["the admin", admin, made.body.id], ["the staff member", staff, mine.body.id]]) {
    const pdf = await raw(`/saved-reports/${id}/pdf`, tok);
    ok(`${who} gets a real PDF back`, pdf.status === 200 && /application\/pdf/.test(pdf.type) && pdf.bytes.slice(0, 5).toString() === "%PDF-", { status: pdf.status, type: pdf.type, len: pdf.bytes.length });
    const csv = await raw(`/saved-reports/${id}/csv`, tok);
    ok(`${who} gets the CSV with the gift in it`, csv.status === 200 && /Greta Givewell/.test(csv.bytes.toString()), csv.status);
  }

  const screen = fs.readFileSync(path.join(ROOT, "client/src/components/ReportBuilder.jsx"), "utf8");
  // REPORTS-8: the saved report's buttons are its head's (ReportHead, in reports/ReportAnswer.jsx): Print, Download and
  // CSV, every one through the one download (lib/downloadFile.js), never a quiet fetch and a detached link of its own.
  const files = fs.readFileSync(path.join(ROOT, "client/src/components/reports/ReportAnswer.jsx"), "utf8");
  const head = files.slice(files.indexOf("export function ReportHead"), files.indexOf("// The sentence: words"));
  ok("the saved report's buttons are the one download, not a silent fetch of their own",
    /<ReportHead\b[^>]*\bid=\{id\}/.test(screen) && !/async function download\(/.test(screen) && !/createElement\(["']a["']\)/.test(screen)
      && /downloadFile\(`\/saved-reports\/\$\{encodeURIComponent\(id\)\}\/csv/.test(screen)
      && /await downloadFile\(/.test(head) && !/createElement\(["']a["']\)|apiFetch\(/.test(head), null);
  ok("the button says it is making the file, and the screen says what happened",
    /busy === "pdf" \? "Making the PDF…"/.test(head) && /\{ say: setSaid \}/.test(head) && /data-testid="report-file-said"/.test(head) && /said\.sentence/.test(head), null);
});
