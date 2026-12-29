// server/atlas/rowsSteps.js · ATLAS-8. THE ASKS ATLAS ANSWERS FROM ROWS ALREADY ON A SCREEN.
//
// Read in code before any model (routes/atlas.js POST /atlas), and run as one
// step each (execute):
//   prior_rows   "list them", "tell me more": the last answer's own rows (whyRows.js)
//   population   LYBUNT, SYBUNT, lapsed: the screen that counts it (populations.js)
//   home_figure  the goal left, the stopped monthly gifts: Home's own reads (whyRows.js)
// And item 6: the question kept on each Atlas line (auditQuestion), and the one
// line an answer given with reading off says first (readingOffLine).
"use strict";
const WR = require("./whyRows");
const POP = require("./populations");
const A = require("../shared/auditTrail");

const KINDS = new Set(["prior_rows", "population", "population_call", "home_figure", "period_total", "retention", "screen_count", "today_plan",
  "briefing", "biggest_donor", "week_changes", "other_org", "lifetime_total", "donor_rank", "recurring_trouble", "compare_two", "year_end", "closest_figure", "refunds", "no_email", "gift_list", "person_gifts", "fund_totals", "thanks_sent", "waiting_post", "list_head", "data_changes", "reach_email", "members_count",
  "campaign_count", "campaign_rank", "events_count", ...require("./firstReaders").KINDS, ...require("./groundTruth").KINDS]);   // ATLAS-27   // ATLAS-25   // ATLAS-22   // ATLAS-21   // ATLAS-20   // ATLAS-19   // ATLAS-18   // ATLAS-17: a briefing, the biggest donor, the week, another org named   // ATLAS-13 items 1 and 4: retention, period_total; ATLAS-15: screen_count

// The steps her words make, or null. `prior`: AN.priorContext's (the request before).
function read(text, prior) {
  // ATLAS-20 item 4: "the second one" after a list is that person (pickFollow.js), never a name to look up.
  const pick = require("./pickFollow").read(text, prior);
  if (pick) return pick;
  // ATLAS-22 item 4: "five of them" after a list is its head; "how much of that was refunded?" keeps the answer's days.
  const fs = require("./followSubject").read(text, prior);
  if (fs) return [fs];
  // ATLAS-18 item 5: "which was better and by how much?" compares the two figures already said (compareTwo.js).
  const cmp = require("./compareTwo").read(text, prior);
  if (cmp) return [cmp];
  const fu = prior && prior.id ? WR.followUp(text) || (require("./periodFollow").readCount(text) ? "count" : null) : null;   // ATLAS-16 item 6: "how many gifts was that?"
  if (fu) return [{ kind: "prior_rows", mode: fu, follows: prior.id, words: text }];
  // ATLAS-22 item 4: a question in parts is each part, read alone, with the days it named carried along (multiPart.js).
  const mp = require("./multiPart").read(text, part => read(part, null));
  if (mp) return mp;
  const whole = require("./briefing").listed(text) || require("./riskAsk").read(text);   // FIX-88 item 5: before a reader that takes one part for the whole
  if (whole) return [whole];
  // ATLAS-17 items 5, 2, 6: a briefing or a question in several known parts (briefing.js), "who is our biggest donor"
  // (biggestDonor.js), "what changed this week" (weekChanges.js), each before the single-count readers.
  // ATLAS-19 item 3: year-end is the Year-end card's figure (yearEnd.js), before a briefing or a person's brief reads it.
  // ATLAS-20 item 1: a question about refunds is counted (refundsAsk.js), never refused as a request to refund.
  // ATLAS-20 item 5: donors with no email are Communications' own split (noEmailAsk.js); ATLAS-24: and those with one
  // (reachAsk.js), and a membership status is the Memberships page's count (membersAsk.js).
  // ATLAS-20 item 4: a list of gifts, a person's or each above an amount, is its rows (giftList.js).
  // ATLAS-21 item 2: "total amount" in any words, "after refunds" or "gross", before refundsAsk reads "refunds" as the subject.
  const ta = require("./totalAmount").read(text);
  if (ta) return [ta];
  // ATLAS-25 item 2: campaigns active and ranked (the Campaigns page), events (the Events page's tabs), and gifts by a
  // range of amounts or anonymous, before a reader that would drop those words.
  const a25 = require("./campaignCount").read(text) || require("./eventsCount").read(text) || require("./giftFilter").read(text);
  if (a25) return [a25];
  const rf = require("./thanksCount").read(text) || require("./waitingPost").read(text) || require("./refundsAsk").read(text) || require("./noEmailAsk").read(text) || require("./reachAsk").read(text) || require("./membersAsk").read(text) || require("./giftList").read(text) || require("./fundTotals").read(text);   // ATLAS-20 item 1: each fund (fundTotals.js)
  if (rf) return [rf];
  const edge = require("./yearEnd").read(text) || require("./briefing").read(text) || require("./biggestDonor").read(text) || require("./weekChanges").read(text) || require("./dataChanges").read(text);   // ATLAS-22 item 6
  if (edge) return [edge];
  // ATLAS-18 items 1, 3, 6: the org's lifetime total (Finance's All time), a lifetime threshold or ranking counted in
  // people (the Donors page's Lifetime filter and sort), and recurring plans past due (Recurring giving's roster).
  const a18 = require("./lifetimeTotal").read(text) || require("./donorRank").read(text) || require("./recurringTrouble").read(text);
  if (a18) return [a18];
  // ATLAS-15 item 1: a standalone count (tasks, people, donors, contacts, this fiscal year's givers, gifts
  // waiting to be thanked, recurring plans) is the screen's own number, read in code (screenCount.js).
  const sc = require("./screenCount").read(text);
  if (sc) return [sc];
  // ATLAS-15 item 4: "what should I do today?" is This week's five, then the Thread's Today (todayAsk.js).
  const td = require("./todayAsk").read(text);
  if (td) return [td];
  // ATLAS-13 item 4: "how much did we raise in 2026 / this fiscal year / since September 1", read before a campaign name.
  const total = require("./orgTotal").read(text);
  if (total) return [total];
  const ret = require("./retentionAsk").read(text);   // ATLAS-13 item 1: retention with its two fiscal years
  if (ret) return [ret];
  const home = WR.homeAsked(text);
  if (home) return [{ kind: "home_figure", which: home, words: text }];
  // ATLAS-9 items 2 and 3: any phrasing the registry's words name; a call question lists that population.
  const pop = require("./populationAsk").readPopulation(text);
  if (pop && pop.call) return pop.ids.map(key => ({ kind: "population_call", key, words: text }));
  // ATLAS-16 item 3: calendar years she named: the screen's fiscal LYBUNT first, then those years, each said.
  if (pop && pop.askedCalendar) return [{ kind: "population", key: "lybunt", askedCalendar: pop.askedCalendar, words: text }, { kind: "population", key: "lybunt", calendar: true, year: pop.askedCalendar, words: text }];
  if (pop) return pop.ids.map((key, i) => ({ kind: "population", key, words: text, ...(pop.lapsedWord ? { lapsedWord: true } : {}), ...(pop.calendar ? { calendar: true } : {}), ...(pop.year ? { year: pop.year, lapsedYear: !!pop.lapsedYear } : {}), ...(pop.ambiguous ? { both: pop.ids, first: i === 0 } : {}) }));
  return null;
}

// Runs one of KINDS. `log(a)` writes the line and returns its id; `save(id, answer)` keeps the answer.
async function run(st, { log, save, get, query, orgId, parse, role, opener = null, words = null, viewer = null }) {
  let out;
  if (st.kind === "briefing") return require("./briefing").run(st, { log, save, get, query, orgId, role, opener, words, viewer });
  if (require("./groundTruth").answers(st)) out = await require("./groundTruth").run(st, { get, query, orgId, parse });   // ATLAS-28: the app's figure and sentence, or a plain refusal
  else if (st.kind === "biggest_donor") out = await require("./biggestDonor").run(st, { get, query, orgId });   // ATLAS-21 item 3: any period
  else if (st.kind === "thanks_sent") out = await require("./thanksCount").run(st, { query, orgId });   // ATLAS-21 item 5
  else if (st.kind === "list_head") out = await require("./followSubject").runHead(st, { query, orgId, parse, viewer });   // ATLAS-22 item 4
  else if (st.kind === "data_changes") out = await require("./dataChanges").run(st, { query, orgId, get });   // ATLAS-22 item 6
  else if (st.kind === "waiting_post") out = await require("./waitingPost").run(st, { query, orgId, get });   // ATLAS-21 item 4
  else if (st.kind === "week_changes") out = await require("./weekChanges").run(st, { query, orgId });
  else if (st.kind === "other_org") out = await require("./otherOrg").run(st, { query, orgId });
  else if (st.kind === "lifetime_total") out = await require("./lifetimeTotal").run(st, { query, orgId });   // ATLAS-18
  else if (st.kind === "donor_rank") out = await require("./donorRank").run(st, { get, query, orgId });
  else if (st.kind === "year_end") out = await require("./yearEnd").run(st, { get });   // ATLAS-19 item 3
  else if (st.kind === "refunds") out = await require("./refundsAsk").run(st, { query, orgId });   // ATLAS-20 item 1
  else if (st.kind === "gift_list" || st.kind === "person_gifts") out = await require("./giftList").run(st, { query, orgId });   // ATLAS-20 item 4
  else if (st.kind === "fund_totals") out = await require("./fundTotals").run(st, { query, orgId });   // ATLAS-20 item 1
  else if (st.kind === "no_email") out = await require("./noEmailAsk").run(st, { query, orgId });   // ATLAS-20 item 5
  else if (st.kind === "reach_email") out = await require("./reachAsk").run(st, { query, orgId });   // ATLAS-24 item 1: Communications → Audience
  else if (st.kind === "members_count") out = await require("./membersAsk").run(st, { get });   // ATLAS-24 item 4: the Memberships page
  else if (st.kind === "campaign_count" || st.kind === "campaign_rank") out = await require("./campaignCount").run(st, { get, query, orgId });   // ATLAS-25
  else if (st.kind === "events_count") out = await require("./eventsCount").run(st, { get, query, orgId });   // ATLAS-25
  else if (require("./firstReaders").KINDS.includes(st.kind)) out = await require("./firstReaders").run(st, { get, query, orgId, parse, viewer });   // ATLAS-27
  else if (st.kind === "closest_figure") out = await require("./closestFigure").run(st, { query, orgId });   // ATLAS-19 item 1
  else if (st.kind === "recurring_trouble") out = await require("./recurringTrouble").run(st, { get });
  else if (st.kind === "compare_two") out = await require("./compareTwo").run(st, { query, orgId, parse, viewer });
  else if (st.kind === "screen_count") {
    out = await require("./screenCount").run(st, { get, role });
  } else if (st.kind === "today_plan") {
    out = await require("./todayAsk").run(st, { get, query, orgId, viewer });
  } else if (st.kind === "prior_rows") {
    let prior = await WR.lastAnswer(query, orgId, st.follows, parse, viewer);
    // ATLAS-10 item 1: "Tell me more" after a person's brief shows more (every open item, more
    // conversations), never "that's everything" while the brief was holding lines back.
    // ATLAS-11 item 3: a lifetime answer about one person ("Margaret's total") goes on the same way.
    const morePerson = prior && ((prior.type === "person" && !prior.more) || (prior.type === "giving_total" && (prior.donorIds || []).length === 1));
    if (st.mode === "more" && morePerson) {
      const pid = prior.donorId || prior.donorIds[0];
      const [o] = await query("SELECT timezone FROM orgs WHERE id=?", [orgId]).catch(() => []);
      const OT = require("../../shared/numbers/orgTime");
      const pa = await require("./answers").personAnswer({ query, orgId, donorId: pid, today: OT.orgToday(o || {}), more: true, viewer });   // ORG_TZ_SEAM_OK
      // ATLAS-10 follow-up (staging re-check, Rufus Tallgrass): two gifts of $25 on one day are two
      // lines with the same words, so what the brief showed is counted line by line, never as a set.
      // ATLAS-11 item 3: only what the first answer didn't say is drawn (the brief is still above it).
      const shownBefore = new Map();
      for (const f of prior.facts || []) shownBefore.set(f.line, (shownBefore.get(f.line) || 0) + 1);
      const added = pa ? pa.facts.filter(f => { if (prior.type === "giving_total" && f.kind === "giving") return false; const n = shownBefore.get(f.line) || 0; if (n) { shownBefore.set(f.line, n - 1); return false; } return true; }) : [];
      if (pa && added.length) out = { line: `Here's more on ${pa.name}, beyond what I just said.`, answer: { type: "person", ...pa, facts: added }, link: { tab: "donor", donorId: pid } };
      else if (pa) out = { line: `That brief was everything Steward holds on ${pa.name}: nothing in it was held back. Their record has the full timeline.`, link: { tab: "donor", donorId: pid, section: "timeline" } };
    }
    // ATLAS-16 item 6: a count or a list of the answer before keeps its period and says it.
    const PF = require("./periodFollow");
    // ATLAS-17 item 4: after one person's giving, "how many gifts was that?" and "list them" are about that person.
    if (!out && (st.mode === "count" || st.mode === "list")) out = await PF.personAnswer(st.mode, PF.readCount(st.words), prior, { query, orgId });
    if (!out && st.mode === "count") out = await PF.countAnswer(PF.readCount(st.words), prior, { orgId });
    // No period behind the answer before: the words are a question of their own ("how many donors?"), read fresh.
    if (!out && st.mode === "count") { const fresh = read(st.words, null); if (fresh) { let last; for (const f of fresh) last = await run(f, { log, save, get, query, orgId, parse, role, viewer }); return last; } }
    if (!out && st.mode === "count") out = { line: "My last answer had no gifts behind it to count. Ask it whole, with the period, like \"How many gifts did we get in November?\"" };
    if (!out && st.mode === "more") out = await require("./moreRows").moreRows(prior, { query, orgId });   // ATLAS-11 item 3: the rows behind a number, the next of a list
    // ATLAS-13 item 6 (W-1128-Atlas-T6): "list them" lists the newest answer in the conversation that had people,
    // not only the one just above it (listBack.js walks the chain back).
    let from = st.follows;
    if (!out && st.mode === "list" && !require("./listBack").hasPeople(prior)) {
      const LB = require("./listBack"), found = await LB.latestWithPeople(query, orgId, st.follows, parse, viewer);
      if (found) { const fl = WR.followUpLine("list", found.answer); out = { ...fl, line: LB.earlierLine(found, fl.line) }; from = found.requestId; prior = found.answer; }
    }
    // ATLAS-16 item 6: with no list earlier in the conversation, "list them" after a total lists the gifts behind it, in its period.
    if (!out && st.mode === "list") out = await PF.listAnswer(prior, { query, orgId });
    if (!out) out = WR.followUpLine(st.mode, prior);
    // FRESH-2 item 4: rows drawn again from an answer older than a gift or a change to a person say so.
    if (out && out.answer && prior && (prior.type === "why" || prior.type === "list")) {
      const since = await require("./sinceAnswer").sinceLine(query, orgId, from);
      if (since) out = { ...out, line: `${out.line} ${since}` };
    }
  } else if (st.kind === "population") {
    out = await POP.populationAnswer(st.key, { get, query, orgId, calendar: !!st.calendar, year: st.year || null });
    // ATLAS-13 item 1: "lapsed in 2025" is LYBUNT for that year, and says why.
    if (out && st.lapsedYear) out.line = `Lapsed is counted over the last 12 months, not by year, so for ${st.calendar ? st.year : `fiscal year ${st.year}`} this is LYBUNT: who gave the year before and not in it. ${out.line}`;
    // ATLAS-16 item 3: "lapsed" is the fiscal year's list, the Fundraising page's, and the other list is named.
    if (out && st.lapsedWord) out.line = await require("./lapsedWord").lapsedLine(out.line, { get, query, orgId });
    if (out && st.askedCalendar) out.line = `You named calendar years. Steward counts LYBUNT in your fiscal year, the way Reports and the Fundraising page do, so this is the fiscal list first and then the calendar years. ${out.line}`;
    // "Lapsed this year" could be either list: both answer, each named, and the first says so.
    if (out && st.both && st.first) out.line = `That can mean two different lists, so here are both: ${st.both.map(k => (POP.populationOf(k) || {}).word).join(" and ")}. ${out.line}`;
  } else if (st.kind === "retention") {
    out = await require("./retentionAsk").run(st, { get, query, orgId });
  } else if (st.kind === "period_total") {
    out = await require("./orgTotal").run(st, { query, orgId });
  } else if (st.kind === "population_call") {
    out = await POP.populationCallAnswer(st.key, { query, orgId });
  } else if (st.kind === "home_figure") {
    const [o] = await query("SELECT timezone FROM orgs WHERE id=?", [orgId]).catch(() => []);
    // ATLAS-12 item 5: stopped monthly is Home's Drifting and Recurring read together (stoppedMonthly.js).
    const OT = require("../../shared/numbers/orgTime");
    out = st.which === "stopped_monthly"
      ? await require("./stoppedMonthly").stoppedMonthly({ get, query, orgId, today: OT.orgToday(o || {}), orgDay: w => OT.orgToday(o || {}, new Date(w)) })   // ORG_TZ_SEAM_OK
      : await WR.homeAnswer(st.which, get, o || null);
    // ATLAS-13 item 6: a goal she named that has no campaign of that name is answered by Home's goal bar, and says so.
    if (out && st.said && st.which === "goal_left") out = { ...out, line: `No campaign, appeal or fund is called "${st.said}", so this is Home's goal bar. ${out.line}` };
    // ATLAS-12 item 3: no goal bar and one goal running: that goal's own card, as campaignAsk says it.
    if (!out && st.which === "goal_left") {
      const one = (((await get("/home/annual-goal")).body || {}).running || [])[0];
      if (one) out = await require("./campaignAsk").run({ id: one.id, of: "campaign", name: one.name }, { query, orgId, get });
    }
  }
  if (!out) out = { line: "I couldn't read that just now." };
  // ATLAS-27 item 3: a total of gifts ends with what it includes (includes.js), over the days it covers.
  const p27 = out.answer && out.answer.period;
  if (out.answer && !out.state && ((st.kind === "period_total" && p27 && p27.from) || (st.kind === "lifetime_total" && !/\berased\b/.test(out.line))))
    out = { ...out, line: `${out.line.trim()} ${await require("./includes").includes(query, orgId, st.kind === "lifetime_total" ? null : { from: p27.from, to: p27.to })}` };
  const id = await log({ kind: "answer", state: out.state || "done", line: out.line, ...(out.link ? { link: out.link } : {}) });
  if (out.answer) await save(id, out.answer);
  return id;
}

// ── 6. AUDITABLE ───────────────────────────────────────────────────────────
// The question as kept on atlas_actions.question: the audit's own redaction
// (auditTrail.redact: the length cut), and a card or social security number
// said aloud never kept whole.
function auditQuestion(text) {
  const t = String(text == null ? "" : text).replace(/\s+/g, " ").trim();
  if (!t) return null;
  const r = String(A.redact(t)).slice(0, 1000);
  return r.replace(/\b(?:\d[ -]?){12,18}\d\b/g, "[redacted]").replace(/\b\d{3}-\d{2}-\d{4}\b/g, "[redacted]");
}

// The one line said before an answer given with reading off (ai off, or the
// read failed), or null. `ai`: the request's ai; `lines`: its lines.
const { READING_OFF } = require("../../shared/atlasReading.js");   // ATLAS-9 item 5: one line, read by every surface
function readingOffLine(ai, lines) {
  if (ai === "on") return null;
  return (lines || []).some(l => l.kind === "answer" && l.state === "done") ? READING_OFF : null;
}

// ── 4. NEVER "HERE'S WHAT I FOUND." OVER "I CAN'T ANSWER THAT" ─────────────
// The header over a request whose every answer says it could not answer is
// that, not a claim that something was found (staging, 22 Nov: "Here's what I
// found." over "I can't answer that from what Steward keeps.").
const CANT = /^(?:I can['’]t|I couldn['’]t|Steward can['’]t|Steward doesn['’]t know|I don['’]t have)\b/;
function spokeOver(spoke, lines) {
  const ans = (lines || []).filter(l => l.kind === "answer");
  if (spoke !== "Here's what I found." || !ans.length || ans.length !== (lines || []).length) return spoke;
  if (ans.every(l => String(l.line || "").startsWith(require("./couldntLook").SAID.slice(0, -1)))) return "I couldn't look just now.";   // FIX-61: not "I couldn't answer that"
  return ans.every(l => CANT.test(String(l.line || "")) && !/,\s*but\b|; here's what changed\b/.test(String(l.line || ""))) ? "I couldn't answer that." : spoke;   // "I can't predict …, but she gave $80" answered; so did "can't see why; here's what changed" (AGENT-6)
}

// ATLAS-21 item 6: the line for a question the model did not read in time (or at all): said plainly, and the same each time.
const READ_FAILED = "I ran out of time reading that one, so I did nothing with it. Ask it again, or say it in fewer words.";

module.exports = { READ_FAILED, KINDS, read, run, auditQuestion, readingOffLine, READING_OFF, spokeOver };
