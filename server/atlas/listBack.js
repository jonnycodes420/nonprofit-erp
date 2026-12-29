// server/atlas/listBack.js · ATLAS-13 item 6 (W-1128-Atlas-T6). "LIST THEM" LISTS THE LAST ANSWER THAT HAD PEOPLE.
//
// The lead (28 Nov): "'List them' looks only at the immediately preceding
// answer ... and cannot refer back to an earlier list in the same
// conversation." Reproduced on staging (ebe3f14, the walker): "Who are our
// LYBUNT donors?", then "How much did we raise this fiscal year?", then "list
// them" said "My last answer had no list of people behind it".
//
// The conversation is the chain of her own requests (read.atlas.follows,
// ATLAS-11). "list them" walks that chain back, newest first, and lists the
// most recent answer that had people (a list or a why answer). It stops at
// the conversation's own edge: Start over (read.atlas.threadEnd), 7 days, or
// MAX_BACK requests. The answer it finds says which question it lists, so she
// knows it is not the one just above.
"use strict";

const MAX_BACK = 12;
const hasPeople = a => !!a && (a.type === "list" || a.type === "why" || a.type === "agent") && Array.isArray(a.people) && a.people.length > 0;

// { answer, requestId, question, back } for the newest answer with people, or null.
// `requestId`: the request the follow-up follows (the newest one before it).
async function latestWithPeople(query, orgId, requestId, parse, viewer) {
  let id = requestId ? String(requestId) : null;
  for (let back = 0; id && back < MAX_BACK; back++) {
    const [m] = await query(`SELECT id, text, read, donor_ids FROM voice_memos WHERE id=? AND org_id=? AND source LIKE 'atlas%' AND created_at > NOW() - INTERVAL '7 days'`, [id, orgId]);
    if (!m) return null;
    const read = parse(m.read) || {};
    const at = read.atlas || {};
    if (at.threadEnd) return null;   // Start over: an earlier conversation, ended (conversation.js reads it the same way)
    const found = (await require("./whose").keptFor(viewer, orgId, m, parse)).answers.reverse().find(hasPeople);
    if (found) return { answer: found, requestId: m.id, question: m.text, back };
    id = at.follows || null;
  }
  return null;
}

// The line for a list drawn from an earlier answer than the one just above.
function earlierLine(found, line) {
  if (!found || !found.back) return line;
  const q = String(found.question || "").replace(/\s+/g, " ").trim().replace(/[?.!]+$/, "");
  return `From your earlier question, "${q.length > 80 ? q.slice(0, 80).replace(/\s+\S*$/, "") + "…" : q}": ${line.charAt(0).toLowerCase()}${line.slice(1)}`;
}

module.exports = { latestWithPeople, earlierLine, hasPeople, MAX_BACK };
