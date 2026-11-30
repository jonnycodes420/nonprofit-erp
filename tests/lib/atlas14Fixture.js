// tests/lib/atlas14Fixture.js · ATLAS-14. Rillet's three proof cases, in Steward's shape, on a
// made-up org (Wrenfield Arts Collective, org_atl14). Every name here is invented.
//
//   A  Margo Quillfeather's $15,000 gift, recorded on General Operating in Annual Fund 2026, belongs
//      on the Building Fund: moved, and the fund totals, the campaign's raised figure and the
//      gift's history line follow.
//   B  A $6,345.00 bank deposit: 19 checks, whole dollars, that add up to it exactly, among 9 more
//      open checks whose cents (.01 to .09) can never make a whole-dollar total, so the 19 are the
//      one exact match.
//   C  A messy file: 20 good rows, 12 rows whose dates have a letter for a digit ("3/14/2O26"), a
//      total line and a $0 row. The 12 are set aside by the import; Atlas fixes them.
//   and: a duplicate pair (Rosalind Achebe twice), a monthly gift that missed (Desmond Okafor), and a
//   major-gifts figure the officer may not see.
// The admin (Ines Halloran) and the officer (Theo Marsh, staff, no Major gifts tick) both run them.
"use strict";
const bcrypt = require("bcryptjs");

const ORG = "org_atl14", OTHER = "org_atl14b";
const ADMIN = "ines@atl14.test", OFFICER = "theo@atl14.test", OUTSIDER = "pell@atl14b.test", PASSWORD = "loadtest1234";
const addDays = (day, n) => { const d = new Date(day + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

// B: the 19 checks of the deposit (whole dollars, $6,345 in all), and 9 more open checks.
const DEPOSIT_CENTS = 634500;
const NINETEEN = [50000, 42500, 40000, 37500, 35000, 35000, 32500, 30000, 30000, 27500, 25000, 25000, 25000, 22500, 20000, 40000, 60000, 52000];
NINETEEN.push(DEPOSIT_CENTS - NINETEEN.reduce((a, b) => a + b, 0));   // 30,500: the nineteenth
const DECOYS = [13701, 8803, 91202, 15004, 26505, 7506, 50007, 12008, 33309];
const GIVERS = ["Alder Penhallow", "Bettany Crewe", "Caspian Moult", "Delphine Arkwright", "Ezra Thistlewood", "Fenna Larch", "Gideon Saltmarsh", "Hester Brack",
  "Ivo Penrose", "Juno Whitlock", "Kit Ambrose", "Lark Featherstone", "Milo Hartigan", "Nell Corrigan", "Orrin Vale", "Petra Osgood", "Quill Danvers", "Rook Ellesmere",
  "Saffi Brannock", "Tamsin Holt", "Ulric Fenwright", "Verity Lowe", "Wren Castellane", "Xavi Moreland", "Yara Dunmore", "Zeb Hollins", "Ada Merriweather", "Bram Kittering"];

// C: the messy file, as the import reads it (a sheet's grid).
const TYPO = ["3/14/2O26", "l2/1/2025", "2026-O2-11", "1O/3/2025", "4/2/2O26", "12/l5/2025", "5/O1/2026", "2O26-03-30", "6/l/2026", "11/2O/2025", "7/4/2O26", "8/l9/2026"];
const TYPO_DAY = ["2026-03-14", "2025-12-01", "2026-02-11", "2025-10-03", "2026-04-02", "2025-12-15", "2026-05-01", "2026-03-30", "2026-06-01", "2025-11-20", "2026-07-04", "2026-08-19"];
const FILE_PEOPLE = ["Aurelie Stamp", "Bastian Gorse", "Cerys Wainwright", "Dorian Fell", "Elodie Marchbank", "Fergus Tolley", "Greer Ashdown", "Hollis Quarry",
  "Isolde Brackwater", "Jory Penmarric", "Kerensa Lowry", "Lorcan Treleaven"];
function messyGrid() {
  const g = [["Name", "Email", "Date", "Amount", "Notes"]];
  FILE_PEOPLE.forEach((n, i) => g.push([n, `${n.split(" ")[0].toLowerCase()}@wrenfield.test`, `2025-09-${String(i + 1).padStart(2, "0")}`, String(100 + i * 5), ""]));
  for (let i = 0; i < 8; i++) g.push([FILE_PEOPLE[i], "", `2025-10-${String(i + 1).padStart(2, "0")}`, "60", ""]);
  FILE_PEOPLE.forEach((n, i) => g.push([n, "", TYPO[i], String(200 + i * 10), "typed from the paper ledger"]));
  g.push(["Total", "", "", "99999", ""]);
  g.push([FILE_PEOPLE[0], "", "2025-10-20", "0", "pledge card, no money"]);
  return g;
}
const TYPO_CENTS = TYPO.map((_, i) => (200 + i * 10) * 100);

async function seed(q, today) {
  for (const o of [ORG, OTHER]) {
    for (const t of ["atlas_fixes", "atlas_actions", "voice_memos", "deposit_marks", "donor_merges", "recurring_subscriptions", "gift_fund_lines", "fin_transactions", "interactions", "tasks", "threads", "agent_drafts", "gifts", "imports", "campaigns", "fin_funds"])
      await q(`DELETE FROM ${t} WHERE org_id=$1`, [o]).catch(() => {});
    await q(`DELETE FROM donors WHERE org_id=$1`, [o]);
  }
  for (const [id, name] of [[ORG, "Wrenfield Arts Collective"], [OTHER, "Pellmoor Garden Trust"]])
    await q(`INSERT INTO orgs (id,name,legal_name,org_slug,onboarding_complete,subscription_status,plan,timezone,timezone_confirmed_at,ai_enabled)
             VALUES ($1,$2,$2,$3,1,'active','team','America/New_York',NOW(),false) ON CONFLICT (id) DO UPDATE SET ai_enabled=false`, [id, name, id.replace("_", "-")]);
  const hash = bcrypt.hashSync(PASSWORD, 4);
  for (const [id, org, email, name, role] of [["u_atl14_ines", ORG, ADMIN, "Ines Halloran", "admin"], ["u_atl14_theo", ORG, OFFICER, "Theo Marsh", "staff"], ["u_atl14b_pell", OTHER, OUTSIDER, "Pell Osric", "admin"]])
    await q(`INSERT INTO users (id,org_id,email,password_hash,name,role,can_major_gifts) VALUES ($1,$2,$3,$4,$5,$6,false)
             ON CONFLICT (id) DO UPDATE SET password_hash=EXCLUDED.password_hash, org_id=EXCLUDED.org_id, role=EXCLUDED.role, can_major_gifts=false, deactivated_at=NULL`, [id, org, email, hash, name, role]);
  const by = ["u_atl14_ines", "Ines Halloran"];
  await q(`INSERT INTO fin_funds (id,org_id,name,restricted) VALUES ('f_atl14_gen',$1,'General Operating',false), ('f_atl14_bldg',$1,'Building Fund',true)`, [ORG]);
  const y = today.slice(0, 4);
  await q(`INSERT INTO campaigns (id,org_id,name,type,status,start_date,end_date,goal_amount,created_by,created_by_name) VALUES ('c_atl14_af',$1,$2,'goal','active',$3,$4,100000,'u_atl14_ines','Ines Halloran')`, [ORG, `Annual Fund ${y}`, `${y}-01-01`, `${y}-12-31`]);
  const person = async (id, name, extra = {}) => q(`INSERT INTO donors (id,org_id,name,email,phone,kind,created_by,created_by_name) VALUES ($1,$2,$3,$4,$5,'individual',$6,$7)`,
    [id, ORG, name, extra.email || null, extra.phone || null, ...by]);
  const gift = async (id, donorId, cents, date, extra = {}) => q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,payment_method,fund_id,campaign_id,campaign,created_by,created_by_name)
      VALUES ($1,$2,$3,$4,$5,'cash',$6,$7,$8,$9,$10,$11)`, [id, ORG, donorId, cents / 100, date, extra.method || "Check", extra.fund || "f_atl14_gen", extra.campaign || null, extra.campaignName || null, ...by]);
  // A
  await person("d_atl14_margo", "Margo Quillfeather", { email: "margo@quill.test" });
  await gift("g_atl14_15k", "d_atl14_margo", 1500000, addDays(today, -20), { method: "Credit card", campaign: "c_atl14_af", campaignName: `Annual Fund ${y}` });
  await gift("g_atl14_m250", "d_atl14_margo", 25000, addDays(today, -200), { method: "Credit card" });
  // B: the 19, then the decoys, each from their own giver, dated in the last 60 days
  for (let i = 0; i < 19; i++) { await person(`d_atl14_c${i}`, GIVERS[i]); await gift(`g_atl14_c${i}`, `d_atl14_c${i}`, NINETEEN[i], addDays(today, -3 - i)); }
  for (let i = 0; i < DECOYS.length; i++) { await person(`d_atl14_x${i}`, GIVERS[19 + i]); await gift(`g_atl14_x${i}`, `d_atl14_x${i}`, DECOYS[i], addDays(today, -25 - i)); }
  // the duplicate pair, and the monthly gift that missed
  await person("d_atl14_ros1", "Rosalind Achebe", { email: "rosalind@achebe.test", phone: "(555) 201-3344" });
  await person("d_atl14_ros2", "Rosalind Achebe", { email: "rosalind@achebe.test", phone: "(555) 201-9999" });
  await gift("g_atl14_ros", "d_atl14_ros2", 12500, addDays(today, -90), { method: "Cash" });
  await q(`UPDATE gifts SET deposited_on=$1 WHERE id='g_atl14_ros'`, [addDays(today, -88)]);
  await person("d_atl14_des", "Desmond Okafor", { email: "desmond@okafor.test" });
  await gift("g_atl14_des", "d_atl14_des", 4000, addDays(today, -42), { method: "Credit card" });
  await q(`INSERT INTO recurring_subscriptions (id,org_id,donor_id,stripe_subscription_id,status,amount,interval,current_period_end,created_at)
           VALUES ('rs_atl14_des',$1,'d_atl14_des','sub_atl14_des','past_due',40,'month',$2::date,NOW() - interval '200 days')`, [ORG, addDays(today, -12)]);
  // the other org: one person, one gift (the org line's target)
  await q(`INSERT INTO donors (id,org_id,name,created_by,created_by_name) VALUES ('d_atl14b_one',$1,'Corin Pellmoor','u_atl14b_pell','Pell Osric')`, [OTHER]);
  await q(`INSERT INTO gifts (id,org_id,donor_id,amount,date,type,payment_method,created_by,created_by_name) VALUES ('g_atl14b_one',$1,'d_atl14b_one',700,$2,'cash','Check','u_atl14b_pell','Pell Osric')`, [OTHER, addDays(today, -5)]);
  // each person's stored Lifetime and last gift, as the fixture wrote them (the app recomputes them on every write after)
  await q(`UPDATE donors d SET total_giving = x.total, last_gift_date = x.last FROM (SELECT donor_id, SUM(amount) AS total, MAX(date) AS last FROM gifts
            WHERE org_id = ANY($1::text[]) GROUP BY donor_id) x WHERE x.donor_id = d.id`, [[ORG, OTHER]]);
  return (await q(`SELECT id FROM donors WHERE org_id=$1`, [ORG])).map(r => r.id);
}

module.exports = { ORG, OTHER, ADMIN, OFFICER, OUTSIDER, PASSWORD, DEPOSIT_CENTS, NINETEEN, DECOYS, GIVERS, TYPO, TYPO_DAY, TYPO_CENTS, FILE_PEOPLE, messyGrid, seed, addDays };
