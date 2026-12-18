// shared/numbers/exportFooting.js · HONEST-7 item 3. EVERY EXPORT FOOTS TO THE SCREEN IT CAME FROM.
//
// Fleet (4 to 5 Dec, verbatim): "205 positive rows against Finance's 204 November gifts, and 3 negative refund
// rows against the Exports page's claim of 4"; "Donors export: 77 rows against 75 people on the Donors tab";
// "donors.csv 137 rows against Everyone 135"; "gifts.csv 291 against ... 287 posted"; "The audit log claims
// the donors export had 81 rows; the banner said 77 and the file has 77."
//
// A file is rows; a screen counts gifts or people. Neither is wrong, but a file that holds more rows than the
// screen it came from says which rows and why, in one sentence worked out from the file's own rows. Pure: no
// database and no clock, so a route, the month close, the zip's README and a test read the same words.
//
//   giftFileFooting(rows)    the gift-detail file (one row per gift, a split gift one row per fund line):
//                            rows → gifts counted by Finance's rule (giftCount.COUNTED, the row's `counted`),
//                            refund rows (below zero), gifts refunded in full, $0 rows, and split lines
//   donorFileFooting(rows)   a people file: rows, and the people who appear more than once (records that share
//                            an email; the Donors tab counts each record, This week's five counts the person)
//   csvRecordCount(text)     the records of a CSV body, less its header: a line break inside a quoted cell (a
//                            mailing address, a note) is part of its record, never a row of its own
"use strict";

const n = (k, one, many) => `${Number(k).toLocaleString("en-US")} ${k === 1 ? one : many}`;
const listWords = xs => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

// rows: [{ giftId, cents, counted }] as the bookkeeper's file holds them.
function giftFileFooting(rows) {
  const list = rows || [];
  const byGift = new Map();
  let noId = 0;
  for (const r of list) {
    if (!r) continue;
    const id = r.giftId || `__row${noId++}`;
    const g = byGift.get(id) || { cents: 0, counted: !!r.counted, lines: 0 };
    g.cents += Number(r.cents) || 0; g.lines += 1;
    byGift.set(id, g);
  }
  let gifts = 0, refunds = 0, refundedInFull = 0, zero = 0, splitLines = 0;
  for (const g of byGift.values()) {
    splitLines += g.lines - 1;
    if (g.counted) gifts++;
    else if (g.cents < 0) refunds++;
    else if (g.cents === 0) zero++;
    else refundedInFull++;
  }
  const total = list.filter(Boolean).length;
  const parts = [
    refunds && n(refunds, "refund (a row below zero)", "refunds (rows below zero)"),
    refundedInFull && n(refundedInFull, "gift refunded in full, kept beside its refund", "gifts refunded in full, kept beside their refunds"),
    zero && n(zero, "$0 row", "$0 rows"),
    splitLines && n(splitLines, "more line for a gift split across funds", "more lines for gifts split across funds"),
  ].filter(Boolean);
  const other = total - gifts;
  const sentence = `${n(total, "row", "rows")}: ${n(gifts, "gift", "gifts")}, as Finance counts them`
    + (parts.length ? `; the other ${other.toLocaleString("en-US")} ${other === 1 ? "is" : "are"} ${listWords(parts)}` : "") + ".";
  return { rows: total, gifts, refunds, refundedInFull, zero, splitLines, sentence };
}

// rows: the people the file holds ({ id, email }). A person on several records is one person said once.
function donorFileFooting(rows, { broughtIn = 0 } = {}) {
  const list = (rows || []).filter(Boolean);
  const byEmail = new Map();
  for (const r of list) {
    const e = String(r.email || "").trim().toLowerCase();
    if (!e) continue;
    byEmail.set(e, (byEmail.get(e) || 0) + 1);
  }
  let repeatedPeople = 0, repeatedRows = 0;
  for (const c of byEmail.values()) if (c > 1) { repeatedPeople++; repeatedRows += c; }
  const parts = [
    repeatedPeople && `${n(repeatedPeople, "person appears", "people appear")} more than once (${n(repeatedRows, "record shares", "records share")} an email; each record is its own row, as the Donors tab counts them)`,
    broughtIn && `${n(broughtIn, "household member", "household members")} came in with their household`,
  ].filter(Boolean);
  const sentence = `${n(list.length, "row", "rows")}${parts.length ? `: ${listWords(parts)}` : ""}.`;
  return { rows: list.length, repeatedPeople, repeatedRows, broughtIn, sentence };
}

// The records of a CSV body, less the header. Quotes are read as RFC 4180 has them ("" is a quote inside one).
function csvRecordCount(text) {
  const s = String(text == null ? "" : text);
  let records = 0, inQuote = false, lineHasText = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (inQuote) {
      if (c === '"') { if (s[i + 1] === '"') i++; else inQuote = false; }
      continue;
    }
    if (c === '"') { inQuote = true; lineHasText = true; }
    else if (c === "\n" || c === "\r") {
      if (lineHasText) records++;
      lineHasText = false;
      if (c === "\r" && s[i + 1] === "\n") i++;
    } else lineHasText = true;
  }
  if (lineHasText) records++;
  return Math.max(0, records - 1);
}

// The Your Data zip's README lines for donors.csv and gifts.csv: each file's rows, and how they foot to the screen
// that counts them. donors: rows read with archived_at, erased_at, is_sample; gifts: rows with `file_kind`
// (ledgerStatus.FILE_KIND).
const GIFT_KIND_WORDS = {
  posted: k => `${n(k, "gift", "gifts")} posted to the ledger (Finance's Posted)`,
  waiting: k => `${n(k, "gift", "gifts")} not posted yet (Waiting to post, or History only)`,
  refunded: k => `${n(k, "gift", "gifts")} refunded in full`,
  scheduled: k => `${n(k, "gift", "gifts")} scheduled for a later date`,
  unconfirmed: k => `${n(k, "gift", "gifts")} waiting to confirm (in no total yet)`,
  erased: k => `${n(k, "gift", "gifts")} of erased people (on the erased line, in no total)`,
  refund: k => n(k, "refund (a row below zero)", "refunds (rows below zero)"),
  zero: k => n(k, "$0 row", "$0 rows"),
  credit: k => `${n(k, "soft or matching credit row", "soft or matching credit rows")} (recognition, never money)`,
  no_person: k => `${n(k, "gift", "gifts")} whose person record is gone`,
};
const GIFT_KINDS = ["posted", "waiting", "refunded", "scheduled", "unconfirmed", "erased", "refund", "zero", "credit", "no_person"];
// SAFE-8 item 4: `erasedLeftOut` people were erased and are in no file; their gifts are in gifts.csv as anonymous gifts.
function zipFooting({ donors = [], gifts = [], erasedLeftOut = 0 } = {}) {
  const everyone = donors.filter(d => !d.erased_at && !d.archived_at).length;
  const archived = donors.filter(d => !d.erased_at && d.archived_at).length;
  const erased = donors.filter(d => d.erased_at).length;
  const sample = donors.filter(d => d.is_sample === true).length;
  const dParts = [archived && `${n(archived, "archived record", "archived records")}`, erased && `${n(erased, "erased record", "erased records")} (the name kept, the details gone)`].filter(Boolean);
  const donorsLine = `donors.csv: ${n(donors.length, "row", "rows")}. Everyone counts ${everyone.toLocaleString("en-US")}`
    + (dParts.length ? `; this file also holds ${listWords(dParts)}, which Everyone leaves out` : ", and so does this file")
    + `.${sample ? ` ${n(sample, "row is", "rows are")} sample data, marked in the Sample data column.` : ""} People in Trash are not in it.`
    + (erasedLeftOut ? ` ${n(erasedLeftOut, "person was", "people were")} left out because they were erased; their gifts are in gifts.csv as anonymous gifts, so totals still match.` : "");
  const by = {};
  for (const g of gifts) { const k = g.file_kind || "waiting"; by[k] = (by[k] || 0) + 1; }
  const gParts = GIFT_KINDS.filter(k => by[k]).map(k => GIFT_KIND_WORDS[k](by[k]));
  const giftsLine = `gifts.csv: ${n(gifts.length, "row", "rows")}${gParts.length ? `: ${listWords(gParts)}` : ""}. Gifts of people in Trash are not in it. The Counts as column says which each row is.`;
  return { donorsLine, giftsLine, everyone, archived, erased, erasedLeftOut, byKind: by };
}
const GIFT_KIND_LABEL = { posted: "Posted gift", waiting: "Gift not posted yet", refunded: "Gift refunded in full", scheduled: "Scheduled gift", unconfirmed: "Gift waiting to confirm", erased: "Gift of an erased person",
  refund: "Refund", zero: "$0 row", credit: "Soft or matching credit", no_person: "Gift, person record gone" };

module.exports = { giftFileFooting, donorFileFooting, csvRecordCount, zipFooting, GIFT_KIND_LABEL };
