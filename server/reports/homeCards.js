// server/reports/homeCards.js · HOME-7 items 2 to 5. WHAT HOME'S PANEL, CARDS AND RAIL READ.
//
//   GET /home/cards   one read, in Home's rail bundle (client/src/lib/homeReads.js RAIL_READS), so
//                     the rail draws once and starts nothing after Home's first paint (HOME-4):
//
//   thankYous    the gifts waiting to be thanked (shared/numbers/thankBacklog.js, the one rule the
//                rail card, the Thank-yous tab and Reports read), oldest first, and the oldest's age
//   finished     FIX-108: how many of the last 30 days' gifts are thanked, receipted and on the books, and the
//                first five that aren't, each with its reason and its one step (shared/numbers/finishedGifts.js)
//   recentGifts  every gift dated in the last 7 days (figureSources `gifts`, the Giving report's
//                source), newest first, each Thanked, Receipted or To thank by the same rule
//   major        only when the org has Major Gifts turned on (NAV-2, orgs.nav_layout), and only for an
//                admin or staff with the Major gifts tick (ACCESS-4, server/auth/roleRules.js): the Major
//                Gifts page's own figures (GET /major-gifts/dashboard), the assigned people at each
//                `donors.stage` (figureSources `pipeline-stage`'s rule), and the three people with an
//                open ask or a planned next move, soonest or most overdue first (majorNext.js, HOME-8)
//   yearEnd      given since Nov 1, every fund (givingBetween), against last year by the same date;
//                a goal bar only when a running goal is named for year-end
//   retention    computeRetentionRate, this fiscal year and last (the Retention report's number)
//   connections  each connected app's badge (HONEST-3, server/connections/checks.js badgeOf) and its
//                last real activity
//   today        today's meetings on her calendar, each with what the person gave this fiscal year
//
// Read only. Nothing here writes, and nothing sends.
"use strict";
const TB = require("../../shared/numbers/thankBacklog");
const GB = require("../../shared/numbers/givingBetween");
const FY = require("../../shared/numbers/fiscalYear");
const { THANKED } = require("../../shared/numbers/thanks");
const { methodValue } = require("../../shared/giftMethods.js");

const money = cents => "$" + Math.round((Number(cents) || 0) / 100).toLocaleString("en-US");
const DAY = 86400000;
const civil = s => String(s || "").slice(0, 10);
const daysBetween = (a, b) => Math.round((Date.UTC(...b.split("-").map((x, i) => Number(x) - (i === 1 ? 1 : 0))) - Date.UTC(...a.split("-").map((x, i) => Number(x) - (i === 1 ? 1 : 0)))) / DAY);
const addDays = (d, n) => new Date(Date.UTC(...d.split("-").map((x, i) => Number(x) - (i === 1 ? 1 : 0))) + n * DAY).toISOString().slice(0, 10);

// Major Gifts is on for an org when its sidebar names it visible (NAV-2: off until the org adds it).
const majorOn = saved => {
  let layout = saved;
  if (typeof layout === "string") { try { layout = JSON.parse(layout); } catch { layout = null; } }
  return Array.isArray(layout) && layout.some(r => r && r.id === "majorgifts" && r.visible !== false);
};

// Year-end so far: since the latest Nov 1, to today (or Dec 31, once the season has passed).
function yearEndSpan(today) {
  const y = Number(today.slice(0, 4)), inSeason = today.slice(5) >= "11-01";
  const from = `${inSeason ? y : y - 1}-11-01`, to = inSeason ? today : `${y - 1}-12-31`;
  const ly = n => `${Number(n.slice(0, 4)) - 1}${n.slice(4)}`;
  return { from, to, lastFrom: ly(from), lastTo: ly(to), inSeason, daysLeft: inSeason ? daysBetween(today, `${y}-12-31`) : 0 };
}

async function thankYous(query, orgId, today, since) {
  const [all, { rows }, writing] = await Promise.all([TB.backlog(query, orgId, since), TB.waitingOlderThan(query, orgId, since, today), require("../shared/outbox").waitingFor(orgId, "thankYouDraft", 0)]);
  const undrafted = Math.max(0, all.n - all.drafted - (all.aside || 0));
  const oldest = rows[0] ? civil(rows[0].date) : null;
  const oldestDays = oldest ? Math.max(0, daysBetween(oldest, today)) : null;
  return {
    n: all.n, cents: all.cents, drafted: all.drafted, since, oldest, oldestDays,
    before: { ...all.before, sentence: TB.beforeWords(all) },   // FIX-86 item 1: gifts from before Steward still to thank, said beside a 0
    // TRUST-3 item 2: the tab counts what it opens, the drafts ready (the list's own headline, backlog().ready);
    // the gifts still waiting with no draft are their own line, and their figure opens exactly them.
    ready: all.ready, undrafted,
    onTheWay: Math.min(undrafted, writing.filter(w => String(w.gift_date || "") >= String(since)).length),   // FIX-85 item 3: of those, the ones being written now
    undraftedSource: { key: "unthanked", params: { since, undrafted: true } },
    source: { key: "unthanked", params: { since } }, definition: TB.SENTENCE,
    sentence: all.n ? `Gifts since ${require("../../shared/numbers/orgTime").formatCivil(since)} with no thank-you yet. The oldest is ${oldestDays === 0 ? "from today" : oldestDays === 1 ? "1 day" : `${oldestDays} days`}${oldestDays === 0 ? "" : " old"}.` : all.before.n ? TB.beforeWords(all) : "Every gift has its thank-you.",
    rows: rows.slice(0, 50).map(r => ({ id: r.id, donorId: r.donor_id, name: r.name, date: civil(r.date), cents: Math.round(Number(r.amount) * 100), fund: r.fund || null })),
  };
}

async function recentGifts(query, orgId, today, since) {
  const FS = require("../figures");
  const source = { key: "gifts", params: { from: addDays(today, -6), to: today } };
  const f = await FS.figure(orgId, source, {}, { page: 1, pageSize: 50 });
  const gifts = ((f && f.rows) || []).filter(r => Number(r.amount) > 0);
  const ids = gifts.map(r => r.id);
  // FIX-130: each gift's status is the one rule's (shared/numbers/thanks.js, thankBacklog.js), read from columns that exist.
  // This asked for two that don't, a catch hid the refusal, and every gift read "To thank". A read that fails is logged and
  // says nothing: "To thank" is never said because Steward couldn't look.
  const st = ids.length ? await query(
    `SELECT g.id, ${TB.WAITING("g", "d")} AS waiting, ${THANKED("g")} AS thanked, g.refunded_in_full IS TRUE AS refunded, g.payment_method,
            (g.recurring_subscription_id IS NOT NULL OR g.offline_plan_id IS NOT NULL) AS monthly,
            EXISTS (SELECT 1 FROM receipts r WHERE r.org_id = g.org_id AND r.gift_id = g.id AND r.type = 'gift' AND r.voided_at IS NULL) AS receipted
       FROM gifts g JOIN donors d ON d.id = g.donor_id AND d.org_id = g.org_id WHERE g.org_id = ? AND g.id = ANY(?)`, [since, orgId, ids])
    .catch(e => { console.error("[home/cards] recent gifts, thanked or not:", e.message); return []; }) : [];
  const by = new Map(st.map(r => [r.id, r]));
  const rows = gifts.map(r => {
    const s = by.get(r.id) || {};
    // TRUST-3 item 6 (fleet: "Recent gifts gift links land on the unfiltered Donors list"): a figure's rows are shaped
    // (server/figures/engine.js shapeRow: donorId, not donor_id), so every link here carried no person and opened Donors.
    return { id: r.id, donorId: r.donorId || r.donor_id || null, name: r.name, date: civil(r.date), cents: Math.round(Number(r.amount) * 100), fund: r.detail || null,
      how: s.monthly ? "Monthly" : methodValue(s.payment_method),   // the method's one name (shared/giftMethods.js); none given, none shown
      // SAFE-8: no thank-you waits for an erased person, nor (thanks.js KEPT) for a gift refunded in full. "Receipted" is a
      // gift with a receipt and no thank-you: Thank-yous still counts it, as it does every "To thank".
      status: r.erased || s.refunded ? null : s.thanked ? "Thanked" : s.receipted ? "Receipted" : s.waiting ? "To thank" : null };
  }).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  // TRUST-3 item 2: `gifts` was rows.length, the page size (50), shown as the tab's count. It is the figure's own total now.
  return { n: f ? (f.totalRows != null ? f.totalRows : rows.length) : 0, gifts: f ? (f.totalRows != null ? f.totalRows : rows.length) : 0, cents: f ? Math.round(Number(f.value || 0) * 100) : 0, source,
    definition: "Gifts recorded in the last 7 days, newest first.", rows };
}

async function major(req, query, orgId, today) {
  const r = await require("../shared/inProcess").get("/major-gifts/dashboard", { headers: req.headers, remoteAddress: req.socket && req.socket.remoteAddress });
  if (r.status !== 200) return null;
  const mg = JSON.parse(r.body);
  // LEDGER-1 item 2: the pipeline is shared/numbers/pipeline.js, the one count the board reads too
  // (every fundraiser's board here; Lapsed beside it, never in it). Each count opens `pipeline-stage`.
  const PL = await require("../../shared/numbers/pipeline").pipelineCounts(query, orgId, { scope: "all" });
  const stages = PL.stages.filter(s => s.n > 0).map(s => ({ stage: s.stage, n: s.n, source: { key: "pipeline-stage", params: { stage: s.stage } } }));
  // HOME-8: the three are people in the pipeline (an open ask or a planned next move), soonest or most overdue first.
  const next = await require("./majorNext").majorNext(query, orgId, today).catch(e => { console.error("[home/cards] major next:", e.message); return []; });
  const t = mg.tiles || {};
  return {
    fiscalLabel: mg.fiscalLabel || null,
    open: { cents: Math.round(Number((t.pipeline || {}).amount || 0) * 100), asks: (t.pipeline || {}).count || 0, people: (t.pipeline || {}).people ?? null, definition: (t.pipeline || {}).definition || null },
    yes: { cents: Math.round(Number((t.committedThisYear || {}).amount || 0) * 100), gifts: (t.committedThisYear || {}).count || 0, definition: (t.committedThisYear || {}).definition || null,
      words: require("../../shared/numbers/pipeline").closedWords((t.committedThisYear || {}).count || 0) },   // HONEST-6 item 4: the board's words
    stages, stagesDefinition: PL.definition, inPipeline: PL.inPipeline, stagesSentence: `${PL.sentence} Every fundraiser's board.`,
    lapsed: PL.lapsed ? { n: PL.lapsed, source: { key: "pipeline-stage", params: { stage: "lapsed" } } } : null,
    next,   // server/reports/majorNext.js
  };
}

async function retention(deps, orgId) {
  if (!deps.computeRetentionRate) return null;
  const now = await deps.computeRetentionRate(orgId), said = require("../../shared/numbers/retention").said(now);   // FIX-92: the words Atlas says too
  // HOME-8: thin data still has a true sentence (the counts); only the rate is held back, and it says why. FIX-92: and
  // no percent beside it, last year's included.
  const last = said.thin ? null : await deps.computeRetentionRate(orgId, { year: now.year - 1 }).catch(() => null);
  const lastRate = last && !last.thinData ? last.retentionRate : null;
  return { ...said, lastRate, source: { key: "retention", params: {} },
    sentence: said.sentence && lastRate != null ? `${said.sentence} Last year: ${lastRate}%.` : said.sentence };
}

async function yearEnd(req, query, orgId, today) {
  const s = yearEndSpan(today);
  const [now, then] = await Promise.all([GB.givingBetween(query, orgId, { from: s.from, to: s.to, today }), GB.givingBetween(query, orgId, { from: s.lastFrom, to: s.lastTo, today })]);
  let goal = null;
  try {
    const r = await require("../shared/inProcess").get("/home/annual-goal", { headers: req.headers, remoteAddress: req.socket && req.socket.remoteAddress });
    const g = r.status === 200 ? ((JSON.parse(r.body).running || []).find(x => /year[\s-]?end/i.test(x.name || "") && x.goalCents > 0)) : null;
    if (g) {
      // LEDGER-1 item 3: the goal's own raised, against its own goal, labelled; the card's big figure is
      // every gift since Nov 1, a different total, so the two are never set side by side unnamed.
      const pct = Math.round(g.raisedCents / g.goalCents * 100);
      goal = { name: g.name, goalCents: g.goalCents, raisedCents: g.raisedCents, pct, source: g.source || null,
        sentence: `${g.name}: ${money(g.raisedCents)} raised toward its ${money(g.goalCents)} goal (${pct}%)${s.daysLeft > 0 ? `, with ${s.daysLeft} days to go` : ""}. That goal counts only what is given to it; the figure above is every gift since Nov 1.` };
    }
  } catch { /* no goal bar */ }
  return { ...s, cents: now.cents, lastCents: then.cents, source: { key: "gifts", params: { from: s.from, to: s.to } }, lastSource: { key: "gifts", params: { from: s.lastFrom, to: s.lastTo } },
    sentence: `All giving since Nov 1, every fund. Last year by this date: ${money(then.cents)}.`, goal };
}

async function connections(deps, orgId) {
  const body = await require("../connections/honest").connectionsFor(deps, orgId);
  // FIX-84 item 9: the files somebody brought in are one row among the connections, named for what they are and listed
  // last. First, as "Statement imports", the row read as a heading over QuickBooks Online and Mailchimp.
  const files = c => c.kind === "statements";
  const rows = (body.cards || []).filter(c => c.connected).sort((a, b) => files(a) - files(b)).map(c => {
    const at = c.lastSyncedAt || (c.checks && c.checks[0] && c.checks[0].at) || null;
    // HONEST-5 item 2: the rail's last-read line is the card's own proof line ("Last gift read Nov 26,
    // 2:14 PM", or "Example data: …"), the words the Connections page shows, never a sync stamp of its own.
    // FIX-260: a gift from a file that waits for "Same gift?" is asked about here until it is answered
    if (files(c) && c.questions) return { id: c.id, label: "Files you brought in", state: "attention", words: `Needs you · ${c.questions.toLocaleString("en-US")} ${c.questions === 1 ? "question" : "questions"}`, reason: null, at, last: null, bucket: "needs_you", focus: "file-questions" };
    return { id: c.id, label: files(c) ? "Files you brought in" : c.label, state: c.badge ? c.badge.state : null, words: c.badge ? c.badge.words : null, reason: c.badge ? c.badge.reason : null, at,
      last: c.word ? c.word.last : null, bucket: c.word ? c.word.bucket : null };
  });
  // FIX-110: gifts Zapier or an API key sent that wait for "Same gift?", on a line only while they do.
  const api = body.apiDoor;
  return api && api.questions ? [{ id: "api", label: api.label, state: "attention", words: api.words, reason: null, at: null, last: null, bucket: "needs_you" }, ...rows] : rows;
}

async function todayMeetings(query, orgId, userId, org, today) {
  const rows = await query(`SELECT c.id, c.title, c.starts_at, c.person_ids FROM calendar_events c WHERE ${require("../../shared/numbers/giftPerson").MEETING_STANDS("c")} AND c.org_id = ? AND c.owner_user_id = ?
      AND (c.starts_at AT TIME ZONE ?)::date = ?::date ORDER BY c.starts_at`, [orgId, userId, org.timezone, today]).catch(() => []);
  const ids = [...new Set(rows.flatMap(r => r.person_ids || []))];
  const fy = FY.fiscalYearToDate(org);
  const [names, given] = ids.length ? await Promise.all([
    query(`SELECT id, name FROM donors WHERE org_id = ? AND id = ANY(?) AND deleted_at IS NULL AND erased_at IS NULL`, [orgId, ids]),
    GB.givingBetweenOf(query, orgId, { from: fy.from, to: fy.to, today: fy.today, donorIds: ids }),
  ]) : [[], new Map()];
  const nm = new Map(names.map(r => [r.id, r.name]));
  return rows.map(r => {
    // HONEST-6 item 5: "Gave $X this year" opens its gifts (the fiscal year to date, the figure's own span).
    const people = (r.person_ids || []).filter(id => nm.has(id)).map(id => ({ id, name: nm.get(id), cents: (given.get(id) || {}).cents || 0,
      source: { key: "gifts", params: { donor: id, from: fy.from, to: fy.to } } }));
    return { id: r.id, title: r.title, startsAt: r.starts_at, people };
  }).filter(m => m.people.length || m.title);
}

function mount(app, deps) {
  const { query, wrap, requireAuth } = deps;
  app.get("/home/cards", requireAuth, wrap(async (req, res) => {
    const orgId = req.user.orgId;
    const [org] = await query(`SELECT nav_layout FROM orgs WHERE id = ?`, [orgId]);
    const tz = await deps.orgTz(orgId);   // ORG_TZ_SEAM_OK
    const today = deps.orgToday(tz);
    const safe = (p, label) => p.catch(e => { console.error(`[home/cards] ${label}:`, e.message); return null; });
    const since = require("../../routes/crm").reportHooks.thanksSince(orgId);   // the day thank-yous are counted from: one read for the tab and the rows beside it
    const [ty, fin, rg, mj, ye, rt, cn, td, jobs, facts] = await Promise.all([
      safe(since.then(d => thankYous(query, orgId, today, d)), "thank-yous"),
      safe(since.then(d => require("../../shared/numbers/finishedGifts").card(query, orgId, d, req.user.userId)), "finished gifts"),
      safe(since.then(d => recentGifts(query, orgId, today, d)), "recent gifts"),
      majorOn(org && org.nav_layout) && require("../auth/roleRules").hasMajorGifts(req.user) ? safe(major(req, query, orgId, today), "major") : Promise.resolve(null),
      safe(yearEnd(req, query, orgId, today), "year-end"),
      safe(retention(deps, orgId), "retention"),
      safe(connections(deps, orgId), "connections"),
      safe(todayMeetings(query, orgId, req.user.userId, tz, today), "today"),
      safe(require("../core/bigJobs").bigJobs(query, orgId, { home: req.user.userId }), "jobs"),   // FIX-71: a big import or undo, running or just ended (FIX-84: as she left it)
      require("../core/homeFacts").homeFacts(query, orgId, req.user.userId),   // FIX-71: `pins`, how many answers she pinned
    ]);
    res.json({ today, thankYous: ty, finished: fin, recentGifts: rg, major: mj, yearEnd: ye, retention: rt, connections: cn, meetings: td, jobs: jobs || [], ...facts });
  }));
}

module.exports = { mount, yearEndSpan, majorOn, recentGifts, todayMeetings };
