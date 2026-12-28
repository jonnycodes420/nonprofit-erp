// tests/lib/readXlsx.js · REPORTS-8. A downloaded .xlsx, read back the way a spreadsheet reads it.
//
// No library: the file is a zip of XML parts, and the test reads exactly what is in them, so a
// formula is seen as a formula (<f>) and a number's format as its format code. Each cell comes back as
// { v, t, f, fmt }: v the value (a number, a string, or a date as YYYY-MM-DD when its format is a date),
// t the cell's type ("n", "s", "d"), f its formula text when it has one, fmt its number format code.
"use strict";
const zlib = require("zlib");

function unzip(buf) {
  let e = buf.length - 22;
  while (e >= 0 && buf.readUInt32LE(e) !== 0x06054b50) e--;
  if (e < 0) throw new Error("not a zip file");
  const n = buf.readUInt16LE(e + 10);
  let p = buf.readUInt32LE(e + 16);
  const out = {};
  for (let i = 0; i < n; i++) {
    const method = buf.readUInt16LE(p + 10), size = buf.readUInt32LE(p + 20);
    const nl = buf.readUInt16LE(p + 28), xl = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32), off = buf.readUInt32LE(p + 42);
    const name = buf.slice(p + 46, p + 46 + nl).toString();
    const start = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28);
    const data = buf.slice(start, start + size);
    out[name] = (method === 8 ? zlib.inflateRawSync(data) : data).toString("utf8");
    p += 46 + nl + xl + cl;
  }
  return out;
}

const unxml = s => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, d) => String.fromCharCode(+d)).replace(/&amp;/g, "&");
const BUILTIN = { 0: "General", 1: "0", 2: "0.00", 3: "#,##0", 4: "#,##0.00", 14: "m/d/yyyy", 49: "@" };
const isDateFmt = f => /[dmy]/i.test(String(f || "").replace(/"[^"]*"/g, "")) && !/^General$/i.test(f || "");
const serialDay = n => new Date(Date.UTC(1899, 11, 30) + Math.round(n) * 86400000).toISOString().slice(0, 10);
const colIndex = c => [...c].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;

function readXlsx(buf) {
  const z = unzip(buf);
  const strings = [...(z["xl/sharedStrings.xml"] || "").matchAll(/<si>([\s\S]*?)<\/si>/g)]
    .map(m => unxml([...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map(t => t[1]).join("")));
  const styles = z["xl/styles.xml"] || "";
  const fmts = { ...BUILTIN };
  for (const m of styles.matchAll(/<numFmt numFmtId="(\d+)" formatCode="([^"]*)"/g)) fmts[m[1]] = unxml(m[2]);
  const xfs = ((styles.match(/<cellXfs[^>]*>([\s\S]*?)<\/cellXfs>/) || [])[1] || "");
  const xfFmt = [...xfs.matchAll(/<xf\b([^>]*)/g)].map(m => fmts[(m[1].match(/numFmtId="(\d+)"/) || [])[1] || 0] || "General");
  const rels = Object.fromEntries([...(z["xl/_rels/workbook.xml.rels"] || "").matchAll(/<Relationship\b([^>]*)\/>/g)]
    .map(m => [(m[1].match(/Id="([^"]+)"/) || [])[1], (m[1].match(/Target="([^"]+)"/) || [])[1]]));
  const sheets = [...(z["xl/workbook.xml"] || "").matchAll(/<sheet\b([^>]*)\/>/g)].map(m => {
    const name = unxml((m[1].match(/name="([^"]*)"/) || [])[1] || "");
    const target = rels[(m[1].match(/r:id="([^"]+)"/) || [])[1]] || "";
    const xml = z["xl/" + target.replace(/^\/?xl\//, "")] || "";
    const rows = [];
    for (const r of xml.matchAll(/<row\b[^>]*?r="(\d+)"[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)) {
      const row = [];
      for (const c of (r[2] || "").matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const at = c[1], inner = c[2] || "";
        const ref = (at.match(/r="([A-Z]+)\d+"/) || [])[1];
        const t = (at.match(/\bt="([^"]+)"/) || [])[1] || "n";
        const fmt = xfFmt[+((at.match(/\bs="(\d+)"/) || [])[1] || 0)] || "General";
        const f = (inner.match(/<f[^>]*>([\s\S]*?)<\/f>/) || inner.match(/<f[^>]*\/>/) || [])[1];
        const raw = (inner.match(/<v>([\s\S]*?)<\/v>/) || [])[1];
        const inl = (inner.match(/<is>[\s\S]*?<t[^>]*>([\s\S]*?)<\/t>/) || [])[1];
        let v = null, kind = t;
        if (t === "s") v = strings[+raw];
        else if (t === "inlineStr") { v = unxml(inl || ""); kind = "s"; }
        else if (t === "str") { v = unxml(raw || ""); kind = "s"; }
        else if (t === "b") v = raw === "1";
        else if (raw !== undefined) { v = Number(raw); if (isDateFmt(fmt) && fmt !== "General") { v = serialDay(v); kind = "d"; } }
        row[colIndex(ref)] = { v, t: kind, f: f === undefined ? (/<f\b/.test(inner) ? "" : undefined) : unxml(f), fmt };
      }
      rows[+r[1] - 1] = row;
    }
    return { name, rows, frozen: /state="frozen"/.test(xml) ? +((xml.match(/ySplit="(\d+)"/) || [])[1] || 0) : 0, xml };
  });
  return { sheets, sheet: name => sheets.find(s => s.name === name) || null, parts: z };
}

// The values of a sheet, row by row (empty rows kept as []).
const values = sheet => Array.from(sheet.rows, r => Array.from(r || [], c => (c ? c.v : null)));

module.exports = { readXlsx, values, unzip };
