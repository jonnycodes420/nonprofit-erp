// server/outreach/pageThankYou.js · DONOR-1. WHICH THANK-YOU EMAIL A PUBLIC PAGE'S ROW OPENS.
//
// Thank-you emails are not a tab in Public pages: emails stay in Communications.
// Each page row says "Thank-you email: on" or "off" and opens THAT email there,
// never a copy. The thank-you a gift or a sign-up through a page of each kind gets
// is the org's own saved email for it (email_templates, from the starter named
// first below); "on" means the org has one saved and in use (not archived).
// "Off" opens the starter in Communications, where saving it makes it the org's.
// Outreach reads its own table here; the boot wiring hands this to Money.
"use strict";
const { query } = require("../../db");

// Most specific first. The first key is the one an "off" row opens.
const THANKS_FOR = {
  giving: ["person_thanks_first", "thank_you", "first_gift_welcome", "person_thanks_renewal"],
  p2p: ["person_thanks_first", "thank_you", "first_gift_welcome", "person_thanks_renewal"],
  volunteers: ["person_volunteer_confirm", "volunteer_thank_you", "person_volunteer_thanks"],
  membership: ["membership_renewal"],
  events: ["event_thank_you", "person_event_followup"],
};

async function pageThankYou(orgId) {
  const keys = [...new Set(Object.values(THANKS_FOR).flat())];
  const rows = await query(
    `SELECT id, name, starter_key FROM email_templates
      WHERE org_id = ? AND archived_at IS NULL AND starter_key = ANY(?::text[])
      ORDER BY created_at ASC, id`, [orgId, keys]);
  const out = {};
  for (const [kind, want] of Object.entries(THANKS_FOR)) {
    const hit = want.map(k => rows.find(r => r.starter_key === k)).find(Boolean) || null;
    out[kind] = hit
      ? { on: true, templateId: hit.id, starterKey: hit.starter_key, name: hit.name, label: "Thank-you email: on" }
      : { on: false, templateId: null, starterKey: want[0], name: null, label: "Thank-you email: off" };
  }
  return out;
}

// Which section of Templates ("What are you making?") each email starter and
// each person kind belongs to. Templates lists them; each opens in Communications.
const STARTER_SECTION = {
  thank_you: "thanks", first_gift_welcome: "thanks", monthly_welcome: "thanks",
  failed_card: "appeals", year_end_appeal: "appeals", spring_appeal: "appeals", impact_report: "appeals", grant_funder_update: "appeals",
  event_invitation: "events", event_thank_you: "events",
  volunteer_thank_you: "volunteers",
  p2p_share: "p2p",
  membership_renewal: "membership",
};
const PERSON_SECTION = {
  thanks_first: "thanks", thanks_renewal: "thanks", thanks_monthly: "thanks", thanks_major: "thanks", thanks_memorial: "thanks",
  receipt: "receipts", year_end: "receipts",
  lapsed: "appeals",
  event_followup: "events",
  volunteer_thanks: "volunteers", volunteer_miss_you: "volunteers",
  volunteer_confirm: "volunteers", volunteer_reminder: "volunteers", volunteer_group_leader: "volunteers",
};

async function emailStarterEntries() {
  const { EMAIL_STARTERS, PERSON_PREFIX, personKindOf } = await import("../../shared/emailTemplateLibrary.js");
  const { TEMPLATE_KINDS } = await import("../../shared/brandKit.js");
  const out = [];
  for (const s of EMAIL_STARTERS) {
    if (STARTER_SECTION[s.key]) out.push({ starterKey: s.key, section: STARTER_SECTION[s.key], name: s.name, blurb: s.purpose || "" });
  }
  for (const t of TEMPLATE_KINDS) {
    if (!PERSON_SECTION[t.kind] || !personKindOf(PERSON_PREFIX + t.kind)) continue;   // FIX-68: only what the editor can open
    out.push({ starterKey: PERSON_PREFIX + t.kind, section: PERSON_SECTION[t.kind], also: t.channel === "letter" ? "letters" : null, name: t.label,
      blurb: t.channel === "letter" ? "A letter that prints, or goes as an email." : "An email a person reviews and sends." });
  }
  return out;
}

// The names of the org's campaigns, for a page row's "Counts toward …".
async function campaignNames(orgId) {
  const rows = await query(`SELECT id, name FROM campaigns WHERE org_id = ?`, [orgId]);
  return Object.fromEntries(rows.map(r => [r.id, r.name]));
}

module.exports = { STARTER_SECTION, PERSON_SECTION, pageThankYou, THANKS_FOR, emailStarterEntries, campaignNames };
