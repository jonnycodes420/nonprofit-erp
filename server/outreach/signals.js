// server/outreach/signals.js · SIGNALS-1. WHAT A PERSON DID WITH WHAT WE SENT: opened an email, answered a survey.
"use strict";
const { register, window } = require("../core/signalSources");
const orgTime = require("../../shared/numbers/orgTime");
const DAY = (col, org) => `${orgTime.orgDateOfSql(col, orgTime.orgTzSql(org))}::text`;

// Steward's own appeals, and the newsletter tool she connected. `via` tells them apart: only the second is scored.
register("email.opened", async ({ q, orgId, ...w }) => {
  const own = DAY("r.opened_at", "r.org_id"), tool = DAY("a.occurred_at", "a.org_id");
  const x = window(w, { person: "r.donor_id", row: "r.id", day: own }), y = window(w, { person: "a.donor_id", row: "a.id", day: tool });
  const [appeals, newsletters] = await Promise.all([
    q(`SELECT r.id, r.donor_id, r.campaign_id, r.opened_at AS at, ${own} AS date, c.name FROM campaign_recipients r JOIN campaigns c ON c.id = r.campaign_id AND c.org_id = r.org_id
        WHERE r.org_id = ? AND r.donor_id IS NOT NULL AND r.opened_at IS NOT NULL ${x.sql}`, [orgId, ...x.args]),
    q(`SELECT a.id, a.donor_id, a.campaign_id, a.clicked, a.occurred_at AS at, ${tool} AS date, c.name FROM email_marketing_activity a JOIN email_marketing_campaigns c ON c.id = a.campaign_id
        WHERE a.org_id = ? AND a.donor_id IS NOT NULL AND (a.opened OR a.clicked) AND a.occurred_at IS NOT NULL ${y.sql}`, [orgId, ...y.args])]);
  return [
    ...appeals.map(r => ({ personId: r.donor_id, sourceId: r.id, date: r.date, at: r.at, facts: { campaignId: r.campaign_id, opened: true, clicked: false, via: "appeal", date: r.date }, label: r.name, ref: { kind: "campaign", id: r.campaign_id, name: r.name } })),
    ...newsletters.map(a => ({ personId: a.donor_id, sourceId: a.id, date: a.date, at: a.at, facts: { campaignId: a.campaign_id, opened: true, clicked: a.clicked === true, via: "newsletter", date: a.date }, label: a.name, ref: { kind: "newsletter", id: a.campaign_id, name: a.name, donorId: a.donor_id } })),
  ];
}, { has: ["outreach.recipients", "outreach.newsletters"] });

// A meeting a connected calendar brought in, for each person it is with. One booked in Steward is not a sync.
register("mail.synced", async ({ q, orgId, people, ...w }) => {
  const day = DAY("c.starts_at", "c.org_id"), end = window(w, { row: "c.id", day });
  const rows = await q(`SELECT c.id, c.starts_at AS at, ${day} AS date, c.person_ids, c.title FROM calendar_events c
     WHERE c.org_id = ? AND c.booked_in_steward IS NOT TRUE AND c.dismissed_at IS NULL AND cardinality(c.person_ids) > 0 ${people ? "AND c.person_ids && ?::text[]" : ""} ${end.sql}`,
    [orgId, ...(people ? [people] : []), ...end.args]);
  return rows.flatMap(c => c.person_ids.filter(p => !people || people.includes(p)).map(p => ({ personId: p, sourceId: `${c.id}:${p}`, date: c.date, at: c.at,
    facts: { type: "meeting", date: c.date }, label: c.title, ref: null })));
}, { has: ["outreach.calendar"] });

register("survey.answered", async ({ q, orgId, ...w }) => {
  const day = DAY("r.submitted_at", "r.org_id"), end = window(w, { person: "r.donor_id", row: "r.id", day });
  const rows = await q(`SELECT r.id, r.donor_id, r.survey_id, r.submitted_at AS at, ${day} AS date, s.title FROM survey_responses r JOIN surveys s ON s.id = r.survey_id AND s.org_id = r.org_id
     WHERE r.org_id = ? AND r.donor_id IS NOT NULL AND r.anonymous IS NOT TRUE ${end.sql}`, [orgId, ...end.args]);
  return rows.map(r => ({ personId: r.donor_id, sourceId: r.id, date: r.date, at: r.at, facts: { surveyId: r.survey_id, date: r.date }, label: r.title, ref: { kind: "survey", id: r.survey_id, name: r.title } }));
}, { has: ["outreach.surveys"] });

// FIX-96: what a donor's page asks first: has this person any row here at all (server/core/personHas.js). The organization and
// the person, nothing narrower, so a row is never missed.
const HAS = require("../core/personHas");
HAS.register("outreach.recipients", "campaign_recipients", ["donor_id"]);
HAS.register("outreach.newsletters", "email_marketing_activity", ["donor_id"]);
HAS.register("outreach.surveys", "survey_responses", ["donor_id"]);
HAS.register("outreach.threads", "threads", ["donor_id"]);
HAS.register("outreach.drafts", "thank_you_drafts", ["donor_id"]);
HAS.register("outreach.meetingEffects", "meeting_effects", ["donor_id"]);
HAS.register("outreach.calendar", "calendar_events", [], { anyOf: ["person_ids"] });
HAS.register("outreach.heldMail", "mail_blocked", ["donor_id"]);
HAS.register("outreach.notGifts", "insight_reviews", ["donor_id"]);
