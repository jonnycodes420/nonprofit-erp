// scripts/ops/stagingStoppedCampaign.js · FIX-201: an email that stopped partway, for the fleet to read. staging-seed.js makes one on a
// rebuild, and `--stopped-campaign-only` makes one alone. Safe to repeat. A module, not a command: it writes only through the query
// it is handed, and it mails nobody: it is stopped from the start, with no job, and only a person's press sends the rest.
"use strict";

// Only people at addresses that can belong to nobody (reserved for examples and tests), so even a press reaches no one.
const NOBODY = `LOWER(TRIM(email)) ~ '@([a-z0-9-]+\\.)*(example|invalid|test|localhost)$|@([a-z0-9-]+\\.)*example\\.(com|org|net)$'`;
const NAME = "Practice letter", HAD = 5, ALL = 12;
async function stoppedCampaign({ q, org }) {
  const by = "'system:staging-seed','Staging seed'", id = `camp_${org}_stopped`, words = { name: NAME, subject: "News from the garden", preheader: null, body: "<p>The garden opens in April.</p>", email_blocks: null };
  if ((await q(`SELECT 1 FROM campaign_sends WHERE org_id = $1 AND campaign_id = $2 AND state = 'stopped' AND ended_at IS NULL`, [org, id])).length) return { ok: true, made: 0, sentence: "an email that stopped partway is there." };
  const people = await q(`SELECT DISTINCT ON (LOWER(TRIM(email))) id, email FROM donors WHERE org_id = $1 AND deleted_at IS NULL AND erased_at IS NULL AND deceased IS NOT TRUE AND ${NOBODY} ORDER BY LOWER(TRIM(email)), id LIMIT ${ALL}`, [org]);
  if (people.length <= HAD) return { ok: false, made: 0, sentence: `only ${people.length} people have an address that is nobody's, so the stopped email was not made.` };
  await q(`DELETE FROM campaign_sends WHERE org_id = $1 AND campaign_id = $2`, [org, id]);
  await q(`DELETE FROM campaign_recipients WHERE org_id = $1 AND campaign_id = $2`, [org, id]);
  await q(`DELETE FROM campaigns WHERE org_id = $1 AND id = $2`, [org, id]);
  await q(`INSERT INTO campaigns (id,org_id,name,type,status,subject,body,segment,created_by,created_by_name) VALUES ($1,$2,$3,'email','sending',$4,$5,$6,${by})`,
    [id, org, NAME, words.subject, words.body, JSON.stringify({ mode: "manual", donorIds: people.map(p => p.id) })]);
  for (const [i, p] of people.slice(0, HAD).entries()) await q(`INSERT INTO campaign_recipients (id,org_id,campaign_id,donor_id,email,address_key,sent_at) VALUES ($1,$2,$3,$4,$5,LOWER(TRIM($5)),NOW() - INTERVAL '3 hours')`, [`cr_${id}_${i}`, org, id, p.id, p.email]);
  await q(`INSERT INTO campaign_sends (id,org_id,campaign_id,state,people,left_out,words,emails,moved_at,stopped_at,stopped_why,created_at,created_by,created_by_name)
           VALUES ($1,$2,$3,'stopped',$4::jsonb,'[]'::jsonb,$5::jsonb,$6,NOW() - INTERVAL '3 hours',NOW() - INTERVAL '1 hour','too_late',NOW() - INTERVAL '3 hours',${by})`,
    [`cs_${id}`, org, id, JSON.stringify(people.map(p => p.id)), JSON.stringify(words), people.length]);
  return { ok: true, made: 1, sentence: `"${NAME}" stopped partway: ${HAD} people had it, ${people.length - HAD} haven't.` };
}
module.exports = { stoppedCampaign };
