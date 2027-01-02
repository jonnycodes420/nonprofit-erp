// server/erasure/fileLines.js · FIX-241. WHOSE LINE IS IT, IN A FILE OF PEOPLE?
//
// A file somebody uploaded holds many people, and a line that goes is a gift that never comes in. So a line is theirs only when it is about
// them: their address, or their whole name in one cell, in cells side by side, or in the first and last name columns. Never because their
// name is in a column about somebody else ("Spouse", "In honor of", "Notes"), and never beside another person's address. A line that isn't
// theirs and names them stays, and the name in it becomes "an erased person". The line of somebody here who has the same name, known by
// that person's own address, isn't touched.
"use strict";
const W = require("./eraseWords");

const HEAD = /\b(name|first|last|surname|e-?mail|amount|date|gifts?|donations?|phone|mobile|address|street|city|state|zip|postal|spouse|partner|notes?|comments?|fund|campaign|donor|organi[sz]ation|company|total|type|method|id)\b/i;
const OTHER = /spouse|partner|husband|wife|hono[u]?r|memor|tribute|note|comment|referr|guest|friend|parent|child|mother|father|relation|solicitor|assign|owner|memo\b|descri|household|behalf|notif|staff|officer|manager/i;
const CONTACT = /contact|attention|\battn/i, NAMED = /name|organi[sz]ation|company|business|donor|foundation/i;
const TITLES = new Set(["mr", "mrs", "ms", "miss", "dr", "rev", "prof"]);
const str = v => String(v == null ? "" : v).replace(/^\ufeff/, "").trim();
const mailsIn = s => (s.toLowerCase().match(/[^\s@,;<>"'()]+@[^\s@,;<>"'()]+/g) || []).map(e => e.replace(/[.]+$/, ""));

// The words of a name in the order it is said, with a title and a middle initial left out: "Lee, Dr. Ann M." is ann lee.
function said(s) {
  const comma = /^([^,]+),\s*([^,]+)$/.exec(s), w = (comma ? `${comma[2]} ${comma[1]}` : s).toLowerCase().replace(/["().]/g, " ").split(/\s+/).filter(x => x && !TITLES.has(x));
  return w.length > 2 ? w.filter((x, i) => x.length > 1 || i === 0) : w;
}

function reader(about) {
  const f = W.finder(about), names = new Set((about.names || []).map(n => said(str(n)).join(" ")).filter(Boolean)), exact = new Set((about.names || []).map(n => str(n).toLowerCase()));
  const words = new Set([...names].flatMap(n => n.split(" "))), living = about.living || new Set(), same = about.namesakes || new Set();
  const own = new Set(f.emails);
  // All of it is their name: never one that somebody staying goes by.
  const whole = s => { const low = s.toLowerCase(); return !!s && names.has(said(s).join(" ")) && !(living.has(low) && !exact.has(low)); };
  const isHead = cells => { const c = cells.map(str).filter(Boolean); return c.length > 1 && c.every(x => x.length < 60 && !x.includes("@")) && c.filter(x => HEAD.test(x)).length >= Math.max(2, c.length / 2) && !c.some(x => f.names(x)); };

  // What a line is to them: { theirs, cells } with the cells as they read without them, or null when it says nothing of them.
  function look(raw, head) {
    const cells = raw.map(str), at = cells.flatMap(mailsIn);
    if (at.some(e => same.has(e))) return null;
    const h = i => str(head && head[i]), side = i => OTHER.test(h(i)), main = i => !side(i) && !CONTACT.test(h(i)) && NAMED.test(h(i));
    const called = cells.some((c, i) => main(i) && c && !whole(c)), other = i => side(i) || (CONTACT.test(h(i)) && called);
    const hit = new Map();   // cell → is it in a column about somebody else
    const found = is => { const o = is.map(other); if (o.every(x => x === o[0])) for (const i of is) hit.set(i, o[0]); };
    const full = cells.map((c, i) => i).filter(i => cells[i]);
    full.forEach((i, n) => {
      if (whole(cells[i])) return found([i]);
      for (let k = 1; k < 4 && n + k < full.length; k++) {
        const is = full.slice(n, n + k + 1), said = is.map(x => cells[x]);
        if (is.some((x, j) => j && x - is[j - 1] > 2)) break;   // one empty cell between them is a middle name nobody gave
        if (whole(said.join(" ")) || whole(`${said.slice(1).join(" ")} ${said[0]}`)) found(is);
      }
    });
    const first = full.filter(i => /\bfirst|given/i.test(h(i))), last = full.filter(i => /\blast|surname|family name/i.test(h(i)));
    for (const a of first) for (const b of last) if (whole(`${cells[a]} ${cells[b]}`)) found([a, b]);

    const byName = [...hit.values()].some(o => !o), foreign = cells.some((c, i) => !other(i) && mailsIn(c).some(e => !own.has(e)));
    const byMail = cells.some((c, i) => !other(i) && mailsIn(c).some(e => own.has(e)));
    // Their address on a line that is somebody else's by name: a family's one address, typed for both of them.
    const else1 = !byName && cells.some((c, i) => c && ((main(i) && !said(c).some(w => words.has(w))) || (!other(i) && living.has(c.toLowerCase()))));
    const theirs = (byName && !foreign) || (byMail && !else1);
    const now = raw.map((v, i) => (hit.has(i) || (theirs && cells[i] && said(cells[i]).every(w => words.has(w)) && /\p{L}/u.test(cells[i])) ? W.WORDS : typeof v === "string" ? f.swap(v) : v));
    return theirs || now.some((v, i) => v !== raw[i]) ? { theirs, cells: now } : null;
  }

  // Lines of cells. `drop`: theirs go; otherwise every line stays and loses the name (a report somebody showed a board).
  function rows(list, { drop = true, head = null } = {}) {
    const out = []; let h = head;
    for (const r of list || []) {
      const keys = Array.isArray(r) ? null : Object.keys(r || {}), cells = keys ? Object.values(r || {}) : r;
      if (!keys && !head && isHead(cells)) { h = cells; out.push(r); continue; }
      const seen = look(cells, keys || h);
      if (!seen) out.push(r);
      else if (!seen.theirs || !drop) out.push(keys ? Object.fromEntries(keys.map((k, i) => [k, seen.cells[i]])) : seen.cells);
    }
    return out;
  }
  // A text file, each record split into its cells. One nothing was said about is written back as it was, byte for byte.
  function text(t, mark = markOf(t)) {
    let h = null, out = "";
    for (const r of records(t, mark)) {
      const cells = r.cells.map(c => c.value);
      if (isHead(cells)) { h = cells; out += r.raw; continue; }
      const seen = look(cells, h);
      if (!seen) out += r.raw;
      else if (!seen.theirs) out += r.cells.map((c, i) => (seen.cells[i] === c.value ? c.raw : cell(seen.cells[i], mark))).join(mark || "") + r.end;
    }
    return out;
  }
  const deep = v => (typeof v === "string" ? f.swap(v) : Array.isArray(v) ? v.map(deep) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, deep(x)])) : v);
  return { ...f, rows, text, deep, hit: (t, mark) => f.names(t) || (f.near(t) && text(t, mark) !== t) };
}

// What parts the cells of a text file: the one that is in most of its first lines.
function markOf(t) {
  const lines = String(t).slice(0, 20000).split("\n").slice(0, 40).filter(l => l.trim());
  const n = m => lines.filter(l => l.includes(m)).length, best = ["\t", ",", ";", "|"].map(m => [m, n(m)]).sort((a, b) => b[1] - a[1])[0];
  return best[1] * 2 >= lines.length && best[1] ? best[0] : null;
}
const cell = (v, mark) => { const s = String(v == null ? "" : v); return (mark && s.includes(mark)) || /["\r\n]/.test(s) ? `"${s.replace(/"/g, "\"\"")}"` : s; };
// A text file's records: { raw, end, cells: [{ raw, value }] }. A cell may hold a line break, when it starts with a quote and ends with one.
function records(t, mark) {
  const out = []; let at = 0;
  while (at < t.length) {
    const from = at, cells = []; let end = "";
    for (;;) {
      const start = at; let value = null;
      if (t[at] === "\"" && mark) {
        let i = at + 1;
        while ((i = t.indexOf("\"", i)) >= 0 && t[i + 1] === "\"") i += 2;
        if (i >= 0 && (i + 1 >= t.length || t[i + 1] === mark || t[i + 1] === "\n" || t[i + 1] === "\r")) { value = t.slice(at + 1, i).replace(/""/g, "\""); at = i + 1; }
      }
      if (value === null) {
        while (at < t.length && t[at] !== "\n" && t[at] !== "\r" && t[at] !== mark) at++;
        value = t.slice(start, at);
      }
      cells.push({ raw: t.slice(start, at), value });
      if (t[at] === mark && at < t.length) { at++; continue; }
      if (t[at] === "\r") { end += "\r"; at++; }
      if (t[at] === "\n") { end += "\n"; at++; }
      break;
    }
    out.push({ raw: t.slice(from, at), end, cells });
  }
  return out;
}
const csv = grid => grid.map(r => (Array.isArray(r) ? r : Object.values(r || {})).map(v => cell(v, ",")).join(",")).join("\r\n");

// A text file's bytes as letters, and back: what it was written in is what it is written in again.
function letters(b) {
  if (b.length > 1 && b[0] === 0xff && b[1] === 0xfe) return { text: b.toString("utf16le"), write: t => Buffer.from(t, "utf16le") };
  const utf8 = b.toString("utf8");
  return utf8.includes("\ufffd") ? { text: b.toString("latin1"), write: t => Buffer.from(t, "latin1") } : { text: utf8, write: t => Buffer.from(t, "utf8") };
}
module.exports = { reader, records, markOf, csv, letters };
