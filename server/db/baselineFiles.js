// server/db/baselineFiles.js · FIX-100. WHAT THE OLD SCRIPT IS MADE OF.
//
// The baseline is every file in server/db/ddl/ on the day FIX-100 merged, run by schema.js. Its fingerprint covers those,
// schema.js, and the files outside the folder that the script itself calls, found by reading its require lines, so one can't
// be forgotten. It leaves out query.js and pool.js (how a statement is sent, not what it says) and orgSummary.js (its
// triggers go on at every start anyway).
//
// SPEED-6's trigger function is SQL built from the counting rules, so for a file in shared/numbers/ the files IT requires
// count too: a rule that changes must change the stored summary with it.
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const ROOT = path.join(__dirname, "..", "..");
const rel = f => path.relative(ROOT, f).split(path.sep).join("/");
const NOT_WHAT_IT_SAYS = new Set(["server/db/query.js", "server/db/pool.js", "server/orgs/orgSummary.js"]);

const under = dir => fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))
  .flatMap(e => (e.isDirectory() ? under(path.join(dir, e.name)) : e.name.endsWith(".js") ? [path.join(dir, e.name)] : []));
function requiredBy(file) {
  const src = fs.readFileSync(file, "utf8").replace(/^\s*\/\/.*$/gm, "");
  return [...src.matchAll(/\brequire\("(\.[^"]+)"\)/g)].map(m => {
    const base = path.resolve(path.dirname(file), m[1]);
    return [base, base + ".js", path.join(base, "index.js")].find(p => fs.existsSync(p) && fs.statSync(p).isFile());
  }).filter(f => f && f.endsWith(".js"));
}
const ddl = () => under(path.join(__dirname, "ddl"));
function outside() {
  const own = new Set(ddl()), found = new Set();
  const add = f => {
    if (own.has(f) || found.has(f) || NOT_WHAT_IT_SAYS.has(rel(f))) return;
    found.add(f);
    if (rel(f).startsWith("shared/numbers/")) requiredBy(f).forEach(add);
  };
  for (const f of own) requiredBy(f).forEach(add);
  return [...found].map(rel).sort();
}
const hash = list => {
  const h = crypto.createHash("sha256");
  for (const f of list) h.update(f + "\n").update(fs.readFileSync(path.join(ROOT, f))).update("\n");
  return h.digest("hex");
};
const folderFingerprint = () => hash(ddl().map(rel));
const fingerprint = () => hash([...ddl().map(rel), "server/db/schema.js", ...outside()]);

module.exports = { fingerprint, folderFingerprint, outside, ddl: () => ddl().map(rel) };
if (require.main === module) console.log(`server/db/ddl/: ${folderFingerprint()}\nIt calls, outside the folder:\n${outside().map(f => "  " + f).join("\n")}`);
