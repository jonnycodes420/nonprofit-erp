// server/org/exportZip.js · HONEST-13 item 5. THE EXPORT'S MANIFEST IS THE FILES IN THE ZIP.
//
// Fleet: "What is in it" listed erased_left_out.csv, a file the zip does not hold, and left out README.txt, which it
// does. The list was written by hand beside the files, and a count that is not a file had been added to it. Now a
// file reaches the zip only through add(), which appends it and writes its line at once: the name it was given and
// the rows its own text holds. The README's counts, the response header and the screen all read those lines, so a
// file that is not in the zip cannot be listed and one that is cannot be missed. What was left out is a sentence,
// never a line in the list.
"use strict";
const { csvRecordCount } = require("../../shared/numbers/exportFooting");

const README = "README.txt";

function exportZip(archive) {
  const files = [];
  const add = (name, text) => {
    if (files.some(f => f.name === name)) throw new Error(`export: ${name} is already in the zip`);
    archive.append(text, { name });
    files.push({ name, rows: /\.csv$/i.test(name) ? csvRecordCount(text) : null });
  };
  return {
    add,
    manifest: () => files.map(f => ({ ...f })),
    rowLines: () => files.filter(f => f.rows != null).map(f => `  ${f.name}: ${f.rows}`),
    rows: () => files.reduce((n, f) => n + (f.rows || 0), 0),
  };
}

// What the zip leaves out, said once for the README's reader and the screen. "" when nothing was.
function leftOutSentence(erased) {
  return erased ? `${erased.toLocaleString("en-US")} ${erased === 1 ? "person was" : "people were"} left out because they were erased. Their gifts are in gifts.csv as anonymous gifts.` : "";
}

module.exports = { exportZip, leftOutSentence, README };
