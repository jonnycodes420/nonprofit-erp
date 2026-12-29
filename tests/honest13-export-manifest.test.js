// tests/honest13-export-manifest.test.js · HONEST-13 item 5. AN EXPORT'S MANIFEST LISTS EXACTLY WHAT IS IN THE ZIP.
//
// Fleet: "What is in it" under Settings > Your Data listed erased_left_out.csv, which is not in the zip, and not
// README.txt, which is. The list came from a hand-written object beside the files.
//
//   §1 the header's list is the zip's entries, name for name, and each row count is that file's own records
//   §2 a person who was erased is said in a sentence, never as a file; with nobody erased there is no sentence
//   §3 the README's counts are the same list
//   §4 the screen draws that list and nothing else
//   §5 a file reaches the zip through one door, which lists it (an unlisted append cannot come back)
//
// Proven able to fail: on main §1 to §4 are red (the header lists erased_left_out and no README). Planted here:
// an `archive.append(x, { name })` beside zip.add turns §1 and §5 red.
"use strict";
const fs = require("fs"), path = require("path");
const { ok, api, BASE } = require("./helpers");
const { freshOrg, person, give, run } = require("./fleet/lib/org");
const { dayOffset } = require("./clock");
const { csvRecordCount } = require("../shared/numbers/exportFooting");

async function exported(tok) {
  const r = await fetch(`${BASE}/org/export/csv`, { headers: { Authorization: "Bearer " + tok } });
  const zip = await require("jszip").loadAsync(Buffer.from(await r.arrayBuffer()));
  const entries = {};
  for (const name of Object.keys(zip.files)) entries[name] = await zip.file(name).async("string");
  let manifest = null;
  try { manifest = JSON.parse(r.headers.get("X-Steward-Export-Manifest") || "null"); } catch { /* red below */ }
  return { status: r.status, exposed: r.headers.get("Access-Control-Expose-Headers") || "", entries, manifest: manifest || { files: [] } };
}
const names = m => m.files.map(f => f.name).sort().join();

run(async () => {
  const tok = await freshOrg("org_fleet_h13export", "Honest Thirteen Export (test)");
  const a = await person(tok, "Orrin Talbot-Vey", { notes: "Two lines,\none record" });
  const b = await person(tok, "Petra Lindqvist-Ames");
  await give(tok, a, { amount: 40, date: dayOffset(-9), paymentMethod: "check", notes: "First line\nsecond line" });
  await give(tok, b, { amount: 5, date: dayOffset(-3), paymentMethod: "cash" });

  const one = await exported(tok);
  ok("§2 with nobody erased, nothing is said to be left out", one.status === 200 && one.manifest.leftOut === "", one.manifest);
  const er = await api("POST", `/donors/${b}/erase`, tok, { confirm: "ERASE", confirmName: "Petra Lindqvist-Ames" });
  const x = await exported(tok), inZip = Object.keys(x.entries).sort().join();
  ok("setup: one person was erased", er.status === 200, er.body);
  ok("§1 the list is the zip's entries, name for name, README.txt included", names(x.manifest) === inZip && /README\.txt/.test(inZip) && x.entries["printed_names.csv"] !== undefined && Object.keys(x.entries).length === 12, { listed: names(x.manifest), inZip });
  const off = x.manifest.files.filter(f => (/\.csv$/.test(f.name) ? csvRecordCount(x.entries[f.name]) : null) !== f.rows);
  ok("§1 each count is that file's own records, a note of two lines counted once", x.manifest.files.length > 0 && !off.length
    && (x.manifest.files.find(f => f.name === "gifts.csv") || {}).rows === 2 && (x.manifest.files.find(f => f.name === "donors.csv") || {}).rows === 1, off);
  ok("§1 the browser may read the header", /X-Steward-Export-Manifest/.test(x.exposed), x.exposed);
  ok("§2 the erased person is a sentence, never a file", /^1 person was left out because they were erased\./.test(x.manifest.leftOut || "") && !/erased/.test(names(x.manifest)), x.manifest);
  const readme = x.entries["README.txt"] || "";
  const rows = [...readme.matchAll(/^ {2}(\S+\.csv): (\d+)$/gm)].map(m => `${m[1]}:${m[2]}`).sort().join();
  ok("§3 the README's counts are the same list", !!rows && rows === x.manifest.files.filter(f => f.rows != null).map(f => `${f.name}:${f.rows}`).sort().join(), rows);

  let html = "";
  try { const R = require("./lib/renderPart"); html = R.render("settings/ExportManifest.jsx", "ExportManifest", { manifest: x.manifest }); } catch (e) { html = "threw " + e.message; }
  const drawn = [...html.matchAll(/data-testid="csv-export-file">([^<:]+)/g)].map(m => m[1]).sort().join();
  ok("§4 the screen lists those files and no other, and says who was left out", drawn === inZip && /gifts\.csv: 2 rows/.test(html) && /donors\.csv: 1 row</.test(html) && /1 person was left out/.test(html), html.slice(0, 400));

  const read = p => fs.readFileSync(path.join(__dirname, "..", p), "utf8");
  const E = (() => { try { return require("../server/org/exportZip"); } catch { return null; } })();
  const put = [], z = E && E.exportZip({ append: (t, o) => put.push(o.name) });
  if (z) { z.add("a.csv", "H\n1\n2\n"); z.add("README.txt", "x"); }
  let twice = false; try { z.add("a.csv", "H\n"); } catch { twice = true; }
  ok("§5 the one door appends and lists in one step, and refuses a name twice", !!z && put.join() === "a.csv,README.txt" && JSON.stringify(z.manifest()) === '[{"name":"a.csv","rows":2},{"name":"README.txt","rows":null}]' && twice, put);
  ok("§5 the export route has no other way into the zip", !/archive\.append\(/.test(read("server/org/data.js")));
});
