#!/usr/bin/env node
// FIX-294 · MERGES WHOSE TWO RECORDS WERE WRITTEN AS TWO PEOPLE: MR. AND MRS., SR. AND JR. READ ONLY, there is no --apply.
//
// A merge keeps both records as they were (donor_merges). This reads each pair of names the way Data health does now
// (shared/importShape/twoPeople.js) and lists the merges, not undone, where they contradict each other, with how long Undo stays open.
//
// A FLOOR, NOT A COUNT: a person imported before FIX-152 has no title kept, so a merge of two of those can't be told from a real one.
// A merge where only one side had a title isn't listed: it may well be right. It prints record ids and dates, NEVER A NAME.
//
// FOR JONATHAN; NOTHING RUNS IT. A person presses Undo, in Data health.
//   DATABASE_URL=… node scripts/ops/fix294-joined-readonly.js
"use strict";
const { Pool } = require("pg");
const { dbHost } = require("../lib/dbHost");
const { namesOf } = require("../../server/dataHealth/writtenApart");
const DB_URL = process.env.DATABASE_URL, UNDO_DAYS = 30;
if (!DB_URL) { console.error("Set DATABASE_URL."); process.exit(1); }
const n = (k, one, many) => `${k.toLocaleString("en-US")} ${k === 1 ? one : many}`;

async function main() {
  const { writtenAs, saysTwo } = await import("../../shared/importShape/twoPeople.js");
  const pool = new Pool({ connectionString: DB_URL, ssl: /localhost|127\.0\.0\.1/.test(DB_URL) ? false : { rejectUnauthorized: false }, max: 1 });
  const c = await pool.connect();
  try {
    console.log(`Target DB: ${dbHost(DB_URL)}`);
    console.log("MODE: READ ONLY (no writes)\n");
    await c.query("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY");
    const { rows } = await c.query("SELECT id, org_id, kept_id, merged_id, kept_before, merged_before, bulk, created_at FROM donor_merges WHERE undone_at IS NULL ORDER BY org_id, created_at, id");
    const said = d => { const [name, ...others] = namesOf(d); return writtenAs(name, others); };
    const two = rows.filter(m => m.kept_before && m.merged_before && saysTwo(said(m.kept_before), said(m.merged_before)) === "two");
    console.log(`${n(rows.length, "merge", "merges")} read. ${two.length.toLocaleString("en-US")} joined two people.`);
    let org = null;
    for (const m of two) {
      if (m.org_id !== org) console.log(`${org = m.org_id}: ${two.filter(x => x.org_id === org).length}`);
      const left = Math.ceil(UNDO_DAYS - (Date.now() - new Date(m.created_at)) / 864e5);
      console.log(`  merge ${m.id}, ${new Date(m.created_at).toISOString().slice(0, 10)}, ${m.bulk ? "with others in one press" : "by hand"}: kept ${m.kept_id}, merged in ${m.merged_id}. ${left > 0 ? `Undo is open for ${n(left, "more day", "more days")}` : "Undo is over"}`);
    }
    console.log("\nThis is a floor, not a count. Nothing was changed. A person presses Undo, in Data health.");
  } finally { c.release(); await pool.end(); }
}
main().catch(e => { console.error(e.code || e.name, String(e.message).slice(0, 200)); process.exit(1); });
