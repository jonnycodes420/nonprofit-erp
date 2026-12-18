// server/db/ddl/builds/2026-12-18-donor1.js · DONOR-1. PUBLIC PAGES AND THE FOUR LOOKS.
//
// Additive only. `pool` is part7's DDL session (a short lock_timeout and a retry). No row is written here.
//
//   portal_settings.brand_ground     the dark ground of the Evening and Bold looks (Brand and photos' "Ground");
//                                    Accent, Button and Paper are the columns Classic already reads
//   portal_settings.logo_light_url   the light version of the logo, for a dark look
//   orgs.full_gift_line              the org's own "100% goes to…" sentence; empty means no such line on any page
//   media_items.faces_confirmed_at   when the person who uploaded a photo confirmed they may post the faces in it
//   media_items.faces_confirmed_by   who confirmed it (a user id)
//   template_folders                 Templates' saved folders: a name and the catalog ids put in it
async function run(pool) {
  await pool.query(`ALTER TABLE portal_settings ADD COLUMN IF NOT EXISTS brand_ground TEXT`);
  await pool.query(`ALTER TABLE portal_settings ADD COLUMN IF NOT EXISTS logo_light_url TEXT`);
  await pool.query(`ALTER TABLE orgs ADD COLUMN IF NOT EXISTS full_gift_line TEXT`);
  await pool.query(`ALTER TABLE media_items ADD COLUMN IF NOT EXISTS faces_confirmed_at TIMESTAMPTZ`);
  await pool.query(`ALTER TABLE media_items ADD COLUMN IF NOT EXISTS faces_confirmed_by TEXT`);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS template_folders (
      id TEXT PRIMARY KEY,
      org_id TEXT NOT NULL REFERENCES orgs(id),
      name TEXT NOT NULL,
      items JSONB NOT NULL DEFAULT '[]'::jsonb,
      created_by TEXT NOT NULL,
      created_by_name TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_template_folders_org ON template_folders(org_id, created_at)`);
}
module.exports = { run };
