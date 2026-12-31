// server/db/changes/2026-12-30-fix308.js · FIX-308. WHAT A PERSON'S SEND IS ABOUT, AND WHAT BECAME OF IT.
//
//   about       which email this yes is for ("draft:…", "pledge:…"); null on a yes from before this change
//   outcome     sent · refused · unknown (the mail service was asked and never confirmed it); null while it is going
//   outcome_at  when that was known
//
// Read and written by server/mail/oneSend.js. The build before this one ignores all three.
exports.run = async db => {
  await db.query(`ALTER TABLE send_confirms ADD COLUMN IF NOT EXISTS about TEXT, ADD COLUMN IF NOT EXISTS outcome TEXT, ADD COLUMN IF NOT EXISTS outcome_at TIMESTAMPTZ`);
  await db.query(`CREATE INDEX IF NOT EXISTS send_confirms_about ON send_confirms (org_id, about, created_at DESC) WHERE about IS NOT NULL`);
};
