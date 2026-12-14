// fleet: "Changing the donor label (donors to supporters) does not persist: the preset and typing both revert on reload, and even the
//        page's Save button, which shows 'Saved.' and survives an immediate reload, reverts after navigating to Donors and back. The
//        Donors page never showed 'supporters' anywhere."
// fixed by: HONEST-12
// inputs: a fresh org; Settings → Your words → "supporters" → Save (PUT /org/vocabulary); the reads Donors makes (GET /org, /me,
//         /donors, /donors/list-setup, /donors/list-pins); back to Your words (GET /org/vocabulary); a staff member's reads
//
// HONEST-12 item 1. The stored word held on the server through every read Donors makes (checked on staging: two
// PUTs a night, nothing else writes vocabulary_json). Three sentences were still true, and this pins all three:
//  1. the Donors page drew "Your donors." whatever the org's word (Donors.jsx never read it). The switch keeps "Donors":
//     it is the tab every count sentence names ("the Donors tab");
//  2. a preset pressed or a word typed and not saved went on reload or a rail link with no question (no dirty guard);
//  3. the shell's org, which Donors reads, carries the saved word after the save (GET /org's vocabulary_json).
// Planted defect: today's Donors.jsx ("Your" / "donors." hard-coded) or YourWords.jsx without useDirtyGuard is red here.
"use strict";
const fs = require("fs");
const path = require("path");
const bcrypt = require("bcryptjs");
const { ok, api, q, BASE } = require("../helpers");
const { run, freshOrg, person, PASSWORD } = require("./lib/org");

const ORG = "org_fleet_w1210se";
const SRC = f => fs.readFileSync(path.join(__dirname, "..", "..", f), "utf8");
run(async () => {
  const admin = await freshOrg(ORG, "Fleet Your Words Org");
  const email = `staff-${ORG}@fleet.test`;
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Sami Staffer','staff')`, ["u_staff_" + ORG, ORG, email, bcrypt.hashSync(PASSWORD, 4)]);
  const staff = (await (await fetch(BASE + "/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password: PASSWORD }) })).json()).token;
  await person(admin, "Wren Wordsworth");

  // Save, as the Save button sends it (every field of the form, the preset applied).
  const before = await api("GET", "/org/vocabulary", admin);
  const body = { ...before.body.vocabulary, giver_singular: "supporter", giver_plural: "supporters" };
  const put = await api("PUT", "/org/vocabulary", admin, body);
  ok("Save answers with the word it stored", put.status === 200 && put.body.vocabulary.giver_plural === "supporters", put.body);

  // Navigate to Donors: every read the page makes, then back to Your words, twice over.
  for (let round = 1; round <= 2; round++) {
    for (const p of ["/me", "/org", "/donors?limit=25&roleCounts=1", "/donors/list-setup", "/donors/list-pins"]) {
      const r = await api("GET", p, admin);
      ok(`round ${round}: Donors' read ${p} answers`, r.status === 200, r.status);
    }
    const back = await api("GET", "/org/vocabulary", admin);
    ok(`round ${round}: back on Your words, the word is still "supporters"`, back.body.vocabulary.giver_plural === "supporters" && back.body.vocabulary.giver_singular === "supporter", back.body.vocabulary);
  }
  const [row] = await q(`SELECT vocabulary_json FROM orgs WHERE id = $1`, [ORG]);
  ok("the org row holds it after the round trips", JSON.parse(row.vocabulary_json || "{}").giver_plural === "supporters", row);

  // The shell's org (what the Donors page reads its word from) carries it, for the admin and for staff.
  for (const [who, tok] of [["the admin", admin], ["a staff member", staff]]) {
    const org = await api("GET", "/org", tok);
    ok(`${who}: the org the app holds carries the saved word`, org.status === 200 && JSON.parse(org.body.vocabulary_json || "{}").giver_plural === "supporters", org.body && org.body.vocabulary_json);
  }
  const staffPut = await api("PUT", "/org/vocabulary", staff, { giver_plural: "partners" });
  ok("staff cannot change the org's words", staffPut.status === 403, staffPut.status);

  // The screens: Donors draws the org's word; Your words asks before an unsaved word is thrown away.
  const donors = SRC("client/src/components/Donors.jsx");
  ok("the Donors heading reads the org's word, not a fixed \"donors.\"", !/accent="donors\."/.test(donors) && /makeT\(data\?\.org\?\.vocabulary\)/.test(donors) && /accent=\{giverWords\.plural\+"\."\}/.test(donors));
  const dir = SRC("client/src/components/DonorDirectory.jsx");
  ok("the Donors list's empty states read the org's word", /No \$\{\(giverWords&&giverWords\.plural\)\|\|"donors"\} found/.test(dir) && /No \$\{\(giverWords&&giverWords\.plural\)\|\|"donors"\} yet\./.test(dir));
  const words = SRC("client/src/components/YourWords.jsx");
  ok("Your words registers its unsaved word with the leave guard (reload and rail links ask first)", /useDirtyGuard\(/.test(words) && /JSON\.stringify\(v\) !== JSON\.stringify\(held\)/.test(words));
  const V = await import(path.join(__dirname, "..", "..", "shared", "vocabulary.js"));
  const t = V.makeT(put.body.stored);
  ok("the word the page draws for this org is \"Supporters\"", V.capitalize(t("giver", 2)) === "Supporters", t("giver", 2));
});
