// server/imports/footing.js · MONEY-4 (W-1109-Finance-15, W-1109-Atlas-13X). AN IMPORT FOOTS IN ROWS AND DOLLARS.
//
// A 1,000-row import read "690 written + 310 set aside", which balances on
// rows, but $186,275 imported against the file's $268,425 with no dollar
// footing anywhere. And the Imports list flagged test-donors.csv "Does not
// reconcile" while its receipt's own line said ✓: the list read the stored
// columns, the receipt read the sheet ledger, two computations.
//
// One footing now, read by both: the receipt's line and the list's flag are
// this function's `balanced`, so they can never disagree.
//   rows:    file = written (gifts + pledges) + set aside + errored
//   dollars: file = imported + set aside + errored, the set-aside dollars by
//            reason: "File $268,425 = imported $186,275 + set aside $82,150
//            (future-dated $19,225; matches deleted people $62,925)"
//   and the stored columns against the summary's own copy of them.
//   A file with no gifts in it (notes and history, volunteers) foots in what it brings: noGiftRows below.
// Pure: a stored imports row and its summary in, the footing out.
"use strict";
const money = require("../money/cents");

// The words for why a row was set aside, short, in the receipt's order.
const REASONS = [
  // IMPORT-11: a row over the cap, an exact copy, a gift far outside the pattern
  ["cap", "over $100,000,000", /most one gift can be/i],
  ["copy", "exact copies", /exact copy/i],
  ["outlier", "far above the pattern", /far above/i],
  ["future", "future-dated", /after today|future/i],
  ["deleted", "matches deleted people", /someone you deleted/i],
  // IMPORT-13: a gift ID twice, a gift changed since the last import, an unreadable date, a refund with no gift, a total line, an email alone
  ["repeatId", "a gift ID already in the file", /gift ID .+ is already on/i],
  ["changed", "changed since your last import", /changed since your last import/i],
  ["unreadable", "dates Steward couldn't read", /couldn't read/i],
  ["refundNoGift", "refunds with no gift to match", /refund with no gift to match/i],
  ["total", "total lines", /a total line/i],
  ["emailOnly", "only an email", /only an email/i],
  ["emailLeft", "an email and no name", /an email and no name/i],   // FIX-212
  ["same", "asked about as the same gift", /looks like the same|already asked about/i],   // CONNECT-5
  ["here", "already here", /already here|duplicate|same gift listed twice/i],
  ["refund", "refunds and money paid out", /refund|reversal|paid out/i],
  ["zero", "$0 or no amount", /\$0|no amount|not a number|zero/i],
  ["noname", "no name or email", /no name|no email|no organization/i],
  ["unpaidMatch", "matches the company hasn't paid", /company hasn.t paid/i],   // FIX-268
  ["client", "marked as a client", /client/i],
  ["left", "left out by you", /left it out/i],
];
const reasonKey = text => (REASONS.find(([, , re]) => re.test(String(text || ""))) || ["other"])[0];
const LABEL = Object.fromEntries([...REASONS.map(([k, l]) => [k, l]), ["other", "other reasons"]]);

// The set-aside dollars by reason, in cents: the summary's own tally when it
// has one (written by the import, every row), else its list of set-aside rows.
function asideByReason(s) {
  if (s.asideByReason && typeof s.asideByReason === "object") return { ...s.asideByReason };
  const by = {};
  for (const a of Array.isArray(s.aside) ? s.aside : []) { const k = reasonKey(a.reason); by[k] = (by[k] || 0) + (Number(a.cents) || 0); }
  const dupC = Math.round((Number(s.duplicateDollars) || 0) * 100);
  if (dupC) by.here = (by.here || 0) + dupC;
  return by;
}

const usd = c => money.formatCents(c).replace(/\.00$/, "");

// FIX-138: a file of notes or of volunteers has no gifts, and the footing counted only gifts, so every one of them that worked said
// "Rows do not reconcile: 1 in the file, 0 gifts created". Each foots in its own rows, and still says so when something wasn't saved.
//   notes:      rows in the file = history lines + open tasks + set aside
//   volunteers: the people and shifts read in the file = the ones saved or already here
// -> { saved, aside, balanced, sentence, finding }, or null for a file that has gifts.
function noGiftRows(row, s) {
  const n = v => Number(v) || 0, some = (k, one, many) => `${k.toLocaleString("en-US")} ${k === 1 ? one : many}`;
  const file = n(row.rows_in), c = s.counts && typeof s.counts === "object" ? s.counts : {};
  if (row.shape === "history") {
    const w = s.written || {}, lines = n(w.interactions), tasks = n(w.tasks), saved = lines + tasks;
    let aside = s.asideRows != null ? n(s.asideRows) : n(row.rows_set_aside);
    if (s.asideRows == null && c.rows != null) {
      // Before FIX-138 the set-aside count wasn't kept right: a row that both couldn't be read and matched nobody was counted twice, and a
      // person she chose to add was taken off twice. The plan's own counts say the fewest and the most it can be.
      const nobody = n(c.ambiguous) + n(c.unmatched), refused = n(c.refused);
      aside = Math.max(Math.max(refused, nobody), Math.min(file - saved, refused + nobody));
    }
    const parts = [some(lines, "history line", "history lines"), tasks && some(tasks, "open task", "open tasks"), `${aside.toLocaleString("en-US")} set aside`].filter(Boolean).join(" + ");
    const balanced = file === saved + aside;
    return { saved, aside, balanced, sentence: `${some(file, "row", "rows")} in the file = ${parts} ${balanced ? "✓" : "✗"}`,
      finding: `Rows do not reconcile: ${file.toLocaleString("en-US")} in the file, and ${parts} = ${(saved + aside).toLocaleString("en-US")}.` };
  }
  if (row.shape === "volunteers" && s.result) {
    const r = s.result, people = n(r.peopleCreated) + n(r.peopleMatched), shifts = n(r.shifts) + n(r.shiftsAlreadyThere), left = n(row.rows_errored);
    const said = (p, h) => `${some(p, "person", "people")} and ${some(h, "shift", "shifts")}`, balanced = people === n(c.people) && shifts === n(c.shifts);
    return { saved: Math.max(0, file - left), aside: 0, balanced, sentence: `${some(file, "row", "rows")} in the file gave ${said(people, shifts)}${left ? `, and ${some(left, "entry was", "entries were")} left out` : ""} ${balanced ? "✓" : "✗"}`,
      finding: `Not everything in the file was saved: it has ${said(n(c.people), n(c.shifts))}, and ${said(people, shifts)} were saved.` };
  }
  return null;
}

function importFooting(row, summary) {
  const n = v => Number(v) || 0;
  // IMPORT-11: stored figures read exactly; toCents refused a $1,000,000,000 file and the receipt read "File $0"
  const c = v => money.storedCentsOr0(v);
  const s = summary && typeof summary === "object" ? summary : {};
  const sc = s.counts && typeof s.counts === "object" && row.shape === "sheet" ? s.counts : {};
  // Rows (FIX-52: a pledge is a row the file brought in, as much as a gift is).
  const rowsIn = n(row.rows_in), created = n(row.gifts_created), pledges = n(s.pledgesCreated ?? sc.pledgesCreated),
        aside = n(row.rows_set_aside), errored = n(row.rows_errored);
  const rows = { file: rowsIn, written: created + pledges, gifts: created, pledges, aside, errored, balanced: rowsIn === created + pledges + aside + errored };
  // TYPES-1: a spreadsheet import stores the one receipt (shared/importReceipt.js): every row typed once, people-only
  // rows and soft credits included, so its rows are the receipt's and the line is the receipt's sentence
  const rc = s.receipt && typeof s.receipt === "object" && s.receipt.parts ? s.receipt : null;
  if (rc) Object.assign(rows, { written: rc.written, pledges: rc.parts.pledge, softCredits: rc.parts.soft_credit, peopleOnly: rc.parts.person,
    balanced: rc.balanced && rowsIn === rc.file && aside === rc.parts.aside + rc.parts.already && errored === 0 });
  const other = noGiftRows(row, s);
  if (other) Object.assign(rows, { written: other.saved, aside: other.aside, balanced: other.balanced, finding: other.finding });
  // Dollars.
  const inC = c(row.dollars_in), madeC = c(row.dollars_created),
        pledgeC = s.pledgeDollarsCreated != null ? c(s.pledgeDollarsCreated) : sc.pledgeCents != null ? n(sc.pledgeCents) : 0,
        asideC = c(s.dollarsSetAside), errC = c(s.dollarsErrored);
  const importedC = madeC + pledgeC;
  const by = asideByReason(s);
  // IMPORT-13: a negative part (a refund with no gift) is said too, so the parts add to the whole
  const parts = Object.entries(by).filter(([, v]) => v !== 0);
  const named = parts.reduce((t, [, v]) => t + v, 0);
  if (asideC !== named) parts.push(["other", asideC - named]);   // what the tally does not name is still said
  const order = k => { const i = REASONS.findIndex(([x]) => x === k); return i < 0 ? 99 : i; };
  parts.sort((a, b) => order(a[0]) - order(b[0]));
  // TRUTH-6: of what was imported, the part stored as scheduled (dated after the
  // day it ran), said on its own: "imported $250,700 + scheduled $17,725".
  const schedC = Math.max(0, Math.min(n(s.scheduledCents), importedC));   // FIX-112: a file that only adds a refund imports less than nothing, and schedules nothing
  const dollars = { fileCents: inC, importedCents: importedC, giftCents: madeC, pledgeCents: pledgeC, asideCents: asideC, erroredCents: errC,
    scheduledCents: schedC, importedNowCents: importedC - schedC,
    asideBy: parts.map(([k, v]) => ({ key: k, label: LABEL[k] || k, cents: v })), balanced: inC === importedC + asideC + errC };
  // FIX-61: the part of it that is money, the check page's "Your file" (server/onboard/verify.js): not a pledge still
  // to come, not a split gift's total row. Said on the receipt too, so the two figures are never two answers.
  const V = require("../onboard/verify"), gaps = (s.verifyFile && s.verifyFile.gaps) || [], notMoneyC = V.notMoneyCents(gaps);
  Object.assign(dollars, { notMoneyCents: notMoneyC, moneyFileCents: inC - notMoneyC,
    moneySentence: notMoneyC ? `Money in the file ${usd(inC - notMoneyC)}: the ${usd(inC)} less ${V.notMoneyOf(gaps).map(g => `${usd(g.cents)} ${g.words}`).join(" and ")}` : null });
  // The stored columns against the summary's own copy of the same figures.
  const stored = [];
  for (const [k, v] of [["rowsIn", rowsIn], ["giftsCreated", created], ["donorsCreated", n(row.donors_created)], ["rowsSetAside", aside], ["rowsErrored", errored]]) {
    if (s[k] != null && Number(s[k]) !== v) stored.push(`Stored ${k} is ${v} but the receipt shows ${Number(s[k])}.`);
  }
  if (s.dollarsIn != null && c(s.dollarsIn) !== inC) stored.push(`Stored dollars in is ${money.formatCents(inC)} but the receipt shows ${money.formatCents(c(s.dollarsIn))}.`);
  if (s.dollarsCreated != null && c(s.dollarsCreated) !== madeC) stored.push(`Stored dollars created is ${money.formatCents(madeC)} but the receipt shows ${money.formatCents(c(s.dollarsCreated))}.`);
  const balanced = rows.balanced && dollars.balanced && stored.length === 0;
  const mark = balanced ? "✓" : "✗";
  // IMPORT-13: the rows already here are their own part, the same list the headline counts ("4 set aside" against 5 was the two disagreeing)
  const already = other ? 0 : Math.min(aside, n(s.headline && s.headline.already != null ? s.headline.already : sc.duplicates));
  rows.already = already; rows.setAside = rows.aside - already;
  const nr = (k, one, many) => `${k.toLocaleString("en-US")} ${k === 1 ? one : many}`;
  const peopleOnly = row.shape === "sheet" && !created && !pledges && !already && n(s.personRowsInFile) > 0 && !dollars.asideBy.length;
  const rowsSentence = other ? other.sentence : rc && !peopleOnly ? rc.sentence.replace(/[✓✗]$/, rows.balanced ? "✓" : "✗") : peopleOnly
    ? `${nr(n(s.personRowsInFile) + aside, "row", "rows")} in the file = ${nr(n(sc.donorsCreated ?? row.donors_created), "person created", "people created")}${n(s.peopleMatched) ? ` + ${n(s.peopleMatched).toLocaleString("en-US")} already here` : ""} + ${aside.toLocaleString("en-US")} set aside ${rows.balanced ? "✓" : "✗"}`
    : `${nr(rowsIn, "row", "rows")} in the file = ${(created + pledges).toLocaleString("en-US")} written`
    + `${already ? ` + ${already.toLocaleString("en-US")} already here` : ""} + ${(aside - already).toLocaleString("en-US")} set aside${errored ? ` + ${errored.toLocaleString("en-US")} errored` : ""} ${rows.balanced ? "✓" : "✗"}`;
  const dollarsSentence = other && !inC && !importedC ? null : `File ${usd(inC)} = imported ${usd(importedC - schedC)}${schedC ? ` + scheduled ${usd(schedC)}` : ""} + set aside ${usd(asideC)}`
    + (dollars.asideBy.length ? ` (${dollars.asideBy.map(p => `${p.label} ${usd(p.cents)}`).join("; ")})` : "")
    + (errC ? ` + errored ${usd(errC)}` : "") + ` ${dollars.balanced ? "✓" : "✗"}`;
  // HONOR-1: the file's own column total, and what the receipt did not count ("File total $4,310 · total row $2,155 not counted")
  const fileTotal = s.fileTotal && typeof s.fileTotal === "object" ? s.fileTotal : null;
  return { rows, dollars, stored, balanced, mark, rowsSentence, dollarsSentence, fileTotal, fileTotalSentence: fileTotal ? fileTotal.sentence : null };
}

// The findings the receipt lists, from the same footing (so none = reconciled).
function footingFindings(f) {
  const out = [];
  const r = f.rows, d = f.dollars;
  if (!r.balanced) out.push(r.finding || `Rows do not reconcile: ${r.file} in the file, ${r.gifts} gifts${r.pledges ? ` + ${r.pledges} pledges` : ""} created + ${r.aside} set aside + ${r.errored} errored = ${r.gifts + r.pledges + r.aside + r.errored}.`);
  if (!d.balanced) out.push(`Dollars do not reconcile: ${money.formatCents(d.fileCents)} in the file, ${money.formatCents(d.giftCents)} in gifts${d.pledgeCents ? ` + ${money.formatCents(d.pledgeCents)} in pledges` : ""} created + ${money.formatCents(d.asideCents)} set aside + ${money.formatCents(d.erroredCents)} errored = ${money.formatCents(d.importedCents + d.asideCents + d.erroredCents)}.`);
  return out.concat(f.stored);
}

module.exports = { importFooting, footingFindings, reasonKey, asideByReason };
