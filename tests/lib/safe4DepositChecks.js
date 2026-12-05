// tests/lib/safe4DepositChecks.js · SAFE-4 item 4, run by tests/real-shaped.test.js (§S4).
// THE DEPOSIT SHEET CATCHES A GIFT ALREADY ON FILE THE WAY THE IMPORTER DOES.
//
// A gift file brings in two organisations and their gifts of Nov 25 ("Wrenfield Boatworks, Inc." $1,000 and
// "The Harlow Family Foundation" $500, both by name only). Then a deposit sheet for Nov 25 carries the two fleet
// shapes: the same donor, amount and date typed again, and the names typed without ", Inc." and "The". Each line
// is "Already on file", nobody new is offered, and recording the slip writes only the new $250, so every surface
// (the truth check) still agrees, and the gift count is the file's 2 + 1.
//
// RED ON MAIN (the planted defect is today's behaviour): both lines parse as "New donor" with brand-new gifts,
// the slip writes $1,750, two duplicate people and two duplicate gifts.
"use strict";

async function safe4Deposit({ ok, api, q, freshOrg, importJob, surfaces }) {
  console.log("\n§S4 the deposit sheet catches a gift already on file");
  const ORG = "org_s4deposit";
  const tok = await freshOrg(ORG, "SAFE-4 deposit (test)");
  const grid = [["Name", "Date", "Amount"],
    ["Wrenfield Boatworks, Inc.", "2026-11-25", "$1,000.00"],
    ["The Harlow Family Foundation", "2026-11-25", "$500.00"]];
  const imp = await importJob(tok, { fileName: "nov.csv", sheets: [{ name: "Sheet1", grid }] });
  const people = async () => (await q(`SELECT COUNT(*)::int AS n FROM donors WHERE org_id=$1 AND deleted_at IS NULL`, [ORG]))[0].n;
  const gifts = async () => (await q(`SELECT COUNT(*)::int AS n, COALESCE(SUM(amount),0)::text AS s FROM gifts WHERE org_id=$1`, [ORG]))[0];
  ok("§S4 the gift file is in: two organisations, two gifts", imp.end && imp.end.status === "done" && (await people()) === 2 && (await gifts()).n === 2, imp.end);
  await surfaces(ORG, { step: "§S4 after the gift file", importId: imp.importId, token: tok });

  const paste = "Wrenfield Boatworks\t1000\nHarlow Family Foundation\t500\nWrenfield Boatworks\t250";
  const plan = (await api("POST", "/deposits/plan", tok, { paste, depositDate: "2026-11-25", slipTotal: "1750" })).body || {};
  const L = n => (plan.lines || []).find(l => l.line === n) || {};
  ok("§S4 the same donor, amount and date is 'Already on file', in the fleet's words",
    L(1).state === "on_file" && L(1).needs === "Already on file: $1,000 from Wrenfield Boatworks, Inc., Nov 25"
    && L(2).state === "on_file" && L(2).needs === "Already on file: $500 from The Harlow Family Foundation, Nov 25", [L(1), L(2)]);
  ok("§S4 …and no line offers a new person for a name on file", (plan.lines || []).every(l => l.state !== "placed_new_donor" && !l.newDonor), plan.lines);
  // The new $250 asks which fund (this org chose no default); she answers, as on the screen.
  const fundId = ((L(3).funds || [])[0] || {}).id;
  ok("§S4 …the one new line is on the existing person, asking only its fund", L(3).state === "needs_you" && L(3).donorId && !!fundId, L(3));
  const c = await api("POST", "/deposits/commit", tok, { paste, depositDate: "2026-11-25", slipTotal: "1750", resolutions: { 3: { fundId } } });
  const g = await gifts();
  ok("§S4 recording the slip writes only the new $250: three gifts, $1,750, two people",
    c.status === 201 && c.body.gifts === 1 && c.body.onFile === 2 && g.n === 3 && Number(g.s) === 1750 && (await people()) === 2, { c: c.body, g, people: await people() });
  await surfaces(ORG, { step: "§S4 after the deposit", token: tok });
}

module.exports = { safe4Deposit };
