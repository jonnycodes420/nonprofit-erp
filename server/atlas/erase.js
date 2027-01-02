// server/atlas/erase.js · FIX-241. WHAT SOMEBODY TOLD STEWARD ABOUT A PERSON WHO IS ERASED.
//
// A memo only about them goes. One about somebody else too stays theirs: the erased person's name, and a word of it nobody else in the
// memo has, reads "an erased person", and the cards about them go. What was asked and answered is written down in three more places (the
// instruction, its run, the log of what was asked); each row that names them, or has their id in it, loses its words and stays, because it
// is counted. A fix Steward offered about them goes. What was done for somebody else, and its Undo, stays (server/atlas/toldWords.js).
"use strict";
const ALSO = require("../erasure/alsoErase");
const W = require("../erasure/eraseWords");
const open = v => (typeof v === "string" ? JSON.parse(v) : v);
const part = n => String(n || "").split(/[\s"(),.]+/).filter(w => w.length >= 3 && /^\p{Lu}/u.test(w));
const inside = (expr, n) => `EXISTS (SELECT 1 FROM unnest($${n}::text[]) w WHERE strpos(${expr}, w) > 0)`;

ALSO.onFamily("told-steward", async ({ step, orgId, about, whole }) => {
  const { ids } = about, memos = (await step(`SELECT id, text, read, cards, donor_ids, instruction_id, run_ids FROM voice_memos WHERE org_id = $1 AND jsonb_exists_any(donor_ids, $2::text[])`, [orgId, ids])).rows;
  const only = memos.filter(m => open(m.donor_ids).every(i => ids.includes(i))), among = memos.filter(m => !only.includes(m));
  const named = [...about.names, ...about.people.map(p => p.name)];
  for (const m of among) {
    const others = open(m.donor_ids).filter(i => !ids.includes(i));
    const theirs = new Set((await require("../erasure/family").namesOf(step, orgId, others)).flatMap(part));
    const words = whole ? [...new Set(named.flatMap(part))].filter(w => !theirs.has(w)) : [];
    const one = words.length ? new RegExp(`(?<![\\p{L}\\p{N}])(${words.map(w => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})(?![\\p{L}\\p{N}])`, "gu") : null;
    const who = W.finder({ names: about.names, emails: about.emails });
    const say = s => (one ? who.swap(s).replace(one, W.WORDS) : who.swap(s));
    const about1 = v => v && typeof v === "object" && [v.donorId, v.donor_id, v.personId].some(i => ids.includes(i));
    const clean = v => (typeof v === "string" ? say(v) : Array.isArray(v) ? v.filter(x => !about1(x) && !ids.includes(x)).map(clean)
      : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, clean(x)])) : v);
    await step(`UPDATE voice_memos SET text = $3, read = $4::jsonb, cards = $5::jsonb, donor_ids = $6::jsonb WHERE org_id = $1 AND id = $2`,
      [orgId, m.id, say(m.text || ""), JSON.stringify(clean(open(m.read) || {})), JSON.stringify(clean(open(m.cards) || [])), JSON.stringify(others)]);
  }
  await step(`DELETE FROM voice_memos WHERE org_id = $1 AND id = ANY($2::text[])`, [orgId, only.map(m => m.id)]);

  // Each of these holds the words of one ask. Their id, their name or their address in it says it was about them.
  const runs = memos.flatMap(m => open(m.run_ids) || []), asked = memos.map(m => m.instruction_id).filter(Boolean);
  const p = W.pattern({ names: about.names, emails: about.emails }), n = W.needles({ names: about.names, emails: about.emails });
  const about2 = expr => `(${inside(expr, 3)}${p ? ` OR (${inside(`lower(${expr})`, 4)} AND ${expr} ~* $5)` : ""})`, args = more => [orgId, more, ids, ...(p ? [n, p] : [])];
  const made = (await step(`UPDATE agent_instructions SET text = '', plan = '{"steps":[]}'::jsonb
     WHERE org_id = $1 AND kind = 'task' AND (id = ANY($2::text[]) OR ${about2("concat_ws(' ', text, plan::text)")}) RETURNING id`, args(asked))).rows.map(r => r.id);
  const ran = (await step(`UPDATE agent_runs SET plan = '{"steps":[]}'::jsonb, read_summary = NULL, actions = '[]'::jsonb, withheld_reason = NULL, error = NULL
     WHERE org_id = $1 AND (id = ANY($2::text[]) OR instruction_id = ANY($2::text[]) OR ${about2("concat_ws(' ', plan::text, actions::text, read_summary, withheld_reason)")}) RETURNING id`, args([...runs, ...made]))).rows.map(r => r.id);
  await require("../erasure/ownRows").emptyAsked(step, `org_id = $1 AND (run_id = ANY($2::text[]) OR ${about2("concat_ws(' ', prompt_summary, prompt_full, response_full)")})`, args([...runs, ...ran]));
  await step(`DELETE FROM atlas_fixes WHERE org_id = $1 AND ${inside("concat_ws(' ', card::text, plan::text, undo::text)", 2)}`, [orgId, ids]);
});
