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

// A request's questions without the erased choices; a question whose every choice was erased goes.
function keepQuestions(questions, erased) {
  const out = [];
  for (const q of questions || []) {
    if (!Array.isArray(q.options) || !q.options.some(o => o && erased.has(o.id))) { out.push(q); continue; }
    const options = q.options.filter(o => !(o && erased.has(o.id)));
    if (options.length) out.push({ ...q, options });
  }
  return out;
}

// memos: rows with `read`. Returns, by memo id, its questions as they should show (an empty list: nothing to ask).
async function questionsWithoutErased(query, orgId, memos) {
  const ids = []; for (const m of memos) ids.push(...optionIds(m.read));
  const erased = await erasedSet(query, orgId, ids);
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
  return new Set(rows.filter(r => r.donor_id && erased.has(r.donor_id)).map(r => r.id));
}

// The bell's lists (atlas_actions rows), each left without the lines about an erased person, in place.
async function dropErasedLines(query, orgId, ...lists) {
  const gone = await erasedLineIds(query, orgId, lists.flat());
  if (!gone.size) return;
  for (const l of lists) for (let i = l.length - 1; i >= 0; i--) if (gone.has(l[i].id)) l.splice(i, 1);
}

module.exports = { optionIds, erasedSet, keepQuestions, questionsWithoutErased, erasedLineIds, dropErasedLines };
