// scripts/ci/silent-downloads.js · HOUSE-2 item 3. A FILE CAN'T COME DOWN (OR FAIL TO) IN SILENCE.
//
// The board deck's button survived because one hand-written save dropped a refusal with `if (!r.ok) return`. About
// fifty places saved a file that way, each with its own idea of what to say; eight said nothing on a failure and two
// saved the server's error as the file. client/src/lib/saveFile.js and downloadFile.js are the only two that may
// touch the bytes now, and both always tell `say` what happened. arch-check's `silent-downloads` (a hard rule) fails:
//   · a file saved by hand: `.download =`, a download attribute on anything but a file in client/public,
//     createObjectURL(, .blob(), doc.save(, a data: address for a file;
//   · a `say` that drops the result: () => …, {}, null, undefined, or a body that never reads what it was given;
//   · a pop-up that was blocked and said nothing: `if (!w) return;`.
// A pattern match over the source, comments out.
//
//   node scripts/ci/silent-downloads.js [file …]   prints each one with its line
"use strict";
const fs = require("fs");
const path = require("path");

const HOME = new Set(["client/src/lib/saveFile.js", "client/src/lib/downloadFile.js"]);
// Bytes shown on the page, never saved: how many each file may hold, and why. A new one is a line here.
const SHOWN = {
  "client/src/components/OldReportsImport.jsx": [1, "shows the PDF she chose beside what was read from it"],
  "client/src/components/VideoThanksModal.jsx": [2, "plays her recording, or the video she chose, before it is sent"],
  "client/src/components/shared.jsx": [1, "plays her voice memo back"],
  "client/src/components/letters/SignatureField.jsx": [1, "draws the signature picture she chose"],
  "client/src/components/letters/UploadWordLetter.jsx": [2, "shows the letter as Steward prints it; a failure is said beside it"],
  "client/src/components/profile/ProfilePhoto.jsx": [1, "draws the photo she chose"],
  "client/src/lib/imageResize.js": [2, "measures and shrinks a picture before it is uploaded"],
  "client/src/pages/ops/OnboardStuck.jsx": [1, "reads the customer's file to map it, inside a try that says why it failed"],
};

const isClient = f => /^client\/src\/.+\.(js|jsx)$/.test(f) && !HOME.has(f);
const stripComments = src => src.replace(/\/\*[\s\S]*?\*\//g, c => c.replace(/[^\n]/g, " "))
  .replace(/(^|[\s;{}(),])\/\/[^\n]*/g, (c, pre) => pre + " ".repeat(c.length - pre.length));

const BYTES = /\bcreateObjectURL\s*\(|\.blob\s*\(\s*\)/g;
const RULES = [
  [/\.download\s*=(?!=)/g, "a file saved by hand; use saveFile or downloadFile (client/src/lib/)"],
  [/\b(?:doc|pdf)\.save\s*\(/g, "a PDF saved by hand; give doc.output(\"blob\") to saveFile"],
  [/["'`]data:(?:text\/csv|application\/(?:pdf|json|octet-stream|zip))/g, "a file built into an address; use saveFile"],
  [/\b(\w+)\s*=\s*window\.open\([^;]*;\s*if\s*\(\s*!\s*\1\s*\)\s*(?:\{\s*)?return\s*;/g, "a blocked pop-up that says nothing; sayOnScreen it (client/src/lib/saveFile.js)"],
];

// The text of a call's arguments, to its closing parenthesis.
function callText(src, from) {
  let depth = 1, i = from;
  for (; i < src.length && depth; i++) { if (src[i] === "(") depth++; else if (src[i] === ")") depth--; }
  return src.slice(from, i);
}

function silent(file, src0) {
  const src = stripComments(src0), bad = [];
  const line = i => src.slice(0, i).split("\n").length;
  for (const [re, what] of RULES) for (const m of src.matchAll(re)) bad.push({ line: line(m.index), what });
  // every call of the two helpers: its `say`, when it has one, takes the result and reads it
  for (const m of src.matchAll(/\b(?:downloadFile|saveFile|postDownload)\s*\(/g)) {
    const call = callText(src, m.index + m[0].length), s = /\bsay\s*:\s*([^\n]*)/.exec(call);
    if (!s) continue;
    const arrow = /^\(?\s*(\w*)\s*\)?\s*=>\s*(.*)/.exec(s[1]);
    if (arrow ? !arrow[1] || !new RegExp(`\\b${arrow[1]}\\b`).test(arrow[2]) : /^(?:null|undefined|false|noop|function\s*\(\s*\))/.test(s[1]))
      bad.push({ line: line(m.index), what: "a `say` that drops what happened; put the result's sentence on screen" });
  }
  // <a … download>: only a file that ships with the site (an address from the root, client/public)
  for (const m of src.matchAll(/<a\s[^>]*?\sdownload(?=[\s=>/])[^>]*>?/g))
    if (!/href="\/[^"]+"/.test(m[0])) bad.push({ line: line(m.index), what: "a download link the page can't hear fail; use downloadFile on its click" });
  const shown = [...src.matchAll(BYTES)], allowed = (SHOWN[file] || [0])[0];
  for (const m of shown.slice(allowed)) bad.push({ line: line(m.index), what: "a file's bytes handled outside client/src/lib/saveFile.js and downloadFile.js" });
  return bad.sort((a, b) => a.line - b.line);
}

module.exports = { silent, isClient, SHOWN };

if (require.main === module) {
  const root = path.join(__dirname, "..", "..");
  const files = process.argv.length > 2 ? process.argv.slice(2)
    : require("child_process").execFileSync("git", ["ls-files", "client/src"], { cwd: root }).toString().split("\n").filter(isClient);
  let n = 0;
  for (const f of files) for (const b of silent(f, fs.readFileSync(path.resolve(root, f), "utf8"))) { n++; console.log(`${f}:${b.line}: ${b.what}`); }
  console.log(`silent-downloads: ${n} found`);
  process.exit(n ? 1 : 0);
}
