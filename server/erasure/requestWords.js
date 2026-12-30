// server/erasure/requestWords.js · FIX-283. WHAT SOMEBODY TOLD STEWARD ABOUT A PERSON WHO WAS ERASED BEFORE STEWARD ANSWERED.
//
// One memo or request to Atlas is written down in up to four places: the memo, the instruction made of it, its run, and the log of what
// was asked. Only the memo says who it is about, so the database can clear only that one (voice_memos in everyTable.js). When a request
// under /voice or /agent turns out to name somebody erased, middleware/erasedGuard.js calls this before it answers, for the copies that
// request made and no others. What it did for somebody else stays, and so does its Undo (agent_writes).
"use strict";
const { query, run } = require("../../db");

const TOLD = /^\/(voice|agent)(\/|$)/i;

// { orgId, userId, since, ids: the erased, path, text: what was typed }
async function forget({ orgId, userId, since, ids, path, text }) {
  if (!orgId || !userId || !ids.length) return;
  const from = new Date(since.getTime() - 5000), named = String(path).split("/").filter(Boolean);   // two machines' clocks; the memo or instruction in the path
  const memos = await query(`UPDATE voice_memos SET text = '', read = '{}'::jsonb, cards = '[]'::jsonb, status = CASE WHEN status = 'needs_people' THEN 'done' ELSE status END
                              WHERE org_id = $1 AND jsonb_exists_any(donor_ids, $2::text[]) AND (id = ANY($3::text[]) OR (created_by = $4 AND created_at >= $5))
                              RETURNING instruction_id, run_ids`, [orgId, ids, named, userId, from]);
  const ofMemos = memos.map(m => m.instruction_id).filter(Boolean);
  const runs = memos.flatMap(m => (typeof m.run_ids === "string" ? JSON.parse(m.run_ids) : m.run_ids) || []);
  const words = [...ids, ...(text ? [text, JSON.stringify(text).slice(1, -1)] : [])];
  const inside = (col, n) => `EXISTS (SELECT 1 FROM unnest($${n}::text[]) w WHERE strpos(${col}, w) > 0)`;
  const made = (await query(`UPDATE agent_instructions SET text = '', plan = '{"steps":[]}'::jsonb
                              WHERE org_id = $1 AND kind = 'task' AND (id = ANY($2::text[]) OR ((id = ANY($3::text[]) OR (created_by = $4 AND created_at >= $5)) AND (${inside("plan::text", 6)} OR ${inside("text", 6)})))
                              RETURNING id`, [orgId, ofMemos, named, userId, from, words])).map(r => r.id);
  const ran = (await query(`UPDATE agent_runs SET plan = '{"steps":[]}'::jsonb, read_summary = NULL, actions = '[]'::jsonb, withheld_reason = NULL, error = NULL
                             WHERE org_id = $1 AND (id = ANY($2::text[]) OR instruction_id = ANY($3::text[])) RETURNING id`, [orgId, runs, made])).map(r => r.id);
  await run(`UPDATE ai_log SET prompt_summary = NULL, prompt_full = NULL, response_full = NULL
              WHERE org_id = $1 AND (run_id = ANY($2::text[]) OR (user_id = $3 AND created_at >= $4 AND ${inside("prompt_full", 5)}))`, [orgId, ran, userId, from, words]);
}

module.exports = { TOLD, forget };
