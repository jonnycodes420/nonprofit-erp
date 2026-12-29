// server/atlas/otherOne.js · ATLAS-27 item 4. A FOLLOW-UP THAT COULD MEAN TWO PEOPLE IS A QUESTION BACK.
//
// Jarvis (17 to 18 Dec): after an answer about two people, "What about the other one?" was answered about one of them, picked
// by the model, and a step was proposed for that guess. "The other one" names nobody: Atlas asks which, offering the people
// the conversation was about (up to three), each one press, and writes nothing and proposes nothing.
//
//   read(text, prior)   { kind: "which_one", follows, words } for "the other one / the other person / the other donor / the
//                       other", "what about them" with nobody single in view, "that one"; else null.
//   run(st, …)          the question, and an agent-shaped answer with no people and two or three choices.
"use strict";
const OTHER = /^\s*(?:(?:and|so|ok|okay|but)[, ]+)?(?:what|how) about (?:the other(?: one| person| donor| guy| lady| organi[sz]ation| record)?|that one|the other)\s*[?.!]*\s*$|^\s*(?:and )?the other (?:one|person|donor)\s*[?.!]*\s*$/i;

function read(text, prior) {
  if (!OTHER.test(String(text || ""))) return null;
  return { kind: "which_one", follows: prior ? prior.id : null, words: String(text).trim() };
}

async function run(st, { get, query, orgId, parse, viewer }) {
  const seen = [];
  if (st.follows) {
    const [m] = await query("SELECT id, read, donor_ids FROM voice_memos WHERE id=? AND org_id=?", [st.follows, orgId]);
    if (m) {
      const kept = await require("./whose").keptFor(viewer, orgId, m, parse);
      for (const a of kept.answers) for (const p of (a && a.people) || []) if (p && p.donorId) seen.push(p.donorId);
      for (const id of kept.ids) seen.push(id);
    }
  }
  // Each name read from the person's own record (GET /donors/:id), the first three: never a person erased or in the trash.
  const people = [];
  for (const id of [...new Set(seen)]) {
    if (people.length >= 3) break;
    const r = await get(`/donors/${encodeURIComponent(id)}`).catch(() => null);
    const d = r && r.status < 300 ? r.body : null;
    if (d && d.name && !d.erased_at && !d.deleted_at) people.push({ id, name: d.name });
  }
  const line = people.length >= 2 ? `Which one do you mean: ${people.map(p => p.name).join(people.length === 2 ? " or " : ", ")}? I haven't done anything yet.`
    : people.length === 1 ? `My last answer was about ${people[0].name} only, so I'm not sure who the other one is. Say their name and I'll look. I haven't done anything yet.`
      : "Which one do you mean? Say their name and I'll look. I haven't done anything yet.";
  const choices = people.map(p => ({ label: p.name, ask: `Tell me about ${p.name}` }));
  return { line, answer: { type: "agent", question: st.words, count: 0, more: 0, people: [], ids: [], figures: [], choices, leftOut: null, basis: null, reason: "", asked: null } };
}

module.exports = { read, run, OTHER };
