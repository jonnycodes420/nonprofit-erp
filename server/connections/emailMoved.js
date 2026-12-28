// server/connections/emailMoved.js · CONNECT-5. WHAT LAST CAME THROUGH AN EMAIL TOOL, WHICH IS NOT WHEN IT WAS LAST READ.
//
// The walk of 16 Dec found "Moving · 0 records updated" beside "Nothing has been sent from it yet": the card took a read
// that brought nothing as a movement. Three things are one: people's records updated, people added to the list, and a
// campaign read back. The last read's own counts answer when they are not zero; otherwise the lines a read leaves on
// people's timelines and the campaigns on file do. None of them: nothing has moved yet.
"use strict";
const { agoWords } = require("../../shared/numbers/ago");   // FIX-72 item 1: the one relative day

const MINUTES = 10 * 60000;   // one read's worth: its lines are written within it

// `campaigns`: cards.js's own rows, { provider, readAt }.
async function emailMoved(query, orgId, rows, campaigns) {
  const out = {};
  for (const r of rows) {
    const at = r.last_synced_at, updated = Number(r.last_updated_count) || 0, sent = Number(r.last_pushed_count) || 0;
    if (at && updated) { out[r.provider] = { at, count: updated, one: "person updated from it", many: "people updated from it" }; continue; }
    if (at && sent) { out[r.provider] = { at, count: sent, one: "person kept on the list there", many: "people kept on the list there" }; continue; }
    const by = `system:email-marketing/${r.provider}`;
    const [m] = await query(
      `WITH newest AS (SELECT MAX(created_at) AS at FROM interactions WHERE org_id = ? AND created_by = ?)
       SELECT newest.at, COUNT(DISTINCT i.donor_id)::int AS n
         FROM newest JOIN interactions i ON i.org_id = ? AND i.created_by = ? AND i.created_at > newest.at - INTERVAL '10 minutes'
        GROUP BY newest.at`, [orgId, by, orgId, by]);
    const read = campaigns.filter(c => c.provider === r.provider && c.readAt).map(c => new Date(c.readAt).getTime());
    const newest = read.length ? Math.max(...read) : 0, people = m && m.at ? new Date(m.at).getTime() : 0;
    if (people && people > newest - MINUTES) out[r.provider] = { at: m.at, count: m.n, one: "person updated from it", many: "people updated from it" };
    else if (newest) out[r.provider] = { at: new Date(newest).toISOString(), count: read.filter(t => t > newest - MINUTES).length, one: "campaign read back", many: "campaigns read back" };
  }
  return out;
}

// FIX-64 item 6. THE CARD'S OWN SENTENCE, ONCE. The pill said "Set up, nothing has moved yet" and the line under it said
// "Connected. Nothing has been sent from it yet": two answers to one question. The line never says Connected; it says what
// has come through, or that nothing is moving and why. cards.js puts it on the card and status.js repeats it.
// `moved`: what emailMoved found, or null. `days`: since the last campaign; `quiet`: longer than its usual gap.
// FIX-160 `note`: what the last read didn't finish (a tag, or people still to go), because nobody is watching at night.
function emailSentence({ note = null, ...of }) { return ownLine(of) + (note && of.mapped ? ` ${note}` : ""); }
function ownLine({ mapped, noun = "audience", pushOn, moved, campaigns = 0, days = null, quiet = false }) {
  if (!mapped) return `Set up, and reading nothing yet. Choose which ${noun} to read from.`;
  const off = pushOn ? "" : " Adding people is off.";
  if (quiet) return `Nothing has gone out through it for ${days} days. That is either a quiet spell or a newsletter that has stopped.${off}`;
  if (campaigns) return `${campaigns} campaign${campaigns === 1 ? "" : "s"} read back${days === null ? "" : `, the last one ${agoWords(days)}`}.${off}`;
  if (moved) return `No campaign has been sent from it yet, so there are no opens or clicks to read.${off}`;
  return pushOn ? "Set up. Nothing has moved yet: nobody has been added, and no campaign has been sent from it to read back."
    : "Set up. Nothing is moving: adding people is off, and no campaign has been sent from it to read back.";
}

module.exports = { emailMoved, emailSentence };
