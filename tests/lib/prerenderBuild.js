// The marketing site's Node build, in a folder of the suite's own. Three suites each built it into
// client/dist-prerender, and CI runs two suites at once: one build empties the folder while the
// other suite reads it, and that suite stops with "Cannot find module" (onboard4, shard 5, 2027-01-02).
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const CLIENT = path.join(__dirname, "..", "..", "client");

// Returns the built file. Under client/, so it finds client's packages; gone when the suite ends.
module.exports = function prerenderBuild() {
  const out = `dist-prerender-suite-${process.pid}`;
  process.once("exit", () => fs.rmSync(path.join(CLIENT, out), { recursive: true, force: true }));
  execFileSync(process.execPath, [path.join(CLIENT, "node_modules", "vite", "bin", "vite.js"), "build", "-c", "vite.prerender.config.js", "--logLevel", "error", "--outDir", out], { cwd: CLIENT, stdio: "inherit" });
  return path.join(CLIENT, out, "prerender.mjs");
};
