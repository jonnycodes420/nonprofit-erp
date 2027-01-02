// server/onboard/verify.js · ONBOARD-1 Stage 2. THE VERIFY PAGE, AS PURE ARITHMETIC.
//
// "Your file: $268,425 · In Steward: $268,425 ✓". Every line is the file's own
// figure (taken at commit by the importer, never recomputed: the file is gone)
// beside what Steward holds for the batch, in cents. Every gap is explained by
// the rows that make it up: set aside (by reason), unreadable, duplicates the
// import folded. A gap the rows do not explain is said plainly, not rounded.
"use strict";

const n = v => Math.trunc(Number(v) || 0);
const cents = d => Math.round((Number(d) || 0) * 100);
const fmt = c => (c < 0 ? "-" : "") + "$" + (Math.abs(c) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const REASON_WORDS = {
  future_date: "dated in the future", future_dated: "dated in the future", future: "dated in the future",
  duplicate: "duplicates of a gift already in Steward", duplicate_external_id: "duplicates of a gift already in Steward",
  gift_already_here: "already in Steward from an earlier import",
  duplicate_in_file: "duplicates of another row in the file", zero_amount: "$0 rows", no_amount: "no amount", match_unpaid: "matches the company hasn't paid",
  bad_amount: "an amount Steward could not read", bad_date: "a date Steward could not read", no_date: "no date",
  donor_info_only: "a person with no gift on the row", refund: "refunds", no_donor: "no name to put the gift on",
};
const reasonWords = r => REASON_WORDS[r] || String(r || "other").replace(/_/g, " ");

// The money equation, from the importer's own reconciliation (BUILD-77 3a):
// what was in the file = what Steward holds + what was set aside + unreadable.
const gapSentence = g => `${g.rows.toLocaleString("en-US")} ${g.rows === 1 ? "row" : "rows"} ${g.bucket}: ${g.words}, ${fmt(g.cents)}`
  + (g.lines && g.lines.length ? ` (line${g.lines.length === 1 ? "" : "s"} ${g.lines.join(", ")}${g.rows > g.lines.length ? ", …" : ""})` : "") + ".";

// FIX-61: rows that carry an amount and are not money received. A pledge is a promise; a split gift's main row (DonorPerfect's
// M) is the sum of the rows under it, which are counted themselves. "Your file" added both to the gifts, so a file
// holding $6,430,325.26 read $7,029,739.04 and no import of it could ever agree. They are named beside the total, never in it.
const SPLIT_TOTAL = /^marked "(m|main|split main)" in your file/i;   // how an import made before FIX-61 stored it
const isNotMoney = g => g.notMoney === true || g.bucket === "pledged" || SPLIT_TOTAL.test(String(g.reason || ""));
const notMoneyOf = gaps => (gaps || []).filter(isNotMoney);
const gapCents = gaps => gaps.reduce((s, g) => s + n(g.cents), 0);
const notMoneyCents = gaps => gapCents(notMoneyOf(gaps));

// The spreadsheet reader's own gaps (sheetVerify.js), already by row. `fileCents`: every amount in the file.
function moneyFootingFromGaps({ fileCents, gaps = [], heldCents }) {
  const said = gaps.map(g => ({ ...g, sentence: gapSentence(g) }));
  return { ...finish(fileCents == null ? null : fileCents - notMoneyCents(gaps), said.filter(g => !isNotMoney(g)), heldCents), notMoney: said.filter(isNotMoney) };
}

function moneyFooting({ reconciliation, refusedRows = [], heldCents }) {
  const R = reconciliation || {};
  const fileC = R.dollars && R.dollars.inFile != null ? cents(R.dollars.inFile) : null;
  const gaps = [];
  const linesBy = new Map();
  for (const r of refusedRows) {
    const k = String(r.reason || "other");
    if (!linesBy.has(k)) linesBy.set(k, []);
    if (r.line != null) linesBy.get(k).push(r.line);
  }
  for (const [bucket, box] of [["set aside", R.skippedReasons || {}], ["could not be read", R.erroredReasons || {}]]) {
    for (const [reason, v] of Object.entries(box)) {
      const c = cents(v && v.dollars), rows = n(v && v.rows);
      if (!rows && !c) continue;
      const lines = (linesBy.get(reason) || []).slice(0, 50);
      const g = { bucket, reason, words: reasonWords(reason), rows, cents: c, lines };
      gaps.push({ ...g, sentence: gapSentence(g) });
    }
  }
  return finish(fileC, gaps, heldCents);
}

function finish(fileC, gaps, heldCents) {
  const explainedC = gapCents(gaps);
  const unexplainedC = fileC == null ? null : fileC - heldCents - explainedC;
  return {
    fileCents: fileC, heldCents, explainedCents: explainedC, unexplainedCents: unexplainedC,
    matches: fileC != null && fileC === heldCents,
    foots: unexplainedC === 0,
    gaps,
    sentence: fileC == null
      ? `In Steward: ${fmt(heldCents)}. The file's own total was not recorded, so there is nothing to compare it with.`
      : fileC === heldCents
        ? `Your file: ${fmt(fileC)} · In Steward: ${fmt(heldCents)} ✓`
        : `Your file: ${fmt(fileC)} · In Steward: ${fmt(heldCents)}. ${unexplainedC === 0
            ? `The ${fmt(fileC - heldCents)} between them is the rows named below, to the cent.`
            : `${fmt(Math.abs(unexplainedC))} of the difference is not explained by any row. Something is off: say so below.`}`,
  };
}

// File against Steward, line by line: people, gifts, each year, each fund.
function sideBySide(label, sentence, fileVal, heldVal, money = false) {
  const f = fileVal == null ? null : n(fileVal), h = n(heldVal);
  return { label, sentence, money, file: f, held: h, matches: f === h, difference: f == null ? null : h - f };
}
function lines({ file = {}, held = {} }) {
  const out = [
    sideBySide("People", "Every person the file names, counted once each, against the people this import holds.", file.people, held.people),
    sideBySide("Gifts", "Every gift row Steward read from the file, against the gifts this import wrote.", file.gifts, held.gifts),
    sideBySide("Dollars", "The sum of those gifts, to the cent.", file.cents, held.cents, true),
  ];
  const years = [...new Set([...(file.byYear || []), ...(held.byYear || [])].map(y => n(y.year)))].sort((a, b) => b - a);
  const fy = new Map((file.byYear || []).map(y => [n(y.year), n(y.cents)]));
  const hy = new Map((held.byYear || []).map(y => [n(y.year), n(y.cents)]));
  const byYear = years.map(y => sideBySide(String(y), `Every gift dated ${y}, to the cent.`, fy.get(y) || 0, hy.get(y) || 0, true));
  const key = s => String(s || "").trim().toLowerCase();
  const ff = new Map((file.byFund || []).map(f => [key(f.name), f]));
  const hf = new Map((held.byFund || []).map(f => [key(f.name), f]));
  const funds = [...new Set([...ff.keys(), ...hf.keys()])].sort().map(k => {
    const a = ff.get(k), b = hf.get(k);
    return { ...sideBySide((a || b).name || "(no fund named)", "Every gift to this fund, to the cent.", a ? a.cents : 0, b ? b.cents : 0, true),
      fileGifts: a ? n(a.gifts) : 0, heldGifts: b ? n(b.gifts) : 0 };
  });
  return { lines: out, byYear, funds };
}

// FIX-61: the gifts still standing, by the refund each one was matched to when the file was read (sheetVerify.js `refunded`).
// It used to take away the first gift of the refund's amount, so someone with two $1,000 gifts and the later one refunded
// read "differs" on a file that had come in perfectly. An import stored before the mark: the latest gift of that amount
// on or before the refund's day, the importer's own rule (shared/giftExtras.js settleRefunds).
function keptRows(rows) {
  const gifts = rows.filter(r => n(r.cents) > 0);
  if (rows.some(r => "refunded" in r)) return gifts.filter(r => !r.refunded);
  const out = new Set();
  for (const r of rows.filter(x => n(x.cents) < 0)) {
    const g = gifts.filter(k => !out.has(k) && n(k.cents) === -n(r.cents) && (!r.date || !k.date || k.date <= r.date))
      .sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")))[0];
    if (g) out.add(g);
  }
  return gifts.filter(g => !out.has(g));
}

// The 10-donor spot check: the file's rows for each, beside what Steward holds.
function spotCheck({ fileSpot = [], heldByKey = new Map() }) {
  return fileSpot.slice(0, 10).map(s => {
    const rows = s.rows || [];
    const fileC = rows.reduce((t, r) => t + n(r.cents), 0);
    // IMPORT-12: the file's gifts counted as Steward counts them (money.js GIFT): a refund row is no gift, and a gift
    // refunded in full (a refund row of its whole amount) is no longer one
    const kept = keptRows(rows);
    const fileLast = kept.map(r => r.date).filter(Boolean).sort().pop() || null;
    const h = heldByKey.get(String(s.key || "").toLowerCase()) || null;
    const heldC = h ? n(h.cents) : 0, heldCount = h ? n(h.gifts) : 0, heldLast = h ? h.last || null : null;
    return {
      name: s.name, key: s.key, fileRows: rows,
      file: { cents: fileC, gifts: kept.length, last: fileLast },
      held: h ? { cents: heldC, gifts: heldCount, last: heldLast, donorId: h.id } : null,
      matches: !!h && heldC === fileC && heldCount === kept.length && (heldLast || null) === fileLast,
    };
  });
}

module.exports = { notMoneyOf, notMoneyCents, moneyFooting, moneyFootingFromGaps, lines, spotCheck, reasonWords, fmt };
