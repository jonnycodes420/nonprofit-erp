// server/erasure/fileWords.js · FIX-241. WHAT A STORED FILE SAYS, FAR ENOUGH TO TELL WHETHER IT NAMES SOMEBODY.
//
// A workbook is read row by row and a Word file part by part (both are zip files of XML), a PDF as the old reports are, and anything else
// as text. Used by an erasure only (uploads.js). A scan has no text in it, so inFile answers null for one: it can't tell.
"use strict";
const { inflateRawSync } = require("zlib");
const MOST = 200 * 1024 * 1024;

// { name: xml } of a zip file's XML parts.
function parts(b) {
  let end = b.length - 22;
  while (end >= 0 && b.readUInt32LE(end) !== 0x06054b50) end--;
  const out = {};
  if (end < 0) return out;
  let at = b.readUInt32LE(end + 16), left = MOST;
  for (let n = b.readUInt16LE(end + 10); n > 0 && at + 46 <= b.length && b.readUInt32LE(at) === 0x02014b50; n--) {
    const how = b.readUInt16LE(at + 10), size = b.readUInt32LE(at + 20), nameLen = b.readUInt16LE(at + 28), head = b.readUInt32LE(at + 42);
    const name = b.toString("utf8", at + 46, at + 46 + nameLen);
    at += 46 + nameLen + b.readUInt16LE(at + 30) + b.readUInt16LE(at + 32);
    if (!/\.xml$/i.test(name)) continue;
    const from = head + 30 + b.readUInt16LE(head + 26) + b.readUInt16LE(head + 28), part = b.subarray(from, from + size);
    const xml = how === 8 ? inflateRawSync(part, { maxOutputLength: Math.max(left, 1) }) : part;
    left -= xml.length;
    out[name] = xml.toString("utf8");
  }
  return out;
}
const plain = xml => xml.replace(/<[^>]*>/g, "").replace(/&#(\d+);/g, (_, c) => String.fromCodePoint(Number(c))).replace(/&#x([0-9a-f]+);/gi, (_, c) => String.fromCodePoint(parseInt(c, 16)))
  .replace(/&quot;/g, "\"").replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

function zipText(b) {
  const all = parts(b), shared = [], out = [];
  for (const m of (all["xl/sharedStrings.xml"] || "").matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)) shared.push(plain(m[1]));
  for (const [name, xml] of Object.entries(all)) {
    if (name === "xl/sharedStrings.xml") continue;
    if (!/^xl\/worksheets\//.test(name)) { out.push(plain(xml.replace(/<\/(w:p|a:p|w:tr|p|text|comment)>/g, "\n"))); continue; }
    for (const row of xml.matchAll(/<row\b[\s\S]*?<\/row>/g)) out.push([...row[0].matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g)].map(c => {
      const v = plain((/<v\b[^>]*>([\s\S]*?)<\/v>/.exec(c[2]) || [])[1] || c[2]);
      return /\bt="s"/.test(c[1]) ? shared[Number(v)] || "" : v;
    }).join("\t"));
  }
  return [...out, ...shared].join("\n");
}

async function textOf(buffer) {
  if (!buffer || !buffer.length) return "";
  if (buffer.readUInt32LE(0) === 0x04034b50) return zipText(buffer);
  if (buffer.subarray(0, 5).toString("latin1") === "%PDF-") { const pdf = await require("../reports/oldReports").readPdf(buffer); return pdf.scanned ? null : pdf.text; }
  // Text, or an old workbook, which keeps its words in one byte a letter or in two.
  return [buffer.toString("utf8"), buffer.toString("latin1"), buffer.toString("utf16le"), buffer.subarray(1).toString("utf16le")];
}

// true, false, or null when it can't be read. `who` is fileLines.js reader()'s answer. A workbook's cells are parted by tabs here (zipText).
async function inFile(buffer, who) {
  const text = buffer && buffer.length < 4 ? "" : await textOf(buffer).catch(() => null);
  return text === null ? null : [].concat(text).some(t => who.hit(t, buffer.length > 3 && buffer.readUInt32LE(0) === 0x04034b50 ? "\t" : undefined));
}
module.exports = { inFile, textOf };
