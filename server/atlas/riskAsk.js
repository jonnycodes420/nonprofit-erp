// server/atlas/riskAsk.js · FIX-88 item 5. "WHAT IS OUR BIGGEST RISK?" IS THE MONEY YOU ARE EXPECTING THAT IS LATE.
//
// Fleet (22 to 23 Dec): "What is our biggest risk right now?" was refused, while a briefing asked for "one risk you see"
// named one. Reproduced on staging (62d68818, the walker): "Steward doesn't have a measure called risk".
//
// Read in code before any model, AI on or off, in Atlas, the Ask box and a briefing. Three kinds of money an organization
// could expect and that is late, each its own screen's figure, read as her:
//   drift       GET /drift               donors past their own giving pattern, their usual gifts added (Drift's At risk)
//   pledges     GET /fundraising/pledges what is past due on open pledges (the Pledges page's overdue)
//   recurring   GET /recurring/roster    plans past due on Recurring giving, the one payment each is behind
// Ranked by dollars, never added together (one person can be in two). It ends on a person and a step; someone whose gift
// waits for a thank-you is thanked first (nextMove.stepLeads, the rule "Who should I call today?" uses).
"use strict";
const { storedCentsOr0, formatCentsPlain } = require("../money/cents");
const CS = require("../../shared/numbers/chosenSums");
const usd = c => formatCentsPlain(Math.round(c || 0));
const n = x => Number(x || 0).toLocaleString("en-US");
const tidy = s => String(s || "").toLowerCase().replace(/[’']/g, "'").replace(/[?.!]+\s*$/, "").replace(/\s+/g, " ").trim();

const LEAD = "(?:(?:and|so|ok(?:ay)?|hey|atlas)[,\\s]+)*(?:(?:can|could|would) you )?(?:please )?";
const NOW = "(?:\\s+(?:right now|now|today|at the moment|currently|this (?:week|month|quarter|year)|you see|you can see|that you see|do you see|for us|to us|we (?:have|face)|facing us))*";
const SIZE = "(?:single )?(?:biggest|largest|greatest|main|top|number one|most serious|worst)";
const ASKS = [
  new RegExp(`^${LEAD}(?:what(?:'s| is| are| do you see as)?|name|tell me|give me|show me)\\s+(?:about )?(?:our|the|my|one|a)\\s+(?:${SIZE}\\s+)?(?:fundraising |financial |giving |revenue )?risks?${NOW}$`),
  new RegExp(`^${LEAD}what (?:should|do) (?:i|we) (?:need to )?(?:worry|be worried|be concerned) (?:about|most about)(?: (?:the )?most)?${NOW}$`),
  new RegExp(`^${LEAD}(?:where|how) are we (?:most )?(?:at risk|exposed)${NOW}$`),
  new RegExp(`^${LEAD}what(?:'s| is) (?:most )?at risk${NOW}$`),
];
const read = text => { const t = tidy(text); return t && t.length <= 160 && ASKS.some(re => re.test(t)) ? { kind: "risk", words: String(text || "").trim() } : null; };

const people = k => (k === 1 ? "donor is" : "donors are");
const KINDS = [
  { key: "drift", path: "/drift?all=1", where: "Drift", total: b => storedCentsOr0(b.atRiskAmount), none: "no donor is past their own giving pattern",
    rows: b => (Array.isArray(b.list) ? b.list.map(r => ({ donorId: r.donorId, name: r.donorName, cents: storedCentsOr0(r.usualGift), why: r.reason })) : null),
    says: (k, c) => `${n(k)} ${people(k)} past their own giving pattern, ${usd(c)} in usual gifts`, usual: c => `usually gives ${usd(c)}`, step: "Call or write to them" },
  { key: "pledges", path: "/fundraising/pledges", where: "Pledges", total: b => storedCentsOr0(b.overdue), none: "no pledge payment is past due",
    rows: b => (Array.isArray(b.pledges) ? b.pledges.map(p => ({ donorId: p.donorId, name: p.donorName, cents: storedCentsOr0(p.overdue) })).filter(p => p.cents > 0) : null),
    says: (k, c) => `${n(k)} ${k === 1 ? "pledge is" : "pledges are"} past due, ${usd(c)}`, usual: c => `${usd(c)} past due on a pledge`, step: "Remind them about the payment" },
  { key: "recurring", path: "/recurring/roster", where: "Recurring giving", total: b => CS.pastDueCents(b.subs), none: "no recurring plan is past due",
    rows: b => (Array.isArray(b.subs) ? CS.pastDuePlans(b.subs).map(s => ({ donorId: s.donorId, name: s.donorName, cents: storedCentsOr0(s.amount) })) : null),
    says: (k, c) => `${n(k)} recurring ${k === 1 ? "plan is" : "plans are"} past due, ${usd(c)} for ${k === 1 ? "the payment it is" : "the payment each is"} behind`, usual: c => `${usd(c)} past due on a recurring plan`, step: "Ask them about the missed payment" },
];
const CANT_SEE = "Steward can't see a grant that may not be renewed, a cost coming, or what a donor plans to do.";
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);

async function firstStep(kind, person, { query, orgId, viewer }) {
  if (!query || !orgId || !person.donorId) return kind.step;
  const NM = require("../../shared/numbers/nextMove"), W = require("../../shared/numbers/holdWords"), id = person.donorId;
  const holds = await require("../../shared/numbers/mayAsk").holdsFor(query, orgId, [id], null, await require("../auth/portfolio").apart(viewer, orgId, [id])), hold = holds.get(id) || null;
  if (NM.stepLeads(hold, kind.step)) return kind.step;
  return W.lineOf(hold === "check" ? "check" : "thank", W.markOf(holds, id));
}

// { line, short, link, answer }: `short` is a briefing's line.
async function run(st, { get, query = null, orgId = null, viewer = null }) {
  const got = await Promise.all(KINDS.map(async k => {
    const r = await get(k.path).catch(() => null);
    const rows = r && r.status < 300 && r.body ? k.rows(r.body) : null;
    return { ...k, rows: rows && rows.sort((a, b) => b.cents - a.cents), cents: rows ? k.total(r.body) : 0, early: k.key === "drift" && rows ? Number(((r.body.counts || {}).driftingMedium)) || 0 : 0 };
  }));
  const unread = got.filter(k => !k.rows), clear = got.filter(k => k.rows && !k.rows.length);
  const late = got.filter(k => k.rows && k.rows.length).sort((a, b) => b.cents - a.cents);
  const missed = unread.length ? ` I couldn't read ${unread.map(k => k.where).join(" or ")} just now, so that part is missing.` : "";
  // Drift's own rule: an early sign is not in its At risk figure, so it is said and never counted.
  const early = got[0].early, watch = early ? ` Drift also shows ${n(early)} early ${early === 1 ? "sign" : "signs"}, not counted here.` : "";
  if (unread.length === got.length) return { line: `I couldn't read ${unread.map(k => k.where).join(", ")} just now, so I won't guess. Ask me again in a minute.`, failed: true };
  if (!late.length) {
    const none = clear.map(k => k.none).join(", and ");
    return { line: `Nothing you're expecting is late: ${none}.${watch}${missed} ${CANT_SEE}`, short: `nothing you're expecting is late: ${none}`, link: { tab: "dashboard" } };
  }
  const top = late[0], first = top.rows[0], step = await firstStep(top, first, { query, orgId, viewer });
  const start = `Start with ${first.name} (${top.usual(first.cents)}). ${step.replace(/\.$/, "")}.`;
  const rest = late.slice(1).map(k => k.says(k.rows.length, k.cents));
  return {
    line: `Your biggest risk is money you're expecting that is late: ${top.says(top.rows.length, top.cents)}, as ${top.where} shows.${rest.length ? ` After that, ${rest.join("; and ")}.` : ""}${watch}${missed} ${start} ${CANT_SEE} `
      + `Counted: ${late.map(k => k.where).join(", ")}, ${late.length > 1 ? "each on its own and ranked by dollars; they are not added together, because one person can be in two" : "that screen's own rows"}.`,
    short: `${top.says(top.rows.length, top.cents)}. ${start}`,
    link: { tab: "donor", donorId: first.donorId },
    answer: { type: "why", count: top.rows.length, more: Math.max(0, top.rows.length - 10), definition: `${cap(top.where)}'s own rows, largest first.`,
      people: top.rows.slice(0, 10).map(p => ({ donorId: p.donorId, name: p.name, reason: [cap(top.usual(p.cents)), p.why ? String(p.why).replace(/\.$/, "") : ""].filter(Boolean).join(". ") + ".", atStake: usd(p.cents), cents: p.cents })) },
  };
}

module.exports = { read, run, CANT_SEE };
