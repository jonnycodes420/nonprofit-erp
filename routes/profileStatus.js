// routes/profileStatus.js · PARITY-1 Part 1. The donor profile's top block.
//
//   GET /donors/:id/status   the tags under the name, the closeness line, the
//                            at-a-glance figures, the highlights and the next
//                            action with a suggested ask. Read only.
//   GET /settings/giving-levels, PUT /settings/giving-levels (admin)
//                            the two cut points between General, Mid and Major.
//
// Every number here is a figure with a source (figureSources.js), so each tag,
// fact and highlight opens the rows it came from. Nothing is stored: the tags
// are computed from the gifts every time (donorStatus.js).
const express = require("express");
const DS = require("../server/donors/donorStatus");
const FS = require("../server/figures");
const money = require("../server/money/cents");
const drift = require("../shared/numbers/drift");
const RHY = require("../shared/numbers/rhythm");   // STATUS-1: the one rhythm
const E = require("../server/insights/engagement");
const DT = require("../server/donors/donorTags");
const { agoWords } = require("../shared/numbers/ago");   // FIX-72 item 1: the one relative day
const refusedLine = n => (n === 1 ? "One row from your import couldn't be read." : `${n} rows from your import couldn't be read.`);

const routers = { r0: express.Router() };

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const fmt = d => DS.dollars(Math.round(Number(d || 0) * 100));
const times = n => (n === 1 ? "once" : n === 2 ? "twice" : `${n} times`);
function ago(days) {
  if (days == null) return null;
  if (days < 14) return agoWords(days);
  if (days < 60) return `${Math.round(days / 7)} weeks ago`;
  if (days < 365) return `${Math.round(days / 30)} months ago`;
  const y = Math.round(days / 365);
  return y === 1 ? "a year ago" : `${y} years ago`;
}

function mount(ctx) {
const { actor, checkWriteAccess, orgTime, query, requireAdmin, requireAuth, run, wrap } = ctx;
const app = routers.r0;
let W = null;
const weights = async () => (W = W || await import("../shared/engagementWeights.js"));

// The closeness word and the facts that put them there. The word comes from
// the stored ENGAGE-1 band (closenessFor), the facts each from a source.
async function closeness(orgId, d, today, w) {
  const [score] = await query(`SELECT engagement, band FROM donor_scores WHERE org_id = ? AND donor_id = ?`, [orgId, d.id]);
  // FIX-34: their pattern is read from the gifts now (engagement.closenessNow,
  // drift.js's rule), never the stored nightly column, so this word and the
  // drift badge computed on read cannot disagree.
  const { key } = await E.closenessNow(query, orgId, d.id, today, score ? score.band : "distant");
  // SPEED-3: the figures below don't depend on each other, so they are asked
  // at once and the facts are put in the order they always had (the rhythm,
  // this fiscal year, volunteer hours, events, member, fundraiser, survey,
  // email, last contact). One after another, three of them each read the
  // person's touches again in turn, and this was the profile's slowest read.
  const ytd = { key: "donor-gifts-between", params: { donor: d.id, from: w.cyFrom, to: today } };
  const evSrc = { key: "donor-engagement-part", params: { donor: d.id, part: "events" } };
  const emailSrc = { key: "donor-engagement-part", params: { donor: d.id, part: "email" } };
  const gapSrc = { key: "donor-contact-gap", params: { donor: d.id, today } };
  const valueFact = async (source, text) => { const v = await FS.figureValue(orgId, source); const t = text(v); return t ? { text: t, source, value: v.value } : null; };
  const rhythmFact = async () => {
    if (key !== "on_track" && key !== "cooling") return null;
    const gs = await query(`SELECT LEFT(g.date,10) AS date, g.amount::text AS amount FROM gifts g WHERE g.org_id = ? AND g.donor_id = ? AND ${require("../shared/numbers/giftCount").KEPT("g")}
      AND LEFT(g.date,10) <= ? AND ${require("../shared/numbers/money").MONEY("g")}`, [orgId, d.id, today]);   // money only, as closenessNow
    const a = drift.assessDrift(gs.map(g => ({ date: g.date, amount: Number(g.amount) })), today);
    const rhythm = drift.rhythmPhrase(a);   // DEFINE-1: the rail's Giving rhythm says the same phrase
    const src = a.firstGiftDate ? { key: "donor-gifts-between", params: { donor: d.id, from: a.firstGiftDate, to: today } } : null;
    if (key === "on_track" && a.onTime && rhythm && src) return { text: `gives ${rhythm}`, source: src };
    if (key === "cooling" && a.late && a.state === "ok" && rhythm && src) return { text: `gives ${rhythm}, now ${RHY.spanBetween(a.expectedNext, today)} past their usual time`, source: src };
    return null;
  };
  const eventFact = async () => {
    const ev = await FS.figure(orgId, evSrc, {}, { pageSize: 5 });
    if (ev && ev.totalRows === 1) {
      const [e] = await query(`SELECT e.name FROM event_attendees a JOIN events e ON e.id = a.event_id AND e.org_id = a.org_id
         WHERE a.org_id = ? AND a.donor_id = ? ORDER BY e.date DESC NULLS LAST LIMIT 1`, [orgId, d.id]).catch(() => []);
      return { text: e && e.name ? `came to ${e.name}` : "came to an event", source: evSrc };
    }
    return ev && ev.totalRows > 1 ? { text: `came to ${ev.totalRows} events`, source: evSrc } : null;
  };
  const emailFact = async () => {
    const em = await FS.figure(orgId, emailSrc, {}, { pageSize: 1 });
    return em && em.totalRows > 0 ? { text: `opened or clicked ${em.totalRows === 1 ? "an email" : `${em.totalRows} emails`}`, source: emailSrc } : null;
  };
  const gapFact = async () => {
    const gap = await FS.figureValue(orgId, gapSrc);
    return gap.totalRows > 0 ? { text: `last contact ${ago(Number(gap.value))}`, source: gapSrc } : null;   // COUNTS-1: the header's word and rule
  };
  const [rhythmF, [ytdRows], ...rest] = await Promise.all([
    rhythmFact(),
    query(`SELECT COUNT(*)::int AS n FROM gifts g WHERE g.org_id = ? AND g.donor_id = ? AND ${require("../shared/numbers/giftCount").COUNTED("g")} AND LEFT(g.date,10) BETWEEN ? AND ?`, [orgId, d.id, w.cyFrom, today]),
    valueFact({ key: "volunteer-hours", params: { from: w.w0From, to: today, donor: d.id } },
      v => (v.value > 0 ? `${Number(v.value).toLocaleString("en-US")} volunteer hours in the last 12 months` : null)),
    eventFact(),
    valueFact({ key: "donor-membership", params: { donor: d.id } }, v => (v.value > 0 ? "a member" : null)),
    valueFact({ key: "donor-fundraising", params: { donor: d.id } }, v => (v.value > 0 ? `raised ${fmt(v.value)} as a fundraiser` : null)),
    valueFact({ key: "donor-engagement-part", params: { donor: d.id, part: "surveys" } }, v => (v.value > 0 ? "answered a survey" : null)),
    emailFact(),
    gapFact(),
  ]);
  const facts = [rhythmF, ytdRows.n > 0 ? { text: `gave ${times(ytdRows.n)} this fiscal year`, source: ytd } : null, ...rest].filter(Boolean);
  const label = DS.CLOSENESS[key].label;
  const why = {
    close: "Close and Warm are the engagement score's own bands: 67 and above is Close, 34 to 66 is Warm.",
    warm: "Close and Warm are the engagement score's own bands: 67 and above is Close, 34 to 66 is Warm.",
    on_track: "Their engagement score is 33 or below, but their next gift is not due yet by their own usual gap between gifts, so their giving is on its own pattern.",
    cooling: "Their engagement score is 33 or below, their first gift, conversation or shift was more than 90 days ago, and their giving is past their own usual time (or they have given once and not since).",
    new: "Their engagement score is 33 or below, and their first gift, conversation or shift was in the last 90 days.",
  }[key];
  return { key, label, engagement: score ? Number(score.engagement) : null, sentence: why, facts };
}

// Plain facts from the record. Each is true from the data and opens its rows.
async function highlights(orgId, d, today, w) {
  const gifts = await query(`SELECT id, LEFT(date,10) AS date, amount::text AS amount, campaign_id, event_id
      FROM gifts WHERE org_id = ? AND donor_id = ? AND LEFT(date,10) <= ? AND ${require("../shared/numbers/money").MONEY("gifts")} ORDER BY date ASC, id ASC`, [orgId, d.id, today]);
  const pos = gifts.filter(g => Number(g.amount) > 0 && /^\d{4}-\d{2}-\d{2}$/.test(g.date));
  if (!pos.length) return [];
  const out = [];
  const between = (from, to) => ({ key: "donor-gifts-between", params: { donor: d.id, from, to } });
  // PROFILE-2 Part 4: years are the org's fiscal years (w.cyFrom is where this
  // one starts), named by the calendar year they start in. With a January
  // start that is the calendar year, as before.
  const sm = Number(w.cyFrom.slice(5, 7));
  // NUMBERS-3: the year a gift is in, and its days, from shared/numbers/fiscalYear.js.
  const FYN = require("../shared/numbers/fiscalYear");
  const yearOf = date => FYN.startYearOf(date, sm) || 0;
  const fyFrom = y => FYN.yearStarting(y, sm).start, fyTo = y => FYN.yearStarting(y, sm).end;
  const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const fyName = y => sm === 1 ? String(y) : `the year to ${MON[(sm + 10) % 12]} ${y + 1}`;
  const thisY = yearOf(today);
  const byYear = new Map();
  for (const g of gifts) {
    const y = yearOf(g.date);
    if (!y) continue;
    byYear.set(y, (byYear.get(y) || 0) + Math.round(Number(g.amount) * 100));
  }
  // Upgraded: the last full year they gave against the year before it, or this
  // year once it has already passed last year.
  const cmp = [[thisY - 1, thisY], [thisY - 2, thisY - 1]].find(([a, b]) => (byYear.get(a) || 0) > 0 && (byYear.get(b) || 0) > (byYear.get(a) || 0));
  if (cmp) {
    const [a, b] = cmp;
    out.push({ key: "upgraded", text: `Upgraded from ${DS.dollars(byYear.get(a))} in ${fyName(a)} to ${DS.dollars(byYear.get(b))}${b === thisY ? (sm === 1 ? " so far this year" : " so far this fiscal year") : ` in ${fyName(b)}`}`,
      source: between(fyFrom(a), b === thisY ? today : fyTo(b)) });
  }
  // Years in a row, ending this year or last.
  const gaveIn = new Set(pos.map(g => yearOf(g.date)));
  let end = gaveIn.has(thisY) ? thisY : gaveIn.has(thisY - 1) ? thisY - 1 : null;
  if (end) {
    let n = 0;
    while (gaveIn.has(end - n)) n++;
    if (n >= 2) out.push({ key: "streak", text: `Has given ${n} ${sm === 1 ? "years" : "fiscal years"} in a row`, source: between(fyFrom(end - n + 1), end === thisY ? today : fyTo(end)) });
  }
  // Where the first gift came from.
  const first = pos[0];
  const firstSrc = { key: "donor-first-gift", params: { donor: d.id } };
  if (first.event_id) {
    const [e] = await query(`SELECT name, LEFT(date::text,4) AS y FROM events WHERE id = ? AND org_id = ?`, [first.event_id, orgId]);
    if (e) out.push({ key: "first-at", text: `First gift was at ${/\b(19|20)\d{2}\b/.test(e.name) || !e.y ? e.name : `the ${e.y} ${e.name}`}`, source: firstSrc });
  } else if (first.campaign_id) {
    const [c] = await query(`SELECT name FROM campaigns WHERE id = ? AND org_id = ?`, [first.campaign_id, orgId]);
    if (c) out.push({ key: "first-at", text: `First gift came from ${c.name}`, source: firstSrc });
  }
  // A season: drift.js's own definition (three years or more, 80% of gifts in
  // one month).
  const season = drift.detectSeasonalCluster(pos.map(g => ({ date: g.date })));
  if (season && season.kind === "month") {
    out.push({ key: "season", text: `Gives every ${MONTHS[season.month - 1]}`, source: between(pos[0].date, today) });
  }
  // The largest gift is the latest one.
  if (pos.length >= 2) {
    const last = pos[pos.length - 1];
    const maxC = Math.max(...pos.map(g => Math.round(Number(g.amount) * 100)));
    if (Math.round(Number(last.amount) * 100) === maxC && pos.filter(g => Math.round(Number(g.amount) * 100) === maxC).length === 1) {
      out.push({ key: "largest-latest", text: `Their latest gift, ${DS.dollars(maxC)}, is their largest`, source: { key: "donor-largest-gift", params: { donor: d.id } } });
    }
  }
  return out.slice(0, 4);
}

// The next action, in one line, from the same facts WHY-1's journey suggestion
// reads, and the suggested ask from ENGAGE-1 (engagement.suggestedAsk).
async function nextAction(orgId, d, today, status, glanceLast, viewerMaySee = false) {
  const [steps, [sub], [score], [unthanked]] = await Promise.all([
    // EDIT-2: the next step is the one rule (server/tasks/nextStep.js), the
    // soonest open step due today or later, else the most overdue, the same
    // step Major gifts, the Top 100 and Home show.
    require("../server/tasks/nextStep").nextStepsFor(query, orgId, [d.id], today),
    query(`SELECT 1 AS y FROM recurring_subscriptions WHERE org_id = ? AND donor_id = ? AND status IN ('active','past_due','recovering','recovered') LIMIT 1`, [orgId, d.id]),
    query(`SELECT generosity FROM donor_scores WHERE org_id = ? AND donor_id = ?`, [orgId, d.id]),
    require("../shared/numbers/stewardStart").stewardStartFor(query, orgId).then(since => query(`SELECT 1 AS y FROM thank_you_drafts t ${require("../shared/numbers/thankBacklog").OF_DRAFT("t", "g", "td")} WHERE t.org_id = ? AND t.donor_id = ? AND ${require("../shared/numbers/thankBacklog").READY("t", "g", "td")} LIMIT 1`, [orgId, d.id, since])).catch(() => []),   // FIX-63: a ready draft, the one rule
  ]);
  let drifting = false;
  try { drifting = !!(ctx.computeDriftForDonors && (await ctx.computeDriftForDonors(orgId, { donorIds: [d.id] })).map.get(d.id)?.state === "drifting"); } catch { drifting = false; }
  const lc = status.row ? status.row.lifecycle : null;
  const [{ n: giftCount }] = await query(`SELECT COUNT(*)::int AS n FROM gifts g WHERE g.org_id = ? AND g.donor_id = ? AND ${require("../shared/numbers/giftCount").KEPT("g")}`, [orgId, d.id]);
  let step, why;
  // ONE-MOVE-1: with no open step, the step is the person's one move, the one Home leads with
  const PA = require("../server/insights/personAsk"), NM = require("../shared/numbers/nextMove");
  const pm = (await PA.asksFor(query, orgId, [d.id], today).catch(() => ({ asks: new Map() }))).asks.get(d.id) || null;
  // HONEST-15: a gift that waits for a thank-you comes before any ask, with or without a draft made for it; and a first
  // gift under 90 days old gets a note on what it did (shared/numbers/mayAsk.js). FIX-81 item 2: and before any open step
  // that isn't the thank-you (nextMove.js stepLeads), which used to be shown as the next move whatever was owed.
  const hold = (pm && pm.hold) || null;
  const open = steps.get(d.id) || null, thread = open && NM.stepLeads(hold, open.label) ? open : null;
  // FIX-24 2c: with no proposal open, the step cannot be "send the proposal", whether it leads or comes after the thank-you.
  let agreed = null, dueWords = null;
  if (open) {
    dueWords = open.due ? ((await import("../shared/displayDate.js")).displayDate(open.due) || open.due) : null;
    const NA = await import("../shared/nextStepAgree.js");
    const PS = await import("../shared/proposalShape.js");
    const [{ n: openProps }] = await query(`SELECT COUNT(*)::int AS n FROM opportunities WHERE org_id = ? AND donor_id = ? AND proposal_stage = ANY(?::text[])`,
      [orgId, d.id, PS.OPEN_STAGE_KEYS]);
    agreed = NA.stepAgainstProposals(open.label, openProps);
  }
  if (thread) {
    step = agreed.changed ? agreed.label : thread.label;
    why = agreed.changed ? agreed.why : !dueWords ? "This is the open next step." : thread.overdue
      ? `This is the open next step, overdue since ${dueWords}.` : `This is the open next step, due ${dueWords}.`;
  }
  const owed = !thread && hold === "thank" ? (await require("../shared/numbers/mayAsk").owedFor(query, orgId, [d.id], today)).get(d.id) : null;
  if (!thread && owed) {
    const g = owed.gifts[0], theirs = g.donorId !== d.id;
    step = `thank ${theirs ? g.giver : "them"} for their ${DS.dollars(g.cents)} gift`;
    why = `${owed.gifts.length === 1 ? "That gift isn't" : `${owed.gifts.length} of their gifts, this one the newest, aren't`} thanked yet. A thank-you comes before any new ask.`;
  }
  else if (!thread && !unthanked && pm && pm.move) {
    const how = pm.move.item.how || {};
    step = `${String(how.channel || "reach out").toLowerCase()} (${pm.move.title})`;
    why = pm.move.why;
  }
  else if (thread) { /* the open step stands */ }
  else if (hold === "check") { step = "confirm the amount of their largest gift"; why = require("../shared/numbers/mayAsk").HOLD_WORDS.check; }
  else if (unthanked) { step = `thank them for their ${glanceLast ? fmt(glanceLast) + " " : ""}gift`; why = "Their latest gift has a thank-you waiting to be sent."; }
  else if (hold === "wait") { step = "send a short note on what their first gift did"; why = require("../shared/numbers/mayAsk").NOTE_WHY; }
  else if (lc === "lapsed" || drifting) { step = "ask them back"; why = lc === "lapsed" ? DS.LIFECYCLES.lapsed.sentence : "They are past their usual gap between gifts."; }
  else if (lc === "new" && giftCount === 1) { step = "ask for a second gift"; why = "Their first gift was in the last 12 months and they have not given again."; }
  else if (sub) { step = "thank them for giving every month"; why = "They have a monthly gift running."; }
  else if (viewerMaySee && score && Number(score.generosity) >= 80)   // ACCESS-4: Giving strength follows the Major gifts tick
  { step = "invite them to a visit"; why = "Their giving puts them among your most generous (generosity 80 or more)."; }
  else if (giftCount >= 2) { step = "ask about monthly giving"; why = "They have given more than once and do not give monthly yet."; }
  else if (giftCount === 1) { step = "ask for a second gift"; why = "They have given once."; }
  else { step = "get to know them"; why = "They have not given yet."; }
  // PROSPECT-1 — screening results move the ask only for a viewer who may see them.
  const P = require("../server/wealth/prospect");
  // WIRE-1 addendum: the ask beside "ask about monthly giving" is a MONTHLY
  // amount sized from their own year, and says "a month"; every other ask is
  // one gift. Same function, one rule (engagement.suggestedAsk).
  const monthly = step === "ask about monthly giving";
  // ONE-MOVE-1: the ask is the move's (Home's), whatever the step; engagement's only when there is no move
  const moveAsk = pm ? pm.ask : null;
  const ask = moveAsk ? moveAsk : (!pm && giftCount > 0) ? await E.suggestedAsk(query, orgId, d.id,
    { monthly, ...(viewerMaySee ? { screening: (await P.latestScreening(orgId, [d.id])).get(d.id) || null } : {}) }) : null;
  if (open && !thread) why = `${why} After that: ${String(agreed.changed ? agreed.label : open.label).trim().replace(/[.!?]+$/, "")}${dueWords ? `, ${open.overdue ? "was due" : "due"} ${dueWords}` : ""}.`;
  const said = String(step).trim().replace(/[.!?]+$/, "");
  const text = `Next: ${said}.` + (ask && ask.noAsk ? ` ${ask.sentence}` : ask ? ` Suggested ${ask.monthly ? "ask" : "one-time ask"}: ${DS.dollars(ask.askCents)}${ask.monthly ? " a month" : ""}.` : "");
  return { step, text, why, ask: ask ? { cents: ask.askCents, monthly: !!ask.monthly, sentence: ask.sentence, screening: !!ask.screening, noAsk: !!ask.noAsk, fromMove: ask.from === "move", gift: ask.gift || null } : null };
}

app.get("/donors/:id/status", requireAuth, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const [d] = await query(`SELECT id, name, created_at FROM donors WHERE id = ? AND org_id = ? AND deleted_at IS NULL`, [req.params.id, orgId]);
  if (!d) {
    // FLOWS-1 item 6: say where the person went, so the open profile stops
    // reading this id and shows the kept record (a merge) instead.
    const [m] = await query(`SELECT kept_id, kept_name FROM donor_merges WHERE org_id=? AND merged_id=? AND undone_at IS NULL ORDER BY created_at DESC LIMIT 1`, [orgId, req.params.id]).catch(() => []);
    return res.status(404).json({ error: "Donor not found", gone: m ? "merged" : "deleted", keptId: m ? m.kept_id : null, keptName: m ? m.kept_name : null });
  }
  const today = await DS.todayFor(orgId);
  // PROFILE-2 Part 4: the org's fiscal year, the year the header's "This
  // fiscal year" number counts. Without the cuts windowsFor fell back to the
  // calendar year, and a May gift read "gave once this year" beside a fiscal
  // year (from July) that said nothing yet.
  const w = DS.windowsFor(today, await DS.cutsFor(orgId));
  // SCALE-2: the reads below do not depend on each other, so they go side by
  // side; one after another, each waited its turn for a connection under load.
  // At a glance. Each value is the figure's own, from its source. NUMBERS-1:
  // the one builder GET /donors/:id also uses, so the header and this read
  // can never hold two different averages.
  const pGlance = require("../server/numbers/screenTotals").donorGlance(query, orgId, d.id);
  const pVh = query(`SELECT COALESCE(SUM(ROUND(hours*100)),0)::bigint AS h, MIN(date) AS first, MAX(date) AS last
                       FROM volunteer_shifts WHERE org_id=? AND person_id=? AND ${require("../shared/numbers/served").SERVED(null, today)}`, [orgId, d.id]);
  const pMe = query(`SELECT role FROM users WHERE id = ? AND org_id = ?`, [req.user.userId, orgId]);
  const pTags = query(`SELECT tags FROM donors WHERE id = ? AND org_id = ?`, [d.id, orgId]);
  const pMeeting = require("../server/donors/meetingEffects").meetingSetFor(orgId, [d.id]);
  const pCanSee = require("../server/wealth/prospect").canSee(req.user.userId, req.user.orgId);
  const src = k => ({ key: k, params: { donor: d.id } });
  const pPair = Promise.all(["donor-lifetime", "donor-last-gift"].map(async key => {
    const f = await FS.figure(orgId, src(key), {}, { pageSize: 1 });
    return { source: src(key), label: f.label, sentence: f.sentence, value: f.totalRows ? f.value : null,
      cents: f.totalRows ? f.cents : null, date: f.rows[0] ? f.rows[0].date : null, count: f.totalRows };
  }));
  const [status, g3, [lifetime, latest], vhRows, meRows, tagRows, meetingMap, canSee] = await Promise.all([
    DS.statusFor(orgId, d.id, { today }), pGlance, pPair, pVh, pMe, pTags, pMeeting, pCanSee]);
  const glance = { lifetime, first: g3.first, latest, largest: g3.largest, average: g3.average };
  const [hl, close, next, updating] = await Promise.all([
    highlights(orgId, d, today, w),
    closeness(orgId, d, today, w),
    nextAction(orgId, d, today, status, latest.value, canSee),
    // JOBS-1: the closeness word reads the stored scores; while a change of
    // theirs (or the org's scores) is still being recomputed it says so.
    require("../server/shared/outbox").pending(orgId, [d.id]).catch(() => false),
  ]);
  // PARITY-3 — one plain line for a volunteer: "44 hours since 2023, last
  // served May 22", opening the shifts it adds up.
  const [vh] = vhRows;
  let volunteer = null;
  if (vh && Number(vh.h) > 0) {
    const hrs = Number(vh.h) / 100, first = String(vh.first).slice(0, 10), last = String(vh.last).slice(0, 10);
    const md = iso => new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)))
      .toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }) + (iso.slice(0, 4) !== today.slice(0, 4) ? `, ${iso.slice(0, 4)}` : "");
    volunteer = { line: `${hrs} ${hrs === 1 ? "hour" : "hours"} volunteered since ${first.slice(0, 4)}, last served ${md(last)}`,
      sentence: "Every volunteer shift logged for this person, added up. Each shift also counts toward their engagement score.",
      source: { key: "volunteer-hours", params: { from: "1900-01-01", to: "2999-12-31", donor: d.id } } };
  }
  // FIX-33 · rows of theirs an import could not read: a plain line for an
  // admin, never a tag ("HAS-REFUSED-ROWS:2" under the name), opening the rows.
  let importRefusals = null;
  const [me] = meRows;
  if (me && me.role === "admin") {
    const [t] = tagRows;
    const n = DT.refusedRowsOf(t && t.tags);
    if (n > 0) importRefusals = { count: n, line: refusedLine(n), rowsPath: `/donors/${d.id}/refused-rows` };
  }
  // FIX-33 · a booked meeting answers "Cooling" and "Drifting" on the same
  // line, so nobody calls her twice.
  const meetingSet = meetingMap.get(d.id) || null;
  res.json({ today, tags: status.tags, closeness: close, glance, highlights: hl, next, cuts: status.cuts, volunteer, importRefusals, meetingSet, updating });
}));

// FIX-33 · the rows behind that line. The importer keeps each refused row
// (line, reason, the cells as read) on the run it recorded (imports.summary_json
// .refusedRows); this reads the runs that made or fed this person and returns
// their rows. A run recorded before the importer kept them says so plainly.
app.get("/donors/:id/refused-rows", requireAuth, requireAdmin, wrap(async (req, res) => {
  const orgId = req.user.orgId;
  const [d] = await query(`SELECT id, name, tags, created_import_id FROM donors WHERE id = ? AND org_id = ? AND deleted_at IS NULL`, [req.params.id, orgId]);
  if (!d) return res.status(404).json({ error: "Donor not found" });
  const count = DT.refusedRowsOf(d.tags);
  const runIds = (await query(`SELECT DISTINCT import_id AS id FROM gifts WHERE org_id = ? AND donor_id = ? AND import_id IS NOT NULL`, [orgId, d.id])).map(r => r.id);
  if (d.created_import_id) runIds.push(d.created_import_id);
  const runs = runIds.length
    ? await query(`SELECT id, name, committed_at, summary_json FROM imports WHERE org_id = ? AND id = ANY(?) ORDER BY committed_at DESC`, [orgId, [...new Set(runIds)]])
    : [];
  const norm = v => String(v || "").trim().toLowerCase().replace(/\s+/g, " ");
  const rows = [];
  let kept = false;
  for (const r of runs) {
    const sum = typeof r.summary_json === "string" ? JSON.parse(r.summary_json || "{}") : (r.summary_json || {});
    if (!Array.isArray(sum.refusedRows)) continue;
    kept = true;
    for (const x of sum.refusedRows) {
      if (norm(x.name) === norm(d.name)) rows.push({ importId: r.id, importName: r.name, line: x.line ?? null, reason: x.reason || null, raw: x.raw || {} });
    }
  }
  res.json({ donorId: d.id, count, line: count ? refusedLine(count) : null, rows,
    unavailable: kept ? null : "The import that read this person ran before Steward kept the rows it could not read. Run the file again to see them." });
}));

app.get("/settings/giving-levels", requireAuth, wrap(async (req, res) => {
  const cuts = await DS.cutsFor(req.user.orgId);
  res.json({ ...cuts, defaults: DS.DEFAULT_CUTS, sentence: DS.levelSentence(cuts) });
}));

app.put("/settings/giving-levels", requireAuth, requireAdmin, checkWriteAccess, wrap(async (req, res) => {
  // HONEST-2 item 4 (W-1126-Settings-01): a blank or over-long value is refused with a sentence for
  // the field it is in. A 40-digit value used to reach the integer column and answer a 500.
  const LEVEL_MAX_CENTS = 100000000000;   // $1,000,000,000: past any giving level
  const fieldError = (v, label) => {
    const t = String(v ?? "").replace(/[$,\s]/g, "");
    if (!t) return `${label} can't be blank. Type a dollar amount, like 1,000.`;
    if (t.length > 13 || !/^\d+(\.\d{1,2})?$/.test(t)) return `${label} has to be a dollar amount, like 1,000.`;
    const c = Math.round(Number(t) * 100);
    if (!(c > 0)) return `${label} has to be above zero.`;
    if (c > LEVEL_MAX_CENTS) return `${label} has to be under $1,000,000,000.`;
    return null;
  };
  const b = req.body || {};
  const errors = [["mid", "Mid starts at"], ["major", "Major starts at"]].map(([field, label]) => ({ field, message: fieldError(b[field], label) })).filter(e => e.message);
  if (errors.length) return res.status(400).json({ error: "invalid_levels", message: errors[0].message, errors });
  const mid = Math.round(Number(String(b.mid).replace(/[$,\s]/g, "")) * 100);
  const major = Math.round(Number(String(b.major).replace(/[$,\s]/g, "")) * 100);
  if (major <= mid) return res.status(400).json({ error: "invalid_levels", message: "Major has to start above Mid.", errors: [{ field: "major", message: "Major has to start above Mid." }] });
  await run(`UPDATE orgs SET giving_level_mid_cents = ?, giving_level_major_cents = ? WHERE id = ?`, [mid, major, req.user.orgId]);
  // FLOWS-4 (W-1109-Atlas-11X): what is derived from the levels is rebuilt now (the
  // tags are live; the stored Insights, which Atlas and the Major rung read, are not).
  await require("../server/insights/store").schedule(req.user.orgId).catch(e => console.error("[giving-levels] insights:", e.message));
  const cuts = await DS.cutsFor(req.user.orgId);
  res.json({ ...cuts, defaults: DS.DEFAULT_CUTS, sentence: DS.levelSentence(cuts) });
}));
}

module.exports = { routers, mount };
