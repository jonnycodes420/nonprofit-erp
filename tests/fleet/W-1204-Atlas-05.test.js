// fleet: "recurring.csv has 0 rows, and Atlas answers '0 recurring gifts on file', while the Recurring page lists 6 records (1 past due, 5 canceled, all offline staff-recorded) and MRR $20." And: "creating a $25/mo plan moved MRR $20 to $45 but 'Change this month' stayed New: None, Net +$0."
// fixed by: ATLAS-16
// inputs: an offline $20/mo plan recorded by staff; Your Data's export; "How many recurring gifts do we have?"; then a new $25/mo offline plan and the Recurring page (made-up data in the test's own org)
//
// The export and the movement waterfall read the card table only. Both now read the offline plans too
// (shared/numbers/recurringPlans.js for the export, server/give/offlineMovement.js for Change this month).
"use strict";
const bcrypt = require("bcryptjs");
const { ok, api, q, login, BASE } = require("../helpers");
const { dayOffset, civilDay } = require("../clock");
const { askAtlas } = require("./lib/atlas");
const { freshOrg, person, give, run, PASSWORD } = require("./lib/org");
const FY7 = `UPDATE orgs SET vocabulary_json = '{"fiscal_year_start_month":7}', created_at = NOW() - INTERVAL '3 years' WHERE id = $1`;
const said = r => (r.lines || []).map(l => String(l.line || ""));
const nIn = (s, re) => { const m = re.exec(String(s || "")); return m ? Number(m[1].replace(/,/g, "")) : null; };

const fs = require("fs"), os = require("os"), path = require("path");
const { execFileSync } = require("child_process");
run(async () => {
  const ORG = "org_fleet_w1204a05";
  const tok = await freshOrg(ORG, "Fleet W-1204-Atlas-05 (test)", { sql: FY7 });
  const d1 = await person(tok, "Dorian Hapsworth"), d2 = await person(tok, "Ferdinand Gloam");
  await api("POST", `/donors/${d1}/offline-plans`, tok, { amount: 20, frequency: "monthly", startDate: dayOffset(-60), method: "check" });
  await q(`UPDATE offline_recurring_plans SET created_at = NOW() - INTERVAL '70 days' WHERE org_id = $1`, [ORG]);
  const exp = await fetch(BASE + "/org/export/csv", { headers: { authorization: `Bearer ${tok}` } });
  const zip = path.join(os.tmpdir(), `fl1204a05-${process.pid}.zip`); fs.writeFileSync(zip, Buffer.from(await exp.arrayBuffer()));
  let csv = ""; try { csv = execFileSync("unzip", ["-p", zip, "recurring.csv"]).toString("utf8"); } catch { csv = ""; } finally { fs.rmSync(zip, { force: true }); }
  const rows = csv.replace(/^\uFEFF/, "").trim().split(/\r?\n/).slice(1).filter(Boolean);
  ok("recurring.csv lists the offline plan, saying it is offline", rows.length === 1 && /Offline, recorded by staff/.test(rows[0]), csv.slice(0, 300));
  const a = said(await askAtlas(tok, "How many recurring gifts do we have?"))[0] || "";
  ok("Atlas says 1 plan, $20 a month", /^1 plan running, \$20 a month/.test(a), a);
  const before = (await api("GET", "/recurring/movement", tok)).body;
  await api("POST", `/donors/${d2}/offline-plans`, tok, { amount: 25, frequency: "monthly", startDate: civilDay(), method: "check" });
  const after = (await api("GET", "/recurring/movement", tok)).body;
  ok("a new $25/mo plan: MRR $20 to $45, Change this month New +1, Net +$25", before.mrr === 20 && after.mrr === 45 && after.waterfall.new.count === before.waterfall.new.count + 1 && Math.round((after.waterfall.net - before.waterfall.net) * 100) === 2500, { before: before.waterfall, after: after.waterfall });
});
