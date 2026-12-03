// fleet: "the receipt PDF ... says People added 0 and People already here 0, and its check page reports 'Steward 0' ... '$1,500.00 of the difference is not explained by any row. Something is off.'" for an import whose people came back from Trash.
// fixed by: SAFE-2
// inputs: import a 3-row CSV of new people ($1,500.00), Undo it, import the same file again (its people come back from the trash) (made-up people)
//
// The receipt counts restored people on their own line (peopleFromTrash) and the check page reads the run's own
// people and gifts. tests/real-shaped.test.js §S6 reads the PDF's text as well.
"use strict";
const { ok, api } = require("../helpers");
const { freshOrg, run } = require("./lib/org");

async function importJob(tok, body) {
  const r = await api("POST", "/sheet-import/commit", tok, { ...body, background: true });
  for (let i = 0; i < 600 && r.body && r.body.importId; i++) {
    const j = await api("GET", `/sheet-import/jobs/${encodeURIComponent(r.body.importId)}`, tok);
    if (j.status === 200 && j.body.status !== "running") return r.body.importId;
    await new Promise(res => setTimeout(res, 200));
  }
  return r.body && r.body.importId;
}
run(async () => {
  const tok = await freshOrg("org_fleet_w1203i06", "Brindle Lane Shelter (fleet test)");
  const grid = [["Name", "Email", "Date", "Amount"], ["Odile Fairweather", "of@w1203i06.example.org", "2026-05-01", "$500.00"],
    ["Caspian Holloway", "ch@w1203i06.example.org", "2026-06-01", "$600.00"], ["Wren Abernethy", "wa@w1203i06.example.org", "2026-07-01", "$400.00"]];
  const body = { fileName: "brindle.csv", sheets: [{ name: "Sheet1", grid }] };
  const first = await importJob(tok, body);
  await api("POST", `/imports/${first}/reverse`, tok);
  const again = await importJob(tok, body);
  const rc = (await api("GET", `/imports/${again}`, tok)).body.import || {};
  ok("the receipt counts the three as brought back from the trash, not 0 and 0", rc.peopleFromTrash === 3 && rc.donorsCreated === 0 && rc.peopleHere === 0, rc);
  const vf = (await api("GET", `/imports/${again}/verify`, tok)).body || {};
  ok("the check page reads People 3, Gifts 3, $1,500.00 and agrees", (vf.lines || []).length && (vf.lines || []).every(l => l.matches), vf.lines);
  ok("…never \"not explained by any row\"", vf.money && !/not explained by any row/.test(vf.money.sentence || ""), vf.money && vf.money.sentence);
});
