// tests/lib/fix312Names.js · FIX-312. A PDF PRINTS A PERSON'S NAME THE WAY THEY SPELL IT. Run by letters1-word-letters.
//
// drawing()   no server: a letter with only Western names is the same file, to the byte, as pdfkit alone draws; a long name stays on
//             its label; an emoji goes and the rest prints; nothing is ever a question mark.
// printed()   each name, read back from a receipt, a letter, a label and a statement; the hyphens of a letter from Word; and a name
//             Steward can't print yet: left out by name with why, never in an envelope, and still given a receipt.
// Made-up people. On main every name in NAMES but the last is red on all four papers, and so are the hyphens.
"use strict";
const { execFileSync } = require("child_process");
const { ok, api, q, BASE } = require("../helpers");
const { testNow } = require("../clock");
const NAMES = ["Łukasz Żak", "Nguyễn Thị Ánh", "Dvořák Petr", "Ayşe Yılmaz", "Мария Иванова", "王小明", "José Peña".normalize("NFD"), "Zoë Müller"];
const NAME_WHY = /^Steward can't print the letters in this name yet\. Put the spelling you use on mail in the name on their record, or write to them by hand/;
const RUN_WHY = /^Steward can't print the letters in this name yet, so a run leaves them out\. Make theirs from their profile: it prints their email address/;
const tight = s => String(s).normalize("NFC").replace(/\s+/g, "");   // a line drawn in two types is read back in pieces
const has = (text, name) => tight(text).includes(tight(name));

async function items(buf) {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buf), useSystemFonts: false, disableFontFace: true, verbosity: 0 }).promise;
  const out = [];
  for (let i = 1; i <= doc.numPages; i++) for (const t of (await (await doc.getPage(i)).getTextContent()).items) if (t.str.trim()) out.push({ page: i, str: t.str, x: t.transform[4], y: t.transform[5], w: t.width });
  return out;
}

async function drawing() {
  const PDF = require("../../server/shared/pdfDoc"), file = require.resolve("../../server/shared/pdfDoc"), { renderLettersPdf } = require("../../server/receipts/letterPdf");
  const org = { display: "Riverbend Literacy Circle", receipt_address: "12 Mill Street, Lexington, KY 40507" };
  const letter = n => ({ address: [n, "7 Fixture Row", "Lexington, KY 40508"], text: `Dear ${n},\n\nThank you for your gift of $100 — it's already at work. “We couldn’t do it without you.” Zoë & Siobhán say hello • €20 café.\n\nWith thanks,\nWren Hollister`, signer: "Wren Hollister" });
  // pdfkit stamps the moment on the file, so both are drawn at one moment.
  const Real = Date, at = +testNow();
  const draw = async (Doc, names) => { const was = require.cache[file].exports; require.cache[file].exports = Doc;
    global.Date = class extends Real { constructor(...a) { a.length ? super(...a) : super(at); } static now() { return at; } };
    try { return await renderLettersPdf(org, names.map(letter), { dateLine: "December 29, 2026", signature: null }); } finally { global.Date = Real; require.cache[file].exports = was; } };
  const west = ["Wren Marsh", "José Peña", "Siobhán Ó Briain", "O’Hara & Sons"];
  const now = await draw(PDF, west), alone = await draw(require("pdfkit"), west);
  ok("FIX-312 a letter with only Western names is the same file, to the byte, as before", now.length > 1000 && now.equals(alone), { now: now.length, alone: alone.length });

  const doc = new PDF(), said = t => doc._clean(t);
  ok("FIX-312 an emoji is left out and the rest prints; a no-break hyphen and a tab print plain", said("Wren 🌻 Marsh") === "Wren Marsh" && said("555\u2011010\u20110199") === "555-010-0199" && said("a\tb\r\nc") === "a    b\nc", [said("Wren 🌻 Marsh"), said("a\tb\r\nc")]);
  const odd = ["محمد علي", "דוד כהן", "สมชาย ใจดี", "अमित शर्मा", "🌻"];
  ok("FIX-312 it says which names it can't print, and prints none of them as question marks", odd.every(n => !PDF.canPrint(n) && !/\?/.test(said(n))) && [...NAMES, "김민수", "Ελένη Παππά", "Wren 🌻 Marsh", "", null].every(PDF.canPrint) && said("Dear محمد علي,") === `Dear ${PDF.NOT_PRINTED},`,
    { odd: odd.map(n => [n, PDF.canPrint(n), said(n)]), can: NAMES.filter(n => !PDF.canPrint(n)) });
  // the pieces of a line measure what they draw: the same words in one type and in two end at the same place, right-aligned or not
  doc.font("Helvetica").fontSize(12);
  const plain = doc.widthOfString("Dear Lukasz Zak, thank you"), mixed = doc.widthOfString("Dear Łukasz Żak, thank you");
  ok("FIX-312 a name in the second type takes the room it did, and leaves the first type set", Math.abs(plain - mixed) < 1.5 && doc._font.name === "Helvetica", { plain, mixed, font: doc._font.name });
}

async function printed({ tok, ORG, person, gift, download, pdfPages, docxText, day }) {
  await drawing();
  const year = Number(day.slice(0, 4)), ids = [], gids = [];
  for (const [i, n] of NAMES.entries()) { ids.push(await person(`d312_${i}`, n)); gids.push(await gift(tok, ids[i], { amount: 40 + i, date: day })); }
  await q(`UPDATE donors SET address='ul. Żółta 5' WHERE org_id=$1 AND id='d312_0'`, [ORG]);
  const get = async id => { const r = await fetch(`${BASE}/receipts/${id}/pdf`, { headers: { Authorization: "Bearer " + tok } }); return Buffer.from(await r.arrayBuffer()); };
  const read = async buf => (await pdfPages(buf)).map(p => p.text).join(" ");
  const receiptOf = async g => { await api("POST", `/gifts/${g}/receipt`, tok, { send: false }); const [r] = await q(`SELECT id FROM receipts WHERE gift_id=$1 AND voided_at IS NULL`, [g]); return r ? { id: r.id, text: await read(await get(r.id)) } : { text: "" }; };
  const statementOf = async d => { const r = await api("POST", `/donors/${d}/year-end-statement`, tok, { year }), [s] = await q(`SELECT id FROM receipts WHERE donor_id=$1 AND type='year_end' AND voided_at IS NULL`, [d]); return s ? { id: s.id, text: await read(await get(s.id)) } : { text: "", got: r }; };

  const R = [], S = [];
  for (let i = 0; i < NAMES.length; i++) { R.push(await receiptOf(gids[i])); S.push(await statementOf(ids[i])); }
  const wrong = list => NAMES.filter((n, i) => !has(list[i].text, n)).map(n => n.normalize("NFC"));
  ok("FIX-312 every name is on its receipt as it is spelled", !wrong(R).length && has(R[0].text, "ul. Żółta 5") && /\$40\.00/.test(R[0].text), { wrong: wrong(R), first: R[0].text.slice(0, 300) });
  ok("FIX-312 and on its year-end statement", !wrong(S).length, { wrong: wrong(S), got: S[0].got });
  const letters = await download("/acknowledgments/letters/pdf", tok, { giftIds: gids, templateId: "standard" }), pages = letters.status === 200 ? await pdfPages(letters.buf) : [];
  const onLetter = NAMES.filter(n => !pages.some(p => has(p.text, n)));
  ok("FIX-312 and on its letter, one page each", pages.length === NAMES.length && !onLetter.length && has(pages.map(p => p.text).join(" "), "ul. Żółta 5"), { status: letters.status, pages: pages.length, wrong: onLetter });

  // a long name stays on its own label (Avery 5160: three columns, 189 points wide, 198 apart)
  await person("d312_long", "Małgorzata Wiśniewska-Szczepańska of the Świętokrzyski Lantern Society"); const gLong = await gift(tok, "d312_long", { amount: 60, date: day });
  const labels = await download("/acknowledgments/labels/pdf", tok, { giftIds: [...gids, gLong] }), at = labels.status === 200 ? await items(labels.buf) : [];
  const text = at.map(t => t.str).join(" "), onLabel = NAMES.filter(n => !has(text, n)), over = t => t.x + t.w > 13.5 + Math.floor((t.x - 13) / 198) * 198 + 190;
  ok("FIX-312 and on its label, a long one inside its own", !onLabel.length && !at.some(over) && new Set(at.map(t => t.page)).size === 1 && has(text, "Małgorzata"), { wrong: onLabel, over: at.filter(over) });

  // a letter typed in Word with its no-break hyphen: kept in Word, plain in the PDF
  const d = require("docx"), nb = () => new d.NoBreakHyphen();
  const docx = await d.Packer.toBuffer(new d.Document({ sections: [{ children: [new d.Paragraph({ children: [new d.TextRun({ children: ["Dear {{first_name}}, call 555", nb(), "010", nb(), "0199. Ages 6", nb(), "18."] })] })] }] }));
  const up = (await api("POST", "/acknowledgments/templates/docx", tok, { file: docx.toString("base64") })).body || {};
  const seen = await download("/acknowledgments/templates/docx/preview", tok, { layout: up.layout, text: up.text, mapping: {}, candidates: up.candidates }), words = seen.status === 200 ? await read(seen.buf) : "";
  ok("FIX-312 a letter from Word keeps the hyphens in a phone number", /555\u2011010\u20110199/.test(up.text || "") && /555-010-0199/.test(words) && /Ages 6-18/.test(words), { text: up.text, words: words.slice(0, 200) });

  // ── a name it can't print yet ──
  const A = await person("d312_ar", "محمد علي"), H = await person("d312_he", "דוד כהן"); await q(`UPDATE donors SET email=NULL WHERE id=$1`, [H]);
  const gA = await gift(tok, A, { amount: 70, date: day }), gH = await gift(tok, H, { amount: 71, date: day });
  const mix = { giftIds: [gA, gids[0]], templateId: "standard" }, pv = (await api("POST", "/acknowledgments/letters/preview", tok, mix)).body || {}, two = await download("/acknowledgments/letters/pdf", tok, mix), twoText = two.status === 200 ? await read(two.buf) : "";
  ok("FIX-312 a name it can't print has no letter, and the list says who and why", (pv.skipped || []).length === 1 && pv.skipped[0].donorId === A && NAME_WHY.test(pv.skipped[0].why) && (await pdfPages(two.buf)).length === 1 && has(twoText, NAMES[0]) && two.headers.get("x-letters-skipped") === "1", { skipped: pv.skipped, status: two.status });
  const lab = await download("/acknowledgments/labels/pdf", tok, { giftIds: [gA, gids[0]] }), none = await api("POST", "/acknowledgments/labels/pdf", tok, { giftIds: [gA] }), left = decodeURIComponent(lab.headers.get("x-labels-left-out") || "");
  ok("FIX-312 nor a label, and the download says so", /^Left out 1: محمد علي \(Steward can't print the letters in this name yet\./.test(left) && lab.headers.get("x-labels") === "1" && none.status === 409 && /No labels were made\. Left out 1: محمد علي/.test(none.body.message), { left, none: none.body });
  await q(`INSERT INTO events (id,org_id,name,event_type,date) VALUES ('ev312',$1,'Lantern Supper','other',$2)`, [ORG, day]); await q(`UPDATE gifts SET event_id='ev312' WHERE id = ANY($1)`, [[gA, gids[0]]]);
  const choice = { eventId: "ev312", templateId: "standard" }, ep = (await api("POST", "/letters/giving/preview", tok, choice)).body || {}, wd = await download("/letters/giving/docx", tok, choice), wt = wd.status === 200 ? (await docxText(wd.buf)).text : "";
  ok("FIX-312 Word can print it, so the Word file has their letter, and the list says that", (ep.letters || []).length === 1 && NAME_WHY.test(((ep.skipped || [])[0] || {}).why) && /Their letter is in the Word file$/.test(ep.skipped[0].why) && has(wt, "محمد علي") && has(wt, NAMES[0]), { skipped: ep.skipped, word: wt.slice(0, 200) });
  await q(`UPDATE orgs SET receipt_custom_message='Dear {{donor_name}}, thank you.' WHERE id=$1`, [ORG]);
  const ra = await receiptOf(gA), rh = await receiptOf(gH);
  ok("FIX-312 their receipt is still made: the email address where the name goes, or where the name is", /d312_ar@letters1\.example\.org/.test(ra.text) && /Dear d312_ar@letters1/.test(ra.text) && /\$70\.00/.test(ra.text) && /Name on file with Riverbend Literacy Circle Inc/.test(rh.text) && /\$71\.00/.test(rh.text) && !/\?|can't be printed/.test(ra.text + rh.text), { ra: ra.text, rh: rh.text });
  const [kept] = await q(`SELECT snapshot ->> 'donorName' AS name FROM receipts WHERE id=$1`, [ra.id]);
  ok("FIX-312 and Steward still has the name itself", kept && kept.name === "محمد علي", kept);

  // a run of year-end statements leaves them out by name; one made by hand is made, and a later run leaves it standing
  // Two at one address, one of them in letters it can't print, on a statement staff made by hand; then a third gave.
  // Property described in such letters is as good as undescribed: no receipt, and no statement, until it is.
  await q(`INSERT INTO households (id,org_id,name,primary_donor_id) VALUES ('h312',$1,'The Marsh Household','d312_hw')`, [ORG]);
  const mate = async (id, name, amount) => { await person(id, name); await q(`UPDATE donors SET household_id='h312' WHERE id=$1`, [id]); return gift(tok, id, { amount, date: day }); };
  await mate("d312_hm", "دینا علی", 100); await mate("d312_hw", "Wren Hollow", 200);
  const both = await api("POST", "/households/h312/year-end-statement", tok, { year }); await mate("d312_hz", "Zadie Hollow", 30);
  const T = await person("d312_table", "Tobin Vale"), gT = await gift(tok, T, { amount: 50, date: day, type: "in_kind", property_description: "שולחן עץ" });
  const noTable = await api("POST", `/gifts/${gT}/receipt`, tok, { send: false }), noYear = await api("POST", `/donors/${T}/year-end-statement`, tok, { year });
  ok("FIX-312 property described in letters it can't print gets no receipt and no statement, and says why", noTable.status === 409 && /can't print the letters in this gift's description/.test(noTable.body.message) && noYear.status >= 400 && /described in letters Steward can't print yet/.test(noYear.body.sentence || noYear.body.error || "") && !(await q(`SELECT 1 FROM receipts WHERE donor_id=$1`, [T])).length, { a: noTable.body, b: noYear.body });

  const hand = await statementOf(A), start = await api("POST", "/receipts/year-end-run", tok, { year });
  let run = {}; for (let i = 0; i < 240; i++) { run = (await api("GET", `/receipts/year-end/runs/${(start.body || {}).runId}`, tok)).body || {}; if (run.run && !["waiting", "running"].includes(run.run.status)) break; await new Promise(z => setTimeout(z, 250)); }
  const out = Object.fromEntries((run.leftOut || []).map(x => [x.donorId, x])), [still] = await q(`SELECT voided_at FROM receipts WHERE id=$1`, [hand.id || ""]), [made] = await q(`SELECT count(*)::int AS n FROM receipts WHERE donor_id=$1 AND type='year_end'`, [H]);
  ok("FIX-312 a run of statements leaves them out, by name and with why, and the books still foot", start.status === 202 && run.run && run.run.status === "done" && [A, H].every(id => out[id] && RUN_WHY.test(out[id].why)) && out[A].cents === 7000 && made.n === 0 && !!run.books && run.books.unexplainedCents === 0 && (run.books.lines.find(l => l.key === "no_letters") || {}).cents === 14100,
    { start: start.body, status: run.run, left: run.leftOut, books: run.books && run.books.lines.map(l => [l.key, l.cents]) });
  ok("FIX-312 one made by hand prints the email address, and the run leaves it standing", /d312_ar@letters1/.test(hand.text) && still && still.voided_at === null, { hand: hand.text.slice(0, 300), still });

  const papers = await q(`SELECT id, type, donor_id, snapshot::jsonb -> 'memberIds' AS ids FROM receipts WHERE org_id=$1 AND type IN ('year_end','household_year_end') AND voided_at IS NULL`, [ORG]);
  const onOf = id => papers.filter(r => (r.ids || [r.donor_id]).includes(id)), house = papers.find(r => r.type === "household_year_end" && r.donor_id === "d312_hw");
  ok("FIX-312 a run leaves a household's statement standing when it can't print somebody on it: everyone is on one, nobody on two", both.status < 300 && !!house && ["d312_hm", "d312_hw", "d312_hz"].every(id => onOf(id).length === 1) && onOf("d312_hm")[0].id === house.id && onOf("d312_hw")[0].id === house.id
    && ["d312_hm", "d312_hw"].every(id => out[id] && /^Already on their household's statement/.test(out[id].why)) && !out.d312_hz, { both: both.body, on: ["d312_hm", "d312_hw", "d312_hz"].map(id => onOf(id).map(r => r.type)), out: [out.d312_hm, out.d312_hw] });
  ok("FIX-312 and the run says who waits for a description", out[T] && /described in letters/.test(out[T].why), out[T]);
  // two of the run's own papers, whose person's name or address then changes to letters it can't print
  await q(`UPDATE donors SET name='سارا علی' WHERE id='d312_5'`); await q(`UPDATE donors SET address='רחוב הרצל 5' WHERE id='d312_7'`);
  const later = (await api("GET", `/receipts/year-end/runs/${(start.body || {}).runId}`, tok)).body || {}, row = id => (later.rows || []).find(r => r.donorId === id) || {}, led = ((await api("GET", `/receipts/year-end/runs?year=${year}`, tok)).body || {}).ledger || {};
  ok("FIX-312 the run's page never calls them deceased: it says it's their letters, and what to do", ["d312_5", "d312_7"].every(id => /letters Steward can't print yet/.test(row(id).why) && /Make theirs again from their profile/.test(row(id).why)) && !/deceased/.test(JSON.stringify([row("d312_5"), row("d312_7")])) && later.books && later.books.unexplainedCents === 0
    && led.foots === true && (led.lines || []).some(l => l.key === "letters" && /can't print yet/.test(l.sentence)), { rows: [row("d312_5"), row("d312_7")], ledger: led.lines });
  await q(`UPDATE donors SET name=$1 WHERE id='d312_5'`, [NAMES[5]]);

  // what the organization itself typed: left off, and Settings says so
  await q(`UPDATE orgs SET receipt_custom_message='תודה רבה {{donor_name}}, thank you.' WHERE id=$1`, [ORG]);
  const gW = await gift(tok, "d312_7", { amount: 15, date: day }), plain = await receiptOf(gW), me = (await api("GET", "/org", tok)).body || {};
  ok("FIX-312 a message of the organization's it can't print is left off, and Settings says so", /\$15\.00/.test(plain.text) && !/can't be printed|thank you/.test(plain.text) && (me.paperNotes || []).length === 1 && /your custom message yet, so receipts and statements leave it off/.test(me.paperNotes[0]), { text: plain.text, notes: me.paperNotes });

  // the count for after the Ship: an old paper with a name its type couldn't hold is listed, a new one isn't, and no name is shown
  await q(`UPDATE receipts SET pdf_data=$1 WHERE id=$2`, [Buffer.from("%PDF-1.3 /BaseFont /Helvetica").toString("base64"), R[0].id]);
  const list = execFileSync("node", ["scripts/ops/fix312-misspelled-papers-readonly.js", "--org", ORG, "--before", new Date(+testNow() + 3600e3).toISOString()], { cwd: require("path").join(__dirname, "..", ".."), encoding: "utf8" });
  const [num] = await q(`SELECT receipt_number AS n FROM receipts WHERE id=$1`, [R[0].id]), [num2] = await q(`SELECT receipt_number AS n FROM receipts WHERE id=$1`, [R[1].id]);
  ok("FIX-312 the read-only list names the old paper by number, not the new ones, and no person", list.includes(num.n) && !list.includes(num2.n) && !/ukasz|Żak/.test(list), list);
}

module.exports = { printed };
