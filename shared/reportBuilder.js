// shared/reportBuilder.js — BUILD-98 (switch) Part 3. REPORTS PEOPLE CAN BUILD.
//
// Bloomerang's report builder is the feature people say they'll miss. This is
// Steward's: pick what the report is ABOUT, pick its columns, filter it with
// and/or groups on any field (custom fields and funds included), group and
// total it, save it with a name, share it, schedule it.
//
// ── THE RULE THIS MODULE EXISTS TO HOLD ────────────────────────────────────
//     A FIELD IS A NAME FROM THIS CATALOGUE, NEVER A STRING OF SQL.
// Every column, filter and grouping a person picks is a KEY looked up here;
// the SQL beside it is written by this file, and every value she types is a
// bound parameter. A definition naming a field this catalogue does not have is
// refused, not passed through — which is what makes a saved report safe to
// store, share and schedule. The server adds the org scope; this file never
// sees an org id and never needs to.
//
// ── AND THE SECOND ─────────────────────────────────────────────────────────
// The twelve STANDARD reports that answer what every ED asks are not rebuilt
// here. Where Reports already answers the question (LYBUNT, SYBUNT, retention,
// top donors, giving by month), a standard report CALLS THAT HANDLER, so a
// saved LYBUNT and the Reports tab's LYBUNT are one computation and cannot
// disagree.
//
// Pure: no DB, no network, no clock, no JSX.

// NUMBERS-5: the server is the only reader of this file (server.js imports it),
// so it reads the money rules from their one home, shared/numbers (CommonJS,
// which an ES module may import): a credit row is not money, a pledge's paid and
// a grant's received are those modules' fragments.
import numbersMoney from "./numbers/money.js";
import numbersPledges from "./numbers/pledges.js";
import numbersServed from "./numbers/served.js";   // RULES-1: hours count once served
import numbersThanks from "./numbers/thanks.js";   // THANKS-1: the one thank-you rule
import numbersRecurring from "./numbers/recurringPlans.js";   // NUMBERS-13 item 2: the plans the headline counts
import numbersHouseholds from "./numbers/households.js";
import numbersPickable from "./numbers/pickable.js";   // SAFE-7 item 4: an erased person is in no people report (the rule Everyone uses)
import numbersGiftPerson from "./numbers/giftPerson.js";   // SAFE-8 item 1: an erased person's gift is an anonymous gift, with no link
import { MAILING_ADDRESS_SQL } from "./mailingAddress.js";   // ASKS-1: the street and the whole mailing address
import numbersWhen from "./numbers/personWhen.js";   // REPORTS-7: the words people reach for, each from its one rule
export { listCell } from "./reportPanel.js";   // REPORTS-9: a list in a cell, in words
import numbersLargest from "./numbers/largestGift.js";   // REPORTS-7: "largest gift first" (the profile's Largest gift)

// FIX-124: a gift's campaign by the name it has now. The words on the gift are for one that names no campaign by ID.
const CAMPAIGNS = "campaigns", GIFT_CAMPAIGN = ` LEFT JOIN ${CAMPAIGNS} gc ON gc.id = g.campaign_id AND gc.org_id = g.org_id`;

// REPORTS-7 · THE WINDOWS A WORD CAN TAKE. "This year" and "last year" are the ORG's fiscal years
// (orgPeriodBounds), resolved by the server each run and handed to compile() as `periods`; this file
// never knows a date. "Ever" is no window.
export const PERIOD_KEYS = ["this_year", "last_year", "last_12_months", "ever"];
export const PERIOD_WORDS = { this_year: "this year", last_year: "last year", last_12_months: "in the last 12 months", ever: "ever" };

export const ENTITIES = {
  people: {
    label: "People",
    from: "donors d",
    base: ["d.deleted_at IS NULL", numbersPickable.NOT_ERASED("d"), "d.is_sample IS NOT TRUE"],
    orgCol: "d.org_id",
    person: "d.id",   // FIX-2 B: the person a row opens (never a column, never in a file)
    fields: {
      name:            { label: "Name", sql: "d.name", type: "text" },
      email:           { label: "Email", sql: "d.email", type: "text" },
      phone:           { label: "Phone", sql: "d.phone", type: "text" },
      // ASKS-1 (Sarah, CKRH): the street, before City, and the whole mailing
      // address for a mail merge or labels: street and line 2, then "City, ST ZIP".
      address:         { label: "Street address", sql: "d.address", type: "text" },
      address2:        { label: "Address line 2", sql: "d.address2", type: "text" },
      mailing_address: { label: "Full mailing address", sql: MAILING_ADDRESS_SQL("d"), type: "text" },
      city:            { label: "City", sql: "d.city", type: "text" },
      state:           { label: "State", sql: "d.state", type: "text" },
      zip:             { label: "ZIP", sql: "d.zip", type: "text" },
      stage:           { label: "Stage", sql: "d.stage", type: "text" },
      kind:            { label: "Person or organization", sql: "COALESCE(d.kind,'person')", type: "text" },
      lifetime:        { label: "Lifetime giving", sql: "COALESCE(d.total_giving,0)", type: "money" },
      gift_count:      { label: "Number of gifts", sql: "COALESCE(d.gift_count,0)", type: "number" },
      first_gift_date: { label: "First gift date", sql: "NULLIF(d.first_gift_date,'')", type: "date" },
      last_gift_date:  { label: "Last gift date", sql: "NULLIF(d.last_gift_date,'')", type: "date" },
      last_gift_amount:{ label: "Last gift amount", sql: "COALESCE(d.last_gift_amount,0)", type: "money" },
      owner:           { label: "Assigned to", sql: "d.assigned_to_name", type: "text" },
      // WEALTH-1: the 1 to 5 score a person set (blank = not set). `wealth`: only
      // for someone who may see it; the server refuses a definition naming it otherwise.
      wealth_score:    { label: "Wealth Score", sql: "d.wealth_rating", type: "number", wealth: true },
      tags:            { label: "Tags", sql: "COALESCE(NULLIF(d.tags,''),'[]')", type: "tags" },
      person_type:     { label: "Person type", sql: "COALESCE(d.person_types,'[\"donor\"]'::jsonb)", type: "types" },
      deceased:        { label: "Deceased", sql: "COALESCE(d.deceased,false)", type: "bool" },
      do_not_contact:  { label: "Do not contact", sql: "COALESCE(d.do_not_contact,false)", type: "bool" },
      address_unmailable: { label: "Mail came back", sql: "COALESCE(d.address_unmailable,false)", type: "bool" },   // FIX-183
      // BUILD-98 (switch) Part 5 — hours, summed from the shifts.
      volunteer_hours: { label: "Volunteer hours", sql: `(SELECT COALESCE(SUM(vs.hours),0) FROM volunteer_shifts vs WHERE vs.person_id = d.id AND vs.org_id = d.org_id AND ${numbersServed.SERVED_LIVE("vs", "d.org_id")})`, type: "number" },   // RULES-1: served hours only
      // REPORTS-7: the largest single gift, the profile's rule (largestGift.js), so "largest gift first" sorts by it.
      largest_gift:    { label: "Largest gift", sql: numbersLargest.LARGEST_GIFT("d"), type: "money" },
      // REPORTS-7 · THE WORDS (type "when"): a rule that is true or not of a person, filter-only, never a
      // column. Its SQL is shared/numbers/personWhen.js's, built at compile time with the org's windows.
      // `takes`: what the rule needs besides yes/no (an amount, a fund, an event); `period`: it takes a window.
      gave_last_year:    { label: "Gave last year", type: "when", when: "gave", window: "last_year", words: { yes: "gave last year", no: "not last year" } },
      gave_this_year:    { label: "Gave this year", type: "when", when: "gave", window: "this_year", words: { yes: "gave this year", no: "not this year" } },
      gave_total:        { label: "Gave over an amount", type: "when", when: "gaveOver", takes: "money", period: true, words: { yes: "gave over", no: "did not give over" } },
      gave_to_fund:      { label: "Gave to a fund", type: "when", when: "gaveToFund", takes: "fund", period: true, words: { yes: "gave to", no: "did not give to" } },
      // REPORTS-9 · THE CHECKBOXES' WORDS. "Gave between" has both ends in it ($500 means $500 is in); "Gave over an
      // amount" stays more than, as every saved report means it. gives_monthly is givesMonthly.js's own rule.
      gave_between:      { label: "Gave between", type: "when", when: "gaveBetween", takes: "range", period: true, words: { yes: "gave", no: "did not give" } },
      gave_by_method:    { label: "Paid by", type: "when", when: "gaveBy", takes: "methods", period: true, words: { yes: "paid by", no: "did not pay by" } },
      gave_ever:         { label: "Has ever given", type: "when", when: "gave", window: "ever", words: { yes: "have given", no: "have never given" } },
      gives_monthly:     { label: "Gives every month", type: "when", when: "monthly", words: { yes: "give every month", no: "do not give every month" } },
      has_mailing_address: { label: "Has a mailing address", type: "when", when: "mailable", words: { yes: "have a mailing address", no: "have no full mailing address" } },
      // REPORTS-9: what a person gave in the org's year (personWhen.js GIVEN). A column and a sort; the filter is "Gave between".
      given_last_year:   { label: "Given last year", type: "money", given: "last_year", columnOnly: true },
      given_this_year:   { label: "Given this year", type: "money", given: "this_year", columnOnly: true },
      gives_on_schedule: { label: "Gives on a schedule", type: "when", when: "schedule", words: { yes: "give on a schedule", no: "do not give on a schedule" } },
    },
    custom: { entity: "donor", sql: key => `d.custom_fields->>'${key}'` },
  },
  gifts: {
    label: "Gifts",
    from: "gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id LEFT JOIN fin_funds f ON f.id = g.fund_id" + GIFT_CAMPAIGN,
    base: [numbersMoney.LIVE("d"), "g.is_sample IS NOT TRUE", numbersMoney.MONEY("g")],
    // FLOWS-9 (W-1113-Finance-27X): a gifts report's Count is the gifts (giftCount.js COUNTED); a refund row and a gift refunded in full are listed, not counted.
    countWhere: numbersMoney.GIFT("g"),
    countSql: `COUNT(*) FILTER (WHERE ${numbersMoney.GIFT("g")})`,
    orgCol: "g.org_id",
    person: numbersGiftPerson.PERSON_ID("d"),   // SAFE-8: none for an erased person · FIX-2 B: the person a row opens (never a column, never in a file)
    fields: {
      donor:           { label: "Donor", sql: numbersGiftPerson.PERSON_NAME("d"), type: "text" },
      amount:          { label: "Amount", sql: "g.amount", type: "money", sum: true },
      date:            { label: "Date", sql: "g.date", type: "date" },
      month:           { label: "Month", sql: "LEFT(g.date,7)", type: "text", groupOnly: true },
      year:            { label: "Year", sql: "LEFT(g.date,4)", type: "text", groupOnly: true },
      fund:            { label: "Fund", sql: "COALESCE(f.name,'Unrestricted (no fund)')", type: "text" },
      campaign:        { label: "Appeal", sql: "COALESCE(gc.name, NULLIF(g.campaign,''))", type: "text" },
      type:            { label: "Gift type", sql: "g.type", type: "text" },
      payment_method:  { label: "Payment method", sql: "g.payment_method", type: "text" },
      // NUMBERS-9 item 6: No = waiting to be thanked (shared/numbers/thankBacklog.js WAITING) over the dates the
      // report picks; Home counts from the day the org started with Steward, so the two agree on that window.
      // A sample person's gift is in no backlog, so it is neither Yes nor No.
      acknowledged:    { label: "Thanked", sql: `(CASE WHEN d.is_sample IS TRUE THEN NULL ELSE ${numbersThanks.THANKED_OR_AWAITING("g")} END)`, type: "bool",
                         sentence: "Thanked: Yes when a thank-you is logged. No when the gift is waiting to be thanked, in whatever dates this report covers; Home counts the same gifts from the day you started with Steward. A refund, a gift refunded in full and sample data are neither." },   // THANKS-1: the one thank-you rule; NUMBERS-8: No = Home's not yet thanked, a refund is neither
      acknowledged_via:{ label: "Thanked how", sql: `(CASE WHEN NOT ${numbersThanks.OLD_TAX_LETTER("g")} THEN g.acknowledged_via END)`, type: "text" },   // FIX-156: an old tax letter's mark is not how anybody was thanked
      tribute:         { label: "Tribute", sql: "g.tribute_name", type: "text" },
      donor_stage:     { label: "Donor stage", sql: "d.stage", type: "text" },
      donor_kind:      { label: "Donor is person or organization", sql: "COALESCE(d.kind,'person')", type: "text" },
      // BUILD-102 (Steward Give) Part 5 — which email brought this gift in. Stored
      // on the gift, so the question is answered over the SAME rows every money
      // figure comes from rather than in a separate analytics product nobody
      // reconciles against the money. "(not tagged)" rather than blank, because a
      // grouping needs a row for the gifts that arrived without tags — otherwise
      // the total of the groups is quietly less than the total of the gifts.
      utm_source:      { label: "Link source", sql: "COALESCE(NULLIF(g.utm_source,''),'(not tagged)')", type: "text" },
      utm_medium:      { label: "Link medium", sql: "COALESCE(NULLIF(g.utm_medium,''),'(not tagged)')", type: "text" },
      utm_campaign:    { label: "Link campaign", sql: "COALESCE(NULLIF(g.utm_campaign,''),'(not tagged)')", type: "text" },
      form:            { label: "Donation form", sql: "(SELECT gp.title FROM giving_pages gp WHERE gp.id = g.giving_page_id)", type: "text" },
    },
    custom: { entity: "gift", sql: key => `g.custom_fields->>'${key}'` },
  },
  pledges: {
    label: "Pledges",
    from: `pledges p JOIN donors d ON d.id = p.donor_id AND d.org_id = p.org_id ${numbersPledges.NEXT_INSTALLMENT("p")}`,   // FIX-243: nx, the first payment not in yet, as the profile reads it
    base: ["d.deleted_at IS NULL"],
    orgCol: "p.org_id",
    person: numbersGiftPerson.PERSON_ID("d"),   // SAFE-8: none for an erased person · FIX-2 B: the person a row opens (never a column, never in a file)
    fields: {
      donor:     { label: "Donor", sql: numbersGiftPerson.PERSON_NAME("d"), type: "text" },
      amount:    { label: "Pledged", sql: "p.amount", type: "money", sum: true },
      paid:      { label: "Paid", sql: numbersPledges.PAID_OF("p"), type: "money", sum: true },
      remaining: { label: "Still to come", sql: `GREATEST(p.amount - ${numbersPledges.PAID_OF("p")}, 0)`, type: "money", sum: true },
      due_date:  { label: "Next due", sql: numbersPledges.NEXT_DUE("p"), type: "date" },   // FIX-243
      status:    { label: "Status", sql: "p.status", type: "text" },
      is_match:  { label: "Expected employer match", sql: "COALESCE(p.is_match,false)", type: "bool" },
    },
  },
  // NUMBERS-13 item 2: every plan, card and offline (shared/numbers/recurringPlans.js PLANS), on the people the
  // headline counts; "A month" is each plan's monthly equivalent and "Running" is the headline's rule.
  recurring: {
    label: "Monthly and recurring gifts",
    from: `${numbersRecurring.PLANS()} rs JOIN donors d ON d.id = rs.donor_id AND d.org_id = rs.org_id`,
    base: [numbersHouseholds.PERSON("d")],
    orgCol: "rs.org_id",
    person: numbersGiftPerson.PERSON_ID("d"),   // SAFE-8: none for an erased person · FIX-2 B: the person a row opens (never a column, never in a file)
    fields: {
      donor:         { label: "Donor", sql: numbersGiftPerson.PERSON_NAME("d"), type: "text" },
      monthly:       { label: "A month", sql: "rs.monthly", type: "money", sum: true },
      amount:        { label: "Amount", sql: "rs.amount", type: "money", sum: true },
      interval:      { label: "Every", sql: "rs.every", type: "text" },
      standing:      { label: "Where it stands", sql: "rs.standing", type: "text" },
      source:        { label: "Card or offline", sql: "rs.source", type: "text" },
      running:       { label: "Running", sql: "rs.running", type: "bool" },
      status:        { label: "Status", sql: "rs.status", type: "text" },
      failure_count: { label: "Times the card failed", sql: "COALESCE(rs.failure_count,0)", type: "number" },
      started:       { label: "Started", sql: "to_char(rs.created_at,'YYYY-MM-DD')", type: "date" },
    },
  },
  // BUILD-99 (major gifts) Part 6 — PROPOSALS EXPORT WITH ALL THEIR FIELDS.
  // `opportunities` is the table (shared/proposalShape.js says why there is no
  // second one), so a saved report over proposals and the Proposals screen read
  // the same rows — and `status` is deliberately NOT a field here: it is DERIVED
  // from the stage, and offering both would let somebody build a report whose
  // two columns could look like they disagreed.
  // BUILD-100 (grants) Part 5 — grants in the builder's own vocabulary. Every
  // field is a NAME whose SQL is written here (the Part 3 rule: a field is
  // never a string of SQL a definition supplied), so a saved grant report is
  // as safe to store, share and schedule as any other.
  //
  // `received` and `spent` are SUBQUERIES on the award pledge and the spend
  // table rather than columns, because that is where the truth is — a
  // `grants.received` column would be a second place for the same number to
  // live and the two would drift. Part 4's route reads it the same way.
  grants: {
    label: "Grants",
    from: `grants gr
             LEFT JOIN donors fd ON fd.id = gr.funder_donor_id AND fd.org_id = gr.org_id
             LEFT JOIN fin_funds gf ON gf.id = gr.fund_id AND gf.org_id = gr.org_id
             LEFT JOIN users go ON go.id = gr.officer_id AND go.org_id = gr.org_id`,
    base: ["gr.is_sample IS NOT TRUE"],
    orgCol: "gr.org_id",
    person: "fd.id",  // FIX-2 B: the funder, when the funder is a person record
    fields: {
      funder:       { label: "Funder", sql: "COALESCE(fd.name, gr.funder, '(not named)')", type: "text" },
      program:      { label: "Programme", sql: "COALESCE(NULLIF(gr.program,''),'(not stated)')", type: "text" },
      status:       { label: "Status", sql: "gr.status", type: "text" },
      requested:    { label: "Requested", sql: "COALESCE(gr.amount_requested, gr.amount)", type: "money", sum: true },
      awarded:      { label: "Awarded", sql: "COALESCE(gr.amount_awarded, 0)", type: "money", sum: true },
      received:     { label: "Received",
        sql: numbersPledges.GRANT_RECEIVED("gr"),
        type: "money", sum: true },
      spent:        { label: "Spent",
        sql: `COALESCE((SELECT SUM(sp.amount) FROM grant_spend sp
                         WHERE sp.org_id = gr.org_id AND sp.grant_id = gr.id), 0)`,
        type: "money", sum: true },
      restriction:  { label: "Restriction", sql: "COALESCE(gr.restriction,'(not set)')", type: "text" },
      fund:         { label: "Fund", sql: "COALESCE(gf.name,'Unrestricted (no fund)')", type: "text" },
      officer:      { label: "Officer", sql: "COALESCE(go.name,'(nobody)')", type: "text" },
      cycle:        { label: "Cycle", sql: "COALESCE(NULLIF(gr.cycle_name,''),'(none)')", type: "text" },
      deadline:     { label: "Next deadline", sql: "gr.deadline", type: "date" },
      report_due:   { label: "Report due", sql: "gr.report_due", type: "date" },
      decline_reason: { label: "Why declined", sql: "COALESCE(gr.decline_reason,'')", type: "text" },
      // The YEAR a grant was AWARDED, which is the axis "awarded vs requested
      // by year" turns on. A grant requested in 2026 and awarded in 2027
      // belongs to 2027 for this purpose, and the label says so.
      awarded_year: { label: "Year awarded", sql: "LEFT(COALESCE(gr.awarded_at::text,''),4)", type: "text", groupOnly: true },
      released_on:  { label: "Restricted until", sql: "gr.restricted_until", type: "date" },
    },
  },
  proposals: {
    label: "Proposals",
    from: "opportunities o JOIN donors d ON d.id = o.donor_id AND d.org_id = o.org_id LEFT JOIN fin_funds f ON f.id = o.fund_id AND f.org_id = o.org_id",
    base: ["d.deleted_at IS NULL", numbersPickable.NOT_ERASED("d"), "d.is_sample IS NOT TRUE"],
    orgCol: "o.org_id",
    person: "d.id",   // FIX-2 B: the person a row opens (never a column, never in a file)
    fields: {
      donor:        { label: "Person", sql: "d.name", type: "text" },
      purpose:      { label: "What the ask is for", sql: "COALESCE(NULLIF(o.name,''),'(not stated)')", type: "text" },
      ask:          { label: "Ask amount", sql: "o.target_amount", type: "money", sum: true },
      stage:        { label: "Stage", sql: "o.proposal_stage", type: "text" },
      probability:  { label: "Probability you set", sql: "o.probability", type: "number" },
      expected:     { label: "Expected close", sql: "o.expected_close", type: "date" },
      fund:         { label: "Fund", sql: "COALESCE(f.name,'Unrestricted (no fund)')", type: "text" },
      officer:      { label: "Officer", sql: "o.officer_name", type: "text" },
      notes:        { label: "Notes", sql: "COALESCE(o.notes,'')", type: "text" },
      decline_reason: { label: "Why it was declined", sql: "COALESCE(o.decline_reason,'')", type: "text" },
      declined_on:  { label: "Declined on", sql: "NULLIF(o.declined_on,'')", type: "date" },
      committed:    { label: "Committed amount", sql: "o.gift_amount", type: "money", sum: true },
      commit_kind:  { label: "Recorded as", sql: "COALESCE(o.commit_kind,'')", type: "text" },
      opened:       { label: "Opened", sql: "to_char(o.created_at,'YYYY-MM-DD')", type: "date" },
      closed:       { label: "Closed", sql: "to_char(o.closed_at,'YYYY-MM-DD')", type: "date" },
      opened_by:    { label: "Opened by", sql: "COALESCE(o.created_by_name,'')", type: "text" },
    },
  },
  interactions: {
    label: "Conversations and notes",
    from: "interactions i JOIN donors d ON d.id = i.donor_id AND d.org_id = i.org_id",
    base: ["d.deleted_at IS NULL", numbersPickable.NOT_ERASED("d")],
    orgCol: "i.org_id",
    person: "d.id",   // FIX-2 B: the person a row opens (never a column, never in a file)
    fields: {
      donor:  { label: "Donor", sql: "d.name", type: "text" },
      type:   { label: "Kind", sql: "i.type", type: "text" },
      date:   { label: "Date", sql: "i.date", type: "date" },
      note:   { label: "Note", sql: "i.note", type: "text" },
      by:     { label: "Logged by", sql: "i.logged_by_name", type: "text" },
    },
  },
};
export const ENTITY_KEYS = Object.keys(ENTITIES);

// Operators, per field type. A comparison the type cannot take is refused.
export const OPS = {
  eq: { label: "is", types: ["text", "number", "money", "date", "bool"] },
  ne: { label: "is not", types: ["text", "number", "money", "date", "bool"] },
  gt: { label: "more than", types: ["number", "money"] },
  gte: { label: "at least", types: ["number", "money"] },
  lt: { label: "less than", types: ["number", "money"] },
  lte: { label: "at most", types: ["number", "money"] },
  before: { label: "before", types: ["date"] },
  on_or_after: { label: "on or after", types: ["date"] },
  on_or_before: { label: "on or before", types: ["date"] },   // REPORTS-9: the panel's "to" date, that day in it
  between: { label: "between", types: ["date", "number", "money"] },
  contains: { label: "contains", types: ["text", "tags", "types"] },
  in: { label: "is one of", types: ["text", "tags", "types"] },   // REPORTS-9: any of these tags
  empty: { label: "is empty", types: ["text", "date", "number", "money"] },
  not_empty: { label: "is not empty", types: ["text", "date", "number", "money"] },
  // REPORTS-7: a word is true of the row (yes) or not (no).
  yes: { label: "yes", types: ["when"] },
  no: { label: "no", types: ["when"] },
};

export const MAX_RULES = 40;
export const MAX_DEPTH = 3;
export const MAX_COLUMNS = 20;
export const ROW_CAP = 2000;

const ISO = /^\d{4}-\d{2}-\d{2}$/;
// Custom-field keys are the org's own and go INTO the SQL text as a JSON key,
// so only a key of this exact shape is accepted — the one place a name becomes
// SQL, fenced as tightly as anything in the product.
export const CUSTOM_KEY = /^[a-z][a-z0-9_]{0,59}$/;

export function fieldFor(entityKey, fieldKey, customDefs = []) {
  const E = ENTITIES[entityKey];
  if (!E) return null;
  if (E.fields[fieldKey]) return { key: fieldKey, ...E.fields[fieldKey] };
  const m = /^cf:(.+)$/.exec(String(fieldKey || ""));
  if (m && E.custom && CUSTOM_KEY.test(m[1])) {
    const def = customDefs.find(d => d.key === m[1] && d.entity === E.custom.entity);
    if (!def) return null;
    const raw = E.custom.sql(m[1]), extra = def.type === "long_text" ? { long: true } : {};
    // REPORTS-9: an amount is stored in whole cents (an old one as the text it came as), and a pick-several field as a
    // list. Both were read as raw text. `raw` keeps that reading for the text rules a saved report may already hold.
    if (def.type === "money") return { key: fieldKey, label: def.label, type: "money", custom: true, raw,
      sql: `(CASE WHEN jsonb_typeof(${raw.replace("->>", "->")}) = 'number' THEN (${raw})::numeric / 100 WHEN (${raw}) ~ '^-{0,1}[0-9]+([.][0-9]+){0,1}$' THEN (${raw})::numeric END)` };
    if (def.type === "multi_select") return { key: fieldKey, label: def.label, type: "tags", custom: true, raw,
      sql: `(CASE WHEN jsonb_typeof(${raw.replace("->>", "->")}) = 'array' THEN ${raw} ELSE '[]' END)` };
    const t = def.type === "number" || def.type === "currency" ? "number" : def.type === "date" ? "date" : def.type === "checkbox" ? "bool" : "text";
    const sql = t === "number" ? `NULLIF(${raw},'')::numeric` : t === "bool" ? `(${raw} IN ('true','yes','1'))` : raw;
    return { key: fieldKey, label: def.label, sql, type: t, custom: true, ...extra };
  }
  return null;
}

// REPORTS-9: does a definition's filter read this field, at any depth.
export function filtersOn(def, key) {
  const reads = n => !!n && (Array.isArray(n.rules) ? n.rules.some(x => filtersOn({ filter: x }, key)) : n.field === key);
  return reads(def && def.filter);
}

// REPORTS-9: the one window a people report's giving rules name ("gave $500 or more last year"), or null when they
// name none, or more than one. Only what people DID counts: "has not given this year" names no money.
export function moneyWindow(filter) {
  const seen = new Set();
  const walk = n => {
    if (!n) return;
    if (Array.isArray(n.rules)) return n.rules.forEach(walk);
    const f = ENTITIES.people.fields[n.field];
    if (!f || f.type !== "when" || n.cmp === "no") return;
    const w = f.window || (f.period ? n.period : null);
    if (w && w !== "ever") seen.add(w);
  };
  walk(filter);
  return seen.size === 1 ? [...seen][0] : null;
}

// Validate and compile a definition. Returns { ok, errors } or the SQL
// fragments with every value as a $-placeholder offset from `paramStart`.
export function compile(def, opts = {}) {
  const { customDefs = [], paramStart = 1 } = opts;
  const errors = [];
  const E = typeof def?.entity === "string" && Object.hasOwn(ENTITIES, def.entity) ? ENTITIES[def.entity] : null;
  if (!E) return { ok: false, errors: ["What is this report about? Choose people, gifts, pledges, recurring gifts or conversations."] };
  const params = [];
  const ph = v => { params.push(v); return `$${paramStart + params.length - 1}`; };

  // REPORTS-7: a word's SQL (personWhen.js, `?` placeholders) with its values bound here as $n.
  const periods = opts.periods || null;
  const bindQ = ({ sql, args }) => { let i = 0; return sql.replace(/\?/g, () => ph(args[i++])); };
  const windowOf = key => {
    if (key === "ever") return null;
    const w = periods && periods[key];
    if (!w || !ISO.test(String(w.from || "")) || !ISO.test(String(w.to || ""))) { errors.push("internal: the org's years were not given to the report"); return { from: "2000-01-01", to: "2000-01-01" }; }
    return w;
  };
  // REPORTS-9: a column that is money over a window (given_last_year) gets its SQL here, from the org's own years.
  const resolved = f => (f && f.given ? { ...f, sql: numbersWhen.GIVEN("d", windowOf(f.given)) } : f);
  const cols = (Array.isArray(def.columns) ? def.columns : []).slice(0, MAX_COLUMNS);
  const colFields = [];
  for (const c of cols) {
    const f = resolved(fieldFor(def.entity, c, customDefs));
    if (!f) errors.push(`Steward does not have a column called "${c}".`);
    else if (f.groupOnly && !def.groupBy) errors.push(`${f.label} is only for grouping.`);
    else if (f.type === "when") errors.push(`${f.label} is a rule, not a column.`);
    else colFields.push(f);
  }
  if (!colFields.length && !def.groupBy) errors.push("Choose at least one column.");

  const whenSql = (f, node) => {
    const W = numbersWhen;
    let pred;
    const period = f.window || (f.period ? (PERIOD_KEYS.includes(node.period) ? node.period : null) : null);
    if (f.period && !period) { errors.push(`${f.label} needs a time: this year, last year, the last 12 months or ever.`); return "FALSE"; }
    if (f.when === "gave") pred = W.gave("d", windowOf(period));
    else if (f.when === "gaveOver") {
      const n = Number(node.value);
      if (node.value === "" || node.value == null || !Number.isFinite(n) || n < 0) { errors.push(`${f.label} needs an amount.`); return "FALSE"; }
      pred = W.gaveOver("d", windowOf(period), n);
    } else if (f.when === "gaveBetween") {
      const ends = Array.isArray(node.value) ? node.value : [];
      const [low, high] = [0, 1].map(i => (ends[i] === "" || ends[i] == null ? null : Number(ends[i])));
      if ((low == null && high == null) || [low, high].some(n => n != null && (!Number.isFinite(n) || n < 0))) { errors.push(`${f.label} needs an amount.`); return "FALSE"; }
      pred = W.gaveBetweenAmounts("d", windowOf(period), low, high);
    } else if (f.when === "gaveToFund" || f.when === "gaveBy") {
      const some = (Array.isArray(node.value) ? node.value : [node.value]).map(x => String(x ?? "").trim()).filter(Boolean);
      if (!some.length) { errors.push(`${f.label} needs ${f.when === "gaveBy" ? "a way of paying" : "a fund"}.`); return "FALSE"; }
      pred = f.when === "gaveBy" ? W.gaveBy("d", windowOf(period), some) : W.gaveToFund("d", windowOf(period), some);
    } else if (f.when === "monthly") pred = W.givesMonthly("d", opts.monthlyIds || []);
    else if (f.when === "mailable") pred = W.mailable("d"); else if (f.when === "schedule") pred = W.givesOnSchedule("d");
    else { errors.push(`Steward cannot filter on "${node.field}".`); return "FALSE"; }
    const sql = bindQ(pred);
    return node.cmp === "no" ? `NOT ${sql}` : sql;
  };

  let ruleCount = 0;
  const walk = (node, depth) => {
    if (!node) return "";
    if (Array.isArray(node.rules)) {
      // DEPTH COUNTS GROUPS, not the conditions inside them: three groups
      // deep is three, however many filters the innermost one holds.
      if (depth > MAX_DEPTH) { errors.push(`Filters can nest ${MAX_DEPTH} groups deep at most.`); return "FALSE"; }
      const join = node.op === "or" ? " OR " : " AND ";
      const parts = node.rules.map(r => walk(r, Array.isArray(r?.rules) ? depth + 1 : depth)).filter(Boolean);
      return parts.length ? `(${parts.join(join)})` : "";
    }
    ruleCount++;
    let f = fieldFor(def.entity, node.field, customDefs);
    if (f && f.raw && !(f.type === "tags" ? ["in"] : ["gt", "gte", "lt", "lte", "between"]).includes(node.cmp)) f = { ...f, type: "text", sql: f.raw };
    if (!f) { errors.push(`Steward cannot filter on "${node.field}".`); return "FALSE"; }
    if (f.columnOnly) { errors.push(`${f.label} is a column. Filter with "Gave between" instead.`); return "FALSE"; }
    const op = OPS[node.cmp];
    if (!op || !op.types.includes(f.type)) { errors.push(`${f.label} cannot be filtered with "${node.cmp}".`); return "FALSE"; }
    if (f.type === "when") return whenSql(f, node);
    const v = node.value;
    const num = x => { const n = Number(x); if (!Number.isFinite(n)) errors.push(`${f.label} needs a number.`); return n; };
    const date = x => { if (!ISO.test(String(x || ""))) errors.push(`${f.label} needs a date (YYYY-MM-DD).`); return String(x || ""); };
    const val = x => f.type === "date" ? date(x) : (f.type === "number" || f.type === "money") ? num(x) : f.type === "bool" ? (x === true || x === "true") : String(x ?? "");
    switch (node.cmp) {
      // HONEST-13 item 3 (fleet: Stage is "Prospect" found nobody; the rows say "prospect"): words compare without case.
      case "eq": return f.type === "text" ? `LOWER(${f.sql}) = LOWER(${ph(val(v))})` : `${f.sql} = ${ph(val(v))}`;
      case "ne": return f.type === "text" ? `LOWER(${f.sql}) IS DISTINCT FROM LOWER(${ph(val(v))})` : `${f.sql} IS DISTINCT FROM ${ph(val(v))}`;
      case "gt": return `${f.sql} > ${ph(val(v))}`;
      case "gte": return `${f.sql} >= ${ph(val(v))}`;
      case "lt": return `${f.sql} < ${ph(val(v))}`;
      case "lte": return `${f.sql} <= ${ph(val(v))}`;
      case "before": return `${f.sql} < ${ph(val(v))}`;
      case "on_or_after": return `${f.sql} >= ${ph(val(v))}`;
      case "on_or_before": return `${f.sql} <= ${ph(val(v))}`;
      case "between": {
        const a = Array.isArray(v) ? v : [];
        if (a.length !== 2) { errors.push(`${f.label} "between" needs two values.`); return "FALSE"; }
        return `(${f.sql} >= ${ph(val(a[0]))} AND ${f.sql} <= ${ph(val(a[1]))})`;
      }
      case "contains":
        if (f.type === "tags" || f.type === "types")
          return `EXISTS (SELECT 1 FROM jsonb_array_elements_text((${f.sql})::jsonb) x WHERE LOWER(x) = LOWER(${ph(String(v ?? ""))}))`;
        return `${f.sql} ILIKE ${ph("%" + String(v ?? "").replace(/[\\%_]/g, m => "\\" + m) + "%")}`;
      case "in": {
        // A choice is matched as it is stored too, so a stored space at the end does not hide it.
        const a = [...new Set((Array.isArray(v) ? v.flatMap(x => [String(x).trim(), String(x)]) : String(v || "").split(",").map(x => x.trim())).filter(x => x.trim()))];
        if (!a.length) { errors.push(`${f.label} "is one of" needs at least one value.`); return "FALSE"; }
        if (f.type === "tags" || f.type === "types")
          return `EXISTS (SELECT 1 FROM jsonb_array_elements_text((${f.sql})::jsonb) x WHERE LOWER(x) = ANY(${ph(a.map(x => x.toLowerCase()))}))`;
        return f.type === "text" ? `LOWER(${f.sql}) = ANY(${ph(a.map(x => x.toLowerCase()))})` : `${f.sql} = ANY(${ph(a)})`;
      }
      case "empty": return `(${f.sql} IS NULL${f.type === "text" ? ` OR ${f.sql} = ''` : ""})`;
      case "not_empty": return `(${f.sql} IS NOT NULL${f.type === "text" ? ` AND ${f.sql} <> ''` : ""})`;
    }
    return "FALSE";
  };
  const filterSql = def.filter ? walk(def.filter, 1) : "";
  if (ruleCount > MAX_RULES) errors.push(`A report can have ${MAX_RULES} filters at most.`);

  let group = null;
  if (def.groupBy) {
    const g = fieldFor(def.entity, def.groupBy, customDefs);
    if (!g || g.type === "when") errors.push(`Steward cannot group by "${def.groupBy}".`);
    else group = g;
  }
  let sortField = null, thenField = null;
  if (def.sort?.field) {
    sortField = group ? null : resolved(fieldFor(def.entity, def.sort.field, customDefs));
    if (sortField && sortField.type === "when") sortField = null;
    if (!group && !sortField) errors.push(`Steward cannot sort by "${def.sort.field}".`);
    // WEALTH-1: a second key ("by Wealth Score, then lifetime").
    if (!group && def.sort.then?.field) {
      thenField = resolved(fieldFor(def.entity, def.sort.then.field, customDefs));
      if (!thenField) errors.push(`Steward cannot sort by "${def.sort.then.field}".`);
    }
  }
  if (errors.length) return { ok: false, errors };

  // REPORTS-9: the dollars beside a count of people: what they gave in the window the report names, else in all.
  const spoken = def.entity === "people" ? moneyWindow(def.filter) : null;
  const money = def.entity !== "people" ? null : spoken
    ? { window: spoken, sql: numbersWhen.GIVEN("d", windowOf(spoken)) } : { window: "ever", sql: E.fields.lifetime.sql };
  if (errors.length) return { ok: false, errors };

  const where = [...E.base];
  if (filterSql) where.push(filterSql);
  // The server runs this through db.js's query(), which rewrites every `?` to a
  // placeholder. The compiled SQL is written with $n placeholders and must
  // never contain a `?` of its own, or a value would bind to the wrong slot.
  const sqlText = [E.from, ...where, ...colFields.map(f => f.sql), group ? group.sql : ""].join(" ");
  if (sqlText.includes("?")) return { ok: false, errors: ["internal: the compiled report contains a ? and would bind wrongly"] };
  const sums = Object.entries(E.fields).filter(([, f]) => f.sum).map(([k, f]) => ({ key: k, label: f.label, sql: f.sql }));
  return {
    ok: true, entity: def.entity, from: E.from, orgCol: E.orgCol, countSql: E.countSql || null, countWhere: E.countWhere || null, money, person: E.person || null, where, params,
    columns: colFields.map(f => ({ key: f.key, label: f.label, type: f.type, sql: f.sql })),
    group: group ? { key: group.key, label: group.label, sql: group.sql } : null,
    sums,
    sort: group ? null : (sortField ? { sql: sortField.sql, dir: def.sort.dir === "asc" ? "ASC" : "DESC",
      then: thenField ? { sql: thenField.sql, dir: def.sort.then.dir === "asc" ? "ASC" : "DESC" } : null } : null),
    limit: Math.min(Number(def.limit) > 0 ? Number(def.limit) : ROW_CAP, ROW_CAP),
  };
}

// ── THE TWELVE ─────────────────────────────────────────────────────────────
// `handler` reports call Reports' own function with these params (the server
// supplies the year); `builder` reports are definitions this module compiles.
// `today`/fiscal boundaries are resolved by the server at run time, so a saved
// "this year" is this year every time it runs.
export const STANDARD_REPORTS = [
  { key: "lybunt", name: "Gave last year, not this year", question: "Who gave last year and not yet this year?", kind: "handler", handler: "lybunt", params: { yearMode: "fiscal" } },
  { key: "sybunt", name: "Gave before last year, not last year or this", question: "Who gave in some year before last, and not last year or this year?", kind: "handler", handler: "sybunt", params: { yearMode: "fiscal" } },
  { key: "first-time", name: "First-time donors this year", question: "Who gave for the very first time this year?", kind: "builder",
    def: { entity: "people", columns: ["name", "first_gift_date", "lifetime", "email"], filter: { op: "and", rules: [{ field: "first_gift_date", cmp: "on_or_after", value: "{{fyStart}}" }, { field: "first_gift_date", cmp: "before", value: "{{fyNext}}" }] }, sort: { field: "first_gift_date", dir: "desc" } } },   // ATLAS-26: "this year" ends when the year does
  { key: "by-fund", name: "Gifts by fund this year", question: "How much came in to each fund this year, and from how many gifts?", kind: "builder",
    def: { entity: "gifts", columns: [], groupBy: "fund", filter: { op: "and", rules: [{ field: "date", cmp: "on_or_after", value: "{{fyStart}}" }] } } },
  { key: "top-50", name: "Top 50 lifetime", question: "Who has given the most, ever?", kind: "handler", handler: "top-donors", params: { scope: "lifetime", limit: 50 } },
  { key: "monthly-givers", name: "Monthly givers and status", question: "Who gives every month, and is their card working?", kind: "builder",
    def: { entity: "recurring", columns: ["donor", "monthly", "interval", "standing", "source", "failure_count", "started"], filter: { op: "and", rules: [{ field: "running", cmp: "eq", value: true }] }, sort: { field: "monthly", dir: "desc" } } },
  { key: "pledges-outstanding", name: "Pledges outstanding", question: "What has been promised and not yet arrived?", kind: "builder",
    def: { entity: "pledges", columns: ["donor", "amount", "paid", "remaining", "due_date", "is_match"], filter: { op: "and", rules: [{ field: "status", cmp: "eq", value: "open" }] }, sort: { field: "due_date", dir: "asc" } } },
  { key: "by-month", name: "Gifts by month vs last year", question: "How does each month this year compare with the same month last year?", kind: "handler", handler: "by-month-vs-last-year", params: { yearMode: "fiscal" } },
  { key: "retention", name: "Retention by cohort", question: "Of last year's donors, how many gave again?", kind: "handler", handler: "retention", params: { yearMode: "fiscal" } },
  // COUNTS-1: the one Lost rule (shared/numbers/lapse.js lostSql), Re-engage's Lost & Found.
  { key: "lapsed-24", name: "Lost: over 24 months", question: "Who has not given in more than two years?", kind: "handler", handler: "lost", params: {} },
  // POLISH-14 item 6: the one backlog rule (thankBacklog.js) over Home's window, counted, totalled, in pages of 50.
  { key: "ack-backlog", name: "Acknowledgment backlog", question: "Which gifts has nobody thanked yet?", kind: "handler", handler: "ack-backlog", params: {} },
  // BUILD-98 (switch) Part 5 — volunteer-to-donor conversion.
  { key: "volunteers-who-give", name: "Volunteers who give", question: "Which of our volunteers also give?", kind: "builder",
    def: { entity: "people", columns: ["name", "volunteer_hours", "lifetime", "last_gift_date"], filter: { op: "and", rules: [{ field: "person_type", cmp: "contains", value: "volunteer" }, { field: "lifetime", cmp: "gt", value: 0 }] }, sort: { field: "name", dir: "asc" } } },
  // ── BUILD-100 (grants) Part 5 — the five grant reports ───────────────────
  // Three are builder definitions over the `grants` entity above. TWO are
  // HANDLERS, deliberately: a restricted balance and a deadline list are
  // COMPUTED (Part 4's four figures, Part 2's lead times and waiting state),
  // and expressing them as a second query would be a second computation that
  // could disagree with the screen. BUILD-98 Part 3's rule — the standard
  // reports read the SAME functions the screens do.
  { key: "grants-pipeline", name: "Grants pipeline", question: "What have we asked for, and where is each ask?", kind: "builder",
    def: { entity: "grants", columns: ["funder", "program", "status", "requested", "awarded", "deadline", "officer"],
           filter: { op: "and", rules: [{ field: "status", cmp: "in", value: ["researching", "loi", "invited", "submitted"] }] },
           sort: { field: "deadline", dir: "asc" } } },
  { key: "grants-by-funder", name: "Grants by funder", question: "How much has each funder been asked for, and given?", kind: "builder",
    def: { entity: "grants", columns: [], groupBy: "funder" } },
  { key: "grants-awarded-vs-requested", name: "Awarded vs requested by year", question: "Of what we asked for each year, how much came?", kind: "builder",
    def: { entity: "grants", columns: [], groupBy: "awarded_year",
           filter: { op: "and", rules: [{ field: "status", cmp: "in", value: ["awarded", "reporting", "closed"] }] } } },
  { key: "grant-deadlines-90", name: "Grant deadlines, next 90 days", question: "What is owed to a funder in the next three months?",
    kind: "handler", handler: "grant-deadlines", params: { days: 90 } },
  { key: "grant-restricted-balances", name: "Restricted balances by grant", question: "How much restricted money are we holding, and against which grant?",
    kind: "handler", handler: "grant-restricted" },
  { key: "gifts-by-link-source", name: "Gifts by link source", question: "Which email or ad brought this money in?",
    kind: "builder",
    def: { entity: "gifts", columns: [], groupBy: "utm_source",
           filter: { op: "and", rules: [{ field: "date", cmp: "on_or_after", value: "{{fyStart}}" }] } } },
  // WEALTH-1: Allie's list. Everyone, their Wealth Score, sorted by it (blanks last), then lifetime.
  { key: "donors-by-wealth", name: "Donors by Wealth Score", question: "Who has which Wealth Score, and what have they given?", kind: "builder", wealth: true,
    def: { entity: "people", columns: ["name", "wealth_score", "lifetime", "last_gift_date", "owner"], sort: { field: "wealth_score", dir: "desc", then: { field: "lifetime", dir: "desc" } } } },
  { key: "board-giving", name: "Board giving", question: "What has each board member given?", kind: "builder",
    def: { entity: "people", columns: ["name", "lifetime", "last_gift_date", "last_gift_amount"], filter: { op: "and", rules: [{ field: "person_type", cmp: "contains", value: "staff_board" }] }, sort: { field: "lifetime", dir: "desc" } } },
  // BUILD-101 Part 5 — memberships. Handler reports: the same functions the
  // Members screen and the Reports CSV read.
  { key: "members-by-level", name: "Members by level", question: "How many members does each level have, and what did they pay this year?", kind: "handler", handler: "members-by-level", params: {} },
  { key: "members-expiring", name: "Memberships expiring in 60 days", question: "Whose membership runs out soon?", kind: "handler", handler: "members-expiring", params: {} },
  { key: "members-lapsed", name: "Lapsed members", question: "Who let their membership lapse?", kind: "handler", handler: "members-lapsed", params: {} },
  { key: "members-new-renewed", name: "New and renewed members by month", question: "How many joined, and how many renewed, each month?", kind: "handler", handler: "members-new-renewed", params: {} },
  { key: "membership-revenue", name: "Membership and donation revenue", question: "What came in from memberships, beside what came in as donations?", kind: "handler", handler: "membership-revenue", params: {} },
  // BUILD-103 Part 6 — peer-to-peer. Both are HANDLERS, over the same gift
  // rows the P2P screen and the public page sum, so a saved report and the
  // screen can never show different figures.
  { key: "p2p-fundraisers", name: "Fundraisers by campaign", question: "Who is raising for us, and how much has each of them brought in?", kind: "handler", handler: "p2p-fundraisers", params: {} },
  { key: "p2p-teams", name: "Teams by campaign", question: "How is each team doing against its goal?", kind: "handler", handler: "p2p-teams", params: {} },
];

// REPORTS-7 · WHERE "BUILD A REPORT" STARTS. The sentence the box opens on, and the chips under it.
// A chip that is a ready-made report IS that report's definition (read from STANDARD_REPORTS, never
// copied), so a chip and the report it is named for count the same rows.
const stdDef = key => (STANDARD_REPORTS.find(r => r.key === key) || {}).def;
export const STARTING_SENTENCE = { entity: "people", columns: ["name", "largest_gift", "last_gift_date", "lifetime", "email"],
  filter: { op: "and", rules: [{ field: "gave_last_year", cmp: "yes" }, { field: "gave_this_year", cmp: "no" }] },
  sort: { field: "largest_gift", dir: "desc" } };
// REPORTS-9: Reports shows the first four under "Or pick one"; all of them are also read as phrases (reportWords.js).
export const STARTERS = [
  { key: "lybunt", label: "Gave last year, not this year", def: STARTING_SENTENCE },
  { key: "first-time", label: "First gift this year", def: stdDef("first-time") },
  { key: "pledges-outstanding", label: "Pledges outstanding", also: ["Pledges", "Pledges still owed", "Pledges owed", "Pledges due"], def: stdDef("pledges-outstanding") },
  { key: "by-fund", label: "Gifts by fund", def: stdDef("by-fund") },
  { key: "gave-over", label: "Gave over $1,000", def: { entity: "people", columns: ["name", "lifetime", "last_gift_date", "email"],
    filter: { op: "and", rules: [{ field: "gave_total", cmp: "yes", value: 1000, period: "this_year" }] }, sort: { field: "lifetime", dir: "desc" } } },
  { key: "monthly-givers", label: "Monthly givers", def: stdDef("monthly-givers") },
];

// Fill {{fyStart}} and friends from the server's clock and the org's fiscal
// year. Returns a new definition; the stored one keeps its placeholders.
export function resolveDateTokens(def, tokens) {
  const walk = n => {
    // REPORTS-9: inside a pair too ("between the start and the end of this year").
    if (typeof n === "string") return /^\{\{\w+\}\}$/.test(n) ? (tokens[n.slice(2, -2)] ?? n) : n;
    if (!n || typeof n !== "object") return n;
    if (Array.isArray(n)) return n.map(walk);
    return Object.fromEntries(Object.entries(n).map(([k, v]) => [k, walk(v)]));
  };
  return walk(def);
}

// Validates a definition before it is stored, without compiling it for a run.
export function validateDefinition(def, opts) {
  const y = { from: "2000-01-01", to: "2000-12-31" };
  const c = compile(resolveDateTokens(def, { fyStart: "2000-01-01", fyNext: "2001-01-01", twoYearsAgo: "2000-01-01", today: "2000-01-01",
    fyEnd: "2000-12-31", lyStart: "1999-01-01", lyEnd: "1999-12-31", last12Start: "1999-01-02" }),
    { ...opts, periods: { this_year: y, last_year: y, last_12_months: y } });
  return c.ok ? { ok: true, errors: [] } : { ok: false, errors: c.errors };
}

export const SCHEDULES = [null, "weekly"];

// WEALTH-1: does a definition (or a standard report) read the Wealth Score?
// FIX-253: a report about proposals lists everybody's asks, which are the Major Gifts page's.
// What a report is about is one word: anything else is closed, and compile refuses it.
export const usesAsks = def => !!def && (typeof def.entity === "string" ? def.entity === "proposals" : def.entity != null);
export const usesWealth = def => JSON.stringify(def || {}).includes("wealth_score");
