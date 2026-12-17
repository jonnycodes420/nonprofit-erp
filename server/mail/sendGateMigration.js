// SEND-GATE-1 (27 Oct 2026): A DONOR GETS AUTOMATIC EMAIL ONLY IF THE ORG
// TURNED IT ON FOR THEM.
//
// The schema for the per-person switch, the blocked lines and the staff
// confirms. db.js runs this in its schema init (which runs when db.js
// changes). Every column and table is IF NOT EXISTS.
//
// Every person in every org starts with auto_email false. That is the
// column's default: adding it was the change, and nothing else sets it.
//
// ORG-1: the one deploy data change (27 Oct 2026, keyed 'send-gate-1' in
// `steward_once`) ran once on every database that had people in it, and is
// gone from here. It turned the switch on for one org's recent recipients, by
// that org's id. On a new database there is nobody to turn on.

async function sendGateSchema(pool) {
  await pool.query(`ALTER TABLE donors ADD COLUMN IF NOT EXISTS auto_email BOOLEAN NOT NULL DEFAULT false`);
  await pool.query(`ALTER TABLE donors ADD COLUMN IF NOT EXISTS auto_email_by TEXT`);
  await pool.query(`ALTER TABLE donors ADD COLUMN IF NOT EXISTS auto_email_by_name TEXT`);
  await pool.query(`ALTER TABLE donors ADD COLUMN IF NOT EXISTS auto_email_at TIMESTAMPTZ`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_donors_auto_email ON donors (org_id, LOWER(email)) WHERE auto_email = true`);
  // One row per automatic message the gate stopped. `payload` is the exact
  // message (Steward's tags stripped), so Send sends THAT message once.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS mail_blocked (
      id TEXT PRIMARY KEY,
      org_id TEXT NOT NULL REFERENCES orgs(id),
      donor_id TEXT,
      kind TEXT,
      what TEXT NOT NULL,
      subject TEXT,
      payload JSONB NOT NULL,
      dedupe_key TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      created_by TEXT NOT NULL DEFAULT 'system:send-gate',
      created_by_name TEXT DEFAULT 'Steward',
      sent_at TIMESTAMPTZ,
      sent_by TEXT,
      sent_by_name TEXT
    )`);
  await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS mail_blocked_dedupe ON mail_blocked (org_id, dedupe_key)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_mail_blocked_donor ON mail_blocked (org_id, donor_id, created_at DESC)`);
  // A staff click recorded for one exact message: the recipient it was for,
  // used once. A manual send carries its id; the gate consumes it.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS send_confirms (
      id TEXT PRIMARY KEY,
      org_id TEXT NOT NULL REFERENCES orgs(id),
      recipient TEXT NOT NULL,
      what TEXT,
      created_by TEXT NOT NULL,
      created_by_name TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      used_at TIMESTAMPTZ
    )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS steward_once (key TEXT PRIMARY KEY, ran_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), detail JSONB)`);
}

// SEND-GATE-2 (28 Oct 2026): WHICH EMAILS STEWARD SENDS ON ITS OWN.
//   org_mail_types   one row per org and email type the director has ever
//                    switched (mailTypes.js names the types). No row is "Off
//                    since created". Only routes/mailTypes.js writes it, with
//                    a confirm to turn one on (tests/send-gate-2.test.js).
//   donors.auto_email_never   the donor's own Never. With auto_email (Always
//                    include) it makes three choices; neither is "Follows
//                    your settings". The mapping is the column itself: switch
//                    on was auto_email = true and stays Always include.
//   mail_skips       Skip this person, for one email type, for 7 days.
//   auto_mail_sent   every automatic email that went, with what it said.
//   mail_blocked     gains why it was held, and which email it was.
async function sendGate2Schema(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS org_mail_types (
      org_id TEXT NOT NULL REFERENCES orgs(id),
      type_key TEXT NOT NULL,
      is_on BOOLEAN NOT NULL DEFAULT false,
      audience TEXT NOT NULL DEFAULT 'everyone' CHECK (audience IN ('everyone','chosen')),
      set_at TIMESTAMPTZ,
      set_by TEXT,
      set_by_name TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      created_by TEXT NOT NULL,
      created_by_name TEXT,
      PRIMARY KEY (org_id, type_key)
    )`);
  await pool.query(`ALTER TABLE donors ADD COLUMN IF NOT EXISTS auto_email_never BOOLEAN NOT NULL DEFAULT false`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_donors_auto_email_never ON donors (org_id) WHERE auto_email_never = true`);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS mail_skips (
      id TEXT PRIMARY KEY,
      org_id TEXT NOT NULL REFERENCES orgs(id),
      type_key TEXT NOT NULL,
      donor_id TEXT NOT NULL,
      until TIMESTAMPTZ NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      created_by TEXT NOT NULL,
      created_by_name TEXT
    )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_mail_skips ON mail_skips (org_id, type_key, donor_id, until)`);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS auto_mail_sent (
      id TEXT PRIMARY KEY,
      org_id TEXT NOT NULL REFERENCES orgs(id),
      type_key TEXT NOT NULL,
      kind TEXT,
      donor_id TEXT,
      subject TEXT,
      html TEXT,
      sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      created_by TEXT NOT NULL DEFAULT 'system:send-gate',
      created_by_name TEXT DEFAULT 'Steward'
    )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_auto_mail_sent ON auto_mail_sent (org_id, sent_at DESC)`);
  await pool.query(`ALTER TABLE mail_blocked ADD COLUMN IF NOT EXISTS held_reason TEXT`);
  await pool.query(`ALTER TABLE mail_blocked ADD COLUMN IF NOT EXISTS type_key TEXT`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_mail_blocked_open ON mail_blocked (org_id, created_at DESC) WHERE sent_at IS NULL`);
}

// The deploy change, once: nothing is turned on. It only counts, per org, the
// email types on (none) and the people already set to Always include, so the
// REPORT and the boot log list every org it touched.
async function sendGate2DeployChange(pool) {
  const claim = await pool.query(`INSERT INTO steward_once (key) VALUES ('send-gate-2') ON CONFLICT (key) DO NOTHING RETURNING key`);
  if (!claim.rowCount) return { ran: false };
  const perOrg = (await pool.query(
    `SELECT o.id AS org_id,
            (SELECT COUNT(*)::int FROM org_mail_types t WHERE t.org_id = o.id AND t.is_on) AS types_on,
            (SELECT COUNT(*)::int FROM donors d WHERE d.org_id = o.id AND d.deleted_at IS NULL AND d.auto_email) AS always_include,
            (SELECT COUNT(*)::int FROM donors d WHERE d.org_id = o.id AND d.deleted_at IS NULL AND NOT d.auto_email) AS follows
       FROM orgs o ORDER BY o.id`)).rows;
  await pool.query(`UPDATE steward_once SET detail = $1 WHERE key = 'send-gate-2'`, [JSON.stringify({ perOrg })]);
  return { ran: true, perOrg };
}

module.exports = { sendGateSchema, sendGate2Schema, sendGate2DeployChange };
