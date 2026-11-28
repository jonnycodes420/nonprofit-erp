// tests/lib/import14/reader.js · IMPORT-14 item 3. A EUROPEAN EXPORT IS READ, OR
// REFUSED OUT LOUD; A CHOICE ON THE MAPPING SCREEN STICKS OR SAYS WHY.
//
// Round 2's file (Jarvis, 27 Nov): UTF-16LE with a BOM, semicolons, 1.234,56,
// 15.03.2026, read as "a list of people with no gifts", and mapping Montant to
// Amount reverted to "Keep as a custom field" with nothing on screen.
//   europeanFile()    the file's real bytes (UTF-16LE, BOM, ';'), with its key
//   readerPure(ok)    the bytes as the browser reads them (no server)
//   readerChecks(ctx) the preview and the write on a fresh org, from tests/real-shaped.test.js §I14
//
// HOW IT GOES RED ON MAIN (each planted and seen red, IMPORT-14 report): the
// bytes decode as UTF-8 and the header row is "ÿþN\0o\0m\0…" (R1, R2); no gift
// lands, Renée is never $1,234.56 on Mar 15 (R3–R5); the override to Amount on
// 1.234,56 cells is dropped with no reason anyone sees (R6); a garbled grid is
// read as people instead of refused (R8).
"use strict";

const ROWS = [
  // name; email; date; amount; currency, as a French Excel writes them
  ["Renée Lacroix", "renee.lacroix@example.fr", "15.03.2026", "1.234,56", "EUR"],
  ["Jérôme Dubois", "jerome.dubois@example.fr", "02.04.2026", "250,00", "EUR"],
  ["Søren Østergaard", "soren@example.dk", "20.05.2026", "€ 75,50", "EUR"],
  ["Ana Müller", "ana.muller@example.de", "01.06.2026", "2.000,00 €", "EUR"],
  ["Élodie Martin", "elodie.martin@example.fr", "30.09.2026", "40", "EUR"],
];
const HEADER = ["Nom", "Email", "Date", "Montant", "Devise"];
// The key, from the rows above and nothing else: each amount read by hand.
const KEY = {
  gifts: 5, cents: 123456 + 25000 + 7550 + 200000 + 4000,
  renee: { name: "Renée Lacroix", cents: 123456, date: "2026-03-15", currency: "EUR" },
};

function europeanFile() {
  const text = [HEADER, ...ROWS].map(r => r.join(";")).join("\r\n") + "\r\n";
  return { bytes: Buffer.concat([Buffer.from([0xFF, 0xFE]), Buffer.from(text, "utf16le")]), text, key: KEY, fileName: "dons-2026.csv" };
}

// The browser's read of a CSV's bytes (SpreadsheetImport readSheetFile), here.
async function gridOf(bytes) {
  const IS = await import("../../../shared/importShape.js");
  const SR = await import("../../../shared/sheetRead.js");
  const L = await import("../../../shared/localeCells.js");
  const dec = IS.decodeSpreadsheetBytesDetailed(new Uint8Array(bytes));
  return { dec, grid: SR.gridFromText(dec.text), unreadable: L.unreadableText(dec.text) };
}

async function readerPure(ok) {
  const f = europeanFile();
  const { dec, grid, unreadable } = await gridOf(f.bytes);
  ok("§I14.R1 a UTF-16LE file with a BOM is read as UTF-16, its header row as written", dec.encoding === "utf-16le" && JSON.stringify(grid[0]) === JSON.stringify(HEADER), JSON.stringify(grid[0]));
  ok("§I14.R1b ...the same file with no BOM, and big-endian, read the same", await (async () => {
    const le = (await gridOf(Buffer.from(f.text, "utf16le"))).grid[1];
    const be = Buffer.from(f.text, "utf16le"); for (let i = 0; i < be.length; i += 2) { const x = be[i]; be[i] = be[i + 1]; be[i + 1] = x; }
    const beg = (await gridOf(Buffer.concat([Buffer.from([0xFE, 0xFF]), be]))).grid[1];
    return JSON.stringify(le) === JSON.stringify(ROWS[0]) && JSON.stringify(beg) === JSON.stringify(ROWS[0]);
  })());
  ok("§I14.R2 its characters read, so it is not refused; the semicolon is the delimiter", !unreadable && grid[1].length === 5 && grid[1][0] === "Renée Lacroix", JSON.stringify([unreadable, grid[1]]));
  // the old read: the same bytes as UTF-8 are what main sent the server
  const garbled = new TextDecoder("utf-8").decode(f.bytes);
  const L = await import("../../../shared/localeCells.js");
  ok("§I14.R2b text whose characters didn't read is refused in one sentence", L.unreadableText(garbled) === "This file's characters didn't read. Save it from Excel as CSV UTF-8 and try again.");
  const cp = Buffer.from("Name,Email,Amount\r\nJosé Muñoz,jose@example.org,25\r\n", "latin1");
  ok("§I14.R2c a Windows-1252 file still reads (José Muñoz)", (await gridOf(cp)).grid[1][0] === "José Muñoz");
  return grid;
}

async function readerChecks({ ok, api, q, freshOrg, importJob, surfaces }) {
  console.log("\n§I14 item 3 · a European export is read, or refused out loud; a mapping choice sticks or says why");
  const grid = await readerPure(ok);
  const f = europeanFile();
  const ORG = "org_i14reader";
  const tok = await freshOrg(ORG, "European export (test)");
  const sheets = [{ name: "Sheet1", grid }];
  const u = (await api("POST", "/sheet-import/understand", tok, { fileName: f.fileName, sheets })).body || {};
  const g = (u.gifts || []).find(x => x.who === KEY.renee.name) || {};
  const cols = ((u.tables || [])[0] || {}).columns || [];
  ok("§I14.R3 the preview reads gifts, not a list of people with no gifts: 5 gifts, to the cent",
    (u.gifts || []).length === KEY.gifts && (u.gifts || []).reduce((a, x) => a + x.cents, 0) === KEY.cents, JSON.stringify([(u.gifts || []).length, (u.gifts || []).map(x => x.cents)]));
  ok("§I14.R4 Renée Lacroix's 1.234,56 on 15.03.2026 is $1,234.56 on Mar 15, 2026, the currency word kept",
    g.cents === KEY.renee.cents && g.date === KEY.renee.date && /EUR/.test(g.note || ""), JSON.stringify(g));
  ok("§I14.R4b Montant is the amount and Date the date, by their headers", cols.some(c => c.header === "Montant" && c.role === "amount") && cols.some(c => c.header === "Date" && c.role === "date"), JSON.stringify(cols.map(c => [c.header, c.role])));
  const run = await importJob(tok, { fileName: f.fileName, sheets, answers: {} });
  const [row] = await q(`SELECT g.amount::numeric AS amount, g.date::text AS date, g.notes FROM gifts g JOIN donors d ON d.id=g.donor_id WHERE g.org_id=$1 AND d.name=$2`, [ORG, KEY.renee.name]);
  const [all] = await q(`SELECT COUNT(*)::int AS n, COALESCE(SUM(amount),0)::numeric AS s FROM gifts WHERE org_id=$1`, [ORG]);
  ok("§I14.R5 the write: Renée holds $1,234.56 on 2026-03-15 with EUR on its note; the file lands 5 gifts to the cent",
    row && Math.round(Number(row.amount) * 100) === KEY.renee.cents && String(row.date).slice(0, 10) === KEY.renee.date && /EUR/.test(row.notes || "")
      && all.n === KEY.gifts && Math.round(Number(all.s) * 100) === KEY.cents, JSON.stringify([run.end && run.end.status, row, all]));
  if (surfaces) await surfaces(ORG, "§I14 European export");

  // R6: the mapping screen. Headers Steward doesn't know; her choice is the only signal.
  const plain = [["Spender", "Kontakt", "Wann", "Wert", "Bemerkung2"], ...ROWS.map(r => [r[0], r[1], r[2], r[3], "Danke"])];
  const u6 = (await api("POST", "/sheet-import/understand", tok, { fileName: "unbekannt.csv", sheets: [{ name: "Sheet1", grid: plain }] })).body || {};
  const tk = ((u6.tables || [])[0] || {}).key;
  const ov = { [`${tk}|3`]: "amount", [`${tk}|2`]: "date", [`${tk}|4`]: "amount" };
  const u6b = (await api("POST", "/sheet-import/understand", tok, { fileName: "unbekannt.csv", sheets: [{ name: "Sheet1", grid: plain }], overrides: ov })).body || {};
  const t6 = (u6b.tables || [])[0] || {};
  const c6 = i => (t6.columns || []).find(c => c.index === i) || {};
  ok("§I14.R6 choosing Amount for 1.234,56 cells and Date for 15.03.2026 cells sticks, and the gifts land in the preview",
    c6(3).role === "amount" && c6(2).role === "date" && (u6b.gifts || []).length === KEY.gifts, JSON.stringify([c6(3).role, c6(2).role, (u6b.gifts || []).length, t6.refused]));
  ok("§I14.R7 ...but Amount on a column of words says why on the column, never a silent revert",
    (t6.refused || []).some(r => r.header === "Bemerkung2" && /^This column has no amounts Steward can read: 'Danke'/.test(r.reason)), JSON.stringify(t6.refused));

  // R8: a garbled grid (an old browser read the bytes as UTF-8) is refused, never people
  const garbled = (await import("../../../shared/sheetRead.js")).gridFromText(new TextDecoder("utf-8").decode(f.bytes));
  const r8 = await api("POST", "/sheet-import/understand", tok, { fileName: f.fileName, sheets: [{ name: "Sheet1", grid: garbled }] });
  ok("§I14.R8 cells whose characters didn't read are refused in one sentence (422), never read as people",
    r8.status === 422 && (r8.body || {}).message === "This file's characters didn't read. Save it from Excel as CSV UTF-8 and try again.", JSON.stringify([r8.status, r8.body && r8.body.message]));

  // R9: a column holding both 1.234,56 and 1,234.56 is asked once; her answer reads it
  const mixed = [["Name", "Email", "Date", "Amount"], ["Pia Holm", "pia@example.dk", "2026-02-01", "1.234,56"], ["Ola Berg", "ola@example.no", "2026-02-02", "1,234.56"]];
  const ask = async answers => (await api("POST", "/sheet-import/understand", tok, { fileName: "mixed.csv", sheets: [{ name: "Sheet1", grid: mixed }], answers })).body || {};
  const m0 = await ask({}), m1 = await ask({ numberFormat: "eu" });
  const nq = x => (x.questions || []).filter(y => y.id === "numberFormat");
  ok("§I14.R9 a column that reads both ways is one question for the file, and Import waits for it",
    nq(m0).length === 1 && m0.ready === false && /1\.234,56/.test(nq(m0)[0].text), JSON.stringify([nq(m0), m0.ready]));
  ok("§I14.R9b ...answered 1.234,56, Pia's gift is $1,234.56 and Import is ready", m1.ready === true && ((m1.gifts || []).find(x => x.who === "Pia Holm") || {}).cents === 123456,
    JSON.stringify([m1.ready, (m1.gifts || []).map(x => [x.who, x.cents])]));
  return { org: ORG, importId: run.importId };
}

module.exports = { europeanFile, readerPure, readerChecks, gridOf, EUROPEAN_KEY: KEY };
