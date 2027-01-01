// server/outreach/campaignTurnOn.js · COMMS-1 item 1. WHERE CAMPAIGN EMAILS
// ARE TURNED ON.
//
// Muse's walk (Comm 2): a campaign to 1,218 people said "0 can get this email:
// 1,213 wait until Campaign emails are on", and nothing on that screen said
// where they are turned on, or what turning them on means. Wherever the
// audience waits on that switch, the answer now carries one sentence and,
// for an admin (only an admin can turn it on: POST /mail-types/:key is
// requireAdmin), the link to the switch. Anyone else is told to ask an admin.
//
// Turning it on sends nothing: it lets a campaign reach people when someone
// presses Send or Schedule on it (mailTypes.js, the "campaign" type).
"use strict";

const SETTINGS_HREF = "/app/settings?section=automatic";
const OFF_SENTENCE = "Campaign emails are off for your organization.";
const LINK_LABEL = "Turn them on in Settings → Automatic email";
const ASK = "Ask an admin to turn them on.";

// The note for one viewer, or null when campaign emails are not what's waiting.
function turnOnNote({ off, isAdmin }) {
  if (!off) return null;
  return isAdmin
    ? { sentence: OFF_SENTENCE, link: { label: LINK_LABEL, href: SETTINGS_HREF }, ask: null }
    : { sentence: OFF_SENTENCE, link: null, ask: ASK };
}

// Is the org's Campaign emails switch off? (org_mail_types, as sendGate reads it.)
async function campaignEmailsOff(query, orgId) {
  const [r] = await query(`SELECT is_on FROM org_mail_types WHERE org_id = ? AND type_key = 'campaign'`, [orgId]);
  return !(r && r.is_on === true);
}

// ── FIX-322 · SEND TURNS THEM ON ────────────────────────────────────────────
// For an admin whose email waits only on this switch: { audience, others }. `audience` is who gets campaign emails once it
// is on (her saved choice, else everyone), and the box's Yes passes it to the one write, POST /mail-types/campaign.
// `others` are the scheduled emails that would then also go, each at its own time, so the box can name them. Null for
// everybody else, and for Steward's own staff, who never turn one on. Reading only.
async function sendTurnsOn(query, req, orgGate, campaignId = null) {
  if (!(orgGate && orgGate.send)) return null;
  const { orgId, userId } = req.user;
  const [type] = await query("SELECT is_on, audience FROM org_mail_types WHERE org_id = ? AND type_key = 'campaign'", [orgId]);
  if (type && type.is_on === true) return null;
  if (!(await require("../auth/access").isAdminHere(req))) return null;
  if (!(await require("../core/campaignApproval").theirOwn(query, userId))) return null;
  const others = await query(`SELECT id, name, scheduled_at FROM campaigns WHERE org_id = ? AND status = 'scheduled' AND retired_at IS NULL AND id <> ?
    ORDER BY scheduled_at, id`, [orgId, String(campaignId || "")]);
  return { audience: (type && type.audience) || "everyone", others: others.map(c => ({ id: c.id, name: c.name, at: c.scheduled_at })) };
}
// Her yes was to the emails the box named. One scheduled since, or moved to another time, is named before anything is turned
// on: this answers the list as it is now, or null when the box said it all. Asked right before the write (POST /mail-types/campaign).
async function unnamed(query, req, { campaignId = null, others } = {}) {
  const now = await sendTurnsOn(query, req, { send: true }, campaignId), key = o => `${o.id} ${o.at ? new Date(o.at).getTime() : ""}`;
  const named = new Set((Array.isArray(others) ? others : []).filter(Boolean).map(key));
  return now && now.others.some(o => !named.has(key(o))) ? now : null;
}

const isAdminReq = req => !!(req && req.user && req.user.role === "admin");

module.exports = { turnOnNote, campaignEmailsOff, sendTurnsOn, unnamed, isAdminReq, SETTINGS_HREF, OFF_SENTENCE, LINK_LABEL, ASK };
