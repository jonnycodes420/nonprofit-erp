// shared/importShape/giftWords.js · a gift's words: fund, stage, type, who a match is for, soft credit and tribute.
//
// SPLIT-5: moved VERBATIM from shared/importShape.js, which stays as the index. Nothing in it changed.
import { kindOfWords } from "../importRowKind.js";
import { normalizeName } from "./headers.js";

// ── BUILD-88a A.7 — A FUND CELL THAT IS A NUMBER IS NOT A FUND ────────────
// A restriction has a name ("Building Campaign", "Scholarship"). A report
// export with a shifted row puts the AMOUNT where the fund belongs, and a
// fund is a permanent object on the org's chart of accounts — "500.00" would
// sit there forever, next to Youth Ministry, and no one would know why. A
// money- or number-shaped cell names no fund; the gift simply has none, which
// is the truth about that row.
export function fundNameFromCell(raw) {
  const s = String(raw ?? "").trim();
  if (!s) return "";
  if (/^[$\u20ac\u00a3]?\s*-?[\d.,\s]+%?$/.test(s)) return "";
  return s;
}

// ── BUILD-80 Part 5 — GIFT TYPE IS A CLOSED VOCABULARY WITH MEANING ────────
// blank/cash/check/cc/ach/online/venmo/stock/recurring/grant → a gift.
// Bequest → a gift, and the donor is never solicited again. Matching Gift →
// a gift on the CORPORATION plus a relationship link to the person in Notes;
// no gift on the person. Pledge → a commitment, never in totals. Pledge
// Payment → a gift, linked to its pledge. Soft Credit → a link, no money on
// the credited person (created if new). In-Kind → recorded with FMV, never
// cash, never a $0 gift. Refund/Reversal → negative gift; a POSITIVE
// Reversal is an error asking for a human. Anything else → shown on the
// mapper as an unrecognised type with count and examples.
// ── BUILD-97 Part 1 — A STAGE IS NOT A TYPE, AND THE DIFFERENCE IS MONEY ───
// A CRM export can carry TWO columns that decide whether a row is money:
//
//   Type  — WHAT the money was (cash, check, in-kind, a pledge).
//   Stage — WHETHER it arrived (Closed Won, Pledged, Closed Lost).
//
// Steward has read Type since BUILD-80. Salesforce NPSP — the system the
// organisations Steward is being sold to are leaving — puts the answer in
// STAGE, and an Opportunity export is a third of stages that are not money.
//
// THESE CANNOT SHARE `classifyGiftType`, and the reason is the unknown case.
// An unrecognised TYPE falls through to cash on purpose: "Gala Table" is a
// type nobody enumerated and the money still arrived. An unrecognised STAGE
// must NEVER fall through to cash, because every Salesforce admin can add a
// stage, and a stage nobody enumerated is a row where it is genuinely unknown
// whether anything was received. Guessing "yes" overstates the total; guessing
// "no" understates it. It is set aside BY NAME so a human answers.
//
// `known:false` is the flag the review step reads to ask that question.
// BUILD-98 (switch) Part 7 — the payment-status words gift platforms export
// (Givebutter, Zeffy, Network for Good). A refunded or failed payment is money
// that did not stay, so it is set aside by name, never counted.
const GIFT_STAGE_RECEIVED = new Set(["closed won", "closed-won", "won", "received", "posted", "paid",
  "succeeded", "successful", "completed", "complete", "processed", "settled", "captured"]);
const GIFT_STAGE_PLEDGE = new Set(["pledged", "promised", "granted", "committed", "awarded"]);
const GIFT_STAGE_NOT_RECEIVED = new Set([
  "closed lost", "closed-lost", "lost", "prospecting", "qualification",
  "proposal", "proposal/price quote", "negotiation", "negotiation/review",
  "submitted", "in progress", "cultivation", "identification", "declined", "withdrawn",
  "refunded", "failed", "pending", "cancelled", "canceled", "disputed", "voided", "void", "chargeback",
]);

export function classifyGiftStage(raw) {
  const t = String(raw ?? "").trim().toLowerCase();
  // A BLANK stage is not "no stage, therefore fine". A gift ledger with a
  // stage column and an empty cell is a row nobody finished, and it is set
  // aside with that said out loud.
  if (!t) return { kind: "not_received", label: "no stage on the row", known: false };
  if (GIFT_STAGE_RECEIVED.has(t)) return { kind: "received", label: "received", known: true };
  if (GIFT_STAGE_PLEDGE.has(t)) return { kind: "pledge", label: "a commitment, not money received", known: true };
  if (GIFT_STAGE_NOT_RECEIVED.has(t)) return { kind: "not_received", label: t, known: true };
  return { kind: "not_received", label: `a stage Steward does not know: "${String(raw).trim()}"`, known: false };
}

// TYPES-1: the one word rule for a row's kind, shared with the one reader and Gift history
// ("soft_credit" and "pledge_payment" were money received here; shared/importRowKind.js).
export function classifyGiftType(raw, opts) { return kindOfWords(raw, opts); }

// Notes-borne attribution: the person a corporate match or DAF grant belongs
// to. "Match for Jane Smith" · "MG: Smith, Jane" · "recommended by X" ·
// "Recommended by X, ack to donor" — the name ends at a sentence break.
export function parseAttributionNote(note) {
  const t = String(note || "");
  let m = t.match(/\bmatch(?:ing gift)? for ([^,;.\n(]+)/i) || t.match(/\bMG:\s*([^;.\n(]+)/i)
    || t.match(/\bmatching gift\s*[-\u2013\u2014]\s*([^(\n;]+?)\s*(?:\(|$)/im);
  if (m) return { kind: "match", person: normalizeName(m[1].trim()) };
  m = t.match(/\brecommended by ([^,;.\n(]+)/i) || t.match(/\badvised by ([^,;.\n(]+)/i)
    || t.match(/\bper advisor:\s*([^\n(]+?)\s*donor advised fund/i);
  if (m) return { kind: "daf", person: normalizeName(m[1].trim()) };
  return null;
}

// ── BUILD-77 Parts 2+3 — THE ACCOUNTED TRANSACTION BUILDER ─────────────────
// One row per gift, donor repeated: every PHYSICAL row leaves with exactly
// one disposition — gift · donor_only · skipped(reason) · errored(reason) —
// and the file-level equation is computed from PARSE ENTRY, never from what
// survived. This replaces the silent inline logic in Donors.jsx that let 74
// rows and $154,806 of a real file vanish behind a "Balanced" summary:
// unparsable amounts vanished, refunds vanished, zero rows vanished, and an
// unparseable date became a gift dated TODAY (the Larry Ackerly finding —
// see normalizeDate above for why the browser and the test runner even
// disagreed about which dates failed).
//
// Policy, written down (BUILD-77 Part 2c, TRUTH-6): a FUTURE-dated gift comes
// in as a gift the server stores SCHEDULED (counted on its date); a future-
// dated pledge payment is the pledge's schedule, not a gift row.
// Refunds import as NEGATIVE gifts: they reduce the dollar total, not the
// row count. $0 rows (in-kind / soft credit) are SKIPPED with their reason —
// visible and downloadable, never silently gone.
// BUILD-78 additions, both threaded through opts so the accounted builder
// stays the ONE row pipeline:
//   opts.flagColumns  — { deceased?, deceasedDate?, doNotSolicit?, doNotContact?,
//                         doNotMail?, doNotEmail? } → the Papa field carrying
//                         that exclusion-shaped column (Part 2: routed to the
//                         core flag family, never a custom field). A non-blank
//                         value neither set recognizes REFUSES the row — a
//                         "maybe" in a Deceased? column is a question for a
//                         human, never a no.
//   opts.cfColumns    — [{ field, entity: 'donor'|'gift', key, def, delimiter }]
//                         custom-field columns; values coerce through
//   opts.coerceCustomValue — customFieldShape's coerceCustomValue, injected by
//                         the caller (importShape cannot import it back —
//                         customFieldShape already imports this module). A
//                         value that fails coercion REFUSES the row with its
//                         line number (4.2): never coerced, never blanked,
//                         never quietly stored as text.
// BUILD-98 Part 1 — the soft credit, tribute and matching employer a gift row
// names. Carried to the server AS NAMES: the server resolves them against the
// org's own records after the gifts land (a soft-credit person is created if
// new; an honouree stays a name unless they are on file; an employer is found
// or created as an organisation). Nothing here is money — the gift's amount is
// the gift's, and none of these add to it.
function giftCreditFromRow(row, txMap) {
  const cell = k => (txMap[k] ? String(row[txMap[k]] ?? "").trim() : "");
  const out = {};
  const sc = cell("softCreditName");
  if (sc) {
    const amt = cell("softCreditAmount");
    const isPct = /%|percent/i.test(String(txMap.softCreditAmount || "")) || /%$/.test(amt);
    const num = amt ? Number(amt.replace(/[$,%\s]/g, "")) : null;
    out.softCredit = { name: sc.slice(0, 200),
      ...(num != null && Number.isFinite(num) && num > 0 ? (isPct ? { pct: num } : { amount: num }) : {}) };
  }
  const tn = cell("tributeName");
  if (tn) out.tribute = { name: tn.slice(0, 200), type: cell("tributeType") || null, notifyName: cell("tributeNotify") || null };
  const me = cell("matchEmployer");
  if (me) out.matchEmployer = me.slice(0, 200);
  return out;
}

// read by the other parts; not one of importShape.js's exports
export { giftCreditFromRow };
