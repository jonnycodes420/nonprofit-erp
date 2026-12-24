#!/usr/bin/env node
// FIX-91 item 2 · PLEDGES AN IMPORT MAY HAVE MADE DUE ON THE DAY THEY WERE PROMISED. COUNTS ONLY, READ ONLY.
//
// Before FIX-91 a sheet with "Pledge Date" and "Due Date" was read by its first date column, so a pledge was due on the day it
// was promised. The file itself is not kept, so which pledges those are can't be known for certain. This counts, for one org,
// the imported pledges and the ones whose due date looks like a promised day: on or before the day they were imported. It
// prints counts, never a name, an amount or a file name. The session is read-only (Postgres refuses any write) and there is
// no --apply: changing them waits for Jonathan (docs/needs-jonathan/FIX-91.md).
//
//   DATABASE_URL=… node scripts/ops/fix91-pledge-due-readonly.js --org <org id>
"use strict";
const { Client } = require("pg");
const { dbHost } = require("../lib/dbHost");
const DB_URL = process.env.DATABASE_URL, i = process.argv.indexOf("--org"), ORG = i > 0 ? process.argv[i + 1] : null;

async function main() {
  if (!DB_URL || !ORG) { console.error("Set DATABASE_URL and pass --org <org id>."); process.exit(1); }
  const local = /localhost|127\.0\.0\.1/.test(DB_URL);
  const c = new Client({ connectionString: DB_URL, options: "-c default_transaction_read_only=on", ...(local ? {} : { ssl: { rejectUnauthorized: false } }) });
  await c.connect();
  try {
    const ro = (await c.query("SHOW default_transaction_read_only")).rows[0];
    if (ro.default_transaction_read_only !== "on") throw new Error("The session is not read-only, so nothing was read.");
    console.log(`Target DB: ${dbHost(DB_URL)}\nMODE: READ ONLY (Postgres refuses writes)\n`);
    const { isDueHeader, isPledgedOnHeader } = await import("../../shared/pledgeDates.js");
    const org = (await c.query("SELECT id, timezone FROM orgs WHERE id = $1", [ORG])).rows[0];
    if (!org) throw new Error("No such org.");
    const { normalizeTimezone } = require("../../shared/numbers/orgTime"), tz = normalizeTimezone(org.timezone);
    const { rows } = await c.query(
      `SELECT p.import_id, p.status, p.due_date IS NULL AS undated,
              COALESCE(LEFT(p.due_date::text, 10) <= TO_CHAR(p.created_at AT TIME ZONE $2, 'YYYY-MM-DD'), FALSE) AS early,
              COALESCE(p.notes, '') ~ 'Due dates count from' AS chosen
         FROM pledges p WHERE p.org_id = $1 AND (p.idempotency_key LIKE 'sheet:%:pledge' OR p.idempotency_key LIKE 'import:pledge:%')`, [ORG, tz]);
    const early = rows.filter(r => r.early && !r.chosen), say = (label, n) => console.log(`${label}: ${n}`);
    say("Imported pledges", rows.length);
    say("  with no due date", rows.filter(r => r.undated).length);
    say("  due on or before the day it was imported", early.length);
    say("    of those, still open", early.filter(r => r.status === "open").length);
    say("    from this many imports", new Set(early.map(r => r.import_id)).size);
    // The header rows the org's saved mappings kept: how many sheet shapes had both columns, or only the promised day.
    const shapes = (await c.query("SELECT headers FROM import_shape_mappings WHERE org_id = $1", [ORG])).rows
      .map(r => (Array.isArray(r.headers) ? r.headers : Object.values(r.headers || {})).map(h => (h && typeof h === "object" ? h.header || h.name : h)));
    const both = shapes.filter(h => h.some(isPledgedOnHeader) && h.some(isDueHeader)).length, only = shapes.filter(h => h.some(isPledgedOnHeader) && !h.some(isDueHeader)).length;
    say("Saved sheet layouts with a pledge date and a due date", both);
    say("Saved sheet layouts with only a pledge date", only);
    console.log("\nNothing was changed.");
  } finally { await c.end(); }
}
main().catch(e => { console.error(e.message); process.exit(2); });
