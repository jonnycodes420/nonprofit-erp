// server/figures/events.js · HOUSE-1 item 4. THE EVENTS FIGURE SOURCES.
//
// figureSources.js (FIX-2 A, "every number opens") split by domain, moved
// VERBATIM: each piece below is marked "// SPLIT-2 figureSources.js piece N"
// and readSource("figureSources.js") (scripts/lib/readSource.js) lays the
// pieces back in N order, which is figureSources.js as it was. The lines
// outside the pieces only wire the files together.
"use strict";
const { SCHED_DUE, COUNTS_ROW, PERSON_COUNTS, CONFIRMED, query, NOT_CREDIT, orgTime, auctionCore, EVF, EVENT_GIFT_MATCH, EVENT_GUEST_WORDS, eventParties, orgTodayOf, eventYearRows, EVENT_FIRST_TIME_SQL, EVENT_SPONSORS_SQL, EVENT_PLEDGE_OPEN, auctionWinsSql, figure } = require("./engine");
const PROG = require("../../shared/numbers/pageProgress");
const { GIFT } = require("../../shared/numbers/money");
// Each piece is [its place in the original order, its sources].
module.exports = [
[4, {
// SPLIT-2 figureSources.js piece 4
  // REPORTS-4 · What a giving page raised: every gift through it, less any
  // processing fee the donor chose to cover (the page's own progress bar).
  "page-raised": {
    label: "Raised on this page",
    measure: () => "sum",
    // MONEY-2 item 4 (fleet, 6 to 7 Dec): `gpage`, never `page`. The drawer route keeps `page` for paging,
    // so the id never reached the source and the dialog said "page is required." with no rows.
    params: { gpage: "id:required" },
    sentence: () => "Every gift given through this page, at the full amount the donor paid (a processing fee they chose to cover is part of the gift), refunds taken off.",
    sql: (orgId, p) => ({
      sql: `SELECT r.id, 'gift' AS type, g.donor_id, COALESCE(d.name, 'Someone no longer in Steward') AS name, r.date,
                   ROUND(r.amount::numeric, 2) AS amount,
                   CASE WHEN COALESCE(g.cover_fee_amount, 0) > 0 THEN 'Gift, fee covered' ELSE 'Gift' END AS detail
              FROM gifts g ${require("../../shared/numbers/refunds").WITH_REFUNDS("g")} LEFT JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
             WHERE g.org_id = ? AND ${PROG.PAGE_GIFT_MATCH("g")}`,
      args: [orgId, p.gpage],
    }),
  },
  // GIVE-EDIT-1 · a giving page card's other two numbers. `gpage`, not
  // `page`, because the drawer route keeps `page` for paging.
  "page-gifts": {
    label: "Gifts through this page",
    measure: () => "count",
    params: { gpage: "id:required" },
    sentence: () => "Each gift given through this page, one row per gift, including gifts through a supporter's own fundraising page under it.",
    sql: (orgId, p) => ({
      sql: `SELECT g.id, 'gift' AS type, g.donor_id, COALESCE(d.name, 'Someone no longer in Steward') AS name, g.date,
                   ROUND(${require("../../shared/numbers/refunds").KEPT_AMOUNT("g")}::numeric, 2) AS amount, 'Gift' AS detail
              FROM gifts g LEFT JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
             WHERE g.org_id = ? AND ${PROG.PAGE_GIFT_MATCH("g")} AND ${GIFT("g")}`,
      args: [orgId, p.gpage],
      order: "date DESC NULLS LAST, id",
    }),
  },
  // FIX-70 item 6: who a page with no campaign counts as having given. (A linked page counts its campaign's: campaign-donors.)
  "page-givers": {
    label: "People who have given",
    measure: () => "count",
    params: { gpage: "id:required" },
    sentence: () => "Each person who gave through this page, once, with what they gave in all.",
    sql: (orgId, p) => ({
      sql: `SELECT d.id, 'person' AS type, d.id AS donor_id, d.name, MAX(g.date) AS date, ROUND(${PROG.RAISED("g")}::numeric, 2) AS amount, 'Gave' AS detail
              FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
             WHERE g.org_id = ? AND ${PROG.PAGE_GIFT_MATCH("g")}
             GROUP BY d.id, d.name HAVING BOOL_OR(${GIFT("g")})`,
      args: [orgId, p.gpage], order: "amount DESC NULLS LAST, id" }),
  },
  "page-views": {
    label: "Views of this giving page",
    measure: () => "sum",
    amountKind: "views",
    params: { gpage: "id:required" },
    sentence: () => "Every time the page's donation form was opened, counted once per visit, by day.",
    sql: (orgId, p) => ({
      sql: `SELECT fe.id, 'day' AS type, NULL AS donor_id, fe.day AS name, fe.day AS date,
                   fe.views::numeric AS amount, 'Views that day' AS detail
              FROM form_events fe WHERE fe.org_id = ? AND fe.form_id = ? AND fe.views > 0`,
      args: [orgId, p.gpage],
      order: "date DESC NULLS LAST, id",
    }),
  },
  // VOL-PAGE-1 · A VOLUNTEER PAGE'S THREE NUMBERS, each opening its rows.
  // Views are the page's own daily counter (form_events, the giving pages'
  // table); a sign-up is each person who sent the page's form; a shift filled
  // is each place on a shift that a page sign-up holds now.
  "volpage-views": {
    label: "Views of this volunteer page",
    measure: () => "sum",
    amountKind: "views",
    params: { vpage: "id:required" },
    sentence: () => "Every time the published volunteer page was opened, counted once per visit, by day.",
    sql: (orgId, p) => ({
      sql: `SELECT fe.id, 'day' AS type, NULL AS donor_id, fe.day AS name, fe.day AS date,
                   fe.views::numeric AS amount, 'Views that day' AS detail
              FROM form_events fe WHERE fe.org_id = ? AND fe.form_id = ? AND fe.views > 0`,
      args: [orgId, p.vpage],
      order: "date DESC NULLS LAST, id",
    }),
  },
  "volpage-signups": {
    label: "Sign-ups from this volunteer page",
    measure: () => "count",
    params: { vpage: "id:required" },
    sentence: () => "Each time somebody sent this page's sign-up form, with the shift they picked or that they asked to hear about the next one.",
    sql: (orgId, p) => ({
      sql: `SELECT ps.id, 'signup' AS type, ps.person_id AS donor_id, d.name, ${require("../../shared/numbers/orgTime").orgDayTextSql("ps.created_at", "ps.org_id")} AS date, NULL::numeric AS amount,
                   COALESCE(CASE WHEN su.status = 'waitlisted' THEN 'Waiting list: ' ELSE '' END || COALESCE(sl.name, o.name) || ', ' || sl.date, 'Wants to hear about the next one') AS detail
              FROM volunteer_page_signups ps JOIN donors d ON d.id = ps.person_id AND d.org_id = ps.org_id
              LEFT JOIN volunteer_signups su ON su.id = ps.signup_id
              LEFT JOIN volunteer_slots sl ON sl.id = su.slot_id
              LEFT JOIN volunteer_opportunities o ON o.id = sl.opportunity_id
             WHERE ps.org_id = ? AND ps.page_id = ? AND d.deleted_at IS NULL`,
      args: [orgId, p.vpage],
      order: "date DESC NULLS LAST, id DESC",
    }),
  },
  "volpage-shifts": {
    label: "Shift places filled from this volunteer page",
    measure: () => "count",
    params: { vpage: "id:required" },
    sentence: () => "Each place on a shift held by somebody who signed up through this page, confirmed or already served; the waiting list is not counted.",
    sql: (orgId, p) => ({
      sql: `SELECT su.id, 'shift' AS type, su.person_id AS donor_id, d.name, sl.date, NULL::numeric AS amount,
                   COALESCE(sl.name, o.name) || COALESCE(' (' || r.name || ')', '') AS detail
              FROM volunteer_page_signups ps JOIN volunteer_signups su ON su.id = ps.signup_id AND su.org_id = ps.org_id
              JOIN donors d ON d.id = su.person_id AND d.org_id = su.org_id
              JOIN volunteer_slots sl ON sl.id = su.slot_id
              JOIN volunteer_opportunities o ON o.id = sl.opportunity_id
              LEFT JOIN volunteer_slot_roles r ON r.id = su.role_id
             WHERE ps.org_id = ? AND ps.page_id = ? AND su.status IN ('confirmed','completed') AND d.deleted_at IS NULL`,
      args: [orgId, p.vpage],
      order: "date DESC NULLS LAST, id",
    }),
  },
// SPLIT-2 end
}],
[18, {
// SPLIT-2 figureSources.js piece 18
  // PARITY-2 Part 2: one peer-to-peer page's gifts: the P2P screen's Raised
  // column for a fundraiser, the same set GET /peer-fundraisers/:id/gifts
  // lists (amount > 0, through this page).
  "fundraiser-gifts": {
    label: "Raised through this page",
    measure: () => "sum",
    params: { fundraiser: "id:required" },
    sentence: () => "Every gift given through this fundraiser's own page, refunds taken off, added up to the cent. Hard credit stays with each donor.",
    sql: (orgId, p) => ({
      sql: `SELECT r.id, 'gift' AS type, g.donor_id, COALESCE(gd.name, 'A supporter') AS name, r.date,
                   ROUND(r.amount::numeric, 2) AS amount, 'Peer-to-peer page: ' || ${require("../../shared/numbers/giftPerson").FUNDRAISER_NAME()} AS detail
              FROM gifts g JOIN peer_fundraisers pf ON pf.id = g.peer_fundraiser_id AND pf.org_id = g.org_id AND g.refund_of IS NULL AND ${require("../../shared/numbers/countsInTotals").COUNTS_ALONE("g")} ${require("../../shared/numbers/refunds").WITH_REFUNDS("g")}
              LEFT JOIN donors gd ON gd.id = g.donor_id AND gd.org_id = g.org_id
             WHERE g.org_id = ? AND pf.id = ?`,
      args: [orgId, p.fundraiser], order: "date DESC NULLS LAST, id",
    }),
  },
// SPLIT-2 end
}],
[23, {
// SPLIT-2 figureSources.js piece 23
  // ── PARITY-2 Part 4: AN AUCTION ──────────────────────────────────────
  // The winner of an item is auctionCore's one ordering (highest bid, then the
  // earliest), and an item is closed by the database clock, so these rows and
  // the auction screen cannot disagree about who won or what is still open.
  "auction-raised": {
    label: "Raised",
    measure: () => "sum",
    params: { auction: "id:required" },
    sentence: () => "Every payment a winner has made for an item in this auction, at the amount charged, refunds taken off.",
    sql: (orgId, p) => ({
      sql: `SELECT g.id, 'gift' AS type, g.donor_id, d.name, g.date, ROUND(g.amount::numeric, 2) AS amount, i.title AS detail
              FROM auction_items i JOIN gifts g ON g.org_id = i.org_id AND (g.id = i.paid_gift_id OR g.refund_of = i.paid_gift_id)
              LEFT JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
             WHERE i.org_id = ? AND i.auction_id = ?`,
      args: [orgId, p.auction],
    }),
  },
  "auction-committed": {
    label: "Won, paid or not",
    measure: () => "sum",
    params: { auction: "id:required" },
    sentence: () => "The winning bid on every item whose bidding has closed, whether the winner has paid yet or not.",
    sql: (orgId, p) => auctionWinsSql(orgId, p),
  },
  "auction-sold": {
    label: "Items sold",
    measure: () => "count",
    params: { auction: "id:required" },
    sentence: () => "Every item whose bidding has closed with a winning bid, with that bid.",
    sql: (orgId, p) => auctionWinsSql(orgId, p),
  },
  "auction-unsold": {
    label: "Items unsold",
    measure: () => "count",
    params: { auction: "id:required" },
    sentence: () => "Every item whose bidding has closed with no bid at all. An item still open is neither sold nor unsold.",
    sql: (orgId, p) => ({
      sql: `SELECT i.id, 'auction_item' AS type, i.donor_id, i.title AS name, TO_CHAR(LEAST(a.closes_at, COALESCE(i.closed_at, a.closes_at)), 'YYYY-MM-DD') AS date,
                   NULL::numeric AS amount, COALESCE(i.category, 'No category') AS detail
              FROM auction_items i JOIN auctions a ON a.id = i.auction_id AND a.org_id = i.org_id
             WHERE i.org_id = ? AND i.auction_id = ?
               AND LEAST(a.closes_at, COALESCE(i.closed_at, a.closes_at)) <= NOW()
               AND NOT EXISTS (SELECT 1 FROM auction_bids b WHERE b.item_id = i.id AND b.org_id = i.org_id)`,
      args: [orgId, p.auction],
    }),
  },
  "auction-bidders": {
    label: "Bidders",
    measure: () => "count",
    params: { auction: "id:required" },
    sentence: () => "Every registered bidder who placed at least one bid, largest total of winning bids first. Each one's amount is what they won on closed items.",
    sql: (orgId, p) => ({
      sql: `WITH top AS (${auctionCore.TOP_BIDS_SQL}),
                 won AS (SELECT top.bidder_id, SUM(top.amount) AS amt, COUNT(*) AS n
                           FROM top JOIN auction_items i ON i.id = top.item_id AND i.org_id = ?
                           JOIN auctions a ON a.id = i.auction_id AND a.org_id = i.org_id
                          WHERE LEAST(a.closes_at, COALESCE(i.closed_at, a.closes_at)) <= NOW()
                          GROUP BY top.bidder_id)
            SELECT bd.id, 'bidder' AS type, bd.donor_id, bd.name, TO_CHAR(MAX(b.created_at), 'YYYY-MM-DD') AS date,
                   ROUND(COALESCE(MAX(won.amt), 0)::numeric, 2) AS amount,
                   'Bidder #' || bd.bidder_number || ' · ' || COUNT(b.id) || CASE WHEN COUNT(b.id) = 1 THEN ' bid' ELSE ' bids' END
                     || ' · won ' || COALESCE(MAX(won.n), 0) AS detail
              FROM auction_bidders bd JOIN auction_bids b ON b.bidder_id = bd.id AND b.org_id = bd.org_id
              LEFT JOIN won ON won.bidder_id = bd.id
             WHERE bd.org_id = ? AND bd.auction_id = ?
             GROUP BY bd.id, bd.donor_id, bd.name, bd.bidder_number`,
      args: [orgId, p.auction, orgId, orgId, p.auction],
      order: "amount DESC, id",
    }),
  },
// SPLIT-2 end
}],
[27, {
// SPLIT-2 figureSources.js piece 27
  // ── HOME-3 · AN EVENT'S "RAISED", THE WAY SHE SAYS IT ───────────────────
  // Allie said the dinner raised $124,290; the report said $45,340, because it
  // counted received gifts only. Both are right, so both are said: raised is
  // what was received for the event plus what was pledged at it for its year.
  // numbers.eventsRaised reads these same predicates; each half opens here.
  "event-received": {
    label: "Received for the event",
    measure: () => "sum",
    params: { event: "id:required" },
    sentence: () => "Every gift attributed to this event, at its full amount, from a person still on file. Soft and matching credits are not counted. A refund comes off.",
    sql: (orgId, p) => ({
      sql: `SELECT r.id, 'gift' AS type, g.donor_id, d.name, r.date, ROUND(r.amount::numeric, 2) AS amount, 'Received' AS detail
              FROM events e JOIN gifts g ON g.org_id = e.org_id AND ${EVENT_GIFT_MATCH("g", "e")} ${require("../../shared/numbers/refunds").WITH_REFUNDS("g")}
              LEFT JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
             WHERE e.org_id = ? AND e.id = ?`,
      args: [orgId, p.event],
      order: "amount DESC, id",
    }),
  },
  "event-pledged": {
    label: "Pledged at the event",
    measure: () => "sum",
    params: { event: "id:required", later: "bool", all: "bool" },
    // FUNDRAISING-2: all=true is every year of it, the event page's "over all years".
    sentence: p => p.all
      ? "Every unpaid installment of an open pledge made at this event, in every year it falls due."
      : p.later
      ? "Every unpaid installment of an open pledge made at this event that falls due a year or more after the event: promised for later years, not counted in what the event raised."
      : "Every unpaid installment of an open pledge made at this event that falls due within a year of it (all of them when the event's date is not known). A pledge of so much a year for three years counts its first year here.",
    sql: (orgId, p) => ({
      sql: `SELECT i.id, 'pledge' AS type, p.donor_id, d.name, i.due_date AS date, ROUND(i.amount::numeric, 2) AS amount,
                   CASE WHEN COALESCE(p.installment_count, 1) > 1 THEN 'Installment ' || i.seq || ' of ' || p.installment_count ELSE 'Pledged, not yet paid' END AS detail
              FROM events e JOIN pledges p ON p.org_id = e.org_id AND p.event_id = e.id
              JOIN pledge_installments i ON i.pledge_id = p.id AND i.org_id = p.org_id
              LEFT JOIN donors d ON d.id = p.donor_id AND d.org_id = p.org_id
             WHERE e.org_id = ? AND e.id = ? AND ${p.all ? `(${EVENT_PLEDGE_OPEN("i", "p", "e", false)} OR ${EVENT_PLEDGE_OPEN("i", "p", "e", true)})` : EVENT_PLEDGE_OPEN("i", "p", "e", !!p.later)}`,
      args: [orgId, p.event],
      order: "date ASC, id",
    }),
  },
  // EVENTS-3 · AN EVENT'S LISTS, BY PARTY. One row per party (a household
  // once, a person on their own, a walk-in), its people under it, from
  // shared/numbers/events.js: the count is parties, as the guest list is.
  // list: invited, registered, came, cameGave, cameNoGift, saidYes,
  // invitedNoShow, declined, noReply, gave, gaveNotCame, gaveNotInvited.
  "event-guests": {
    label: "Guests",
    measure: () => "count",
    params: { event: "id:required", list: "word:required" },
    sentence: p => (EVENT_GUEST_WORDS[p.list] || EVENT_GUEST_WORDS.cameNoGift),
    js: async (orgId, p) => {
      const [ev] = await eventParties(orgId, { ids: [p.event], asOf: await orgTodayOf(orgId) });
      return EVF.partyRows(ev, EVF.LIST_KEYS.includes(p.list) ? p.list : "cameNoGift");
    },
  },
  "event-raised": {
    label: "Raised at the event",
    measure: () => "sum",
    params: { event: "id:required" },
    sentence: () => "What this event raised: every gift received for it, and every unpaid installment pledged at it that falls due within a year of it. Installments due in later years are counted apart.",
    sql: (orgId, p) => ({
      sql: `SELECT r.id, 'gift' AS type, g.donor_id, d.name, r.date, ROUND(r.amount::numeric, 2) AS amount, 'Received' AS detail
              FROM events e JOIN gifts g ON g.org_id = e.org_id AND ${EVENT_GIFT_MATCH("g", "e")} ${require("../../shared/numbers/refunds").WITH_REFUNDS("g")}
              LEFT JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
             WHERE e.org_id = ? AND e.id = ?
            UNION ALL
            SELECT i.id, 'pledge', p.donor_id, d.name, i.due_date, ROUND(i.amount::numeric, 2), 'Pledged, not yet paid'
              FROM events e JOIN pledges p ON p.org_id = e.org_id AND p.event_id = e.id
              JOIN pledge_installments i ON i.pledge_id = p.id AND i.org_id = p.org_id
              LEFT JOIN donors d ON d.id = p.donor_id AND d.org_id = p.org_id
             WHERE e.org_id = ? AND e.id = ? AND ${EVENT_PLEDGE_OPEN("i", "p", "e", false)}`,
      args: [orgId, p.event, orgId, p.event],
      order: "amount DESC, id",
    }),
  },
  // EVENTS-3 · After the event's last two tiles open their rows too.
  "event-first-time": {
    label: "First-time givers",
    measure: () => "count",
    params: { event: "id:required" },
    sentence: () => require("../../shared/numbers/eventFirstGift").SENTENCE,
    sql: (orgId, p) => ({
      sql: `SELECT ft.donor_id AS id, 'person' AS type, ft.donor_id, ft.name, LEFT(ft.date::text, 10) AS date, NULL::numeric AS amount,
                   'First gift: $' || TO_CHAR(ft.amount, 'FM999,999,990.00') AS detail
              FROM (${EVENT_FIRST_TIME_SQL}) ft`,
      args: [orgId, p.event],
      order: "name ASC, id",
    }),
  },
  "event-sponsors": {
    label: "Sponsors",
    measure: () => "count",
    params: { event: "id:required" },
    sentence: () => "Each sponsorship taken for this event, at a sponsor level. A cancelled one is not counted.",
    sql: (orgId, p) => ({
      sql: `SELECT sp.id, 'person' AS type, sp.donor_id, sp.name, NULL::text AS date, NULL::numeric AS amount, sp.level_name AS detail
              FROM (${EVENT_SPONSORS_SQL}) sp`,
      args: [orgId, p.event],
      order: "name ASC, id",
    }),
  },
  // FUNDRAISING-2 · THE NIGHT'S STORY: who came and who gave, by party
  // (EVENTS-3). "Gave" is a party with a gift for the event (EVENT_GIFT_MATCH)
  // or a pledge made at it, by anyone in it.
  "event-attended": {
    label: "Came to the event",
    measure: () => "count",
    params: { event: "id:required" },
    sentence: () => EVENT_GUEST_WORDS.attended,
    js: async (orgId, p) => EVF.partyRows((await eventParties(orgId, { ids: [p.event] }))[0], "came"),
  },
  "event-gave": {
    label: "Gave or pledged at the event",
    measure: () => "count",
    // FIX-58: came=yes is who came and gave, came=no who gave and didn't come
    params: { event: "id:required", came: "word" },
    sentence: p => EVENT_GUEST_WORDS[p.came === "no" ? "gaveNotCame" : p.came === "yes" ? "cameGave" : "gave"],
    js: async (orgId, p) => EVF.partyRows((await eventParties(orgId, { ids: [p.event] }))[0],
      p.came === "no" ? "gaveNotCame" : p.came === "yes" ? "cameGave" : "gave"),
  },
  // FIX-58: Registered, each party once; the event page's figure, the card's
  // and the attendance sentence read this
  "event-registered": {
    label: "Registered for the event",
    measure: () => "count",
    params: { event: "id:required" },
    sentence: () => EVENT_GUEST_WORDS.registered,
    js: async (orgId, p) => EVF.partyRows((await eventParties(orgId, { ids: [p.event] }))[0], "registered"),
  },
  // FIX-60 · THE EVENTS LIST'S FOUR NUMBERS OPEN. Each is across the events
  // dated in the window (the list's "this year"), and each is the same
  // predicate the event's own page counts with, so the list's figure is the
  // sum of what every event page says: Came is event-attended's people, once
  // per event; Received is event-received's gifts, per event; Came of
  // registered is everyone who came over everyone registered.
  "events-year-events": {
    label: "Events this year",
    measure: () => "count",
    params: { from: "date:required", to: "date:required" },
    sentence: (p, dd) => `Every event dated ${dd(p.from)} to ${dd(p.to)}, each marked Past, Today or Upcoming by its date. An archived event is not counted.`,
    sql: (orgId, p) => ({
      sql: `SELECT e.id, 'event' AS type, NULL::text AS donor_id, e.name, LEFT(e.date::text, 10) AS date, NULL::numeric AS amount,
                   -- FLOWS-5 (W-1110-Volunteers-04X): each row says what it is by its date in
                   -- the org's own day, never the stored status (which defaults to upcoming).
                   CASE WHEN e.archived_at IS NOT NULL THEN 'Archived'
                        WHEN COALESCE(NULLIF(e.status, ''), '') = 'cancelled' THEN 'Cancelled'
                        WHEN LEFT(e.date::text, 10) < to_char(${require("../../shared/numbers/orgTime").orgTodaySql(require("../../shared/numbers/orgTime").orgTzSql("e.org_id"))}, 'YYYY-MM-DD') THEN 'Past'
                        WHEN LEFT(e.date::text, 10) = to_char(${require("../../shared/numbers/orgTime").orgTodaySql(require("../../shared/numbers/orgTime").orgTzSql("e.org_id"))}, 'YYYY-MM-DD') THEN 'Today'
                        ELSE 'Upcoming' END AS detail
              FROM events e WHERE e.org_id = ? AND e.archived_at IS NULL AND LEFT(e.date::text, 10) BETWEEN ? AND ?`,   // FLOWS-9: archived is out of the count
      args: [orgId, p.from, p.to],
      order: "date ASC, id",
    }),
  },
  "events-year-came": {
    label: "Came, this year",
    measure: () => "count",
    params: { from: "date:required", to: "date:required" },
    sentence: (p, dd) => `Each party in which someone was marked as having come to an event dated ${dd(p.from)} to ${dd(p.to)}, or checked in at its door, once per event. Only events whose day has come and that are not archived. A household is one party, its people listed under it.`,
    js: async (orgId, p) => eventYearRows(orgId, p, "came"),
  },
  "events-year-registered": {
    label: "Registered, this year",
    measure: () => "count",
    params: { from: "date:required", to: "date:required" },
    sentence: (p, dd) => `Each party in which someone said they were coming to an event dated ${dd(p.from)} to ${dd(p.to)}, or came, once per event. Only events whose day has come and that are not archived, so it is the base Came of registered divides by. A household is one party. Declined and no reply are not counted.`,
    js: async (orgId, p) => eventYearRows(orgId, p, "registered"),
  },
  "events-year-received": {
    label: "Received at events",
    measure: () => "sum",
    params: { from: "date:required", to: "date:required" },
    sentence: (p, dd) => `Every gift received for an event dated ${dd(p.from)} to ${dd(p.to)}, at its full amount: the figure each event's page calls Received. Pledges are not in it, soft and matching credits are not counted, and a refund comes off.`,
    sql: (orgId, p) => ({
      sql: `SELECT e.id || ':' || r.id AS id, 'gift' AS type, g.donor_id, d.name, r.date, ROUND(r.amount::numeric, 2) AS amount, e.name AS detail
              FROM events e JOIN gifts g ON g.org_id = e.org_id AND ${EVENT_GIFT_MATCH("g", "e")} ${require("../../shared/numbers/refunds").WITH_REFUNDS("g")}
              LEFT JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
             WHERE e.org_id = ? AND LEFT(e.date::text, 10) BETWEEN ? AND ?`,
      args: [orgId, p.from, p.to],
      order: "amount DESC, id",
    }),
  },
  "events-year-rate": {
    label: "Came of registered",
    ratio: "share",
    params: { from: "date:required", to: "date:required" },
    sentence: (p, dd) => `Of everyone registered for an event dated ${dd(p.from)} to ${dd(p.to)} whose day has come and that is not archived, the share who came, counted once per event.`,
    parts: p => [
      { role: "numerator", label: "Came", key: "events-year-came", params: { from: p.from, to: p.to } },
      { role: "denominator", label: "Registered", key: "events-year-registered", params: { from: p.from, to: p.to } },
    ],
    blank: async (orgId, p, deps, parts) => (parts[1] && parts[1].totalRows ? null
      : "No event this year has anybody registered yet."),
  },
// SPLIT-2 end
}],
[38, {
// SPLIT-2 figureSources.js piece 38
  // ── VOLUNTEERS (REPORTS-3) ───────────────────────────────────────────────
  // A board pack asks for volunteer hours, and until now no figure counted
  // them: the only place hours existed was a column on the report builder's
  // people entity, which cannot be opened and cannot be footed. These two are
  // sources like any other, so the hours in the pack open onto the shifts
  // that make them.
  "volunteer-hours": {
    label: "Volunteer hours",
    measure: () => "sum",
    amountKind: "hours",
    // PARITY-3 — and for one opportunity, and each row says which opportunity
    // the hours went to. The profile's totals, its glance line and the
    // Volunteers screen's hour columns all open this one source.
    params: { from: "date:required", to: "date:required", donor: "id", opportunity: "id" },
    // VOL-3 item 4: hours count once their day has come; a range past today stops at today.
    sentence: (p, dd) => `Every volunteer shift dated ${dd(p.from)} to ${dd(p.to)}${p.donor ? " by this person" : ""}${p.opportunity ? " for this opportunity" : ""}, with the hours recorded on it. ${require("../../shared/numbers/served").SERVED_SENTENCE}`,
    has: p => p.donor && ["programs.shifts", p.donor],
    sql: async (orgId, p) => {
      const today = await require("../donors/donorStatus").todayFor(orgId);
      return {
        sql: `SELECT v.id, 'shift' AS type, v.person_id AS donor_id, d.name, v.date,
                     ROUND(v.hours::numeric, 2) AS amount, COALESCE(o.name, NULLIF(v.role, '')) AS detail
                FROM volunteer_shifts v JOIN donors d ON d.id = v.person_id AND d.org_id = v.org_id
                LEFT JOIN volunteer_opportunities o ON o.id = v.opportunity_id AND o.org_id = v.org_id
               WHERE v.org_id = ? AND d.deleted_at IS NULL AND v.date >= ? AND ${require("../../shared/numbers/served").SERVED("v", today)} AND v.date <= ?${p.donor ? " AND v.person_id = ?" : ""}${p.opportunity ? " AND v.opportunity_id = ?" : ""}`,
        args: [orgId, p.from, p.to, ...(p.donor ? [p.donor] : []), ...(p.opportunity ? [p.opportunity] : [])],
        order: "date DESC NULLS LAST, id DESC",
      };
    },
  },
// SPLIT-2 end
}],
[40, {
// SPLIT-2 figureSources.js piece 40
  "volunteers-served": {
    label: "People who volunteered",
    measure: () => "count",
    params: { from: "date:required", to: "date:required" },
    sentence: (p, dd) => `Each person with at least one volunteer shift dated ${dd(p.from)} to ${dd(p.to)}, with the hours they gave in that time.`,
    sql: (orgId, p) => ({
      sql: `SELECT d.id, 'person' AS type, d.id AS donor_id, d.name, MAX(v.date) AS date,
                   ROUND(SUM(v.hours)::numeric, 2) AS amount,
                   COUNT(*) || CASE WHEN COUNT(*) = 1 THEN ' shift' ELSE ' shifts' END AS detail
              FROM volunteer_shifts v JOIN donors d ON d.id = v.person_id AND d.org_id = v.org_id
             WHERE v.org_id = ? AND d.deleted_at IS NULL AND d.erased_at IS NULL AND v.date >= ? AND v.date <= ? AND ${require("../../shared/numbers/served").SERVED_LIVE("v", "v.org_id")}
             GROUP BY d.id, d.name`,
      args: [orgId, p.from, p.to],
      order: "amount DESC NULLS LAST, id",
    }),
  },
// SPLIT-2 end
}],
];
