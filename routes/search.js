// routes/search.js · WIRE-1, SEARCH-2. ⌘K FINDS EVERYTHING.
//
//   GET /search?q=           the one search behind the top bar and the phone header
//   GET /search?q=&kinds=a,b "see all": only those kinds, up to fifty of each
//
// Every kind of record Steward keeps, from this org only: people (by name,
// email, phone or an organisation's contact person), households, campaigns and
// appeals, events, giving pages, peer-to-peer pages, grants, auctions,
// membership levels, open tasks, saved reports, saved dashboards, past board
// reports, documents by file name, and (SEARCH-2) gifts, monthly plans,
// pledges, journeys, meetings, emails, notes and imports.
//
// SEARCH-2 reads a few kinds of words as more than words (searchTerms.js):
// "$500" is gifts, pledges and plans of $500; "Oct 3" is that day's gifts and
// meetings; "Rafael gift" is Rafael's gifts. Everything else is matched as
// words: % and _ are escaped, so "100%" finds "100%" and "_" is not a
// wildcard. Fewer than two characters finds nothing.
//
// ONE STATEMENT. Every kind is a sub-select of a single query, so the whole
// search is one round trip to the database (prod's is about 65ms), however
// many kinds there are. Twenty-three side-by-side queries would queue on a
// pool of ten. Each kind reads one more row than it shows, so the answer can
// say a group has more ("see all").
//
// Deleted records never show: gifts, pledges, notes and emails are deleted
// for real, and a person who was deleted takes their gifts, plans, pledges,
// meetings, emails and notes out of search with them (every one of those
// joins the person and asks for deleted_at IS NULL). An archived journey is
// left out. HONEST-11 item 5: an erased person (TRUTH-2) is found nowhere a
// person is listed, the same as the Donors list: not as a person, a household
// member, a plan, a pledge, a meeting, an email, a note, a file or a task.
// Their gifts stay findable by amount or reference, as anonymous gifts, because
// the money stays (TRUTH-2); a gift's line names "Erased person".
//
// FIX-101: ?close=1 asks for a second, looser reading of a name, made only when no
// person was found: "Margret Chen" offers Margaret Chen (closeSpelling.js). Only the
// top bar asks. Everybody else who calls this route puts a person on something, and
// is never handed a guess.
//
// A GET, and it writes nothing.
//
// A volunteer coordinator never reaches this route: auth.js refuses it (it is
// not on the coordinator's allowlist), because almost every kind here carries
// giving. The check below says the same thing a second time, so a change to
// the allowlist cannot quietly open it.
"use strict";
const express = require("express");
const { storedCentsOr0 } = require("../server/money/cents");
const { readSearch, partOfReceipt, partOfReference } = require("../server/donors/searchTerms");
const { meetingsSql } = require("../server/donors/meetings");
const PM = require("../server/donors/personMatch");   // LIST-2: who a search for a person finds
const { inFile } = require("../server/dataHealth/inYourFile");   // FIX-294: "In your file: Mrs. Sam Reed"
const { closePeople } = require("../server/donors/closeSpelling");   // FIX-101: a name typed a letter wrong
const { IN_TRASH } = require("../shared/numbers/trash");
const { NOT_ERASED } = require("../shared/numbers/pickable");   // SAFE-7 item 4: an erased person's gift is found by no search

const routers = { r0: express.Router() };
const PER_KIND = 5;      // shown in a group: three; one more says "see all"
const SEE_ALL = 50;
const WHOLE_WORD_MAX = 25;   // POLISH-15 item 1: the most people one surname lists in the top bar

// A LIKE pattern from what somebody typed, with its own wildcards escaped.
function likePattern(q) {
  return "%" + String(q).replace(/[\\%_]/g, ch => "\\" + ch) + "%";
}

// Where a receipt stands, in one word: refunded (its gift's money went back), voided, or nothing said.
const RECEIPT_STATE = (rc, g) => `CASE WHEN ${rc}.voided_at IS NULL THEN '' WHEN ${rc}.void_reason ILIKE 'refund%' OR COALESCE(${g}.refunded_in_full, false) THEN 'refunded' ELSE 'voided' END`;

// One org's receipt by its whole number: the one read of receipts here. Takes the org and the number.
const BY_NUMBER = "(SELECT * FROM receipts WHERE org_id = ? AND UPPER(receipt_number::text) = ?)";

// "Refunded · for 2025 · $50.00 · Dec 22, 2026 · in the Trash". Written here, not in the top bar, which ships with
// Home's first look and is held to a size.
const receiptSub = (x, day) => [x.state && x.state[0].toUpperCase() + x.state.slice(1), x.type !== "gift" && x.tax_year && `for ${x.tax_year}`,
  `$${(storedCentsOr0(x.amount) / 100).toLocaleString("en-US", { minimumFractionDigits: 2 })}`, day, x.in_trash && "in the Trash"].filter(Boolean).join(" · ");
const PART_HINT = ". That looks like part of a receipt number. Type the whole number, like 2026-00123.";
const REF_HINT = ". That looks like part of a gift's reference. Type the whole reference number, like G-80B4A3C9.";

const KINDS = ["people", "personGifts", "households", "campaigns", "events", "pages", "p2p", "grants", "auctions",
  "levels", "tasks", "reports", "dashboards", "boardFiles", "files", "grantFiles",
  "receipts", "gifts", "plans", "pledges", "journeys", "meetings", "emails", "notes", "imports"];

function mount(ctx) {
const { query, requireAuth, wrap, VOLUNTEER_COORDINATOR } = ctx;
const app = routers.r0;

app.get("/search", requireAuth, wrap(async (req, res) => {
  if (req.user.role === VOLUNTEER_COORDINATOR) {
    return res.status(403).json({ error: "coordinator_scope",
      message: "Your account covers volunteers and hours. Search the volunteer roster instead." });
  }
  const q = String(req.query.q || "").trim().slice(0, 100);
  if (q.length < 2) return res.json({ q, results: [], more: {} });
  const want = req.query.kinds ? new Set(String(req.query.kinds).split(",").filter(k => KINDS.includes(k))) : null;
  const orgId = req.user.orgId;
  const userId = req.user.userId;
  const p = likePattern(q);
  const fp = PM.foldedPattern(q);   // LIST-2
  const digits = q.replace(/\D/g, "");
  const L = (want ? SEE_ALL : PER_KIND) + 1;
  const E = "ESCAPE '\\'";
  const read = readSearch(q);
  const amt = read.amount, day = read.date;
  // "Rafael gift": the money kinds match the name, not the whole phrase.
  // FIX-87: a name's apostrophes, hyphens and accents don't matter (personMatch.js NAME_HOLDS, two values each).
  const nameP = PM.nameHoldsArgs(read.personGifts || q), nameQ = PM.nameHoldsArgs(q);
  // REDTEAM-2: for gifts, plans and pledges, a condition's text is picked by a
  // ternary from the code's own strings and its values go in a list beside it,
  // so nothing typed into the box is ever part of the SQL text.
  const dayMode = day ? (day.iso ? "iso" : "md") : null;
  const rcNo = read.ref && read.ref.receipt ? read.ref.receipt : null;   // FIX-77 item 5: a receipt's number is not words
  const words = !amt && !day && !rcNo ? "yes" : null;
  // A day, on a YYYY-MM-DD text column: that exact day, or with no year that
  // month and day in any year. OR of the conditions that apply; FALSE when none do.
  const dayText = col => dayMode === "iso" ? `${col} = ?` : dayMode === "md" ? `SUBSTRING(${col} FROM 6 FOR 5) = ?` : null;
  const dayArgs = day ? [day.iso || day.monthDay] : [];
  const amtArgs = amt ? [amt.from, amt.to] : [];
  const amtIs = col => amt ? `${col} BETWEEN ? AND ?` : null;   // FIX-71: the amount typed, or every amount shown as that many dollars (searchTerms.js)
  const amtFirst = col => amt && !amt.range ? `(${col} = ?) DESC, ` : "", amtExact = amt && !amt.range ? [amt.dollars] : [];
  const orOf = texts => { const t = texts.filter(Boolean); return t.length ? "(" + t.join(" OR ") + ")" : "FALSE"; };

  // REDTEAM-2: each read is its SQL text (T, made only from the code's own strings)
  // and its values (A), kept apart so nothing typed into the box is ever text.
  const T = {}, A = {};
  // LIST-2: the one person rule (server/donors/personMatch.js): name, email,
  // phone, contact person, household and linked organization, accents folded.
  const vis = require("../server/auth/portfolio").visibleSql(req);   // FIX-232: a household or an organization that isn't theirs finds nobody
  const MATCH = vis.scoped ? PM.PERSON_MATCH_THEIRS_SQL : PM.PERSON_MATCH_SQL, REASON = vis.scoped ? PM.PERSON_MATCH_REASON_THEIRS_SQL : PM.PERSON_MATCH_REASON_SQL;
  T.people = `SELECT id, name, email, phone, kind, person_types, total_giving, gift_count, imported_total, contact_name, file_name_as_written,
              ${REASON} AS match_reason, ${PM.NAME_RANK_SQL} AS name_rank
         FROM donors
        WHERE org_id = ? AND deleted_at IS NULL AND erased_at IS NULL
          AND (${MATCH}
               ${digits.length >= 4 && !amt?.explicit ? "OR regexp_replace(COALESCE(phone,''), '\\D', '', 'g') LIKE ? OR regexp_replace(COALESCE(mobile,''), '\\D', '', 'g') LIKE ?" : ""})
        ORDER BY ${PM.RANK_ORDER_SQL}
        LIMIT ${Math.max(L, WHOLE_WORD_MAX + 1)}`;   // FLOWS-4: the exact name first, then starts-with, then contains, ties by recent activity (personMatch.js)
  A.people = [...PM.personMatchReasonSql(fp, vis).args, ...PM.rankArgs(q), orgId, ...PM.personMatchSql(fp, orgId, vis).args, ...(digits.length >= 4 && !amt?.explicit ? ["%" + digits + "%", "%" + digits + "%"] : []),
        ...PM.rankArgs(q)];
  // "Rafael gift": the person, opened on their gifts.
  if (read.personGifts) {
    T.personGifts = `SELECT id, name, kind, total_giving, file_name_as_written FROM donors
        WHERE org_id = ? AND deleted_at IS NULL AND erased_at IS NULL AND ${PM.NAME_HOLDS("name")}
        ORDER BY total_giving DESC NULLS LAST, id LIMIT ${L}`;
    A.personGifts = [orgId, ...nameP];
  }
  T.households = `SELECT h.id, h.name, h.primary_donor_id,
              (SELECT d.id FROM donors d WHERE d.org_id = h.org_id AND d.household_id = h.id AND d.deleted_at IS NULL AND d.erased_at IS NULL ORDER BY d.total_giving DESC NULLS LAST, d.id LIMIT 1) AS member_id,
              (SELECT COUNT(*)::int FROM donors d WHERE d.org_id = h.org_id AND d.household_id = h.id AND d.deleted_at IS NULL AND d.erased_at IS NULL) AS members
         FROM households h WHERE h.org_id = ? AND ${PM.NAME_HOLDS("h.name")} ORDER BY lower(h.name), h.id LIMIT ${L}`;
  A.households = [orgId, ...nameQ];
  T.campaigns = `SELECT id, name, type, status, goal_amount, start_date FROM campaigns
        WHERE org_id = ? AND (name ILIKE ? ${E} OR donor_facing_name ILIKE ? ${E})
        ORDER BY start_date DESC NULLS LAST, created_at DESC, id LIMIT ${L}`;
  A.campaigns = [orgId, p, p];
  T.events = `SELECT id, name, date, location FROM events
        WHERE org_id = ? AND (name ILIKE ? ${E} OR location ILIKE ? ${E})
        ORDER BY date DESC NULLS LAST, id LIMIT ${L}`;
  A.events = [orgId, p, p];
  T.pages = `SELECT id, title, slug, status, COALESCE(page_kind,'give') AS page_kind FROM giving_pages
        WHERE org_id = ? AND (title ILIKE ? ${E} OR slug ILIKE ? ${E})
        ORDER BY updated_at DESC NULLS LAST, id LIMIT ${L}`;
  A.pages = [orgId, p, p];
  T.p2p = `SELECT pf.id, pf.name, pf.slug, pf.status, gp.title AS page_title, pf.giving_page_id
         FROM peer_fundraisers pf LEFT JOIN giving_pages gp ON gp.id = pf.giving_page_id AND gp.org_id = pf.org_id
        WHERE pf.org_id = ? AND ${require("../shared/numbers/giftPerson").NOT_ERASED_ID("pf.person_id")} AND (${PM.NAME_HOLDS("pf.name")} OR pf.slug ILIKE ? ${E})
        ORDER BY pf.created_at DESC, pf.id LIMIT ${L}`;
  A.p2p = [orgId, ...nameQ, p];
  T.grants = `SELECT id, ${require("../shared/numbers/giftPerson").GRANT_TYPED("grants")} AS funder, program, amount, status, funder_donor_id FROM grants
        WHERE org_id = ? AND (${require("../shared/numbers/giftPerson").GRANT_TYPED("grants")} ILIKE ? ${E} OR program ILIKE ? ${E} OR cycle_name ILIKE ? ${E})
        ORDER BY created_at DESC, id LIMIT ${L}`;
  A.grants = [orgId, p, p, p];
  T.auctions = `SELECT a.id, a.title, a.status, a.closes_at,
              (SELECT COUNT(*)::int FROM auction_items i WHERE i.org_id = a.org_id AND i.auction_id = a.id AND i.title ILIKE ? ${E}) AS item_hits
         FROM auctions a
        WHERE a.org_id = ? AND (a.title ILIKE ? ${E}
              OR EXISTS (SELECT 1 FROM auction_items i WHERE i.org_id = a.org_id AND i.auction_id = a.id AND i.title ILIKE ? ${E}))
        ORDER BY a.created_at DESC, a.id LIMIT ${L}`;
  A.auctions = [p, orgId, p, p];
  T.levels = `SELECT id, name, price, term FROM membership_levels
        WHERE org_id = ? AND name ILIKE ? ${E} ORDER BY position NULLS LAST, lower(name), id LIMIT ${L}`;
  A.levels = [orgId, p];
  T.tasks = `SELECT t.id, t.title, t.due, t.donor_id, d.name AS donor_name FROM tasks t
         LEFT JOIN donors d ON d.id = t.donor_id AND d.org_id = t.org_id
        WHERE t.org_id = ? AND COALESCE(t.done,0) = 0 AND t.voided_at IS NULL AND (d.id IS NULL OR (d.deleted_at IS NULL AND d.erased_at IS NULL)) AND t.title ILIKE ? ${E}
        ORDER BY t.due NULLS LAST, t.id LIMIT ${L}`;
  A.tasks = [orgId, p];
    // Saved reports and dashboards: the ones this person may open (shared, or
  // their own), the same rule the Reports rail reads.
  T.reports = `SELECT id, name FROM saved_reports WHERE org_id = ? AND (shared = true OR owner_id = ?) AND name ILIKE ? ${E}
        ORDER BY lower(name), id LIMIT ${L}`;
  A.reports = [orgId, userId, p];
  T.dashboards = `SELECT id, name FROM saved_dashboards WHERE org_id = ? AND (shared = true OR owner_id = ?) AND name ILIKE ? ${E}
        ORDER BY lower(name), id LIMIT ${L}`;
  A.dashboards = [orgId, userId, p];
  // REPORTS-5: an old system's report is a past report too, found by its
  // title, its file name or the system it came from.
  T.boardFiles = `SELECT id, title, file_name, period_label, kind, report_kind, source_system FROM stored_sheets
        WHERE org_id = ? AND kind IN ('board_report', 'old_report') AND removed_at IS NULL
          AND (title ILIKE ? ${E} OR file_name ILIKE ? ${E} OR source_system ILIKE ? ${E}
               OR regexp_replace(file_name, '[-_.]+', ' ', 'g') ILIKE ? ${E})
        ORDER BY created_at DESC, id LIMIT ${L}`;
  A.boardFiles = [orgId, p, p, p, p];
    // Documents by file name: a file kept on somebody's timeline, and a
  // grant's documents.
  T.files = `SELECT a.id, a.filename AS file_name, a.donor_id, d.name AS donor_name FROM interaction_attachments a
         JOIN donors d ON d.id = a.donor_id AND d.org_id = a.org_id AND d.deleted_at IS NULL AND d.erased_at IS NULL
        WHERE a.org_id = ? AND a.deleted_at IS NULL AND a.filename ILIKE ? ${E}
        ORDER BY a.created_at DESC, a.id LIMIT ${L}`;
  A.files = [orgId, p];
  T.grantFiles = `SELECT gd.id, gd.file_name, gd.grant_id, ${require("../shared/numbers/giftPerson").GRANT_TYPED("g")} AS funder FROM grant_documents gd
         JOIN grants g ON g.id = gd.grant_id AND g.org_id = gd.org_id
        WHERE gd.org_id = ? AND gd.file_name ILIKE ? ${E}
        ORDER BY gd.uploaded_at DESC NULLS LAST, gd.id LIMIT ${L}`;
  A.grantFiles = [orgId, p];

  // ── SEARCH-2 · the records that hang off a person ──────────────────────────
  // Gifts: by amount, by the day, by cheque number, or by who gave.
  {
    const checkNo = amt && amt.digits ? "yes" : null;
    // HONEST-11 item 5: the reference the confirmation gave the donor (G-…), the payment's Stripe id (pi_…), and a
    // bare number that is a receipt's number, each find their gift.
    // FIX-77 item 5: and a receipt's number as it is printed ("2026-01105"), exactly, voided or not: the number still
    // names the gift it was issued for. Read from this org's receipts only, like every kind here.
    const ref = read.ref || {};
    const wText = orOf([amtIs("g.amount"), dayText("g.date"), checkNo ? "g.check_number = ?" : null,
      checkNo || rcNo ? `EXISTS (SELECT 1 FROM ${BY_NUMBER} rc WHERE rc.gift_id = g.id)` : null,
      ref.gift ? "UPPER(LEFT(regexp_replace(g.id, '^g_', ''), 8)) = ?" : null,
      ref.stripe ? "g.stripe_payment_id = ?" : null,
      words ? `g.check_number ILIKE ? ${E}` : null, words ? PM.NAME_HOLDS("d.name") : null]);
    const w = { args: [...amtArgs, ...dayArgs, ...(checkNo ? [amt.digits, orgId, amt.digits] : rcNo ? [orgId, rcNo] : []), ...(ref.gift ? [ref.gift] : []),
      ...(ref.stripe ? [ref.stripe] : []), ...(words ? [p, ...nameP] : [])] };
    T.gifts = `SELECT g.id, g.amount, g.date, g.check_number, g.payment_method, g.donor_id, d.name AS donor_name${rcNo ? `,
              (SELECT ${RECEIPT_STATE("rs", "g")} FROM ${BY_NUMBER} rs WHERE rs.gift_id = g.id LIMIT 1) AS receipt_state` : ""}
         FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id AND d.deleted_at IS NULL AND ${NOT_ERASED("d")}
        WHERE g.org_id = ? AND ${wText}
        ORDER BY ${amtFirst("g.amount")}g.date DESC NULLS LAST, g.created_at DESC, g.id LIMIT ${L}`;
    A.gifts = [...(rcNo ? [orgId, rcNo] : []), orgId, ...w.args, ...amtExact];
  }
  // FIX-83 item 6: a receipt whose gift is not on a live person's record (a year-end statement names no gift; the
  // person is in the Trash; the gift was deleted) was found by nothing. Its own whole number finds it, and it says
  // which it is. Never for somebody erased, whoever's name the statement carries.
  if (rcNo) {
    T.receipts = `SELECT rc.id, rc.receipt_number, rc.type, rc.tax_year, rc.amount, ${require("../shared/numbers/orgTime").orgDayTextSql("rc.created_at", "rc.org_id")} AS day, rc.donor_id, d.name AS donor_name,
              (d.deleted_at IS NOT NULL) AS in_trash, ${RECEIPT_STATE("rc", "g")} AS state
         FROM ${BY_NUMBER} rc JOIN donors d ON d.id = rc.donor_id AND d.org_id = rc.org_id AND ${NOT_ERASED("d")}
         LEFT JOIN gifts g ON g.id = rc.gift_id AND g.org_id = rc.org_id
        WHERE (g.id IS NULL OR d.deleted_at IS NOT NULL)
          AND COALESCE(rc.void_reason, '') NOT ILIKE '%was erased%'
          AND NOT EXISTS (SELECT 1 FROM donors hd WHERE hd.org_id = rc.org_id AND hd.erased_at IS NOT NULL AND rc.snapshot -> 'memberIds' @> to_jsonb(ARRAY[hd.id]))
        ORDER BY rc.created_at DESC, rc.id LIMIT ${L}`;
    A.receipts = [orgId, rcNo];
  }
  // Monthly plans: by amount or by who gives.
  {
    const sub = read.ref && read.ref.stripe && read.ref.stripe.startsWith("sub_") ? read.ref.stripe : null;
    const wText = orOf([amtIs("r.amount"), sub ? "r.stripe_subscription_id = ?" : null, words ? PM.NAME_HOLDS("d.name") : null]);
    const w = { args: [...amtArgs, ...(sub ? [sub] : []), ...(words ? nameP : [])] };
    T.plans = `SELECT r.id, r.amount, r.interval, r.status, r.donor_id, d.name AS donor_name
         FROM recurring_subscriptions r JOIN donors d ON d.id = r.donor_id AND d.org_id = r.org_id AND d.deleted_at IS NULL AND d.erased_at IS NULL
        WHERE r.org_id = ? AND ${wText}
        ORDER BY ${amtFirst("r.amount")}(r.status = 'canceled'), r.created_at DESC, r.id LIMIT ${L}`;
    A.plans = [orgId, ...w.args, ...amtExact];
  }
  // Pledges: by amount, the day it is due, who promised it, or its note.
  {
    const notes = words && !read.personGifts ? "yes" : null;
    const wText = orOf([amtIs("pl.amount"), dayText("pl.due_date"), words ? PM.NAME_HOLDS("d.name") : null,
      notes ? `pl.notes ILIKE ? ${E}` : null]);
    const w = { args: [...amtArgs, ...dayArgs, ...(words ? nameP : []), ...(notes ? [p] : [])] };
    T.pledges = `SELECT pl.id, pl.amount, pl.due_date, pl.status, pl.donor_id, d.name AS donor_name
         FROM pledges pl JOIN donors d ON d.id = pl.donor_id AND d.org_id = pl.org_id AND d.deleted_at IS NULL AND d.erased_at IS NULL
        WHERE pl.org_id = ? AND ${wText}
        ORDER BY ${amtFirst("pl.amount")}pl.due_date DESC NULLS LAST, pl.id LIMIT ${L}`;
    A.pledges = [orgId, ...w.args, ...amtExact];
  }
  // Journeys: by name or description; archived ones are gone.
  T.journeys = `SELECT id, name, description, journey_enabled, jsonb_array_length(COALESCE(steps, '[]'::jsonb))::int AS step_count
       FROM cultivation_templates
      WHERE org_id = ? AND archived_at IS NULL AND (name ILIKE ? ${E} OR description ILIKE ? ${E})
      ORDER BY lower(name), id LIMIT ${L}`;
  A.journeys = [orgId, p, p];
  // Meetings: the one meetings query (calendar and logged), by its title,
  // note or place, or by the day it was on.
  {
    const m = meetingsSql(orgId);
    const wText = orOf([dayText("m.date"), words ? `(m.title ILIKE ? ${E} OR m.note ILIKE ? ${E} OR m.location ILIKE ? ${E})` : null]);
    const w = { args: [...dayArgs, ...(words ? [p, p, p] : [])] };
    T.meetings = `SELECT m.id, m.kind, m.title, m.note, m.date, m.location, m.donor_id, d.name AS donor_name
         FROM (${m.sql}) m JOIN donors d ON d.id = m.donor_id AND d.org_id = ? AND d.deleted_at IS NULL AND d.erased_at IS NULL
        WHERE ${wText}
        ORDER BY m.date DESC NULLS LAST, m.id LIMIT ${L}`;
    A.meetings = [...m.args, orgId, ...w.args];
  }
  // Emails: by subject, or by who sent it (the person for one they wrote, the
  // colleague for one we wrote). The sender's address is never stored, so a
  // person's own address finds the mail they sent.
  if (!amt && !day) {
    T.emails = `SELECT i.id, i.date, i.donor_id, d.name AS donor_name, i.logged_by_name,
              COALESCE(NULLIF(i.metadata->>'subject', ''), split_part(i.note, E'\\n', 1)) AS subject,
              i.metadata->>'direction' AS direction
         FROM interactions i JOIN donors d ON d.id = i.donor_id AND d.org_id = i.org_id AND d.deleted_at IS NULL AND d.erased_at IS NULL
        WHERE i.org_id = ? AND i.type = 'email'
          AND (COALESCE(NULLIF(i.metadata->>'subject', ''), split_part(i.note, E'\\n', 1)) ILIKE ? ${E}
               OR (COALESCE(i.metadata->>'direction', '') = 'outbound' AND i.logged_by_name ILIKE ? ${E})
               OR (COALESCE(i.metadata->>'direction', '') <> 'outbound' AND (${PM.NAME_HOLDS("d.name")} OR d.email ILIKE ? ${E})))
        ORDER BY i.date DESC NULLS LAST, i.created_at DESC, i.id LIMIT ${L}`;
    A.emails = [orgId, p, p, ...nameQ, p];
    // Notes: by their words.
    T.notes = `SELECT i.id, i.date, i.note, i.donor_id, d.name AS donor_name
         FROM interactions i JOIN donors d ON d.id = i.donor_id AND d.org_id = i.org_id AND d.deleted_at IS NULL AND d.erased_at IS NULL
        WHERE i.org_id = ? AND i.note ILIKE ? ${E}
          -- IMPORT-2: the words of every conversation, not only notes. Calls,
          -- letters, texts and event talk carry what was said, and an imported
          -- email's body is history nobody else searches. Meetings and synced
          -- mail keep their own kinds above.
          AND (i.type IN ('note', 'call', 'letter', 'text', 'event', 'ask', 'stewardship', 'visit', 'other')
               OR (i.type = 'email' AND i.metadata->>'source' = 'history-import'))
        ORDER BY i.date DESC NULLS LAST, i.created_at DESC, i.id LIMIT ${L}`;
    A.notes = [orgId, p];
  }
  // Imports: by the name or file name, or the day it went in (the org's day).
  {
    const tzDay = `TO_CHAR(im.committed_at AT TIME ZONE (SELECT COALESCE(NULLIF(oz.timezone, ''), 'America/New_York') FROM orgs oz WHERE oz.id = im.org_id), 'YYYY-MM-DD')`;
    const wText = orOf([dayText(tzDay), words ? `(im.name ILIKE ? ${E} OR im.source_filename ILIKE ? ${E})` : null]);
    const w = { args: [...dayArgs, ...(words ? [p, p] : [])] };
    T.imports = `SELECT im.id, im.name, im.source_filename, ${tzDay} AS day, im.rows_in, im.gifts_created, im.reversed_at
         FROM imports im WHERE im.org_id = ? AND COALESCE(im.shape, '') <> 'source' AND ${wText}
        ORDER BY im.committed_at DESC, im.id LIMIT ${L}`;
    A.imports = [orgId, ...w.args];
  }

  // The words-only kinds have nothing to say about an amount or a day.
  if (amt?.explicit || day || rcNo) {
    for (const k of ["households", "campaigns", "pages", "p2p", "grants", "auctions", "levels", "tasks",
      "reports", "dashboards", "boardFiles", "files", "grantFiles", "journeys"]) { delete T[k]; delete A[k]; }
  }

  // ACCESS-2: a portfolio user finds their people, and what hangs off them,
  // only. Every other kind reads the whole org, so it is left out; each kept
  // kind is read through visiblePeople (server/auth/portfolio.js) on the
  // column that names its person, before the LIMIT.
  if (vis.scoped) {
    const PERSON_COL = { people: "id", personGifts: "id", receipts: "donor_id", gifts: "donor_id", plans: "donor_id", pledges: "donor_id",
      meetings: "donor_id", emails: "donor_id", notes: "donor_id", files: "donor_id", tasks: "donor_id", households: "member_id" }, OWN = { households: vis.household("pv.id"), tasks: require("../server/auth/portfolio").taskIdSql(req.user, orgId, "pv.id") };
    for (const k of Object.keys(T)) {
      if (!PERSON_COL[k]) { delete T[k]; delete A[k]; continue; }
      const m = String(T[k]).match(/^([\s\S]*?)\s+LIMIT\s+(\d+)\s*$/);
      if (!m) { delete T[k]; delete A[k]; continue; }
      // FIX-232: a household and a task answer by their own rules (server/auth/portfolio.js householdSql, taskSql).
      const w = OWN[k] || { sql: `pv.${PERSON_COL[k]} IN (SELECT donors.id FROM donors WHERE donors.org_id = ?${vis.sql})`, args: [orgId, ...vis.args] };
      T[k] = `SELECT * FROM (${m[1]}) pv WHERE ${w.sql} LIMIT ${m[2]}`;
      A[k] = [...A[k], ...w.args];
    }
  }
  // HONEST-16 item 6: somebody in the Trash is not listed, and the answer says how many match, so a person who can't be
  // found is explained. Not for a portfolio user: the Trash is the whole org's.
  if (!vis.scoped && !want && T.people) {
    T.inTrash = `SELECT COUNT(*)::int AS n FROM donors WHERE org_id = ? AND ${IN_TRASH("donors")} AND ${PM.PERSON_MATCH_SQL}`;
    A.inTrash = [orgId, ...PM.personMatchSql(fp, orgId).args];
  }
  // One statement: each kind a json array of its rows.
  const keys = Object.keys(T).filter(k => !want || want.has(k));
  if (!keys.length) return res.json({ q, results: [], more: {} });
  const sql = "SELECT " + keys.map(k =>
    `(SELECT COALESCE(json_agg(t), '[]'::json) FROM (${T[k]}) t) AS "${k}"`).join(",\n");
  const [row] = await query(sql, keys.flatMap(k => A[k]));
  const more = {};
  const r = {};
  for (const k of KINDS) {
    const rows = (row && row[k]) || [];
    // POLISH-15 item 1: every person whose name holds each word typed as a
    // whole word (everyone with that surname) is sent, up to WHOLE_WORD_MAX,
    // so "Ravensmere" lists every Ravensmere; the rest keep the usual cut.
    const keep = k === "people" ? Math.max(L - 1, Math.min(WHOLE_WORD_MAX, rows.filter(d => d.name_rank <= PM.WHOLE_WORD_TIER).length)) : L - 1;
    if (rows.length > keep) more[k] = true;
    r[k] = rows.slice(0, keep);
  }

  // FIX-101: nobody by the name as typed, so it is read again more loosely. The same limits: this org, nobody in the
  // Trash or erased, and a portfolio user's own people. "Margret gift" reads the name the same way.
  const closeKind = read.personGifts ? "personGifts" : "people";
  if (req.query.close === "1" && words && !read.ref && (!want || want.has(closeKind)) && !r.people.length && !r.personGifts.length) {
    const near = await closePeople(query, { orgId, typed: read.personGifts || q, vis, limit: L - 1 });
    r[closeKind] = near.rows;
    if (near.more) more[closeKind] = true;
  }

  const isOrg = k => k === "organisation" || k === "organization";
  const day10 = v => v ? String(v).slice(0, 10) : null;
  const results = [];
  for (const d of r.personGifts) {
    results.push({ kind: "personGifts", id: d.id, title: d.name, organization: isOrg(d.kind), personKind: d.kind || null,
      totalGiving: Number(d.total_giving) || 0, inFile: inFile(d), ...(d.match_reason === "close" ? { why: PM.matchReasonWords("close"), close: true } : {}) });
  }
  for (const d of r.people) {
    results.push({ kind: "person", id: d.id, title: d.name, email: d.email || "", phone: d.phone || "",
      contactName: d.contact_name || "", organization: isOrg(d.kind), personKind: d.kind || null, inFile: inFile(d),
      // RULES-1 (Jarvis, Nov 23: a $0 person "labelled Donor"): the roles a person is SHOWN with are the
      // giving rule's (isDonor.js typesOnRead), never the stored roles; the chip reads these.
      person_types: require("../shared/numbers/isDonor").typesOnRead(d), totalGiving: Number(d.total_giving) || 0,
      // WALKB-1: why this person matched, in words ("household: The Marlowe Hart household").
      why: PM.matchReasonWords(d.match_reason),
      // POLISH-15 item 1: a whole-word name match (the top bar shows all of them).
      wholeName: d.name_rank <= PM.WHOLE_WORD_TIER, ...(d.match_reason === "close" ? { close: true } : {}) });
  }
  for (const h of r.households) {
    results.push({ kind: "household", id: h.id, title: h.name, members: h.members || 0,
      openDonorId: h.primary_donor_id || h.member_id || null });
  }
  for (const c of r.campaigns) {
    // A campaign with a goal lives in Fundraising; an email campaign with no
    // goal lives in Communications.
    results.push({ kind: "campaign", id: c.id, title: c.name, type: c.type || null, status: c.status || null,
      fundraising: Number(c.goal_amount) > 0 });
  }
  for (const e of r.events) results.push({ kind: "event", id: e.id, title: e.name, date: day10(e.date), location: e.location || "" });
  for (const g of r.pages) results.push({ kind: "page", id: g.id, title: g.title || g.slug, slug: g.slug || "", status: g.status || null, page_kind: g.page_kind || "give" });
  for (const f of r.p2p) results.push({ kind: "p2p", id: f.id, title: f.name, pageTitle: f.page_title || "", status: f.status || null });
  for (const g of r.grants) results.push({ kind: "grant", id: g.id, title: g.funder, program: g.program || "", amount: Number(g.amount) || 0, status: g.status || null });
  for (const a of r.auctions) results.push({ kind: "auction", id: a.id, title: a.title, status: a.status || null, itemHits: a.item_hits || 0 });
  for (const l of r.levels) results.push({ kind: "level", id: l.id, title: l.name, price: Number(l.price) || 0, term: l.term || "" });
  for (const t of r.tasks) results.push({ kind: "task", id: t.id, title: t.title, due: t.due || null, donorId: t.donor_id || null, donorName: t.donor_name || "" });
  for (const s of r.reports) results.push({ kind: "report", id: s.id, title: s.name });
  for (const s of r.dashboards) results.push({ kind: "dashboard", id: s.id, title: s.name });
  const OR = require("../server/reports/oldReports");
  for (const s of r.boardFiles) results.push({ kind: "boardFile", id: s.id, title: s.title || s.file_name, fileName: s.file_name || "", period: s.period_label || "",
    kindLabel: s.kind === "old_report" ? `Past report · ${(OR.KINDS[s.report_kind] || OR.KINDS.other).label}` : "Past board report",
    system: s.source_system ? ((OR.SYSTEMS[s.source_system] || {}).label || null) : null });
  for (const f of r.files) results.push({ kind: "document", id: f.id, title: f.file_name, donorId: f.donor_id, donorName: f.donor_name || "" });
  for (const f of r.grantFiles) results.push({ kind: "grantDocument", id: f.id, title: f.file_name, grantId: f.grant_id, funder: f.funder || "" });
  const { displayDate } = await import("../shared/displayDate.js");
  for (const x of r.receipts) results.push({ kind: "receipt", id: x.id, title: `${x.type === "gift" ? "Receipt" : "Statement"} ${x.receipt_number} · ${x.donor_name}`,
    sub: receiptSub(x, displayDate(day10(x.day))), number: x.receipt_number, statement: x.type !== "gift", taxYear: x.tax_year || null,
    amount: storedCentsOr0(x.amount) / 100, date: day10(x.day), state: x.state || "", inTrash: !!x.in_trash, donorId: x.donor_id });
  for (const g of r.gifts) results.push({ kind: "gift", id: g.id, title: g.donor_name, amount: Number(g.amount) || 0, date: day10(g.date),
    // SWEEP-2: "Needs you" is recordGift's word for no method given; a search result says nothing then
    // FIX-77: a gift found by its receipt's number carries that number, which is the one typed
    checkNumber: g.check_number || "", receiptNumber: rcNo || "", receipt: rcNo ? `receipt ${rcNo}${g.receipt_state ? `, ${g.receipt_state}` : ""}` : "", receiptState: g.receipt_state || "", method: g.payment_method && g.payment_method !== "Needs you" ? g.payment_method : "", donorId: g.donor_id });
  for (const s of r.plans) results.push({ kind: "plan", id: s.id, title: s.donor_name, amount: Number(s.amount) || 0,
    interval: s.interval || "month", status: s.status || null, donorId: s.donor_id });
  for (const s of r.pledges) results.push({ kind: "pledge", id: s.id, title: s.donor_name, amount: Number(s.amount) || 0,
    due: day10(s.due_date), status: s.status || null, donorId: s.donor_id });
  for (const j of r.journeys) results.push({ kind: "journey", id: j.id, title: j.name, steps: j.step_count || 0, on: !!j.journey_enabled });
  for (const m of r.meetings) results.push({ kind: "meeting", id: m.id, title: m.title || firstLine(m.note) || "Meeting", date: day10(m.date),
    logged: m.kind === "logged", location: m.location || "", donorId: m.donor_id, donorName: m.donor_name || "" });
  for (const e of r.emails) results.push({ kind: "email", id: e.id, title: firstLine(e.subject) || "Email", date: day10(e.date),
    from: e.direction === "outbound" ? (e.logged_by_name || "") : e.donor_name, donorId: e.donor_id, donorName: e.donor_name || "" });
  for (const n of r.notes) results.push({ kind: "note", id: n.id, title: snippet(n.note, q), date: day10(n.date), donorId: n.donor_id, donorName: n.donor_name || "" });
  for (const i of r.imports) results.push({ kind: "import", id: i.id, title: i.source_filename || i.name, name: i.name || "", date: i.day || null,
    rows: i.rows_in || 0, gifts: i.gifts_created || 0, undone: !!i.reversed_at });
  res.json({ q, results, more, ...(results.length ? {} : partOfReceipt(q) ? { partOfReceipt: true, hint: PART_HINT } : partOfReference(q) ? { hint: REF_HINT } : {}), inTrash: row && row.inTrash && row.inTrash[0] ? Number(row.inTrash[0].n) || 0 : 0 });
}));
}

function firstLine(s) {
  return String(s || "").split("\n")[0].trim().slice(0, 140);
}

// The words around the match, so a note found by its middle shows its middle.
function snippet(text, q) {
  const s = String(text || "").replace(/\s+/g, " ").trim();
  const at = s.toLowerCase().indexOf(String(q).toLowerCase());
  if (at < 50 || s.length <= 120) return s.slice(0, 120);
  return "…" + s.slice(at - 40, at + 80);
}

module.exports = { routers, mount, likePattern, KINDS };
