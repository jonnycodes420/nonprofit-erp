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
];

const LABEL = { retention: "Retention",  lapsed_list: "Lapsed 12+ months", lapsed_call: "Who to call first", major: "Major donors", major_asks: "Open asks", members: "Memberships", members_next: "Next to run out" };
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
    return { label, line: k ? `${label}: ${k.toLocaleString("en-US")} ${k === 1 ? "ask is" : "asks are"} open, ${usd(require("../money/cents").storedCentsOr0(t.amount))} in all, the Major Gifts page's Open asks.` : `${label}: none, by the Major Gifts page.`, link: { tab: "fundraising", section: "majorgifts" } };
  }
  const r = await get("/memberships");
  const by = r.status < 300 && r.body && r.body.byStatus;
  if (!by) return cant;
  if (key === "members") return { label, line: `${label}: ${require("./membersAsk").countsWords(by)}, the Memberships page's counts.`, link: { tab: "fundraising", section: "members" } };
  const next = (r.body.members || []).filter(m => (m.status === "active" || m.status === "grace") && m.expires_on).sort((a, b) => String(a.expires_on).localeCompare(String(b.expires_on)))[0];
  const day = d => require("../../shared/numbers/orgTime").formatCivil(String(d).slice(0, 10));
  return { label, line: next ? `${label}: ${next.donor_name}, ${next.level_name}, ${next.status === "grace" ? "ran out" : "runs out"} ${day(next.expires_on)}.` : `${label}: no current membership has an end date.`, link: next ? { tab: "donor", donorId: next.donor_id } : { tab: "fundraising", section: "members" } };
}

module.exports = { TOPICS, facetLine };
