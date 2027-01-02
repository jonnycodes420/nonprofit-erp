// SPLIT-2: moved VERBATIM from db.js (the backfill helpers and a new org's books; ORG-1 moved the boot fixture to scripts/seed/boot-fixture.js). db.js re-exports it, so no caller changed.
// Each "SPLIT-2 db.js piece N" block is db.js's own text; tests read db.js through
// readSource("db.js"), which puts the pieces back in order.
const { pool, newId } = require("./pool");

// SPLIT-2 db.js piece 50

// FIX-31 · THE BACKFILL. Every open next step and every open grant deadline
// that has no task yet gets one, by touching the row so its trigger writes
// it. Safe to run twice: the unique indexes make a second task impossible and
// the NOT EXISTS makes a second pass touch nothing. Returns what it made.
async function backfillLinkedTasks() {
  const count = async () => Number((await pool.query(
    `SELECT COUNT(*)::int AS n FROM tasks WHERE thread_id IS NOT NULL OR milestone_id IS NOT NULL`)).rows[0].n);
  const before = await count();
  const t = await pool.query(`UPDATE threads SET due_date = due_date
     WHERE closed_at IS NULL AND NOT EXISTS (SELECT 1 FROM tasks k WHERE k.thread_id = threads.id)
       AND NOT EXISTS (SELECT 1 FROM grant_milestones m WHERE m.thread_id = threads.id AND m.org_id = threads.org_id)`);
  const m = await pool.query(`UPDATE grant_milestones SET due_date = due_date
     WHERE state NOT IN ('done','skipped') AND NOT EXISTS (SELECT 1 FROM tasks k WHERE k.milestone_id = grant_milestones.id AND k.link_kind = 'deadline')`);
  const made = (await count()) - before;
  if (made) console.log(`[fix-31] backfill: ${made} task(s) for ${t.rowCount} next step(s) and ${m.rowCount} deadline(s)`);
  return { made, nextSteps: t.rowCount, deadlines: m.rowCount };
}
// SPLIT-2 end
// SPLIT-2 db.js piece 51

// FIX-49 decision 8 · ONE HOUSEHOLD GROUPING. The household record
// (donors.household_id) is the only way Steward groups people for giving. A
// spouse or household link (donor_relationships) used to make a second
// "household total"; each such pair is now put in one household: the one
// either already belongs to, or a new one named for the first person. A pair
// already in two different households is left as it is (merging two
// households is a person's choice) and counted. Organisations and anonymous
// records never join a household. Safe to run again: a pair in one household
// is skipped. `orgId` narrows it to one org, and `pair` to the two people just linked (FIX-232).
async function householdsFromLinks(pool, orgId = null, pair = null) {
  const q = (sql, args) => pool.query(sql, args).then(r => r.rows);
  const pairs = await q(
    `SELECT dr.org_id, dr.donor_id_a AS a, dr.donor_id_b AS b
       FROM donor_relationships dr
       JOIN donors da ON da.id = dr.donor_id_a AND da.org_id = dr.org_id AND da.deleted_at IS NULL
       JOIN donors db ON db.id = dr.donor_id_b AND db.org_id = dr.org_id AND db.deleted_at IS NULL
      WHERE dr.relationship_type IN ('spouse', 'partner', 'household')
        AND COALESCE(da.kind, 'person') NOT IN ('organisation', 'anonymous') AND COALESCE(db.kind, 'person') NOT IN ('organisation', 'anonymous')
        AND (da.household_id IS NULL OR db.household_id IS NULL OR da.household_id <> db.household_id)${orgId ? " AND dr.org_id = $1" : ""}${orgId && pair ? " AND dr.donor_id_a = ANY($2) AND dr.donor_id_b = ANY($2)" : ""}
      ORDER BY dr.created_at, dr.id`, orgId ? (pair ? [orgId, pair] : [orgId]) : []);
  let joined = 0, made = 0, apart = 0;
  for (const p of pairs) {
    const rows = await q(`SELECT id, name, household_id FROM donors WHERE org_id = $1 AND id = ANY($2)`, [p.org_id, [p.a, p.b]]);
    const A = rows.find(r => r.id === p.a), B = rows.find(r => r.id === p.b);
    if (!A || !B || (A.household_id && A.household_id === B.household_id)) continue;
    if (A.household_id && B.household_id) { apart++; continue; }
    let hh = A.household_id || B.household_id;
    if (!hh) {
      hh = newId("hh");
      const last = String(A.name || "").trim().split(/\s+/).pop();
      await q(`INSERT INTO households (id, org_id, name, primary_donor_id, joint_acknowledgment, created_by, created_by_name)
               VALUES ($1, $2, $3, $4, true, 'system:fix49-households', 'Steward (one household grouping)')`,
        [hh, p.org_id, last ? `The ${last} Household` : "Household", A.id]);
      made++;
    }
    await q(`UPDATE donors SET household_id = $1 WHERE org_id = $2 AND id = ANY($3) AND household_id IS NULL`, [hh, p.org_id, [p.a, p.b]]);
    joined++;
  }
  if (joined || apart) console.log(`[fix-49] households: ${joined} linked pair(s) put in one household (${made} new); ${apart} pair(s) already in two different households, left as they are`);
  return { joined, made, apart };
}
// SPLIT-2 end
// SPLIT-2 db.js piece 54

// ── Blank org seeding (called from onboarding flow) ───────────────────────────
// Seeds structural data only — no sample donors, grants, or financials.
// Called by ensureOrgLedger only (FIX-226): it holds the lock that keeps two callers from building two charts.
async function seedOrgData(orgId, { fund = true } = {}) {
  // Standard nonprofit chart of accounts
  const chartOfAccounts = [
    ["1010", "Cash & Cash Equivalents",            "asset",     "current"],
    ["1020", "Savings / Reserve Account",           "asset",     "current"],
    ["1100", "Accounts Receivable",                "asset",     "current"],
    ["1200", "Prepaid Expenses",                   "asset",     "current"],
    ["2010", "Accounts Payable",                   "liability", "current"],
    ["2100", "Accrued Expenses",                   "liability", "current"],
    ["2200", "Deferred Revenue",                   "liability", "current"],
    ["3010", "Unrestricted Net Assets",            "net_asset", "unrestricted"],
    ["3100", "Temporarily Restricted Net Assets",  "net_asset", "restricted"],
    ["3200", "Permanently Restricted Net Assets",  "net_asset", "restricted"],
    ["4010", "Individual Contributions",           "revenue",   "contributions"],
    ["4020", "Foundation Grants",                  "revenue",   "grants"],
    ["4030", "Government Grants",                  "revenue",   "grants"],
    ["4040", "Program Revenue",                    "revenue",   "program"],
    ["4050", "Special Events Revenue",             "revenue",   "events"],
    ["4060", "Other Revenue",                      "revenue",   "other"],
    ["5010", "Program Services: Salaries",        "expense",   "program"],
    ["5020", "Program Services: Supplies",        "expense",   "program"],
    ["5030", "Program Services: Contractors",     "expense",   "program"],
    ["5040", "Program Services: Occupancy",       "expense",   "program"],
    ["6010", "Management & General: Salaries",    "expense",   "management"],
    ["6020", "Management & General: Admin",       "expense",   "management"],
    ["6030", "Management & General: Technology",  "expense",   "management"],
    ["7010", "Fundraising: Salaries",             "expense",   "fundraising"],
    ["7020", "Fundraising: Events",               "expense",   "fundraising"],
    ["7030", "Fundraising: Marketing",            "expense",   "fundraising"],
  ];

  // FIX-226: ONE STATEMENT, through query(), so it runs on the connection its caller keeps (ensureOrgLedger's lock) and a
  // stop partway leaves no half chart. It was 28 statements sent to the pool itself, each asking for a connection of its own.
  // It writes nothing where any account exists. FIX-45: and no General Operating where an unrestricted fund exists. An org
  // that made its funds before its chart got a SECOND one, and every lookup by name then chose between the two by row order.
  const col = i => chartOfAccounts.map(c => c[i]);
  await require("./query").query(
    `WITH chart AS (
       INSERT INTO accounts (id, org_id, code, name, type, subtype)
       SELECT c.id, ?, c.code, c.name, c.type, c.subtype
         FROM unnest(?::text[], ?::text[], ?::text[], ?::text[], ?::text[]) AS c(id, code, name, type, subtype)
        WHERE NOT EXISTS (SELECT 1 FROM accounts WHERE org_id = ?)
       RETURNING 1)
     INSERT INTO fin_funds (id, org_id, name, description, restricted)
     SELECT ?, ?, ?, ?, false
      WHERE ? AND EXISTS (SELECT 1 FROM chart) AND NOT EXISTS (SELECT 1 FROM fin_funds WHERE org_id = ? AND restricted = false)`,
    [orgId, chartOfAccounts.map(() => newId("acc")), col(0), col(1), col(2), col(3), orgId,
     newId("ff"), orgId, "General Operating", "General unrestricted operating fund", fund, orgId]);
}
// SPLIT-2 end

// ORG-1: the one made-up org every database starts with lives with the seeds; db.js still takes it from here.
const { seedData } = require("../../scripts/seed/boot-fixture");

module.exports = { backfillLinkedTasks, householdsFromLinks, seedData, seedOrgData };
