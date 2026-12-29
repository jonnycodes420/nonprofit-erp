// tests/lib/renderPart.js · HONEST-13. One client component drawn to HTML with no browser and no server: what she
// reads, from the component itself. render("settings/ExportManifest.jsx", "ExportManifest", props) -> html.
"use strict";
const fs = require("fs"), os = require("os"), path = require("path"), Module = require("module");
const ROOT = path.join(__dirname, "..", "..");

function part(file) {
  const esbuild = require(require.resolve("esbuild", { paths: [path.join(ROOT, "client")] }));
  const out = path.join(os.tmpdir(), `part-${process.pid}-${path.basename(file)}.cjs`);
  esbuild.buildSync({ entryPoints: [path.join(ROOT, "client", "src", "components", file)], bundle: true, platform: "node", format: "cjs",
    outfile: out, external: ["react", "react-dom"], jsx: "automatic", nodePaths: [path.join(ROOT, "client", "node_modules")], logLevel: "error",
    loader: { ".css": "empty", ".png": "empty", ".svg": "empty" }, define: { "import.meta.env": "{}" } });
  const m = new Module(out); m.paths = Module._nodeModulePaths(path.join(ROOT, "client"));
  try { m._compile(fs.readFileSync(out, "utf8"), out); } finally { fs.rmSync(out, { force: true }); }
  return m.exports;
}
function render(file, name, props) {
  const req = Module.createRequire(path.join(ROOT, "client", "package.json"));
  return req("react-dom/server").renderToStaticMarkup(req("react").createElement(part(file)[name], props));
}
// The words, tags gone and entities read.
const textOf = html => String(html).replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
module.exports = { part, render, textOf };
