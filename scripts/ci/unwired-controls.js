// scripts/ci/unwired-controls.js · GUARD-1 item 2. A CONTROL CAN'T BE WRITTEN WITHOUT ITS BEHAVIOUR.
//
// arch-check's `unwired-controls` ratchet counts, per client file, the JSX controls written with no
// behaviour at all:
//   · a <button> with no onClick, no type="submit" (a form's submit is its behaviour), and not
//     disabled with a reason (a title or aria-describedby on it that says why);
//   · an <a> with no href.
// A tag that spreads props ({...rest}) may carry its behaviour in them and is not counted. The
// scanner reads each opening tag whole, across lines, minding {…} and strings, so an onClick on
// the fifth line of a tag counts. A pattern match: an innocent tag that already exists is in the
// baseline and costs nothing; a new one fails CI.
//
//   node scripts/ci/unwired-controls.js [file …]   prints each unwired control with its line
"use strict";

const fs = require("fs");

// Every opening tag of `<name` in src, whole: { text, line }.
function openingTags(src, name) {
  const out = [];
  const re = new RegExp(`<${name}(?=[\\s>/])`, "g");
  let m;
  while ((m = re.exec(src))) {
    let i = m.index + name.length + 1, depth = 0, quote = null;
    for (; i < src.length; i++) {
      const ch = src[i];
      if (quote) { if (ch === "\\") { i++; continue; } if (ch === quote) quote = null; continue; }
      if (depth > 0 && (ch === '"' || ch === "'" || ch === "`")) { quote = ch; continue; }
      if (depth === 0 && (ch === '"' || ch === "'")) { quote = ch; continue; }
      if (ch === "{") depth++;
      else if (ch === "}") depth--;
      else if (ch === ">" && depth === 0) break;
    }
    const text = src.slice(m.index, i + 1);
    out.push({ text, line: src.slice(0, m.index).split("\n").length });
    re.lastIndex = i;
  }
  return out;
}

// Attributes at the top level of a tag (not inside {…}): name → raw value or true.
function attrs(tag) {
  const out = {};
  let depth = 0, quote = null, top = "";
  for (let i = 0; i < tag.length; i++) {
    const ch = tag[i];
    if (quote) { if (ch === quote) quote = null; if (depth === 0) top += ch; continue; }
    if (ch === '"' || ch === "'" || (depth > 0 && ch === "`")) { quote = ch; if (depth === 0) top += ch; continue; }
    if (ch === "{") { if (depth === 0) top += "{"; depth++; continue; }
    if (ch === "}") { depth--; if (depth === 0) top += "}"; continue; }
    if (depth === 0) top += ch;
  }
  if (/\s\{\s*\.\.\./.test(tag)) out.__spread = true;   // {...props}: an attribute value is ={…}, a spread is " {…"
  for (const a of top.matchAll(/\s([a-zA-Z][\w:-]*)(\s*=\s*("[^"]*"|'[^']*'|\{\}))?/g)) out[a[1]] = a[3] === undefined ? true : a[3];
  return out;
}

// Comments out, line numbers kept: a comment that mentions "<a>" or "a <button>" is not a tag.
const stripComments = src => src.replace(/\/\*[\s\S]*?\*\//g, c => c.replace(/[^\n]/g, " "))
  .replace(/(^|[\s;{}()])\/\/[^\n]*/g, (c, pre) => pre + " ".repeat(c.length - pre.length));

function unwired(src0) {
  const src = stripComments(src0);
  const bad = [];
  for (const t of openingTags(src, "button")) {
    const a = attrs(t.text);
    if (a.__spread || a.onClick || a.onMouseDown || a.onPointerDown || a.onKeyDown || a.onDragStart) continue;   // a drag handle's behaviour is its keys and its drag
    if (a.type && /submit/.test(String(a.type))) continue;
    if (a.type && /^\{/.test(String(a.type))) continue;   // a type worked out at run time
    if (a.disabled && (a.title || a["aria-describedby"])) continue;
    bad.push({ line: t.line, what: "a <button> with no onClick, no type=\"submit\", and not disabled with a reason" });
  }
  for (const t of openingTags(src, "a")) {
    const a = attrs(t.text);
    if (a.__spread || a.href) continue;
    bad.push({ line: t.line, what: "an <a> with no href" });
  }
  return bad;
}

// A disabled button says why: a title or aria-describedby on it. A button disabled only while its
// own work runs (disabled={saving}, its label "Saving…") is exempt; the label is the reason.
const IN_FLIGHT = /\sdisabled=\{\s*!?\(?\s*[\w.?]*(busy|saving|loading|sending|working|pending|submitting|posting|uploading|running|deleting|importing|reading)\w*\s*\)?\s*\}/i;
function disabledNoReason(src0) {
  return openingTags(stripComments(src0), "button").filter(t => /\sdisabled[\s=>]/.test(t.text)
    && !/\stitle=|\saria-describedby=|\s\{\s*\.\.\./.test(t.text) && !IN_FLIGHT.test(t.text)).length;
}

const isClient = f => /^client\/src\/.+\.jsx$/.test(f);

module.exports = { unwired, disabledNoReason, isClient, openingTags };

if (require.main === module) {
  const path = require("path");
  const { execFileSync } = require("child_process");
  const root = path.join(__dirname, "..", "..");
  const files = process.argv.slice(2).length ? process.argv.slice(2)
    : execFileSync("git", ["ls-files", "client/src"], { cwd: root, encoding: "utf8" }).split("\n").filter(isClient);
  let n = 0;
  for (const f of files) for (const b of unwired(fs.readFileSync(path.join(root, f), "utf8"))) { n++; console.log(`${f}:${b.line}  ${b.what}`); }
  console.log(`\n${n} unwired control(s)`);
}
