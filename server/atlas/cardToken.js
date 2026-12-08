// server/atlas/cardToken.js · ATLAS-21 item 1. NOT NOW IS A HARD NO.
//
// Jarvis (7 to 8 Dec, staging): "tap to record card, tester clicked Not now, Atlas recorded it anyway (Pledged $6,070
// to $16,070), its Undo did not remove it." The audit trail shows the browser sent the card's yes
// (POST /atlas/actions/:id/yes) six seconds after the card drew and no Not now at all: a pledge was money written on
// one click, with no confirm step (ATLAS-15 gave gifts one, and left pledges out), and the server would have taken a
// yes racing a Not now just the same, because each route read the card's state and wrote it back on its own.
//
// Now every Atlas card has a token and one decision:
//   · tokenFor: the card's token, the same every time it is shown (an HMAC of the org, the request and the card under
//     the server's secret), so a GET shows it without writing anything, and nobody can make one up.
//   · decide: the first answer is written once, atomically (atlas_card_decisions, keyed by the card). A yes needs the
//     card's token; a no needs nothing. Whichever lands first wins and the other is refused: a yes after Not now
//     writes nothing, a second click or a replayed POST writes nothing, and a Not now after the yes is told it was
//     already recorded (with its Undo).
//   · release: a yes whose write did not go through (a refused amount, an "are you sure" asked back) gives the card
//     back, so she can answer it again. A no is never given back.
"use strict";
const crypto = require("crypto");

const SECRET = () => process.env.ATLAS_CARD_SECRET || process.env.JWT_SECRET || "";
// The card's token. Empty when the server has no secret (then no yes can pass: a write needs a real token).
function tokenFor(orgId, memoId, cardId) {
  const s = SECRET();
  if (!s || !orgId || !memoId || !cardId) return "";
  return crypto.createHmac("sha256", s).update(`atlas-card:${orgId}:${memoId}:${cardId}`).digest("base64url").slice(0, 32);
}
function tokenOk(orgId, memoId, cardId, token) {
  const want = tokenFor(orgId, memoId, cardId);
  const got = String(token || "");
  return !!want && got.length === want.length && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(want));
}
// An Atlas request's cards carry tokens; Tell Steward's own voice memos keep their own taps.
const isAtlas = memo => /^atlas/.test(String((memo && memo.source) || ""));

const REFUSE = {
  no_token: { status: 409, error: "card_token", sentence: "That tap didn't come from the card on your screen, so nothing was recorded. Open Atlas again and tap the card." },
  said_no: { status: 409, error: "said_no", sentence: "You said Not now to this one, so nothing was recorded." },
  said_yes: { status: 409, error: "already_decided", sentence: "This one is already recorded. Use its Undo to take it back." },
};

// Her first answer to the card, or the refusal. `decision` is "yes" or "no".
async function decide({ query }, { orgId, memoId, cardId, decision, token, userId }) {
  if (decision === "yes" && !tokenOk(orgId, memoId, cardId, token)) return REFUSE.no_token;
  const won = await query(`INSERT INTO atlas_card_decisions (org_id, memo_id, card_id, decision, decided_by) VALUES (?,?,?,?,?)
                           ON CONFLICT (org_id, memo_id, card_id) DO NOTHING RETURNING decision`, [orgId, memoId, cardId, decision, userId || null]);
  if (won.length) return { ok: true };
  const [had] = await query("SELECT decision FROM atlas_card_decisions WHERE org_id=? AND memo_id=? AND card_id=?", [orgId, memoId, cardId]);
  return had && had.decision === "no" ? REFUSE.said_no : REFUSE.said_yes;
}
// A yes that wrote nothing gives the card back.
async function release({ run }, { orgId, memoId, cardId }) {
  await run("DELETE FROM atlas_card_decisions WHERE org_id=? AND memo_id=? AND card_id=? AND decision='yes'", [orgId, memoId, cardId]);
}

module.exports = { tokenFor, tokenOk, isAtlas, decide, release, REFUSE };
