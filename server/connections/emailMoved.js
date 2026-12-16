// server/connections/emailMoved.js · CONNECT-5. WHAT LAST CAME THROUGH AN EMAIL TOOL, WHICH IS NOT WHEN IT WAS LAST READ.
//
// The walk of 16 Dec found "Moving · 0 records updated" beside "Nothing has been sent from it yet": the card took a read
// that brought nothing as a movement. Three things are one: people's records updated, people added to the list, and a
// campaign read back. The last read's own counts answer when they are not zero; otherwise the lines a read leaves on
// people's timelines and the campaigns on file do (one read's worth: ten minutes back from the newest). None of them: nothing has moved yet.
"use strict";

async function emailMoved(query, orgId, rows) {
  const out = {};
  for (const r of rows) {
    const at = r.last_synced_at, updated = Number(r.last_updated_count) || 0, sent = Number(r.last_pushed_count) || 0;
    if (at && updated) { out[r.provider] = { at, count: updated, one: "record updated", many: "records updated" }; continue; }
    if (at && sent) { out[r.provider] = { at, count: sent, one: "person kept on the list", many: "people kept on the list" }; continue; }
    const [m] = await query(
      `WITH moved AS (
         SELECT created_at AS at, donor_id AS who, 'record' AS what FROM interactions WHERE org_id = ? AND created_by = ?
         UNION ALL
         SELECT created_at, id, 'campaign' FROM email_marketing_campaigns WHERE org_id = ? AND provider = ? AND sent_at IS NOT NULL),
       newest AS (SELECT MAX(at) AS at FROM moved)
       SELECT newest.at, COUNT(DISTINCT who) FILTER (WHERE what = 'record')::int AS records,
              COUNT(DISTINCT who) FILTER (WHERE what = 'campaign')::int AS campaigns
         FROM newest JOIN moved ON moved.at > newest.at - INTERVAL '10 minutes'
        GROUP BY newest.at`, [orgId, `system:email-marketing/${r.provider}`, orgId, r.provider]);
    if (!m || !m.at) continue;
    out[r.provider] = m.records ? { at: m.at, count: m.records, one: "record updated", many: "records updated" }
      : { at: m.at, count: m.campaigns, one: "campaign read back", many: "campaigns read back" };
  }
  return out;
}

module.exports = { emailMoved };
