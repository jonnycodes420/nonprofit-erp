// IMPORT-11 · A GIFT FAR OUTSIDE THE PATTERN ASKS FIRST. The server's question
// (shared/numbers/giftOutlier.js, a 409 far_outside) in its own words; "Record
// it" sends the same gift again with confirmFarOutside, "Go back" saves nothing.
export const isFarOutside = e => !!e && (e.code === "far_outside" || (e.body && e.body.code === "far_outside"));
export async function askFarOutside(askConfirm, e) {
  const q = (e && e.body) || e || {};
  return !!(await askConfirm({ title: "Is this amount right?", body: q.sentence, yes: "Record it", no: "Go back" }));
}

// SAFE-5 item 2 · A GIFT ALREADY ON FILE ASKS FIRST (server/donors/giftOnFile.js, a 409 already_on_file):
// "Already on file: $25 from Ana Ruiz, Dec 5. Record it anyway?"
export const isOnFile = e => !!e && (e.code === "already_on_file" || (e.body && e.body.code === "already_on_file"));
export async function askOnFile(askConfirm, e) {
  const q = (e && e.body) || e || {};
  return !!(await askConfirm({ title: "Already on file", body: q.sentence, yes: "Record it anyway", no: "Go back" }));
}

// SAFE-5 items 1 and 2 · EVERY FORM THAT WRITES A GIFT ASKS THE SAME TWO QUESTIONS.
// send(answers) posts the gift with her answers so far ({ confirmFarOutside, confirmOnFile }). Each question the
// server asks is put to her once; "Go back" answers null and nothing is saved. Any other refusal is thrown.
export async function sendAsking(send, askConfirm, answers = {}) {
  const a = { ...answers };
  for (let i = 0; i < 3; i++) {
    try { return await send(a); }
    catch (e) {
      if (isFarOutside(e) && !a.confirmFarOutside) { if (!(await askFarOutside(askConfirm, e))) return null; a.confirmFarOutside = true; continue; }
      if (isOnFile(e) && !a.confirmOnFile) { if (!(await askOnFile(askConfirm, e))) return null; a.confirmOnFile = true; continue; }
      throw e;
    }
  }
  return send(a);
}
