// server/db/ddl/landing6.js · LANDING-6 item 6: "In their words" on the website, from /ops.
// The quote, its attribution and the partner logos live in the database, never in the repo (the
// repo is public and customer names never go in it). Additive only, on the init session
// (lock_timeout and retry, schema.js ddlSession). These are site tables, not an org's: no org_id,
// and no org route reads them (server/site/ only).
"use strict";

const ACTOR = `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), created_by TEXT NOT NULL, created_by_name TEXT NOT NULL`;

async function run(pool) {
  // One row, id 'site': the quote shown over the stained glass. Empty words hide the quote.
  await pool.query(`CREATE TABLE IF NOT EXISTS site_partner_quote (
    id TEXT PRIMARY KEY, words TEXT NOT NULL DEFAULT '', gold TEXT NOT NULL DEFAULT '', who TEXT NOT NULL DEFAULT '',
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), ${ACTOR})`);
  // The one real figure in the quote that counts up from 0 as it scrolls in ("$5,000"). Empty: nothing counts.
  await pool.query(`ALTER TABLE site_partner_quote ADD COLUMN IF NOT EXISTS figure TEXT NOT NULL DEFAULT ''`);
  // Each logo keeps the file Jonathan uploaded (original) and the cream PNG the site shows.
  await pool.query(`CREATE TABLE IF NOT EXISTS site_partner_logos (
    id TEXT PRIMARY KEY, alt TEXT NOT NULL, position INT NOT NULL DEFAULT 0,
    original BYTEA NOT NULL, original_type TEXT NOT NULL, original_name TEXT,
    cream BYTEA NOT NULL, width INT NOT NULL, height INT NOT NULL,
    removed_at TIMESTAMPTZ, removed_by TEXT, ${ACTOR})`);
  await pool.query(`CREATE INDEX IF NOT EXISTS site_partner_logos_live ON site_partner_logos (position) WHERE removed_at IS NULL`);
}

module.exports = { run };
