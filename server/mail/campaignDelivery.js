// campaignDelivery.js — SECURE-2 item 2. WHAT A CAMPAIGN ACTUALLY DID, SAID ONCE.
//
// A campaign is never just "Sent". Every surface that names a sent campaign
// (the campaign list, the sent list, Communications' recent list, the as-sent
// page) reads this one answer, so they cannot disagree:
//   · every recipient went          → "Sent to 500"
//   · some went                     → "Sent to 412 of 500 · 88 not sent", with
//                                     the reasons, counted, and the rows
//   · none went (SECURE-1 rule)     → "Not sent", with the reasons
// The counts come from campaign_recipients: a row with sent_at went; a row
// without it did not, and its failure_reason says why ("suppressed: …" is a
// person who asked not to hear from you, which is a reason, not a fault).
"use strict";
const { query } = require("../../db");
const { emailKey, EMAIL_KEY_SQL } = require("../../shared/numbers/onePerson");

const n = v => Number(v || 0).toLocaleString("en-US");

// FIX-132: every reason the send can write (`suppressed: <reason>`) has its own true words. It used to say "On your
// do-not-email list" for all of these, about somebody who had died and somebody who had never given.
const LEFT_OUT = {
  ended: "Not sent: the rest of this email was ended",   // FIX-201
  same_address: "Shares an address with someone who got it", deceased: "Marked deceased", do_not_contact: "Marked do not contact", donor_never: "Set to Never",
  no_first_gift_version: "Has never given, and this letter thanks them for giving", blocked_address: "On the list Steward never mails", sample_donor: "A sample record, not a real person",
  in_trash: "In the Trash", nobody_found: "No longer in Steward",   // FIX-169
  not_reached: "Something went wrong before it could be sent", skipped: "Skipped for campaign emails", not_chosen: "Not chosen for campaign emails", type_off: "Held: Campaign emails were off", no_email: "No email address",
  org_emails_disabled: "Donor mail was off", org_mail_off: "Donor mail was off", not_onboarded: "Email wasn't turned on yet", demo_org: "Nothing is sent from the demonstration organization",
  org_not_found: "Steward couldn't check that email was on, so nothing was sent", org_gate_unreadable: "Steward couldn't check that email was on, so nothing was sent", no_org: "Steward couldn't check that email was on, so nothing was sent",
};
const MAY_HAVE_GONE = "May have gone: the send was cut off before the answer came, so it isn't sent again";
// Nobody at the address got it: the copy is held, or it was refused.
const NOBODY_THERE_GOT_IT = "Shares an address with someone else in it";
// The reason a row did not go, in her words.
function reasonWord(r) {
  const s = String(r || "").trim();
  if (require("../outreach/onePerAddress").mayHaveGone(s)) return MAY_HAVE_GONE;
  const own = /^suppressed:\s*(\w+)/i.exec(s);
  if (own && LEFT_OUT[own[1].toLowerCase()]) return LEFT_OUT[own[1].toLowerCase()];
  if (/^auto_email_off:.* are off for your organization/.test(s)) return LEFT_OUT.type_off;
  if (/^auto_email_off:.*\bset to Never/.test(s)) return LEFT_OUT.donor_never;
  if (/^auto_email_off:/.test(s)) return "Held: see Going out";
  if (/^org_mail_off:/.test(s)) return LEFT_OUT[s.replace(/^org_mail_off:\s*/, "").trim()] || LEFT_OUT.org_emails_disabled;
  if (/^blocked_address/.test(s)) return LEFT_OUT.blocked_address;
  if (/^suppressed:\s*unsub/i.test(s)) return "Unsubscribed";
  if (/^suppressed:\s*bounce/i.test(s)) return "Bounced before";
  if (/^suppressed:\s*complain/i.test(s)) return "Marked as spam before";
  if (/^suppressed:\s*do_not_ask/i.test(s)) return "Marked do not ask for money";   // FIX-125
  if (/^suppressed:/i.test(s)) return "Left out";
  if (/bounce/i.test(s)) return "Bounced";
  if (/invalid|not a valid|malformed/i.test(s)) return "Address not valid";
  if (/limit|rate|429/i.test(s)) return "Provider limit reached";
  return "Refused by the email provider";
}

const NOBODY = "Not sent: nobody could receive it";
const NOBODY_REASON = "Nobody in its audience had an email address Steward may send to (no address, unsubscribed, bounced, or marked do not email).";
// `way`: for one on its way, how many its press was for, and whether it stopped (server/outreach/campaignSend.js wayOf, FIX-201).
function sentenceFor(status, sent, total, way = null) {
  const notSent = Math.max(0, total - sent);
  if (status === "draft" || status === "scheduled" || status === "awaiting_approval") return null;
  if (status === "sending") {
    const of = way && way.emails != null ? ` of ${n(way.emails)}` : "";
    return way && way.stopped ? `Stopped · sent to ${n(sent)}${of}` : `Sending · ${n(sent)}${of} so far`;
  }
  if (total > 0 && sent === 0) return "Not sent";
  if (status === "failed") return "Not sent";
  // TRUTH-3 (W-1107-Fundraising-16X): a campaign that reached nobody never says "Sent".
  if (total === 0) return NOBODY;
  if (notSent > 0) return `Sent to ${n(sent)} of ${n(total)} · ${n(notSent)} not sent`;
  return `Sent to ${n(sent)}`;
}

// Map of campaign id → { state, sent, total, notSent, reasons:[{reason, n}], sentence }.
async function deliveryFor(orgId, campaigns) {
  const list = (campaigns || []).filter(Boolean);
  const out = new Map();
  if (!list.length) return out;
  const ids = list.map(c => c.id);
  const ph = ids.map(() => "?").join(",");
  const counts = await query(
    `SELECT campaign_id, COUNT(*)::int AS total, COUNT(sent_at)::int AS sent
       FROM campaign_recipients WHERE org_id=? AND campaign_id IN (${ph}) GROUP BY campaign_id`, [orgId, ...ids]);
  const why = await query(
    `SELECT r.campaign_id, r.failure_reason, COUNT(*)::int AS n,
            (r.failure_reason = 'suppressed: same_address' AND NOT EXISTS (SELECT 1 FROM campaign_recipients o
               WHERE o.campaign_id = r.campaign_id AND o.address_key = ${EMAIL_KEY_SQL("r.email")} AND o.sent_at IS NOT NULL)
              AND NOT EXISTS (SELECT 1 FROM campaign_recipients b   -- a row from before FIX-132 kept no key
               WHERE b.campaign_id = r.campaign_id AND b.address_key IS NULL AND b.sent_at IS NOT NULL AND ${EMAIL_KEY_SQL("b.email")} = ${EMAIL_KEY_SQL("r.email")})) AS nobody_there
       FROM campaign_recipients r WHERE r.org_id=? AND r.campaign_id IN (${ph}) AND r.sent_at IS NULL
      GROUP BY 1, 2, 4`, [orgId, ...ids]);
  const ways = await require("../outreach/campaignSend").wayOf(list);
  const byId = new Map(counts.map(r => [r.campaign_id, r]));
  const reasons = new Map();
  for (const r of why) {
    const m = reasons.get(r.campaign_id) || new Map();
    const w = r.nobody_there ? NOBODY_THERE_GOT_IT : reasonWord(r.failure_reason);
    m.set(w, (m.get(w) || 0) + r.n);
    reasons.set(r.campaign_id, m);
  }
  for (const c of list) {
    const k = byId.get(c.id) || { total: 0, sent: 0 };
    const total = k.total, sent = k.sent, notSent = Math.max(0, total - sent);
    const sentence = sentenceFor(c.status, sent, total, ways.get(c.id)), way = ways.get(c.id);
    const state = way && way.stopped ? "stopped" : sentence === "Not sent" || sentence === NOBODY ? "not_sent" : (sentence && notSent > 0 && c.status !== "sending") ? "partial"
      : (c.status === "sent" ? "sent" : c.status);
    out.set(c.id, { state, sent, total, notSent, sentence,
      reasons: sentence === NOBODY ? [{ reason: NOBODY_REASON, n: 0 }]
        : [...(reasons.get(c.id) || new Map()).entries()].map(([reason, count]) => ({ reason, n: count })).sort((a, b) => b.n - a.n),
      ...(way ? { startedAt: way.startedAt } : {}), ...(way && way.stopped ? { stoppedWhy: way.why, left: way.left } : {}),
      ...(sentence === NOBODY ? { why: NOBODY_REASON } : {}) });
  }
  return out;
}

// The same, attached to each row as `delivery`.
async function withDelivery(orgId, campaigns) {
  const d = await deliveryFor(orgId, campaigns);
  return (campaigns || []).map(c => ({ ...c, delivery: d.get(c.id) || null }));
}

// One campaign's rows, each that did not go with its own reason in the same words (`why`). A campaign still sending has none yet.
function withWhy(campaign, rows) {
  const over = ["sent", "failed"].includes(campaign.status), got = new Set(rows.filter(r => r.sent_at).map(r => emailKey(r.email)));
  return rows.map(r => ({ ...r, why: !r.failure_reason && (r.sent_at || !over) ? null
    : r.failure_reason === "suppressed: same_address" && !got.has(emailKey(r.email)) ? NOBODY_THERE_GOT_IT : reasonWord(r.failure_reason) }));
}

module.exports = { withWhy, deliveryFor, withDelivery, sentenceFor, reasonWord, NOBODY, NOBODY_REASON };
