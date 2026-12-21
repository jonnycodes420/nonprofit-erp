// shared/importDepositQuestion.js · TRUST-3 item 5. The import preview's deposit question ("Were these gifts already
// deposited?") asks about the gifts the import will write. The preview holds gifts back after the question is first
// written (people who match someone deleted, IMPORT-8; a gift Steward already has, IMPORT-13), so the question is
// re-counted once, after the last of those steps. Before this, a file whose one gift was already in Steward read
// "The deposit question asks about 1 gift of the 0: -1 are not asked about."


export function syncDepositQuestion(u) {
  if (!u || !Array.isArray(u.questions)) return u;
  const at = u.questions.findIndex(q => q && q.id === "giftsDeposited");
  if (at < 0) return u;
  const gifts = (u.gifts || []).filter(g => !g.alreadyHere).length;   // FIX-76 item 3: a gift already here is not deposited again
  if (!gifts) { u.questions.splice(at, 1); return u; }   // nothing left to deposit: nothing to ask
  const q = u.questions[at];
  q.count = gifts;
  delete q.cents;   // its sum was the first plan's; no screen reads it, and the receipt (importReceipt.js) says the dollars
  q.text = gifts === 1 ? "Was this gift already deposited?" : `Were these ${gifts.toLocaleString("en-US")} gifts already deposited?`;
  return u;
}

