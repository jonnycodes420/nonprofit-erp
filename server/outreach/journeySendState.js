// server/outreach/journeySendState.js · FIX-73 item 3. WHAT A JOURNEY WILL REALLY SEND TODAY, IN ONE SENTENCE.
//
// The fleet (Waves 27, 150, 194): the Add-to-journey dialog talked as if a journey sends while the Journeys page and
// Settings said nothing does. Each wrote its own words. Both dialogs (one person, many people) and the journey cards read
// this now, and it reads what the sender reads: the org's one mail switch (sendsOff.js master, the same decision
// Settings, Automatic email shows), the steps an owner set to send themselves, the "Journey and sequence steps" switch,
// the pause, the confirmed time zone and the mailing address (autoSend.js). A staff mailbox sends nothing by itself; with
// the org's email off it is the one way left for a person to send, so the sentence names it when nobody has connected one.
"use strict";
const SENDS_OFF = require("./sendsOff");

const stepsWords = seqs => `${seqs.length === 1 ? "Step" : "Steps"} ${seqs.map(x => x + 1).join(" and ")}`;

// What the org's mail is doing now; read once for any number of journeys.
async function orgSendState(query, orgId) {
  const [master, [o], [t], [m]] = await Promise.all([
    SENDS_OFF.master(orgId),
    query(`SELECT auto_send_paused_at, timezone_confirmed_at, NULLIF(TRIM(COALESCE(receipt_address, '')), '') AS address FROM orgs WHERE id=?`, [orgId]),
    query(`SELECT is_on FROM org_mail_types WHERE org_id=? AND type_key='journey_steps'`, [orgId]),
    query(`SELECT COUNT(*)::int AS n FROM mailbox_connections WHERE org_id=? AND status='active'`, [orgId]),
  ]);
  const org = o || {};
  const why = !master.on ? (master.reason === "demo_org" ? "this is a demonstration organization" : "email is off for your organization")
    : !(t && t.is_on === true) ? "Journey and sequence steps is off in Settings, Automatic email"
    : org.auto_send_paused_at ? "automatic sending is paused"
    : !org.timezone_confirmed_at ? "your time zone isn't confirmed yet"
    : !org.address ? "your mailing address isn't in Settings, Tax receipts yet" : null;
  return { mailOn: master.on, mailbox: !!(m && m.n > 0), why };
}

// `autoSeqs`: the steps (from 0) an owner turned on to send themselves.
function sendSentence(state, autoSeqs = []) {
  const seqs = [...autoSeqs].sort((a, b) => a - b);
  if (!state.mailOn && !state.mailbox) {
    const until = "Nothing will send until a mailbox is connected or Steward turns email on with you";
    return seqs.length ? `${until}. ${stepsWords(seqs)} ${seqs.length === 1 ? "waits" : "wait"} as a draft for you.` : `${until}. Every step waits for you.`;
  }
  if (!seqs.length) return "Nothing is sent on its own. Every step waits for you.";
  if (state.why) return `${stepsWords(seqs)} ${seqs.length === 1 ? "is set to send itself" : "are set to send themselves"}, but ${state.why}, so nothing sends on its own today.`;
  return `${stepsWords(seqs)} ${seqs.length === 1 ? "sends itself" : "send themselves"} on weekday mornings; nothing else is sent without you.`;
}

// One journey's sentence. `sends`: would Steward send anything of it by itself as things stand?
async function journeySends(query, orgId, templateId) {
  const [state, rows] = await Promise.all([orgSendState(query, orgId),
    query(`SELECT seq FROM journey_auto_steps WHERE org_id=? AND template_id=? AND turned_off_at IS NULL`, [orgId, templateId])]);
  const seqs = rows.map(r => Number(r.seq));
  return { sends: seqs.length > 0 && !state.why, sentence: sendSentence(state, seqs) };
}

module.exports = { orgSendState, sendSentence, journeySends };
