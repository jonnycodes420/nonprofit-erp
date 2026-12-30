// server/db/changes/2026-12-29-fix123.js · FIX-123. SOMEBODY WHO UNSUBSCRIBED ASKED FOR EMAIL AGAIN.
//
// email_asked_again, one row per ask, written with the unsubscribe it takes off (server/donors/emailAgain.js):
//   emails           the addresses that were stopped and are theirs, in small letters. A read of the email tool leaves an older
//                    unsubscribe for one of these alone (server/core/emailToolOptOuts.js)
//   how, day, note   how they asked (in_person, phone, writing, form), the day, and anything she added
//   unsubscribed_at  when they had unsubscribed, so somebody who shares the address and didn't ask still reads as unsubscribed
exports.run = async db => {
  await db.query(`CREATE TABLE IF NOT EXISTS email_asked_again (
    id TEXT PRIMARY KEY,
    org_id TEXT NOT NULL,
    donor_id TEXT NOT NULL,
    emails TEXT[] NOT NULL DEFAULT '{}',
    how TEXT NOT NULL,
    day DATE NOT NULL,
    note TEXT,
    unsubscribed_at TIMESTAMPTZ,
    created_by TEXT NOT NULL,
    created_by_name TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
  )`);
  await db.query(`CREATE INDEX IF NOT EXISTS email_asked_again_person ON email_asked_again (org_id, donor_id)`);
};
