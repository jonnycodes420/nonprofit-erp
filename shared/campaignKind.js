// shared/campaignKind.js — FIX-6 item 5. ONE TABLE, TWO JOBS.
//
// `campaigns` carries both things the word means in this product:
//
//   AN EMAIL CAMPAIGN — subject, body, segment, sent_at, recipient_count,
//   open_count, and a status that runs draft → scheduled → sending → sent.
//
//   A FUNDRAISING GOAL — goal_amount, raised_amount, start_date, end_date,
//   goal_category, parent_goal_id, and a status that runs active → completed.
//
// They share a table because a goal and the appeal that raises it are the same
// thing to a fundraiser. They are NOT the same thing to Communications, and
// listing all of them there is what made the audit's "empty stat columns":
// Harborlight's two rows are the Annual Fund and the gala, neither of which is
// an email, so they showed as "Draft" with nothing in Sent, Open Rate or Date,
// and the pills above them read 0 because no row was ever `sent`.
//
// THE RULE, AND WHY IT IS THIS WAY ROUND. A row is an EMAIL campaign unless it
// is unmistakably only a goal: it carries a goal amount, has never had a
// subject or a body, and has never been sent. Defaulting to "email" is
// deliberate — a brand new draft from the composer has no subject and no body
// yet, and a rule that asked for one would make the campaign you are writing
// disappear from the list you are writing it in.
//
// Pure: no DB, no network, no clock, no JSX.

const blank = v => v === null || v === undefined || String(v).trim() === "";

// The statuses only a fundraising goal ever reaches.
export const GOAL_STATUSES = ["active", "completed", "planned", "archived"];

export function isEmailCampaign(c) {
  if (!c) return false;
  if (c.sent_at || c.scheduled_at) return true;
  if (!blank(c.subject) || !blank(c.body)) return true;
  if (Number(c.recipient_count) > 0 || Number(c.open_count) > 0) return true;
  const status = String(c.status || "").toLowerCase();
  if (["scheduled", "sending", "sent", "failed", "awaiting_approval"].includes(status)) return true;
  if (Array.isArray(c.email_blocks) && c.email_blocks.length) return true;   // EMAIL-1: built from a template
  // Only a goal from here: it has a goal amount, or it sits in a status an
  // email never reaches.
  if (GOAL_STATUSES.includes(status)) return false;
  if (c.goal_amount !== null && c.goal_amount !== undefined && Number(c.goal_amount) > 0) return false;
  return true;
}

export function splitCampaigns(rows) {
  const emails = [], goals = [];
  for (const c of rows || []) (isEmailCampaign(c) ? emails : goals).push(c);
  return { emails, goals };
}

// ── FIX-39 · ONE WORD FOR EVERY STATUS ───────────────────────────────────
// The only place an email campaign's status becomes words. A code that is not
// here reads "Draft" rather than reaching the screen as `awaiting_approval`
// (tests/fix39-campaigns.test.js reads every Communications tab for codes).
export const STATUS_WORDS = {
  draft: "Draft",
  awaiting_approval: "Waiting for approval",
  scheduled: "Scheduled",
  sending: "Sending",
  sent: "Sent",
  failed: "Failed",
};
export function statusWord(code) {
  return STATUS_WORDS[String(code || "").toLowerCase()] || "Draft";
}

// The filters over the one table. "All" is the default and the tab's count is
// its length, so the number on the tab is the number of rows under it.
export const CAMPAIGN_FILTERS = [
  { id: "all",       label: "All",       has: () => true },
  { id: "drafts",    label: "Drafts",    has: s => s === "draft" || s === "awaiting_approval" },
  { id: "scheduled", label: "Scheduled", has: s => s === "scheduled" || s === "sending" },
  // POLISH-8 (W-1107-Fundraising-16X, repeat): the Sent chip's count reads the
  // same reachedAnyone as the badge and the figures; one that reached nobody is
  // never "Sent" (it shows under All, badged "Not sent: nobody could receive it").
  { id: "sent",      label: "Sent",      has: (s, c) => (s === "sent" || s === "failed") && reachedAnyone(c) },
];
export function filterCampaigns(emails, filterId) {
  const f = CAMPAIGN_FILTERS.find(x => x.id === filterId) || CAMPAIGN_FILTERS[0];
  return (emails || []).filter(c => f.has(String(c.status || "draft").toLowerCase(), c));
}

// ── WHAT A NUMBER SAYS WHEN THERE IS NOTHING TO SAY ──────────────────────
// The brief's rule, in one place so the pills and the rows cannot disagree:
// zero is "0" and it MEANS zero; a campaign that has not gone out yet has no
// rate at all, and "0%" would be a claim that nobody opened it.
// POLISH-7 (W-1107-Fundraising-16X): a campaign is Sent only when it reached
// at least one person. One that went out to nobody is "Not sent: nobody could
// receive it", and no Sent count includes it.
export const NOBODY_SENTENCE = "Not sent: nobody could receive it";
// FIX-72 item 2 · HOW MANY A CAMPAIGN WENT TO, COUNTED ONCE: the people with a sent time
// (server/mail/campaignDelivery.js `delivery.sent`), the rows the campaign's history and the
// emails-sent figure open. Analytics added up the stored `recipient_count`, a second copy of
// the same number, and read 0 beside a history of 9 to 15. The stored copy answers only for a
// row that came without its delivery. Every Sent number and open rate below reads this.
export function sentCount(campaign) {
  const c = campaign || {};
  const d = c.delivery || null;
  return Number(d && d.sent != null ? d.sent : c.recipient_count) || 0;
}
export const reachedAnyone = campaign => sentCount(campaign) > 0;
export function openRateOf(campaign) {
  const sent = sentCount(campaign);
  return sent ? Math.round((Number((campaign && campaign.open_count) || 0) / sent) * 100) : null;
}
export function wentOutToNobody(campaign) {
  const c = campaign || {};
  const status = String(c.status || "").toLowerCase();
  return (status === "sent" || !!c.sent_at) && !["draft", "scheduled", "awaiting_approval", "sending"].includes(status) && !reachedAnyone(c);
}
export function sentWord(campaign) {
  const n = sentCount(campaign);
  if (n > 0) return n.toLocaleString("en-US");
  const status = String((campaign && campaign.status) || "").toLowerCase();
  return ["draft", "scheduled", "awaiting_approval"].includes(status) || !campaign.sent_at ? "Not yet" : "0";
}

export function openRateWord(campaign) {
  const rate = openRateOf(campaign);
  return rate == null ? "Not yet" : rate + "%";
}

// The three figures over the list, computed from the EMAIL campaigns only.
// `rows` is what each one opens, so a count and the list behind it are one
// computation and cannot drift.
// FIX-201: it stopped partway and waits for a person, so nothing of it is going out.
export const isStopped = c => !!(c && c.delivery && c.delivery.state === "stopped");
export function campaignStats(rows) {
  const { emails } = splitCampaigns(rows);
  const sent = emails.filter(c => (String(c.status || "").toLowerCase() === "sent" || c.sent_at) && reachedAnyone(c));   // POLISH-7: reached somebody
  const totalSent = sent.reduce((s, c) => s + sentCount(c), 0);
  const totalOpen = sent.reduce((s, c) => s + (Number(c.open_count) || 0), 0);
  const active = emails.filter(c => ["sending", "scheduled"].includes(String(c.status || "").toLowerCase()) && !isStopped(c));
  return {
    emails,
    totalSent,
    totalSentWord: sent.length ? totalSent.toLocaleString("en-US") : "Not sent yet",
    totalSentRows: sent,
    totalSentSentence: sent.length
      ? `${totalSent.toLocaleString("en-US")} ${totalSent === 1 ? "email" : "emails"} across ${sent.length} sent ${sent.length === 1 ? "campaign" : "campaigns"}.`
      : "No campaign has been sent yet, so nothing has gone out.",
    openRateWord: totalSent ? Math.round((totalOpen / totalSent) * 100) + "%" : "Not sent yet",
    openRateRows: sent,
    openRateSentence: totalSent
      ? `${totalOpen.toLocaleString("en-US")} of ${totalSent.toLocaleString("en-US")} delivered emails were opened. Steward counts opens per campaign and never who opened what.`
      : "There is no open rate until a campaign has gone out.",
    activeCount: active.length,
    activeWord: String(active.length),
    activeRows: active,
    activeSentence: active.length
      ? `${active.length} ${active.length === 1 ? "campaign is" : "campaigns are"} sending or scheduled right now.`
      : "Nothing is sending or scheduled. Zero is the answer, not a missing number.",
  };
}
