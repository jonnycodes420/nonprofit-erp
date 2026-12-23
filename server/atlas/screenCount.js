// server/atlas/screenCount.js · ATLAS-15 item 1. A COUNT ATLAS STATES IS THE SCREEN'S OWN NUMBER.
//
// Jarvis (1 to 3 Dec): "'How many tasks are overdue?' answered 108 against the Tasks page's 75 ...
// people 132 vs 130, donors 73 vs 72 ... fiscal year givers 57 vs 56 ... a contacts question answered
// with the people count (132 vs 58). Unthanked gifts 267 vs the queue's 198." Atlas was right when it
// listed or summed rows and wrong when it made a standalone count: the model's query plan (askQuery.js)
// counted tasks with its own filter (every task, any owner, a deleted person's too), people with its own,
// and nothing said which screen the number should match.
//
// Each count family here is read in code, before any model, so AI on and AI off give the same figure,
// and is answered by calling the very route the screen calls, as the person asking (`get`, routes/atlas.js
// asHer), so her role and portfolio narrow it exactly as they narrow the screen:
//
//   tasks      overdue, due today, open   GET /tasks/counts?scope=mine   (Tasks page and the sidebar badge)
//   people     Everyone, Donors, Contacts GET /donors?roleCounts=1       (the Donors page's three tabs)
//   givers     this fiscal year           GET /reports/annual            (Reports > Annual report, Donors)
//   unthanked  gifts and their dollars    GET /acknowledgments/backlog   (Money in > Acknowledgments)
//   recurring  plans, people, a month     GET /recurring/movement        (Money in > Recurring giving)
//
// Lapsed, LYBUNT and SYBUNT are populations.js's, which names each by its on-screen label.
// Every answer ends with the screen it matches, as a link: "Same as the Tasks page: 75 overdue."
// This file holds no SQL. scripts/ci/arch-check.js `atlas-counts` keeps server/atlas/ from growing a
// count query of its own.
"use strict";
const usd = cents => require("../money/cents").formatCentsPlain(Math.round(cents || 0));
const n = x => Number(x || 0).toLocaleString("en-US");
const plural = (k, one, many) => `${n(k)} ${Number(k) === 1 ? one : many}`;

// ── READING THE QUESTION ────────────────────────────────────────────────────
// A count question: "how many", "number of", "count of", "what's our count of". Words that only pad
// the question ("do we have", "in Steward", "right now") are taken off; anything else left over (a
// city, a period, a group) means it is a different question, and this reader says nothing.
const COUNT_LEAD = /^(?:(?:and|so|ok(?:ay)?|hey|atlas)[,\s]+)?(?:how many|what(?:'s| is) the (?:number|count) of|the number of|number of|count\b(?: of)?|total(?: number of)?)\s+/i;
const PAD = /\b(?:do|does|did|are|is|have|has|we|i|you|our|my|the|there|got|currently|right now|now|today's|in total|total|altogether|in all|in steward|on file|on the list|in (?:our|the) (?:database|list|records|system|crm)|still|left|at the moment|so far|exactly|please)\b/gi;
const tidy = s => String(s || "").toLowerCase().replace(/[’']/g, "'").replace(/[?.!]+\s*$/, "").replace(/\s+/g, " ").trim();
const rest = s => s.replace(PAD, " ").replace(/[,\s]+/g, " ").trim();

// ATLAS-16 item 1: her own tasks said as hers ("for me", "my tasks", "assigned to me") are the page's Mine, so the
// words are taken off before the person check; and "what's overdue?" / "overdue tasks?" are the overdue count.
const MINE = /\b(?:for me|of mine|assigned to me|on my plate|that i have|i have|i've got|do i have|my)\b/g;
const BARE_TASKS = /^(?:(?:and|so|ok(?:ay)?)[,\s]+)?(?:(?:what(?:'s| is| are)|is (?:there )?anything|anything|any(?: tasks?)?|what do i have)\s+(?:overdue|late|past due)(?: (?:tasks?|to-?dos?))?|(?:my |our |the )?(?:overdue|late|past due) (?:tasks?|to-?dos?))(?: today| right now| now)?$/;
function read(text) {
  const t0 = tidy(text);
  if (BARE_TASKS.test(t0)) return { kind: "screen_count", family: "tasks", which: "overdue", everyone: false, words: text };
  const mine = new RegExp(MINE.source).test(t0);
  const t = t0.replace(MINE, " ").replace(/\s+/g, " ").replace(/\bof (?=(?:the )?(?:tasks?|to-?dos?)\b)/, "").replace(/\s+/g, " ").trim();
  // "what's overdue", "how many overdue tasks", "how many tasks are overdue / due today / open"
  const task = /\btasks?\b|\bto-?dos?\b/.test(t) && (COUNT_LEAD.test(t) || /^(?:what(?:'s| is| are)|which|any)\b/.test(t));
  // "how many tasks does Margaret Chen have" is about one person, not the page's count.
  if (task && !/\b(?:for|about|with|assigned to|of)\s+[a-z]/.test(t.replace(/\b(?:number|count) of\b/, "")) && !/\b(?:does|did|has)\s+(?!(?:the team|everyone|everybody)\b)[a-z]/.test(t)) {
    const which = /\b(?:overdue|late|past due|behind)\b/.test(t) ? "overdue" : /\bdue today\b|\btoday\b/.test(t) ? "today" : /\bopen\b|\boutstanding\b|\bnot done\b|\bhave\b/.test(t) && COUNT_LEAD.test(t) ? "open" : mine && COUNT_LEAD.test(t) && /^(?:[a-z' ]+ )?(?:tasks?|to-?dos?)$/.test(t) ? "open" : null;
    const everyone = /\b(?:everyone|everybody|the team|whole team|all of us|whole org(?:ani[sz]ation)?)\b/.test(t);
    if (which) return { kind: "screen_count", family: "tasks", which, everyone, words: text };
  }
  if (!COUNT_LEAD.test(t)) return unthankedOrRecurring(t, text);
  const body = t.replace(COUNT_LEAD, "");
  // "how many contacts / donors / people (do we have)" with nothing else asked
  const m = /^(people|persons|person records|records|names|everyone|contacts|donors|givers|supporters)\b(.*)$/.exec(body);
  if (m && !rest(m[2])) {
    const which = m[1] === "contacts" ? "contacts" : ["donors", "givers", "supporters"].includes(m[1]) ? "donors" : "everyone";
    return { kind: "screen_count", family: "people", which, words: text };
  }
  // "how many people / donors gave this fiscal year", "how many givers this fiscal year"
  const fy = /^(?:people|donors|givers|supporters|individuals)\s+(?:(?:have\s+)?(?:gave|given|donated|give)\s+)?(?:(?:so far\s+)?(?:in\s+)?this\s+fiscal\s+year|(?:in\s+)?the\s+current\s+fiscal\s+year|this\s+fy|fy\s+to\s+date|fiscal\s+year\s+to\s+date)(.*)$/.exec(body)
    || /^(?:fiscal[- ]year|this fiscal year's|fy)\s+(?:givers|donors)(.*)$/.exec(body);
  if (fy && !rest(fy[1])) return { kind: "screen_count", family: "givers", words: text };
  return unthankedOrRecurring(t, text);
}

function unthankedOrRecurring(t, text) {
  const ask = COUNT_LEAD.test(t) || /^(?:what(?:'s| is| are)|which|any|show)\b/.test(t) || /\bhow much\b/.test(t);
  if (!ask) return null;
  // ATLAS-16 item 2: every way of naming the Acknowledgments queue ("thank-yous waiting", "haven't been acknowledged").
  if ((/\b(?:unthanked|unacknowledged|not (?:yet )?(?:been )?(?:thanked|acknowledged)|(?:haven't|hasn't|have not|has not) (?:yet )?(?:been )?(?:thanked|acknowledged)|waiting (?:to be|for a|for) (?:thank(?:ed|s|-you| you)?|acknowledg\w*)|(?:need|needs|needing|still need|still needs) (?:a |to be )?(?:thank(?:s|ed|-you| you)?|acknowledg\w*)|thank-?you (?:queue|backlog)|acknowledg(?:e)?ments? (?:queue|backlog|waiting))\b/.test(t)
      || /\bthank-?you(?:s| notes| letters)? (?:are |is )?(?:waiting|due|owed|outstanding|pending|to (?:write|send|do))\b/.test(t) || /\bthank-?you drafts?\b|\bdrafts? (?:of )?thank-?yous?\b/.test(t))
    && !/\b(?:from|by|for)\s+[a-z]+\s+[a-z]+/.test(t.replace(/\bthank(?:s|-you| you)?\b/g, ""))) return { kind: "screen_count", family: "unthanked", which: /\bdrafts?\b/.test(t) ? "drafts" : "gifts", words: text };
  // ATLAS-17 item 3: "how much recurring revenue do we have each month?" is the Recurring page's MRR (recurringPlans.js),
  // never a sum of recurring-gift records: it answered "$0 in 0 gifts" beside "1 plan at $20 a month".
  if (/\b(?:recurring|monthly|sustain(?:er|ing))\b/.test(t) && /\b(?:gifts?|plans?|donors?|givers?|people|bring in|a month|per month|each month|every month|monthly|revenue|income|subscriptions?|sustainers?|mrr)\b/.test(t.replace(/^.*?\b(?:recurring|monthly|sustain(?:er|ing))\b/, ""))
    && !/\b(?:stopped|failed|failing|declined|lost|cancell?ed|paused|lapsed|expir)\w*/.test(t) && !/\b(?:in|from|since|during|for)\s+(?:\d{4}|january|february|march|april|may|june|july|august|september|october|november|december|last)\b/.test(t)) {
    const money = /\bhow much\b|\bbring in\b|\b(?:a|per|each|every) month\b|\bmrr\b|\bworth\b|\brevenue\b|\bincome\b/.test(t);
    const who = /\b(?:donors?|givers?|people|sustainers?)\b/.test(t);
    return { kind: "screen_count", family: "recurring", which: money ? "money" : who ? "people" : "plans", words: text };
  }
  return null;
}

// ── ANSWERING FROM THE SCREEN ───────────────────────────────────────────────
const SCREENS = {
  tasks: { name: "the Tasks page" }, people: { name: "the Donors page" }, givers: { name: "the Annual report" },
  unthanked: { name: "Acknowledgments" }, recurring: { name: "Recurring giving" },
};
const cant = family => ({ line: `I couldn't read ${SCREENS[family].name} just now, so I won't guess a number. It has the count.` });

async function run(st, { get, role = "admin" }) {
  const f = st.family;
  if (f === "tasks") {
    const r = await get("/tasks/counts?scope=mine");
    if (r.status >= 300 || !r.body) return cant(f);
    const c = r.body, k = c[st.which] || 0;
    const scope = role === "admin" ? "yours and the ones nobody owns" : "your own, the Mine count on the Tasks page";   // ATLAS-16: the officer's count is hers, and says so
    const what = { overdue: `${plural(k, "task is", "tasks are")} overdue`, today: `${plural(k, "task is", "tasks are")} due today`, open: `${plural(k, "task is", "tasks are")} open` }[st.which];
    const rule = { overdue: "not done, and due before today", today: "not done, and due today", open: "not done, whatever the date" }[st.which];
    const word = { overdue: "overdue", today: "due today", open: "open" }[st.which];
    let everyone = "";
    if (role === "admin") {
      const all = await get("/tasks/counts?scope=all");
      const ka = all.status < 300 && all.body ? all.body[st.which] || 0 : null;
      if (ka != null && (ka !== k || st.everyone)) everyone = ` With everyone's tasks (choose Everyone on the page): ${n(ka)}.`;
    }
    const { TASKS_COUNTED } = await import("../../shared/taskShape.js");   // ATLAS-20 item 5: says what it counted
    return { line: `${what}: ${scope}, ${rule}.${everyone} Same as the Tasks page: ${n(k)} ${word}. Counted: ${TASKS_COUNTED}`, short: `${plural(k, "task", "tasks")} ${word} (${role === "admin" ? "yours and unassigned" : "yours"}, the Tasks page)`,
      link: { tab: "tasks", view: st.which === "open" ? "today" : st.which, ...(st.everyone ? { scope: "all" } : {}) } };
  }
  if (f === "people") {
    const r = await get("/donors?roleCounts=1&limit=1");
    const rc = r.status < 300 && r.body && r.body.roleCounts;
    if (!rc) return cant(f);
    const EV = require("../../shared/numbers/everyone");
    const tab = { everyone: "Everyone", donors: "Donors", contacts: "Contacts" }[st.which];
    const k = rc[st.which];
    const lead = { everyone: `You have ${plural(k, "person", "people")} on Everyone: ${n(rc.donors)} donors and ${n(rc.contacts)} contacts.`,
      donors: `${plural(k, "person is", "people are")} on the Donors tab: people and organizations marked as donors.`,
      contacts: `${plural(k, "person is", "people are")} on the Contacts tab: everyone who is not marked as a donor.` }[st.which];
    return { line: `${lead} ${st.which === "everyone" ? EV.SENTENCE : `Everyone is ${n(rc.everyone)}.`} Same as the ${tab} tab: ${n(k)}.`, short: `${n(k)} on the ${tab} tab`,
      link: { tab: "people", people: st.which } };
  }
  if (f === "givers") {
    const r = await get("/reports/annual?yearMode=fiscal");
    if (r.status >= 300 || !r.body || r.body.uniqueDonors == null) return cant(f);
    const a = r.body, k = a.uniqueDonors;
    const span = a.span && a.span.from ? ` (${require("../../shared/numbers/orgTime").formatCivil(a.span.from)} to ${require("../../shared/numbers/orgTime").formatCivil(a.span.to)})` : "";
    return { line: `${plural(k, "person", "people")} gave in ${a.label}${span}: each person with at least one gift, counted once; a refund or a gift refunded in full makes nobody a donor. Same as the Annual report: ${n(k)} donors.`,
      link: { tab: "reports", report: "annual", year: a.year, yearMode: "fiscal" } };
  }
  if (f === "unthanked") {
    const r = await get("/acknowledgments/backlog");
    const w = r.status < 300 && r.body && r.body.waiting;
    if (!w) return cant(f);
    const since = require("../../shared/numbers/orgTime").formatCivil(r.body.since);
    const older = r.body.beforeSentence ? ` ${r.body.beforeSentence}` : "";   // FIX-86 item 1
    const drafted = w.drafted ? ` ${plural(w.drafted, "has", "have")} a draft ready.` : "";
    // ATLAS-16 item 2: drafts asked for are their own figure, said first, then the queue they belong to.
    // ATLAS-17 item 3: drafts ready are the drafts in the queue (thankBacklog READY, the list Acknowledgments shows), not
    // the gifts that have one: a draft thanks a person for every gift they gave that day, so 214 gifts sat in 170 drafts.
    const ready = w.ready != null ? w.ready : w.drafted || 0;
    if (st.which === "drafts") return { line: `${plural(ready, "thank-you draft is", "thank-you drafts are")} ready to review in Acknowledgments, each written and not yet marked sent. The queue itself is ${plural(w.n, "gift", "gifts")} (${usd(w.cents)}) waiting to be thanked${w.drafted && w.drafted !== ready ? `; ${n(w.drafted)} of them are in those drafts, since one draft thanks a person for every gift they gave that day` : ""}. Same as Acknowledgments: ${plural(ready, "draft", "drafts")}, ${plural(w.n, "gift", "gifts")} waiting.`, short: `${plural(ready, "thank-you draft", "thank-you drafts")} ready`,
      link: { tab: "fundraising", section: "acknowledgments" } };
    return { line: `${plural(w.n, "gift", "gifts")} (${usd(w.cents)}) ${w.n === 1 ? "is" : "are"} waiting to be thanked since ${since}.${older}${drafted} ${r.body.definition || ""} Same as Acknowledgments: ${plural(w.n, "gift", "gifts")}, ${usd(w.cents)}.`.replace(/\s+/g, " "), short: `${plural(w.n, "gift", "gifts")} (${usd(w.cents)}) waiting to be thanked${!w.n && older ? `;${older.replace(/\.$/, "")}` : ""}`,
      link: { tab: "fundraising", section: "acknowledgments" } };
  }
  if (f === "recurring") {
    const r = await get("/recurring/movement");
    const h = r.status < 300 && r.body && r.body.headline;
    if (!h) return cant(f);
    const lead = st.which === "people" ? `${plural(h.people, "person gives", "people give")} on a running recurring plan (${plural(h.plans, "plan", "plans")}, ${usd(h.monthlyCents)} a month).`
      : `${h.sentence}`;
    const same = st.which === "people" ? `${n(h.people)} ${h.people === 1 ? "person" : "people"}` : `${plural(h.plans, "plan", "plans")}, ${usd(h.monthlyCents)} a month`;
    return { line: `${lead} ${h.stoppedSentence || ""} ${h.definition} Same as Recurring giving: ${same}.`, short: `${usd(h.monthlyCents)} a month from ${plural(h.plans, "recurring plan", "recurring plans")}${h.stopped ? `; ${plural(h.stopped, "plan has", "plans have")} been canceled` : ""}`, link: { tab: "fundraising", section: "recurring" } };
  }
  return null;
}

module.exports = { read, run, SCREENS };
