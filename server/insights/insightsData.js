// insightsData.js · INSIGHTS-1. Reads one org's rows and hands them to the
// pure engine (insights.js). Reads only: a GET that shows cards writes nothing.
//
// The same gift set every surface counts: the org's gifts of people who are
// not deleted and not sample rows. A gift she marked "Not a gift" is no longer
// a gift row (it sits in the trash, insight_reviews says why), so it counts
// nowhere, here included.
//
// INSIGHTS-2: computeFor runs on the worker (server/insights/store.js stores
// its answer with the fingerprint it was built from); insightsFor and
// ladderMap read the stored answer and never compute.
"use strict";
const { lazy } = require("../shared/lazy");   // FIX-304: each is looked up once, when it is first needed
const meetings = lazy(() => require("../donors/meetings"));
const orgFacts = lazy(() => require("../orgs/orgFacts"));
const store = lazy(() => require("./store"));
const { query } = require("../../db");
const insights = require("./insights"), PW = require("../core/propertyWords");
const { IS_PROPERTY } = require("../money/creditTypes");

// `only`: some people's rows and no household (FIX-232: somebody read on their own).
async function rowsFor(orgId, only = null) {
  // HONEST-15: the gifts waiting to be thanked (what each is worth after refunds), and who somebody here has talked with
  const [{ cents: waitingCents, since: thanksSince }, talked] = await Promise.all([require("../../shared/numbers/mayAsk").waitingGifts(query, orgId), meetings().talkedWith(query, orgId)]);
  const [people, households, gifts, pledges, installments, programs, funds, org, reviews, links, outcomes, imports] = await Promise.all([
    query(`SELECT id, name, kind, salutation, contact_name, email, spouse_name, household_id, assigned_to_name, deceased, do_not_contact, do_not_solicit, is_sample, ${require("./channel").COLUMNS.replace("email, ", "")}, deleted_at, erased_at,
                  ROUND(COALESCE(total_giving, 0) * 100)::bigint AS lifetime_cents,
                  -- MOPUP-2: the total a file stated (FEEL-1's imported_import_id), so a Grow move never calls them new
                  CASE WHEN imported_import_id IS NOT NULL THEN ROUND(COALESCE(imported_total, 0) * 100)::bigint ELSE 0 END AS stated_cents,
                  imported_import_id, imported_through,
                  -- MOPUP-3: the rest of the stated history, the ask's base (shared/numbers/statedAsk.js)
                  CASE WHEN imported_import_id IS NOT NULL THEN imported_gift_count END AS stated_count,
                  CASE WHEN imported_import_id IS NOT NULL THEN ROUND(COALESCE(imported_last_gift_amount, 0) * 100)::bigint ELSE 0 END AS stated_last_cents,
                  CASE WHEN imported_import_id IS NOT NULL THEN LEFT(imported_first_gift_date::text, 10) END AS stated_first,
                  CASE WHEN imported_import_id IS NOT NULL THEN LEFT(imported_last_gift_date::text, 10) END AS stated_last
             FROM donors WHERE org_id=? AND deleted_at IS NULL AND erased_at IS NULL AND COALESCE(is_sample,false)=false AND (?::text[] IS NULL OR id = ANY(?::text[]))
            ORDER BY total_giving DESC NULLS LAST, id`, [orgId, only, only]),   // one order; the household's main person is put first below
    query(`SELECT id, name, primary_donor_id FROM households WHERE org_id=?`, [orgId]),
    // FIX-81 item 3: a gift is worth what is left of it after a refund (shared/numbers/refunds.js), in every ask and sum here
    query(`SELECT g.id, g.donor_id, ${require("../../shared/numbers/refunds").NET_AMOUNT("g")} AS amount, g.date::text AS date, g.memo, g.notes, g.campaign, g.payment_method, g.gift_type, g.type,
                  ${require("../../shared/numbers/thanks").THANKED("g")} AS thanked,   -- FIX-85: "thanked" is said only where it is on record
                  g.tribute_type, g.tribute_name, g.import_id, g.pledge_id, e.name AS event_name, g.giving_source_id, g.stripe_payment_id, g.amount_asked_at, g.amount_confirmed_at, ${PW.PROPERTY("g")} AS property,
                  -- PLEDGES-2: the fund the gift is booked to (fundSplit's rule: restricted is a designation)
                  NULLIF(g.fund_id, '') AS fund_id, rf.name AS restricted_fund,
                  -- FLOWS-3: the gift's own fund, restricted or not, for the words that name it
                  af.name AS own_fund
             FROM gifts g LEFT JOIN events e ON e.id = g.event_id AND e.org_id = g.org_id
             LEFT JOIN fin_funds rf ON rf.id = g.fund_id AND rf.org_id = g.org_id AND rf.restricted = true
             LEFT JOIN fin_funds af ON af.id = g.fund_id AND af.org_id = g.org_id
            WHERE g.org_id=? AND COALESCE(g.is_sample,false)=false AND (?::text[] IS NULL OR g.donor_id = ANY(?::text[]))
              AND ${require("../../shared/numbers/money").NOT_REFUNDED("g")}   -- FLOWS-11 (W-1113-Finance-27X): a gift refunded in full is no one's first gift, last gift or ask
            `, [orgId, only, only]),
    // FIX-60: made_on is the day the pledge was made, as the lapse rule reads it
    // (lapseRule.js), so a pledge made in the last 12 months is giving activity.
    query(`SELECT p.id, p.donor_id, p.amount, p.due_date::text AS due_date, p.status, p.frequency, p.installment_count, p.notes, p.gift_type,
                  LEAST(${require("../../shared/numbers/orgTime").orgDayTextSql("p.created_at", "p.org_id")}, NULLIF(LEFT(p.due_date::text, 10), ''),
                        (SELECT MIN(NULLIF(LEFT(pi.due_date::text, 10), '')) FROM pledge_installments pi WHERE pi.pledge_id = p.id AND pi.org_id = p.org_id)) AS made_on,
                  COALESCE(${require("../../shared/numbers/pledges").PAID_OF("p")}, 0) AS paid
             FROM pledges p WHERE p.org_id=? AND COALESCE(p.is_shell,false)=false AND (?::text[] IS NULL OR p.donor_id = ANY(?::text[]))`, [orgId, only, only]),
    query(`SELECT pledge_id, seq, due_date::text AS due_date, amount, paid_gift_id FROM pledge_installments WHERE org_id=? ORDER BY pledge_id, seq`, [orgId]),
    query(`SELECT name FROM programs WHERE org_id=?`, [orgId]).catch(() => []),
    query(`SELECT name FROM fin_funds WHERE org_id=?`, [orgId]).catch(() => []),
    query(`SELECT name, giving_level_mid_cents, giving_level_major_cents, vocabulary_json FROM orgs WHERE id=?`, [orgId]),
    query(`SELECT gift_id, decision FROM insight_reviews WHERE org_id=?`, [orgId]),
    query(`SELECT network_key, decision FROM insight_links WHERE org_id=?`, [orgId]),
    query(`SELECT DISTINCT ON (kind, item_key) kind, item_key, state, until::text AS until FROM insight_outcomes WHERE org_id=? ORDER BY kind, item_key, created_at DESC`, [orgId]),
    query(`SELECT id, name FROM imports WHERE org_id=?`, [orgId]),
  ]);
  // One order for a household's people: its main person, then who gave most (householdExport.js's rule). The first of them is
  // the one its move starts with, and with no order the database could put a different one first on the next read.
  const main = new Set(households.map(h => h.primary_donor_id).filter(Boolean));
  people.sort((a, b) => main.has(b.id) - main.has(a.id));   // a stable sort: the rest keep the order they were read in
  await require("../core/livingSpouse").greetable(orgId, people);   // FIX-302
  const inst = new Map();
  for (const i of installments) (inst.get(i.pledge_id) || inst.set(i.pledge_id, []).get(i.pledge_id)).push(i);
  return {
    // NUMBERS-4: the ladder's major line is the org's Giving levels cut (shared/numbers/tags.js).
    org: { name: org[0] && org[0].name, cuts: require("../../shared/numbers/tags").cutsOf(org[0]), fiscalStartMonth: org[0] ? require("../../shared/numbers/orgTime").orgFiscalStartMonth(org[0]) : 7 },
    people: only ? people.map(p => ({ ...p, household_id: null })) : people, households: only ? [] : households, talked,
    gifts: gifts.map(({ property, ...g }) => (property ? { ...g, given: PW.named(property) } : g)).map(g => (waitingCents.has(g.id) ? { ...g, waiting: true, waiting_cents: waitingCents.get(g.id), waiting_since: thanksSince } : g)),
    pledges: pledges.map(p => ({ ...p, installments: inst.get(p.id) || [] })),
    // PLEDGES-2: a fund is named from the fund a gift is booked to, never from its memo
    // (W-1107-Finance-20X: the move credited a fund the money was not in).
    programs: programs.map(r => r.name).filter(n => n && !/^general/i.test(n)),
    fundNames: funds.map(r => r.name).filter(Boolean),
    reviewed: Object.fromEntries(reviews.map(r => [r.gift_id, r.decision])),
    linksDismissed: new Set(links.map(r => r.network_key)),
    outcomes: outcomes.map(o => ({ ...o, item_key: `${o.kind}:${o.item_key}` })),
    imports: Object.fromEntries(imports.map(r => [r.id, r.name])),
  };
}

// NUMBERS-5: whose Room to give is known, for the people an ask could step up
// (their own last three rising, or in a household, whose unit's might): the
// cards hold a rising unit at its level until it is, as the profile does.
async function roomKnownFor(orgId, rows) {
  const ASK = require("../../shared/numbers/ask");
  await ASK.ready;
  const own = new Map();
  for (const g of rows.gifts) if (g.date) (own.get(g.donor_id) || own.set(g.donor_id, []).get(g.donor_id)).push(g);
  const ids = rows.people.filter(p => own.has(p.id) && (p.household_id || ASK.rising(own.get(p.id)))).map(p => p.id);
  return ASK.roomKnown(query, orgId, ids);
}

// The org's Insights inputs as one string: any write to a gift, pledge, person
// or an Insights decision changes it. INSIGHTS-2: server/insights/store.js
// stores each build with the fingerprint read before its rows.
// ASKS-2: the engine's own version is part of the fingerprint, so a build
// that changes what Insights says (an ask, a button's words) makes every
// answer stored before it stale, and the next read rebuilds it. Without it the
// day's answer built on the old code stayed "fresh" until a gift moved
// ("Create tasks for Nov 1" and a $75,000 ask after the fix was live).
// Bump it whenever computeInsights' output changes for the same rows.
const ENGINE = "fix301-fix300-2026-12-29";   // FIX-301: the words for a donor name stock and goods. FIX-300: a new year calls nobody late, and the year-end card counts one December. HOUSEHOLD-ORDER-1: a household starts with its main person, then who gave most. FIX-159: nobody in a household marked do not ask for money is a move that asks. FIX-92: nobody is asked while a gift of theirs is on its way. FIX-85: a call needs a number, an ask on record holds the next, a running monthly gift is never slipping. FIX-81: a gift partly refunded counts at what is left. HONEST-16: an amount nobody confirmed is at no stake. HONEST-15: nobody held for a thank-you is asked. NUMBERS-11: a move counts gifts, not days, and names each gift of a day (was flows14-2026-11-16)
async function fingerprint(orgId) {
  // FIX-96: read when one of the tables it names changes, not on every open; its answer is the same words either way.
  const [f] = await orgFacts().rows(orgId, ["gifts", "pledges", "donors", "insight_outcomes", "insight_reviews", "insight_links", "orgs"], `SELECT
      (SELECT COUNT(*)::text || ':' || COALESCE(SUM(amount),0)::text || ':' || COALESCE(MAX(created_at)::text,'')
              -- HONEST-15: a thank-you marked (or taken back) changes who may be asked
              || ':' || COUNT(amount_asked_at)::text || ':' || COUNT(amount_confirmed_at)::text   -- HONEST-16
              || ':' || COALESCE(md5(STRING_AGG(${PW.PROPERTY("gifts")}::text, '' ORDER BY id) FILTER (WHERE ${IS_PROPERTY("gifts")})), '')   -- FIX-301: what stock and goods are called. FIX-96: only those are put in order, never every gift
              || ':' || COUNT(thanked_at)::text || ':' || COALESCE(MAX(thanked_at)::text,'') FROM gifts WHERE org_id=?) AS g,
      (SELECT COUNT(*)::text || ':' || COALESCE(MAX(updated_at)::text,'') FROM pledges WHERE org_id=?) AS p,
      -- ONE-MOVE-1: a person moved to the trash (or back) changes the answer, whatever updated_at says; ERASE-2: so does an erasure
      (SELECT COUNT(*)::text || ':' || COALESCE(MAX(updated_at)::text,'') || ':' || COUNT(*) FILTER (WHERE deleted_at IS NOT NULL)::text || ':' || COUNT(erased_at)::text FROM donors WHERE org_id=?) AS d,
      (SELECT COUNT(*)::text FROM insight_outcomes WHERE org_id=?) || ':' || (SELECT COUNT(*)::text FROM insight_reviews WHERE org_id=?)
        || ':' || (SELECT COUNT(*)::text FROM insight_links WHERE org_id=?) AS i,
      -- FLOWS-4 (W-1109-Atlas-11X): the settings Insights reads (Giving levels,
      -- the year's start, in the vocabulary). Saving them left the stored answer "fresh" on the old
      -- cut points, so the Major rung and Atlas kept the old level.
      (SELECT COALESCE(giving_level_mid_cents::text,'') || ':' || COALESCE(giving_level_major_cents::text,'') || ':' || md5(COALESCE(vocabulary_json::text,''))
         FROM orgs WHERE id=?) AS s`, [orgId, orgId, orgId, orgId, orgId, orgId, orgId]);
  const talks = await meetings().talksMark(query, orgId);   // HONEST-15 item 3: a conversation logged can make a legacy one due
  return `${f.g}|${talks}|${f.p}|${f.d}|${f.i}|${f.s || ""}|${ENGINE}`;
}

// INSIGHTS-2: the whole-org computation, run by the worker's build
// (server/insights/store.js), never by a request.
async function computeFor(orgId, asOf, extra = {}, only = null) {
  const rows = await rowsFor(orgId, only);
  // FIX-85: each person's newest ask on record (mayAsk.js), and who has a monthly gift that still goes through: a running
  // monthly plan (recurringPlans.js) whose card isn't failing.
  const [lastAsks, coming, plans] = await Promise.all([require("../../shared/numbers/mayAsk").lastAsks(query, orgId, asOf), require("../../shared/numbers/mayAsk").comingGifts(query, orgId),   // FIX-92
    query(`SELECT DISTINCT p.donor_id AS id FROM ${require("../../shared/numbers/recurringPlans").PLANS("?")} p WHERE p.org_id = ? AND p.running AND p.standing <> 'past due' AND p.donor_id IS NOT NULL`, [asOf, asOf, orgId])]);
  const monthly = new Set(plans.map(r => r.id));
  await insights.ready;   // SWEEP-1: the greeting (shared/greeting.js) and the one ask rounding (shared/smartAmounts.js)
  const roomKnown = await roomKnownFor(orgId, rows);
  return insights.computeInsights({ ...rows, asOf, roomKnown, lastAsks, coming, monthly, ...extra });
}
// INSIGHTS-2: a request reads the stored answer (store.read: { result, stale,
// preparing }). TEST_MODE reads wait for the queued build, so a suite reads
// what it just wrote; a production read never waits.
async function insightsFor(orgId, asOf, { explicitDay = false } = {}) {
  const STORE = store();
  const wait = String(process.env.TEST_MODE || "") === "1" ? STORE.TEST_WAIT_MS() : 0;
  return STORE.read(orgId, asOf, { waitMs: wait, explicitDay });
}
// LOAD-2: the same read for some people only (peopleParts.js: their units and moves), and for the deck alone.
const waitOf = STORE => (String(process.env.TEST_MODE || "") === "1" ? STORE.TEST_WAIT_MS() : 0);
async function insightsForPeople(orgId, asOf, ids, { explicitDay = false } = {}) {
  const STORE = store();
  return STORE.readPeople(orgId, asOf, ids, { waitMs: waitOf(STORE), explicitDay });
}
async function insightsDeck(orgId, asOf, { explicitDay = false } = {}) {
  const STORE = store();
  return STORE.readHead(orgId, asOf, { waitMs: waitOf(STORE), explicitDay });
}
// donorId -> { rung, status, planned, signals } for the list and the profile
// (empty while the org's first Insights are being prepared). FIX-232: `user` limited to their own people gets those people
// only, and somebody whose household isn't theirs sits where their own giving puts them, as somebody in no household does.
async function ladderMap(orgId, asOf, ids = null, user = null) {
  const PF = require("../auth/portfolio");
  if (PF.isScoped(user)) {
    const list = ids || await PF.everybodyOf(user, orgId);
    const p = list.length ? (await insightsForPeople(orgId, asOf, list)).result : null;
    if (!p) return new Map();
    const out = new Map(list.filter(id => p.unitOf(id)).map(id => [id, p.unitOf(id)]));
    const far = [...await (await PF.apart(user, orgId, list)).andCounted(new Map([...out].map(([id, u]) => [id, u.ids])))].filter(id => out.has(id));
    if (far.length) for (const u of (await computeFor(orgId, asOf, { lastDated: p.coverage.lastDated }, far)).units) out.set(u.lead, u);
    return out;
  }
  if (ids) {   // LOAD-2: a page's people, from their parts
    const p = (await insightsForPeople(orgId, asOf, ids)).result;
    return new Map(p ? ids.filter(id => p.unitOf(id)).map(id => [id, p.unitOf(id)]) : []);
  }
  const r = (await insightsFor(orgId, asOf)).result;
  const out = new Map();
  if (r) for (const u of r.units) for (const id of u.ids) out.set(id, u);
  return out;
}

module.exports = { rowsFor, fingerprint, computeFor, insightsFor, insightsForPeople, insightsDeck, ladderMap };
