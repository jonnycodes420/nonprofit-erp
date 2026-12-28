#!/usr/bin/env node
// scripts/ops/honor1-repair.js · HONOR-1 item 1. FOR JONATHAN; NOTHING RUNS AT DEPLOY.
//
// Before HONOR-1 an import listed a note that said a person was deceased or do not contact and set nothing unless
// someone ticked "Mark them as the notes say". Those people are still mailable. This marks them as their imported
// note says: deceased, or Do not contact (the same flags the import's question now sets, only ever added, never
// cleared), so the one send gate (donorMailDecision) refuses them.
// FIX-144: a note counts for deceased only when it says the donor died, by the import's own rule: "Husband passed away" marks nobody.
// Those are printed by id for a person to check. Two people one import put in one household are left for a person to check, because their row may have been one row for both.
// It changes NOTHING without --apply: the dry run prints, per org, how many and their ids (no names). --apply writes
// through scripts/lib/prodGuard's writerDbUrl (a remote database needs --i-know-this-is-prod), one audit row per org
// listing each id it changed so it can be put back by hand. org_creo and the demo are never touched.
//
//   DATABASE_URL=… node scripts/ops/honor1-repair.js [--org=<id>]
//   DATABASE_URL=… node scripts/ops/honor1-repair.js --apply [--org=<id>] [--i-know-this-is-prod]
"use strict";
const { Pool } = require("pg");
const { dbHost } = require("../lib/dbHost");
const { DNC_RE, PEOPLE_SQL, peopleTheNotesSayDied } = require("../lib/honor1FlagsSql");
const ACTOR = { id: "system:scripts/honor1-repair", name: "HONOR-1 repair (Jonathan ran it)" };

async function main() {
  const apply = process.argv.includes("--apply");
  const only = (process.argv.find(a => a.startsWith("--org=")) || "").slice(6) || null;
  const url = apply ? require("../lib/prodGuard").writerDbUrl() : process.env.DATABASE_URL;
  if (!url) { console.error("DATABASE_URL is not set."); process.exit(2); }
  const pool = new Pool({ connectionString: url, ssl: /localhost|127\.0\.0\.1/.test(url) ? false : { rejectUnauthorized: false }, max: 2 });
  console.log(`Target DB: ${dbHost(url)}\nMODE: ${apply ? "APPLY" : "DRY RUN (no writes)"}\n`);
  try {
    const plan = new Map();   // org -> { deceased: [ids], do_not_contact: [ids] }
    const died = await peopleTheNotesSayDied((sql, args) => pool.query(sql, args));
    const lists = [["deceased", died.mark], ["do_not_contact", (await pool.query(PEOPLE_SQL("do_not_contact"), [DNC_RE])).rows]];
    for (const [flag, people] of lists) {
      for (const r of people) {
        if (only && r.org_id !== only) continue;
        const p = plan.get(r.org_id) || { deceased: [], do_not_contact: [] };
        p[flag].push(r.id); plan.set(r.org_id, p);
      }
    }
    for (const [people, why] of [[died.shared, "a note says somebody died, and the row may have been a couple's"], [died.unsure, "a note mentions a death that may be somebody else's"]]) {
      const left = people.filter(r => !only || r.org_id === only);
      if (left.length) console.log(`Left for a person to check, never marked here (${why}): ${left.map(r => `${r.org_id} ${r.id}`).join(", ")}\n`);
    }
    if (!plan.size) console.log("Nothing to repair.");
    for (const [org, p] of plan) {
      console.log(`${org}: ${p.deceased.length} to mark deceased, ${p.do_not_contact.length} to mark Do not contact`);
      for (const f of ["deceased", "do_not_contact"]) if (p[f].length) console.log(`  ${f}: ${p[f].join(", ")}`);
      if (!apply) continue;
      const c = await pool.connect();
      try {
        await c.query("BEGIN");
        const done = {};
        for (const f of ["deceased", "do_not_contact"]) {
          done[f] = p[f].length ? (await c.query(`UPDATE donors SET ${f} = true, updated_at = NOW() WHERE org_id = $1 AND id = ANY($2::text[]) AND COALESCE(${f}, false) = false RETURNING id`, [org, p[f]])).rows.map(r => r.id) : [];
        }
        const n = done.deceased.length + done.do_not_contact.length;
        await c.query(`INSERT INTO fin_audit_log (id, org_id, user_id, user_name, actor_kind, action, entity_type, entity_id, changes, summary, record_count, request_method, request_path)
                       VALUES ($1,$2,$3,$4,'system','honor1 flags from imported notes','donor',NULL,$5,$6,$7,'SCRIPT','scripts/ops/honor1-repair.js')`,
          ["al_" + require("crypto").randomBytes(10).toString("hex"), org, ACTOR.id, ACTOR.name, JSON.stringify(done),
           `Marked ${done.deceased.length} deceased and ${done.do_not_contact.length} Do not contact, as their imported notes say`, n]);
        await c.query("COMMIT");
        console.log(`  applied: ${n} changed`);
      } catch (e) { await c.query("ROLLBACK").catch(() => {}); throw e; } finally { c.release(); }
    }
    if (!apply && plan.size) console.log("\nDry run: nothing was changed. Run again with --apply to mark them.");
  } finally { await pool.end(); }
}
main().catch(e => { console.error(e.message); process.exit(1); });
