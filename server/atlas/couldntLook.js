// server/atlas/couldntLook.js · FIX-61 item 4. ATLAS COULDN'T LOOK JUST NOW IS NOT "STEWARD DOESN'T HOLD IT".
//
// When the model could not be reached (an error, a timeout, a usage limit, the AI switch turned off mid-question), Atlas
// told a director "I can't answer that from what Steward keeps", which was false: Steward had it and Atlas never looked. Or
// it fell to the readers from before AGENT-6 and gave another question's answer: "How much came in for the Scholarship Fund
// this year?" got every fund's total, and "between July 1 and today?" got today's. So a question Atlas could not look up
// says that, with when to ask again and the page that holds the answer, and nothing is guessed in its place.
// An organization whose AI is off keeps its template answers; this is only for a look that was started, or should have been.
"use strict";

// The page that holds the answer, by what the question names. First match wins; null when no one page does.
const PAGES = [
  [/\b(?:lybunts?|sybunts?)\b/i, "the LYBUNT report", { tab: "reports", report: "lybunt" }, "/app/reports"],
  [/\b(?:retention|reports?|year[- ]end)\b/i, "Reports", { tab: "reports" }, "/app/reports"],
  [/\b(?:volunteers?|shifts?|hours)\b/i, "Volunteers", { tab: "volunteers" }, "/app/volunteers"],
  [/\b(?:grants?|funders?)\b/i, "Grants", { tab: "grants" }, "/app/grants"],
  [/\b(?:events?|gala|tickets?|attend(?:ed|ees?)?|rsvps?)\b/i, "Events", { tab: "events" }, "/app/events"],
  [/\b(?:expenses?|spent|spend|budget|bank|bills?|ledger)\b/i, "Finance", { tab: "finance" }, "/app/finance"],
  [/\b(?:monthly|recurring)\b/i, "Recurring giving", { tab: "fundraising", section: "recurring" }, "/app/fundraising"],
  [/\b(?:tasks?|to-?dos?|overdue|follow-?ups?)\b/i, "Tasks", { tab: "tasks" }, "/app/tasks"],
  [/\b(?:who|whom|whose|which (?:donors?|people|of)|donors?|people|households?|givers?|everyone|someone|list our|show me the|only the ones|just the ones)\b/i, "Donors", { tab: "people" }, "/app/donors"],
  [/\b(?:raised?|came in|come in|giving|gave|gifts?|donations?|pledges?|funds?|campaigns?|appeals?|money|brought in)\b/i, "Fundraising", { tab: "fundraising" }, "/app/fundraising"],
];
const words = s => String(s || "").toLowerCase().replace(/[’']s\b|s[’'](?=\s|$)/g, "").match(/[\p{L}\p{N}]+/gu) || [];

// Who the question names: everyone whose whole name it says, else everyone with a capitalised word of it (LYBUNT is not a name).
function peopleIn(text, all) {
  const said = ` ${words(text).join(" ")} `;
  const whole = (all || []).filter(p => { const n = words(p.name); return n.length > 1 && said.includes(` ${n.join(" ")} `); });
  if (whole.length) return whole;
  const caps = (String(text || "").match(/(?<=\s)\p{Lu}[\p{L}'’-]{2,}/gu) || []).filter(w => w !== w.toUpperCase()).flatMap(words);
  const ids = new Map();
  for (const w of caps) for (const p of all || []) if (words(p.name).some(n => n === w || n + "s" === w)) ids.set(p.id, p);
  return [...ids.values()];
}

// { label, link, href } or null. `onPage`: whose record is open, for "how much has she given?".
function pageFor(text, { all = [], onPage = null } = {}) {
  const t = String(text || "");
  const named = peopleIn(t, all), p = (named.length === 1 && named[0]) || (onPage && /\b(?:she|he|they|her|his|him|them|their|this (?:donor|person))\b/i.test(t) ? onPage : null);
  if (p) return { label: `${p.name}'s profile`, link: { tab: "donor", donorId: p.id }, href: `/app/donors/${encodeURIComponent(p.id)}` };
  const hit = PAGES.find(([re]) => re.test(t)) || (named.length ? PAGES.find(x => x[1] === "Donors") : null);
  return hit ? { label: hit[1], link: hit[2], href: hit[3] } : null;
}

const SAID = "I couldn't look that up just now.";
const isLate = e => /timed? ?out|timeout|out of time/i.test(`${(e && e.name) || ""} ${(e && e.message) || e || ""}`);
// `until`: the day's AI budget is spent, and when it starts again (budgetDoor.js, after the budget's own sentence).
// `later`: the AI account is at its limit and gave no date (server/core/aiLimit.js).
// `late`: the model was reached and ran past its time (ATLAS-21 item 6 says so in words).
function couldntLook(text, opts) {
  const page = pageFor(text, opts);
  if (opts && opts.later) return { line: `I couldn't look that up without it. Try again later${page ? `, or open ${page.label} yourself` : ""}.`, link: page ? page.link : null, page: page ? { label: page.label, href: page.href } : null };
  if (opts && opts.until) return { line: `I couldn't look that up without it. Ask me again after ${opts.until}${page ? `, or open ${page.label} yourself` : ""}.`, link: page ? page.link : null, page: page ? { label: page.label, href: page.href } : null };
  return { line: `${SAID}${opts && opts.late ? " I ran out of time." : ""} Ask me again in a minute${page ? `, or open ${page.label} yourself` : ""}.`, link: page ? page.link : null, page: page ? { label: page.label, href: page.href } : null };
}

module.exports = { SAID, couldntLook, isLate, pageFor };
