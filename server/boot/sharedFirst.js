// server/boot/sharedFirst.js · THE SHARED FILES ARE WHOLE BEFORE ANYTHING ELSE LOADS.
//
// The files in shared/ are ES modules, and the server takes them both ways: require() at the top of a file, and import()
// started while the server is still loading. Node 26, which Railway runs, ends the process when require() asks for a file
// an import() has begun and not finished (ERR_REQUIRE_ESM_RACE_CONDITION); Node 22 let it pass. So whether the server
// started at all hung on which file came first: on 2 Jan 2027 one new require() kept every build off staging, with every
// test green. Loaded here first, each is finished before the first import() can begin, in any order after that.
//
// Loaded by share.js, the first file server.js (and so worker.js) asks for. Nothing to keep up: a new file in shared/ is loaded with the rest.
"use strict";
const fs = require("fs"), path = require("path");

const SHARED = path.join(__dirname, "../../shared");

// Every ES module under `dir`. A folder with a package.json of its own says what its files are (shared/numbers is CommonJS).
function modulesIn(dir, esm = false) {
  const own = path.join(dir, "package.json");
  if (fs.existsSync(own)) esm = JSON.parse(fs.readFileSync(own, "utf8")).type === "module";
  return fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1)).flatMap(e => {
    const at = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === "node_modules" ? [] : modulesIn(at, esm);
    return esm && /\.js$/.test(e.name) ? [at] : [];
  });
}

const FILES = modulesIn(SHARED);
// A test may load pieces of the server before server.js, and with them an import() of some of these may be on its way. Asking for
// those now would be the very fault above, so nothing is loaded ahead and the order is what it was before this file. The server
// itself never comes here that way: tests/script-guards.test.js reads that server.js and worker.js load every one.
const ROOT = path.join(__dirname, "../.."), OURS = new Set([__filename, path.join(__dirname, "share.js")]);
const begun = Object.keys(require.cache).some(f => !OURS.has(f) && /^(server|routes|middleware|shared)[\\/]/.test(path.relative(ROOT, f)));
if (!begun) for (const f of FILES) require(f);

module.exports = { FILES };
