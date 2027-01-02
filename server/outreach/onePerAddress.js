// server/outreach/onePerAddress.js · FIX-132. WHO A CAMPAIGN STILL HAS TO MAIL, AND WHAT EACH PERSON'S ROW SAYS.
//
// The send used to walk everybody and decide each person alone. It never asked who the count had picked for a shared
// address, so a couple got two; and it never looked at who already had the email, so Send pressed again on a send that
// was cut off mailed everybody twice. Now it walks ADDRESSES, from the count's own answer (campaignAudience), and an
// address this campaign has already used is done.
//
// A row in campaign_recipients is one of:
//   went              sent_at
//   may have gone     no sent_at and no reason (cut off between the row and the provider's answer), or `unsure: …`
//                     (the provider was asked and never answered). Never SENT again: nobody can say it didn't arrive.
//                     FIX-201: it is ASKED FOR again with the key it was first asked for with, which the email service
//                     answers without sending a second one. Only while it surely still knows the key, and twice at most.
//   held              the send gate kept the copy (Going out, Held). Letting it go is a person's.
//   left out          `suppressed: <reason>`, or the provider refused it. It never left, so a later press may send it.
// The first three carry the email to their address, and address_key says so. The database lets one row a campaign have
// an address (server/db/changes/2026-12-28-fix132-index.js), so two sends at the same moment can't both use it.
"use strict";
const { query, run } = require("../../db");
const { newId } = require("../shared/newId");
const { emailKey } = require("../../shared/numbers/onePerson");
const { addedFirst } = require("../../shared/numbers/audienceReasons");
const TYPES = require("../mail/mailTypes");
const WHO = require("./whoIsGreeted");

const UNSURE = "unsure: ";
// Kept by the gate, but no hand can let it go as it is (a blank in the words): fixed and pressed again, it may be sent.
const STUCK = ["placeholder", "no_org_address"].map(r => TYPES.reasonSentence(r));
const isHeld = why => (/^auto_email_off:/.test(why) && !STUCK.some(s => why.includes(s))) || /^org_mail_off: (org_emails_disabled|not_onboarded)\b/.test(why);
// The last two are what an answer that never came was written as before this build.
const mayHaveGone = why => !why || why.startsWith(UNSURE) || /^(Unable to fetch data|Internal server error)/.test(why);
const carries = row => !!row.sent_at || mayHaveGone(String(row.failure_reason || "").trim()) || isHeld(row.failure_reason);

// The provider was asked and didn't say no: it may have the email. A refusal has a status from 400 to 499, or is one of
// Steward's own, made before the provider is asked (server/boot/steps-1.js, server/mail/sendGate.js).
const { OURS } = require("../core/whyNotSent");
const noAnswer = error => !error || !(OURS.has(error.name) || (Number(error.statusCode) >= 400 && Number(error.statusCode) < 500));

// FIX-201: Resend remembers a key for 24 hours. A row's key is its own id and the moment it was first asked for, so a row used
// again after a clear no has a new one, and one that may have gone never does.
const KEY_GOOD = "send_key_at > NOW() - INTERVAL '23 hours'", ASKS = 3;
const keyOf = r => `campaign/${r.id}/${new Date(r.send_key_at).getTime()}`;
const askable = async campaignId => (await query(`SELECT failure_reason FROM campaign_recipients WHERE campaign_id = ? AND sent_at IS NULL AND address_key IS NOT NULL AND ${KEY_GOOD} AND send_asks < ${ASKS}`, [campaignId]))
  .some(r => mayHaveGone(String(r.failure_reason || "").trim()));

// What this campaign's rows already say.
async function already(campaignId) {
  // rows: person -> a row that can be used again; said: what it says; again: address -> a row to ask for again with its own key
  const done = { addresses: new Set(), people: new Set(), rows: new Map(), said: new Map(), again: new Map() };
  for (const r of await query(`SELECT id, donor_id, email, sent_at, failure_reason, address_key, send_key_at, send_asks, ${KEY_GOOD} AS keyed FROM campaign_recipients WHERE campaign_id = ? ORDER BY created_at, id`, [campaignId])) {
    if (r.keyed && !r.sent_at && r.address_key && r.send_asks < ASKS && mayHaveGone(String(r.failure_reason || "").trim())) done.again.set(r.address_key, r);
    if (carries(r)) { if (emailKey(r.email)) done.addresses.add(emailKey(r.email)); if (r.donor_id) done.people.add(r.donor_id); }
    else if (r.donor_id && !done.rows.has(r.donor_id)) { done.rows.set(r.donor_id, r.id); done.said.set(r.donor_id, r.failure_reason); }
  }
  return done;
}

// Every address the count found somebody for, the one added first leading each and the whole list.
const addressesOf = aud => [...aud.sharing.entries()].map(([key, people]) => ({ key, people, at: aud.at.get(key) || people })).sort((a, b) => addedFirst(a.people[0], b.people[0]));
const left = (done, a) => (done.addresses.has(a.key) ? [] : a.people.filter(p => !done.people.has(p.id)));

// The number the send answers with: how many emails this press will send.
async function toSend(campaignId, aud) {
  if (!aud.orgGate.send || !aud.recipients.length) return 0;
  const done = await already(campaignId);
  return addressesOf(aud).filter(a => left(done, a).length).length;
}

// Of the people who could each get it, the one it goes to, as the email greets them (whoIsGreeted.js).
const whoGetsIt = async (orgId, able, at, aud) => WHO.greetedAs(orgId, able[0], await WHO.otherOf(able[0], at, able), { at, able, thanks: WHO.thanksGivers(aud) });

// The rows of one send. `done` is already()'s answer, kept true as the rows are written.
function rowsOf(campaign, orgId, done) {
  // people: [{ donor, reason }]. Somebody the campaign already went to keeps the row that says so. These rows only say
  // why, so one that can't be written (a record removed for good since) is logged, and never stops an email.
  async function leaveOut(people) {
    try { await write(people); }
    catch (e) {
      if (people.length > 1) { for (const p of people) await leaveOut([p]); return; }
      console.error(`[campaign:${campaign.id}] no row for ${people[0] && people[0].donor.id}:`, e.message);
    }
  }
  async function write(people) {
    const list = people.filter(p => !done.people.has(p.donor.id) && p.donor.email), fresh = [];
    for (const { donor, reason } of list) {
      const why = "suppressed: " + reason, id = done.rows.get(donor.id);
      if (id && done.said.get(donor.id) === why) continue;   // said already, in an earlier turn
      done.said.set(donor.id, why);
      if (id) await run("UPDATE campaign_recipients SET email = ?, failure_reason = ? WHERE id = ? AND sent_at IS NULL AND address_key IS NULL", [donor.email, why, id]);
      else fresh.push([newId("cr"), donor.id, donor.email, why]);
    }
    if (fresh.length) await run(`INSERT INTO campaign_recipients (id, org_id, campaign_id, donor_id, email, failure_reason)
       SELECT x.id, ?, ?, x.donor_id, x.email, x.why FROM UNNEST(?::text[], ?::text[], ?::text[], ?::text[]) AS x(id, donor_id, email, why)`,
      [orgId, campaign.id, ...[0, 1, 2, 3].map(i => fresh.map(f => f[i]))]);
    for (const [made, donorId] of fresh) done.rows.set(donorId, made);
  }
  // Before the provider is asked: the row that carries the email to this address, { id, send_key_at }. Null when another send has it.
  async function claim(donor, greeted) {
    const key = emailKey(donor.email), id = done.rows.get(donor.id) || newId("cr"), who = [greeted.donorId, greeted.spouse];
    const got = done.rows.has(donor.id)
      ? await query(`UPDATE campaign_recipients SET email = ?, failure_reason = NULL, address_key = ?, greeted_donor_id = ?, greeted_spouse = ?, send_key_at = clock_timestamp(), send_asks = 1
                      WHERE id = ? AND sent_at IS NULL AND address_key IS NULL RETURNING id, send_key_at`, [donor.email, key, ...who, id]).catch(e => { if (e.code === "23505") return []; throw e; })
      : await query(`INSERT INTO campaign_recipients (id, org_id, campaign_id, donor_id, email, address_key, greeted_donor_id, greeted_spouse, send_key_at, send_asks)
                     VALUES (?,?,?,?,?,?,?,?,clock_timestamp(),1) ON CONFLICT DO NOTHING RETURNING id, send_key_at`, [id, orgId, campaign.id, donor.id, donor.email, key, ...who]);
    if (!got.length) {
      if (done.rows.has(donor.id) && !(await query("SELECT id FROM campaign_recipients WHERE id = ?", [id])).length) throw new Error("the row is gone, and the record with it");
      return null;
    }
    done.addresses.add(key); done.people.add(donor.id); done.rows.delete(donor.id);
    return got[0];
  }
  // FIX-201: the same row, asked for once more. Null when another worker is asking, or it has been answered since.
  const askOnceMore = async r => (await query("UPDATE campaign_recipients SET send_asks = send_asks + 1 WHERE id = ? AND send_asks = ? AND sent_at IS NULL RETURNING id, send_key_at", [r.id, r.send_asks]))[0] || null;
  const went = id => run("UPDATE campaign_recipients SET sent_at = NOW(), failure_reason = NULL WHERE id = ? AND sent_at IS NULL", [id]);
  // It didn't go. The address is free again only when it surely never left and no copy is held.
  const didNotGo = (id, why, { unsure = false } = {}) => {
    const reason = ((unsure ? UNSURE : "") + why).slice(0, 500);
    return run(`UPDATE campaign_recipients SET failure_reason = ?${unsure || isHeld(reason) ? "" : ", address_key = NULL"} WHERE id = ? AND sent_at IS NULL`, [reason, id]);
  };
  return { leaveOut, claim, askOnceMore, went, didNotGo };
}

// A send that is still running says so, or after 15 minutes a press of Send would take it for one that stopped.
const BEAT = { everyMs: 30 * 1000 };
function heartbeat(campaignId, alive = () => {}) {
  let last = Date.now();
  return async () => {
    if (Date.now() - last < BEAT.everyMs) return;
    last = Date.now();
    await alive();
    await run("UPDATE campaigns SET updated_at = NOW() WHERE id = ? AND status = 'sending'", [campaignId]).catch(() => {});
  };
}

module.exports = { already, askable, keyOf, addressesOf, left, toSend, whoGetsIt, rowsOf, heartbeat, noAnswer, isHeld, mayHaveGone, UNSURE, BEAT };
