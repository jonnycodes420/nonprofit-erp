#!/usr/bin/env node
// scripts/ci/schema-changes.js · FIX-100. A DATABASE CHANGE THAT RAN IS NEVER EDITED, AND NEVER BREAKS THE BUILD BEFORE IT.
//
// What it refuses, and what to do instead, is server/db/changes/README.md. arch-check runs it as `schema-record` (CI's
// guards, pre-push), so there is no second step to forget.
//   node scripts/ci/schema-changes.js [--root <tree>] [--base <commit>]
//
// "Already on main" is read from git: the commit CI says this change is built on (the event file, fetched when the checkout
// is shallow), or where the branch left origin/main. In CI a base that can't be read fails; it is never passed over.
"use strict";
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const DIR = "server/db/changes", DDL = "server/db/ddl", PIN = "docs/architecture/schema-baseline.json";
const NAME = /^\d{4}-\d{2}-\d{2}-[a-z0-9-]+\.js$/;

const noComments = src => src.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/^\s*\/\/.*$/gm, "").replace(/(^|[\s;,)}])\/\/ .*$/gm, "$1").replace(/--\s[^\n`]*/g, " ");

// Each one breaks the build before it, which a Roll back puts on this database.
const TAKES_AWAY = [
  ["drops a table", /\bDROP\s+TABLE\b/i],
  ["drops a column", /\bALTER\s+TABLE\b[^;`]*\bDROP\s+(?:COLUMN\b|(?!CONSTRAINT\b|DEFAULT\b|NOT\b|EXPRESSION\b|IDENTITY\b)\w)/i],
  ["renames something", /\bALTER\s+(?:TABLE|INDEX|VIEW|TYPE|SEQUENCE|FUNCTION|TRIGGER)\b[^;`]*\bRENAME\b/i],
  ["changes a column's type", /\bALTER\s+TABLE\b[^;`]*\bALTER\s+(?:COLUMN\s+)?[\w"${}.()]+\s+(?:SET\s+DATA\s+)?TYPE\b/i],
  ["makes a column required", /\bSET\s+NOT\s+NULL\b/i],
  ["adds a required column with no default", /\bADD\s+(?:COLUMN\s+)?(?!(?:CONSTRAINT|CHECK|PRIMARY|UNIQUE|FOREIGN|EXCLUDE)\b)(?:IF\s+NOT\s+EXISTS\s+)?[\w"${}.()]+\s+(?![^,;`]*\b(?:DEFAULT|GENERATED)\b)[^,;`]*\bNOT\s+NULL\b/i],
];
// Taking away something that isn't a table or a column. DROP NOT NULL only loosens, so it isn't here.
const KINDS = "INDEX|CONSTRAINT|TRIGGER|FUNCTION|PROCEDURE|ROUTINE|AGGREGATE|MATERIALIZED\\s+VIEW|VIEW|SEQUENCE|TYPE|DOMAIN|EXTENSION|POLICY|RULE";
TAKES_AWAY.push(
  ["drops a column's default", /\bDROP\s+DEFAULT\b/i],
  ["turns off a trigger or a rule", /\bDISABLE\s+(?:TRIGGER|RULE|ROW\s+LEVEL\s+SECURITY)\b/i],
);
// No reason gets round these. A change runs by itself on production, so it never touches saved rows.
const ID = '[\\w"$%{}.()\\[\\]]+';
const NEVER = [
  ["writes to saved rows", new RegExp(`\\bINSERT\\s+INTO\\b|\\bDELETE\\s+FROM\\b|\\bMERGE\\s+INTO\\b|\\bTRUNCATE\\s+(?!ON\\b|OR\\b)[\\w"$%]|\\bCOPY\\s+${ID}[^;\`]*\\bFROM\\b|(?<!\\bON\\s+)\\bUPDATE\\s+(?:ONLY\\s+)?${ID}(?:\\s+(?:AS\\s+)?\\w+)?\\s+SET\\b`, "i"), "Saved rows are changed by a script a person runs (scripts/ops/)"],
  ["drops a whole schema", /\bDROP\s+(?:SCHEMA|DATABASE|OWNED)\b/i, "Nothing brings that back"],
];
// A function's body runs when it is called, not when it is made. A DO block runs now, so it is read.
const BODY = /(\bCREATE\s+(?:OR\s+REPLACE\s+)?(?:FUNCTION|PROCEDURE)\s+(?:public\.)?"?(\w+)"?(?:(?!\bAS\b)[\s\S])*?\bAS\s+)(\$\w*\$)([\s\S]*?)\3/gi;
function whatRuns(src) {
  const bodies = [], rest = src.replace(BODY, (_, head, name, tag, body) => { bodies.push([name, body]); return head + "''"; });
  // Made and called in the same file: then its body runs now too.
  return [rest, ...bodies.filter(([n]) => new RegExp(`\\b(?:SELECT|PERFORM|CALL)\\b[^;\`]*\\b${n}\\s*\\(`, "i").test(rest)).map(b => b[1])].join("\n;\n");
}

// ── what a change takes away, by name ───────────────────────────────────────
const bare = n => n.replace(/"/g, "").replace(/^public\./i, "").replace(/\(.*$/, "").toLowerCase();
const names = list => list.split(",").map(n => bare(n.trim().split(/\s/)[0])).filter(Boolean);
function takenAway(src) {
  const out = [];
  for (const m of src.matchAll(new RegExp(`\\bDROP\\s+(TABLE|${KINDS})\\s+(?:CONCURRENTLY\\s+)?(?:IF\\s+EXISTS\\s+)?([^;\`']+)`, "gi"))) {
    const kind = m[1].toLowerCase().replace(/\s+/g, " ");
    // Only these take a list; after the others' name comes ON a table, or the ALTER's next step.
    const list = /^(?:table|index|view|materialized view|sequence|type|domain|extension)$/.test(kind) ? names(m[2].replace(/\([^)]*\)/g, "")) : names(m[2].split(",")[0]);
    for (const name of list) out.push({ kind, name, at: m.index });
  }
  for (const m of src.matchAll(/\bALTER\s+(TABLE|INDEX|VIEW|SEQUENCE|TYPE|FUNCTION|TRIGGER)\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?([^\s;`]+)([^;`]*)/gi)) {
    const owner = bare(m[2]), rest = m[3];
    if (/\bRENAME\s+TO\b/i.test(rest)) out.push({ kind: m[1].toLowerCase(), name: owner, renamed: true });
    if (!/^table$/i.test(m[1])) continue;
    for (const c of rest.matchAll(/\bRENAME\s+CONSTRAINT\s+([^\s;`]+)/gi)) out.push({ kind: "constraint", name: bare(c[1]), renamed: true });
    for (const c of rest.matchAll(/\bRENAME\s+(?!TO\b|CONSTRAINT\b)(?:COLUMN\s+)?([^\s;`]+)\s+TO\b/gi)) out.push({ kind: "column", table: owner, name: bare(c[1]), renamed: true });
    for (const c of rest.matchAll(/\bDROP\s+(?:COLUMN\s+(?:IF\s+EXISTS\s+)?|(?!COLUMN\b|CONSTRAINT\b|DEFAULT\b|NOT\b|EXPRESSION\b|IDENTITY\b))([^\s;`,]+)/gi)) out.push({ kind: "column", table: owner, name: bare(c[1]) });
  }
  return out;
}
// Does the baseline, or what every start runs, make it? Then it comes back, and the record would still say it is gone.
// `text`: their source. A name is looked for as a word, because many are made from a list; tables and columns by statement.
const word = n => new RegExp(`(?<![\\w])${n.replace(/[^\w]/g, "\\$&")}(?![\\w])`, "i");
function comesBack(t, text) {
  const tables = [...text.matchAll(/\b(CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?|ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?)([^\s(`;]+)([^`;]*)/gi)];
  if (t.kind === "table") return tables.some(m => /^CREATE/i.test(m[1]) && bare(m[2]) === t.name);
  if (t.kind === "column") return tables.some(m => (bare(m[2]) === t.table || m[2].includes("${")) && (/^CREATE/i.test(m[1]) || /\bADD\s+COLUMN\b/i.test(m[3])) && word(t.name).test(m[3]));
  if (word(t.name).test(text)) return true;
  // Named by Postgres from the baseline's table (gifts_pkey, gifts_donor_id_fkey), or built from a pattern (trg_${table}_x).
  if (/_(?:pkey|fkey\d*|key\d*|check\d*|excl|seq|idx)$/.test(t.name) && tables.some(m => /^CREATE/i.test(m[1]) && t.name.startsWith(bare(m[2]) + "_"))) return true;
  return [...text.matchAll(/\b(?:INDEX\s+(?:CONCURRENTLY\s+)?|TRIGGER\s+|FUNCTION\s+|CONSTRAINT\s+)(?:IF\s+NOT\s+EXISTS\s+)?((?:\w|\$\{[^}]*\})+)/gi)]
    .some(m => m[1].includes("${") && m[1].replace(/\$\{[^}]*\}/g, "").length >= 4 && new RegExp("^" + m[1].replace(/\$\{[^}]*\}/g, "\\w+") + "$", "i").test(t.name));
}
// What runs at every start, beside the baseline (schema.js).
const EVERY_START = ["server/db/race1Indexes.js", "server/db/list5Indexes.js", "server/db/scale4Indexes.js", "server/db/fix80Indexes.js", "server/db/changeRecord.js",
  "server/smartMoves/marks.js", "server/connections/checks.js", "server/jobs/wake.js", "server/orgs/orgSummary.js", "server/db/schema.js"];
const MADE = /\b(?:CREATE\s+(?:OR\s+REPLACE\s+)?(?:CONSTRAINT\s+)?(FUNCTION|TRIGGER)|ADD\s+(CONSTRAINT))\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:public\.)?"?([a-z_][a-z0-9_]*)"?/gi;
const made = src => [...src.matchAll(MADE)].map(m => `${(m[1] || m[2]).toLowerCase()} ${m[3].toLowerCase()}`);

function readTree(root) {
  const abs = d => path.join(root, d);
  function under(d) { return fs.existsSync(abs(d)) ? fs.readdirSync(abs(d), { withFileTypes: true }).flatMap(e => (e.isDirectory() ? under(`${d}/${e.name}`) : [`${d}/${e.name}`])) : []; }
  return { files: under(DIR), read: f => fs.readFileSync(abs(f), "utf8"), ddl: under(DDL).filter(f => f.endsWith(".js")) };
}

// → [sentence]. `onMain`: { "server/db/changes/x.js": its text on main }.
function problems(root, onMain) {
  const out = [], tree = readTree(root), B = require(path.join(root, "server/db/baselineFiles.js"));
  const pin = JSON.parse(fs.readFileSync(path.join(root, PIN), "utf8"));
  if (B.folderFingerprint() !== pin.fingerprint) {
    out.push(`${DDL}/ is closed: a file there was added, edited or removed. Put a new database change in ${DIR}/<date>-<brief>.js (its README has the form). A repair of the old script puts ${B.folderFingerprint()} and its reason in ${PIN}`);
  }
  const old = new Set([...tree.ddl, ...B.outside()].flatMap(f => made(noComments(tree.read(f)))));
  const baseline = [...tree.ddl, ...B.outside(), ...EVERY_START.filter(f => fs.existsSync(path.join(root, f)))].map(f => noComments(tree.read(f))).join("\n`\n");
  for (const f of tree.files) {
    const name = path.basename(f);
    if (name === "README.md" && f === `${DIR}/README.md`) continue;
    if (path.posix.dirname(f) !== DIR || !NAME.test(name)) { out.push(`${f}: name it ${DIR}/YYYY-MM-DD-<brief>.js`); continue; }
    if (f in onMain) continue;   // judged when it came in; below, it only has to be the same
    const text = tree.read(f), src = noComments(text);
    for (const [what, re, why] of NEVER) if (re.test(whatRuns(src))) out.push(`${f} ${what}. ${why}`);
    const taken = takenAway(src);
    for (const t of taken) {
      if (/[${}%]/.test(t.name + (t.table || ""))) out.push(`${f} ${t.renamed ? "renames" : "drops"} a ${t.kind} it names with a variable. Write the name out, so it can be checked`);
      else if (comesBack(t, baseline)) out.push(`${f} ${t.renamed ? "renames" : "drops"} the ${t.kind} ${t.table ? t.table + "." : ""}${t.name}, which the old script or a start makes. It would come back while the record said it was gone. Take it out of there first, in the same PR (${DDL}/ with the new fingerprint and the reason in ${PIN})`);
    }
    if (!/^\s*(?:\/\/|\*)\s*Safe because:[ \t]*\S.{9,}/m.test(text)) {
      // A trigger dropped and then made again in the same file is a replacement.
      const gone = taken.filter(t => t.kind !== "table" && t.kind !== "column" && !t.renamed
        && !(t.kind === "trigger" && new RegExp(`\\bCREATE\\s+(?:OR\\s+REPLACE\\s+)?(?:CONSTRAINT\\s+)?TRIGGER\\s+"?${t.name.replace(/\W/g, "")}\\b`, "i").test(src.slice(t.at))));
      const found = [...TAKES_AWAY.filter(([, re]) => re.test(src)).map(([what]) => what), ...gone.map(t => `drops ${/^[aeiou]/.test(t.kind) ? "an" : "a"} ${t.kind}`)];
      for (const what of new Set(found)) out.push(`${f} ${what}, and Roll back puts the build before it on this database. Only add, or say why that build still works on a line "// Safe because: ..."`);
    }
    if (/(?:["'`;]\s*)(?:BEGIN|START\s+TRANSACTION|COMMIT|ROLLBACK)\s*(?:["'`;])/i.test(src)) out.push(`${f} opens or closes a transaction. The start does that, so the change and its line are saved together`);
    if (/\bCONCURRENTLY\b/i.test(src) && !/\boutsideTransaction\b\s*[:=]\s*true/.test(src)) out.push(`${f} says CONCURRENTLY, which can't run in a transaction. Add exports.outsideTransaction = true and use ../concurrentIndex`);
    for (const m of src.matchAll(/\brequire\(([^)]*)\)/g)) if (!/^["']\.\.\/concurrentIndex(?:\.js)?["']$/.test(m[1].trim())) out.push(`${f} requires ${m[1]}. Write what it needs into the file: its line in the record says what ran`);
    for (const m of new Set(made(src))) if (old.has(m)) out.push(`${f} makes ${m} again. The baseline makes it, and would put its own back when it next runs. Change it in ${DDL}/ with the new fingerprint and the reason in ${PIN}`);
  }
  for (const [f, text] of Object.entries(onMain)) {
    if (!tree.files.includes(f)) out.push(`${f} is on main, so databases have run it. It can't be renamed or removed. Put it back`);
    else if (tree.read(f) !== text) out.push(`${f} is on main, so databases have run it, and it won't run again. Put it back as it was and write the correction as another change`);
  }
  return out;
}

const git = (root, args) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 << 20 });
const tryGit = (root, args) => { try { return git(root, args).trim(); } catch { return null; } };
function baseOf(root) {
  if (process.env.GITHUB_ACTIONS === "true") {
    let e = {};
    try { e = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, "utf8")); } catch { /* said below */ }
    const sha = (e.pull_request && e.pull_request.base.sha) || (e.merge_group && e.merge_group.base_sha) || (/^0+$/.test(e.before || "0") ? null : e.before);
    // A run started by hand or by the clock is of a commit already on main: there is nothing to compare it with.
    if (!sha) return e.pull_request || e.merge_group || e.before ? { error: "CI did not say which commit this change is built on" } : { none: true };
    // Two suites run at once in CI, and git refuses a fetch while another holds the checkout's lock, so this asks for up to ten seconds.
    for (let i = 0; i < 10 && tryGit(root, ["cat-file", "-t", sha]) !== "commit"; i++) {
      if (i) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000);
      tryGit(root, ["fetch", "--quiet", "--no-tags", "--depth=1", "origin", sha]);
    }
    return tryGit(root, ["cat-file", "-t", sha]) === "commit" ? { sha } : { error: `the commit this change is built on (${sha.slice(0, 7)}) could not be fetched` };
  }
  const sha = tryGit(root, ["merge-base", "HEAD", "origin/main"]);
  return sha ? { sha } : { none: true };   // a copy with no origin/main: CI compares it
}
function filesAt(root, sha) {
  const list = git(root, ["ls-tree", "-r", "--name-only", sha, "--", DIR]).split("\n").filter(f => f.endsWith(".js"));
  return Object.fromEntries(list.map(f => [f, git(root, ["show", `${sha}:${f}`])]));
}
function check(root, base = null) {
  if (!fs.existsSync(path.join(root, PIN))) return [];   // a planted tree without a database (arch-check --root)
  const b = base ? { sha: base } : baseOf(root);
  if (b.error) return [`${DIR}/: ${b.error}, so an edit to a change that already ran can't be ruled out`];
  return problems(root, b.sha ? filesAt(root, b.sha) : {});
}

module.exports = { check, problems, baseOf, TAKES_AWAY };
if (require.main === module) {
  const arg = n => { const i = process.argv.indexOf("--" + n); return i > 0 ? process.argv[i + 1] : null; };
  const out = check(path.resolve(arg("root") || path.join(__dirname, "..", "..")), arg("base"));
  for (const p of out) console.log(`✗ ${p}`);
  console.log(out.length ? `\n${out.length} problem(s) with the database's changes.` : "✓ the database's changes: the old script is as it was, and nothing that ran was edited");
  process.exit(out.length ? 1 : 0);
}
