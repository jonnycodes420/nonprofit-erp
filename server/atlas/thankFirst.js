// server/atlas/thankFirst.js · ATLAS-28 item 4. "WHO SHOULD I THANK FIRST?"
//
// Nothing read this in code, so the model chose: Home's calls, the newest gift or the largest, a different person each time.
// One rule, the one Home's "Thank first" moves are ranked by (shared/numbers/atStake.js): the most money waiting to be
// thanked, and between equals the one that has waited longest. The people and the dollars are thankBacklog.js waitingPeople,
// over the window Home and Acknowledgments count. Records that look like one person are one (sameName.js).
"use strict";
const TB = require("../../shared/numbers/thankBacklog");
const C = require("../../shared/numbers/compute");
const SAME = require("./sameName");

const WHO = /^(?:who(?:m)?|which (?:donor|person|giver)) (?:should|do|must|would|can|shall) (?:i|we) (?:thank|send (?:a )?thank[- ]?yous?(?: to)?|write (?:a )?thank[- ]?yous? to)(?: first| next| today| now| this week)?$|^who (?:needs|is owed|should get|gets) (?:a |the )?(?:first )?(?:thank[- ]?you|thanks|thanking)(?: first| next| today| now)?$|^who (?:should be|is|gets) (?:the )?(?:first (?:to|person to) (?:thank|be thanked)|thanked (?:first|next))$|^who (?:is )?(?:first|next) (?:to thank|in the thank[- ]?you queue)$/;
function read(text) {
  const t = require("./monthTotal").norm(text).replace(/\bwho's\b/g, "who is");
  return WHO.test(t) ? { kind: "thank_first", words: String(text || "").trim() } : null;
}

const n = (k, one, many) => `${Number(k).toLocaleString("en-US")} ${k === 1 ? one : many}`;
async function run(st, { query, orgId }) {
  const OT = require("../../shared/numbers/orgTime"), { today } = await require("../core/orgRow").orgRow(query, orgId);
  const since = await require("../../shared/numbers/stewardStart").stewardStartFor(query, orgId), sinceWords = OT.formatCivil(since);
  const [all, who] = await Promise.all([TB.backlog(query, orgId, since), TB.waitingPeople(query, orgId, since)]);
  const link = { tab: "fundraising", section: "acknowledgments" };
  if (!who.length) return { line: all.n ? `${n(all.n, "gift", "gifts")} (${C.usd(all.cents)}) ${all.n === 1 ? "is" : "are"} waiting since ${sinceWords}, all from people marked deceased. Open Acknowledgments to decide on each.` : all.before.n ? `No gift since ${sinceWords} is waiting, but ${TB.beforeWords(all)} Open the list in Acknowledgments to draft and thank them.` : `Nobody: every gift since ${sinceWords} has its thank-you.`, link, answer: null };
  const rows = (await SAME.collapse(who, null, { query, orgId })).rows, p = rows[0];
  const said = x => `${C.usd(x.cents)} in ${n(x.gifts, "gift", "gifts")}`;
  const next = rows.slice(1, 3);
  const line = `Thank ${p.name} first: ${said(p)} not yet thanked, the most waiting on any one record, ${p.gifts === 1 ? "given" : "the oldest given"} ${OT.formatCivil(p.oldest)}. ${p.drafted ? "The draft is ready in Acknowledgments." : "Open Acknowledgments to write it."}`
    + (next.length ? ` After them: ${next.map(x => `${x.name} (${C.usd(x.cents)})`).join(" and ")}.` : "")
    + ` In all, ${n(all.n, "gift", "gifts")} (${C.usd(all.cents)}) ${all.n === 1 ? "is" : "are"} waiting since ${sinceWords}.`;
  const shown = rows.slice(0, 5).map(x => ({ donorId: x.donorId, name: x.name, cents: x.cents, records: x.records,
    reason: [`${said(x)} waiting`, SAME.filedAs(x)].filter(Boolean).join(" · "), figure: { label: "Waiting to be thanked", cents: x.cents, source: { key: "unthanked", params: { since, to: today, donor: x.donorId, measure: "sum" } } } }));
  return { line, link, answer: { type: "list", topic: "thank_first", unit: "people", count: shown.length, more: 0, people: shown, ids: shown.map(x => x.donorId), offset: 0, filter: "gifts waiting to be thanked, the most money first",
    countSentence: "The most money waiting to be thanked, first.", definition: `${TB.SENTENCE} Ranked by the dollars waiting, then by how long they have waited.` } };
}

module.exports = { read, run };
