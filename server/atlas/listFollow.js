// server/atlas/listFollow.js · FIX-77 item 3. A FOLLOW-UP WORKS ON THE LIST ATLAS JUST GAVE.
//
// Fleet (Wave 14, 21 Dec, 311b7a7b): after a list of 55 people, "Name the sixth one." quietly re-ran a different period
// and answered from 26. Reproduced on staging (68f0a5df, the walker, AI on): "the first three" after 1,583 lapsed donors
// answered from a fresh look-up of 50 ("50 people, 47 more in the list" under "The first three"). The readers for these
// shapes existed (pickFollow, followSubject) but ran only after the agent, so with AI on the model answered them with a
// new search. They are read here, in code, before any model (firstReaders.js), on the list as it was given:
//   pick     "name the sixth", "the sixth one", "number 12": that place on the list, in its order
//   head     "the first three", "just the top 5": the first N (followSubject.runHead)
//   where    "just the ones in Lexington", "which of them are in Lexington": the list kept to that city, in its order
// A back-reference with no list before it in the conversation is said plainly, never answered from a new search.
"use strict";
const PF = require("./pickFollow");
const FS = require("./followSubject");
const LB = require("./listBack");

const norm = t => String(t || "").toLowerCase().replace(/[’‘`]/g, "'").replace(/[?!.]+\s*$/, "").replace(/\s+/g, " ").trim();
const WHERE = /^(?:(?:and|so|ok|okay|now)[, ]+)?(?:(?:show me|give me|list|name|which are|who are) )?(?:just |only )?(?:the ones|those|them|the people|the donors|which (?:ones|of (?:them|those))|which of (?:them|those) (?:are|live)|any of (?:them|those))(?: (?:who|that) (?:are|live|lives)| living)? (?:in|from) ([a-z][a-z .'-]{1,40})$/;
// A head with nothing but the list to be the head of ("the first three", "five of them"); "the first 5 donors" is a question.
const BACK_HEAD = /\b(?:of (?:them|those|that list)|(?:on|from) that list)\b|^(?:(?:and|so|ok|okay|now)[, ]+)?(?:just |only )?(?:the )?first (?:\d{1,2}|two|three|four|five|six|seven|eight|nine|ten)$/;
const PLACE_WORDS = /\b(?:the last|this|that|last|next) (?:year|month|week|quarter)\b|\b(?:19|20)\d\d\b|\b(?:january|february|march|april|may|june|july|august|september|october|november|december)\b/;
const NAMING = /\b(?:name|who(?:'s| is| was)|what(?:'s| is) the name of)\b/;
const ORDINAL = ["", "first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth"];
const place = k => ORDINAL[k] ? `The ${ORDINAL[k]}` : `Number ${k}`;
const titleCase = s => s.replace(/\b[a-z]/g, c => c.toUpperCase());
const fake = { id: "x", context: { list: Array.from({ length: 99 }, (_, i) => ({ donorId: `x${i}`, name: "x" })), listCount: 99 } };

// "Some words. Name the sixth one." is read on its last sentence too.
const candidates = text => {
  const parts = String(text || "").split(/(?<=[.!?])\s+/).map(s => s.trim()).filter(Boolean);
  return parts.length > 1 ? [String(text || ""), parts[parts.length - 1]] : [String(text || "")];
};
const hasList = prior => !!(prior && prior.context && ((prior.context.list || []).length || (prior.context.lastList || []).length));

function shape(t, prior) {
  const pick = PF.read(t, prior);
  // "Name the sixth" is told which one it is; "Tell me more about the second one" starts with the person (W-1207-Atlas-04).
  if (pick) return pick[0].kind === "about" && NAMING.test(norm(t)) ? { ...pick[0], lead: `${place(pick[0].k)} on that list is ${pick[0].who}.` } : pick[0];
  const head = FS.read(t, prior);
  if (head && head.kind === "list_head") return head;
  const w = WHERE.exec(norm(t));
  if (w && !PLACE_WORDS.test(w[1]) && hasList(prior)) return { kind: "list_where", city: titleCase(w[1].trim()), follows: prior.id, words: String(t).trim() };
  return null;
}

// The step, or null. `prior`: AN.priorContext's.
function read(text, prior) {
  for (const t of candidates(text)) {
    const st = prior ? shape(t, prior) : null;
    if (st) return st.words ? { ...st, words: String(text).trim() } : st;
  }
  // A place on a list or "the first three" with no list in the conversation is still a follow-up, so it is said, never
  // searched afresh. "Only the ones in Lexington" with no list is a fresh question about everyone, and goes on.
  if (!hasList(prior) && candidates(text).some(t => PF.read(t, fake) || ((FS.read(t, fake) || {}).kind === "list_head" && BACK_HEAD.test(norm(t)))))
    return { kind: "cant_know", line: "I don't have a list from earlier in this conversation to count along. Ask for the list again, then ask me for the one you want from it.", words: String(text).trim() };
  return null;
}

const peopleWord = n => `${n.toLocaleString("en-US")} ${n === 1 ? "person" : "people"}`;
const listName = found => { const q = String(found.question || "").replace(/\s+/g, " ").trim().replace(/[?.!]+$/, ""); return q ? ` ("${q.length > 80 ? q.slice(0, 80).replace(/\s+\S*$/, "") + "…" : q}")` : ""; };

async function listFound(st, { query, orgId, parse, viewer }) {
  const found = await LB.latestWithPeople(query, orgId, st.follows, parse, viewer);
  const ans = found && found.answer;
  if (!ans) return null;
  const ids = ans.ids && ans.ids.length ? ans.ids : ans.people.map(p => p.donorId);
  return { found, ans, ids, total: Math.max(Number(ans.count) || 0, ids.length) };
}

// "Name the twelfth": that place on the list, past the names shown, read from the list's own ids in its order.
async function runPick(st, deps) {
  const L = await listFound(st, deps);
  if (!L) return { line: "My last answer had no list of people, so there is no place on it to name. Ask for the list first." };
  if (st.k > L.ids.length) return { line: `I kept the first ${L.ids.length.toLocaleString("en-US")} of that list's ${L.total.toLocaleString("en-US")} in order, so I can't say who is number ${st.k}. Open list has them all.` };
  const id = L.ids[st.k - 1];
  const [d] = await require("../donors/peopleByIds").namesByIds(deps.query, deps.orgId, [id]);
  if (!d) return { line: `Number ${st.k} on that list is no longer on file.` };
  const p = (L.ans.people || []).find(x => x.donorId === id) || { donorId: d.id, name: d.name };
  return {
    line: LB.earlierLine(L.found, `${place(st.k)} on that list${listName(L.found)}, in its order, is ${d.name}.`),
    link: { tab: "donor", donorId: d.id },
    answer: { ...L.ans, people: [p], ids: [d.id], count: 1, more: 0, countSentence: `${place(st.k)} of ${peopleWord(L.total)}.` },
  };
}

// "Just the ones in Lexington": the list kept to one city, in its order, never a new search.
async function runWhere(st, deps) {
  const L = await listFound(st, deps);
  if (!L) return { line: "My last answer had no list of people to narrow. Ask for the list first." };
  const rows = await require("../donors/peopleByIds").inCityByIds(deps.query, deps.orgId, L.ids, st.city);
  const hit = new Map(rows.map(r => [r.id, r]));
  const ids = L.ids.filter(id => hit.has(id));
  const n = ids.length;
  const kept = L.total > L.ids.length ? ` I kept ${L.ids.length.toLocaleString("en-US")} of its ${L.total.toLocaleString("en-US")}, so this is of those.` : "";
  const of = `Of the ${peopleWord(L.total)} on that list${listName(L.found)}`;
  if (!n) return { line: LB.earlierLine(L.found, `${of}, none is in ${st.city}.${kept}`) };
  const people = ids.slice(0, 10).map(id => (L.ans.people || []).find(x => x.donorId === id) || { donorId: id, name: hit.get(id).name, reason: `In ${st.city}` });
  const names = people.map(p => p.name).join(", ");
  return {
    line: LB.earlierLine(L.found, `${of}, ${n.toLocaleString("en-US")} ${n === 1 ? "is" : "are"} in ${st.city}: ${names}${n > people.length ? `, and ${n - people.length} more` : ""}.${kept}`),
    answer: { ...L.ans, people, ids, count: n, more: Math.max(0, n - people.length), countSentence: `${peopleWord(n)} on that list ${n === 1 ? "is" : "are"} in ${st.city}.` },
  };
}

const KINDS = ["list_pick", "list_where"];
async function run(st, deps) {
  return st.kind === "list_pick" ? runPick(st, deps) : runWhere(st, deps);
}

module.exports = { read, run, KINDS, WHERE };
