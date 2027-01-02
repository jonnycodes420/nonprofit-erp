// server/figures/donors.js · HOUSE-1 item 4. THE DONORS FIGURE SOURCES.
//
// figureSources.js (FIX-2 A, "every number opens") split by domain, moved
// VERBATIM: each piece below is marked "// SPLIT-2 figureSources.js piece N"
// and readSource("figureSources.js") (scripts/lib/readSource.js) lays the
// pieces back in N order, which is figureSources.js as it was. The lines
// outside the pieces only wire the files together.
"use strict";
const { lazy } = require("../shared/lazy");   // FIX-304: each is looked up once, when it is first needed
const personHas = lazy(() => require("../core/personHas"));
const lifetimeFile = lazy(() => require("../../shared/numbers/lifetime"));
const giftCheck = lazy(() => require("../../shared/numbers/giftCheck"));
const creditKept = lazy(() => require("../../shared/numbers/creditKept"));
const engagementFile = lazy(() => require("../insights/engagement"));
const donorStatus = lazy(() => require("../donors/donorStatus"));
const giftCount = lazy(() => require("../../shared/numbers/giftCount"));
const firstGift = lazy(() => require("../../shared/numbers/firstGift"));
const NO_FUND = require("../../shared/giftWords.js").NO_FUND_LABEL;   // FIX-90 item 4: a gift with no fund, in one word everywhere
const ASKED = () => require("../ai/askQuery");   // asked at call time: it reads this registry
const { SCHED_DUE, COUNTS_ROW, PERSON_COUNTS, CONFIRMED, query, LAST_GIFT_ORDER, LG9, NOT_CREDIT, IS_CREDIT, orgTime, inOrgDays, orgDayOf, money, meetings, NMONEY, FigureParamError, proposalShapeMod, BOOKKEEPER_EXCLUDED_TYPES, LAPSED_MEMBER_SQL, CONVERSATION_TYPES, CONTACT_ROWS_MAX, ACTIVITY_PART_WORDS, orgTz, ACTIVITY_SQL, AVERAGE_WORDS, ROUND2, DONOR_GIFT_SELECT, topGiversSql, figure } = require("./engine");
// Each piece is [its place in the original order, its sources].
module.exports = [
[5, {
// SPLIT-2 figureSources.js piece 5
  // REPORTS-4 · Members by status: active, grace, lapsed (a PERSON whose
  // latest membership lapsed and who holds none now) or cancelled, and
  // optionally one level. A deleted person is not a member.
  members: {
    label: "Members",
    measure: () => "count",
    params: { status: "word", level: "id" },
    sentence: p => `${{ active: "Active memberships", grace: "Memberships in their grace period", lapsed: "People whose latest membership lapsed and who hold none now", cancelled: "Canceled memberships" }[p.status] || "Every membership"}${p.level ? " at this level" : ""}, one row each.`,
    sql: (orgId, p) => {
      if (p.status && !["active", "grace", "lapsed", "cancelled"].includes(p.status)) throw new FigureParamError("status is active, grace, lapsed or cancelled.");
      const args = [orgId];
      let w = "";
      if (p.status) { w += " AND m.status = ?"; args.push(p.status); }
      if (p.status === "lapsed") w += ` AND ${LAPSED_MEMBER_SQL}`;
      if (p.level) { w += " AND m.level_id = ?"; args.push(p.level); }
      return {
        sql: `SELECT m.id, 'membership' AS type, m.donor_id, d.name, COALESCE(${require("../memberships/canceledOn").CANCELED_ON_SQL("m")}, m.expires_on::text, m.starts_on::text) AS date,
                     NULL::numeric AS amount, l.name || ' · ' || CASE WHEN m.status = 'cancelled' THEN 'Canceled' ELSE INITCAP(m.status) END AS detail
                FROM memberships m JOIN membership_levels l ON l.id = m.level_id AND l.org_id = m.org_id
                JOIN donors d ON d.id = m.donor_id AND d.org_id = m.org_id AND ${require("../../shared/numbers/memberRows").ON_FILE("d")}
               WHERE m.org_id = ?${w}`,
        args,
      };
    },
  },
// SPLIT-2 end
}],
[7, {
// SPLIT-2 figureSources.js piece 7
  conversations: {
    label: "Conversations logged",
    measure: () => "count",
    params: { from: "date:required", to: "date:required", by: "id" },
    sentence: (p, dd) => `Every call, meeting, email, ask and note somebody logged between ${dd(p.from)} and ${dd(p.to)}.`,
    sql: (orgId, p) => {
      const args = [orgId, p.from, p.to, CONVERSATION_TYPES];
      const where = p.by ? (args.push(p.by), " AND i.created_by = ?") : "";
      return {
        sql: `SELECT i.id, 'interaction' AS type, i.donor_id, d.name, i.date, NULL::numeric AS amount, INITCAP(i.type) AS detail
                FROM interactions i JOIN donors d ON d.id = i.donor_id AND d.org_id = i.org_id
               WHERE i.org_id = ? AND d.deleted_at IS NULL AND i.date >= ? AND i.date <= ?
                 AND i.type = ANY(?)${where}`,
        args,
      };
    },
  },
  "threads-closed": {
    label: "Follow-ups closed",
    measure: () => "count",
    params: { from: "date:required", to: "date:required", kind: "word:required", owner: "id" },
    sentence: (p, dd) => `Every follow-up ${p.kind === "dismissed" ? "closed without a conversation, with its reason," : "closed because the conversation happened,"} between ${dd(p.from)} and ${dd(p.to)}.`,
    sql: (orgId, p) => {
      const args = [orgId, p.from, p.to, p.kind];
      const where = p.owner ? (args.push(p.owner), " AND t.owner_id = ?") : "";
      return {
        sql: `SELECT t.id, 'thread' AS type, t.donor_id, d.name, ${orgDayOf('t.closed_at', 't')} AS date, NULL::numeric AS amount,
                     COALESCE(t.close_reason, t.next_step_label) AS detail
                FROM threads t JOIN donors d ON d.id = t.donor_id AND d.org_id = t.org_id
               WHERE t.org_id = ? AND d.deleted_at IS NULL AND t.closed_at IS NOT NULL
                 AND ${inOrgDays('t.closed_at', 't', '?', '?')} AND t.close_kind = ?${where}`,
        args,
      };
    },
  },
  milestones: {   // FIX-279: an amount in a waiting draft's subject is a key, shown here as …
    label: "Milestones crossed",
    measure: () => "count",
    params: { since: "date:required" },
    sentence: (p, dd) => `Every milestone Steward noticed on or after ${dd(p.since)}.`,
    sql: (orgId, p) => ({
      sql: `SELECT m.id, 'milestone' AS type, m.donor_id, d.name, ${orgDayOf('m.created_at', 'm')} AS date,
                   NULL::numeric AS amount, regexp_replace(m.subject, '[{][{][^}]*[}][}]', '…', 'g') AS detail
              FROM milestone_drafts m LEFT JOIN donors d ON d.id = m.donor_id AND d.org_id = m.org_id
             WHERE m.org_id = ? AND ${inOrgDays('m.created_at', 'm', '?', null)}`,
      args: [orgId, p.since],
    }),
  },

  // ── ONE PERSON'S RECORD (PROFILE-1) ─────────────────────────────────────
  // The four numbers at the top of a person's profile. Each is a source like
  // any other, so the number on the record and the rows in its drawer are the
  // same query and cannot disagree. Every one of them is scoped to the org by
  // its first argument AND to one person by a required `donor`.
  // LIFETIME GIVING — THE TRUE LIFETIME, AND THE GAP GETS A ROW.
  //
  // A person's lifetime is not always the gifts you can list. When a
  // nonprofit's history arrives as an imported AGGREGATE TOTAL, the import
  // writes `donors.total_giving` with NO gift rows behind it (BUILD-57 §2c) —
  // so the column is the real lifetime and the itemized gifts are only the
  // part of it Steward can name. Summing the gifts alone under-reports every
  // donor who came in with history, which is worse than the number this
  // replaced.
  //
  // So the difference is a ROW, at the end, in the oldest position — not a
  // footnote. It used to be a sentence under the tiles that only appeared on
  // the Overview tab; as a row it is IN the drawer, it is part of the total
  // that foots, and somebody who clicks the number to check it sees exactly
  // where the difference comes from instead of being told about it somewhere
  // else on the screen.
  //
  // The other direction is NOT symmetrical. When the itemized gifts come to
  // MORE than the column, the column is the stale one: it is a rollup that
  // `recalcDonorSummary` maintains, while the gift rows are the primary
  // record. A negative row would subtract real, visible money from a person's
  // lifetime on the word of a cache — and would read in the drawer as a
  // refund that nobody made. So no row is emitted and the figure is the
  // itemized sum, which is the number every gift on file can be pointed at.
  //
  // NUMBERS-2: the imported total is its own figure (donors.imported_*, see
  // donorSummary.js), kept by no recompute. Lifetime is that total plus the
  // gifts dated after the day it covers to (`imported_through`); a gift dated
  // on or before that day is already inside the old system's total, so it is
  // not a row here and is never counted twice.
  "donor-lifetime": {
    label: "Lifetime giving",
    measure: () => "sum",
    params: { donor: "id:required" },
    sentence: () => "Every gift this person has ever given, added up to the cent. A refund is a gift with a negative amount and comes off the total, exactly as it does everywhere else in Steward. A fee the donor chose to cover is part of the gift. Soft and matching credits are not gifts and are shown as Soft credit instead. A total brought in from an old system is one row of its own, with its source and the last day it covers; gifts in Steward dated on or before that day, and gifts with no date that came in the same file as the total, are already inside it, so they are not added again.",
    js: async (orgId, p) => {
      const d = await personHas().live(orgId, p.donor);
      if (!d) return [];
      const through = d.imported_total != null && d.imported_through ? String(d.imported_through).slice(0, 10) : null;
      const rows = await query(`${DONOR_GIFT_SELECT} AND ${COUNTS_ROW("g")} AND ${lifetimeFile().AFTER_IMPORT("g", "d")} ORDER BY g.date DESC NULLS LAST, g.id DESC`, [orgId, p.donor]);
      if (d.imported_total == null) return rows;
      const n = Number(d.imported_gift_count) || 0;
      return [...rows, {
        id: `${p.donor}:imported-total`,
        type: "imported_total",
        donor_id: p.donor,
        name: `From ${d.imported_source || "your old system"}`,
        date: through,
        amount: ROUND2(d.imported_total),
        detail: `${n ? `${n} gift${n === 1 ? "" : "s"}, ` : ""}imported as a total${d.imported_on ? ` on ${String(d.imported_on).slice(0, 10)}` : ""}, covering every gift to this date`,
      }];
    },
  },
  // FIX-49 · SOFT CREDIT, ITS OWN FIGURE (Jonathan, 25 Oct). Soft and
  // matching credits are never in Lifetime, a campaign, a goal or an average;
  // they are shown as this one figure, with the gifts behind it: every gift
  // someone else gave that credits this person (gift_soft_credits, at the
  // credited amount) and every soft or matching credit row on their own record.
  "donor-soft-credit": {
    label: "Soft credit",
    measure: () => "sum",
    params: { donor: "id:required" },
    sentence: () => "Gifts this person is credited with but did not give themselves: someone else's gift credited to them, less anything given back, and soft or matching credit records. Soft credit is never added to Lifetime, a campaign, a goal or an average.",
    sql: (orgId, p) => ({
      sql: `SELECT sc.id, 'soft_credit' AS type, g.donor_id, COALESCE(gd.name, 'Someone no longer in Steward') AS name, g.date,
                   ${creditKept().CREDIT_AMOUNT()} AS amount, 'Credited from their gift' AS detail
              FROM gift_soft_credits sc
              JOIN gifts g ON g.id = sc.gift_id AND g.org_id = sc.org_id
              JOIN donors d ON d.id = sc.donor_id AND d.org_id = sc.org_id AND d.deleted_at IS NULL
              LEFT JOIN donors gd ON gd.id = g.donor_id AND gd.org_id = g.org_id
             WHERE sc.org_id = ? AND sc.donor_id = ? AND ${giftCheck().CONFIRMED("g")} AND ${creditKept().CREDIT_CENTS()} > 0
            UNION ALL
            SELECT g.id, 'gift', g.donor_id, d.name, g.date, ROUND(g.amount::numeric, 2), INITCAP(TRIM(g.type))
              FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id AND d.deleted_at IS NULL
             WHERE g.org_id = ? AND g.donor_id = ? AND ${IS_CREDIT("g")} AND ${giftCheck().CONFIRMED("g")}`,
      args: [orgId, p.donor, orgId, p.donor],
      order: "date DESC NULLS LAST, id",
    }),
  },
  // ENGAGE-1 — EACH PART OF A SCORE OPENS THE ROWS IT COUNTED. The rows come
  // from engagement.js's one row builder, the same call the compute made, so
  // what a part counted and what it shows cannot differ. An engagement part
  // adds up POINTS (a touch's points after it fades with age); a generosity
  // part adds up dollars, or counts years and recurring gifts.
  "donor-engagement-part": {
    label: "Engagement",
    measure: () => "sum",
    amountKind: "points",
    params: { donor: "id:required", part: "word:required" },
    sentence: p => `Every touch counted under this part in the last 24 months, with the points it earned. A touch in the last 90 days counts in full; older ones fade to nothing at 24 months.`,
    js: async (orgId, p) => {
      const E = engagementFile();
      return E.partRows(query, orgId, p.donor, await donorStatus().todayFor(orgId), "engagement", p.part);
    },
  },
  "donor-generosity-part": {
    label: "Generosity",
    measure: p => (p.part === "consistency" || p.part === "monthly" ? "count" : "sum"),
    params: { donor: "id:required", part: "word:required" },
    sentence: p => ({
      lifetime: "Every gift this person has given, net of refunds.",
      recent: "Every gift in the last 24 months.",
      consistency: "Each of the last five calendar years in which they gave.",
      monthly: "Each recurring gift running now.",
      upgrade: "Their gifts in the last 12 months, minus their gifts in the 12 months before: the growth this part counts.",
    }[p.part] || "The gifts this part counted."),
    js: async (orgId, p) => {
      const [o] = await query(`SELECT timezone FROM orgs WHERE id = ?`, [orgId]);
      const E = engagementFile();
      return E.partRows(query, orgId, p.donor, require("../../shared/numbers/orgTime").orgToday(o || {}), "generosity", p.part);
    },
  },
  "donor-last-gift": {
    label: "Last gift",
    measure: () => "sum",
    params: { donor: "id:required" },
    sentence: () => "The most recent gift this person gave, on its own: what it was, when it came in, what it went to and how it was paid.",
    // NUMBERS-1: two gifts on one day, the one recorded last, which is the
    // gift the stored last gift on the person names (donorSummary.js).
    sql: (orgId, p) => ({
      // IMPORT-4: the last gift is a dated one; a gift with no date is never "last".
      // NUMBERS-3: the last GIFT (shared/numbers/lastGift.js): never a refund or a credit row.
      // NUMBERS-9 item 3 (W-1126-Finance-01): the gift less its refunds, the refund named (lastGift.js LAST_GIFT_ROW).
      sql: LG9.LAST_GIFT_ROW(LAST_GIFT_ORDER),   // MONEY-4: never a gift refunded in full
      args: [orgId, p.donor],
    }),
  },
  "donor-open-ask": {
    label: "Open ask",
    majorGifts: "One named person's own asks, which are on their profile for everybody who can open it.",
    measure: () => "sum",
    params: { donor: "id:required" },
    has: p => ["programs.proposals", p.donor],
    sentence: () => "What this person is being asked for right now: every proposal still in flight, identified, cultivating or asked, at the amount it asks for. A proposal they have said yes or no to is no longer open and is not counted.",
    // Async: what counts as open is OPEN_STAGE_KEYS in shared/proposalShape.js,
    // and the stage's words are that file's labels, so neither is retyped here.
    sql: async (orgId, p) => {
      const P = await proposalShapeMod();
      const label = `CASE o.proposal_stage ${P.PROPOSAL_STAGES.map(s => `WHEN '${s.key}' THEN '${s.label}'`).join(" ")}
                       ELSE INITCAP(REPLACE(COALESCE(o.proposal_stage, ''), '_', ' ')) END`;
      return {
        sql: `SELECT o.id, 'proposal' AS type, o.donor_id, COALESCE(NULLIF(o.name, ''), 'A proposal') AS name,
                     TO_CHAR(o.expected_close, 'YYYY-MM-DD') AS date,
                     ROUND(COALESCE(o.target_amount, 0)::numeric, 2) AS amount, ${label} AS detail
                FROM opportunities o JOIN donors d ON d.id = o.donor_id AND d.org_id = o.org_id
               WHERE o.org_id = ? AND o.donor_id = ? AND d.deleted_at IS NULL
                 AND o.proposal_stage = ANY(?::text[])`,
        args: [orgId, p.donor, P.OPEN_STAGE_KEYS],
        order: "date ASC NULLS LAST, id",
      };
    },
  },
  // LAST CONTACT — a figure whose value is a NUMBER OF DAYS, not money.
  //
  // Two things have to be true at once: the number is the gap since the most
  // recent conversation, and the drawer shows the conversation history. They
  // are reconciled by putting the whole gap on the FIRST row and nothing on
  // the rest, so the sum over the rows IS the gap — the drill-through still
  // foots, and nobody has to invent a second kind of total.
  //
  // `today` is a REQUIRED PARAMETER, never the machine clock. This module has
  // no way to reach orgTz (it lives in server.js, which requires the route
  // file that requires this one), and a figure must be reproducible from its
  // own URL, so the caller — which does know the organisation's timezone —
  // passes the org's civil today in. Same discipline as every dated source
  // here: the window comes from the caller, computed once, in the org's zone.
  "donor-contact-gap": {
    label: "Last contact",
    measure: () => "sum",
    amountKind: "days",
    params: { donor: "id:required", today: "date:required" },
    sentence: (p, dd) => `Every contact with this person, most recent first: a meeting (logged, or on a connected calendar and held), a call, a handwritten note, an email sent or received, a text, a gift sent, an event invite or any other touch logged, an ask, a stewardship touch, a note marked as a conversation, or an event they came to. A plain note is not a contact, whoever wrote it, the Agent included, and a newsletter is not one either. The figure is the whole days from the most recent one to ${dd(p.today)}; only that conversation carries the count, so the rows still add to it.`,
    js: async (orgId, p) => {
      // FIX-24 2b: the one rule (meetings.js conversationsWith).
      const rows = await meetings.conversationsWith(orgId, p.donor, { limit: CONTACT_ROWS_MAX });
      return rows.map((r, i) => {
        const date = String(r.date).slice(0, 10);
        const gap = Math.max(0, orgTime.daysBetween(date, p.today) ?? 0);
        const word = r.kind === "calendar" ? "Meeting, from a calendar" : String(r.type || "");
        return {
          id: r.id, type: r.kind === "calendar" ? "meeting" : "interaction", donor_id: r.donor_id, name: r.note || "", date,
          amount: i === 0 ? gap : null,
          detail: [word ? word.charAt(0).toUpperCase() + word.slice(1) : null,
                   r.who ? `logged by ${r.who}` : null].filter(Boolean).join(" · ") || null,
        };
      });
    },
  },

  // INT-BUILD-1 — LAST MET and LAST EMAIL. Same shape as Last contact: the
  // whole gap rides on the most recent row, so the drawer still foots.
  //
  // A MEETING is a calendar meeting with this person that has started, or a
  // meeting somebody logged by hand. A calendar meeting that was logged
  // afterwards wrote its own meeting interaction, so it is counted once, as
  // that interaction, never twice.
  "donor-last-met": {
    label: "Last met",
    measure: () => "sum",
    amountKind: "days",
    params: { donor: "id:required", today: "date:required" },
    sentence: (p, dd) => `Every meeting with this person: the ones on a connected calendar that have happened, and the ones logged by hand, most recent first. The figure is the whole days from the most recent one to ${dd(p.today)}.`,
    js: async (orgId, p) => {
      // FIX-14 Part 1 — the one source (meetings.js): held meetings only, each
      // dated by its org-local day.
      const rows = await meetings.meetingsWith(orgId, p.donor, { held: true, limit: CONTACT_ROWS_MAX });
      return rows.map((r, i) => {
        const date = String(r.date).slice(0, 10);
        const gap = Math.max(0, orgTime.daysBetween(date, p.today) ?? 0);
        return { id: r.id, type: r.kind === "calendar" ? "meeting" : "interaction", donor_id: r.donor_id,
          name: r.kind === "calendar" ? (r.title || "Meeting") : (r.note || "Meeting"), date, amount: i === 0 ? gap : null,
          detail: [r.kind === "calendar" ? "From a calendar" : "Meeting", r.who ? `with ${r.who}` : null].filter(Boolean).join(" · ") };
      });
    },
  },
  "donor-last-email": {
    label: "Last email",
    measure: () => "sum",
    amountKind: "days",
    params: { donor: "id:required", today: "date:required" },
    sentence: (p, dd) => `Every email with this person on the record, from a connected inbox, the BCC address or logged by hand, most recent first. The figure is the whole days from the most recent one to ${dd(p.today)}.`,
    js: async (orgId, p) => {
      const rows = await query(
        `SELECT i.id, i.donor_id, i.note, i.date, i.logged_by_name, i.metadata->>'direction' AS direction
           FROM interactions i JOIN donors d ON d.id = i.donor_id AND d.org_id = i.org_id
          WHERE i.org_id = ? AND i.donor_id = ? AND d.deleted_at IS NULL AND i.type = 'email'
            AND i.date IS NOT NULL AND i.date <> ''
          ORDER BY i.date DESC NULLS LAST, i.id DESC LIMIT ?`,
        [orgId, p.donor, CONTACT_ROWS_MAX]);
      return rows.map((r, i) => {
        const date = String(r.date).slice(0, 10);
        const gap = Math.max(0, orgTime.daysBetween(date, p.today) ?? 0);
        return { id: r.id, type: "interaction", donor_id: r.donor_id, name: String(r.note || "").split("\n")[0], date,
          amount: i === 0 ? gap : null,
          detail: [r.direction === "inbound" ? "From them" : r.direction === "outbound" ? "To them" : "Email",
                   r.logged_by_name || null].filter(Boolean).join(" · ") };
      });
    },
  },

  // INT-BUILD-1 — MEETINGS. One definition, used by the profile's year, the
  // connect page, the Reports grid and the morning brief: a meeting with
  // somebody on file is a calendar meeting in the range that was not logged
  // afterwards, or a meeting interaction (which is what a logged calendar
  // meeting becomes). `staff` is whose calendar it was on or who logged it.
  meetings: {
    label: "Meetings",
    measure: () => "count",
    params: { from: "date:required", to: "date:required", staff: "id", donor: "id" },
    sentence: (p, dd) => `Every meeting held with someone on file from ${dd(p.from)} to ${dd(p.to)}${p.staff ? ", by this staff member" : ""}${p.donor ? ", with this person" : ""}: meetings on a connected calendar that have happened, and meetings logged by hand. One still to come, or called off, is not counted. A calendar meeting that was logged afterwards is counted once.`,
    sql: (orgId, p) => {
      // FIX-14 Part 1 — the one source (meetings.js), shaped as figure rows.
      // FLOWS-5 (W-1110-Volunteers-06X): a meeting counts once it has happened, never one still to come.
      const m = meetings.meetingsSql(orgId, { from: p.from, to: p.to, staff: p.staff || null, donor: p.donor || null, held: true });
      return {
        sql: `SELECT m.id, CASE m.kind WHEN 'calendar' THEN 'meeting' ELSE 'interaction' END AS type, m.donor_id,
                     CASE m.kind WHEN 'calendar' THEN m.title
                          ELSE d.name || COALESCE(': ' || NULLIF(LEFT(m.note, 80), ''), '') END AS name,
                     m.date, NULL::numeric AS amount,
                     COALESCE(m.who, 'A colleague') || CASE m.kind WHEN 'calendar' THEN ' · from a calendar' ELSE ' · logged' END AS detail
                FROM (${m.sql}) m LEFT JOIN donors d ON d.id = m.donor_id AND d.org_id = ?`,
        args: [...m.args, orgId], order: "date DESC NULLS LAST, id",
      };
    },
  },
// SPLIT-2 end
}],
[9, {
// SPLIT-2 figureSources.js piece 9
  // WHY-1 — every reason in an Ask why answer opens the rows it was summed
  // from. why.js builds each reason FROM its rows, so the reason's number and
  // these rows are one computation (a part is a reason's key).
  why: {
    label: "Why",
    majorGifts: p => p.q === "more",   // PROSPECT-1: "Who could give more?"; a line on the call list is one person's own ask
    measure: p => (["retention", "volunteers", "stopped", "more"].includes(p.q)
      || (p.q === "person" && ["thanks", "card", "events", "hours", "room"].includes(p.part)) ? "count" : "sum"),
    params: { q: "word:required", part: "word:required", campaign: "id", donor: "id", user: "id", intent: "word" },
    sentence: p => ({
      appeal: "Each person behind this part of the difference between the two campaigns, with the dollars they moved it by.",
      call: "Each person on tomorrow's list for this reason, with the dollars at stake.",
      retention: "Each of last year's donors in this group who has not given this year, with what they gave last year.",
      stopped: "The records on this donor's file behind this reason.",
      lapse: "Each donor past their own usual gap between gifts, with their usual gift.",
      volunteers: "Each volunteer with hours on file and no gift ever.",
      second: "Each first-time donor from the last 90 days with no second gift and no call logged, with their first gift.",
      more: "Each person whose own file, or a screening file, shows room to give more, with what they gave in the last twelve months.",
      person: "The records on this person's file behind this reason.",
    }[p.q] || "The rows behind this reason."),
    js: async (orgId, p, deps) => {
      const a = await require("../ai/why").answer(orgId, p.q, { campaign: p.campaign, donor: p.donor, user: p.user, intent: p.intent }, deps || {});
      const r = a && (a.reasons || []).find(x => x.key === p.part);
      return r ? r.rows : [];
    },
  },
  // ENGAGE-1 — WARM BUT NOT ASKED THIS YEAR. Engagement 34 or more (Warm or
  // Close, the stored score), and no ask since `since` (1 January): no ask or
  // solicitation logged, and no proposal opened or moved since then.
  "warm-not-asked": {
    label: "Warm but not asked this year",
    majorGifts: "It reads asks only to leave people out. No ask, amount or stage is in its rows.",
    measure: () => "count",
    params: { since: "date:required", owner: "id" },
    sentence: (p, dd) => `Everyone whose engagement is Warm or Close (34 or more) and who has not been asked since ${dd(p.since)}: no ask logged and no proposal opened or moved since then. Closest first.`,
    sql: (orgId, p) => {
      const args = [orgId, p.since, p.since, p.since];
      let w = "";
      if (p.owner) { w = " AND d.assigned_to = ?"; args.push(p.owner); }
      return {
        sql: `SELECT d.id, 'donor' AS type, d.id AS donor_id, d.name, s.last_touch AS date, NULL::numeric AS amount,
                     'Engagement ' || s.engagement || ' · ' || initcap(s.band) AS detail, s.engagement AS eng
                FROM donor_scores s JOIN donors d ON d.id = s.donor_id AND d.org_id = s.org_id
               WHERE s.org_id = ? AND d.deleted_at IS NULL AND s.engagement >= 34
                 AND NOT EXISTS (SELECT 1 FROM interactions i WHERE i.org_id = d.org_id AND i.donor_id = d.id
                                  AND i.type IN ('ask', 'solicitation') AND LEFT(i.date, 10) >= ?)
                 AND NOT EXISTS (SELECT 1 FROM opportunities o WHERE o.org_id = d.org_id AND o.donor_id = d.id
                                  AND (o.created_at::date >= ?::date OR o.updated_at::date >= ?::date))${w}`,
        args, order: "eng DESC, name ASC, id",
      };
    },
  },
// SPLIT-2 end
}],
[11, {
// SPLIT-2 figureSources.js piece 11
  // A person's emails in a range, and how many of them she wrote.
  "donor-emails": {
    label: "Emails",
    measure: () => "count",
    params: { donor: "id:required", from: "date:required", to: "date:required", direction: "word" },
    sentence: (p, dd) => `Every email ${p.direction === "inbound" ? "from this person" : "with this person, either way,"} on the record from ${dd(p.from)} to ${dd(p.to)}.`,
    sql: (orgId, p) => {
      const args = [orgId, p.donor, p.from, p.to];
      let w = "";
      if (p.direction) { w = " AND i.metadata->>'direction' = ?"; args.push(p.direction); }
      return {
        sql: `SELECT i.id, 'interaction' AS type, i.donor_id, COALESCE(i.metadata->>'subject', split_part(i.note, E'\n', 1)) AS name,
                     i.date, NULL::numeric AS amount,
                     CASE i.metadata->>'direction' WHEN 'inbound' THEN 'From them' WHEN 'outbound' THEN 'To them' ELSE 'Email' END AS detail
                FROM interactions i JOIN donors d ON d.id = i.donor_id AND d.org_id = i.org_id
               WHERE i.org_id = ? AND i.donor_id = ? AND d.deleted_at IS NULL AND i.type = 'email'
                 AND i.date >= ? AND i.date <= ?${w}`,
        args, order: "date DESC NULLS LAST, id",
      };
    },
  },
  "donor-gifts-between": {
    label: "Given",
    measure: () => "sum",
    params: { donor: "id:required", from: "date:required", to: "date:required" },
    sentence: (p, dd) => `Every gift this person gave from ${dd(p.from)} to ${dd(p.to)}, added up to the cent. A refund comes off the total. Soft and matching credits are not gifts and are shown as Soft credit instead.`,
    // FIX-51: credit rows are not money here either, as in Lifetime.
    sql: (orgId, p) => ({
      sql: `${DONOR_GIFT_SELECT} AND ${COUNTS_ROW("g")} AND g.date >= ? AND g.date <= ?`,
      args: [orgId, p.donor, p.from, p.to], order: "date DESC NULLS LAST, id",
    }),
  },
  // IMPORT-4 · GIFTS WITH NO DATE. A file that gave no day for a gift is kept
  // undated: it counts in Lifetime and its event or campaign, never in a span
  // of time. "1 gift with no date not counted" opens these rows.
  "donor-undated-gifts": {
    label: "Gifts with no date",
    measure: () => "sum",
    params: { donor: "id:required" },
    sentence: () => "This person's gifts that came in with no date. They count in Lifetime, the gift count and the average, and in no figure for a span of time, because their year is not known. One that came in the same file as an old total is already inside that total, so Lifetime doesn't add it again.",
    sql: (orgId, p) => ({
      sql: `${DONOR_GIFT_SELECT} AND ${NOT_CREDIT("g")} AND g.date IS NULL`,
      args: [orgId, p.donor], order: "id",
    }),
  },
// SPLIT-2 end
}],
[13, {
// SPLIT-2 figureSources.js piece 13
  // PROFILE-1 (header + tabs) · WHERE ONE PERSON'S GIFTS CAME FROM. The rail's
  // Connected and Recurring cards each open their gifts through this. The
  // origins do not overlap, so the Connected cards add up to the person's
  // online giving and no gift is counted under two of them: a giving page
  // first, then a connected source, then Stripe on its own, then QuickBooks.
  // `ref` names the page, the source or the plan; it is a bound argument,
  // never part of the SQL.
  "donor-gifts-from": {
    label: "Gifts from one place",
    measure: () => "sum",
    params: { donor: "id:required", origin: "word:required", ref: "id" },
    sentence: p => ({
      page: `Every gift from this person that came through ${p.ref ? "this giving page" : "a giving page"}.`,
      source: "Every gift from this person read from this connected giving source, leaving out any that came through a giving page.",
      stripe: "Every gift from this person paid through Stripe outside a giving page or a connected source.",
      quickbooks: "Every gift from this person that Steward read from your QuickBooks books.",
      plan: "Every gift this monthly plan has charged so far.",
      recurring: "Every gift this schedule in a connected source has brought in so far. Where the source names no schedule, that is every gift of the same amount from it since the first one Steward counted.",
    }[p.origin] || "Every gift from this person from this place.") + " A refund of one of these gifts comes off here too, as it does from Lifetime.",   // MONEY-3 item 3
    sql: (orgId, p) => {
      const args = [orgId, p.donor];
      let w;   // MONEY-3 item 3: on alias og, the gift or the gift a refund row refunds (refunds.js AS_ITS_GIFT)
      if (p.origin === "page") { w = " AND og.giving_page_id IS NOT NULL"; if (p.ref) { w += " AND og.giving_page_id = ?"; args.push(p.ref); } }
      else if (p.origin === "source") { if (!p.ref) throw new FigureParamError("ref names the source."); w = " AND og.giving_page_id IS NULL AND og.giving_source_id = ?"; args.push(p.ref); }
      else if (p.origin === "stripe") w = " AND og.giving_page_id IS NULL AND og.giving_source_id IS NULL AND og.stripe_payment_id IS NOT NULL";
      else if (p.origin === "quickbooks") w = " AND og.giving_page_id IS NULL AND og.giving_source_id IS NULL AND og.stripe_payment_id IS NULL AND og.read_from_vendor = 'quickbooks'";
      else if (p.origin === "plan") { if (!p.ref) throw new FigureParamError("ref names the plan."); w = " AND og.recurring_subscription_id = ?"; args.push(p.ref); }
      else if (p.origin === "recurring") {
        if (!p.ref) throw new FigureParamError("ref names the schedule.");
        // A schedule the source names is matched by its name. One Steward only saw as a pattern has none: its gifts are
        // the same amount from that source, with no schedule named, since the first one counted.
        w = ` AND EXISTS (SELECT 1 FROM giving_recurring r WHERE r.id = ? AND r.org_id = og.org_id AND r.donor_id = og.donor_id
                           AND r.source_id = og.giving_source_id AND (r.recurring_ref = og.provider_recurring_ref
                             OR (r.recurring_ref IS NULL AND og.provider_recurring_ref IS NULL AND ROUND(og.amount::numeric * 100) = r.amount_cents
                                 AND LEFT(og.date::text, 10) >= LEFT(r.first_gift_on::text, 10))))`;
        args.push(p.ref);
      }
      else throw new FigureParamError("origin is page, source, stripe, quickbooks, plan or recurring.");
      w = " AND " + require("../../shared/numbers/refunds").AS_ITS_GIFT("g", w.replace(/^ AND /, ""));
      return { sql: DONOR_GIFT_SELECT + w + ` AND ${COUNTS_ROW("g")}`, args, order: "date DESC NULLS LAST, id" };   // FIX-70: the one counts rule
    },
  },
  // PARITY-1 Part 1b · AT A GLANCE. Each figure in the profile's glance block
  // is one of these, so each opens the gift (or gifts) it is.
  "donor-first-gift": {
    label: "First gift",
    measure: () => "sum",
    params: { donor: "id:required" },
    sentence: () => "The first gift this person ever gave, on its own: what it was, when it came in and what it went to.",
    sql: (orgId, p) => ({
      // IMPORT-4: the first gift is a dated one; with none, Donor since is unknown.
      // NUMBERS-3: a credit row is never anyone's first gift (shared/numbers/firstGift.js).
      // NUMBERS-5: on a day with two, the one order (firstGift.FIRST_GIFT_ORDER), never a random id.
      sql: `${DONOR_GIFT_SELECT} AND ${giftCount().KEPT("g")} AND ${COUNTS_ROW("g")} AND g.date IS NOT NULL ORDER BY ${firstGift().FIRST_GIFT_ORDER} LIMIT 1`,
      args: [orgId, p.donor],
    }),
  },
  "donor-largest-gift": {
    label: "Largest gift",
    measure: () => "sum",
    params: { donor: "id:required" },
    sentence: () => "The largest single gift this person has given. When two gifts are the same size, the more recent one.",
    sql: (orgId, p) => ({
      sql: `${DONOR_GIFT_SELECT} AND ${giftCount().KEPT("g")} AND ${SCHED_DUE("g")} AND ${CONFIRMED("g")} ORDER BY g.amount DESC, g.date DESC NULLS LAST, g.id DESC LIMIT 1`,   // TRUTH-6: a scheduled gift is no one's largest yet
      args: [orgId, p.donor],
    }),
  },
  // POLISH-1 · THE PROFILE FOOTS. The average is the person's itemized giving,
  // refunds taken off, divided by the number of gifts (a refund is not a gift,
  // so it lowers the total and not the count). Lifetime is the same rows, so
  // Lifetime / gifts = Average to the cent; the only thing Lifetime holds that
  // this does not is an imported total with no gifts behind it, and the tile
  // says so when there is one. Soft credits and pledges are in neither.
  "donor-average-gift": {
    label: "Average gift",
    measure: () => "per_gift",
    params: { donor: "id:required" },
    sentence: () => AVERAGE_WORDS,
    sql: (orgId, p) => ({
      // FLOWS-11 (W-1113-Finance-27X): "of N gifts" is the counted gifts (giftCount.js), never the rows above $0.
      sql: `${DONOR_GIFT_SELECT.replace(" AS detail", ` AS detail, (${giftCount().COUNTED("g")}) AS counted, g.refund_of`)} AND LOWER(TRIM(COALESCE(g.type,''))) <> ALL(?::text[]) AND ${SCHED_DUE("g")} AND ${CONFIRMED("g")}`,   // TRUTH-6
      args: [orgId, p.donor, BOOKKEEPER_EXCLUDED_TYPES], order: "date DESC NULLS LAST, id", countsGifts: true,
    }),
  },
  // PARITY-1 Part 1a · EACH TAG OPENS ITS DONORS. The tag's rule is
  // donorStatus.js statusSql, the same one the profile and the lists use; the
  // amount on each row is what they gave in the last 12 months.
  "donors-by-status": {
    label: "Donors with this tag",
    // PARITY-1 Part C · the giving-level chart asks the same rows for their
    // sum (what the level gave in the last 12 months) as well as their count,
    // and narrows a level to the people who gave in those 12 months (gave12),
    // so a lapsed donor is not counted as General.
    measure: p => p.measure || "count",
    params: { tag: "word:required", today: "date:required", measure: "measure", gave12: "bool" },
    sentence: p => {
      const DS = donorStatus();
      return `Everyone tagged ${DS.tagLabel(p.tag)}${p.gave12 ? " who gave in the last 12 months" : ""}. ${DS.tagSentence(p.tag, DS.DEFAULT_CUTS).replace(/^Giving level is what they gave.*?: /, "Giving level is what they gave in the last 12 months, against your cut points. ")} The amount is what each gave in the last 12 months, refunds taken off.`;
    },
    sql: async (orgId, p) => {
      const DS = donorStatus();
      if (!DS.TAG_KEYS.includes(p.tag)) throw new FigureParamError("tag is not a tag Steward knows.");
      const cuts = await DS.cutsFor(orgId);
      const st = DS.statusSql(orgId, p.today, cuts);
      const col = DS.tagColumn(p.tag);
      return {
        sql: `SELECT d.id, 'donor' AS type, d.id AS donor_id, d.name, s.last_date AS date, s.last12 AS amount,
                     'Given in the last 12 months' AS detail
                FROM (${st.sql}) s JOIN donors d ON d.id = s.donor_id AND d.org_id = ?
               WHERE ${col}${p.gave12 ? " AND s.lifecycle <> 'lapsed'" : ""}`,
        args: [...st.args, orgId, ...(col.endsWith("?") ? [p.tag] : [])],
        order: "amount DESC NULLS LAST, id",
      };
    },
  },
// SPLIT-2 end
}],
[15, {
// SPLIT-2 figureSources.js piece 15
  // PARITY-1 Part C · HOME'S CALLS TO MAKE. The rule is callsToMake.js
  // callsSql, the one the panel lists from. `floor` is the org's call floor in
  // cents, carried so the sentence can say it; the panel passes the org's own.
  "calls-to-make": {
    label: "Calls to make",
    measure: () => "count",
    params: { today: "date:required", floor: "word:required" },
    sentence: p => require("../home/callsToMake").sentence(Number(p.floor)),
    sql: (orgId, p) => {
      if (!/^\d{1,9}$/.test(p.floor)) throw new FigureParamError("floor must be a whole number of cents.");
      return require("../home/callsToMake").callsSql(orgId, p.today, Number(p.floor));
    },
  },
// SPLIT-2 end
}],
[17, {
// SPLIT-2 figureSources.js piece 17
  // PARITY-1 Part D · A GROUP'S NUMBERS. The members are groups.js memberSql
  // (the live rule, or the hand-kept list), the same set the group's page
  // lists, so every number on it opens rows that foot to it.
  "group-members": {
    label: "People in this group",
    measure: () => "count",
    params: { group: "id:required" },
    sentence: () => "Everyone in this group right now. For a group by rule, that is everyone the rule finds today. The amount on each row is what they have given in total.",
    sql: async (orgId, p) => {
      const GR = require("../groups/groups");
      const m = await GR.memberSql(orgId, await GR.groupById(orgId, p.group));
      return {
        sql: `SELECT d.id, 'donor' AS type, d.id AS donor_id, d.name, d.last_gift_date AS date,
                     ROUND(COALESCE(d.total_giving, 0)::numeric, 2) AS amount, 'Given in total' AS detail
                FROM donors d WHERE d.org_id = ? AND d.deleted_at IS NULL AND d.id IN (${m.sql})`,
        args: [orgId, ...m.args],
        order: "name ASC, id",
      };
    },
  },
  // PARITY-4 Part 3 · SHOW ME. The people a plain question's filters find:
  // groups.js buildDonorFilter on the rule, the same code the answer counted
  // with and the Donors list, its export and a Group by rule run.
  "show-me": {
    label: "People who match",
    measure: () => "count",
    params: { rules: "rules:required" },
    sentence: () => "Everyone on file these filters find today, the same rows the Donors list shows for them. The amount on each row is what they have given in total.",
    sql: async (orgId, p) => {
      const GR = require("../groups/groups");
      const f = await GR.buildDonorFilter(orgId, p.rules);
      if (f.badRole || f.badStatus) throw new FigureParamError("rules is not a rule Steward knows.");
      return {
        sql: `SELECT d.id, 'donor' AS type, d.id AS donor_id, d.name, d.last_gift_date AS date,
                     ROUND(COALESCE(d.total_giving, 0)::numeric, 2) AS amount, 'Given in total' AS detail
                FROM donors d WHERE d.org_id = ? AND d.deleted_at IS NULL AND d.id IN (SELECT donors.id FROM donors WHERE ${f.whereSql})`,
        args: [orgId, ...f.params],
        order: "amount DESC, id",
      };
    },
  },
  // PARITY-3 Part 5 — the people in a group who have never given a gift: on
  // the Volunteers group, the volunteers to think about asking. Each row is a
  // person, with the volunteer hours they have given as its amount.
  "group-never-gave": {
    label: "Never given",
    measure: () => "count",
    amountKind: "hours",
    params: { group: "id:required" },
    sentence: () => "The people in this group with no gift on their record, refunds aside. The amount on each row is the volunteer hours they have given.",
    sql: async (orgId, p) => {
      const GR = require("../groups/groups");
      const m = await GR.memberSql(orgId, await GR.groupById(orgId, p.group));
      return {
        sql: `SELECT d.id, 'donor' AS type, d.id AS donor_id, d.name,
                     (SELECT MAX(v.date) FROM volunteer_shifts v WHERE v.org_id = d.org_id AND v.person_id = d.id AND ${require("../../shared/numbers/served").SERVED_LIVE("v", "d.org_id")}) AS date,
                     ROUND((SELECT COALESCE(SUM(v.hours), 0) FROM volunteer_shifts v WHERE v.org_id = d.org_id AND v.person_id = d.id AND ${require("../../shared/numbers/served").SERVED_LIVE("v", "d.org_id")})::numeric, 2) AS amount,
                     'Volunteer hours' AS detail
                FROM donors d WHERE d.org_id = ? AND d.deleted_at IS NULL AND d.id IN (${m.sql})
                 AND NOT EXISTS (SELECT 1 FROM gifts g WHERE g.org_id = d.org_id AND g.donor_id = d.id AND ${require("../../shared/numbers/money").GIFT("g")})`,
        args: [orgId, ...m.args],
        order: "amount DESC NULLS LAST, name ASC, id",
      };
    },
  },
  // `kind` is total (every gift, a refund taken off), count (how many gifts,
  // refunds are not gifts) or average (those gifts, added up and divided by
  // how many there are, to the cent). With no dates it is all time.
  "group-gifts": {
    label: "Gifts from this group",
    measure: p => (p.kind === "count" ? "count" : p.kind === "average" ? "per_gift" : "sum"),
    params: { group: "id:required", from: "date", to: "date", kind: "word" },
    sentence: (p, dd) => {
      const when = p.from && p.to ? ` dated ${dd(p.from)} to ${dd(p.to)}` : p.from ? ` dated ${dd(p.from)} or later` : p.to ? ` dated up to ${dd(p.to)}` : ", ever";
      if (p.kind === "count") return `How many gifts the people in this group have given${when}. A refund is not a gift and is not counted.`;
      if (p.kind === "average") return `Every gift the people in this group have given${when}, added up and divided by how many there are, to the cent. A refund comes off the total and is not counted as a gift; soft and matching credits are not gifts.`;
      return `Every gift the people in this group have given${when}, added up to the cent, with refunds taken off. Soft and matching credits are not gifts.`;
    },
    sql: async (orgId, p) => {
      if (p.kind && !["total", "count", "average"].includes(p.kind)) throw new FigureParamError("kind is total, count or average.");
      const GR = require("../groups/groups");
      const m = await GR.memberSql(orgId, await GR.groupById(orgId, p.group));
      const args = [orgId, ...m.args];
      let w = "";
      if (p.from) { w += " AND LEFT(g.date,10) >= ?"; args.push(p.from); }
      if (p.to) { w += " AND LEFT(g.date,10) <= ?"; args.push(p.to); }
      if (p.kind === "count") w += " AND g.amount > 0";
      // NUMBERS-5: a soft or matching credit row is not money in any of the three.
      w += ` AND ${NMONEY.MONEY("g")}`;
      return {
        sql: `SELECT g.id, 'gift' AS type, g.donor_id, d.name, g.date, ROUND(g.amount::numeric, 2) AS amount,
                     COALESCE(f.name, '${NO_FUND}') AS detail
                FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
                LEFT JOIN fin_funds f ON f.id = g.fund_id AND f.org_id = g.org_id
               WHERE g.org_id = ? AND d.deleted_at IS NULL AND g.donor_id IN (${m.sql})${w}`,
        args,
      };
    },
  },
  // PARITY-1 Part 1e · two of the closeness facts that had no source.
  "donor-membership": {
    label: "Membership",
    measure: () => "count",
    params: { donor: "id:required" },
    has: p => ["programs.memberships", p.donor],
    sentence: () => "This person's current membership: the level, the day they joined and when it runs to. A member in their grace period still counts.",
    sql: (orgId, p) => ({
      sql: `SELECT m.id, 'membership' AS type, m.donor_id, l.name, m.joined_on AS date, l.price AS amount,
                   CASE WHEN m.expires_on IS NULL THEN 'No end date' ELSE 'Runs to ' || m.expires_on END AS detail
              FROM memberships m JOIN membership_levels l ON l.id = m.level_id AND l.org_id = m.org_id
             WHERE m.org_id = ? AND m.donor_id = ? AND m.status IN ('active','grace')`,
      args: [orgId, p.donor],
    }),
  },
  "donor-fundraising": {
    label: "Raised as a fundraiser",
    measure: () => "sum",
    params: { donor: "id:required" },
    has: p => ["money.fundraisers", p.donor],
    sentence: () => "Every gift given through a peer-to-peer page this person runs, added up to the cent.",
    sql: (orgId, p) => ({
      sql: `SELECT r.id, 'gift' AS type, g.donor_id, COALESCE(gd.name, 'A supporter') AS name, r.date,
                   ROUND(r.amount::numeric, 2) AS amount, 'Peer-to-peer page: ' || ${require("../../shared/numbers/giftPerson").FUNDRAISER_NAME()} AS detail
              FROM gifts g JOIN peer_fundraisers pf ON pf.id = g.peer_fundraiser_id AND pf.org_id = g.org_id AND g.refund_of IS NULL AND ${require("../../shared/numbers/countsInTotals").COUNTS_ALONE("g")} ${require("../../shared/numbers/refunds").WITH_REFUNDS("g")}
              LEFT JOIN donors gd ON gd.id = g.donor_id AND gd.org_id = g.org_id
             WHERE g.org_id = ? AND pf.person_id = ?`,
      args: [orgId, p.donor], order: "date DESC NULLS LAST, id",
    }),
  },
// SPLIT-2 end
}],
[19, {
// SPLIT-2 figureSources.js piece 19
  // MOVES MANAGEMENT — who has not been met. Owner and amount aware.
  "no-recent-meeting": {
    label: "No meeting since",
    measure: () => "count",
    params: { since: "date:required", owner: "id", min: "word" },
    sentence: (p, dd) => `Every person on file${p.min ? ` who has given at least $${Number(p.min).toLocaleString("en-US")} in all` : ""}${p.owner ? ", owned by this staff member," : ""} with no meeting since ${dd(p.since)}, on a calendar or logged by hand. The amount is their lifetime giving.`,
    sql: (orgId, p) => {
      const args = [orgId];
      let w = "";
      if (p.owner) { w += " AND d.assigned_to = ?"; args.push(p.owner); }
      if (p.min && /^\d+$/.test(p.min)) { w += " AND COALESCE(d.total_giving,0) >= ?"; args.push(Number(p.min)); }
      // FIX-14 Part 1 — "met" is the one source (meetings.js), held meetings
      // only: a logged meeting dated ahead has not happened yet.
      const all = meetings.meetingsSql(orgId, { held: true, eachPerson: true });
      const since = meetings.meetingsSql(orgId, { held: true, from: p.since, eachPerson: true });
      args.push(...since.args);
      return {
        sql: `WITH met AS (SELECT m.donor_id, MAX(m.date) AS last_met FROM (${all.sql}) m GROUP BY m.donor_id)
              SELECT d.id, 'person' AS type, d.id AS donor_id, d.name, met.last_met AS date,
                     ROUND(COALESCE(d.total_giving,0)::numeric, 2) AS amount,
                     COALESCE(d.assigned_to_name, 'No owner') AS detail
                FROM donors d LEFT JOIN met ON met.donor_id = d.id
               WHERE d.org_id = ? AND d.deleted_at IS NULL AND COALESCE(d.is_sample,false) = false${w}
                 AND NOT EXISTS (SELECT 1 FROM (${since.sql}) s WHERE s.donor_id = d.id)`,
        args: [...all.args, ...args], order: "amount DESC, id",
      };
    },
  },
// SPLIT-2 end
}],
[31, {
// SPLIT-2 figureSources.js piece 31
  // ── ASK-4 · ANY QUESTION, AND THE ROWS BEHIND ITS NUMBER ─────────────────
  // A query answer's figure: "value" the whole answer, "g<n>" one group. The
  // rows are askQuery.js's listRows under the same compiled conditions, so the
  // drawer's total (or count) is the number. Counting people gives one row per
  // person; a largest or smallest is the one record it is.
  query: {
    label: "The records behind this answer",
    majorGifts: p => ASKED().readsAsks(p.plan),   // FIX-253
    measure: p => ({ count: "count", count_people: "count", sum: "sum", avg: "mean", min: "sum", max: "sum" }[p.plan.measure.fn] || "count"),
    params: { plan: "qplan:required", cell: "word:required" },
    sentence: p => (p.plan.measure.fn === "count_people" ? "Each person behind this answer, once, with their total."
      : ["min", "max"].includes(p.plan.measure.fn) ? "The one record this answer names."
      : "Each record behind this answer, under the same conditions Steward counted."),
    js: async (orgId, p) => ASKED().figureRows(orgId, p.plan, p.cell),
  },
  // ── ASK-2 · EVERY NUMBER IN AN ANSWER OPENS ITS ROWS ──────────────────────
  // An answer's figure is one cell of a plan (askEngine.js): "cur" the period,
  // "cmp" the period compared with, "g<n>"/"gc<n>" one part of a breakdown,
  // "who" the people behind it, "kept"/"prior" the two halves of first-year
  // retention. The rows come from the same function that computed the number.
  ask: {
    label: "The rows behind this answer",
    measure: p => (p.cell === "top" ? "sum" : ["who", "kept", "prior"].includes(p.cell) || ["lapsed_count", "recurring_donors", "volunteer_count"].includes(p.plan.metric) ? "count"
      : ({ raised: "sum", event_revenue: "sum", largest_gift: "sum", gift_count: "count", donor_count: "count",
           new_donor_count: "count", recaptured_count: "count", average_gift: "per_gift", median_gift: "mean" }[p.plan.metric] || "count")),
    params: { plan: "plan:required", cell: "word:required" },
    sentence: p => (p.cell === "who" ? "Each person behind this answer, once, with what they gave in the period."
      : p.cell === "top" ? "The people at the top of this list, with what each gave in the period."
      : p.cell === "kept" ? "Each person whose first gift was last calendar year and who has given again this one."
      : p.cell === "prior" ? "Each person whose first gift ever was last calendar year."
      : ({
      raised: "Every gift in the period, with any refund subtracted.",
      event_revenue: "Every gift recorded against the event, with any refund subtracted.",
      gift_count: "Each gift in the period, refunds not counted as gifts.",
      donor_count: "Each person with at least one gift in the period, counted once, with what they gave.",
      average_gift: AVERAGE_WORDS,
      median_gift: "The gift in the middle when every gift in the period is put in order (the two middle gifts when there is an even number).",
      largest_gift: "The single largest gift in the period.",
      new_donor_count: "Each person whose first gift ever is dated in the period.",
      recaptured_count: "Each person whose first gift in the period came after twelve months or more with no gift.",
      lapsed_count: "Each person tagged Lapsed today.",
      recurring_donors: "Each person with a monthly gift running today.",
      volunteer_count: "Everyone whose record carries the Volunteer role, including anyone added today.",
    }[p.plan.metric] || "The rows behind this answer.")),
    js: async (orgId, p) => require("../ai/askEngine").cellRows(orgId, p.plan, p.cell),
  },
  "ask-change": {
    label: "The change",
    ratio: "change",
    params: { plan: "plan:required" },
    sentence: () => "This period against the period it is compared with: the difference, as a share of the earlier one.",
    parts: p => [
      { role: "numerator", label: "This period", key: "ask", params: { plan: JSON.stringify(p.plan), cell: "cur" } },
      { role: "denominator", label: "Compared with", key: "ask", params: { plan: JSON.stringify(p.plan), cell: "cmp" } },
    ],
  },
  "ask-share": {
    label: "First-year retention",
    ratio: "share",
    params: { plan: "plan:required" },
    sentence: () => "Of the people whose first gift ever was last calendar year, the share who have given again this one.",
    parts: p => [
      { role: "numerator", label: "Gave again this year", key: "ask", params: { plan: JSON.stringify(p.plan), cell: "kept" } },
      { role: "denominator", label: "First gave last year", key: "ask", params: { plan: JSON.stringify(p.plan), cell: "prior" } },
    ],
  },
// SPLIT-2 end
}],
[35, {
// SPLIT-2 figureSources.js piece 35

  // ── COMPUTED IN CODE ─────────────────────────────────────────────────────
  "drifting-top": {
    label: "Drifting, among the top givers",
    measure: () => "count",
    params: { from: "date:required", to: "date:required" },
    sentence: () => "The top givers who are past their own giving pattern today. Drift measures each person against their own rhythm.",
    js: async (orgId, p, deps) => {
      const { sql, args } = topGiversSql(orgId, p);
      const top = await query(sql, args);
      const drift = await deps.computeDriftForDonors(orgId, {}).catch(() => ({ list: [] }));
      const byId = new Map((drift.list || []).map(x => [x.donorId, x]));
      return top.filter(r => byId.has(r.id)).map(r => ({
        id: r.id, type: "person", donor_id: r.id, name: r.name, date: r.date, amount: r.amount,
        detail: [byId.get(r.id)?.reason, byId.get(r.id)?.sentence, byId.get(r.id)?.headline].find(x => typeof x === "string") || null,
      }));
    },
  },
// SPLIT-2 end
}],
[39, {
// SPLIT-2 figureSources.js piece 39
  // WIRE-1 · WHAT ONE PERSON HAS DONE WITH US. "What has Rafael done with us
  // this year?" answers with one line per kind of involvement, and each line
  // is this source for its part, so the count on the line and its rows are
  // the same read. Gifts and hours are not parts: the answer uses
  // donor-gifts-between and volunteer-hours, the profile's own sources.
  "donor-activity": {
    label: "What they have done with us",
    measure: p => (["pledges", "fundraising"].includes(p.part) ? "sum" : "count"),
    params: { donor: "id:required", from: "date:required", to: "date:required", part: "word:required" },
    sentence: (p, dd) => `${ACTIVITY_PART_WORDS[p.part] || "Their involvement"}, from ${dd(p.from)} to ${dd(p.to)}.`,
    sql: (orgId, p) => {
      const part = ACTIVITY_SQL[p.part];
      if (!part) throw new FigureParamError("part is not a kind of involvement Steward knows.");
      return { ...part(orgId, p), order: "date DESC NULLS LAST, id" };
    },
  },
// SPLIT-2 end
}],
];
