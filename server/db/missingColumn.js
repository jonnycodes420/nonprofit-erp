// server/db/missingColumn.js · FIX-128. A QUESTION THE DATABASE REFUSED IS SEEN, EVEN WHEN THE CODE THAT ASKED CATCHES IT.
//
// About 420 places turn a database error into an empty answer. When the error is "column does not exist" (42703) the question was
// wrong, and nobody saw it: Setup never said how far back Stripe went, and a copy of a person's data left their links out. pool.js
// (one statement on its own connection) and the set-wise pool call note() on every error, and throw it on exactly as before.
//
//   [db] missing column "source": SELECT … FROM gifts WHERE …
//
// One line for each different statement, once per process, cut to 200 characters. Never the values: the parameters are not handed
// here, and anything written into the statement in quotes is masked, because either could hold a donor's name or email.
// A statement inside a transaction runs on its own client and is not seen.
// asked() is every refused statement with how often it was refused, for the smoke walk (GET /test/missing-columns, TEST_MODE only).
"use strict";

const MOST = 500;   // statements kept; a process that has seen this many has said enough
const seen = new Map();

// One pass, left to right, so an apostrophe in a comment or a -- inside a string can't throw the masking off.
const QUOTED = /[eE]'(?:\\[\s\S]|''|[^'\\])*'|'(?:''|[^'])*'|\$([A-Za-z_]\w*)?\$[\s\S]*?\$\1\$|--[^\n]*|\/\*[\s\S]*?\*\//g;
const textOf = sql => String(sql && typeof sql === "object" ? sql.text : sql)
  .replace(QUOTED, m => (/^(--|\/\*)/.test(m) ? " " : "'…'")).replace(/\s+/g, " ").trim();
// Postgres's own message names the column; a "column" that isn't a plain name could be a value typed in the wrong quotes.
const columnOf = e => (/column "?([A-Za-z_][\w.]*)"? /.exec(String(e.message || "")) || [])[1] || null;

function note(e, sql) {
  if (!e || e.code !== "42703") return;
  const text = textOf(sql), was = seen.get(text);
  if (was) { was.times++; return; }
  if (seen.size >= MOST) return;
  const line = `[db] missing column${columnOf(e) ? ` "${columnOf(e)}"` : ""}: ${text.slice(0, 200)}`;
  seen.set(text, { line, times: 1 });
  console.error(line);
}
const asked = () => [...seen.values()].map(s => ({ ...s }));

module.exports = { note, asked, textOf };
