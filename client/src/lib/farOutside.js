import { giftHref, donorHref } from "./appUrls";
// IMPORT-11 · A GIFT FAR OUTSIDE THE PATTERN ASKS FIRST. The server's question
// (shared/numbers/giftOutlier.js, a 409 far_outside) in its own words; "Save
// anyway" sends the same gift again with confirmFarOutside, "Go back" saves nothing.
export const isFarOutside = e => !!e && (e.code === "far_outside" || (e.body && e.body.code === "far_outside"));
export async function askFarOutside(askConfirm, e) {
  const q = (e && e.body) || e || {};
  return !!(await askConfirm({ title: "Is this amount right?", body: q.sentence, yes: "Save anyway", no: "Go back" }));
}

// SAFE-5 item 2 · A GIFT ALREADY ON FILE ASKS FIRST (server/donors/giftOnFile.js, a 409 already_on_file):
// "Already on file: $25 from Ana Ruiz, Dec 5. Record it anyway?"
export const isOnFile = e => !!e && (e.code === "already_on_file" || (e.body && e.body.code === "already_on_file"));
export async function askOnFile(askConfirm, e) {
  const q = (e && e.body) || e || {};
  // CONNECT-5 item 5: it came in from a source, Stripe or a file. "Open that gift" leaves the form and shows it.
  if (q.cameIn) {
    const said = await askConfirm({ title: "Is this the same gift?", body: q.sentence, yes: "Save anyway", no: "Go back", alt: "Open that gift" });
    if (said === "alt") window.open(giftHref(q.donorId, q.giftId), "_blank", "noopener");   // beside the form, so what she typed stays
    return said === true;
  }
  return !!(await askConfirm({ title: "Already on file", body: q.sentence, yes: "Record it anyway", no: "Go back" }));
}

// HONEST-16 item 2 · SOMEBODY ON FILE IS SHOWN BEFORE A SECOND RECORD IS MADE (server/donors/personOnFile.js, a 409
// person_on_file). "add", "open" (their record, in a tab beside the form unless the form opens it itself) or null.
export const isPersonOnFile = e => !!e && (e.code === "person_on_file" || (e.body && e.body.code === "person_on_file"));
export async function askPersonOnFile(askConfirm, e, open = p => window.open(donorHref(p.id), "_blank", "noopener")) {
  const q = (e && e.body) || e || {}, first = (q.others || [])[0];
  const said = await askConfirm({ title: "Already in Steward?", body: q.sentence, yes: "Add anyway", alt: first ? "Open them" : undefined, no: "Back to the form" });
  if (said === "alt" && first) { open(first); return "open"; }
  return said === true ? "add" : null;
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
      if (isOnFile(e) && !a.confirmOnFile) { if (!(await askOnFile(askConfirm, e))) return null; a.confirmOnFile = true; continue; }
      if (isPersonOnFile(e) && !a.confirmNew) { if ((await askPersonOnFile(askConfirm, e)) !== "add") return null; a.confirmNew = true; continue; }
      throw e;
    }
  }
  return send(a);
}
