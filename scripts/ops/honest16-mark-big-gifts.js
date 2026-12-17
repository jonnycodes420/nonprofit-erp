#!/usr/bin/env node
// HONEST-16 item 1 · GIFTS TYPED BEFORE THE QUESTION WAS ASKED.
//
// Every organization's hand-typed gifts are read in the order they were saved, and each is put to the rule a typed gift
// meets today (shared/numbers/giftOutlier.js), against the gifts that were on file when it was saved. One that would have
// asked, and that nobody has confirmed, is marked as asked: it stays in every total, and no suggested ask uses it until
// a person presses "The amount is right" on the Giving tab. No amount is changed and nothing is deleted.
//
// Dry run by default, in a READ ONLY transaction. --apply writes in one transaction through prodGuard.writerDbUrl (a
// remote database also needs --i-know-this-is-prod), by `system:honest-16`, one audit row for each organization. Prints
// ids, amounts and dates, never a name. Running it twice finds nothing the second time. Never run at deploy.
//
//   node scripts/ops/honest16-mark-big-gifts.js [--org <id>] [--apply] [--i-know-this-is-prod]
"use strict";
const crypto = require("crypto");
const { Pool } = require("pg");
const O = require("../../shared/numbers/giftOutlier");
const { MONEY, LIVE } = require("../../shared/numbers/money");

const ACTOR = { id: "system:honest-16", name: "Steward (big gifts check)" };

// rows: one org's gifts of money, oldest saved first. Returns the ones to mark. Pure.
function toMark(rows, setCents) {
  const seen = [], out = [];
  for (const g of rows) {
    const since = `${Number(g.day.slice(0, 4)) - O.RECENT_YEARS}${g.day.slice(4)}`;
    const largestCents = seen.reduce((m, s) => Math.max(m, s.cents), 0), recent = seen.filter(s => s.date >= since).map(s => s.cents);
    const mine = seen.filter(s => s.donorId === g.donorId).map(s => s.cents).sort((a, b) => a - b), mid = mine.length >> 1;
    const usualCents = !mine.length ? 0 : mine.length % 2 ? mine[mid] : (mine[mid - 1] + mine[mid]) / 2;
    const line = O.lineCents({ setCents, typicalCents: O.typicalOf(recent), gifts: recent.length });   // FIX-63: the usual large gift, not the largest
    const asks = g.typed && !!O.farOutside({ cents: g.cents, usualCents, largestCents, line });
    if (asks && !g.confirmed) { if (!g.asked) out.push({ ...g, largestCents }); continue; }   // never a gift to compare the next one with
    seen.push(g);
  }
  return out;
}

async function main() {
  const apply = process.argv.includes("--apply"), at = process.argv.indexOf("--org"), only = at > 0 ? process.argv[at + 1] : null;
  if (apply) process.env.DATABASE_URL = require("../lib/prodGuard").writerDbUrl();
  const url = process.env.DATABASE_URL;
  if (!url) { console.error("Set DATABASE_URL."); process.exit(2); }
  const pool = new Pool({ connectionString: url, ssl: process.env.DB_SSL === "disable" || /localhost|127\.0\.0\.1/.test(url) ? false : { rejectUnauthorized: false } });
  const c = await pool.connect();
  try {
    await c.query(apply ? "BEGIN" : "BEGIN READ ONLY");
    // Only an organization holding a typed gift that could ask at all: its own line, or the smallest one Steward uses.
    const orgs = (await c.query(`SELECT o.id, o.gift_ask_over_cents AS set_cents FROM orgs o WHERE ($1::text IS NULL OR o.id = $1) AND EXISTS (SELECT 1 FROM gifts g WHERE g.org_id = o.id AND g.amount > 0) ORDER BY o.id`, [only])).rows;
    let n = 0;
    for (const o of orgs) {
      const rows = (await c.query(
        `SELECT g.id, g.donor_id AS "donorId", ROUND(g.amount * 100)::bigint AS cents, LEFT(g.date, 10) AS date, to_char(g.created_at, 'YYYY-MM-DD') AS day,
                g.amount_asked_at IS NOT NULL AS asked, g.amount_confirmed_at IS NOT NULL AS confirmed,
                (g.created_by IS NOT NULL AND g.created_by NOT LIKE 'system:%' AND g.import_id IS NULL AND g.stripe_payment_id IS NULL AND g.giving_source_id IS NULL
                  AND g.recurring_subscription_id IS NULL AND g.external_id IS NULL AND g.refund_of IS NULL) AS typed
           FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
          WHERE g.org_id = $1 AND g.amount > 0 AND ${MONEY("g")} AND ${LIVE("d")} ORDER BY g.created_at, g.id`, [o.id])).rows.map(r => ({ ...r, cents: Number(r.cents) }));
      const mark = toMark(rows, o.set_cents == null ? null : Number(o.set_cents));
      for (const g of mark) console.log(`${o.id}  ${g.id}  ${O.usd(g.cents)} dated ${g.date}, saved ${g.day}; the largest then was ${g.largestCents ? O.usd(g.largestCents) : "none"}`);
      n += mark.length;
      if (!apply || !mark.length) continue;
      const done = (await c.query("UPDATE gifts SET amount_asked_at = NOW() WHERE org_id = $1 AND id = ANY($2::text[]) AND amount_asked_at IS NULL AND amount_confirmed_at IS NULL RETURNING id", [o.id, mark.map(g => g.id)])).rowCount;
      await c.query(`INSERT INTO fin_audit_log (id, org_id, user_id, user_name, actor_kind, action, entity_type, entity_id, summary, record_count, request_path) VALUES ($1,$2,$3,$4,'system','updated','gift',$5,$6,$7,$3)`,
        ["al_" + crypto.randomBytes(10).toString("hex"), o.id, ACTOR.id, ACTOR.name, mark[0].id, `${done} ${done === 1 ? "gift" : "gifts"} far larger than usual marked for someone to confirm the amount. No amount changed.`, done]);
    }
    await c.query(apply ? "COMMIT" : "ROLLBACK");
    console.log(`${n} ${n === 1 ? "gift" : "gifts"} ${apply ? "marked" : "would be marked"}.${apply ? "" : " Dry run: nothing was written."}`);
  } catch (e) { await c.query("ROLLBACK").catch(() => {}); throw e; }
  finally { c.release(); await pool.end(); }
}

module.exports = { toMark };
if (require.main === module) main().catch(e => { console.error(e.message); process.exit(1); });
