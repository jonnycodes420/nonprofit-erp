import { giftHref } from "./appUrls";
import { isPersonOnFile, askPersonOnFile } from "./personOnFile";   // HONEST-16 item 2
// IMPORT-11 · A GIFT FAR OUTSIDE THE PATTERN ASKS FIRST. The server's question
// (shared/numbers/giftOutlier.js, a 409 far_outside) in its own words; "Save
// anyway" sends the same gift again with confirmFarOutside, "Go back" saves nothing.
export const isFarOutside = e => !!e && (e.code === "far_outside" || (e.body && e.body.code === "far_outside"));
export async function askFarOutside(askConfirm, e) {
  const q = (e && e.body) || e || {};
  return !!(await askConfirm({ title: "Is this amount right?", body: q.sentence, yes: "Save anyway", no: "Go back" }));
}

// SAFE-5 item 2 · A GIFT ALREADY ON FILE ASKS FIRST (server/donors/giftOnFile.js, a 409 already_on_file):
// "A $25 gift from Stripe on Dec 5 already exists. Same gift?"
export const isOnFile = e => !!e && (e.code === "already_on_file" || (e.body && e.body.code === "already_on_file"));
export async function askOnFile(askConfirm, e) {
  const q = (e && e.body) || e || {};
  // FIX-75 item 2: the exact copy (same amount, day and method): "Same gift? You recorded $100 by check on Dec 17."
  if (q.same === "exact") return (await askConfirm({ title: "Same gift?", body: q.sentence, yes: (q.answers && q.answers.yes) || "It's a second gift", no: (q.answers && q.answers.no) || "Don't add it" })) === true;
  // CONNECT-5 item 5, FIX-73: "Open that gift" leaves the form and shows it.
  if (q.giftId && q.donorId) {
    const said = await askConfirm({ title: "Is this the same gift?", body: q.sentence, yes: "Save anyway", no: "Cancel", alt: "Open that gift" });
    if (said === "alt") window.open(giftHref(q.donorId, q.giftId), "_blank", "noopener");   // beside the form, so what she typed stays
    return said === true;
  }
  return !!(await askConfirm({ title: "Already on file", body: q.sentence, yes: "Record it anyway", no: "Go back" }));
}

// SAFE-5 items 1 and 2 · EVERY FORM THAT WRITES A GIFT ASKS THE SAME TWO QUESTIONS.
// send(answers) posts the gift with her answers so far ({ confirmFarOutside, confirmOnFile }, and for the deposit
// sheet confirmFarOutsideLines: the lines she said yes to). Each question the server asks is put to her once; "Go
// back" answers null and nothing is saved. Any other refusal is thrown.
// SAFE-6 item 3: this is the one handler. Every door a person types a gift into saves through it (Record a gift, the
// profile's Add gift, + New person, Log a touch with an amount, a meeting's gift, Finance's "log it as a gift", To
// confirm, the deposit sheet, Atlas's Record this gift?), so a 409 that asks is never shown as a bare error or
// dropped. tests/real-shaped.test.js §S6 holds the list against the client's code.
export async function sendAsking(send, askConfirm, answers = {}) {
  const a = { ...answers };
  for (let i = 0; i < 4; i++) {
    try { return await send(a); }
    catch (e) {
      if (isFarOutside(e) && !a.confirmFarOutside) {
        if (!(await askFarOutside(askConfirm, e))) return null;
        a.confirmFarOutside = true;
        const lines = ((e && e.body) || e || {}).lines;
        if (Array.isArray(lines)) a.confirmFarOutsideLines = lines;   // the deposit sheet names its lines
        continue;
      }
      if (isOnFile(e) && !(a.confirmOnFile && a.secondGift)) { if (!(await askOnFile(askConfirm, e))) return null; a.confirmOnFile = true; a.secondGift = true; continue; }
      if (isPersonOnFile(e) && !a.confirmNew) { if ((await askPersonOnFile(askConfirm, e)) !== "add") return null; a.confirmNew = true; continue; }
      throw e;
    }
  }
  return send(a);
}
