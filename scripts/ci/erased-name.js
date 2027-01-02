// scripts/ci/erased-name.js · ERASE-2 item 1. A ROW ASKS WHETHER ITS PERSON WAS ERASED.
//
// The one way to name a person on a row is shared/numbers/giftPerson.js (PERSON_NAME / PERSON_ID in SQL, personOnRow and
// hideErasedRows in JS). Every surface the fleet caught was one of two things, and this counts both, per file:
//   · the stored name of an erased record written in code ("Erased person"), outside the module that owns the words;
//   · a query that puts a person's name on a row of money, hours or work (gifts, pledges, shifts, threads, tasks, drafts,
//     guests, memberships, grants) and never says what it does with an erased one.
// arch-check runs it as the `erased-name` check; `node scripts/ci/erased-name.js [file]` lists the lines.
"use strict";
const fs = require("fs");

const OWNS_WORDS = new Set(["shared/numbers/giftPerson.js"]);
const isScope = f => (/^(server|routes|shared)\/.+\.js$/.test(f) || /^client\/src\/.+\.(js|jsx)$/.test(f)) && !/\.test\./.test(f);
const stripComments = s => s.replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, " ")).replace(/(^|[^:"'`\\])\/\/[^\n]*/g, (m, a) => a + " ".repeat(m.length - a.length));
const ROWS = /\b(gifts|pledges|planned_gifts|receipts|volunteer_shifts|volunteer_signups|recurring_subscriptions|offline_recurring_plans|threads|tasks|interactions|thank_you_drafts|milestone_drafts|cultivation_plans|event_attendees|memberships|grants|opportunities|calendar_events|gift_soft_credits)\b/;
const NAMES = /\bJOIN\s+donors\s+(?:AS\s+)?([a-z]\w*)\b/gi;
const ASKS = /erased|PERSON\w*\(|NOT_ERASED|EVERYONE|GIVERS|PICKABLE|GRANT_FUNDER|solicitableSql|LIVE_PERSON|WAITING|IN_PORTFOLIO|EVENT_GUEST_LIVE/;

// A figure source's rows (id, 'gift' AS type, donor_id, name, ...) go through server/figures/engine.js, which names every one.
const FIGURE_ROWS = /'\w+'\s+AS\s+type\b/i;

// Every "…" and `…` in a file that joins donors (a `${…}` inside a template is kept whole, strings in it included).
function strings(src) {
  const out = [];
  if (!/JOIN\s+donors/i.test(src)) return out;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c !== '"' && c !== "`") continue;
    let j = i + 1, depth = 0;
    for (; j < src.length; j++) {
      if (src[j] === "\\") { j++; continue; }
      if (c === '"') { if (src[j] === '"' || src[j] === "\n") break; continue; }
      if (src[j] === "$" && src[j + 1] === "{") { depth++; j++; } else if (depth && src[j] === "{") depth++; else if (depth && src[j] === "}") depth--;
      else if (!depth && src[j] === "`") break;
    }
    out.push({ index: i, text: src.slice(i + 1, j) });
    i = j;
  }
  return out;
}

// One person's own record, or one row by its id, is not a list: the record says it was erased (ErasedProfile).
function findings(file, text) {
  if (!isScope(file)) return [];
  const src = stripComments(text), out = [];
  const at = i => src.slice(0, i).split("\n").length;
  // A database change may require nothing (schema-record: it has to hold what it ran), so it writes the name out: the whole name in
  // quotes and nothing else (FIX-283). A sentence with the name in it is still counted there.
  const whole = /^["'](["']?)Erased person\1["']/;
  if (!OWNS_WORDS.has(file)) for (const m of src.matchAll(/["'`>][^"'`\n<]*\bErased person\b/g)) {
    if (file.startsWith("server/db/changes/") && [0, 1].some(b => whole.test(src.slice(m.index - b, m.index - b + 24)))) continue;
    out.push({ line: at(m.index), why: "the stored name of an erased record" });
  }
  for (const { index, text: sql } of strings(src)) {
    if (!/\bSELECT\b/i.test(sql) || !ROWS.test(sql) || ASKS.test(sql) || FIGURE_ROWS.test(sql)) continue;
    const named = [...sql.matchAll(NAMES)].map(x => x[1]).filter(a => new RegExp(`\\b${a}\\.name\\b`).test(sql));
    if (named.length) out.push({ line: at(index), why: `${named[0]}.name on a row, and nothing asks whether they were erased` });
  }
  return out;
}

module.exports = { findings, isScope };
if (require.main === module) {
  const files = process.argv[2] ? [process.argv[2]] : require("child_process").execSync("git ls-files -co --exclude-standard", { encoding: "utf8" }).split("\n").filter(isScope);
  for (const f of files) for (const x of findings(f, fs.readFileSync(f, "utf8"))) console.log(`${f}:${x.line}: ${x.why}`);
}
