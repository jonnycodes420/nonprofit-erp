// server/atlas/agent/tools.js · AGENT-6. WHAT THE AGENT MAY CALL.
//
// Every tool only reads. None takes an organization: `ctx` is made by the server from her sign-in (index.js), and each tool
// asks the app's own routes as her. `runTool` answers { result (what the model reads), people, list } and never throws a
// database error at the model.
"use strict";
const F = require("./find");
const L = require("./look");
const { marksByIds } = require("../../donors/peopleByIds");

const GT_TOPICS = ["lifetime", "erased", "month", "over", "goal", "thanks", "thank_first", "fund_balance", "waiting_to_post", "lybunt"];
const S = (description, extra = {}) => ({ type: "string", description, ...extra });
const tool = (name, description, properties) => ({ name, description, strict: true, input_schema: { type: "object", additionalProperties: false, properties, required: Object.keys(properties) } });

const FILTERS = { type: "array", description: `Every filter must hold (and). ${F.FIELD_HELP}`, items: { type: "object", additionalProperties: false, required: ["field", "op", "value"],
  properties: { field: S("The field."), op: S("How to match it."), value: S("The value as text; empty for yes, no, blank and not_blank.") } } };

const TOOLS = [
  tool("find_people", "Find people with the Donors list's own filters. Returns up to `limit` rows with their amounts, dates and phone, how many match in all, and who was left out and why.", {
    filters: FILTERS,
    purpose: S("call, email or ask when she means to do that with them: people marked do not call, email or solicit (and do not contact, and deceased) are left out and counted. Otherwise look.", { enum: ["look", "call", "email", "ask"] }),
    only_last_list: { type: "boolean", description: "True to look only among the people in the last list of this conversation." },
    sort: S("What to order by.", { enum: ["lifetime", "largest_gift", "last_gift_date", "first_gift_date", "gift_count", "name"] }),
    direction: S("Largest or latest first is desc.", { enum: ["desc", "asc"] }),
    limit: { type: "integer", description: "How many rows she asked for; 10 when she didn't say; at most 50." },
  }),
  tool("person", "One person's record: giving, recent gifts, last contact, timeline notes, household, open asks, next move and next step. Use an id another tool returned.", { id: S("The person's id.") }),
  tool("gifts", "Gifts themselves, newest first or largest first, with how many there are and their total.", {
    from: S("First day, 2026-07-01, or empty."), to: S("Last day, or empty."), over: S("Only gifts of more than this many dollars, or empty."), fund: S("Fund name, or empty."), campaign: S("Campaign name, or empty."),
    person_id: S("One person's id, or empty."), sort: S("Order.", { enum: ["newest", "largest"] }), limit: { type: "integer", description: "Rows to read, at most 50." },
  }),
  tool("figure", "The only way to get a total, a count of donors or gifts, an average or a rate. These are the numbers Reports and Home show.", {
    name: S("new_donor_count is first-time donors; donor_count is people who gave in the period; lybunt is gave last year and not yet this year; campaign_progress needs campaign; event_revenue needs event.", { enum: L.METRICS }),
    period: S("this_year and last_year are fiscal years. Use dates with from and to for anything else.", { enum: L.PERIODS }), from: S("First day with dates, else empty."), to: S("Last day with dates, else empty."),
    compare_with_last_year: { type: "boolean", description: "Also the same stretch a year earlier, and the change." },
    group_by: S("Break it down.", { enum: L.GROUPS }), fund: S("Fund name, or empty."), campaign: S("Campaign name, or empty."), event: S("Event name, or empty."),
    top: { type: "integer", description: "With raised, donor_count or new_donor_count: the people behind it, the largest givers first, this many. 0 for none." },
  }),
  tool("ground_truth", "The app's own figure and its printed sentence for what directors ask most. The only source for these: lifetime (all the organization has raised), erased (the erased line: how many people, how much, and that it is in no total), month (one month's total: from and to), over (how many gave more than, or at least, an amount between from and to), goal (what is left on a goal: name it, or leave name empty for Home's), thanks (the thank-you queue, gifts and dollars), thank_first (who to thank first), fund_balance (a fund's balance on the books and its money out: name the fund, or leave name empty for every fund together), waiting_to_post (gifts not on the books yet, with the oldest), lybunt (how many, their dollars, and the period it covers). Quote `printed` word for word. If it says the figure couldn't be read, say so; never estimate.", {
    topic: S("Which question.", { enum: GT_TOPICS }), from: S("First day for month or over, 2026-12-01, else empty."), to: S("Last day for month or over, else empty."),
    amount: S("For over: the dollars, else empty."), at_least: { type: "boolean", description: "For over: true when the amount itself counts (at least, or more)." }, name: S("For goal: the campaign's name; for fund_balance: the fund's; or empty.") }),
  tool("reasons", "Why something happened, as groups of people worked out by Steward, worth the most dollars first: giving_change (why giving is up or down this year), who_to_call (who to call this week and why), retention (why donors did not give again), stopped_monthly (monthly gifts that stopped), second_gift (first-time donors with no second gift).", {
    topic: S("Which question.", { enum: L.TOPICS }) }),
  tool("compute", "Arithmetic, done by Steward in whole cents: add, subtract, difference (larger less smaller), remaining (b is the goal, a is what is in so far), percent (a as a share of b). Each of a and b is a figure ref from this turn (f1) or an amount written in the question ($20,000). Use it for every sum; never work one out yourself.", {
    op: S("Which sum.", { enum: ["add", "subtract", "difference", "remaining", "percent"] }), a: S("A figure ref like f1, or an amount from the question."), b: S("A figure ref like f2, or an amount from the question.") }),
  tool("definitions", "What Steward means by each word for a kind of donor or a number, and how to look it up. Call it before using a word you are not certain Steward has.", {}),
  tool("screen", "What she has open right now: the page, the person, the list and its picked rows, the figures.", {}),
  tool("org", "The organization's name, today's date, its fiscal year's dates, its major gift amount, and who is asking, their role and portfolio.", {}),
];
const RUN = { find_people: F.findPeople, person: L.person, gifts: L.gifts, figure: L.figure, reasons: L.reasons, definitions: L.definitions, compute: (i, ctx) => require("./compute").compute(i, ctx), ground_truth: (i, ctx) => require("./truth").groundTruth(i, ctx), screen: L.screen, org: L.org };

// What the panel says while one runs.
const { usd } = require("./words");
function saying(name, i = {}) {
  if (name === "find_people") {
    const f = (i.filters || []).map(x => x.field), big = (i.filters || []).find(x => ["one_gift", "gave_total", "largest_gift", "lifetime"].includes(x.field));
    const amt = big && /^\$?[\d,]+(\.\d+)?$/.test(String(big.value)) ? require("../../money/cents").toCents(String(big.value).replace(/[$,]/g, "")) : null;
    if (f.includes("last_contact")) return `${amt ? `Looking at people who gave over ${usd(amt)}, and c` : "C"}hecking last contact`;
    return amt ? `Looking at people who gave over ${usd(amt)}` : "Looking through your people";
  }
  return { person: "Reading their record", gifts: "Looking at the gifts", figure: "Getting the number from Reports", reasons: "Comparing this year with last", definitions: "Checking what that word means here", compute: "Doing the sum", ground_truth: "Reading the figure your screens show", screen: "Looking at your screen", org: "Checking your fiscal year" }[name] || "Looking";
}
// Whoever a look-up names, the model reads what they are marked (do not call, deceased), from the record. A look-up that
// doesn't read marks itself has them added here, so none can hand over a person as if nothing were marked.
async function withMarks(out, ctx) {
  const bare = (out.people || []).filter(p => !p.marks);
  if (!bare.length) return out;
  const marks = await marksByIds(ctx.query, ctx.orgId, bare.map(p => p.donorId), ctx.req);
  for (const p of bare) p.marks = marks.get(p.donorId) || [];
  const tell = v => {
    if (Array.isArray(v)) return v.forEach(tell);
    if (!v || typeof v !== "object") return;
    if (v.id && !v.marks && (marks.get(v.id) || []).length) v.marks = marks.get(v.id);
    Object.values(v).forEach(tell);
  };
  tell(out.result);
  return out;
}
async function runTool(name, input, ctx) {
  if (!RUN[name]) return { result: { error: "There is no tool by that name." } };
  try { return await withMarks(await RUN[name](input && typeof input === "object" ? input : {}, ctx), ctx); }
  catch (e) {
    if (ctx.signal && ctx.signal.aborted) throw e;
    console.error(`[atlas agent] ${name}:`, e.message);
    return { result: { error: "That couldn't be read just now." } };
  }
}
module.exports = { TOOLS, RUN, runTool, saying, tool, S };
