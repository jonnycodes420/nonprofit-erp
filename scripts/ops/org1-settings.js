#!/usr/bin/env node
// scripts/ops/org1-settings.js · ORG-1. RUN THIS BEFORE THE BUILD SHIPS. NOTHING RUNS AT DEPLOY.
//
// App code used to keep two orgs' background work running by their ids, whatever their Kind: org_creo and staging's
// org_stagewalk. Now Kind decides (customer, prospect trial and demo run), and a test org runs when the super admin's
// "Run background work for this test org" is on (orgs.run_background_work, there since BGWORK-1). This says whether each
// of the two still runs under that rule, and turns the switch on for the walk org when it would not.
// It also says whether the four demo orgs carry Kind = Demo, which is now the only thing that keeps them from deletion.
//
// org_creo is read and never written (only the demo-tidy script writes it). If it needs the switch, this says to turn it
// on in /admin. One org is written at most, org_stagewalk, with one audit row. A second run changes nothing.
//
//   DATABASE_URL=… node scripts/ops/org1-settings.js                                        dry run (reads only)
//   DATABASE_URL=… node scripts/ops/org1-settings.js --apply [--i-know-this-is-prod]        writes
"use strict";
const { Pool } = require("pg");
const { DEMO_ORG_IDS } = require("../lib/fixtureOrgs");
const { isLiveOrg, inferKind } = require("../../server/orgs/orgKind");
const { newId } = require("../../server/shared/newId");

const BY = "system:org1-settings";
const KEPT = ["org_creo", "org_stagewalk"], MAY_WRITE = new Set(["org_stagewalk"]);

async function run(pool, { apply = false, log = console.log } = {}) {
  const q = (s, a = []) => pool.query(s, a).then(r => r.rows);
  const out = { switchOn: [], byHand: [], notDemo: [], wrote: 0 };
  for (const id of KEPT) {
    const [org] = await q("SELECT id, name, org_kind, archived_at, run_background_work, subscription_status, stripe_subscription_id FROM orgs WHERE id = $1", [id]);
    if (!org) { log(`${id}: not in this database.`); continue; }
    const users = await q("SELECT email FROM users WHERE org_id = $1 AND deactivated_at IS NULL", [id]);
    const [p] = await q("SELECT COUNT(*)::int AS c FROM platform_payments WHERE org_id = $1", [id]);
    const facts = { users, payments: p.c }, kind = inferKind(org, facts);
    if (org.archived_at) { log(`${id}: archived, so its background work is off, as before.`); continue; }
    if (isLiveOrg(org, facts)) { log(`${id}: Kind ${kind.kind} (${kind.source}), background work runs. Nothing to change.`); continue; }
    if (!MAY_WRITE.has(id)) { out.byHand.push(id); log(`${id}: Kind ${kind.kind} (${kind.source}), so its background work would STOP. Turn on "Run background work for this test org" for it in /admin before shipping.`); continue; }
    out.switchOn.push(id);
    log(`${id}: Kind ${kind.kind} (${kind.source}), so its background work would stop. ${apply ? "Turning the switch on." : "Would turn the switch on."}`);
    if (!apply) continue;
    const c = await pool.connect();
    try {
      await c.query("BEGIN");
      const done = await c.query("UPDATE orgs SET run_background_work = true WHERE id = $1 AND run_background_work IS DISTINCT FROM true", [id]);
      if (done.rowCount) {
        await c.query(`INSERT INTO fin_audit_log (id, org_id, user_id, user_name, actor_kind, action, entity_type, entity_id, entity_label, before_fields, after_fields, summary, record_count)
                       VALUES ($1,$2,$3,'Steward','system','run background work','org setting',$2,'Background work',$4::jsonb,$5::jsonb,$6,1)`,
          [newId("al"), id, BY, JSON.stringify({ runBackgroundWork: org.run_background_work === true }), JSON.stringify({ runBackgroundWork: true }), "Background work stays on for this test org, now by its own setting."]);
        out.wrote++;
      }
      await c.query("COMMIT");
    } catch (e) { await c.query("ROLLBACK").catch(() => {}); throw e; } finally { c.release(); }
  }
  for (const o of await q("SELECT id, org_kind FROM orgs WHERE id = ANY($1) ORDER BY id", [DEMO_ORG_IDS])) {
    if (o.org_kind === "demo") log(`${o.id}: Kind is Demo.`);
    else { out.notDemo.push(o.id); log(`${o.id}: Kind is ${o.org_kind || "not set"}. Set it to Demo in /admin if it is still one.`); }
  }
  log(`\n${apply ? `Applied: ${out.wrote} org(s) changed.` : `Dry run, nothing written. ${out.switchOn.length} org(s) would change.`}${out.byHand.length ? ` ${out.byHand.length} to turn on by hand.` : ""}`);
  return out;
}

async function main() {
  const apply = process.argv.includes("--apply");
  const url = apply ? require("../lib/prodGuard").writerDbUrl() : process.env.DATABASE_PUBLIC_URL || process.env.DATABASE_URL;
  if (!url) { console.error("DATABASE_URL is not set."); process.exit(2); }
  const pool = new Pool({ connectionString: url, ssl: /localhost|127\.0\.0\.1/.test(url) ? false : { rejectUnauthorized: false } });
  try { const o = await run(pool, { apply }); process.exitCode = o.byHand.length ? 1 : 0; } finally { await pool.end(); }
}
if (require.main === module) main().catch(e => { console.error(e.message); process.exit(1); });
module.exports = { run };
