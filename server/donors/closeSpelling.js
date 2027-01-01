// server/donors/closeSpelling.js · FIX-101. A NAME TYPED A LETTER WRONG, IN THE TOP BAR ONLY.
//
// personMatch.js is the rule for who a search finds, and it is exact: lists, select-all, the pickers, the Trash and Atlas
// act on the people it names. This file is the second, looser reading, and it is only ever an offer: GET /search makes it
// when it is asked to (?close=1, which only the top bar sends) and the exact reading found nobody.
//
// The rule. Every word typed matches a different word of the name, in any order. Accents, apostrophes and hyphens are
// folded as personMatch.js folds them, and "O'Brien" is read both as "o brien" and as "obrien". A word matches when it is
//   · the same word, or, for the last of two or more words, the start of it;
//   · with two or more words typed, a nickname of it (shared/nearNames.js);
//   · one letter off (added, missing, changed, or two neighbors swapped) with the same first letter; with two or more
//     words typed, two letters off when both words have eight letters or more.
// At least one word typed has four letters or more. A three-letter word may be a letter off only when another typed word
// of four or more letters is exactly right ("Margaret Chn", but "Jon Lee" does not offer Joan Lee).
// Never for anything with a digit or an @ in it.
//
// SPEED. No database extension (personMatch.js says why). The database hands over only the people of this organization who
// have a word starting with each typed word's first letter, or a nickname's, and the letters are compared here.
"use strict";
const { fold, FOLD, MARKS } = require("./personMatch");
const { PICKABLE } = require("../../shared/numbers/pickable");

const MAX_WORDS = 8;   // more words than this is a sentence, not a name

// The ways to read a name as words: each word written with a mark is its pieces, or the pieces run together.
function readings(text) {
  const tokens = [];
  let token = [""];
  for (const ch of fold(text) + " ") {
    if (/[a-z0-9]/.test(ch)) token[token.length - 1] += ch;
    else if (MARKS.includes(ch)) token.push("");
    else { const pieces = token.filter(Boolean); if (pieces.length) tokens.push(pieces); token = [""]; }
  }
  const marked = tokens.filter(p => p.length > 1).length;
  if (!marked) return [tokens.flat()];
  if (marked > 3) return [tokens.flat(), tokens.map(p => p.join(""))];
  return tokens.reduce((all, p) => all.flatMap(w => (p.length > 1 ? [[...w, ...p], [...w, p.join("")]] : [[...w, ...p]])), [[]]);
}

// Letters added, missing, changed or swapped with a neighbor, between two words; 3 when it is more than two.
function lettersOff(a, b) {
  if (Math.abs(a.length - b.length) > 2) return 3;
  let before = null, prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (before && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) cur[j] = Math.min(cur[j], before[j - 2] + 1);
    }
    before = prev; prev = cur;
  }
  return Math.min(3, prev[b.length]);
}

// How many letters off one reading of what was typed is from one reading of a name. Infinity: it is not that name.
function offBy(typed, name, isNickname) {
  const many = typed.length > 1;
  const right = typed.map(t => t.length >= 4 && name.includes(t));
  const cost = (t, i, n) => {
    if (t === n || (many && i === typed.length - 1 && n.startsWith(t)) || (many && isNickname(t, n))) return 0;
    if (t.length < 3 || t[0] !== n[0]) return Infinity;
    if (t.length === 3 && !right.some((r, k) => r && k !== i)) return Infinity;
    const off = lettersOff(t, n);
    return off <= (many && t.length >= 8 && n.length >= 8 ? 2 : 1) ? off : Infinity;
  };
  const costs = typed.map((t, i) => name.map(n => cost(t, i, n)));
  if (costs.some(row => row.every(c => c === Infinity))) return Infinity;
  // A different word of the name for each word typed, at the fewest letters off. best[set] is the cheapest way to have
  // matched that set of the words typed with the name's words looked at so far.
  const all = (1 << typed.length) - 1;
  const best = new Array(all + 1).fill(Infinity); best[0] = 0;
  for (let n = 0; n < name.length; n++) {
    for (let set = all; set > 0; set--) {
      for (let i = 0; i < typed.length; i++) if (set & (1 << i)) best[set] = Math.min(best[set], best[set ^ (1 << i)] + costs[i][n]);
    }
  }
  return best[all];
}

// What was typed, read once: { off(name), starts }, or null when it is not a name to read loosely.
function reader(typed, { isNickname, NICK_GROUPS }) {
  if (/[\d@]/.test(typed)) return null;
  const ways = readings(typed).filter(w => w.length <= MAX_WORDS && w.some(t => t.length >= 4));
  if (!ways.length) return null;
  const nickStarts = w => NICK_GROUPS.map(g => g.split(" ")).filter(g => g.includes(w)).flat().map(n => n[0]);
  // One pattern for each word as it was typed: a word of the name starts with its first letter, or a nickname's.
  const starts = fold(typed).split(/\s+/).map(t => readings(t)).filter(r => r[0].length === 1 || r.length > 1)
    .map(r => `(^|[^a-z0-9])[${[...new Set([r[0][0][0], ...r.flatMap(w => nickStarts(w[0]))])].join("")}]`);
  return { starts, off: name => { const names = readings(name); let best = Infinity; for (const t of ways) for (const n of names) best = Math.min(best, offBy(t, n, isNickname)); return best; } };
}

// The people whose name is a close spelling of `typed`: the fewest letters off first, then the latest gift, then the id.
// `vis` is portfolio.visibleSql(req). Answers rows with what a search row shows, and whether there are more than `limit`.
async function closePeople(query, { orgId, typed, vis, limit }) {
  if (!orgId) throw new Error("closePeople: whose people?");
  const read = reader(typed, await import("../../shared/nearNames.js"));
  if (!read) return { rows: [], more: false };
  const HERS = `donors.org_id = ? AND ${PICKABLE("donors")}${vis.sql}`;
  const near = await query(`SELECT donors.id, donors.name, NULLIF(donors.last_gift_date, '') AS last_gift FROM donors
      WHERE ${HERS} AND (CASE WHEN octet_length(donors.name) = char_length(donors.name) THEN lower(donors.name) ELSE ${FOLD("donors.name")} END) ~ ALL (?::text[])`,
  [orgId, ...vis.args, read.starts]);
  const found = near.map(d => ({ ...d, off: read.off(d.name) })).filter(d => d.off < Infinity);
  const down = (a, b) => (a === b ? 0 : a > b ? -1 : 1);
  found.sort((a, b) => a.off - b.off || down(a.last_gift || "", b.last_gift || "") || -down(a.id, b.id));
  const ids = found.slice(0, limit).map(d => d.id);
  if (!ids.length) return { rows: [], more: false };
  const rows = await query(`SELECT id, name, email, phone, kind, person_types, total_giving, gift_count, imported_total, contact_name, file_name_as_written, 'close' AS match_reason
       FROM donors WHERE ${HERS} AND donors.id = ANY(?)`, [orgId, ...vis.args, ids]);
  return { rows: rows.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id)), more: found.length > limit };
}

module.exports = { closePeople, reader, readings, lettersOff };
