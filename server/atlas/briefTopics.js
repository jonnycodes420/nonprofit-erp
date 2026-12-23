// server/atlas/briefTopics.js · ATLAS-25 item 1. A BRIEFING ON LAPSED DONORS, MAJOR DONORS OR MEMBERSHIPS.
//
// Fleet (14 to 15 Dec), reproduced on staging (eec44b01, the walker): "Brief me on lapsed donors", "… major donors" and
// "… memberships" each said "I couldn't find lapsed donors in Steward. Add them first". A briefing's topic is matched
// against briefing.js TOPICS before anyone is looked up, and none of the three was a topic, so each was read as a
// person's name. They are topics now, each with its own lines, and every line is a screen's own read:
//   lapsed        Reports > LYBUNT (briefing.js, ATLAS-16's reading of "lapsed")
//   lapsed_list   the Donors list's Lapsed filter, the rolling 12 months
//   lapsed_call   who to call first of the ones you can ask (populations.js populationCallAnswer)
//   major         the Donors list's Giving level: Major, with the org's own cut point
//   major_asks    Major Gifts' open asks, for someone who may open that page (else the line is left out)
//   members       the Memberships page's four counts
//   members_next  the next membership to run out, from the Members list
"use strict";

const TOPICS = [
  { re: /^(?:our |the |my )?(?:lapsed|lapsing|lybunt)(?: (?:donors?|supporters|givers|people|members of our donor base))?$|^(?:our |the )?(?:donors?|people|supporters) who(?:'ve| have)? (?:lapsed|stopped giving)$/, facets: ["lapsed", "lapsed_list", "lapsed_call"] },
  { re: /^(?:our |the |my )?major (?:donors?|givers|supporters|gifts?(?: donors| program)?)$/, facets: ["major", "major_asks"] },
  { re: /^(?:our |the |my )?(?:donor |overall )?retention(?: rate| figures?| numbers?)?(?: .*)?$/, facets: ["retention", "lapsed", "lapsed_call"] },   // FIX-63 item 3
  { re: /^(?:our |the |my )?(?:memberships?|members|membership program)$/, facets: ["members", "members_next"] },
  // FIX-77 item 2: "Brief me on planned giving" said "I couldn't find planned giving" (AI off) or asked what it meant (AI on).
  // FIX-84 item 4: two of the same said together ("planned gifts and bequests").
  { re: /^(?:our |the |my )?(?:planned giving|planned gifts?|legacy giving|legacy gifts?|legacy society|bequests?|estate gifts?|estate giving|planned giving (?:program|donors|prospects|pipeline))(?:,? (?:and|&|or) (?:our |the )?(?:planned giving|planned gifts?|legacy giving|legacy gifts?|legacy society|bequests?|estate gifts?|estate giving))?$/, facets: ["planned", "planned_people", "planned_open", "planned_cant"] },
];
// FIX-77 item 2: "… for our organization", "… for us" name no one: the topic is the words before them.
const FOR_US = /\s+(?:for|at|in|of) (?:our|my|the) (?:org|organi[sz]ation|nonprofit|team|charity|church|ministry|board|shop)$|\s+for us$/;

const LABEL = { planned: "Planned giving", planned_people: "Expectancies", planned_open: "Open conversations", planned_cant: "What I can't see", retention: "Retention",  lapsed_list: "Lapsed 12+ months", lapsed_call: "Who to call first", major: "Major donors", major_asks: "Open asks", members: "Memberships", members_next: "Next to run out" };
const first = s => { const m = /^(.+?[.!?])(?:\s|$)/.exec(String(s || "")); return (m ? m[1] : String(s || "")).trim(); };
const usd = c => require("../money/cents").formatCentsPlain(Math.round(Number(c) || 0));

// One line, { label, line, link?, answer? }; { skip: true } for a line this person's role doesn't open; null when the
// key isn't one of these.
async function facetLine(key, { get, query, orgId }) {
  const label = LABEL[key];
  if (!label) return null;
  const cant = { label, line: `${label}: I can't read that one here just now; ask it on its own.`, cant: true };
  if (key === "retention") {   // FIX-63 item 3: the Home and Reports figure, this year against last
    const o = await require("./retentionAsk").run({ kind: "retention", why: true }, { get, query, orgId });
    return o && o.answer ? { label, line: o.line, link: o.link, answer: o.answer } : cant;
  }
  if (key === "planned" || key === "planned_people" || key === "planned_open") return plannedLine(key, label, { get });
  if (key === "planned_cant") return { label, line: `${label}: a planned gift nobody has told you about, and what a will or trust actually says. Steward knows only what is recorded on each person's record.` };
  if (key === "lapsed_list") {
    const o = await require("./populations").populationAnswer("lapsed", { get, query, orgId });
    return o && o.line ? { label, line: `${label}: ${first(o.line)} No gift in the last 12 months, the Donors list's Lapsed filter.`, link: { tab: "people" } } : cant;
  }
  if (key === "lapsed_call") {
    const o = await require("./populations").populationCallAnswer("lapsed_askable", { query, orgId });
    const ppl = ((o && o.answer && o.answer.people) || []).slice(0, 3);
    if (!o) return cant;
    if (!ppl.length) return { label, line: `${label}: no one lapsed is someone you can ask right now.` };
    return { label, line: `${label}: ${ppl.map((p, i) => `${i + 1}. ${p.name} (${usd(p.cents)} lifetime)`).join(", ")}. Lapsed, by lifetime giving, leaving out anyone marked do not contact or do not solicit.`,
      link: { tab: "donor", donorId: ppl[0].donorId }, answer: o.answer };
  }
  if (key === "major") {
    const w = encodeURIComponent(JSON.stringify({ conditions: [{ field: "level", op: "is", value: "major" }] }));
    const r = await get(`/donors?where=${w}&sort=lifetime&dir=desc&limit=3`);
    const list = r.status < 300 && r.body && Array.isArray(r.body.donors) ? r.body.donors : null;
    if (!list) return cant;
    const cuts = await require("../donors/donorStatus").cutsFor(orgId);
    const n = Number(r.body.total != null ? r.body.total : list.length) || 0;
    const cut = `${usd(cuts.majorCents)} or more in the last 12 months, the Donors list's Giving level: Major`;
    if (!n) return { label, line: `${label}: no one has given ${cut}. The cut point is in Settings, Giving levels.`, link: { tab: "people" } };
    const cents = require("../money/cents").storedCentsOr0;
    const people = list.map(d => ({ donorId: d.id, name: d.name, reason: `Lifetime ${usd(cents(d.total_giving))}`, lifetime: `Lifetime ${usd(cents(d.total_giving))}` }));
    return { label, line: `${label}: ${n.toLocaleString("en-US")} ${n === 1 ? "has" : "have"} given ${cut}. By lifetime giving: ${list.map(d => `${d.name} (${usd(cents(d.total_giving))})`).join(", ")}${n > list.length ? `, and ${n - list.length} more` : ""}.`,
      link: { tab: "people" }, answer: { type: "list", unit: "people", question: "Major donors", count: n, more: Math.max(0, n - people.length), people, ids: people.map(p => p.donorId), offset: 0, filter: "Giving level: Major",
        countSentence: `${n.toLocaleString("en-US")} ${n === 1 ? "person is" : "people are"} at the Major level.`, definition: `Given ${cut}.` } };
  }
  if (key === "major_asks") {
    const r = await get("/major-gifts/dashboard");
    if (r.status === 403) return { skip: true };
    const t = r.status < 300 && r.body && r.body.tiles && r.body.tiles.pipeline;
    if (!t) return cant;
    const k = Number(t.count) || 0;
    return { label, line: k ? `${label}: ${k.toLocaleString("en-US")} ${k === 1 ? "ask is" : "asks are"} open, ${usd(require("../money/cents").storedCentsOr0(t.amount))} in all, the Major Gifts page's Open asks.` : `${label}: none, by the Major Gifts page.`, link: { tab: "fundraising", section: "proposals" } };   // FIX-79: Open asks are Major Gifts → Proposals
  }
  const r = await get("/memberships");
  const by = r.status < 300 && r.body && r.body.byStatus;
  if (!by) return cant;
  if (key === "members") return { label, line: `${label}: ${require("./membersAsk").countsWords(by)}, the Memberships page's counts.`, link: { tab: "fundraising", section: "members" } };
  const next = (r.body.members || []).filter(m => (m.status === "active" || m.status === "grace") && m.expires_on).sort((a, b) => String(a.expires_on).localeCompare(String(b.expires_on)))[0];
  const day = d => require("../../shared/numbers/orgTime").formatCivil(String(d).slice(0, 10));
  return { label, line: next ? `${label}: ${next.donor_name}, ${next.level_name}, ${next.status === "grace" ? "ran out" : "runs out"} ${day(next.expires_on)}.` : `${label}: no current membership has an end date.`, link: next ? { tab: "donor", donorId: next.donor_id } : { tab: "fundraising", section: "members" } };
}

// FIX-77 item 2: the Home card's Planned giving, each expectancy with its stage, and the open conversations with their next
// step. Read as her through the routes that show them: Home's card, GET /planned-giving/people, each person's Thread.
async function plannedLine(key, label, { get }) {
  const ppl = n => `${n.toLocaleString("en-US")} ${n === 1 ? "person" : "people"}`;
  const pr = await get("/planned-giving/people");
  const B = pr.status < 300 && pr.body && Array.isArray(pr.body.people) ? pr.body : null;
  if (pr.status === 403) return { label, line: `${label}: you see only the people assigned to you, so planned giving across everyone isn't open to you. An admin can brief you on it.`, cant: true };
  if (!B) return { label, line: `${label}: I can't read that one here just now; ask it on its own.`, cant: true };
  const n = B.total;
  if (key === "planned") {
    const r = await get("/home/five").catch(() => null);
    const card = r && r.status < 300 && r.body ? r.body.planned : null;
    const signs = card ? Number(card.count) || 0 : null;
    const top = card && Array.isArray(card.top) ? card.top : [];
    const onFile = `${ppl(n)} ${n === 1 ? "has" : "have"} a planned gift on file${B.bequests ? `, ${B.bequests.toLocaleString("en-US")} of them a bequest` : ""}`;
    const sign = signs == null ? "" : signs ? ` ${ppl(signs)} more ${signs === 1 ? "shows" : "show"} a sign worth a conversation${top.length ? `: ${top.map(p => p.name).join(", ")}` : ""}.` : " No one else shows a sign worth a conversation yet.";
    return { label, line: `${label}: ${onFile}, the Home card's Planned giving.${sign}`, link: { tab: "home" } };
  }
  if (!n) return key === "planned_people" ? { label, line: `${label}: none on file. When someone tells you about a bequest, a trust or an annuity, add it on their profile's Planned giving.` } : { skip: true };
  if (key === "planned_people") {
    const each = B.people.map(p => `${p.name} (${[...p.expectancies, ...p.designations].join("; ") || "marked on the profile"}${p.stage ? `; stage ${p.stage}` : "; not on a pipeline board"})`);
    return { label, line: `${label}: ${each.join(", ")}${n > B.people.length ? `, and ${n - B.people.length} more` : ""}.`, link: { tab: "donor", donorId: B.people[0].donorId },
      answer: { type: "list", unit: "people", question: "Planned giving", count: n, more: Math.max(0, n - B.people.length), people: B.people.map(p => ({ donorId: p.donorId, name: p.name, reason: [...p.expectancies, ...p.designations].join("; ") || "Marked on the profile" })),
        ids: B.people.map(p => p.donorId), offset: 0, countSentence: `${ppl(n)} with a planned gift on file.`, definition: B.sentence || null } };
  }
  // Each one's open conversation: the Thread's open thread, its next step and when it is due.
  const open = [];
  for (const p of B.people) {
    const t = await get(`/threads?donorId=${encodeURIComponent(p.donorId)}&scope=all`);
    const th = t.status < 300 && t.body && Array.isArray(t.body.list) ? t.body.list.filter(x => x.kind === "thread" && x.nextStep) : [];
    if (th.length) open.push({ ...p, step: th[0].nextStep.label, due: th[0].nextStep.due || null });
  }
  const day = d => require("../../shared/numbers/orgTime").formatCivil(String(d).slice(0, 10));
  if (!open.length) return { label, line: `${label}: none. ${n > B.people.length ? `Of the ${B.people.length} named here, no one` : "No one"} with a planned gift on file has an open conversation, so the next step is to start one with ${B.people[0].name}.`, link: { tab: "donor", donorId: B.people[0].donorId } };
  const soon = open.slice().sort((a, b) => String(a.due || "9999").localeCompare(String(b.due || "9999")))[0];
  return { label, line: `${label}: ${ppl(open.length)} with a planned gift on file ${open.length === 1 ? "has" : "have"} one open. ${open.map(p => `${p.name}: ${p.step}${p.due ? `, due ${day(p.due)}` : ""}`).join("; ")}. Next step: ${soon.step} with ${soon.name}.`,
    link: { tab: "donor", donorId: soon.donorId } };
}

module.exports = { TOPICS, FOR_US, facetLine };
