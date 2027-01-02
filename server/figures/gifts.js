// server/figures/gifts.js · HOUSE-1 item 4. THE GIFTS FIGURE SOURCES.
//
// figureSources.js (FIX-2 A, "every number opens") split by domain, moved
// VERBATIM: each piece below is marked "// SPLIT-2 figureSources.js piece N"
// and readSource("figureSources.js") (scripts/lib/readSource.js) lays the
// pieces back in N order, which is figureSources.js as it was. The lines
// outside the pieces only wire the files together.
"use strict";
const NO_FUND = require("../../shared/giftWords.js").NO_FUND_LABEL;   // FIX-90 item 4: a gift with no fund, in one word everywhere
const { SCHED_DUE, COUNTS_ROW, OLD_REPORT_ON, PERSON_COUNTS, CONFIRMED, NOT_CREDIT, inOrgDays, orgDayOf, money, FUND_LINES, THANKED_AT_G, FigureParamError, giftStartOpenSql, giftsWhere, topGiversSql, firstGiftDate, addYears, figure } = require("./engine");
const GIFT_RANGE = require("./giftRange");   // ATLAS-25
const NG = require("../../shared/numbers/notGivers");   // FIX-211
// Each piece is [its place in the original order, its sources].
module.exports = [
[3, {
// SPLIT-2 figureSources.js piece 3
  // ── LIVE-1 · A LINE OF "WHAT THIS TOLD US" ──────────────────────────────
  // The people a readout line counts, each with the gift (or the row) that
  // put them there. Read from the readout's own stored rows, so the count on
  // the line and the rows it opens are one list. One row per person.
  "readout-line": {
    label: "What this told us",
    measure: () => "count",
    params: { readout: "id:required", kind: "word:required" },
    sentence: () => "The people on this line of the readout, each with the gift that put them there. The line's Why says which rule chose them.",
    sql: (orgId, p) => ({
      sql: `SELECT DISTINCT ON (r->>'donorId') (r->>'donorId') AS id, 'person' AS type, r->>'donorId' AS donor_id, d.name,
                   r->>'date' AS date,
                   CASE WHEN r->>'cents' IS NOT NULL THEN ROUND((r->>'cents')::numeric / 100, 2) END AS amount,
                   COALESCE(r->>'groupName', r->>'how', '') AS detail
              FROM readouts x
              CROSS JOIN LATERAL jsonb_array_elements(x.lines) l
              CROSS JOIN LATERAL jsonb_array_elements(l->'rows') r
              JOIN donors d ON d.id = r->>'donorId' AND d.org_id = x.org_id
             WHERE x.org_id = ? AND x.id = ? AND l->>'kind' = ? AND x.removed_at IS NULL AND d.deleted_at IS NULL`,
      args: [orgId, p.readout, p.kind],
      order: "id",
    }),
  },
  // ── GIFTS ────────────────────────────────────────────────────────────────
  gifts: {
    label: "Gifts",
    countInTotal: true,   // FIX-96: a count's rows are the total's rows that are counted (engine.js plainFigure)
    // NUMBERS-2: "mean" is the one average gift (per_gift: refunds come off
    // the total and are not counted as gifts), the profile's and Ask's too.
    measure: p => (p.measure === "mean" ? "per_gift" : p.measure || "sum"),
    // REPORTS-3 — `order` is the ROW ORDER, not a filter: it changes which
    // gifts a page shows first and never which gifts the number counts, so the
    // sentence below does not mention it. It is mapped through a FIXED
    // allowlist two lines down and is never interpolated into the SQL; a word
    // this source does not know falls back to the default order.
    params: { from: "date:required", to: "date:required", fund: "id", campaign: "id", restricted: "bool", donor: "id", assigned: "id", measure: "measure", order: "word", group: "id", online: "bool", gpage: "id", bookkeeper: "bool", over: "id", min: "id", max: "id", anon: "bool" },   // ATLAS-20: over = whole cents, a single gift above it; ATLAS-25: min and max the same, both included; anon = anonymous gifts
    sentence: (p, dd) => `${p.measure === "mean" ? "The total of every" : p.measure === "median" ? "The middle amount of every counted" : "Every"} gift dated ${dd(p.from)} to ${dd(p.to)}${p.fund === "none" ? " with no fund named" : p.fund ? " to this fund" : ""}${p.campaign ? " in this campaign" : ""}${p.gpage === "none" ? " not through a giving page" : p.gpage ? " through this giving page" : ""}${p.online === true ? " paid online: through a giving page, Stripe or a connected giving source" : p.online === false ? " not paid online: recorded by hand or imported from another system" : ""}, leaving out soft and matching credits (recognition, never money)${p.restricted === true ? " to a restricted fund" : p.restricted === false ? " that is unrestricted" : ""}${p.donor ? " from this person" : ""}${p.group ? " from the people in this group" : ""}${/^\d{1,12}$/.test(String(p.over || "")) ? `, each a single gift of more than ${require("../money/cents").formatCentsPlain(Number(p.over))} (refund rows not listed)` : ""}${GIFT_RANGE.words(p)}${p.anon === true ? `, ${require("../../shared/numbers/anonymousGifts").ANON_SENTENCE}` : ""}${p.measure === "mean" ? ", refunds taken off on their day, divided by how many of them are counted gifts: the total over the gift count, so the three always agree" : ""}.`,
    // TRUTH-1: money is hard credit only, in every total this source makes
    // (Board, Home's pace, Reports): a soft or matching credit row is
    // recognition (creditTypes.js) and was summed here into the year's giving.
    sql: async (orgId, p) => {
      const args = [orgId, p.from, p.to];
      let where = giftsWhere(p, args);
      // ATLAS-20 item 4: "Show me gifts over $10,000": each gift on its own above the amount (whole cents), never a refund row.
      if (/^\d{1,12}$/.test(String(p.over || ""))) { where += " AND g.amount > 0 AND ROUND(g.amount * 100) > ?::bigint"; args.push(String(p.over)); }
      where += GIFT_RANGE.sql(p, args);   // ATLAS-25 item 2: gifts in a range of amounts
      if (p.anon === true) where += ` AND ${require("../../shared/numbers/anonymousGifts").ANON_GIFT_SQL("g", "d")}`;
      // PARITY-1 Part D — the board pack's group filter: members only.
      if (p.group) {
        const GR = require("../groups/groups");
        const m = await GR.memberSql(orgId, await GR.groupById(orgId, p.group));
        where += ` AND g.donor_id IN (${m.sql})`; args.push(...m.args);
      }
      // GIFTS-2: asked by fund (or restriction), a gift split across funds is
      // its line in that fund, so a fund's total opens rows that foot to it.
      const byFund = !!p.fund || p.restricted !== undefined;
      return {
        // FLOWS-9 (W-1113-Fundraising-01): the dialog may list a refund row, marked as one, and a gift
        // refunded in full, marked; its count line says the gifts (giftCount.js), never the rows.
        sql: `SELECT g.id, 'gift' AS type, g.donor_id, d.name, g.date,
                     ROUND((${byFund ? "gf.amount" : p.measure === "median" ? require("../../shared/numbers/refunds").NET_AMOUNT("g") : "g.amount"})::numeric, 2) AS amount,   -- FLOWS-9: a median is over each gift at its net; FLOWS-14: an average is the total's rows
                     CASE WHEN g.amount < 0 THEN ${require("../../shared/numbers/disputeRows").ROW_WORD("g")} WHEN g.refunded_in_full IS TRUE THEN 'Refunded in full · ' || COALESCE(f.name, '${NO_FUND}')
                          ELSE COALESCE(f.name, '${NO_FUND}') END AS detail,
                     (${require("../../shared/numbers/giftCount").COUNTED("g")}) AS counted, g.refund_of   -- FLOWS-11: a refund is listed under its gift
                FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
                ${byFund ? FUND_LINES.GIFT_FUND_JOIN("g") : ""}
                LEFT JOIN fin_funds f ON f.id = ${byFund ? "gf" : "g"}.fund_id AND f.org_id = g.org_id
               WHERE g.org_id = ? AND ${PERSON_COUNTS("d")} AND g.date >= ? AND g.date <= ? AND ${COUNTS_ROW("g")}${where}`,
        args,
        order: p.order === "amount" ? "amount DESC NULLS LAST, id DESC" : undefined,
        zeroOnFile: require("../../shared/numbers/giftCount").zeroOnFileSql(where, args, byFund),   // TRUTH-4
        countsGifts: true,   // FLOWS-9: the rows carry `counted`; the answer says how many are gifts
      };
    },
  },
  givers: {
    label: "People who gave",
    measure: p => p.measure || "count",   // SWEEP-5: Top donors asks for the sum; it was drawn as the head count
    // REPORTS-4: the giving summary's filters (fund, campaign), its new and
    // returning split (first: new | returning, by each person's first gift
    // ever), and Top donors (top: the N who gave most, largest first).
    // FIX-211: `after` is everyone past the first N of the same order, and by=household is one row per household (somebody
    // in none is their own row), so a list that stops early, or is by household, closes from the same rows as its heading.
    params: { from: "date:required", to: "date:required", fund: "id", campaign: "id", first: "word", top: "int", after: "int", by: "word", measure: "measure" },
    sentence: (p, dd) => `${p.after ? `Everyone who gave, after the ${p.after} who gave the most,` : p.top ? `The ${p.top} ${p.by === "household" ? "households, or people in none," : "people"} who gave the most` : p.by === "household" ? "Each household, or person in none, with at least one gift" : "Each person with at least one gift"} dated ${dd(p.from)} to ${dd(p.to)}${p.fund === "none" ? " with no fund named" : p.fund ? " to this fund" : ""}${p.campaign ? " in this campaign" : ""}${p.first === "new" ? ", whose first gift ever falls in that time" : p.first === "returning" ? ", who had given before it" : ""}, with what they gave in that time.`,
    sql: (orgId, p) => {
      if (p.first && !["new", "returning"].includes(p.first)) throw new FigureParamError("first is new or returning.");
      if (p.by && p.by !== "household") throw new FigureParamError("by is household.");
      const args = [orgId, p.from, p.to];
      // TRUTH-1: a soft or matching credit row is recognition: it is not a
      // gift, so it makes nobody a giver and is no one's first gift.
      let where = giftsWhere({ fund: p.fund, campaign: p.campaign }, args) + ` AND ${COUNTS_ROW("g")}`;
      // NUMBERS-2: a person's first gift is their first gift above zero, and a
      // person whose only rows in the window are refunds did not give in it.
      // TRUTH-1: the old system's first gift (imported history) is a gift they
      // gave, as the New tag (donorStatus.js) has always read it.
      // NUMBERS-4: the one rule, shared/numbers/firstGift.js.
      if (p.first) { where += ` AND ${require("../../shared/numbers/firstGift").FIRST_DATE("d")} ${p.first === "new" ? ">=" : "<"} ?`; args.push(p.from); }
      const byFund = !!p.fund;   // GIFTS-2: a split gift counts its line in this fund
      const u = NG.UNIT(p.by);
      const inner = `SELECT ${u.id} AS id, 'person' AS type, ${u.donor} AS donor_id, ${u.name} AS name, ${NG.LAST_DAY("g")} AS date, ROUND(SUM(${byFund ? "gf" : "g"}.amount)::numeric, 2) AS amount,
                   ${NG.GIFTS_AND_REFUNDS("g")} AS detail, ${NG.N_GIFTS("g")}::int AS gift_count, ${require("../../shared/numbers/money").GIVERS("g", "d")}::int AS member_count, ${u.home} AS is_household
              FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
              ${u.join}
              ${byFund ? FUND_LINES.GIFT_FUND_JOIN("g") : ""}
              LEFT JOIN fin_funds f ON f.id = ${byFund ? "gf" : "g"}.fund_id AND f.org_id = g.org_id
             WHERE g.org_id = ? AND d.deleted_at IS NULL AND g.date >= ? AND g.date <= ?${where} AND d.erased_at IS NULL   -- TRUTH-2: an erased person is no giver (shared/numbers/money GIVERS)
             GROUP BY ${u.group} HAVING COUNT(*) FILTER (WHERE ${require("../../shared/numbers/money").KEPT("g")}) > 0`;   // FLOWS-9: a gift refunded in full makes nobody a giver (money.js GIVERS)
      const cut = p.after ? `OFFSET ${p.after}` : p.top ? `LIMIT ${p.top}` : null;
      return {
        sql: cut ? `SELECT * FROM (${inner}) t ORDER BY amount DESC, id ${cut}` : inner,
        args,
        order: "amount DESC, id",
      };
    },
  },
  // FIX-211: the money of the people that list leaves out (shared/numbers/notGivers.js).
  "not-givers": {
    label: "Money from people who aren't listed",
    measure: p => p.measure || "sum",
    params: { from: "date:required", to: "date:required", kind: "word:required", fund: "id", campaign: "id", by: "word", measure: "measure" },
    sentence: (p, dd) => NG.sentence(p, dd),
    sql: (orgId, p) => {
      if (!Object.prototype.hasOwnProperty.call(NG.KINDS, p.kind)) throw new FigureParamError("kind is refunds or returned.");
      if (p.by && p.by !== "household") throw new FigureParamError("by is household.");
      const args = [orgId, p.from, p.to];
      const where = giftsWhere({ fund: p.fund, campaign: p.campaign }, args) + ` AND ${COUNTS_ROW("g")}`;
      return { sql: NG.notGiversSql(p, where, p.fund ? FUND_LINES.GIFT_FUND_JOIN("g") : null), args, order: "amount, id" };
    },
  },
  // REPORTS-4 · LYBUNT and SYBUNT, the predicates Reports used, moved here so
  // the list and its count are one definition. LYBUNT: gave in the prior year,
  // not in this one. SYBUNT: gave some year before the prior one, nothing in
  // the prior year or this one (FIX-67 item 1: nobody is on both lists).
  // Each row's amount is what the person gave in the prior year, so the total
  // is the prior-year giving at stake.
  bunt: {
    label: "Gave before, not yet this year",
    measure: p => p.measure || "count",
    params: { kind: "word:required", from: "date:required", to: "date:required", prevFrom: "date:required", prevTo: "date:required", measure: "measure" },
    sentence: (p, dd) => p.kind === "sybunt"
      ? `Everyone who gave before ${dd(p.prevFrom)} and has given nothing dated ${dd(p.prevFrom)} to ${dd(p.to)}, so nobody who gave last year (they are LYBUNT). The amount is what they gave in the last year they gave, a year as this report counts years.`
      : `Everyone who gave ${dd(p.prevFrom)} to ${dd(p.prevTo)} and has given nothing dated ${dd(p.from)} to ${dd(p.to)}. The amount is what they gave in that earlier year.`,
    sql: (orgId, p) => {
      if (!["lybunt", "sybunt"].includes(p.kind)) throw new FigureParamError("kind is lybunt or sybunt.");
      const GB = require("../../shared/numbers/givingBetween");
      // TRUTH-2: the one rule (shared/numbers/bunt.js), the report's rows and the group page's too.
      const BU = require("../../shared/numbers/bunt");
      const cur = { from: p.from, to: p.to }, prior = { from: p.prevFrom, to: p.prevTo };
      // MOPUP-3: LYBUNT set-wise, the report's own rows' form (bunt.js lybuntSet).
      if (p.kind === "lybunt" && BU.samePrior(cur, prior)) {
        const S = BU.lybuntSet(orgId, cur, prior);
        return {
          sql: `SELECT d.id, 'person' AS type, d.id AS donor_id, d.name, d.last_gift_date AS date,
                       ROUND(COALESCE(ga.prior_sum, 0)::numeric, 2) AS amount,
                       'Lifetime ' || TO_CHAR(COALESCE(d.total_giving, 0), 'FM$999,999,990.00') AS detail
                  FROM donors d JOIN ${S.sql} ga ON ga.donor_id = d.id
                 WHERE d.org_id = ? AND d.deleted_at IS NULL AND ${BU.LIVE_PERSON("d")}`,
          args: [...S.args, orgId],
          order: "amount DESC, id",
        };
      }
      // LOAD-2: SYBUNT set-wise, the report's own rows' form (bunt.js sybuntSet).
      if (p.kind === "sybunt") {
        const S = BU.sybuntSet(orgId, cur, prior);
        return {
          sql: `SELECT d.id, 'person' AS type, d.id AS donor_id, d.name, d.last_gift_date AS date,
                       ROUND(COALESCE(ga.ly_sum, 0)::numeric, 2) AS amount,
                       'Lifetime ' || TO_CHAR(COALESCE(d.total_giving, 0), 'FM$999,999,990.00') AS detail
                  FROM donors d JOIN ${S.sql} ga ON ga.donor_id = d.id
                 WHERE d.org_id = ? AND d.deleted_at IS NULL AND ${BU.LIVE_PERSON("d")}`,
          args: [...S.args, orgId],
          order: "amount DESC, id",
        };
      }
      const B = BU.buntSql(p.kind, cur, prior, "d");
      return {
        // LEDGER-1: the amount is what they gave in the last year they gave
        // (givingBetween.LAST_YEAR_SUM, the report's own years): last year
        // for LYBUNT, their own last year for SYBUNT, never a year they skipped.
        sql: `SELECT d.id, 'person' AS type, d.id AS donor_id, d.name, d.last_gift_date AS date,
                     ROUND(${GB.LAST_YEAR_SUM("d")}::numeric, 2) AS amount,
                     'Lifetime ' || TO_CHAR(COALESCE(d.total_giving, 0), 'FM$999,999,990.00') AS detail
                FROM donors d ${GB.LAST_YEAR_JOIN("d")}
               WHERE d.org_id = ? AND d.deleted_at IS NULL AND ${B.sql}`,
        args: [...GB.lastYearArgs(p.from), orgId, ...B.args],
        order: "amount DESC, id",
      };
    },
  },
  // REPORTS-4 · Top donors, lifetime: the person's lifetime total as Steward
  // holds it (imported totals included), the N largest.
  "top-lifetime": {
    label: "Top donors, lifetime",
    measure: p => p.measure || "sum",
    params: { top: "int:required", measure: "measure" },
    sentence: p => `The ${p.top} people with the largest lifetime giving, each with their lifetime total (imported totals included).`,
    sql: (orgId, p) => ({
      sql: `SELECT t.id, 'person' AS type, t.id AS donor_id, t.name, t.last_gift_date AS date, t.total AS amount,
                   COALESCE(t.gift_count, 0) || CASE WHEN COALESCE(t.gift_count, 0) = 1 THEN ' gift' ELSE ' gifts' END AS detail
              FROM (${require("../../shared/numbers/topDonors").topLifetimeSql()} LIMIT ${p.top}) t`,
      args: [orgId],
      order: "amount DESC, id",
    }),
  },
  // REPORTS-4 · A household's combined giving: each member Steward still
  // holds, with their own lifetime total. Deleted people are not members.
  "household-giving": {
    label: "Household combined",
    measure: () => "sum",
    // only: one member (their hard credit, as the household panel reads it);
    // except: everyone else (that member's household soft credit).
    params: { household: "id:required", only: "id", except: "id" },
    sentence: p => p.only ? "This person's own lifetime giving: the gifts credited to them (their hard credit)."
      : p.except ? "The lifetime giving of everyone else in this household: what this person is soft-credited with through the household."
      : "Each person in this household, with their lifetime giving; together they are the household's combined giving. Someone who was deleted is not counted.",
    sql: (orgId, p) => ({
      sql: `SELECT d.id, 'person' AS type, d.id AS donor_id, d.name, d.last_gift_date AS date,
                   ROUND(COALESCE(d.total_giving, 0)::numeric, 2) AS amount, 'Lifetime giving' AS detail
              FROM donors d WHERE d.org_id = ? AND d.household_id = ? AND d.deleted_at IS NULL${p.only ? " AND d.id = ?" : ""}${p.except ? " AND d.id <> ?" : ""}`,
      args: [orgId, p.household, ...(p.only ? [p.only] : []), ...(p.except ? [p.except] : [])],
      order: "amount DESC, id",
    }),
  },
  // FIX-49 decision 8: "linked-household-giving" (a second household total,
  // over spouse links) is gone. The household record is the one grouping and
  // "household-giving" above is its total.
  // REPORTS-5 · NUMBERS FROM AN OLD SYSTEM. Each row is one historical total
  // as the old report printed it, with the file and system it came from. A
  // historical total is never a gift: it is not in `gifts`, not on anyone's
  // record, and no other source adds it in. `sheet` narrows to one file.
  "historical-totals": {
    label: "From your old system",
    measure: () => "sum",
    params: { from: "date:required", to: "date:required", sheet: "id", giving: "bool" },
    sentence: (p, dd) => `What your old system's reports said${p.giving ? " you raised" : ""} for ${dd(p.from)} to ${dd(p.to)}, as they were imported${p.sheet ? " from this file" : ""}. These are the old reports' own numbers, kept beside Steward's and never added into them.`,
    sql: (orgId, p) => {
      const args = [orgId, p.from, p.to];
      let w = "";
      if (p.sheet) { w += " AND h.sheet_id = ?"; args.push(p.sheet); }
      if (p.giving === true) w += " AND h.counts_as_giving";
      return {
        sql: `SELECT h.id, 'imported_total' AS type, NULL::text AS donor_id,
                     COALESCE(h.label, 'Total') AS name, h.period_from AS date, ROUND(h.amount::numeric, 2) AS amount,
                     'Imported from ' || COALESCE(h.source_system, 'an old system') || ', ' || COALESCE(h.file_name, 'a file')
                       || CASE WHEN h.period_from = h.period_to THEN '' ELSE ' (' || h.period_from || ' to ' || h.period_to || ')' END AS detail
                FROM historical_totals h
               WHERE h.org_id = ? AND h.period_from >= ? AND h.period_to <= ? AND ${OLD_REPORT_ON("h")}${w}`,
        args,
        order: "amount DESC, id",
      };
    },
  },
// SPLIT-2 end
}],
[6, {
// SPLIT-2 figureSources.js piece 6
  "top-givers": {
    label: "The givers who carry ninety per cent",
    measure: p => p.measure || "count",
    params: { from: "date:required", to: "date:required", measure: "measure" },
    sentence: (p, dd) => `The givers, largest first, whose gifts dated ${dd(p.from)} to ${dd(p.to)} make up ninety per cent of that giving.`,
    sql: (orgId, p) => topGiversSql(orgId, p),
  },
  // PROFILE-1 (header + tabs) · `donor` narrows it to one person for the
  // profile rail's Thank-yous card, and there a refund (a negative row) is
  // not a gift waiting for thanks.
  unthanked: {
    label: "Gifts not yet thanked",
    measure: p => (p.measure === "sum" ? "sum" : "count"),   // POLISH-14: the backlog report's total
    params: { since: "date:required", to: "date", donor: "id", measure: "measure", undrafted: "bool" },
    // FLOWS-14 (W-1115-Finance-02X): Home's org-wide count reads the profile's rule too
    // (shared/numbers/thanks.js): a refund row and a gift refunded in full wait for no thanks.
    // NUMBERS-9 item 6: waiting to be thanked is one definition (shared/numbers/thankBacklog.js WAITING),
    // read by Home, Acknowledgments' backlog, the thank-you card and the Report builder's Thanked = No.
    sentence: (p, dd) => `Every gift${p.donor ? " from this person" : ""}${p.undrafted ? " with no thank-you draft ready yet," : ""} dated on or after ${dd(p.since)}${p.to ? ` and on or before ${dd(p.to)}` : ", the day you started with Steward,"} with no thank-you logged, each at what is left of it after refunds. A refund, a gift refunded in full, and sample data wait for no thanks. A drafted thank-you still waits until it is marked sent.`,
    sql: (orgId, p) => ({
      sql: `SELECT g.id, 'gift' AS type, g.donor_id, d.name, g.date, ROUND(${require("../../shared/numbers/thankBacklog").AMOUNT("g")}::numeric, 2) AS amount, NULL::text AS detail
              FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
             WHERE g.org_id = ? AND ${require("../../shared/numbers/thankBacklog").WAITING("g", "d")}${p.to ? " AND g.date <= ?" : ""}${p.donor ? " AND g.donor_id = ?" : ""}${p.undrafted ? ` AND d.do_not_contact IS NOT TRUE AND NOT ${require("../../shared/numbers/thankBacklog").DRAFTED("g")}` : ""}`,   // TRUST-3: Home's "no draft yet" line
      args: [orgId, p.since, ...(p.to ? [p.to] : []), ...(p.donor ? [p.donor] : [])],
    }),
  },
  "thanks-marked": {
    label: "Thank-yous marked sent",
    measure: () => "count",
    params: { from: "date:required", to: "date:required", assigned: "id" },
    sentence: (p, dd) => `Every gift thanked between ${dd(p.from)} and ${dd(p.to)}. A receipt is not a thank-you.`,   // THANKS-1
    sql: (orgId, p) => {
      const args = [orgId, p.from, p.to];
      const where = p.assigned ? (args.push(p.assigned), " AND d.assigned_to = ?") : "";
      return {
        sql: `SELECT g.id, 'gift' AS type, g.donor_id, d.name, ${orgDayOf(THANKED_AT_G, 'g')} AS date,
                     ROUND(g.amount::numeric, 2) AS amount, NULL::text AS detail
                FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
               WHERE g.org_id = ? AND d.deleted_at IS NULL AND ${THANKED_AT_G} IS NOT NULL
                 AND ${inOrgDays(THANKED_AT_G, 'g', '?', '?')}${where}`,
        args,
      };
    },
  },
// SPLIT-2 end
}],
[12, {
// SPLIT-2 figureSources.js piece 12
  "undated-gifts": {
    label: "Gifts with no date",
    measure: () => "sum",
    params: {},
    sentence: () => "Every gift on file with no date. They count in Lifetime and the event or campaign they belong to, and in no figure for a span of time (This year, a goal, retention, lapse), because their year is not known.",
    sql: orgId => ({
      sql: `SELECT g.id, 'gift' AS type, g.donor_id, d.name, g.date, ROUND(g.amount::numeric, 2) AS amount,
                   COALESCE(f.name, '${NO_FUND}') AS detail
              FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
              LEFT JOIN fin_funds f ON f.id = g.fund_id AND f.org_id = g.org_id
             WHERE g.org_id = ? AND ${PERSON_COUNTS("d")} AND ${COUNTS_ROW("g")} AND g.date IS NULL`,
      args: [orgId], order: "id",
    }),
  },
// SPLIT-2 end
}],
[14, {
// SPLIT-2 figureSources.js piece 14
  // PARITY-1 Part C · ONE GIFT, as the Home panel's amount opens it.
  // PARITY-2 Part 5 · QUICKBOOKS PENDING. The rule is qboSync.js
  // pendingWhere, the one the Pending list itself is drawn from, so the total
  // above the list and the rows behind it are one filter.
  // FIX-151: `before` is the older gifts of the connection's line, the ones from before the day sending starts.
  "qbo-pending": {
    label: "Waiting to go to QuickBooks",
    measure: p => (p.measure === "count" ? "count" : "sum"),   // FIX-151: the older gifts are a count on the line
    params: { since: "date:required", before: "date", slept: "bool", measure: "measure" },   // FIX-203: `slept`, only those from before the organization was restored
    sentence: (p, dd) => `Every gift ${p.slept ? "made before your organization came back to Steward and " : ""}${p.before ? `dated ${p.since === "1900-01-01" ? "" : `from ${dd(p.since)} and `}before ${dd(p.before)}` : p.since === "1900-01-01" ? "on file, whatever its date," : `dated on or after ${dd(p.since)}`} that has not been sent to QuickBooks or skipped, less anything refunded on it. Real money only: never a sample, stock or in-kind, which never reach a bank.`,
    sql: (orgId, p) => {
      const w = require("../qbo/qboSync").pendingWhere(orgId, p.since, { before: p.before });
      return {
        sql: `SELECT g.id, 'gift' AS type, g.donor_id, d.name, g.date, ROUND(${require("../../shared/numbers/refunds").NET_AMOUNT("g")}::numeric, 2) AS amount,
                     COALESCE(f.name, '${NO_FUND}') AS detail
                FROM ${w.from} WHERE ${w.where}${p.slept ? ` AND ${require("../orgs/asleep").SLEPT_ON("g.org_id", "g.date")}` : ""}`,
        args: w.args,
      };
    },
  },
  // QBO-IN · EVERY NUMBER ON THE QUICKBOOKS READ'S REVIEW SCREEN. The rows
  // are the run's own lines (qboRead.js wrote them when it read), so a count
  // and the lines behind it are one table. `bucket` "donation" is every line
  // on a ticked account; `account` narrows to one of them.
  "qbo-read": {
    label: "Read from QuickBooks",
    measure: () => "sum",
    params: { run: "id:required", bucket: "word", account: "id" },
    sentence: (p) => p.bucket === "donation"
      ? "Every line this read found on an income account ticked as a donation account, whatever became of it."
      : `The lines in this read from QuickBooks that ${String(p.bucket || "any").replace(/_/g, " ")} describes, at the amount on each line.`,
    sql: (orgId, p) => {
      const args = [orgId, p.run];
      let where = "l.org_id = ? AND l.run_id = ?";
      if (p.bucket === "donation") where += " AND l.bucket IN ('gift','ambiguous','unmatched','already_in_steward','steward_sent','payout','already_read')";
      else if (p.bucket) { where += " AND l.bucket = ?"; args.push(p.bucket); }
      if (p.account) { where += " AND l.account_id = ?"; args.push(p.account); }
      return {
        sql: `SELECT l.id, 'quickbooks line' AS type, l.donor_id, COALESCE(d.name, l.customer_name, 'No name') AS name, l.txn_date AS date,
                     ROUND(l.cents::numeric / 100, 2) AS amount,
                     CONCAT_WS(' · ', l.txn_type || ' ' || l.txn_id, l.account_name, l.reason) AS detail
                FROM qbo_read_lines l LEFT JOIN donors d ON d.id = l.donor_id AND d.org_id = l.org_id
               WHERE ${where}`,
        args,
      };
    },
  },
  // RECONCILE-1 · WHAT YOUR BOOKS SAY YOU RECEIVED. Every line Steward read
  // from QuickBooks on an income account ticked as a donation account, dated
  // in the period, counted once however many reads saw it (the newest read's
  // copy). Read from Steward's own record of its reads: nothing here calls
  // QuickBooks, and a read that was undone is not counted.
  "qbo-contributions": {
    label: "Contributions in QuickBooks",
    measure: () => "sum",
    params: { from: "date:required", to: "date:required" },
    sentence: (p, dd) => `Every line Steward read from QuickBooks on an account ticked as a donation account, dated ${dd(p.from)} to ${dd(p.to)}, counted once however many times it was read. A read that was undone is left out.`,
    sql: (orgId, p) => ({
      sql: `SELECT * FROM (
              SELECT DISTINCT ON (l.line_key) l.id, 'quickbooks line' AS type, l.donor_id,
                     COALESCE(d.name, l.customer_name, 'No name') AS name, l.txn_date AS date,
                     ROUND(l.cents::numeric / 100, 2) AS amount,
                     CONCAT_WS(' · ', l.txn_type || ' ' || l.txn_id, l.account_name) AS detail
                FROM qbo_read_lines l JOIN qbo_read_runs r ON r.id = l.run_id AND r.org_id = l.org_id
                LEFT JOIN donors d ON d.id = l.donor_id AND d.org_id = l.org_id
               WHERE l.org_id = ? AND r.undone_at IS NULL AND l.txn_date >= ? AND l.txn_date <= ?
                 AND l.bucket IN ('gift','ambiguous','unmatched','already_in_steward','steward_sent','payout','already_read')
               ORDER BY l.line_key, r.created_at DESC) x`,
      args: [orgId, p.from, p.to],
    }),
  },
  // CAPTURE-1, FIX-94 · HOW LONG A THANK-YOU TOOK. The rule is shared/numbers/thankLine.js,
  // the one the Acknowledgments line reads; each row's amount is its days.
  "gift-to-thanked": {
    label: "Gift to thank-you",
    measure: () => "mean",
    amountKind: "days",   // each row's amount is its days, never dollars
    params: {},
    sentence: () => `The days each gift waited for its thank-you, slowest first. ${require("../../shared/numbers/thankLine").SENTENCE} A gift thanked on a day nobody recorded is left out too.`,
    sql: async orgId => {
      const TL = require("../../shared/numbers/thankLine"), { query } = require("../../db");
      return TL.DAY_ROWS(orgId, await TL.windowOf(query, orgId, await require("../../routes/crm").reportHooks.thanksSince(orgId)));
    },
  },
  "one-gift": {
    label: "The gift",
    measure: () => "sum",
    params: { id: "id:required" },
    sentence: () => "This one gift, at its own amount, with the fund it went to.",
    sql: (orgId, p) => ({
      sql: `SELECT g.id, 'gift' AS type, g.donor_id, d.name, g.date, ROUND(g.amount::numeric, 2) AS amount,
                   COALESCE(f.name, '${NO_FUND}') AS detail
              FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
              LEFT JOIN fin_funds f ON f.id = g.fund_id AND f.org_id = g.org_id
             WHERE g.org_id = ? AND g.id = ?`,
      args: [orgId, p.id],
    }),
  },
// SPLIT-2 end
}],
[21, {
// SPLIT-2 figureSources.js piece 21
  // PARITY-4 Part 2 · GIFTS STARTED AND NOT FINISHED on Steward's own forms,
  // started between `from` and `to`. The one definition of "not finished"
  // (giftStartOpenSql below) is shared with the list on Fundraising.
  "gifts-not-finished": {
    label: "Started and not finished",
    measure: p => p.measure || "sum",
    params: { from: "date:required", to: "date:required", measure: "measure" },
    sentence: (p, dd) => `Gifts somebody started on one of your own giving forms between ${dd(p.from)} and ${dd(p.to)}, gave an email for, and did not finish: no gift from that email since, and an hour gone or the payment page closed. At the amount they chose.`,
    sql: (orgId, p) => ({
      sql: `SELECT s.id, 'gift_start' AS type, dd.id AS donor_id,
                   COALESCE(NULLIF(TRIM(CONCAT_WS(' ', s.first_name, s.last_name)), ''), s.email) AS name,
                   ${orgDayOf('s.started_at', 's')} AS date, COALESCE(s.amount, 0) AS amount,
                   COALESCE(s.form_name, 'Giving page') || ' · ' || s.email AS detail
              FROM gift_starts s
              LEFT JOIN LATERAL (SELECT d.id FROM donors d WHERE d.org_id = s.org_id AND LOWER(d.email) = LOWER(s.email) AND d.deleted_at IS NULL ORDER BY d.created_at LIMIT 1) dd ON TRUE
             WHERE s.org_id = ? AND ${inOrgDays('s.started_at', 's', '?', '?')} AND ${giftStartOpenSql("s")}`,
      args: [orgId, p.from, p.to],
      order: "date DESC NULLS LAST, id",
    }),
  },
// SPLIT-2 end
}],
[24, {
// SPLIT-2 figureSources.js piece 24
  "recovery-events": {
    label: "Failed cards",
    measure: () => "count",
    params: { type: "word:required", since: "date:required" },
    sentence: (p, dd) => p.type === "payment_recovered"
      ? `Every monthly gift that charged again after a failed card, on or after ${dd(p.since)}.`
      : `Every failed monthly charge Steward began working, on or after ${dd(p.since)}.`,
    sql: (orgId, p) => ({
      sql: `SELECT e.id, 'event' AS type, e.donor_id, d.name, ${require("../../shared/numbers/orgTime").orgDayTextSql("e.created_at", "e.org_id")} AS date, NULL::numeric AS amount,
                   CASE e.type WHEN 'payment_recovered' THEN 'Charged again' ELSE 'Card failed' END AS detail
              FROM payment_recovery_events e LEFT JOIN donors d ON d.id = e.donor_id AND d.org_id = e.org_id
             WHERE e.org_id = ? AND e.type = ? AND e.created_at >= ?`,
      args: [orgId, p.type, p.since],
    }),
  },
  "source-recurring": {
    label: "Monthly through connected sources",
    measure: () => "count",
    params: { unconfirmed: "bool" },
    sentence: p => p.unconfirmed ? "Every schedule Steward saw in a connected source's gifts that nobody has confirmed yet."
      : "Every donor giving on a schedule through a connected source.",
    sql: (orgId, p) => ({
      sql: `SELECT r.id, 'recurring' AS type, r.donor_id, d.name, r.last_gift_on AS date, ROUND(r.amount_cents / 100.0, 2) AS amount,
                   s.display_name || CASE WHEN r.confidence = 'inferred' AND r.confirmed_at IS NULL THEN ' · looks monthly' ELSE '' END AS detail
              FROM giving_recurring r
              JOIN giving_sources s ON s.id = r.source_id AND s.org_id = r.org_id
              JOIN donors d ON d.id = r.donor_id AND d.org_id = r.org_id AND d.deleted_at IS NULL
             WHERE r.org_id = ? AND r.status <> 'ended' AND s.status <> 'disconnected'
               ${p.unconfirmed ? "AND r.confidence = 'inferred' AND r.confirmed_at IS NULL" : ""}`,
      args: [orgId],
    }),
  },
// SPLIT-2 end
}],
[26, {
// SPLIT-2 figureSources.js piece 26
  // FIX-58 · ONE ACCOUNTING ON AN IMPORT RECEIPT. The gift rows one import
  // wrote: its gifts (part=gifts), the paid first years of its pledges
  // (part=first), or both (no part). Every row it wrote, a person deleted
  // since included, so the receipt it was stored with foots to them.
  "import-gifts": {
    label: "Gifts from this import",
    measure: () => "sum",
    params: { import: "id:required", part: "word" },
    sentence: p => p.part === "gifts" ? "Every gift this import wrote that is not a payment on a pledge or a refund."
      : p.part === "refunds" ? "Every refund this import wrote, each a negative row against its gift."
      : p.part === "first" ? "Every payment on a pledge this import wrote: a pledge's first year, already paid in the file."
      : "Every gift this import wrote, payments on its pledges included.",
    sql: (orgId, p) => ({
      sql: `SELECT g.id, 'gift' AS type, g.donor_id, d.name, g.date, ROUND(g.amount::numeric, 2) AS amount,
                   CASE WHEN g.pledge_id IS NOT NULL THEN 'First payment on a pledge' WHEN g.amount < 0 THEN ${require("../../shared/numbers/disputeRows").ROW_WORD("g")} WHEN d.deleted_at IS NOT NULL THEN 'Person deleted since' ELSE 'Gift' END AS detail
              FROM gifts g LEFT JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id
             WHERE g.org_id = ? AND g.import_id = ?${p.part === "gifts" ? " AND g.pledge_id IS NULL AND g.amount > 0" : p.part === "refunds" ? " AND g.amount < 0" : p.part === "first" ? " AND g.pledge_id IS NOT NULL" : ""}`,
      args: [orgId, p.import],
      order: "amount DESC, id",
    }),
  },
// SPLIT-2 end
}],
[34, {
// SPLIT-2 figureSources.js piece 34
  "other-income": {
    label: "Other income",
    measure: () => "sum",
    params: {},
    sentence: () => "The one figure your organization typed in Settings for income Steward does not track. It is never added to giving.",
    sql: orgId => ({
      sql: `SELECT 'other-income' AS id, 'record' AS type, NULL::text AS donor_id, 'Typed in Settings' AS name, NULL::text AS date,
                   ROUND(other_income_this_year::numeric, 2) AS amount, 'Other income this year' AS detail
              FROM orgs WHERE id = ? AND other_income_enabled = true AND other_income_this_year IS NOT NULL`,
      args: [orgId],
    }),
  },
// SPLIT-2 end
}],
[37, {
// SPLIT-2 figureSources.js piece 37

  // ── PERCENTAGES AND DIFFERENCES ─────────────────────────────────────────
  "giving-change": {
    label: "Change on last year",
    ratio: "change",
    params: { from: "date:required", to: "date:required", prevFrom: "date:required", prevTo: "date:required" },
    sentence: (p, dd) => `Giving ${dd(p.from)} to ${dd(p.to)}, against giving ${dd(p.prevFrom)} to ${dd(p.prevTo)}: the difference, as a share of last year's.`,
    parts: p => [
      { role: "numerator", label: "Giving this year", key: "gifts", params: { from: p.from, to: p.to } },
      { role: "denominator", label: "Same point last year", key: "gifts", params: { from: p.prevFrom, to: p.prevTo } },
    ],
    blank: async (orgId, p, deps, [, den], dd) => {
      if (den.value > 0) return null;
      const first = await firstGiftDate(orgId);
      const missing = `There were no gifts between ${dd(p.prevFrom)} and ${dd(p.prevTo)} to compare this year with.`;
      if (!first) return `${missing} The change appears a year after your first gift.`;
      const when = addYears(first, 1);
      return when > p.to
        ? `${missing} The change appears on ${dd(when)}, a year after your first gift, when last year's stretch has a gift in it.`
        : `${missing} It appears once the same stretch of a previous year has a gift in it.`;
    },
  },
  "giving-difference": {
    label: "Ahead of or behind last year",
    difference: true,
    params: { from: "date:required", to: "date:required", prevFrom: "date:required", prevTo: "date:required", donor: "id" },   // AGENT-6: donor = one person's
    sentence: (p, dd) => `Giving${p.donor ? " from this person" : ""} ${dd(p.from)} to ${dd(p.to)}, less giving ${dd(p.prevFrom)} to ${dd(p.prevTo)}.`,
    parts: p => [
      { role: "plus", label: "Giving this year", key: "gifts", params: { from: p.from, to: p.to, ...(p.donor ? { donor: p.donor } : {}) } },
      { role: "minus", label: "Same point last year", key: "gifts", params: { from: p.prevFrom, to: p.prevTo, ...(p.donor ? { donor: p.donor } : {}) } },
    ],
  },
// SPLIT-2 end
}],
[42, {
// SPLIT-2 figureSources.js piece 42
  "concentration-share": {
    label: "Share of givers who carry ninety per cent",
    ratio: "share",
    params: { from: "date:required", to: "date:required" },
    sentence: (p, dd) => `The givers who carry ninety per cent of the giving dated ${dd(p.from)} to ${dd(p.to)}, as a share of everyone who gave in that time.`,
    parts: p => [
      { role: "numerator", label: "Carry ninety per cent", key: "top-givers", params: { from: p.from, to: p.to } },
      { role: "denominator", label: "Everyone who gave", key: "givers", params: { from: p.from, to: p.to } },
    ],
  },
// SPLIT-2 end
}],
];
