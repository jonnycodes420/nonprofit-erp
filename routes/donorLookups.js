// routes/donorLookups.js · SCALE-2 part 1. THE SHELL STOPS HOLDING EVERY DONOR.
//
// The app shell used to load GET /donors/summaries (every person in the org,
// 24 MB at 25,000 donors) on every sign-in, so that a picker, a count or a
// name lookup could read it from memory. These are those reads, asked of the
// database instead:
//
//   GET /donors/pick?q=&match=&limit=&status=   a few people for a picker
//   GET /donors/pick?exact=<name>&limit=        people whose name is exactly that
//   GET /donors/lookup?ids=a,b,c                 these people, by id
//   GET /donors/counts                           how many, and how many lapsed
//   GET /donors/birthdays-near                   birthdays from yesterday to a week out
//
// THE SAME ROWS AS THE LIST THEY REPLACE. Every read here is over exactly the
// set /donors/summaries returned (this org, not deleted, every kind of person,
// archived included), in exactly its order (total_giving DESC, id), with its
// columns, so a picker's first match and a count are what they were when the
// browser worked them out from the whole list.
//
// Declared ahead of crm.js's /donors/:id (Express order). GETs only; they
// write nothing. A volunteer coordinator never reaches /donors/* (auth.js).
"use strict";
const express = require("express");
const DTAGS = require("../server/donors/donorTags");
const { orgToday, addDays } = require("../shared/numbers/orgTime");

const routers = { r0: express.Router() };

// The columns /donors/summaries carries, so adaptDonor reads these rows the same.
const COLS = `id, name, email, phone, stage, status, total_giving, last_gift_date,
  last_gift_amount, gift_count, assigned_to, assigned_to_name,
  pending_assignee_invite_id, pending_assignee_name,
  city, state, zip, country, address, kind, contact_name,
  latitude, longitude, geocode_status,
  tags, wealth_score, capacity_tier, planned_giving,
  employer, stripe_subscription_status,
  deceased, do_not_contact, do_not_solicit, do_not_mail, do_not_email,
  imported_sustainer, imported_sustainer_amount, imported_sustainer_last_gift,
  birth_month, birth_day, birth_year`;
const SET = "org_id = ? AND deleted_at IS NULL";
const ORDER = "ORDER BY total_giving DESC, id";
const shape = d => ({ ...d, tags: DTAGS.visibleTags(d.tags) });
const clampLimit = (v, dflt, max) => Math.min(Math.max(parseInt(v, 10) || dflt, 1), max);

function mount(ctx) {
const { query, requireAuth, wrap } = ctx;
const app = routers.r0;

// A picker's people. `match` says what the typed text is matched against,
// because the pickers it replaces did not all agree:
//   concat  name and email run together (the Donors list's own search)
//   either  the name, or the email
//   name    the name only
// Matching is a plain lower-cased substring, never a pattern: % and _ are
// letters here, as they were in the browser.
app.get("/donors/pick", requireAuth, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const limit = clampLimit(req.query.limit, 20, 2000);
  // FLOWS-12 item 5: an erased person is offered by no picker (shared/numbers/pickable.js).
  const where = [SET, require("../shared/numbers/pickable").PICKABLE("")]; const args = [orgId];
  let personOrder = null;   // FLOWS-7: match=person orders names first
  const vis = require("../server/auth/portfolio").visibleSql(req);   // ACCESS-2: their people only
  if (vis.scoped) { where.push(vis.sql.replace(/^ AND /, "")); args.push(...vis.args); }
  const exact = req.query.exact != null ? String(req.query.exact).trim().toLowerCase() : null;
  const q = String(req.query.q || "").trim().toLowerCase();
  if (exact != null) {
    if (!exact) return res.json([]);
    // trimStored=1: the stored name's own surrounding spaces don't count either.
    where.push(req.query.trimStored === "1" ? "LOWER(BTRIM(COALESCE(name,''))) = ?" : "LOWER(COALESCE(name,'')) = ?");
    args.push(exact);
  } else if (q) {
    const m = req.query.match;
    // FLOWS-8 (W-1112-Volunteers-20): "person" is the Donors list's own search
    // (server/donors/personMatch.js): everyone on file, donors, contacts and
    // volunteers alike, by name, email, phone, household or linked
    // organization, accents and case aside.
    // FLOWS-7 (W-1112-Volunteers-03X): names first, and each row says whether
    // it is archived, so Record a gift's From box labels one (never hides it).
    const NAMED = require("../server/donors/personMatch");   // FIX-87: "OBrien" finds "O'Brien" in a picker too
    if (m === "person") {
      const PM = require("../server/donors/personMatch");
      const pat = PM.foldedPattern(req.query.q), pm = PM.personMatchSql(pat, req.user.orgId, vis);
      where.push(pm.sql); args.push(...pm.args);
      personOrder = { sql: `ORDER BY (${PM.FOLD("donors.name")} LIKE ? ESCAPE '\\') DESC, total_giving DESC, id`, args: [pat] };
    } else if (m === "name") { where.push(NAMED.NAME_HOLDS("name")); args.push(...NAMED.nameHoldsArgs(q)); }
    else { where.push(`(${NAMED.NAME_HOLDS("name")} OR strpos(LOWER(COALESCE(email,'')), ?) > 0)`); args.push(...NAMED.nameHoldsArgs(q), q); }
  }
  if (req.query.status) { where.push("status = ?"); args.push(String(req.query.status)); }
  if (req.query.withEmail === "1") where.push("COALESCE(email,'') <> ''");
  if (req.query.named === "1") where.push("COALESCE(name,'') <> ''");
  if (req.query.kind) { where.push("kind = ?"); args.push(String(req.query.kind)); }
  // POLISH-9 (W-1107-Fundraising-17): gave=0 is people who have never given.
  // Highest giving first put a never-giver after every giver with a like name,
  // past the picker's limit; the Preview as finder asks for them on their own.
  if (req.query.gave === "0") where.push("COALESCE(total_giving, 0) <= 0");
  const rows = personOrder
    ? await query(`SELECT ${COLS}, (archived_at IS NOT NULL) AS archived FROM donors WHERE ${where.join(" AND ")} ${personOrder.sql} LIMIT ?`, [...args, ...personOrder.args, limit])
    : await query(`SELECT ${COLS} FROM donors WHERE ${where.join(" AND ")} ${ORDER} LIMIT ?`, [...args, limit]);
  res.json(rows.map(shape));
}));

// These people, by id: a rail, a deep link, a list of transactions.
app.get("/donors/lookup", requireAuth, wrap(async (req, res) => {
  const ids = [...new Set(String(req.query.ids || "").split(",").map(s => s.trim()).filter(Boolean))].slice(0, 500);
  if (!ids.length) return res.json([]);
  const vis = require("../server/auth/portfolio").visibleSql(req);   // ACCESS-2: their people only
  const rows = await query(`SELECT ${COLS} FROM donors WHERE ${SET} AND id = ANY(?)${vis.sql} ${ORDER}`, [req.user.orgId, ids, ...vis.args]);
  res.json(rows.map(shape));
}));

// How many people, and the lapse counts the screens show. FIX-49: one rule
// (lapseRule.js, through donorStatus.js's tags), on the org's calendar:
//   lapsed        gave before, no gift in the last 12 months (it read a
//                 status nothing wrote, so it was always 0)
//   lapsing       last gift 9 to 12 months ago
//   reengage      the Re-engage tab's badge: the lapsed who may be asked
//                 (shared/numbers/lapse.js reengageSql, POLISH-4: the list's
//                 own rule; the stored stage is not read).
// SPEED-3: the answer is the org's, not the person's, and it is kept in the
// per-org store (orgSummary.js): served until any write to the org's rows, or
// the org's day turning, and the nightly check compares it with a fresh one.
// Under the nightly load test it was a whole-org pass on every Donors and Home
// visit (1.6 s at p95).
// SPEED-5: it names the tables it reads (peopleCounts.READS), so a logged call or a task no longer throws it away, and
// it is never served out of date: the read after a gift works it out (stale: false).
app.get("/donors/counts", requireAuth, require("../server/orgs/orgSummary").cached("people-counts", { perUser: false, reads: require("../server/donors/peopleCounts").READS, stale: false }), wrap(async (req, res) => {
  // COUNTS-1: one narrow pass (server/donors/peopleCounts.js), same rules.
  // ACCESS-2: a portfolio user's counts are their people's (orgSummary.cached passes them by).
  res.json(await require("../server/donors/peopleCounts").peopleCounts(req.user.orgId, require("../server/auth/portfolio").visibleSql(req)));
}));

// FLOWS-19 item 5 (W-1118-Donors-T6): why Re-engage's count moved since the last day Steward kept
// its list (server/donors/reengageChange.js). A GET: it reads the kept lists, never writes one.
app.get("/donors/reengage-change", requireAuth, require("../server/orgs/orgSummary").cached("reengage-change", { perUser: false }), wrap(async (req, res) => {
  res.json(await require("../server/donors/reengageChange").change(req.user.orgId, { visible: require("../server/auth/portfolio").visibleSql(req) }));
}));
// The day's list, kept once per org-day by the hourly job.
require("../server/jobs/jobQueue").define("reengageSnapshot", { everyMs: 60 * 60 * 1000, firstMs: 7 * 60 * 1000, run: () => require("../server/donors/reengageChange").snapshotAll() });

// Birthdays from yesterday to seven days out, on the org's calendar. A wider
// window than Home shows, on purpose: the browser decides which of these fall
// this week (shared/birthday.js, Feb 29 on Feb 28 in a common year), from the
// org's today it already holds, so the two can never disagree about a day.
app.get("/donors/birthdays-near", requireAuth, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const [org] = await query("SELECT timezone FROM orgs WHERE id = ?", [orgId]);
  const today = orgToday(org || {});
  const pairs = new Set();
  for (let n = -1; n <= 7; n++) {
    const [, m, d] = addDays(today, n).split("-").map(Number);
    pairs.add(`${m}-${d}`);
    if (m === 2 && d === 28) pairs.add("2-29");
  }
  const md = [...pairs].map(p => p.split("-").map(Number));
  const vis = require("../server/auth/portfolio").visibleSql(req);   // ACCESS-2B: their people only
  const rows = await query(`SELECT ${COLS} FROM donors WHERE ${SET} AND erased_at IS NULL AND deceased IS NOT TRUE
      AND (birth_month, birth_day) IN (SELECT * FROM unnest(?::int[], ?::int[]))${vis.sql} ${ORDER}`,
    [orgId, md.map(x => x[0]), md.map(x => x[1]), ...vis.args]);
  res.json(rows.map(shape));
}));
}

module.exports = { routers, mount };
