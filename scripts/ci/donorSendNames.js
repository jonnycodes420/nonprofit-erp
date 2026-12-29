// scripts/ci/donorSendNames.js · FIX-185. AN EMAIL TO A DONOR SAYS WHOSE IT IS.
//
// Two people can share an address. A send that hands over only the address lets one person's marks (do not email, in the
// Trash, deceased) answer for the other. donorSendOpts() knows the organization and the address, never the person, so the
// message built from it carries `_stewardDonorId` as well, which server/mail/sendGate.js reads (FIX-169).
// Run by arch-check (`donor-send-names`, a list that only shrinks); `node scripts/ci/donorSendNames.js <file>` lists what it found.
//
// What it can't see: whether the id is the RIGHT person's, and a send that never calls donorSendOpts.
"use strict";
const fs = require("fs"), path = require("path");

const isScope = f => /^(server|routes|shared)\/.*\.js$/.test(f) || f === "server.js";

// The source with comments, strings, templates and patterns blanked, every character still in its place.
function mask(src) {
  const out = src.split("");
  const blank = (a, b) => { for (let i = a; i < b; i++) if (out[i] !== "\n") out[i] = " "; };
  const quoted = (i, q) => { for (i++; i < src.length && src[i] !== q && src[i] !== "\n"; i++) if (src[i] === "\\") i++; return i + 1; };
  const template = i => {
    for (i++; i < src.length && src[i] !== "`"; i++) {
      if (src[i] === "\\") i++;
      else if (src[i] === "$" && src[i + 1] === "{") i = code(i + 2, true) - 1;
    }
    return i + 1;
  };
  const pattern = i => {
    for (let set = false, j = i + 1; j < src.length && src[j] !== "\n"; j++) {
      if (src[j] === "\\") j++;
      else if (src[j] === "[") set = true;
      else if (src[j] === "]") set = false;
      else if (src[j] === "/" && !set) return j + 1;
    }
    return i + 1;
  };
  function code(i, inside) {
    for (let depth = 0; i < src.length;) {
      const c = src[i], two = src.slice(i, i + 2);
      let end = 0;
      if (two === "//") { end = src.indexOf("\n", i); if (end < 0) end = src.length; }
      else if (two === "/*") { end = src.indexOf("*/", i + 2); end = end < 0 ? src.length : end + 2; }
      else if (c === '"' || c === "'") end = quoted(i, c);
      else if (c === "`") end = template(i);
      else if (c === "/" && /(^|[(,=:[!&|?{};+>]|\breturn)\s*$/.test(src.slice(Math.max(0, i - 40), i))) end = pattern(i);
      if (end) { blank(i, end); i = end; continue; }
      if (c === "{") depth++;
      if (c === "}" && inside && depth-- === 0) return i + 1;
      i++;
    }
    return i;
  }
  code(0, false);
  return out.join("");
}

// Does the object literal holding position `at` name a person, itself and not inside something it holds?
function named(m, at) {
  let open = at - 1;
  for (let d = 0; open >= 0; open--) {
    if (")]}".includes(m[open])) d++;
    else if ("([{".includes(m[open])) { if (d === 0 && m[open] === "{") break; if (d > 0) d--; }
  }
  if (open < 0) return false;
  let own = "";
  for (let i = open + 1, d = 0; i < m.length; i++) {
    if (")]}".includes(m[i]) && d-- === 0) break;
    if (d === 0) own += m[i];
    if ("([{".includes(m[i])) d++;
  }
  const v = /(?:^|,)\s*_stewardDonorId\s*(?::([^,]*))?(?:,|$)/.exec(own);
  return !!v && (v[1] === undefined || !/^\s*(null|undefined|false|0)?\s*$/.test(v[1]));
}

// Every call in `src` whose message names nobody: [{ line, text }]. A call kept in a const is followed to where it is spread.
function unnamed(src) {
  if (!src.includes("donorSendOpts(")) return [];
  const m = mask(src), found = [];
  for (const c of m.matchAll(/\bdonorSendOpts\s*\(/g)) {
    const before = m.slice(Math.max(0, c.index - 120), c.index);
    if (/\bfunction\s+$/.test(before)) continue;
    const spread = /\.\.\.\s*\(?\s*(?:await\s+)?$/.test(before);
    const kept = /\b(?:const|let)\s+(\w+)\s*=\s*(?:await\s+)?$/.exec(before);
    const uses = kept ? [...m.slice(c.index).matchAll(new RegExp(`\\.\\.\\.\\s*${kept[1]}\\b`, "g"))].map(u => c.index + u.index) : [];
    if (spread ? named(m, c.index) : uses.length && uses.every(u => named(m, u))) continue;
    const line = src.slice(0, c.index).split("\n").length;
    found.push({ line, text: src.split("\n")[line - 1].trim() });
  }
  return found;
}

module.exports = { isScope, unnamed };

if (require.main === module) {
  const root = path.join(__dirname, "..", "..");
  for (const f of process.argv.slice(2)) for (const x of unnamed(fs.readFileSync(path.join(root, f), "utf8"))) console.log(`${f}:${x.line}  ${x.text.slice(0, 160)}`);
}
