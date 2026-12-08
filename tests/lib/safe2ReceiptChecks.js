// tests/lib/safe2ReceiptChecks.js · SAFE-2 item 6, run by tests/real-shaped.test.js (§S6).
// THE IMPORT RECEIPT FOOTS ON THE TRASH-RESTORE PATH.
//
// A file of three new people and their gifts ($1,500.00) is imported, undone (its people go to the trash),
// and imported again: the second run brings the three back from the trash (trashedByUndo.js). Its receipt
// (screen and PDF) counts them on their own line, "People brought back from the trash 3", never as 0 added
// and 0 already here, and the check page reads the run's own people and gifts the way the receipt does:
// People 3 = 3, Gifts 3 = 3, $1,500.00 = $1,500.00, and agrees.
//
// RED ON MAIN: the PDF said People added 0 and People already here 0, and the check page "People: your file 3,
// Steward 0" and "$1,500.00 of the difference is not explained by any row. Something is off".
// Planted: staging.js heldFacts back on BATCH_PEOPLE (created people only) → "the check page agrees" red.
"use strict";

async function pdfTextOf(BASE, path, tok) {
  const pr = await fetch(`${BASE}${path}`, { headers: { Authorization: `Bearer ${tok}` } });
  const buf = Buffer.from(await pr.arrayBuffer());
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const pdoc = pr.status === 200 ? await pdfjs.getDocument({ data: new Uint8Array(buf), verbosity: 0 }).promise : null;
  let text = "";
  if (pdoc) for (let i = 1; i <= pdoc.numPages; i++) text += (await (await pdoc.getPage(i)).getTextContent()).items.map(t => t.str).join(" ") + " ";
  return { status: pr.status, text: " " + text.replace(/\s+/g, " ") + " " };
}

async function safe2Receipt({ ok, api, q, freshOrg, importJob, surfaces, BASE }) {
  console.log("\n§S6 the receipt foots on the trash-restore path");
  const ORG = "org_s6restore";
  const tok = await freshOrg(ORG, "SAFE-2 restore (test)");
  const grid = [["Name", "Email", "Date", "Amount"],
    ["Rosamund Quillfeather", "rq@s6.example.org", "2026-05-01", "$500.00"],
    ["Bartholomew Vennick", "bv@s6.example.org", "2026-06-01", "$600.00"],
    ["Isolde Marchwood", "im@s6.example.org", "2026-07-01", "$400.00"]];
  const body = { fileName: "restore.csv", sheets: [{ name: "Sheet1", grid }] };
  const first = await importJob(tok, body);
  const undo = await api("POST", `/imports/${first.importId}/reverse`, tok);
  const trashed = (await q("SELECT COUNT(*)::int AS n FROM donors WHERE org_id=$1 AND deleted_at IS NOT NULL", [ORG]))[0].n;
  ok("§S6 the first import is undone and its three people are in the trash", first.end && first.end.status === "done" && undo.status === 200 && trashed === 3, [first.end && first.end.status, undo.status, trashed]);

  const again = await importJob(tok, body);
  const rc = (await api("GET", `/imports/${again.importId}`, tok)).body.import || {};
  ok("§S6 the second import brings the three back from the trash, on their own line",
    again.end && again.end.status === "done" && rc.donorsCreated === 0 && rc.peopleFromTrash === 3 && rc.peopleHere === 0, { st: again.end && again.end.status, created: rc.donorsCreated, fromTrash: rc.peopleFromTrash, here: rc.peopleHere });

  const vf = (await api("GET", `/imports/${again.importId}/verify`, tok)).body || {};
  const lines = (vf.lines || []).map(l => `${l.label}: ${l.file} / ${l.held}`);
  ok("§S6 the check page reads the run's own people and gifts: People 3, Gifts 3, $1,500.00",
    (vf.lines || []).length > 0 && (vf.lines || []).every(l => l.matches) && (vf.lines || []).some(l => /People/.test(l.label) && Number(l.held) === 3), lines);
  ok("§S6 the check page agrees, never \"not explained by any row\"", vf.money && !/not explained by any row|Something is off/.test(vf.money.sentence || ""), vf.money && vf.money.sentence);

  const pdf = await pdfTextOf(BASE, `/imports/${again.importId}/receipt/pdf`, tok);
  const fig = (label, v) => pdf.text.includes(` ${label} ${v} `);
  ok("§S6 the PDF: People added 0, People already here 0, People brought back from the trash 3",
    pdf.status === 200 && fig("People added", "0") && fig("People already here", "0") && fig("People brought back from the trash", "3"), pdf.text.slice(0, 600));
  ok("§S6 the PDF's check page agrees", /The check page agrees/.test(pdf.text) && !/Steward 0/.test(pdf.text) && !/Something is off/.test(pdf.text), pdf.text.slice(0, 900));
  await surfaces(ORG, { step: "§S6 after the restore import", importId: again.importId, token: tok });

  // The help articles say Undo is on every receipt for 30 days.
  const help = require("fs").readFileSync(require("path").join(__dirname, "..", "..", "shared", "help", "articles.json"), "utf8");
  ok("§S6 no help article says the Imports page does not undo an import", !/does not undo an import/.test(help) && /Every receipt there has Undo for 30 days/.test(help));
}

module.exports = { safe2Receipt };
