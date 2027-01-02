#!/usr/bin/env node
// FIX-307 · MERGES THAT MAY HAVE JOINED TWO PEOPLE. READ ONLY, there is no --apply.
//
// Reads each merge not undone the way Data health judges a pair now, and lists the ones where the two first names or the two middle
// names may be two people's, or one name is a couple's (server/dataHealth/mayBeTwo.js), or where two records now in one had been marked "Not a duplicate".
// Some on the list will be one person written two ways. It prints record ids and dates, NEVER A NAME.
// Mr. and Mrs., Sr. and Jr. are in fix294-joined-readonly.js. People an import joined are in neither.
//
// FOR JONATHAN; NOTHING RUNS IT. A person decides, and presses Undo in Data health.
//   DATABASE_URL=… node scripts/ops/fix307-joined-readonly.js
"use strict";
const { Pool } = require("pg");
const { dbHost } = require("../lib/dbHost");
const { mayBeTwo, MIDDLES, COUPLE } = require("../../server/dataHealth/mayBeTwo");
const DB_URL = process.env.DATABASE_URL, UNDO_DAYS = 30;
if (!DB_URL) { console.error("Set DATABASE_URL."); process.exit(1); }
const n = (k, one, many) => `${k.toLocaleString("en-US")} ${k === 1 ? one : many}`;

async function main() {
  const { surelyOneFirst } = await import("../../shared/nearNames.js");
  const pool = new Pool({ connectionString: DB_URL, ssl: /localhost|127\.0\.0\.1/.test(DB_URL) ? false : { rejectUnauthorized: false }, max: 1 });
  const c = await pool.connect();
  try {
    console.log(`Target DB: ${dbHost(DB_URL)}`);
    console.log("MODE: READ ONLY (no writes)\n");
    await c.query("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY");
    const { rows } = await c.query("SELECT id, org_id, kept_id, merged_id, kept_before, merged_before, bulk, created_at FROM donor_merges WHERE undone_at IS NULL ORDER BY org_id, created_at DESC, id");
    const { rows: nos } = await c.query("SELECT key, created_at FROM data_health_dismissals WHERE kind = 'pair'");
    // the merges that brought a record to where it is now
    const into = new Map(rows.map(m => [m.merged_id, m]));
    const way = id => { const been = new Set(), through = []; while (into.has(id) && !been.has(id)) { been.add(id); through.push(into.get(id)); id = into.get(id).kept_id; } return { id, through }; };
    const against = new Set();
    for (const no of nos) {
      const [a, b] = no.key.split("|").map(way);
      if (a.id === b.id) for (const m of [...a.through, ...b.through]) if (new Date(m.created_at) > new Date(no.created_at)) against.add(m.id);
    }
    const found = [];
    for (const m of rows) {
      const earlier = d => rows.filter(x => x.merged_before && x.kept_id === d.id && new Date(x.created_at) < new Date(m.created_at)).map(x => x.merged_before);
      const why = m.kept_before && m.merged_before && mayBeTwo({ ...m.kept_before, id: m.kept_id }, { ...m.merged_before, id: m.merged_id }, surelyOneFirst, earlier);
      const said = [why && (why === MIDDLES ? "two middle names" : why === COUPLE ? "a couple's record with one person's" : "two first names"), against.has(m.id) && "marked Not a duplicate before"].filter(Boolean).join(", ");
      if (said) found.push({ ...m, said });
    }
    console.log(`${n(rows.length, "merge", "merges")} read. ${found.length.toLocaleString("en-US")} may have joined two people, ${found.filter(m => m.bulk).length.toLocaleString("en-US")} of them with others in one press.`);
    let org = null;
    for (const m of found) {
      if (m.org_id !== org) console.log(`${org = m.org_id}: ${found.filter(x => x.org_id === org).length}`);
      const left = Math.ceil(UNDO_DAYS - (Date.now() - new Date(m.created_at)) / 864e5);
      console.log(`  merge ${m.id}, ${new Date(m.created_at).toISOString().slice(0, 10)}, ${m.bulk ? "with others in one press" : "by hand"}: kept ${m.kept_id}, merged in ${m.merged_id}. ${m.said}. ${left > 0 ? `Undo is open for ${n(left, "more day", "more days")}` : "Undo is over"}`);
    }
    console.log("\nSome of these are one person. Nothing was changed. A person looks, and presses Undo in Data health.");
  } finally { c.release(); await pool.end(); }
}
main().catch(e => { console.error(e.code || e.name, String(e.message).slice(0, 200)); process.exit(1); });
