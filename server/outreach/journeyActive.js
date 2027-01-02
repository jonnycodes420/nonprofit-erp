// server/outreach/journeyActive.js · FLOWS-3 (W-1107-Fundraising-28). The
// by-hand doors (profile apply, the Journeys page's apply, the Donors list's
// batch preview and start) ask this before doing anything: a Draft or Paused
// journey answers 409 with the reason the picker shows. The start path
// (server/shared/journeyStart.js) refuses as well, so a door that forgets
// cannot start one.
"use strict";

async function journeyStateOf(query, J, orgId, t) {
  const everIn = t.journey_enabled ? 0 : (await query(`SELECT 1 FROM cultivation_plans WHERE org_id=? AND template_id=? LIMIT 1`, [orgId, t.id])).length;
  return J.journeyState({ enabled: !!t.journey_enabled, everEnabled: !!t.ever_enabled, archived: !!t.archived_at, everIn });
}

// Why `t` can't start people, or null when it can. One sentence, for the refusal and for the count before it (FIX-324).
async function notActiveSentence(query, J, orgId, t) {
  const JR = await import("../../shared/journeyStartRule.js");
  const state = await journeyStateOf(query, J, orgId, t);
  if (JR.canStartState(state)) return null;
  // "Kestrel paused" is Paused. Turn it back on in Journeys before anyone can start it.
  const [word, rest] = JR.notActiveWhy(state).split(/:\s*/);
  const sentence = `"${t.name}" is ${word}.${rest ? ` ${rest.charAt(0).toUpperCase()}${rest.slice(1)}.` : ""}`;
  return { state, sentence };
}
// Sends the 409 and returns true when `t` can't start people.
async function refuseNotActive(res, query, J, orgId, t) {
  const no = await notActiveSentence(query, J, orgId, t);
  if (!no) return false;
  res.status(409).json({ error: "journey_not_active", state: no.state, sentence: no.sentence, message: no.sentence });
  return true;
}

module.exports = { journeyStateOf, notActiveSentence, refuseNotActive };
