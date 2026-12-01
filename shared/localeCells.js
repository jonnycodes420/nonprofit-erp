// shared/localeCells.js · IMPORT-14 item 3. A FILE A EUROPEAN EXCEL WRITES.
//
// Jarvis's round 2 file: UTF-16LE with a BOM, semicolons, amounts written
// 1.234,56 and dates written 15.03.2026. It was read as "a list of people with
// no gifts": the bytes decoded as UTF-8 (every header a run of NULs), and once
// decoded, no amount cell looked like money to a reader that only knew
// 1,234.56, so mapping Montant to Amount was refused by the cells and reverted
// with nothing on screen.
//
// Two jobs, both pure:
//   · decodeUtf16(bytes): a UTF-16 file (by its BOM, or by the NULs every
//     other byte when it has none) decoded as UTF-16, never as UTF-8.
//   · unreadableText(text): a file whose characters didn't read (NULs, the
//     replacement character, control characters) is refused in one sentence,
//     never read as people with garbled headers.
//   · localiseGrid(grid, answers): a column whose amounts only make sense as
//     1.234,56 is read that way, each cell rewritten to the plain amount the
//     one money grammar reads ("1234.56", with " EUR" kept when the cell or
//     the file named the currency). A column that holds both 1.234,56 and
//     1,234.56 is asked once for the file (answers.numberFormat: "eu" | "us").
//     A cell that reads one way only is never asked about.
// Dates written 15.03.2026 are read by normalizeDate itself (day first: no
// country writes the month first with dots).

export const UNREADABLE_SENTENCE = "This file's characters didn't read. Save it from Excel as CSV UTF-8 and try again.";

// UTF-16 by its BOM, or with no BOM when the NULs fall on every other byte
// (a plain-text file has none). Returns { text, encoding } or null.
export function decodeUtf16(bytes) {
  const buf = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  if (buf.length < 2) return null;
  let le = null, start = 0;
  if (buf[0] === 0xFF && buf[1] === 0xFE) { le = true; start = 2; }
  else if (buf[0] === 0xFE && buf[1] === 0xFF) { le = false; start = 2; }
  else {
    const n = Math.min(buf.length - (buf.length % 2), 4000);
    let even = 0, odd = 0;
    for (let i = 0; i < n; i += 2) { if (buf[i] === 0) even++; if (buf[i + 1] === 0) odd++; }
    const half = n / 2;
    if (half >= 8 && odd / half > 0.4 && even / half < 0.05) le = true;
    else if (half >= 8 && even / half > 0.4 && odd / half < 0.05) le = false;
    else return null;
  }
  const text = new TextDecoder(le ? "utf-16le" : "utf-16be").decode(buf.subarray(start));
  return { text, encoding: le ? "utf-16le" : "utf-16be" };
}

// Text whose characters didn't read: NULs, U+FFFD, or C0 control characters
// (other than tab, newline and return) in more than 1% of the first 20,000.
export function unreadableText(text) {
  const t = String(text || "").slice(0, 20000);
  if (!t) return null;
  let bad = 0;
  for (let i = 0; i < t.length; i++) {
    const c = t.charCodeAt(i);
    if (c === 0 || c === 0xFFFD || (c < 32 && c !== 9 && c !== 10 && c !== 13)) bad++;
  }
  return bad / t.length > 0.01 ? UNREADABLE_SENTENCE : null;
}

// ── number format ─────────────────────────────────────────────────────────
const CUR_RE = /^(?:(€|eur)\s*)?(.*?)(?:\s*(€|eur))?$/i;
const EU_ONLY = [/^\d{1,3}(\.\d{3})+,\d{1,2}$/, /^\d+,\d{1,2}$/, /^\d{1,3}(\.\d{3})+$/, /^\d{1,3}([   ]\d{3})+(,\d{1,2})?$/];
const US_ONLY = [/^\d{1,3}(,\d{3})+\.\d{1,2}$/, /^\d+\.\d{1,2}$/, /^\d{1,3}(,\d{3})+$/];
const PLAIN = /^\d+$/;
const s = v => (v == null ? "" : String(v)).trim();

// One cell: { kind: "eu" | "us" | "plain" | null, body, sign, currency }
function moneyShape(v) {
  let t = s(v);
  if (!t) return null;
  let sign = "";
  if (/^-/.test(t)) { sign = "-"; t = t.slice(1).trim(); }
  const m = t.match(CUR_RE);
  const currency = m && (m[1] || m[3]) ? "EUR" : null;
  let body = m ? m[2].trim() : t;
  if (!sign && /^-/.test(body)) { sign = "-"; body = body.slice(1).trim(); }
  if (PLAIN.test(body)) return { kind: "plain", body, sign, currency };
  if (EU_ONLY.some(re => re.test(body))) return { kind: "eu", body, sign, currency };
  if (US_ONLY.some(re => re.test(body))) return { kind: "us", body, sign, currency };
  return null;
}
const euValue = body => body.replace(/[.   ]/g, "").replace(",", ".");

// grid -> { grid, questions, notes }. Only a column that is money (most of its
// filled cells money-shaped) and has a cell that reads only the European way
// is touched; a column with no such cell is left exactly as the file wrote it.
export function localiseGrid(grid = [], answers = {}, sheet = "Sheet1") {
  const width = grid.reduce((w, r) => Math.max(w, (r || []).length), 0);
  const out = grid.map(r => (Array.isArray(r) ? [...r] : r));
  const questions = [], notes = [];
  const mixed = [];
  for (let c = 0; c < width; c++) {
    const cells = [];
    for (let r = 0; r < grid.length; r++) { const v = grid[r] && grid[r][c]; if (typeof v === "string" && s(v)) cells.push({ r, shape: moneyShape(v) }); }
    if (cells.length < 2) continue;
    const shaped = cells.filter(x => x.shape);
    // MONEY-1: a column is money when most of its cells are, or when every cell with a digit in it is: "TBD",
    // "n/a" or "abc" beside European amounts don't make the column any less European (the one reader
    // reads 1.234,56 only once this has said so).
    const digits = cells.filter(x => /\d/.test(s(grid[x.r][c]))).length;
    if (shaped.length < Math.max(1, (cells.length - 1) * 0.8) && !(shaped.length >= 2 && shaped.length >= digits * 0.8)) continue;   // the header row may be the one that isn't
    const eu = shaped.filter(x => x.shape.kind === "eu"), us = shaped.filter(x => x.shape.kind === "us");
    if (!eu.length) continue;
    let asEu = !us.length;
    if (us.length) {
      const header = s(grid.find(r => r && s(r[c]) && !moneyShape(r[c]))?.[c]) || `Column ${c + 1}`;
      mixed.push({ c, header, eu: eu.slice(0, 2).map(x => s(grid[x.r][c])), us: us.slice(0, 2).map(x => s(grid[x.r][c])), count: eu.length + us.length });
      if (answers.numberFormat !== "eu") continue;
      asEu = true;
    }
    if (!asEu) continue;
    const fileCurrency = shaped.some(x => x.shape.currency) ? "EUR" : null;
    for (const x of shaped) {
      const { body, sign, currency } = x.shape;
      // a cell that reads one way only reads that way: 1,234.56 beside 1.234,56 is still 1234.56
      const plain = x.shape.kind === "plain" ? body : x.shape.kind === "us" ? body.replace(/,/g, "") : euValue(body);
      out[x.r][c] = `${sign}${plain}${currency || fileCurrency ? " EUR" : ""}`;
    }
    notes.push({ sheet, column: c, count: shaped.length, text: `${shaped.length.toLocaleString("en-US")} amounts were written 1.234,56 and read that way.` });
  }
  if (mixed.length) {
    const m = mixed[0];
    questions.push({ id: "numberFormat", kind: "numberFormat", optional: answers.numberFormat === "eu" || answers.numberFormat === "us", count: mixed.reduce((a, x) => a + x.count, 0),
      text: `Some amounts in "${m.header}" read as 1.234,56 ("${m.eu.join('", "')}") and some as 1,234.56 ("${m.us.join('", "')}"). Which way does your file write money?`,
      rows: mixed.map(x => ({ sheet, header: x.header, eu: x.eu, us: x.us })),
      hint: "With 1.234,56, every amount is read as it is written. With 1,234.56, the 1.234,56 amounts are not read as money and are listed.",
      options: [{ key: "eu", label: "1.234,56 (a comma before the cents)" }, { key: "us", label: "1,234.56 (a point before the cents)" }],
      answer: answers.numberFormat || null });
  }
  return { grid: out, questions, notes };
}

// A non-dollar currency named in an amount cell or a currency column, for the
// gift's note ("Currency in your file: EUR"). Null for dollars or nothing.
export function currencyWord(v) {
  const t = s(v).toUpperCase();
  if (!t) return null;
  const m = t.match(/\b(EUR|GBP|CAD|AUD|NZD|CHF|MXN|JPY|SEK|NOK|DKK|PLN|CZK)\b/) || (t.includes("€") ? ["", "EUR"] : t.includes("£") ? ["", "GBP"] : null);
  return m ? m[1] : null;
}

// The headers a French, German, Spanish, Italian or Dutch export writes, for
// the one header index (whole headers only, the imports rule).
export const EUROPEAN_HEADER_ROLES = [
  ["first", ["prénom", "prenom", "vorname", "nombre", "voornaam"]],
  ["last", ["nom de famille", "nachname", "familienname", "apellido", "apellidos", "cognome", "achternaam"]],
  ["name", ["nom", "nom complet", "donateur", "spender", "nombre completo", "donante", "nome", "naam"]],
  ["email", ["courriel", "adresse e-mail", "adresse email", "correo", "correo electrónico"]],
  ["phone", ["téléphone", "telephone", "telefon", "teléfono", "telefono"]],
  ["address", ["adresse", "rue", "straße", "strasse", "dirección", "direccion", "indirizzo", "adres"]],
  ["city", ["ville", "stadt", "ciudad", "città", "citta", "plaats"]],
  ["zip", ["code postal", "plz", "postleitzahl", "código postal", "codigo postal"]],
  ["country", ["pays", "país", "pais", "paese"]],
  ["amount", ["montant", "montant du don", "betrag", "spendenbetrag", "importe", "importo", "bedrag", "don", "spende"]],
  ["date", ["date du don", "datum", "spendendatum", "fecha", "data", "date de don"]],
  ["method", ["mode de paiement", "moyen de paiement", "zahlungsart", "forma de pago", "betaalwijze"]],
  ["fund", ["fonds", "affectation", "zweck", "fondo"]],
  ["campaign", ["campagne", "kampagne", "campaña", "campagna", "campagne de don"]],
  ["note", ["commentaire", "commentaires", "remarque", "bemerkung", "notiz", "nota", "notas", "opmerking"]],
];
// A currency column ("Devise", "Währung") is the gift's, kept on its note.
export const CURRENCY_HEADER_RE = /^(currency|devise|monnaie|währung|wahrung|moneda|divisa|valuta)$/i;
