#!/usr/bin/env node
// scripts/ops/money5-repair.js · MONEY-5. FOR JONATHAN; NOTHING RUNS AT DEPLOY.
//
// MONEY-5 stops new bad rows; this lists the ones already stored and, with --apply, puts the first right.
//
//   1. Peer-to-peer campaigns with no campaign (item 2). A giving page with peer-to-peer on and no campaign_id was
//      only ever on the Peer-to-peer tab: not in Fundraising's campaigns, the goal list, the gift form or Reports.
//      With --apply each gets its row in the one campaigns table (server/give/p2pCampaign.js, the rule new pages
//      follow; created_by 'system:money5-repair'), and the page's gifts that carry no campaign are attributed to
//      it, so the campaign's raised and the page's raised are the same gifts.
//   2. LISTED ONLY (item 5). Gifts on one fund (no split) whose ledger stamp names another fund. An untouched edit
//      re-stamped the ledger to the org's default; only a person can say which fund is right, so none is changed.
// Items 1, 3 and 4 changed reads only: no stored row is wrong. org_creo and the demo are left out of every part.
// Ids and counts only: no names, no amounts in words. It changes NOTHING without --apply. --apply writes through
// scripts/lib/prodGuard's writerDbUrl (a remote database needs --i-know-this-is-prod).
//
//   DATABASE_URL=… node scripts/ops/money5-repair.js
//   DATABASE_URL=… node scripts/ops/money5-repair.js --apply [--i-know-this-is-prod]
"use strict";
const { Pool } = require("pg");
const crypto = require("crypto");
const PC = require("../../server/give/p2pCampaign");

const NOT_KEPT = (t = "t") => `${t}.org_id <> 'org_creo' AND COALESCE(o.org_kind, '') <> 'demo'`;
const ACTOR = { id: "system:money5-repair", name: "MONEY-5 repair" };
const newId = prefix => `${prefix}_${crypto.randomBytes(10).toString("hex")}`;   // IDS-1's shape: prefix + 20 hex

async function main() {
  const apply = process.argv.includes("--apply");
  const url = apply ? require("../lib/prodGuard").writerDbUrl() : process.env.DATABASE_URL;
  if (!url) { console.error("DATABASE_URL is not set."); process.exit(2); }
  const pool = new Pool({ connectionString: url, ssl: /localhost|127\.0\.0\.1/.test(url) ? false : { rejectUnauthorized: false } });
  // server/give/p2pCampaign.js speaks the app's "?" placeholders.
  const pg = sql => { let n = 0; return sql.replace(/\?/g, () => `$${++n}`); };
  const query = async (sql, args) => (await pool.query(pg(sql), args)).rows;
  const run = async (sql, args) => pool.query(pg(sql), args);
  try {
    // 1 · peer-to-peer pages with no campaign
    const pages = (await pool.query(
      `SELECT t.org_id, t.id, t.status,
              (SELECT COUNT(*)::int FROM gifts g WHERE g.org_id = t.org_id AND g.giving_page_id = t.id AND g.campaign_id IS NULL) AS gifts
         FROM giving_pages t JOIN orgs o ON o.id = t.org_id
        WHERE t.p2p_enabled IS TRUE AND t.campaign_id IS NULL AND ${NOT_KEPT("t")}
        ORDER BY t.org_id, t.created_at`)).rows;
    for (const r of pages) console.log(`1. peer-to-peer page · ${r.org_id} ${r.id} (${r.status}): no campaign; ${r.gifts} gift(s) through it carry none.`);
    if (!pages.length) console.log("1. peer-to-peer pages: every one has its campaign.");
    if (apply) for (const r of pages) {
      const cmp = await PC.ensureP2pCampaign({ query, run, newId, actor: ACTOR }, r.org_id, r.id);
      if (!cmp) continue;
      const u = await pool.query(`UPDATE gifts SET campaign_id = $1 WHERE org_id = $2 AND giving_page_id = $3 AND campaign_id IS NULL`, [cmp, r.org_id, r.id]);
      console.log(`   ${r.id}: campaign ${cmp}, ${u.rowCount} gift(s) attributed.`);
    }

    // 2 · LISTED ONLY: a one-fund gift whose ledger stamp names another fund
    const moved = (await pool.query(
      `SELECT g.org_id, COUNT(*)::int AS n FROM gifts g JOIN orgs o ON o.id = g.org_id
         JOIN fin_transactions f ON f.org_id = g.org_id AND f.gift_id = g.id
        WHERE ${NOT_KEPT("g")} AND g.fund_id IS NOT NULL AND f.fund_id IS NOT NULL AND f.fund_id <> g.fund_id
          AND NOT EXISTS (SELECT 1 FROM gift_fund_lines l WHERE l.org_id = g.org_id AND l.gift_id = g.id)
        GROUP BY g.org_id ORDER BY g.org_id`)).rows;
    for (const r of moved) console.log(`2. ledger fund ≠ gift fund · ${r.org_id}: ${r.n} gift(s). Listed only.`);
    if (!moved.length) console.log("2. ledger stamps: every one-fund gift's stamp names its fund.");
    console.log(apply ? "\nApplied part 1." : "\nDry run: nothing changed. Pass --apply to put part 1 right.");
  } finally { await pool.end(); }
}

main().catch(e => { console.error(e.message); process.exit(1); });
