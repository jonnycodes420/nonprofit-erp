// client/src/lib/thankYouUndo.js · NUMBERS-11 item 1 (W-1128-Fundraising-T1).
// Home's Mark sent and Skip took the row away with no word and no Undo. Each now offers the
// shared toast (EditHistory offerUndo: a minute, held while read), naming the person and the
// gift. After the minute, the gift's row on the profile says "Mark not thanked" for good.
import { displayName } from "../../../shared/displayName.js";
import { fmtFull } from "../components/shared";

// FIX-92 item 4 (fleet: the letter thanked Caspian for two gifts, the row and "Marked ... thanked" named the $150 one alone):
// one draft can thank for several gifts, and the row and the toast name each one the letter names.
export const tyAmounts = d => {
  const w = d && d.amount != null ? [d.amount, ...(d.alsoGifts || []).map(a => a.amount)].map(a => fmtFull(a)) : [];
  return w.length <= 1 ? w[0] || "" : `${w.slice(0, -1).join(", ")} and ${w[w.length - 1]}`;
};
export function tyGiftWords(d) {
  const who = d && d.donorName ? displayName(d.donorName) : "", amt = tyAmounts(d), gift = d && (d.alsoGifts || []).length ? "gifts" : "gift";
  return `${who ? `${who}'s` : "the"} ${amt ? `${amt} ` : ""}${gift}`;
}

export function tyUndoOffer(d, what, undoAction) {
  const gift = tyGiftWords(d);
  const message = what === "sent"
    ? `Marked ${gift} thanked. Steward sent nothing.`
    : `Skipped the thank-you for ${gift}. It is out of the list.`;
  return { message, undoAction, listed: true };   // FIX-209: the server lists this press in Recent changes, so the tab keeps no second line
}
