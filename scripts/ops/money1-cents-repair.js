#!/usr/bin/env node
// MONEY-1 item 3 · PUT BACK THE CENTS THE OLD READERS DROPPED.
//
// Lists the gifts scripts/ops/money1-cents-census-readonly.js finds (stored as a whole dollar while the gift's
// receipt, its note or what she said to Atlas shows the cents, within a dollar) and, with --apply, sets each one to
// its source's amount. It changes NOTHING without --apply. With --apply, per org, in one transaction:
//   · the gift's amount, only if it is still the whole dollar the census read (a gift changed since is left);
//   · the gift's ledger row (fin_transactions), only where it still holds that same whole dollar;
//   · the people's kept totals, by the one writer (shared/numbers/donorTotals recomputeStoredTotals);
//   · one audit row per org naming every gift and its old and new amount.
// Left for a person, and said: a gift whose sources disagree, and a gift split across funds (its lines would
// no longer foot). org_creo and the demo are never touched. --apply writes through scripts/lib/prodGuard's
// writerDbUrl (a remote database needs --i-know-this-is-prod). Jonathan runs it; never at deploy.
//
//   DATABASE_URL=… node scripts/ops/money1-cents-repair.js                     # every org, a dry run
//   DATABASE_URL=… node scripts/ops/money1-cents-repair.js --org=org_x         # one org
//   DATABASE_URL=… node scripts/ops/money1-cents-repair.js --apply [--i-know-this-is-prod]
"use strict";
const crypto = require("crypto");
const { Pool } = require("pg");
const { findGifts, byGift } = require("./money1-cents-census-readonly");

const SKIP = new Set(["org_creo", "org_b72demo"]);
const ACTOR = { id: "system:money1-cents-repair", name: "MONEY-1 repair" };
const usd = c => (c < 0 ? "-$" : "$") + (Math.abs(Number(c)) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

async function main() {
  const apply = process.argv.includes("--apply");
  const one = (process.argv.find(a => a.startsWith("--org=")) || "").slice(6) || null;
  const url = apply ? require("../lib/prodGuard").writerDbUrl() : process.env.DATABASE_URL;
  if (!url) { console.error("DATABASE_URL is not set."); process.exit(2); }
  const pool = new Pool({ connectionString: url, ssl: /localhost|127\.0\.0\.1/.test(url) ? false : { rejectUnauthorized: false }, max: 2 });
  const totals = { fixed: 0, cents: 0, left: 0 };
  try {
    const rc = await pool.connect();
    let found;
    try { found = byGift(await findGifts(rc, one)); } finally { rc.release(); }
    const byOrg = new Map();
    for (const g of found) { if (!byOrg.has(g.org_id)) byOrg.set(g.org_id, []); byOrg.get(g.org_id).push(g); }
    for (const [orgId, gifts] of [...byOrg.entries()].sort()) {
      if (SKIP.has(orgId)) { console.log(`${orgId}: skipped (${gifts.length} gift(s); the demo-tidy script and the demo seed own it).`); continue; }
      const split = new Set((await pool.query(`SELECT DISTINCT gift_id FROM gift_fund_lines WHERE org_id = $1 AND gift_id = ANY($2)`, [orgId, gifts.map(g => g.gift_id)])
        .catch(() => ({ rows: [] }))).rows.map(r => r.gift_id));
      const fix = [], left = [];
      for (const g of gifts) (g.disagree ? left.push([g, "its sources disagree"]) : split.has(g.gift_id) ? left.push([g, "it is split across funds"]) : fix.push(g));
      console.log(`${orgId}: ${fix.length} gift(s) to put back to the cent${left.length ? `, ${left.length} left for a person` : ""}`);
      for (const g of fix) console.log(`  ${g.gift_id}  ${usd(g.stored)} → ${usd(g.source)}  (from its ${g.kinds.join(" and ")})`);
      for (const [g, why] of left) console.log(`  ${g.gift_id}  ${usd(g.stored)} left as it is: ${why}`);
      totals.left += left.length;
      if (!apply || !fix.length) { totals.fixed += fix.length; totals.cents += fix.reduce((s, g) => s + g.source - g.stored, 0); continue; }
      const c = await pool.connect();
      try {
        await c.query("BEGIN");
        const changed = [];
        for (const g of fix) {
          const u = await c.query(`UPDATE gifts SET amount = $3::numeric / 100 WHERE org_id = $1 AND id = $2 AND ROUND(amount*100) = $4 RETURNING donor_id`, [orgId, g.gift_id, g.source, g.stored]);
          if (!u.rowCount) { console.log(`  ${g.gift_id} changed since the census; left as it is.`); continue; }
          await c.query(`UPDATE fin_transactions SET amount = SIGN(amount) * ($3::numeric / 100) WHERE org_id = $1 AND gift_id = $2 AND ROUND(ABS(amount)*100) = $4`, [orgId, g.gift_id, Math.abs(g.source), Math.abs(g.stored)]);
          changed.push({ gift: g.gift_id, donor: u.rows[0].donor_id, from: g.stored, to: g.source, source: g.kinds });
        }
        const donors = [...new Set(changed.map(x => x.donor).filter(Boolean))];
        if (donors.length) await require("../../shared/numbers/donorTotals").recomputeStoredTotals((s, a) => c.query(s, a), orgId, donors);
        if (changed.length) await c.query(`INSERT INTO fin_audit_log (id, org_id, user_id, user_name, actor_kind, action, entity_type, entity_id, changes, summary, record_count, request_method, request_path)
                     VALUES ($1,$2,$3,$4,'system','money1 cents repair','org',NULL,$5,$6,$7,'SCRIPT','scripts/ops/money1-cents-repair.js')`,
          ["al_" + crypto.randomBytes(10).toString("hex"), orgId, ACTOR.id, ACTOR.name, JSON.stringify({ gifts: changed }),
           `Put the cents back on ${changed.length} gift(s) stored as a whole dollar (their receipt, note or Atlas sentence had the cents)`, changed.length]);
        await c.query("COMMIT");
        totals.fixed += changed.length; totals.cents += changed.reduce((s, x) => s + x.to - x.from, 0);
        console.log(`  applied: ${changed.length} gift(s), their ledger rows and ${donors.length} person's kept totals.`);
      } catch (e) { await c.query("ROLLBACK").catch(() => {}); throw e; } finally { c.release(); }
    }
    console.log(`\n${apply ? "Applied" : "Dry run, nothing written"}: ${totals.fixed} gift(s), net ${usd(totals.cents)}; ${totals.left} left for a person.${apply ? "" : " Add --apply to change them."}`);
  } finally { await pool.end(); }
}
main().catch(e => { console.error(e); process.exit(1); });
