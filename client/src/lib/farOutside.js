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
  // FIX-81 item 1: the same person, amount and day. The server's sentence and its two answers.
  if (q.same === "exact") return (await askConfirm({ title: "Same gift?", body: q.sentence, yes: (q.answers && q.answers.yes) || "Save as a second gift", no: (q.answers && q.answers.no) || "It's the same, don't save" })) === true;
  // CONNECT-5 item 5, FIX-73: "Open that gift" leaves the form and shows it.
  if (q.giftId && q.donorId) {
    const said = await askConfirm({ title: "Is this the same gift?", body: q.sentence, yes: "Save anyway", no: "Cancel", alt: "Open that gift" });
    if (said === "alt") window.open(giftHref(q.donorId, q.giftId), "_blank", "noopener");   // beside the form, so what she typed stays
    return said === true;
  }
  return !!(await askConfirm({ title: "Already on file", body: q.sentence, yes: "Record it anyway", no: "Go back" }));
}

// FIX-90 item 6 · A DATE BEFORE 1970, OR MORE THAN A YEAR AHEAD, ASKS ONCE (shared/giftDateOdd.js, a 409 odd_date).
export const isOddDate = e => !!e && (e.code === "odd_date" || (e.body && e.body.code === "odd_date"));
export async function askOddDate(askConfirm, e) {
  const q = (e && e.body) || e || {};
  return !!(await askConfirm({ title: q.title || "Is this date right?", body: q.sentence, yes: "Yes, keep it", no: "Change it" }));
}

// FIX-255 item 3 · A DEPOSIT OF THIS DAY AND TOTAL STANDS ALREADY (server/imports/depositOnce.js, a 409 second_deposit).
export const isSecondDeposit = e => !!e && (e.code === "second_deposit" || (e.body && e.body.code === "second_deposit"));
export async function askSecondDeposit(askConfirm, e) {
  const q = (e && e.body) || e || {};
  return !!(await askConfirm({ title: "Is this a second deposit?", body: q.sentence, yes: "Record a second one", no: "Go back" }));
}

// FIX-246 · AN OPEN PLEDGE OF THIS TOTAL IS ON FILE ALREADY (server/pledges/pledgeOnFile.js, a 409 pledge_on_file).
// true: a second pledge. false: it's the same one, so nothing is saved and the form is done. null: she closed the question
// without answering, so nothing is saved and what she typed stays.
export const isPledgeOnFile = e => !!e && (e.code === "pledge_on_file" || (e.body && e.body.code === "pledge_on_file"));
export async function askPledgeOnFile(askConfirm, e) {
  const q = (e && e.body) || e || {};
  return askConfirm({ title: "Same pledge?", body: q.sentence, yes: (q.answers && q.answers.yes) || "Save as a second pledge", no: (q.answers && q.answers.no) || "It's the same, don't save", dismiss: null });
}
// What sendAsking answers with when she said it's the same pledge.
export const SAME_PLEDGE = Object.freeze({ samePledge: true });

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
  for (let i = 0; i < 5; i++) {
    try { return await send(a); }
    catch (e) {
      if (isOddDate(e) && !a.confirmDate) { if (!(await askOddDate(askConfirm, e))) return null; a.confirmDate = true; continue; }
      if (isFarOutside(e) && !a.confirmFarOutside) {
        if (!(await askFarOutside(askConfirm, e))) return null;
        a.confirmFarOutside = true;
        const lines = ((e && e.body) || e || {}).lines;
        if (Array.isArray(lines)) a.confirmFarOutsideLines = lines;   // the deposit sheet names its lines
        continue;
      }
      if (isSecondDeposit(e) && !a.confirmSecondDeposit) { if (!(await askSecondDeposit(askConfirm, e))) return null; a.confirmSecondDeposit = true; continue; }
      if (isOnFile(e) && !(a.confirmOnFile && a.secondGift)) { if (!(await askOnFile(askConfirm, e))) return null; a.confirmOnFile = true; a.secondGift = true; continue; }
      if (isPledgeOnFile(e) && !a.secondPledge) {
        const said = await askPledgeOnFile(askConfirm, e);
        if (said !== true) return said === false ? SAME_PLEDGE : null;
        a.secondPledge = true; continue;
      }
      if (isPersonOnFile(e) && !a.confirmNew) { if ((await askPersonOnFile(askConfirm, e)) !== "add") return null; a.confirmNew = true; continue; }
      throw e;
    }
  }
  return send(a);
}
