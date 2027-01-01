// tests/lib/rowsFromBefore.js · FIX-283. A ROW ABOUT SOMEBODY ERASED, AS THE TABLES HELD IT BEFORE THE RULES IN server/erasure/everyTable.js.
//
// The screens and the repair scripts still have to read such rows, so a check plants one: this one statement, on this one table, with
// only that rule off, in a transaction that puts it back. Every other trigger runs. It is never how a check gets past a rule it is about.
"use strict";
const { Client } = require("pg");
const RULES = ["trg_erased_saves_nothing", "trg_erased_audit_line", "trg_erased_row_stays_blank"];

async function plant(table, sql, params) {
  const c = new Client({ connectionString: process.env.DATABASE_URL, ssl: process.env.DB_SSL === "disable" ? false : { rejectUnauthorized: false } });
  await c.connect();
  try {
    await c.query("BEGIN");
    const on = (await c.query("SELECT tgname FROM pg_trigger WHERE tgrelid = $1::regclass AND tgname = ANY($2)", [table, RULES])).rows.map(r => r.tgname);
    for (const t of on) await c.query(`ALTER TABLE ${table} DISABLE TRIGGER ${t}`);
    const { rows } = await c.query(sql, params);
    for (const t of on) await c.query(`ALTER TABLE ${table} ENABLE TRIGGER ${t}`);
    await c.query("COMMIT");
    return rows;
  } finally { await c.end(); }   // an error closes the connection, and Postgres undoes all of it
}
module.exports = { plant };
