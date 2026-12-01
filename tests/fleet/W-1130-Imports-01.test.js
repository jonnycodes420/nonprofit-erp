// fleet: "The deposit question asks about 1 gift of the 0: -1 are not asked about."
// fixed by: TRUST-3
// inputs: A spreadsheet import whose gift's Gift ID Steward already holds at another amount, previewed (made-up data in the test's own org)
//
// The preview wrote the deposit question's count, then IMPORT-13 set aside the file's one gift (its Gift ID is a gift
// Steward already has, at another amount), and the line compared the stale count with what was left. Now the question
// is re-counted after the last step that holds gifts back, is not asked when no gift is left, and no line on the
// preview carries a negative number. The sentence reads right at 0, 1 and many.
"use strict";
const { ok, api, q } = require("../helpers");
const { freshOrg, person, give, run } = require("./lib/org");

const ORG = "org_fleet_w1130i01";

run(async () => {
  const tok = await freshOrg(ORG, "Fleet W-1130-Imports-01 (test)");
  const who = await person(tok, "Rosalind Thistlewood");
  const g = await give(tok, who, { amount: 250, date: "2026-03-14" });
  await q(`UPDATE gifts SET external_id = 'ST-001' WHERE id = $1 AND org_id = $2`, [g, ORG]);
  const preview = async rows => {
    const grid = [["First Name", "Last Name", "Email", "Gift ID", "Gift Amount", "Gift Date"], ...rows];
    const r = await api("POST", "/sheet-import/understand", tok, { fileName: "w1130i01.csv", sheets: [{ name: "Sheet1", grid }], answers: {} });
    return r.body || {};
  };
  const negative = u => (u.countLines || []).filter(l => /(^|[\s(:])-\d/.test(l.sentence));
  const dq = u => (u.questions || []).find(x => x.id === "giftsDeposited");

  // 0 left: the one gift is ST-001 at another amount, set aside by IMPORT-13.
  const zero = await preview([["Rosalind", "Thistlewood", "rosalind.thistlewood@fleet.invalid", "ST-001", "999", "2026-03-14"]]);
  ok("0 gifts left: the preview read the file", Array.isArray(zero.questions), Object.keys(zero));
  ok("0 gifts left: no line carries a negative count", negative(zero).length === 0, negative(zero));
  ok("0 gifts left: the deposit question is not asked", !dq(zero), dq(zero));

  // 1 left: one new gift beside the changed one.
  const one = await preview([
    ["Rosalind", "Thistlewood", "rosalind.thistlewood@fleet.invalid", "ST-001", "999", "2026-03-14"],
    ["Rosalind", "Thistlewood", "rosalind.thistlewood@fleet.invalid", "ST-002", "40", "2026-04-02"],
  ]);
  ok("1 gift left: no line carries a negative count", negative(one).length === 0, negative(one));
  ok("1 gift left: the question asks about that one gift, in the singular", dq(one) && dq(one).count === (one.gifts || []).length && dq(one).count === 1 && /^Was this gift/.test(dq(one).text), dq(one));

  // many: three new gifts beside the changed one.
  const many = await preview([
    ["Rosalind", "Thistlewood", "rosalind.thistlewood@fleet.invalid", "ST-001", "999", "2026-03-14"],
    ["Rosalind", "Thistlewood", "rosalind.thistlewood@fleet.invalid", "ST-003", "15", "2026-05-01"],
    ["Rosalind", "Thistlewood", "rosalind.thistlewood@fleet.invalid", "ST-004", "25", "2026-06-01"],
    ["Rosalind", "Thistlewood", "rosalind.thistlewood@fleet.invalid", "ST-005", "35", "2026-07-01"],
  ]);
  ok("many gifts left: no line carries a negative count", negative(many).length === 0, negative(many));
  ok("many gifts left: the question asks about the three gifts this import writes", dq(many) && dq(many).count === 3 && /these 3 gifts/.test(dq(many).text), dq(many));
  ok("many gifts left: no deposit line, since the question and the plan agree", !(many.countLines || []).some(l => l.kind === "deposit"), many.countLines);

  // The sentence itself, at each count (shared/sheetReadLines.js countLines).
  const L = await import("../../shared/sheetReadLines.js");
  const lines = (giftsN, asked) => L.countLines({ gifts: Array.from({ length: giftsN }, () => ({ kind: "gift", cents: 100 })), questions: [{ id: "giftsDeposited", count: asked }] })
    .filter(l => l.kind === "deposit").map(l => l.sentence);
  ok("asked about 1 of 0: the line never says -1", lines(0, 1).every(s => !/-\d/.test(s)), lines(0, 1));
  ok("asked about 1 of 2: one gift is not asked about", lines(2, 1)[0] === "The deposit question asks about 1 gift of the 2: 1 gift is not asked about", lines(2, 1));
  ok("asked about 1 of 4: three gifts are not asked about", lines(4, 1)[0] === "The deposit question asks about 1 gift of the 4: 3 gifts are not asked about", lines(4, 1));
});
