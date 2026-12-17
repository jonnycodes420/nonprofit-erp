// server/org/aiBudget.js · FIX-63 item 3. ONE AI BUDGET A DAY, ONE RULE, ONE SENTENCE.
//
// Fleet (17 Dec): from about 5 AM Atlas explained one thing three ways ("today's budget for looking things up", "today's
// lookup budget", "this month's budget"), some counts still answered, and a retention briefing said it "could not find"
// figures two screens show. There were two meters (a day's AI calls, SCALE-1, and a day's look-up tokens, AGENT-6), each
// with its own words and its own door.
//
// THE RULE. An organization has one AI budget a day, on its ai_usage row. It holds DAILY_CALLS model calls and
// DAILY_TOKENS look-up tokens; whichever runs out first is the budget running out, for every AI feature
// (aiClient.js chargeAiBudget). What is left is the smaller share of the two. It starts again at midnight UTC, said
// in the organization's own time. The last RESERVE of it is kept for briefings: below that, Atlas stops looking other
// questions up. Every place that says so reads `sentence` here.
//
// The numbers, and why, are in docs/decisions/agent-and-ai.md ("The AI budget").
"use strict";

// $1 buys 500,000 of these at $2 a million input tokens (Claude Sonnet 5.5).
const DAILY_TOKENS = () => { const n = parseInt(process.env.ATLAS_AGENT_DAILY_TOKENS, 10); return n >= 0 ? n : 2000000; };
const DAILY_CALLS = () => Math.max(1, Number(process.env.AI_DAILY_CALLS_PER_ORG) || 2000);
const RESERVE = 0.1;

// Midnight UTC after `now`, in words: "7:00 PM EST today". Another zone's midnight UTC can be tomorrow there.
function resetWords(tz, now = new Date()) {
  const at = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
  const zone = tz || "America/New_York";
  const day = d => new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(d);
  const time = new Intl.DateTimeFormat("en-US", { timeZone: zone, hour: "numeric", minute: "2-digit", timeZoneName: "short" }).format(at);
  return `${time.replace(/ /g, " ")} ${day(at) === day(now) ? "today" : "tomorrow"}`;
}

// What a row's two meters say. Pure. `left` is a share from 0 to 1.
function stateOf({ calls = 0, tokens = 0, tz = null, now = new Date() } = {}) {
  const share = (used, all) => (all > 0 ? Math.max(0, 1 - Number(used || 0) / all) : 0);
  const left = Math.min(share(calls, DAILY_CALLS()), share(tokens, DAILY_TOKENS()));
  const spent = left <= 0, low = !spent && left <= RESERVE;
  // never "0% left" while some is, nor "100%" once any is used
  const pct = spent ? 0 : left >= 1 ? 100 : Math.min(99, Math.max(1, Math.round(left * 100)));
  const resets = resetWords(tz, now);
  const sentence = spent ? `Your organization's AI budget for today is used up (0% left). It resets at ${resets}.`
    : low ? `Your organization's AI budget for today is nearly used up (${pct}% left, kept for briefings). It resets at ${resets}.`
    : `${pct}% of your organization's AI budget for today is left. It resets at ${resets}.`;
  return { spent, low, left, pct, resets, sentence };
}

async function budget(query, orgId) {
  const [r] = await query(`SELECT o.timezone, u.calls, u.agent_tokens FROM orgs o
      LEFT JOIN ai_usage u ON u.org_id = o.id AND u.day = (NOW() AT TIME ZONE 'UTC')::date WHERE o.id = ?`, [orgId]);
  return stateOf({ calls: r && r.calls, tokens: r && r.agent_tokens, tz: r && r.timezone });
}

module.exports = { budget, stateOf, resetWords, DAILY_TOKENS, DAILY_CALLS, RESERVE };
