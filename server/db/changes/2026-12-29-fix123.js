// server/db/changes/2026-12-29-fix123.js · FIX-123. SOMEBODY WHO UNSUBSCRIBED ASKED FOR EMAIL AGAIN.
//
// email_asked_again, one row per ask, written with the unsubscribe it takes off (server/donors/emailAgain.js):
//   emails           the addresses that were stopped and are theirs, in small letters. A read of the email tool leaves an older
//                    unsubscribe for one of these alone (server/core/emailToolOptOuts.js)
//   how, day, note   how they asked (in_person, phone, writing, form), the day, and anything she added
//   unsubscribed_at  when they had unsubscribed, so somebody who shares the address and didn't ask still reads as unsubscribed
//
// email_said_no, one row each time a person said no to email themselves (server/core/ownNo.js), marked already or not:
//   kind             unsubscribed, or spam: they marked an email as spam
//   at               when it reached Steward
//   source           as the line about the address had it: campaign, sequence, webhook, import:<id>
//   said_from, tool, day   the link, the email tool (which, and the day it gives), or a file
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
  await db.query(`CREATE TABLE IF NOT EXISTS email_said_no (
    id TEXT PRIMARY KEY,
    org_id TEXT NOT NULL,
    donor_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    at TIMESTAMPTZ NOT NULL,
    source TEXT,
    said_from TEXT,
    tool TEXT,
    day DATE,
    created_by TEXT NOT NULL DEFAULT 'system:unsubscribe',
    created_by_name TEXT NOT NULL DEFAULT 'Steward',
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
  )`);
  await db.query(`CREATE INDEX IF NOT EXISTS email_said_no_person ON email_said_no (org_id, donor_id)`);
};
