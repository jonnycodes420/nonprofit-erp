// groups.js · PARITY-1 Part D. A GROUP IS A LIST WITH A NAME.
//
// Two kinds, one store (the audiences table, BUILD-97):
//   dynamic  a rule: the donor list filters (GET /donors query params), AND-ed,
//            evaluated live through buildDonorFilter below. Nothing about who
//            is in it is stored, so a gift that moves somebody across a rule
//            moves them in or out of the group the moment it is recorded.
//   static   people added and removed by hand, rows in group_members.
//
// buildDonorFilter is the donor list's own filter, moved here from
// routes/crm.js so it can be called with a plain params object: the list, the
// export and every dynamic Group run the same code. A list and a group built
// on the same rule cannot disagree.
const { query, querySetwise } = require("../../db");
const DS = require("../donors/donorStatus");
const orgTime = require("../../shared/numbers/orgTime");   // CLOCK-1: "has passed" is the org's today
const { newId } = require("../shared/newId");

let _pt = null;
async function personTypeMod() { return _pt || (_pt = await import("../../shared/personType.js")); }
let _ps = null;
async function proposalShapeMod() { return _ps || (_ps = await import("../../shared/proposalShape.js")); }

const PEOPLE_ROLES = ["donor", "volunteer", "staff_board"];
const { IS_DONOR } = require("../../shared/numbers/isDonor");   // FLOWS-18: who is a donor, one rule
// WIRE-1 · THE ONE LIST OF RECURRING STATES THAT COUNT AS RUNNING. A plan in
// any of these is still giving: the Group rules (monthly, recurring) and the
// journey audience "gives on a recurring plan" (routes/crm.js) read this, so
// a Group and a journey can never disagree about who is a recurring donor.
const ACTIVE_RECURRING_STATUSES = ["active", "past_due", "recovering", "recovered"];
const RECURRING_IN = ACTIVE_RECURRING_STATUSES.map(s => `'${s}'`).join(",");
// WIRE-1 · a membership status a rule may name. `current` is active or in its
// grace period, the way the membership screens count a member.
const MEMBER_STATUSES = { current: ["active", "grace"], active: ["active"], grace: ["grace"], lapsed: ["lapsed"], any: null };
// Rules that are a yes or an id: "1" or "any" means any of them, otherwise
// the value is the id of one record, matched inside this org only.
const ANY_IDS = ["attendedEvent", "registeredEvent", "gavePage", "auctionBidder", "inJourney"];

const DONOR_SORTS = {
  total_giving:   `${require("../../shared/numbers/lifetime").LIFETIME("donors")} DESC`,   // TRUTH-3: the amount the row shows
  name:           "lower(name) ASC",
  last_gift_date: "last_gift_date DESC NULLS LAST",
  created_at:     "created_at DESC",
  // ENGAGE-1 — closest first, by the stored score (donor_scores).
  engagement:     "engagement_score DESC NULLS LAST, lower(name) ASC",
  generosity:     "generosity_score DESC NULLS LAST, lower(name) ASC",
};
// ENGAGE-1 — the two scores ride along on every list row, read from the one
// stored compute, so the column and the sort are the same numbers the profile shows.
const DONOR_SCORE_COLS = `,
  (SELECT s.engagement FROM donor_scores s WHERE s.org_id = donors.org_id AND s.donor_id = donors.id) AS engagement_score,
  (SELECT s.generosity FROM donor_scores s WHERE s.org_id = donors.org_id AND s.donor_id = donors.id) AS generosity_score,
  (SELECT s.band FROM donor_scores s WHERE s.org_id = donors.org_id AND s.donor_id = donors.id) AS engagement_band,
  (SELECT s.parts -> 'generosity' FROM donor_scores s WHERE s.org_id = donors.org_id AND s.donor_id = donors.id) AS generosity_parts`;   // LIST-6: the hover's reasons (shared/givingStrength.js)

// FIX-22 · `opts.roomRanks` is [[donorId, rank], ...] from prospect.roomToGive,
// handed in by a route that has already checked the major gifts permission.
// It never comes from the query string: the order would show the word.
async function buildDonorFilter(orgId, q = {}, opts = {}) {
  const PT = await personTypeMod();
  // TRUTH-2: an erased person (TRUST-2, personData.js) is on no list and in
  // no count: not Everyone, not a group, not a roster. Their gifts stay in
  // every money total, as anonymous gifts (people-and-records.md).
  // INTEGRITY-1: the Directory is Everyone (shared/numbers/everyone.js);
  // THREAD-3: an archived person is off the lists (the Donors list, a Group's
  // members) and still counts wherever money is counted.
  const EV = require("../../shared/numbers/everyone").EVERYONE("donors");
  const where = ["org_id = ?", opts.hideArchived ? EV : "deleted_at IS NULL AND erased_at IS NULL"];
  const params = [orgId];
  // ACCESS-2: a portfolio user's list is their people (server/auth/portfolio.js
  // visibleSql, passed in by the route). Everyone else gets "" and no args.
  if (opts.visible && opts.visible.sql) { where.push(opts.visible.sql.replace(/^ AND /, "")); params.push(...opts.visible.args); }
  const today = await DS.todayFor(orgId);
  const cl = DS.closenessSql(today);
  const { search, stage, status, assignedTo, designation, household, role } = q;
  // FIX-1 D — DONORS SHOWS DONORS. The Directory asks for role=donor; search
  // and every older caller leave it off and still see everyone. An unknown
  // role is refused (400 at the route) rather than quietly ignored, because an
  // ignored filter is a list that says "donors" and holds everybody.
  if (role !== undefined && role !== "") {
    // IMPORT-6: the Directory's Contacts view is everyone who is not a donor
    // (the same predicate, inverted, so contacts are never counted as donors)
    // FLOWS-18: a donor is the one rule (shared/numbers/isDonor.js): marked Donor, or has given.
    if (String(role) === "contact") where.push(`NOT ${IS_DONOR("")}`);
    else if (!PEOPLE_ROLES.includes(String(role))) return { badRole: true };
    else where.push(String(role) === "donor" ? IS_DONOR("") : PT.typeSql(String(role)));
  }
  if (search && String(search).trim()) {
    // WIRE-1: a phone number and an organisation's contact person find the
    // record too, the same as the name and the email.
    const digits = String(search).replace(/\D/g, "");
    const phone = digits.length >= 4
      ? " OR regexp_replace(COALESCE(phone,''), '\\D', '', 'g') LIKE ? OR regexp_replace(COALESCE(mobile,''), '\\D', '', 'g') LIKE ?" : "";
    // LIST-2: the one person rule (server/donors/personMatch.js): household and
    // linked organization names too, case and accents folded.
    const pm = require("../donors/personMatch").personMatchSql(require("../donors/personMatch").foldedPattern(search), orgId, opts.visible);
    where.push(`(${pm.sql}${phone})`);
    params.push(...pm.args);
    if (phone) params.push("%" + digits + "%", "%" + digits + "%");
  }
  if (stage)      { where.push("stage = ?");       params.push(String(stage)); }
  // FIX-49 decision 7: a giving level asked as a status (status=mid, the
  // Board's majors) is the one level rule, not the old stored column.
  const levelAsStatus = status && DS.LEVELS[String(status)] ? String(status) : null;
  if (status && !levelAsStatus) { where.push("status = ?"); params.push(String(status)); }
  // FLOWS-14 (W-1115-Donors-06X): the Owner filter's "Unassigned" is the portfolio strip's row.
  if (String(assignedTo || "") === "none") where.push("assigned_to IS NULL AND pending_assignee_invite_id IS NULL");
  else if (assignedTo) { where.push("assigned_to = ?"); params.push(String(assignedTo)); }
  // Designation filter (BUILD-14) — planned-giving / estate segments are
  // first-class and filterable everywhere the donor list is. EXISTS keeps it
  // a single query; donors.id is safe (both callers use unaliased FROM donors).
  if (designation) {
    where.push("EXISTS (SELECT 1 FROM donor_designations dd WHERE dd.donor_id = donors.id AND dd.kind = ?)");
    params.push(String(designation));
  }
  // Household filter: `household=<id>` scopes to one household's members;
  // `household=any` / `household=none` filter by membership presence.
  // FIX-232: for a portfolio user, a household that isn't theirs is no household (server/auth/portfolio.js).
  if (household) {
    const hh = opts.visible && opts.visible.household ? opts.visible.household("donors.household_id") : { sql: "household_id IS NOT NULL", args: [] };
    const one = household !== "none" && household !== "any";
    where.push(`${household === "none" ? "NOT " : ""}(${hh.sql})${one ? " AND household_id = ?" : ""}`);
    params.push(...hh.args, ...(one ? [String(household)] : []));
  }
  const statusTags = [q.level, levelAsStatus, q.lifecycle, q.retained === "1" ? "retained" : null, q.lapsing === "1" ? "lapsing" : null].filter(Boolean).map(String);
  if (statusTags.length) {
    const cuts = await DS.cutsFor(orgId);
    for (const t of statusTags) {
      const c = DS.tagCondition(t, orgId, today, cuts);
      if (!c) return { badStatus: true };
      where.push(c.sql); params.push(...c.args);
    }
  }
  // LIST-6: notes, About or tags contain the words (server/donors/textMatch.js).
  if (q.text !== undefined && String(q.text).trim()) {
    const t = require("../donors/textMatch").textCond(q.text);
    where.push(t.sql); params.push(...t.args);
  }
  if (q.closeness) {
    const c = DS.closenessCondition(String(q.closeness), today);
    if (!c) return { badStatus: true };
    where.push(c.sql); params.push(...c.args);
  }
  // TRUTH-4: "given" is a counted gift (giftCount.js: hard credit above $0), the starters' rule too.
  if (q.given === "never") where.push(`NOT EXISTS (SELECT 1 FROM gifts gv WHERE gv.org_id = donors.org_id AND gv.donor_id = donors.id AND ${require("../../shared/numbers/giftCount").COUNTED("gv")})`);
  else if (q.given === "ever") where.push(`EXISTS (SELECT 1 FROM gifts gv WHERE gv.org_id = donors.org_id AND gv.donor_id = donors.id AND ${require("../../shared/numbers/giftCount").COUNTED("gv")})`);
  // ── PARITY-3 Part 3 · THE VOLUNTEER FILTERS ──────────────────────────────
  // The Volunteers screen's filters are rules here, so the screen, its export
  // and a Group saved from it are the same rows. Each is an EXISTS or a sum
  // over the volunteer tables, org-scoped, and refused (badStatus) when its
  // value is not one Steward understands, never quietly ignored.
  const D = /^\d{4}-\d{2}-\d{2}$/;
  const dateOr = (v, dflt) => (v && D.test(String(v)) ? String(v) : dflt);
  if (q.volunteer === "1") {
    where.push(volunteerSql("donors"));
  }
  // VOL-3 item 1: Active, Paused or Former (no record is Active).
  if (q.volStatus) {
    const VST = require("../../shared/numbers/volunteerStatus");
    if (!VST.STATUSES.includes(String(q.volStatus))) return { badStatus: true };
    where.push(`${VST.STATUS_SQL("donors")} = ?`);
    params.push(String(q.volStatus));
  }
  if (q.volActive === "1") {
    // ACTIVE: a logged hour in the last twelve months, or a place on a shift
    // still to come. The Volunteers screen's first count is this rule.
    const yearAgo = new Date(Date.UTC(+today.slice(0, 4) - 1, +today.slice(5, 7) - 1, +today.slice(8, 10))).toISOString().slice(0, 10);
    where.push(`(EXISTS (SELECT 1 FROM volunteer_shifts vx WHERE vx.org_id = donors.org_id AND vx.person_id = donors.id AND vx.date > ? AND ${require("../../shared/numbers/served").SERVED("vx", today)})
             OR EXISTS (SELECT 1 FROM volunteer_signups sx JOIN volunteer_slots lx ON lx.id = sx.slot_id AND lx.cancelled_at IS NULL
                         WHERE sx.org_id = donors.org_id AND sx.person_id = donors.id AND sx.status = 'confirmed' AND lx.date >= ?))`);
    params.push(yearAgo, today);
  }
  if (q.volOpp) {
    where.push(`(EXISTS (SELECT 1 FROM volunteer_shifts vx WHERE vx.org_id = donors.org_id AND vx.person_id = donors.id AND vx.opportunity_id = ?)
             OR EXISTS (SELECT 1 FROM volunteer_signups sx JOIN volunteer_slots lx ON lx.id = sx.slot_id
                         WHERE sx.org_id = donors.org_id AND sx.person_id = donors.id AND lx.opportunity_id = ? AND sx.status <> 'cancelled'))`);
    params.push(String(q.volOpp), String(q.volOpp));
  }
  if (q.volShiftFrom || q.volShiftTo) {
    // FLOWS-3 (W-1108-Volunteers-26X): a shift they served and had logged by
    // hand is a shift too. "On a shift Nov 8 to Nov 8" found nobody beside 3
    // hours logged on Nov 8, because only sign-ups were read.
    const d1 = dateOr(q.volShiftFrom, "1900-01-01"), d2 = dateOr(q.volShiftTo, "2999-12-31");
    where.push(`(EXISTS (SELECT 1 FROM volunteer_signups sx JOIN volunteer_slots lx ON lx.id = sx.slot_id AND lx.cancelled_at IS NULL
                         WHERE sx.org_id = donors.org_id AND sx.person_id = donors.id AND sx.status IN ('confirmed','completed')
                           AND lx.date >= ? AND lx.date <= ?)
                 OR EXISTS (SELECT 1 FROM volunteer_shifts vs WHERE vs.org_id = donors.org_id AND vs.person_id = donors.id AND vs.date >= ? AND vs.date <= ?))`);
    params.push(d1, d2, d1, d2);
  }
  if (q.volHoursMin !== undefined || q.volHoursMax !== undefined) {
    const sum = `(SELECT COALESCE(SUM(vx.hours), 0) FROM volunteer_shifts vx WHERE vx.org_id = donors.org_id AND vx.person_id = donors.id
                   AND vx.date >= ? AND vx.date <= ? AND ${require("../../shared/numbers/served").SERVED_LIVE("vx", "donors.org_id")})`;
    const range = [dateOr(q.volHoursFrom, "1900-01-01"), dateOr(q.volHoursTo, "2999-12-31")];
    if (q.volHoursMin !== undefined) { const n = Number(q.volHoursMin); if (!Number.isFinite(n)) return { badStatus: true }; where.push(`${sum} >= ?`); params.push(...range, n); }
    if (q.volHoursMax !== undefined) { const n = Number(q.volHoursMax); if (!Number.isFinite(n)) return { badStatus: true }; where.push(`${sum} < ?`); params.push(...range, n); }
  }
  if (q.gaveFrom || q.gaveTo) {
    where.push(`EXISTS (SELECT 1 FROM gifts gv WHERE gv.org_id = donors.org_id AND gv.donor_id = donors.id AND ${require("../../shared/numbers/money").GIFT("gv")} AND LEFT(gv.date,10) >= ? AND LEFT(gv.date,10) <= ?)`);
    params.push(dateOr(q.gaveFrom, "1900-01-01"), dateOr(q.gaveTo, "2999-12-31"));
  }
  // FIX-44: a first gift EVER on or after a day ("gave for the first time this
  // month"). "New" is first gift in the last 12 months, so "new and gave this
  // month" also took people whose first gift was in May.
  if (q.firstGiftFrom) {
    // NUMBERS-4: the first gift is the one rule (shared/numbers/firstGift.js):
    // the old system's first gift counts, a credit row does not.
    where.push(`${require("../../shared/numbers/firstGift").FIRST_DATE("donors")} >= ?`);
    params.push(dateOr(q.firstGiftFrom, "2999-12-31"));
  }
  // PARITY-4 Part 3 · SHOW ME. Five rules so a plain question ("donors who
  // gave last year but not this year", "monthly donors in Lexington",
  // "everyone who gave over $1,000 to the gala") is a list here and not a
  // guess: the Donors list, its export, a Group and Show me all run them.
  if (q.notGaveFrom || q.notGaveTo) {
    where.push(`NOT EXISTS (SELECT 1 FROM gifts gn WHERE gn.org_id = donors.org_id AND gn.donor_id = donors.id AND ${require("../../shared/numbers/money").GIFT("gn")} AND LEFT(gn.date,10) >= ? AND LEFT(gn.date,10) <= ?)`);
    params.push(dateOr(q.notGaveFrom, "1900-01-01"), dateOr(q.notGaveTo, "2999-12-31"));
  }
  if (q.notDeceased === "1") where.push("deceased IS NOT TRUE");
  if (q.monthly === "1") {
    // FLOWS-2: the one "gives monthly" rule (shared/numbers/givesMonthly.js),
    // the Donors filter's too: a monthly plan still running, or gifts on 6 or
    // more days in the last 12 months about a month apart.
    const GM = require("../../shared/numbers/givesMonthly");
    where.push("donors.id = ANY(?::text[])");
    params.push(await GM.givesMonthlyIds(query, orgId, await require("../donors/donorStatus").todayFor(orgId)));
  }
  if (q.city) { where.push("lower(trim(COALESCE(city,''))) = lower(trim(?))"); params.push(String(q.city)); }
  // AI-FIX: a state, by postal code; a record may hold "NC" or "North Carolina".
  if (q.state) {
    const US = await import("../../shared/usStates.js");
    const code = String(q.state).toUpperCase();
    where.push("(upper(trim(COALESCE(state,''))) = ? OR lower(trim(COALESCE(state,''))) = lower(?))");
    params.push(code, US.US_STATES[code] || code);
  }
  // LIST-1: a zip. "40502" is that zip (a ZIP+4 counts), "405*" every zip
  // starting so, "40502,40503" any of a list. Ask, a Group and the list read it.
  if (q.zip) {
    const z5 = "left(regexp_replace(COALESCE(zip,''), '\\s', '', 'g'), 5)";
    const raw = String(q.zip).trim();
    if (/^\d{1,5}\*$/.test(raw)) { where.push(`left(${z5}, ?) = ?`); params.push(raw.length - 1, raw.slice(0, -1)); }
    else {
      const list = raw.split(/[,\s]+/).filter(Boolean);
      if (!list.length || list.some(z => !/^\d{5}$/.test(z))) return { badStatus: true, badFilter: "A zip is five digits, like 40502." };
      where.push(`${z5} = ANY(?::text[])`); params.push(list);
    }
  }
  // LIST-1: within N miles of a zip, for an org whose addresses are placed on
  // the map. The zip's centre is the middle of this org's own placed
  // addresses in it; a zip with none placed is refused, never guessed.
  if (q.zipMiles) {
    const m = /^(\d{5}):(\d{1,3}(?:\.\d+)?)$/.exec(String(q.zipMiles));
    if (!m) return { badStatus: true, badFilter: "Within miles takes a zip and a number of miles." };
    const [c] = await query(`SELECT AVG(latitude) AS lat, AVG(longitude) AS lng FROM donors
      WHERE org_id = ? AND deleted_at IS NULL AND erased_at IS NULL AND latitude IS NOT NULL AND left(COALESCE(zip,''),5) = ?`, [orgId, m[1]]);
    if (!c || c.lat == null) return { badStatus: true, badFilter: `Steward hasn't placed any address in ${m[1]} on the map yet, so it can't measure from there.` };
    where.push(`latitude IS NOT NULL AND 3958.8 * 2 * asin(sqrt(power(sin(radians(latitude - ?) / 2), 2)
                + cos(radians(?)) * cos(radians(latitude)) * power(sin(radians(longitude - ?) / 2), 2))) <= ?`);
    params.push(Number(c.lat), Number(c.lat), Number(c.lng), Number(m[2]));
  }
  // LIST-1: came to this event (attended or checked in) and has given nothing
  // since the day of the event.
  if (q.attendedNoGift) {
    where.push(`EXISTS (SELECT 1 FROM event_attendees an JOIN events ae ON ae.id = an.event_id AND ae.org_id = an.org_id
                 WHERE an.org_id = donors.org_id AND an.donor_id = donors.id AND an.event_id = ?
                   AND (lower(COALESCE(an.status,'')) = 'attended' OR an.checked_in_at IS NOT NULL)
                   AND NOT EXISTS (SELECT 1 FROM gifts ag WHERE ag.org_id = donors.org_id AND ag.donor_id = donors.id
                                     AND ${require("../../shared/numbers/money").GIFT("ag")} AND ag.date >= ae.date::text))`);
    params.push(String(q.attendedNoGift));
  }
  // LIST-1: the list's own filter, any field, joined by and or or (donorList.js).
  if (q.where) {
    const c = await require("../donors/donorList").compileWhere(orgId, q.where, { depth: (opts.depth || 0) + 1, visible: opts.visible });
    if (c.error) return { badStatus: true, badFilter: c.error };
    if ((opts.depth || 0) >= 3) return { badStatus: true, badFilter: "A filter inside a group inside a filter is as deep as it goes." };
    if (c.sql) { where.push(c.sql); params.push(...c.args); }
  }
  // AI-FIX: nobody has been in touch since this date: no call, meeting, email
  // or stewardship logged on or after it (the contact "Why did they stop?" reads).
  if (q.noContactSince) {
    where.push(`NOT EXISTS (SELECT 1 FROM interactions ix WHERE ix.org_id = donors.org_id AND ix.donor_id = donors.id
                 AND ${require("../../shared/numbers/contacted").IS_CONTACT("ix")} AND LEFT(ix.date,10) >= ?)`);
    params.push(String(q.noContactSince));
  }
  if (q.gaveEvent) {
    where.push(`EXISTS (SELECT 1 FROM gifts ge WHERE ge.org_id = donors.org_id AND ge.donor_id = donors.id AND ${require("../../shared/numbers/money").GIFT("ge")} AND ge.event_id = ?)`);
    params.push(String(q.gaveEvent));
  }
  if (q.gaveOver !== undefined) {
    // More than this many dollars in all, counting only the gifts the other
    // giving rules point at: to the event named, inside the dates named. FIX-211: refunds come off (personWhen.js LEFT);
    // a refund's row names its gift, not the event, so the event is read from the gift.
    const n = Number(q.gaveOver);
    if (!Number.isFinite(n) || n < 0) return { badStatus: true };
    const scope = [], sargs = [];
    if (q.gaveEvent) { scope.push("COALESCE(go.event_id, (SELECT og.event_id FROM gifts og WHERE og.id = go.refund_of AND og.org_id = go.org_id)) = ?"); sargs.push(String(q.gaveEvent)); }
    if (q.gaveFrom || q.gaveTo) { scope.push("LEFT(go.date,10) >= ? AND LEFT(go.date,10) <= ?"); sargs.push(dateOr(q.gaveFrom, "1900-01-01"), dateOr(q.gaveTo, "2999-12-31")); }
    where.push(`${require("../../shared/numbers/personWhen").LEFT("donors", scope.length ? " AND " + scope.join(" AND ") : "")} > ?`);
    params.push(...sargs, n);
  }
  if (q.giftOver !== undefined) {
    // ATLAS-7: one gift, by itself, of more than this many dollars (a gift as money.js GIFT counts one).
    const n = Number(q.giftOver);
    if (!Number.isFinite(n) || n < 0) return { badStatus: true };
    where.push(`EXISTS (SELECT 1 FROM gifts g1 WHERE g1.org_id = donors.org_id AND g1.donor_id = donors.id AND ${require("../../shared/numbers/money").GIFT("g1")} AND g1.amount > ?)`);
    params.push(n);
  }
  if (q.volQual) {
    // A skill, certification or tag by name; or a background check or waiver
    // that is CURRENT (signed, and not past its expiry) on the org's today.
    const v = String(q.volQual);
    if (v === "background_check" || v === "waiver") {
      where.push(`EXISTS (SELECT 1 FROM volunteer_credentials cx WHERE cx.org_id = donors.org_id AND cx.person_id = donors.id
                           AND cx.kind = ? AND cx.superseded_at IS NULL AND (cx.expires_on IS NULL OR cx.expires_on >= ?))`);
      params.push(v, today);
    } else {
      where.push(`EXISTS (SELECT 1 FROM volunteer_qualifications qx WHERE qx.org_id = donors.org_id AND qx.person_id = donors.id AND lower(qx.name) = lower(?))`);
      params.push(v);
    }
  }
  if (q.volAnswer) {
    // "questionId=answer" against their most recent application.
    const m = /^([A-Za-z0-9_]{1,24})=(.{1,200})$/.exec(String(q.volAnswer));
    if (!m) return { badStatus: true };
    where.push(`EXISTS (SELECT 1 FROM volunteer_applications ax, jsonb_array_elements(ax.answers) el
                         WHERE ax.org_id = donors.org_id AND ax.person_id = donors.id
                           AND el->>'questionId' = ? AND lower(el->>'answerText') = lower(?))`);
    params.push(m[1], m[2]);
  }
  if (q.volAvail) {
    // FIX-27 Part 8: jsonb_exists, not the `?` operator. The query layer
    // turns every `?` into a parameter, so `availability ? ?` was a syntax
    // error and the screen printed "Internal server error".
    where.push(`(EXISTS (SELECT 1 FROM volunteer_applications ax WHERE ax.org_id = donors.org_id AND ax.person_id = donors.id AND jsonb_exists(ax.availability, ?))
             OR EXISTS (SELECT 1 FROM volunteer_records rx WHERE rx.org_id = donors.org_id AND rx.person_id = donors.id AND jsonb_exists(rx.availability, ?)))`);   // VOL-3
    params.push(String(q.volAvail), String(q.volAvail));
  }
  // ── FIX-27 Part 2 · A CAMPAIGN AND AN ASK ────────────────────────────────
  // "Gave to the spring appeal" and "no ask this year" are rules here, so the
  // Donors list, its export, a Group, Show me and the Agent's find_people are
  // the same rows. A gift counts toward a campaign the way the campaign's own
  // raised figure counts it (figureSources goal-raised): attributed by id, or
  // by the campaign's name on an imported gift. The year, when named, is the
  // gift's calendar year.
  const YR = /^\d{4}$/;
  const campaignGift = (alias, yearKey) => {
    const y = q[yearKey];
    return `EXISTS (SELECT 1 FROM gifts ${alias} JOIN campaigns c${alias} ON c${alias}.org_id = ${alias}.org_id AND c${alias}.id = ?
                     WHERE ${alias}.org_id = donors.org_id AND ${alias}.donor_id = donors.id AND ${require("../../shared/numbers/money").GIFT(alias)}
                       AND ${require("../money/campaignMatch").CAMPAIGN_GIFT_OWN(alias, `c${alias}`)}${y ? ` AND LEFT(${alias}.date,4) = ?` : ""})`;
  };
  for (const [key, yearKey, neg] of [["gaveCampaign", "gaveCampaignYear", false], ["notGaveCampaign", "notGaveCampaignYear", true]]) {
    if (q[yearKey] !== undefined && q[yearKey] !== "" && !YR.test(String(q[yearKey]))) return { badStatus: true };
    if (!q[key]) { if (q[yearKey]) return { badStatus: true }; continue; }
    where.push((neg ? "NOT " : "") + campaignGift(neg ? "gnc" : "gc", yearKey));
    params.push(String(q[key]));
    if (q[yearKey]) params.push(String(q[yearKey]));
  }
  // ASK-2: "gave over $500 but hasn't been thanked": a gift over this many
  // dollars (0 is any gift) not yet thanked, by the one thank-you rule
  // (shared/numbers/thanks.js THANKED; THANKS-1: a receipt is not a thank-you).
  if (q.unthankedOver !== undefined && q.unthankedOver !== "") {
    const n = Number(q.unthankedOver);
    if (!Number.isFinite(n) || n < 0) return { badStatus: true };
    where.push(`EXISTS (SELECT 1 FROM gifts gu WHERE gu.org_id = donors.org_id AND gu.donor_id = donors.id AND gu.amount > ? AND ${require("../../shared/numbers/money").NOT_REFUNDED("gu")}
                         AND NOT ${require("../../shared/numbers/thanks").THANKED("gu")} AND gu.disputed_at IS NULL)`);
    params.push(n);
  }
  if (q.noAsk === "1") {
    // NO ASK THIS YEAR: no proposal still open, and nothing asked of them in
    // the last twelve months (an ask logged on the timeline, or a proposal
    // made, whatever became of it).
    const PS = await proposalShapeMod();
    const yearAgo = new Date(Date.UTC(+today.slice(0, 4) - 1, +today.slice(5, 7) - 1, +today.slice(8, 10))).toISOString().slice(0, 10);
    where.push(`NOT EXISTS (SELECT 1 FROM opportunities ox WHERE ox.org_id = donors.org_id AND ox.donor_id = donors.id
                              AND (ox.proposal_stage = ANY(?::text[]) OR LEFT(ox.created_at::text,10) > ?))
            AND NOT EXISTS (SELECT 1 FROM interactions ix WHERE ix.org_id = donors.org_id AND ix.donor_id = donors.id
                              AND ix.type = 'ask' AND LEFT(ix.date,10) > ?)`);
    params.push(PS.OPEN_STAGE_KEYS, yearAgo, yearAgo);
  }
  // ── GROUPS-2 · THE STARTER RULES ─────────────────────────────────────────
  // Each reads a definition that already exists, so a starter's count is the
  // number Reports, Home or Ask shows for the same question. "This year" is the
  // fiscal year Reports and Ask default to (reportHooks.yearWindows).
  if (q.bunt || q.firstGiftThisYear === "1" || q.gaveMore === "1") {
    const RH = require("../../routes/crm").reportHooks;
    const { cur, prior } = await RH.yearWindows(orgId);
    if (q.bunt) {
      if (!["lybunt", "sybunt"].includes(String(q.bunt))) return { badStatus: true };
      const b = RH.buntPredicate(String(q.bunt), cur, prior, "donors");
      where.push(b.sql); params.push(...b.args);
      // FIX-67 item 1: Reports' SYBUNT leaves out last year's givers itself
      // (bunt.js), so the starter is that list, with no second rule here.
    }
    // The giving summary's "new" (figureSources givers, first: new).
    if (q.firstGiftThisYear === "1") {
      where.push(`EXISTS (SELECT 1 FROM gifts gf WHERE gf.org_id = donors.org_id AND gf.donor_id = donors.id AND ${require("../../shared/numbers/money").GIFT("gf")} AND gf.date >= ? AND gf.date <= ?)
              AND (SELECT MIN(g2.date) FROM gifts g2 WHERE g2.org_id = donors.org_id AND g2.donor_id = donors.id AND ${require("../../shared/numbers/money").GIFT("g2")}) >= ?`);
      params.push(cur.from, cur.to, cur.from);
    }
    if (q.gaveMore === "1") {
      // NUMBERS-4: money (shared/numbers/money.js): credit rows out, refunds off.
      const sum = `(SELECT COALESCE(SUM(gm.amount),0) FROM gifts gm WHERE gm.org_id = donors.org_id AND gm.donor_id = donors.id AND gm.date >= ? AND gm.date <= ? AND ${require("../../shared/numbers/money").MONEY("gm")})`;
      where.push(`${sum} > 0 AND ${sum} > ${sum}`);
      params.push(prior.from, prior.to, cur.from, cur.to, prior.from, prior.to);
    }
  }
  // The top tenth of everyone with lifetime giving, by the lifetime total
  // Reports' "Top donors, lifetime" ranks (imported totals included).
  if (q.topTenth === "1") {
    where.push(`id IN (SELECT t.id FROM (SELECT x.id, ROW_NUMBER() OVER (ORDER BY COALESCE(x.total_giving,0) DESC, x.id) AS rn, COUNT(*) OVER () AS n
                         FROM donors x WHERE x.org_id = ? AND x.deleted_at IS NULL AND x.erased_at IS NULL AND COALESCE(x.total_giving,0) > 0) t
                 WHERE t.rn <= CEIL(t.n / 10.0))`);
    params.push(orgId);
  }
  // Home's "gifts not yet thanked": from the day she started with Steward.
  if (q.awaitingThanks === "1") {
    const since = await require("../../routes/crm").reportHooks.thanksSince(orgId);
    where.push(`EXISTS (SELECT 1 FROM gifts gt WHERE gt.org_id = donors.org_id AND gt.donor_id = donors.id AND gt.date >= ?
                         AND COALESCE(gt.is_sample,false) = false AND ${require("../../shared/numbers/thanks").AWAITING("gt")}
                         AND ${require("../../shared/numbers/scheduled").DUE("gt")})`);   // IMPORT-11: a gift dated after today waits for no thanks until its day
    params.push(since);
  }
  // No history yet: nothing on the timeline at all, logged, synced or imported.
  if (q.noHistory === "1") where.push("NOT EXISTS (SELECT 1 FROM interactions ih WHERE ih.org_id = donors.org_id AND ih.donor_id = donors.id)");
  if (q.boardMember === "1") where.push("board_member IS TRUE");
  // Do not solicit, and its opposite for the asking starters: the same three
  // flags as server.js solicitableSql, the one gate Drift and the day list use.
  if (q.doNotSolicit === "1") where.push("(do_not_solicit IS TRUE OR do_not_contact IS TRUE)");
  if (q.solicitable === "1") where.push("deceased IS NOT TRUE AND do_not_contact IS NOT TRUE AND do_not_solicit IS NOT TRUE");
  // ── WIRE-1 · EVERY LIST CAN BECOME A GROUP ───────────────────────────────
  // A guest list, a campaign's donors, members, fundraisers, bidders, funders,
  // the people in a journey, an import: each is a rule here, so the Donors
  // list, a Group, Show me and a Communication built on a Group are the same
  // rows. Every one is an EXISTS against a table Steward already keeps,
  // scoped to the org, with the id as a parameter. "any" (or "1") is any of
  // them; an id names one record, and an id from another org finds nobody.
  const anyOr = (v) => { const x = String(v); return x === "any" || x === "1" ? null : x; };
  const idRule = (key, sqlAny, col) => {
    if (!q[key]) return;
    const id = anyOr(q[key]);
    where.push(`EXISTS (${sqlAny}${id ? ` AND ${col} = ?` : ""})`);
    if (id) params.push(id);
  };
  idRule("attendedEvent", `SELECT 1 FROM event_attendees ea WHERE ea.org_id = donors.org_id AND ea.donor_id = donors.id
                            AND (lower(COALESCE(ea.status,'')) = 'attended' OR ea.checked_in_at IS NOT NULL)`, "ea.event_id");
  idRule("registeredEvent", `SELECT 1 FROM event_attendees er WHERE er.org_id = donors.org_id AND er.donor_id = donors.id
                            AND lower(COALESCE(er.status,'')) NOT IN ('cancelled','invited','declined')`, "er.event_id");
  // JOURNEYS-4: event guests, four ways (shared/journeyShape EVENT_GUEST_CHOICES).
  if (q.eventGuest) {
    const g = eventGuestSql(String(q.eventGuest), "donors", q.eventGuestEvent ? "?" : null);
    if (!g) return { badStatus: true };
    where.push(g);
    if (q.eventGuestEvent) params.push(String(q.eventGuestEvent));
  }
  idRule("gavePage", `SELECT 1 FROM gifts gp WHERE gp.org_id = donors.org_id AND gp.donor_id = donors.id AND ${require("../../shared/numbers/money").GIFT("gp")}
                        AND gp.giving_page_id IS NOT NULL`, "gp.giving_page_id");
  // A bidder is a person registered to bid (auction_bidders, the paddle),
  // whether or not a bid has been placed yet.
  idRule("auctionBidder", `SELECT 1 FROM auction_bidders ab WHERE ab.org_id = donors.org_id AND ab.donor_id = donors.id`, "ab.auction_id");
  idRule("inJourney", `SELECT 1 FROM cultivation_plans cp WHERE cp.org_id = donors.org_id AND cp.donor_id = donors.id
                         AND cp.status = 'active'`, "cp.template_id");
  if (q.member) {
    if (!Object.prototype.hasOwnProperty.call(MEMBER_STATUSES, String(q.member))) return { badStatus: true };
    const sts = MEMBER_STATUSES[String(q.member)];
    where.push(`EXISTS (SELECT 1 FROM memberships mx WHERE mx.org_id = donors.org_id AND mx.donor_id = donors.id
                         ${sts ? "AND mx.status = ANY(?::text[])" : ""}${q.memberLevel ? " AND mx.level_id = ?" : ""})`);
    if (sts) params.push(sts);
    if (q.memberLevel) params.push(String(q.memberLevel));
  } else if (q.memberLevel) return { badStatus: true };
  if (q.hasPledge === "1") where.push(`EXISTS (SELECT 1 FROM pledges px WHERE px.org_id = donors.org_id AND px.donor_id = donors.id AND px.status = 'open')`);
  if (q.recurring === "1") {
    where.push(`EXISTS (SELECT 1 FROM recurring_subscriptions rr WHERE rr.org_id = donors.org_id AND rr.donor_id = donors.id
                         AND rr.status IN (${RECURRING_IN}))`);
  }
  if (q.fundraiser === "1") {
    where.push(`EXISTS (SELECT 1 FROM peer_fundraisers pf WHERE pf.org_id = donors.org_id AND pf.person_id = donors.id
                         AND COALESCE(pf.status,'') NOT IN ('rejected','removed'))`);
  }
  // AGENT-3: a page still waiting for somebody here to approve it.
  if (q.fundraiser === "pending") {
    where.push(`EXISTS (SELECT 1 FROM peer_fundraisers pf WHERE pf.org_id = donors.org_id AND pf.person_id = donors.id AND pf.status = 'pending')`);
  }
  // AGENT-3 · THE OBJECTS THE AGENT COULD NOT SEE. Each is an EXISTS against
  // the table the object's own screen reads, org-scoped, with today from the
  // org's calendar.
  // A grant report due in the next N days: an open report milestone, or the
  // grant's own report date when it has no milestones.
  if (q.grantReportDue) {
    const until = require("../../shared/numbers/orgTime").addDays(today, Number(q.grantReportDue));
    where.push(`EXISTS (SELECT 1 FROM grants gr WHERE gr.org_id = donors.org_id AND gr.funder_donor_id = donors.id
                  AND (EXISTS (SELECT 1 FROM grant_milestones gm WHERE gm.org_id = gr.org_id AND gm.grant_id = gr.id
                                AND gm.kind LIKE 'report%' AND gm.completed_at IS NULL AND COALESCE(gm.state,'') NOT IN ('done','cancelled')
                                AND gm.due_date BETWEEN ? AND ?)
                       OR (NOT EXISTS (SELECT 1 FROM grant_milestones gn WHERE gn.org_id = gr.org_id AND gn.grant_id = gr.id AND gn.kind LIKE 'report%')
                           AND LEFT(COALESCE(gr.report_due,''),10) BETWEEN ? AND ?)))`);
    params.push(today, until, today, until);
  }
  // A membership that ends in a window (any membership not cancelled).
  if (q.memberExpiresFrom || q.memberExpiresTo) {
    where.push(`EXISTS (SELECT 1 FROM memberships me WHERE me.org_id = donors.org_id AND me.donor_id = donors.id
                         AND me.cancelled_at IS NULL AND LEFT(COALESCE(me.expires_on,''),10) BETWEEN ? AND ?)`);
    params.push(q.memberExpiresFrom || "0000-01-01", q.memberExpiresTo || "9999-12-31");
  }
  // The winner of a closed auction item: the top bid by the one ordering
  // (auctionCore TOP_BIDS_SQL). "unpaid" is a winner whose item is not paid.
  if (q.auctionWinner) {
    where.push(`EXISTS (SELECT 1 FROM auction_items ai JOIN auctions au ON au.id = ai.auction_id AND au.org_id = ai.org_id
                  JOIN LATERAL (SELECT b.bidder_id FROM auction_bids b WHERE b.org_id = ai.org_id AND b.item_id = ai.id
                                 ORDER BY b.amount DESC, b.created_at ASC, b.id ASC LIMIT 1) tb ON true
                  JOIN auction_bidders bw ON bw.id = tb.bidder_id AND bw.org_id = ai.org_id
                 WHERE ai.org_id = donors.org_id AND bw.donor_id = donors.id
                   AND LEAST(au.closes_at, COALESCE(ai.closed_at, au.closes_at)) <= NOW()
                   ${q.auctionWinner === "unpaid" ? `AND NOT ${require("../core/itemPaid").PAID_SQL("ai")}` : ""})`);
  }
  if (q.funder === "1") where.push(`EXISTS (SELECT 1 FROM grants gf WHERE gf.org_id = donors.org_id AND gf.funder_donor_id = donors.id)`);
  if (q.openTask === "1") {
    where.push(`EXISTS (SELECT 1 FROM tasks tk WHERE tk.org_id = donors.org_id AND tk.donor_id = donors.id
                         AND COALESCE(tk.done,0) = 0 AND tk.voided_at IS NULL)`);
  }
  if (q.kind) {
    if (q.kind === "organization") where.push("kind IN ('organisation','organization')");
    else if (q.kind === "person") where.push("(kind IS NULL OR kind NOT IN ('organisation','organization'))");
    else return { badStatus: true };
  }
  if (q.fromImport) { where.push("created_import_id = ?"); params.push(String(q.fromImport)); }
  // SENDS-3 item 4: the people one Atlas answer found (Open list), read from the
  // ids the answer saved on the server. Nothing is made: no group, no row.
  if (q.fromAtlas) {
    where.push(`donors.id IN (SELECT jsonb_array_elements_text(vm.read->'answers'->aa.id->'ids') FROM atlas_actions aa
                  JOIN voice_memos vm ON vm.id = aa.request_id AND vm.org_id = aa.org_id WHERE aa.org_id = ? AND aa.id = ?)`);
    params.push(orgId, String(q.fromAtlas));
  }
  if (q.groupId) {
    // In another group: that group's own members, worked out the same way.
    // A group inside a group inside a group is as deep as it goes, so a loop
    // of groups naming each other finds nobody instead of running forever.
    const depth = opts.depth || 0;
    if (depth >= 3) return { badStatus: true };
    const inner = await groupById(orgId, q.groupId);
    if (!inner) return { badStatus: true };
    const m = await memberSql(orgId, inner, depth + 1, opts.visible);
    where.push(`id IN (${m.sql})`);
    params.push(...m.args);
  }
  // ", id" tiebreak keeps page boundaries stable when many donors share a value
  // LIST-1: a column header sorts by that column, either way.
  // LIST-2: Name with no direction is last name, then first, A to Z.
  // LIST-4: a custom field column sorts by its value (server/donors/cfSort.js), the key checked against this org's fields.
  const CFS = require("../donors/cfSort");
  const cfs = CFS.isCfSort(q.sort) ? await CFS.cfSortSql(orgId, q.sort, String(q.dir || "asc")) : null;
  if (cfs && cfs.error) return { badStatus: true, badFilter: cfs.error };
  let orderBy = (cfs && cfs.orderBy) || (q.dir && require("../donors/donorList").sortSql(String(q.sort || ""), String(q.dir)))
    || (q.sort === "name" || q.sort === "last_name" ? require("../donors/donorList").sortSql(q.sort, "asc") : null)   // TRUST-3
    || (DONOR_SORTS[q.sort] || DONOR_SORTS.total_giving) + ", id";
  // The closeness word rides on every row as a column (selectCols), its
  // arguments ahead of the WHERE's.
  // FIX-60: pledge_hold says a pledge keeps them off Lapsed (lapseRule.js),
  // so the list's Lapsed filter on the client reads the same rule.
  const ph = require("../../shared/numbers/lapse").holdSql("donors.id", today);
  const re = require("../../shared/numbers/lapse").reengageSql("donors", today);   // POLISH-4
  let selectCols = `${DONOR_SCORE_COLS}, ${cl.sql} AS closeness, ${ph.sql} AS pledge_hold, ${re.sql} AS reengage`;
  const selectArgs = [...cl.args, ...ph.args, ...re.args];
  // FIX-22 · Room to give, sorted on the server across the whole list: the
  // word is decided once (shared/roomToGive.js, via prospect.roomToGive), and
  // its rank rides along as a column joined from two arrays, so the page is
  // still one statement and page two continues page one. Strong, then Some,
  // then Not yet known (anyone not in the arrays), then total given.
  let roomJson = null;   // SPEED-6: listPage.js chooses the page by it first, then works the columns out for 50 rows
  if (q.sort === "room_to_give" && Array.isArray(opts.roomRanks)) {
    // SPEED-6: one object of id -> rank, looked up by key, not two arrays scanned for each person (at 30,000 people that
    // was 30,000 x 30,000 comparisons, over 10 s, and the sort was refused).
    selectCols += `, COALESCE((?::jsonb ->> donors.id)::int, 0) AS room_rank`;
    roomJson = JSON.stringify(Object.fromEntries(opts.roomRanks));
    selectArgs.push(roomJson);
    orderBy = "room_rank DESC, total_giving DESC, id";
  }
  return { whereSql: where.join(" AND "), params, orderBy, selectCols, selectArgs, roomJson };
}

// ── JOURNEYS-4 · EVENT GUESTS, ONE DEFINITION ─────────────────────────────
// The four ways somebody is on a guest list. The Group rule (eventGuest), a
// journey's audience and Communications built on a Group all read this. A
// no-show is somebody marked as not coming, or registered for an event that
// has passed where the door kept a list and they were never checked in. A
// guest brought by somebody else is a person record of their own (matched
// like any other) with no gift yet. `eventParam` is "?" to narrow to one event.
const EVENT_GUEST_KINDS = ["registered", "attended", "no_show", "brought_guest"];
function eventGuestSql(kind, alias, eventParam = null) {
  if (!EVENT_GUEST_KINDS.includes(kind)) return null;
  const one = eventParam ? ` AND eg.event_id = ${eventParam}` : "";
  const base = `SELECT 1 FROM event_attendees eg JOIN events ev ON ev.id = eg.event_id AND ev.org_id = eg.org_id
                 WHERE eg.org_id = ${alias}.org_id AND eg.donor_id = ${alias}.id${one}`;
  if (kind === "registered") return `EXISTS (${base} AND lower(COALESCE(eg.status,'')) NOT IN ('cancelled','invited','declined'))`;
  if (kind === "attended") return `EXISTS (${base} AND (lower(COALESCE(eg.status,'')) = 'attended' OR eg.checked_in_at IS NOT NULL))`;
  if (kind === "no_show") return `EXISTS (${base} AND (lower(COALESCE(eg.status,'')) = 'no_show'
      OR (lower(COALESCE(eg.status,'')) IN ('registered','confirmed') AND eg.checked_in_at IS NULL
          AND ev.date IS NOT NULL AND ev.date < ${orgTime.orgTodaySql(orgTime.orgTzSql("eg.org_id"))}
          AND EXISTS (SELECT 1 FROM event_attendees x WHERE x.event_id = eg.event_id AND x.org_id = eg.org_id
                        AND (lower(COALESCE(x.status,'')) = 'attended' OR x.checked_in_at IS NOT NULL)))))`;
  return `(EXISTS (${base} AND eg.guest_of IS NOT NULL AND lower(COALESCE(eg.status,'')) NOT IN ('cancelled','declined'))
           AND NOT EXISTS (SELECT 1 FROM gifts gg WHERE gg.org_id = ${alias}.org_id AND gg.donor_id = ${alias}.id AND ${require("../../shared/numbers/money").GIFT("gg")}))`;
}

// WHO IS A VOLUNTEER: the Volunteers screen's roster, for the screen, a Group and a journey's audience (FIX-128). A shift, an
// approved application, or the record Add keeps (VOL-3).
const volunteerSql = alias => `(EXISTS (SELECT 1 FROM volunteer_shifts vx WHERE vx.org_id = ${alias}.org_id AND vx.person_id = ${alias}.id)
             OR EXISTS (SELECT 1 FROM volunteer_applications ax WHERE ax.org_id = ${alias}.org_id AND ax.person_id = ${alias}.id AND ax.status = 'approved')
             OR EXISTS (SELECT 1 FROM volunteer_records rx WHERE rx.org_id = ${alias}.org_id AND rx.person_id = ${alias}.id))`;

// ── THE RULE ───────────────────────────────────────────────────────────────
// The keys a dynamic group's rule may hold: exactly the list's own filters.
const RULE_KEYS = ["role", "stage", "status", "assignedTo", "designation", "household", "search",
  "level", "lifecycle", "retained", "closeness", "given",
  // PARITY-3 — the Volunteers screen's filters.
  "volunteer", "volStatus", "volActive", "volOpp", "volShiftFrom", "volShiftTo", "volHoursMin", "volHoursMax", "volHoursFrom", "volHoursTo",
  "gaveFrom", "gaveTo", "volQual", "volAnswer", "volAvail",
  // PARITY-4: Show me.
  "notGaveFrom", "notGaveTo", "notDeceased", "monthly", "city", "gaveEvent", "gaveOver",
  // FIX-27: a campaign (and the year of the gift), and no ask this year.
  "gaveCampaign", "gaveCampaignYear", "notGaveCampaign", "notGaveCampaignYear", "noAsk",
  // ASK-2: a gift not yet thanked.
  "unthankedOver",
  // AI-FIX: the state on their address, and no contact logged since a date.
  "state", "noContactSince",
  // WIRE-1: every list can become a Group.
  "attendedEvent", "registeredEvent", "member", "memberLevel", "hasPledge", "recurring", "fundraiser", "gavePage",
  "auctionBidder", "funder", "inJourney", "openTask", "kind", "fromImport", "groupId",
  // REPORTS-6: a group kept in step with a report: the report's people, as it reads now.
  "report",
  // AGENT-3: grant reports due, memberships ending, auction winners.
  "grantReportDue", "memberExpiresFrom", "memberExpiresTo", "auctionWinner",
  // GROUPS-2: the starters' rules, each a definition that already exists.
  "bunt", "firstGiftThisYear", "gaveMore", "topTenth", "awaitingThanks", "noHistory", "boardMember", "doNotSolicit", "solicitable",
  // JOURNEYS-4: event guests, four ways, at any event or one.
  "eventGuest", "eventGuestEvent",
  // FIX-44: a first gift ever on or after a day.
  "firstGiftFrom",
  // LIST-1: a zip (or a list, or a prefix), miles from a zip, came and didn't
  // give, and the list's own filter on any field (donorList.js).
  "zip", "zipMiles", "attendedNoGift", "where"];
const KINDS = ["static", "dynamic"];
const ROLE_WORDS = { donor: "donors", volunteer: "volunteers", staff_board: "staff and board", contact: "contacts" };

// Keep what is recognised and refuse what is wrong; never guess. A rule that
// names a filter nobody understands must not quietly widen the group.
function normalizeRules(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const rules = {}, errors = [];
  for (const k of RULE_KEYS) {
    const v = src[k];
    if (v === undefined || v === null || v === "" || v === false) continue;
    // LIST-1: the list's filter is JSON, checked whole by donorList.parseWhere.
    if (k === "where") { rules.where = typeof v === "string" ? v : JSON.stringify(v); continue; }
    if (k === "report") { const r = typeof v === "string" ? v : JSON.stringify(v); if (r.length <= 4000) rules.report = r; else errors.push("That report is too long to keep a group in step with."); continue; }
    rules[k] = String(v).trim().slice(0, 120);
  }
  if (rules.where) {
    const p = require("../donors/donorList").parseWhere(rules.where);
    if (p.error) errors.push(p.error);
    else if (!p.where || !p.where.conditions.length) delete rules.where;
    else rules.where = JSON.stringify(p.where);
  }
  if (rules.zip && !/^(\d{1,5}\*|\d{5}([,\s]+\d{5})*)$/.test(rules.zip)) errors.push("A zip is five digits, like 40502.");
  if (rules.zipMiles && !/^\d{5}:\d{1,3}(\.\d+)?$/.test(rules.zipMiles)) errors.push("Within miles takes a zip and a number of miles.");
  if (rules.role && rules.role !== "contact" && !PEOPLE_ROLES.includes(rules.role)) errors.push("A role is Donor, Volunteer, Staff and board, or Contact.");
  if (rules.level && !DS.LEVELS[rules.level]) errors.push("A giving level is General, Mid or Major.");
  if (rules.lifecycle && !DS.LIFECYCLES[rules.lifecycle] && rules.lifecycle !== "lapsing") errors.push("A lifecycle is New, Current, Recaptured, Lapsing or Lapsed.");
  if (rules.closeness && !DS.CLOSENESS[rules.closeness]) errors.push("Engagement is Close, Warm, On track, Cooling or New.");
  if (rules.retained !== undefined) {
    if (rules.retained === "true") rules.retained = "1";
    if (rules.retained !== "1") delete rules.retained;
  }
  if (rules.given && !["never", "ever"].includes(rules.given)) errors.push("Given is never or ever.");
  // PARITY-3 — the volunteer rules, checked the same way: wrong is refused.
  if (rules.volActive !== undefined && rules.volActive !== "1") delete rules.volActive;
  if (rules.volStatus !== undefined && !["active", "paused", "former"].includes(rules.volStatus)) errors.push("A volunteer's status is active, paused or former.");
  if (rules.volunteer !== undefined) { if (rules.volunteer === "true") rules.volunteer = "1"; if (rules.volunteer !== "1") delete rules.volunteer; }
  if (rules.bunt && !["lybunt", "sybunt"].includes(rules.bunt)) errors.push("Gave before is lybunt or sybunt.");
  for (const k of ["notDeceased", "monthly", "noAsk", "hasPledge", "recurring", "funder", "openTask",
                   "firstGiftThisYear", "gaveMore", "topTenth", "awaitingThanks", "noHistory", "boardMember", "doNotSolicit", "solicitable", ...(rules.fundraiser === "pending" ? [] : ["fundraiser"])]) {
    if (rules[k] === undefined) continue;
    if (rules[k] === "true") rules[k] = "1";
    if (rules[k] !== "1") delete rules[k];
  }
  if (rules.gaveOver !== undefined && !(Number(rules.gaveOver) >= 0)) errors.push("An amount is a number of dollars, 0 or more.");
  if (rules.unthankedOver !== undefined && !(Number(rules.unthankedOver) >= 0)) errors.push("An amount is a number of dollars, 0 or more.");
  if (rules.firstGiftFrom !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(rules.firstGiftFrom)) errors.push("A first-gift date is YYYY-MM-DD.");
  if (rules.state && !/^[A-Z]{2}$/.test(String(rules.state))) errors.push("A state is its two-letter code, like NC.");
  if (rules.grantReportDue !== undefined && !(/^\d{1,3}$/.test(rules.grantReportDue) && Number(rules.grantReportDue) >= 1 && Number(rules.grantReportDue) <= 366))
    errors.push("A grant report window is a number of days, 1 to 366.");
  if (rules.auctionWinner !== undefined) { if (rules.auctionWinner === "1" || rules.auctionWinner === "true") rules.auctionWinner = "any";
    if (!["any", "unpaid"].includes(rules.auctionWinner)) errors.push("An auction winner is any or unpaid."); }
  for (const k of ["volShiftFrom", "volShiftTo", "volHoursFrom", "volHoursTo", "gaveFrom", "gaveTo", "notGaveFrom", "notGaveTo", "noContactSince", "memberExpiresFrom", "memberExpiresTo"])
    if (rules[k] && !/^\d{4}-\d{2}-\d{2}$/.test(rules[k])) errors.push("A date is written 2026-01-31.");
  for (const k of ["volHoursMin", "volHoursMax"])
    if (rules[k] !== undefined && !(Number(rules[k]) >= 0)) errors.push("Hours is a number, 0 or more.");
  if (rules.volAnswer && !/^[A-Za-z0-9_]{1,24}=.+$/.test(rules.volAnswer)) errors.push("An answer filter names a question and an answer.");
  for (const [k, y] of [["gaveCampaign", "gaveCampaignYear"], ["notGaveCampaign", "notGaveCampaignYear"]]) {
    if (rules[y] && !/^\d{4}$/.test(rules[y])) errors.push("A year is written 2026.");
    if (rules[y] && !rules[k]) errors.push("A year goes with a campaign.");
  }
  // WIRE-1: the list rules.
  for (const k of ANY_IDS) if (rules[k] === "1" || rules[k] === "true") rules[k] = "any";
  if (rules.member && !Object.prototype.hasOwnProperty.call(MEMBER_STATUSES, rules.member)) errors.push("A member is current, active, in grace, lapsed or any.");
  if (rules.memberLevel && !rules.member) rules.member = "current";
  if (rules.kind && !["person", "organization"].includes(rules.kind)) errors.push("A kind is a person or an organization.");
  if (rules.eventGuest && !EVENT_GUEST_KINDS.includes(rules.eventGuest)) errors.push("An event guest is registered, attended, no_show or brought_guest.");
  if (rules.eventGuestEvent && !rules.eventGuest) errors.push("An event goes with a kind of guest.");
  if (!Object.keys(rules).length) errors.push("A group by rule needs at least one rule, or it is everybody.");
  return { ok: errors.length === 0, rules, errors };
}

// The rule in words, for the group's page and the pickers.
function rulesSentence(rules = {}) {
  const parts = [];
  if (rules.role) parts.push(ROLE_WORDS[rules.role] || rules.role);
  if (rules.level) parts.push(`at giving level ${DS.tagLabel(rules.level)}`);
  if (rules.lifecycle) parts.push(`tagged ${DS.tagLabel(rules.lifecycle)}`);
  if (rules.retained) parts.push("tagged Retained");
  if (rules.closeness) parts.push(`whose engagement is ${DS.CLOSENESS[rules.closeness] ? DS.CLOSENESS[rules.closeness].label : rules.closeness}`);
  if (rules.given === "never") parts.push("who have never given");
  if (rules.given === "ever") parts.push("who have given");
  if (rules.stage) parts.push(`in stage ${rules.stage}`);
  if (rules.status) parts.push(`with status ${rules.status}`);
  if (rules.designation) parts.push(`with a ${rules.designation} designation`);
  if (rules.assignedTo) parts.push("assigned to one person");
  if (rules.household) parts.push(rules.household === "none" ? "not in a household" : "in a household");
  if (rules.search) parts.push(`matching "${rules.search}"`);
  if (rules.volunteer) parts.push("who have volunteered (a logged hour, an approved application or a volunteer record)");
  if (rules.volStatus) parts.push(`whose volunteer status is ${rules.volStatus}`);
  if (rules.volActive) parts.push("active (an hour in the last twelve months, or a shift to come)");
  if (rules.volOpp) parts.push("on one opportunity");
  if (rules.volShiftFrom || rules.volShiftTo) parts.push(`on a shift ${rules.volShiftFrom || "any time"} to ${rules.volShiftTo || "any time"}`);
  if (rules.volHoursMin) parts.push(`with at least ${rules.volHoursMin} hours${rules.volHoursFrom || rules.volHoursTo ? ` from ${rules.volHoursFrom || "the start"} to ${rules.volHoursTo || "today"}` : ""}`);
  if (rules.volHoursMax) parts.push(`with fewer than ${rules.volHoursMax} hours${rules.volHoursFrom || rules.volHoursTo ? ` from ${rules.volHoursFrom || "the start"} to ${rules.volHoursTo || "today"}` : ""}`);
  if (rules.gaveFrom || rules.gaveTo) parts.push(`who gave ${rules.gaveFrom || "any time"} to ${rules.gaveTo || "today"}`);
  if (rules.firstGiftFrom) parts.push(`whose first gift came on or after ${rules.firstGiftFrom}`);
  if (rules.notGaveFrom || rules.notGaveTo) parts.push(`with nothing given ${rules.notGaveFrom || "any time"} to ${rules.notGaveTo || "today"}`);
  if (rules.monthly) parts.push("giving monthly");
  if (rules.city) parts.push(`in ${rules.city}`);
  if (rules.zip) parts.push(/\*$/.test(rules.zip) ? `in a zip starting ${rules.zip.slice(0, -1)}` : `in ${rules.zip.split(/[,\s]+/).join(" or ")}`);
  if (rules.zipMiles) parts.push(`within ${rules.zipMiles.split(":")[1]} miles of ${rules.zipMiles.split(":")[0]}`);
  if (rules.attendedNoGift) parts.push("who came to one event and have not given since");
  if (rules.where) parts.push(`where ${require("../donors/donorList").whereSentence(rules.where)}`);
  if (rules.state) parts.push(`in ${rules.state}`);
  if (rules.noContactSince) parts.push(`with no contact logged since ${rules.noContactSince}`);
  if (rules.gaveEvent) parts.push("who gave to one event");
  if (rules.gaveOver !== undefined) parts.push(`who gave more than $${Number(rules.gaveOver).toLocaleString("en-US")}`);
  if (rules.gaveCampaign) parts.push(`who gave to one campaign${rules.gaveCampaignYear ? ` in ${rules.gaveCampaignYear}` : ""}`);
  if (rules.notGaveCampaign) parts.push(`who have not given to one campaign${rules.notGaveCampaignYear ? ` in ${rules.notGaveCampaignYear}` : ""}`);
  if (rules.unthankedOver !== undefined) parts.push(Number(rules.unthankedOver) > 0 ? `with a gift over $${Number(rules.unthankedOver).toLocaleString("en-US")} not yet thanked` : "with a gift not yet thanked");
  if (rules.noAsk) parts.push("with no ask this year (no proposal open, nothing asked in twelve months)");
  if (rules.kind) parts.push(rules.kind === "organization" ? "organizations" : "people, not organizations");
  if (rules.eventGuest) parts.push(({ registered: "registered for", attended: "who came to", no_show: "who registered but did not come to",
    brought_guest: "who came as somebody's guest to" })[rules.eventGuest] + (rules.eventGuestEvent ? " one event" : " an event")
    + (rules.eventGuest === "brought_guest" ? " and have not given yet" : ""));
  if (rules.registeredEvent) parts.push(rules.registeredEvent === "any" ? "registered for an event" : "registered for one event");
  if (rules.attendedEvent) parts.push(rules.attendedEvent === "any" ? "who came to an event (attended or checked in)" : "who came to one event (attended or checked in)");
  if (rules.member) parts.push({ current: "members now (active or in grace)", active: "active members", grace: "members in their grace period", lapsed: "lapsed members", any: "members, now or before" }[rules.member] + (rules.memberLevel ? " at one level" : ""));
  if (rules.hasPledge) parts.push("with an open pledge");
  if (rules.recurring) parts.push("with a recurring gift running, at any interval");
  if (rules.fundraiser) parts.push(rules.fundraiser === "pending" ? "whose peer-to-peer page is waiting for approval" : "who run a peer-to-peer page");
  if (rules.grantReportDue) parts.push(`with a grant report due in the next ${rules.grantReportDue} days`);
  if (rules.memberExpiresFrom || rules.memberExpiresTo) parts.push(`whose membership ends ${rules.memberExpiresFrom || "any time"} to ${rules.memberExpiresTo || "any time"}`);
  if (rules.auctionWinner) parts.push(rules.auctionWinner === "unpaid" ? "who won an auction item and have not paid" : "who won an auction item");
  if (rules.gavePage) parts.push(rules.gavePage === "any" ? "who gave through a giving page" : "who gave through one giving page");
  if (rules.auctionBidder) parts.push(rules.auctionBidder === "any" ? "registered to bid in an auction" : "registered to bid in one auction");
  if (rules.funder) parts.push("who fund a grant");
  if (rules.inJourney) parts.push(rules.inJourney === "any" ? "in a journey now" : "in one journey now");
  if (rules.openTask) parts.push("with an open task");
  if (rules.fromImport) parts.push("added by one import");
  if (rules.groupId) parts.push("in another group");
  if (rules.notDeceased) parts.push("leaving out anyone marked deceased");
  if (rules.bunt === "lybunt") parts.push("who gave last year and not yet this year (fiscal years)");
  if (rules.bunt === "sybunt") parts.push("who gave some year before last and not last year or this year (fiscal years)");
  if (rules.firstGiftThisYear) parts.push("whose first gift ever came this fiscal year");
  if (rules.gaveMore) parts.push("who have given more this fiscal year than all of last");
  if (rules.topTenth) parts.push("in the top tenth by lifetime giving");
  if (rules.awaitingThanks) parts.push("with a gift since you started with Steward that is not yet thanked");
  if (rules.noHistory) parts.push("with nothing on their timeline yet (no logged, synced or imported conversation, email or note)");
  if (rules.boardMember) parts.push("marked as board members");
  if (rules.doNotSolicit) parts.push("marked do not solicit or do not contact");
  if (rules.solicitable) parts.push("leaving out anyone marked do not solicit, do not contact or deceased");
  if (rules.volQual) parts.push(`with ${rules.volQual.replace(/_/g, " ")}`);
  if (rules.volAnswer) parts.push("who gave one answer on their application");
  if (rules.volAvail) parts.push(`free on ${rules.volAvail}`);
  if (rules.report) return `Everyone on the report ${require("../reports/reportPeople").ruleLabel(rules.report)}, as it reads now. Worked out fresh every time it is read.`;
  return parts.length ? `Everyone on file: ${parts.join(", ")}. Worked out fresh every time it is read.` : "";
}

function parseJson(v, fallback) {
  if (v == null) return fallback;
  if (typeof v === "string") { try { return JSON.parse(v); } catch { return fallback; } }
  return v;
}
function shapeGroup(r) {
  if (!r) return null;
  const rules = r.kind === "dynamic" ? parseJson(r.rules, {}) : null;
  return {
    id: r.id, name: r.name, description: r.description || "", kind: r.kind, rules,
    sentence: r.kind === "dynamic" ? rulesSentence(rules) : "People added to this group by hand. They stay until someone takes them out.",
    createdByName: r.created_by_name || "", createdAt: r.created_at,
    // TIDY-1: made by Atlas's Open list, and what keeps it past 30 days.
    fromAtlas: require("./atlasExpiry").isFromAtlas(r), pinned: !!r.pinned_at, renamed: !!r.renamed_at,
    // FLOWS-8: a hand-kept group frozen from a list report, and the day (server/groups/reportSource.js)
    sourceReport: r.source_report || null, sourceAt: r.source_at || null,
  };
}

// A group of this org, or an audience saved before groups (no kind); null when it is neither.
const audienceRow = async (orgId, id) => (await query("SELECT * FROM audiences WHERE id=? AND org_id=?", [String(id || ""), orgId]))[0] || null;
// One group of this org, or null. A saved audience with no kind is not a group.
async function groupById(orgId, id) {
  const r = await audienceRow(orgId, id);
  return r && r.kind != null ? shapeGroup(r) : null;
}
const nameOf = async (orgId, id) => ((await audienceRow(orgId, id)) || {}).name || null;   // FIX-154
async function listGroups(orgId) {
  const rows = await require("../orgs/orgFacts").rows(orgId, ["audiences"], "SELECT * FROM audiences WHERE org_id=? AND kind IS NOT NULL ORDER BY LOWER(name)", [orgId]);
  return rows.map(shapeGroup);
}

// The SQL "the ids of this group's members", for an IN (...) anywhere: the
// group page, a figure source, a campaign, a journey's audience. A rule the
// filter refuses selects nobody, never everybody.
const NOBODY = { sql: "SELECT NULL::text AS id WHERE false", args: [] };
async function memberSql(orgId, group, depth = 0, visible = null) {   // `visible`: whose list this is read for (FIX-232)
  if (!group) return NOBODY;
  if (group.kind === "static") {
    return {
      sql: `SELECT gm.donor_id AS id FROM group_members gm
              JOIN donors gd ON gd.id = gm.donor_id AND gd.org_id = gm.org_id
             WHERE gm.org_id = ? AND gm.group_id = ? AND gd.deleted_at IS NULL AND gd.erased_at IS NULL AND gd.archived_at IS NULL`,
      args: [orgId, group.id],
    };
  }
  if (group.kind !== "dynamic") return NOBODY;
  // REPORTS-6: kept in step with a report, so its members are the report's people now.
  if (group.rules && group.rules.report) {
    const ids = await require("../reports/reportPeople").idsForRule(orgId, group.rules.report);
    return { sql: `SELECT donors.id FROM donors WHERE donors.org_id = ? AND donors.deleted_at IS NULL AND donors.erased_at IS NULL AND donors.archived_at IS NULL AND donors.id = ANY(?::text[])`, args: [orgId, ids] };
  }
  const f = await buildDonorFilter(orgId, group.rules || {}, { depth, hideArchived: true, visible });
  if (f.badRole || f.badStatus) return NOBODY;
  return { sql: `SELECT donors.id FROM donors WHERE ${f.whereSql}`, args: f.params };
}
async function memberIds(orgId, group) {
  const m = await memberSql(orgId, group);
  return (await query(m.sql, m.args)).map(r => r.id);
}
// FIX-265 · the members a journey's audience also names. `sql` is its clauses on d, from audienceClauses, with their params.
async function membersWhere(orgId, group, sql, params) {
  const m = await memberSql(orgId, group);
  return query(`SELECT d.id FROM donors d WHERE d.org_id=? AND d.deleted_at IS NULL AND d.erased_at IS NULL AND d.id IN (SELECT id FROM (${m.sql}) mw)${sql}`, [orgId, ...m.args, ...params]);
}
// FIX-21 · every group's member count in ONE statement: the count of the same
// memberSql rows memberIds returns, so a card's count is the group's own
// People figure. The rules are built side by side, then counted together.
async function memberCounts(orgId, groups) {
  if (!groups.length) return [];
  const ms = await Promise.all(groups.map(g => memberSql(orgId, g)));
  const cols = ms.map((m, i) => `(SELECT COUNT(*)::int FROM (${m.sql}) c${i}) AS n${i}`);
  const [row] = await querySetwise(`SELECT ${cols.join(", ")}`, ms.flatMap(m => m.args));
  return ms.map((_, i) => Number(row[`n${i}`]) || 0);
}
// ── GROUPS-2 · STARTER GROUPS ──────────────────────────────────────────────
// The lists a new director needs, each a rule-kept group shown with its count
// from her own data before she makes it. Asking starters leave out anyone
// marked do not solicit, do not contact or deceased, and say how many.
const STARTERS = [
  { key: "lybunt", population: "lybunt_askable", name: "Gave last year, not yet this year", term: "LYBUNT", rules: { bunt: "lybunt", solicitable: "1" }, asking: true },
  { key: "sybunt", population: "sybunt_askable", name: "Gave some year before, not last year or this year", term: "SYBUNT", rules: { bunt: "sybunt", solicitable: "1" }, asking: true },
  // FIX-49 decision 6: the one lapse rule (lapseRule.js), as the tags read it.
  { key: "lapsing", population: "lapsing_askable", name: "Lapsing: last gift 9 to 12 months ago", rules: { lifecycle: "lapsing", solicitable: "1" }, asking: true },
  { key: "lapsed", population: "lapsed_askable", name: "Lapsed: no gift in the last 12 months", rules: { lifecycle: "lapsed", solicitable: "1" }, asking: true },
  { key: "first_gift", name: "First gift this year", rules: { firstGiftThisYear: "1" } },
  { key: "monthly", population: "monthly_givers", name: "Monthly givers", rules: { monthly: "1" } },
  { key: "gave_more", name: "Gave more this year than last", rules: { gaveMore: "1" } },
  { key: "top_tenth", name: "Top tenth by lifetime giving", rules: { topTenth: "1", solicitable: "1" }, asking: true },
  { key: "awaiting_thanks", name: "Gifts waiting for a thank-you", rules: { awaitingThanks: "1" } },
  { key: "no_history", name: "No history yet", rules: { noHistory: "1" } },
  // FLOWS-7 (W-1112-Volunteers-31X): Role is Volunteer, the roster's and a rule group's own rule.
  { key: "volunteers_never_gave", name: "Volunteers who have never given", rules: { role: "volunteer", given: "never" } },
  { key: "guests_never_gave", name: "Event guests who have never given", rules: { attendedEvent: "any", given: "never" } },
  { key: "board", name: "Board members", rules: { boardMember: "1" } },
  { key: "do_not_solicit", name: "Do not solicit", rules: { doNotSolicit: "1" } },
];
const sameRules = (a, b) => JSON.stringify(normalizeRules(a).rules) === JSON.stringify(normalizeRules(b).rules);
function starterGroup(st, { withAll = false } = {}) {
  const rules = { ...st.rules };
  if (withAll) delete rules.solicitable;
  return { kind: "dynamic", rules: normalizeRules(rules).rules };
}
// Every starter with its count (and, for an asking one, how many it leaves
// out), all in one statement; a starter at 0 is hidden and counted as hidden.
// INSIGHTS-2: the counts come from one pass over the org
// (server/groups/starterCounts.js), the same rules as each starter's group.
async function starterList(orgId, groups = []) {
  const counts = await require("./starterCounts").starterCounts(orgId, STARTERS);
  const all = STARTERS.map((st) => {
    const count = counts[st.key].count;
    const leftOut = st.asking ? Math.max(0, counts[st.key].all - count) : 0;
    const added = groups.find(g => g.kind === "dynamic" && sameRules(g.rules || {}, st.rules));
    // DEFINE-1: a starter that is a registry population carries its id; the card shows its name and sentence.
    return { key: st.key, name: st.name, term: st.term || null, asking: !!st.asking, count, leftOut, population: st.population || null,
      sentence: rulesSentence(starterGroup(st).rules), addedGroupId: added ? added.id : null };
  });
  const shown = all.filter(s => s.count > 0);
  // COUNTS-1: the SYBUNT starter carries the SYBUNT report's count and why they differ.
  const syb = shown.find(s => s.key === "sybunt");
  if (syb) syb.report = await require("./starterReport").sybuntReportLine(orgId);
  return { starters: shown, hidden: all.length - shown.length };
}
const starterByKey = key => STARTERS.find(st => st.key === key) || null;

async function isMember(orgId, group, donorId) {
  const m = await memberSql(orgId, group);
  const rows = await query(`SELECT 1 FROM (${m.sql}) gx WHERE gx.id = ? LIMIT 1`, [...m.args, donorId]);
  return rows.length > 0;
}
// Every group this person is in right now, static and by rule.
// FIX-22 · in ONE statement, one EXISTS column per group (it was one query per
// group: on prod each costs a ~65ms round trip, so 12 groups were most of a
// second). The same memberSql rows isMember reads, so the answers agree.
async function membershipFlags(orgId, groups, donorId) {
  if (!groups.length) return [];
  const ms = await Promise.all(groups.map(g => memberSql(orgId, g)));
  const cols = ms.map((m, i) => `EXISTS (SELECT 1 FROM (${m.sql}) g${i} WHERE g${i}.id = ?) AS in${i}`);
  const [row] = await query(`SELECT ${cols.join(", ")}`, ms.flatMap(m => [...m.args, donorId]));
  return ms.map((_, i) => !!(row && row[`in${i}`]));
}
async function groupsFor(orgId, donorId, groups) {
  const all = groups || await listGroups(orgId);
  const flags = await membershipFlags(orgId, all, donorId);
  return all.filter((_, i) => flags[i]);
}

// ── "JOINS A GROUP" FOR A GROUP BY RULE ─────────────────────────────────────
// A group by rule has no add button to fire from, so joining is noticed by
// comparing today's members with the last look (group_sweep_seen). That table
// is the sweep's memory only; who is in the group is always the live rule.
// A sentinel row marks that a starting line was taken, so the first look at a
// group records who is already in it and fires on nobody.
const BASELINE = "__baseline__";
// FIX-211: a group kept in step with a report has a mark of its own, because "did not give over $1,000" and "gave $500 to
// $1,000" now read what is left after refunds, which lets people in who did nothing. With no such mark yet, the next look
// takes a fresh starting line and fires on nobody. The old mark is not kept beside it: a server still running the code
// before this one finds none, takes its own line and clears this mark with it, so the look after that is a first look again
// and not two rules compared with each other. Change this word whenever what a report's rule means changes.
// FIX-156 changed it, and gave it to the two rules about thanks: a gift whose tax letter was marked sent waits for its thank-you again.
// FIX-227 changed it: a report on one fund now reads a refund of a split gift off each of its funds.
// FIX-124 changed it, and gave it to the two rules about a campaign: a gift that only says a campaign's name counts for that campaign alone,
// and one renamed earlier keeps its gifts, so who gave and who did not reads differently the day it ships.
const BASELINE_REPORT = "__baseline_5__";
const baselineMark = g => (g.rules && (g.rules.report || g.rules.where || g.rules.groupId || g.rules.awaitingThanks || g.rules.gaveCampaign || g.rules.notGaveCampaign || g.rules.unthankedOver !== undefined) ? BASELINE_REPORT : BASELINE);   // or the list's own filter or a group inside another, which can be one of those
const hasBaseline = async g => (await query(`SELECT 1 FROM group_sweep_seen WHERE group_id=? AND donor_id=?`, [g.id, baselineMark(g)])).length > 0;
async function baselineGroup(orgId, group, today = "") {
  const ids = await memberIds(orgId, group);
  // FIX-45: one statement for the whole starting line. One insert per member
  // was 1,238 round trips on a freshly seeded Harborlight, all inside the
  // first gift's request, which is how a check confirm took 30 seconds.
  // FIX-211: the old line goes in the same statement, so nobody looking at that moment finds an empty one and calls
  // everybody new.
  const line = [baselineMark(group), ...ids];
  await query(`WITH gone AS (DELETE FROM group_sweep_seen WHERE org_id=? AND group_id=? AND NOT (donor_id = ANY(?::text[])))
               INSERT INTO group_sweep_seen (org_id, group_id, donor_id, seen_on)
               SELECT ?, ?, x, ? FROM unnest(?::text[]) AS x
               ON CONFLICT (group_id, donor_id) DO NOTHING`, [orgId, group.id, line, orgId, group.id, today || "", line]);
  return ids.length;
}
// The groups by rule that an armed "joins a group" journey watches.
async function watchedDynamicGroups(orgId) {
  const rows = await query(
    `SELECT DISTINCT trigger_filters->>'groupId' AS gid FROM cultivation_templates
      WHERE org_id=? AND trigger_key='joined_group' AND journey_enabled=true AND archived_at IS NULL
        AND trigger_filters->>'groupId' IS NOT NULL`, [orgId]);
  const out = [];
  for (const r of rows) {
    const g = await groupById(orgId, r.gid);
    if (g && g.kind === "dynamic") out.push(g);
  }
  return out;
}
// FIX-265 · SOMEBODY JOINED. The one place a person is marked seen, for the change that put them there and for the hourly look.
// The journey starts first and the mark is written after it, holding the person's own journey lock, so a start that fails leaves them
// not yet seen (this throws, and whoever called looks again) and two looks at once start one journey. Answers whether this call marked
// them. `crossing`: { door, actor } also writes the readout's line, one for each join, in the same statement as the mark.
async function join(orgId, groupId, donorId, { today = "", fire = null, crossing = null } = {}) {
  const mark = async () => (await query(
    `WITH seen AS (INSERT INTO group_sweep_seen (org_id, group_id, donor_id, seen_on) VALUES (?,?,?,?)
                   ON CONFLICT (group_id, donor_id) DO NOTHING RETURNING org_id, group_id, donor_id)
     ${crossing ? `, line AS (INSERT INTO group_crossings (id, org_id, group_id, donor_id, door, created_by, created_by_name)
                   SELECT ?, org_id, group_id, donor_id, ?, ?, ? FROM seen)` : ""}
     SELECT donor_id FROM seen`,
    [orgId, groupId, donorId, today || "", ...(crossing ? [newId("gx"), crossing.door, crossing.actor.id, crossing.actor.name] : [])])).length > 0;
  if (typeof fire !== "function") return mark();
  return require("../shared/personLock").withPersonLock("journey", orgId, donorId, async () => {
    if ((await query(`SELECT 1 FROM group_sweep_seen WHERE group_id=? AND donor_id=?`, [groupId, donorId])).length) return false;
    const r = await fire(donorId, groupId);
    if (r && (r.reason === "error" || r.reason === "engine_not_mounted")) throw new Error(r.detail || r.reason);
    return mark();
  });
}
// FIX-265: whoever of these is in a watched group is marked seen, and nothing starts: a merge, or its Undo, put together what was
// already so. Nothing to ask when no journey watches a group.
async function settle(orgId, donorIds) {
  const ids = [...new Set((donorIds || []).filter(Boolean))];
  if (!ids.length) return;
  for (const g of await watchedDynamicGroups(orgId)) {
    if (!(await hasBaseline(g))) continue;   // the next look takes its starting line, with them in it
    const m = await memberSql(orgId, g);
    await query(`INSERT INTO group_sweep_seen (org_id, group_id, donor_id, seen_on)
                 SELECT ?, ?, gx.id, '' FROM (${m.sql}) gx WHERE gx.id = ANY(?)
                 ON CONFLICT (group_id, donor_id) DO NOTHING`, [orgId, g.id, ...m.args, ids]);
  }
}
// Look again, at every member (the hourly look). `fire(donorId, groupId)` is called once for each person who is newly in.
// FIX-265: THE LOOK NEVER GETS AHEAD OF A CHANGE STILL WAITING ITS TURN. Whether somebody joined today or was already so (a file, an
// Undo) is known by the change's own step, so whoever has one waiting is left to it. A door gathers people for a moment before it
// writes that step (afterChangeSoon), so the look waits that long and asks again before it starts anybody. When a file's step was
// given up on, its people are marked and nothing starts.
async function dynamicJoins(orgId, { today = "", fire } = {}) {
  let fired = 0;
  // FIX-261: a rhythm the old rule stored is put right first, as history, so nobody it moves is taken for somebody who just joined.
  const watched = await watchedDynamicGroups(orgId);
  if (watched.length) await require("../effects/returnedGifts").putRight(orgId);
  const waiting = () => require("../shared/outbox").stillToRun(orgId);
  for (const g of watched) {
    if (!(await hasBaseline(g))) { await baselineGroup(orgId, g, today); continue; }
    const seen = new Set((await query(`SELECT donor_id FROM group_sweep_seen WHERE group_id=?`, [g.id])).map(r => r.donor_id));
    const now = await memberIds(orgId, g);
    const nowSet = new Set(now);
    let fresh = now.filter(id => !seen.has(id));
    if (fresh.length) {
      await new Promise(r => setTimeout(r, require("../effects/afterChange").COALESCE_MS + 200));
      const w = await waiting();
      if (!(await hasBaseline(g))) { await baselineGroup(orgId, g, today); continue; }   // FIX-170: a fund merge took the line away while this looked
      fresh = fresh.filter(id => !w.waiting.has(id));
      for (const id of fresh) {
        // One person's trouble never keeps the rest from starting; they are not marked, so the next look tries again.
        try {
          if (await join(orgId, g.id, id, { today, fire: w.quiet.has(id) ? null : fire }) && typeof fire === "function" && !w.quiet.has(id)) fired++;
        } catch (e) { console.error(`[journey] joined_group for ${id}, tried again at the next look:`, e.message); }
      }
    }
    // Somebody who left is forgotten, so coming back in is a join again.
    for (const id of seen) {
      if (id !== baselineMark(g) && !nowSet.has(id)) await query(`DELETE FROM group_sweep_seen WHERE group_id=? AND donor_id=?`, [g.id, id]);
    }
  }
  return fired;
}

// IMPORT-6 · EVERYONE · DONORS · CONTACTS. ?roleCounts=1 answers the three
// counts under the same filters (contacts are everyone who is not a donor, so
// they are never counted as donors); role=auto is Donors once the org has a
// donor and Everyone before, so a people-only import opens on its people.
// `build` is the list's own filter builder, given a query.
async function directoryRoles(orgId, q, build) {
  let roleCounts = null, role = q.role, everyoneFilter = null;
  if (String(q.roleCounts || "") !== "1" && role !== "auto") return { roleCounts, role, everyoneFilter };
  // LIST-5: the three counts in one pass. Donors is Everyone's own WHERE with
  // the donor predicate (the same SQL role=donor adds), and Contacts is
  // everyone else, so one grouped count answers all three. A search's match
  // ran once per count, and again for the page's total; now it runs once here.
  const PT = await personTypeMod();
  // SPEED-5: the list opened with no search and no filter asked the org's own count (auto, below) and this one in the same
  // words; then it is this one, read once.
  const EVERYONE = require("../../shared/numbers/everyone").EVERYONE("donors");
  const f = await build({ ...q, role: "" });
  const bad = f.badFilter || f.badRole || f.badStatus;
  const whole = !bad && f.whereSql === `org_id = ? AND ${EVERYONE}` && f.params.length === 1 && f.params[0] === orgId;
  const counted = (async () => {
    if (bad) return null;
    const [r] = await query(`SELECT COUNT(*) AS everyone, COUNT(*) FILTER (WHERE ${IS_DONOR("")}) AS donors FROM donors WHERE ${f.whereSql}`, f.params);
    everyoneFilter = f;
    return { everyone: parseInt(r.everyone, 10), donors: parseInt(r.donors, 10) };
  })();
  // WALKB-1: a search finds everyone. Home names organizations and contacts
  // too, and a name Home shows must never be one the Donors search cannot find.
  if (role === "auto" && String(q.search || "").trim()) role = "";
  // FLAKE-5: Guest of, Introduced by and Brought people in search Everyone too (connections.namesConnection).
  if (role === "auto" && require("../donors/connections").namesConnection(q.where)) role = "";
  // the org's own donors, not this search's: the view she opens on does not hop as she types
  const auto = role !== "auto" ? null : whole ? counted.then(c => [{ c: c.donors }])
    : query(`SELECT COUNT(*) AS c FROM donors WHERE org_id=? AND ${EVERYONE} AND ${IS_DONOR("")}`, [orgId]);   // POLISH-13: Everyone's one rule
  const [c, a] = await Promise.all([counted, auto]);
  if (c) roleCounts = { everyone: c.everyone, donors: c.donors, contacts: c.everyone - c.donors };
  if (a) role = parseInt(a[0].c, 10) > 0 ? "donor" : "";
  return { roleCounts, role, everyoneFilter };
}

// LIST-5: the page's total, read off the role counts when they were counted
// under the same filters (Everyone, Donors, Contacts); null for any other role.
function totalFromRoleCounts(roleCounts, role) {
  if (!roleCounts) return null;
  const r = String(role || "");
  return r === "" ? roleCounts.everyone : r === "donor" ? roleCounts.donors : r === "contact" ? roleCounts.contacts : null;
}

module.exports = {
  directoryRoles, totalFromRoleCounts,
  baselineGroup, hasBaseline, dynamicJoins, watchedDynamicGroups, join, settle,
  DONOR_SORTS, DONOR_SCORE_COLS, PEOPLE_ROLES, RULE_KEYS, KINDS, ACTIVE_RECURRING_STATUSES, eventGuestSql, volunteerSql, EVENT_GUEST_KINDS,
  STARTERS, starterList, starterByKey, starterGroup,
  buildDonorFilter, normalizeRules, rulesSentence, groupById, nameOf, listGroups, memberSql, memberIds, membersWhere, memberCounts, isMember, groupsFor, shapeGroup,
};
