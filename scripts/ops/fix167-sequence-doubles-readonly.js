#!/usr/bin/env node
// FIX-167 · SEQUENCE EMAILS THAT WENT TWICE, OR FROM ANOTHER TRACK, COUNTED BY ORG.
//
// Until FIX-167 the older hourly job also sent the builder's sequences. Each job writes its own kind of line on the person's
// timeline: the older one "Sequence: Welcome: Step 2: Subject", the builder's "Sequence: Welcome, step 2, turned on by …".
// This reads those lines and sequence_sends, and counts people. An email whose subject was changed since can't be placed; it is
// counted apart and never guessed.
//
// READ ONLY: the session is read-only before the first SELECT, and there is no --apply. It prints org ids and counts. No names,
// emails, subjects or sequence names.
//
//   DATABASE_URL=… node scripts/ops/fix167-sequence-doubles-readonly.js
"use strict";
const { Pool } = require("pg");
if (!process.env.DATABASE_URL) { console.error("Set DATABASE_URL."); process.exit(1); }
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1, ssl: /localhost|127\.0\.0\.1|\.internal/.test(process.env.DATABASE_URL) ? false : { rejectUnauthorized: false } });
(async () => {
  const db = await pool.connect(), q = async (s, a) => (await db.query(s, a)).rows;
  await db.query("SET default_transaction_read_only = on"); await db.query("SET statement_timeout = '60s'");
  const seqs = await q(`SELECT id, org_id, name, status, tracks FROM sequences WHERE jsonb_typeof(tracks) = 'array'`);
  console.log(`Sequences made in the builder: ${seqs.length}, on now: ${seqs.filter(s => s.status === "active").length}, organizations: ${new Set(seqs.map(s => s.org_id)).size}`);
  const total = { twice: 0, wrong: 0, unplaced: 0 };
  for (const org of [...new Set(seqs.map(s => s.org_id))].sort()) {
    const n = { emails: 0, twice: new Set(), twiceEmails: 0, wrong: new Set(), wrongEmails: 0, offHours: 0, unplaced: 0 }, mine = seqs.filter(s => s.org_id === org);
    const [{ zone }] = await q(`SELECT COALESCE(NULLIF(timezone, ''), 'America/New_York') AS zone FROM orgs WHERE id = $1`, [org]);
    for (const s of mine) {
      const steps = await q(`SELECT step_order, track_key, subject FROM sequence_steps WHERE sequence_id = $1`, [s.id]);
      const track = new Map((await q(`SELECT donor_id, track_key FROM sequence_enrollments WHERE sequence_id = $1`, [s.id])).map(r => [r.donor_id, r.track_key]));
      const sent = new Set((await q(`SELECT donor_id, subject FROM sequence_sends WHERE sequence_id = $1 AND status = 'sent' AND id NOT LIKE 'ss_fix167_%'`, [s.id])).map(r => r.donor_id + "\n" + r.subject));
      const head = `Sequence: ${s.name}: Step `, seen = new Map(), noTrack = new Map();
      // Two sequences of one name in one organization would each claim the other's lines, so only the people on this one count.
      for (const r of await q(`SELECT donor_id, note, EXTRACT(ISODOW FROM created_at AT TIME ZONE $4)::int AS dow, EXTRACT(HOUR FROM created_at AT TIME ZONE $4)::int AS hour
          FROM interactions WHERE org_id = $1 AND type = 'email' AND left(note, length($2)) = $2 AND donor_id = ANY($3)`, [org, head, [...track.keys()], zone])) {
        const subject = r.note.slice(head.length).replace(/^\d+: /, ""), k = r.donor_id + "\n" + subject, own = track.get(r.donor_id);
        n.emails++;
        if (r.dow > 5 || r.hour < 8 || r.hour >= 11) n.offHours++;
        seen.set(k, (seen.get(k) || 0) + 1);
        const at = steps.filter(x => x.subject === subject);
        if (!at.length) n.unplaced++;
        else if (!own) { const t = noTrack.get(r.donor_id) || new Set(); for (const x of at) if (x.track_key) t.add(x.track_key); noTrack.set(r.donor_id, t); }
        else if (at.every(x => x.track_key && x.track_key !== own)) { n.wrong.add(r.donor_id); n.wrongEmails++; }
      }
      // Joined from the profile, so no track was kept: wrong when their emails came from more than one.
      for (const [d, t] of noTrack) if (t.size > 1) { n.wrong.add(d); n.wrongEmails += t.size - 1; }
      for (const [k, times] of seen) { const extra = times - 1 + (sent.has(k) ? 1 : 0); if (extra > 0) { n.twice.add(k.split("\n")[0]); n.twiceEmails += extra; } }
    }
    total.twice += n.twice.size; total.wrong += n.wrong.size; total.unplaced += n.unplaced;
    console.log(`${org}: ${n.emails} sent by the older job · twice: ${n.twice.size} people, ${n.twiceEmails} extra emails · from another track: ${n.wrong.size} people, ${n.wrongEmails} emails · outside weekday mornings: ${n.offHours} · subject changed since, can't be placed: ${n.unplaced}`);
  }
  // The Earlier sequences too: the same step written twice for one person, which only two workers at once would do.
  const [e] = await q(`SELECT COUNT(DISTINCT donor_id)::int AS people, COALESCE(SUM(n - 1), 0)::int AS extra FROM (
      SELECT i.donor_id, i.note, COUNT(*) AS n FROM interactions i JOIN sequences s ON s.org_id = i.org_id AND s.tracks IS NULL AND left(i.note, length(s.name) + 17) = 'Sequence: ' || s.name || ': Step '
       WHERE i.type = 'email' GROUP BY i.donor_id, i.note, i.date HAVING COUNT(*) > 1) x`);
  console.log(`Earlier sequences, the same email twice in one day: ${e.people} people, ${e.extra} extra emails`);
  console.log(total.twice + total.wrong + e.people ? "Some people were sent an email twice or one written for another track." : total.unplaced ? "Nobody was found who was sent an email twice or one written for another track." : "Nobody was sent an email twice or one written for another track.");
  if (total.unplaced) console.log(`${total.unplaced} emails couldn't be placed, because their subject was changed since. So the real number may be higher.`);
  db.release(); await pool.end();
})().catch(e => { console.error("Could not count:", e.message); process.exit(1); });
