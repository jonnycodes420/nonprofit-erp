// server/atlas/erasedQuestions.js · SAFE-8 item 2. ATLAS'S WAITING QUEUE NEVER HOLDS AN ERASED PERSON.
//
// Fleet (13 to 14 Dec): "The Atlas waiting queue holds two erased-person disambiguation questions naming three erased
// records ($5/$0/$0)." A "Which Walter?" keeps its choices in the request (voice_memos.read.atlas.questions[].options),
// frozen when it was asked; a person erased after that stayed a choice, with their lifetime, until she answered. And a
// line Atlas wrote about a person (atlas_actions.donor_id) stayed in the bell after they were erased.
// Read-time, so a question asked before an erasure reads right with no repair:
//   · each question loses the choices that are erased people, and a question left with no choice is no question;
//   · a request left with no question is not waiting (the bell does not list it);
//   · a bell line about an erased person is not listed.
// FIX-232: a choice who isn't theirs any more reads the same way, for the person asking (`viewer`).
// scripts/ops/safe8-erased-queues.js closes the rows themselves (dry run by default).
"use strict";

const j = v => (typeof v === "string" ? (() => { try { return JSON.parse(v); } catch { return null; } })() : v);

// The person ids a request's questions offer.
function optionIds(read) {
  const out = [];
  for (const q of (((j(read) || {}).atlas || {}).questions || [])) for (const o of q.options || []) if (o && typeof o.id === "string") out.push(o.id);
  return out;
}

// The erased among `ids`, in this org: a Set. One indexed read; none when there are no ids.
async function erasedSet(query, orgId, ids) {
  const list = [...new Set((ids || []).filter(x => typeof x === "string" && x))];
  if (!list.length) return new Set();
  return new Set((await query(`SELECT id FROM donors WHERE org_id = ? AND id = ANY(?) AND erased_at IS NOT NULL`, [orgId, list])).map(r => r.id));
}

// A choice that is a person (not a button like whichPerson's "__all", "Both").
const isPerson = o => o && typeof o.id === "string" && !o.id.startsWith("__");

// A request's questions without the erased choices. A question that offered an erased person is asked again from the
// people left: its sentence was frozen when it was asked (staging, vm_05f1…: "Three people match: Erased person ($5)…",
// and before an erasure it held their name), so it never shows again. A question with no person left goes, whatever
// buttons it still had ("Both" kept one waiting on staging).
function keepQuestions(questions, erased) {
  const WP = require("./whichPerson");
  const out = [];
  for (const q of questions || []) {
    if (!Array.isArray(q.options) || !q.options.some(o => o && erased.has(o.id))) { out.push(q); continue; }
    const people = q.options.filter(o => isPerson(o) && !erased.has(o.id));
    if (!people.length) continue;
    if (q.sums && people.length >= 2 && people.every(o => o.lifetimeCents != null)) {
      const again = WP.givingQuestion(q.id, q.said, people);
      out.push({ ...q, sentence: again.sentence, options: again.options, more: 0 });
    } else {
      const names = people.map(o => o.name).filter(Boolean);
      out.push({ ...q, sentence: people.length === 1 ? `Did you mean ${names[0]}?` : `Which one did you mean: ${names.slice(0, -1).join(", ")} or ${names[names.length - 1]}?`, options: people });
    }
  }
  return out;
}

// memos: rows with `read`. Returns, by memo id, its questions as they should show (an empty list: nothing to ask).
async function questionsWithoutErased(query, orgId, memos, viewer = null) {
  const ids = []; for (const m of memos) ids.push(...optionIds(m.read));
  const erased = await erasedSet(query, orgId, ids);
  for (const id of await require("../auth/portfolio").hiddenOf(viewer, orgId, ids)) erased.add(id);
  const out = new Map();
  for (const m of memos) {
    const qs = (((j(m.read) || {}).atlas || {}).questions) || [];
    out.set(m.id, erased.size ? keepQuestions(qs, erased) : qs);
  }
  return out;
}

// Bell lines (atlas_actions rows) that name an erased person, by row id: a Set of ids to leave out.
async function erasedLineIds(query, orgId, rows) {
  const erased = await erasedSet(query, orgId, rows.map(r => r.donor_id));
  // ERASE-2: an answer kept as a line ("Your top 10 donors gave …; <stored name> gave the most") names no donor_id; its
  // words were frozen, so it goes by the name an erased record is stored under.
  const { STORED_ERASED_NAME } = require("../../shared/numbers/giftPerson");
  return new Set(rows.filter(r => (r.donor_id && erased.has(r.donor_id)) || String(r.line || "").includes(STORED_ERASED_NAME)).map(r => r.id));
}

// The bell's lists (atlas_actions rows), each left without the lines about an erased person, in place.
async function dropErasedLines(query, orgId, ...lists) {
  const gone = await erasedLineIds(query, orgId, lists.flat());
  if (!gone.size) return;
  for (const l of lists) for (let i = l.length - 1; i >= 0; i--) if (gone.has(l[i].id)) l.splice(i, 1);
}

module.exports = { optionIds, erasedSet, keepQuestions, questionsWithoutErased, erasedLineIds, dropErasedLines };
