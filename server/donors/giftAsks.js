// server/donors/giftAsks.js · SAFE-6 item 2. ONE PLACE ASKS, AND EVERY DOOR A PERSON TYPES A GIFT INTO PASSES THROUGH IT.
//
// Jarvis, live on staging (6 Dec, on b338c03): "a $750,000 manual gift for Fenwick (largest gift $24,000) produced no
// outlier warning anywhere before saving. Nothing was saved." Staging's own log has the one request: POST
// /donors/<Fenwick>/gifts answered 400 with the 108-byte date refusal. The date box was blank, and the gift route
// refused the date before it reached its two questions, so the question was never asked. The questions also lived in
// that one route only: a gift logged with a conversation, a check confirmed in To confirm and Atlas's on-file question
// never asked at all.
//
// So the two questions are asked here, once, by every door a person types a gift into, before anything else can refuse
// the gift and before anything is written:
//   far outside   shared/numbers/giftOutlier.js: at or above the org's line: 10 times its usual large gift once
//                 it holds 10 or more (ORG_TIMES, ORG_PATTERN), the amount set in Settings, or $50,000.
//                 Answered by confirmFarOutside.
//   odd date      shared/giftDateOdd.js: before 1970, or more than a year ahead (FIX-90). Answered by confirmDate.
//   on file       server/donors/giftOnFile.js: the same person, cents and date as a gift of theirs already on file.
//                 Answered by confirmOnFile. Needs a date and someone on file; a new person has nothing on file.
// A replay of the same press (its idempotency key is already a gift) is never asked: the door returns that gift.
//
// The doors, and whether they ask, are listed in docs/decisions/money-and-gifts.md ("The two questions"). Imports,
// webhooks, POS, QuickBooks and recurring gifts keep their own rules and do not call this.
"use strict";
const O = require("../../shared/numbers/giftOutlier");
const F = require("./giftOnFile");
const { oddGiftDate, oddPledgeDue } = require("../../shared/giftDateOdd.js");
const { formatCivil } = require("../../shared/numbers/orgTime");

// Her answers so far, read the same way by every door (the body, or a nested gift object such as a conversation's).
function answersOf(...bodies) {
  const yes = k => bodies.some(b => b && b[k] === true);
  // FIX-75 item 2: "It's a second gift" (secondGift) is her answer to the exact copy; so is a yes to on file.
  return { confirmFarOutside: yes("confirmFarOutside"), confirmDate: yes("confirmDate"), confirmOnFile: yes("confirmOnFile") || yes("secondGift"), secondGift: yes("secondGift") || yes("confirmOnFile"),
    secondPledge: yes("secondPledge") };   // FIX-246: "Save as a second pledge"
}

async function isReplay(query, orgId, key) {
  const k = typeof key === "string" ? key.trim().slice(0, 128) : "";
  return !!k && (await query("SELECT 1 FROM gifts WHERE org_id=? AND idempotency_key=? LIMIT 1", [orgId, k])).length > 0;
}

// The question to put to her, as a 409 body ({ error, code, sentence, … }), or null when the gift may be written.
//   donorId   the person, or null for a person not added yet (asks far outside by the org's pattern only)
//   cents     the gift in cents (positive)
//   date      YYYY-MM-DD, or null when the door has none yet (on file is then not asked; the door refuses the date)
//   answers   answersOf(req.body)
//   replayKey the idempotency key the door will write the gift with
//   ask       { far, onFile }: which questions this door asks (both, unless a door says otherwise)
// FIX-81 item 1: the exact copy is the same person, amount and day, however either was paid (the import's rule).
// FIX-75 item 2: the exact copy (giftOnFile.askExactCopy) is asked by every door, even one that does not ask on file,
// and is answered only by secondGift (or confirmOnFile, the same yes).
async function askBeforeGift(query, { orgId, donorId = null, cents, date = null, answers = {}, replayKey = null, ask = {} }) {
  const c = typeof cents === "number" && Number.isFinite(cents) ? Math.round(Math.abs(cents)) : 0;   // every caller hands in whole cents it already read
  if (!c) return null;
  const far = ask.far !== false, onFile = ask.onFile !== false, exact = ask.exact !== false;
  // The org's own day is read only for a date that could be odd: no place's today is earlier than yesterday in UTC.
  const mayBeOdd = date && ask.date !== false && !answers.confirmDate && oddGiftDate(date, new Date(Date.now() - 86400000).toISOString().slice(0, 10));
  const odd = mayBeOdd ? oddGiftDate(date, await require("./donorStatus").todayFor(orgId)) : null;
  if (odd || (far && !answers.confirmFarOutside) || (onFile && !answers.confirmOnFile) || (exact && !answers.secondGift)) {
    if (await isReplay(query, orgId, replayKey)) return null;
  }
  // FIX-90 item 6: a date before 1970, or more than a year ahead, is asked about once (answered by confirmDate).
  if (odd) return { error: "odd_date", code: "odd_date", date: odd.date, title: `Is ${formatCivil(odd.date)} right?`, sentence: `${odd.why} Keep the date as typed, or change it.` };
  if (exact && !answers.secondGift && donorId && /^\d{4}-\d{2}-\d{2}$/.test(String(date || ""))) {
    const q = await F.askExactCopy(query, { orgId, donorId, cents: c, date: String(date).slice(0, 10) });
    // The copy it found may be this very press, written by a twin request since the replay check above: then it is a replay.
    if (q && !(await isReplay(query, orgId, replayKey))) return q;
    if (q) return null;
  }
  if (far && !answers.confirmFarOutside) {
    const q = await O.askFor(query, { orgId, donorId: donorId || null, cents: c });
    if (q) return q;
  }
  if (onFile && !answers.confirmOnFile && donorId && /^\d{4}-\d{2}-\d{2}$/.test(String(date || ""))) {
    const q = await F.askOnFile(query, { orgId, donorId, cents: c, date: String(date).slice(0, 10) });
    if (q) return q;
  }
  return null;
}

// HONEST-16 item 1: was this gift saved THROUGH the question? Her "Save anyway" came with it, and the question would
// still be asked of it now: a door that sends the answer unasked marks nothing. The door hands the answer to recordGift
// (amountAsked), which stamps gifts.amount_asked_at, and the amount feeds no ask until a person confirms it.
async function savedAnyway(query, { orgId, donorId = null, cents, answers = {}, except = null, org }) {
  if (answers.confirmFarOutside !== true) return false;
  return !!(await O.askFor(query, { orgId, donorId, cents: Math.round(Math.abs(cents || 0)), except, org }));
}

// FIX-246 · THE PLEDGE'S TWO QUESTIONS, for every door a person types a pledge into (the profile, after a meeting, To
// confirm, Atlas). Two people wrote up the same promise and it stood twice, both chased, and Pledged showed double.
//   odd date      due before 1970, or more than 20 years ahead. Answered by confirmDate.
//   on file       an open pledge of theirs of the same total, recorded in the last 90 days or due within 7 days of this
//                 one (server/pledges/pledgeOnFile.js). Answered by secondPledge.
// A replay (its key is already a pledge) is never asked. Asked inside the gift gate, so two people saving the same pledge
// at once take turns and the second is asked. Imports, grants and major gift plans keep their own rules.
async function askBeforePledge(query, { orgId, donorId = null, cents, due = null, answers = {}, replayKey = null }) {
  if (!(cents > 0)) return null;
  const k = typeof replayKey === "string" ? replayKey.trim().slice(0, 128) : "";
  const PA = require("../core/pledgeAsks");
  if (k && await PA.isSaved(query, orgId, k)) return null;
  const { org, today } = await require("../core/orgRow").orgRow(query, orgId);
  const odd = answers.confirmDate ? null : oddPledgeDue(due, today);
  if (odd) return { error: "odd_date", code: "odd_date", date: odd.date, title: `Is ${formatCivil(odd.date)} right?`, sentence: `${odd.why} Keep the date as typed, or change it.` };
  return donorId && !answers.secondPledge ? PA.askOnFile(query, { orgId, donorId, cents, due, org, today }) : null;
}

module.exports = { askBeforeGift, askBeforePledge, answersOf, savedAnyway };
