#!/usr/bin/env node
// FIX-100 · A DATABASE'S LAYOUT, BY NAME. READ-ONLY.
//
// /health carries one fingerprint of the layout. When staging's and production's differ on the same build, this prints each
// line behind it (tables, columns, indexes, constraints, triggers, functions), so the two can be compared:
//   DATABASE_URL=… node scripts/ops/schema-layout-readonly.js > one.txt      (the other copy > two.txt)
//   diff one.txt two.txt
// A function is printed as a short code of its text. It reads the database's own catalog in a read-only transaction: no row
// of anyone's is read or printed, and nothing is written. What production's layout holds stays out of the repo and of PRs.
"use strict";
const crypto = require("crypto");
const { Client } = require("pg");
const L = require("../../server/db/layout");

(async () => {
  if (!process.env.DATABASE_URL) { console.error("DATABASE_URL is required."); process.exit(2); }
  const c = new Client({ connectionString: process.env.DATABASE_URL, ...require("../../server/shared/dbTls").poolTls() });
  await c.connect();
  try {
    await c.query("BEGIN READ ONLY");
    const rows = await L.read(c);
    await c.query("COMMIT");
    for (const r of rows) console.log(`${r.kind}\t${r.name}\t${r.kind === "function" ? crypto.createHash("sha256").update(r.def).digest("hex").slice(0, 12) : r.def.replace(/\s+/g, " ")}`);
    console.error(`layout ${L.fingerprint(rows)} · ${rows.length} lines`);
  } finally { await c.end(); }
})().catch(e => { console.error(e.message); process.exit(1); });
