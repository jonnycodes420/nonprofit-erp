// server/imports/columnAnswers.js · FIX-305. WHAT AI SAID A FILE'S COLUMNS ARE, KEPT WHERE EVERY WEB SERVER READS IT.
//
// The import's preview asks AI once about the columns Steward can't place, and every look after an answer of hers uses what it
// said. It was kept in one server's memory, so the other one asked again and could be told something else: a column changed its
// meaning between two looks at one file. Now it is a row for half an hour, by organization and file.
//
// NO WORD OF THE FILE IS IN IT. The key is a fingerprint. The answer is a role for each column by its place in the list
// that was asked about, never its name, its sheet or a cell, and a role is one of Steward's own or it isn't kept.
"use strict";
const crypto = require("crypto");
const KEEP = "30 minutes", WHO = "system:import-columns", BY = "Steward (import)";

// `asked`: the columns asked about, in any order. `sheets`: the file's own fingerprint.
const keyOf = (file, asked) => crypto.createHash("sha256").update(`${file}|${asked.join("\n")}`).digest("hex");

// -> { overrides, used }, as kept or as `ask()` answers now. An answer with `off` (AI is off) is never kept.
async function answerFor({ query, run }, orgId, { file, columns, roles }, ask) {
  const asked = [...columns].sort(), key = keyOf(file, asked);
  const kept = async () => {
    const [r] = await query(`SELECT answer FROM import_column_answers WHERE org_id=? AND file_key=? AND created_at > NOW() - INTERVAL '${KEEP}'`, [orgId, key]);
    if (!r) return null;
    const a = typeof r.answer === "string" ? JSON.parse(r.answer) : r.answer, overrides = {};
    asked.forEach((c, i) => { if (a[i]) overrides[c] = a[i]; });
    return { overrides, used: Object.keys(overrides).length > 0 };
  };
  const before = await kept();
  if (before) return before;
  const said = await ask();
  if (said.off) return said;
  const answer = {};
  asked.forEach((c, i) => { if (roles.has(said.overrides[c])) answer[i] = said.overrides[c]; });
  // Two looks at the same moment: the first one saved is the answer for both.
  await run(`INSERT INTO import_column_answers (org_id, file_key, answer, created_at, created_by, created_by_name) VALUES (?,?,?::jsonb,NOW(),?,?)
             ON CONFLICT (org_id, file_key) DO UPDATE SET answer = EXCLUDED.answer, created_at = NOW() WHERE import_column_answers.created_at <= NOW() - INTERVAL '${KEEP}'`,
    [orgId, key, JSON.stringify(answer), WHO, BY]);
  await run(`DELETE FROM import_column_answers WHERE org_id=? AND created_at <= NOW() - INTERVAL '${KEEP}'`, [orgId]);
  return (await kept()) || said;
}

module.exports = { answerFor, keyOf };
